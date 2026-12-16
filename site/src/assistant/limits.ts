/**
 * Guards on spend and load:
 *
 *   - a per-caller rate limit (RateLimiter, keyed by callerKey), so one script cannot run up the bill;
 *   - an admission gate (Gate): how many answers may be in flight at once, in all and per caller, and
 *     how many questions all callers together may ask a minute and a day, so a flood from many
 *     addresses at once is refused at the door, cheaply, instead of queued;
 *   - a daily and a monthly token cap (SpendMeter), so nothing can: a flood that gets past the rest
 *     can spend one day's share, not the month.
 *
 * The cap counts tokens from each response's `usage`, the number the bill is
 * computed from, rather than estimating from text length. It is always
 * enforced in tokens; a USD cap is enforced as well when prices are configured.
 * No prices are built in: they change, and a wrong built-in price is worse
 * than none.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Config } from "./config";
import type { ModelUsage } from "./model";

/**
 * The key a caller is limited by: an IPv4 address as it is, an IPv6 address by its /64 network. One
 * IPv6 host is usually given a whole /64, so per address it could pick a new key for every request.
 */
export function callerKey(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export interface RateDecision {
  ok: boolean;
  retryAfterSec: number;
}

/** Fixed-window counters per key, one window a minute and one a day. In memory: a restart forgives everyone. */
export class RateLimiter {
  private readonly minute = new Map<string, { start: number; n: number }>();
  private readonly day = new Map<string, { start: number; n: number }>();

  constructor(private readonly perMinute: number, private readonly perDay: number) {}

  take(key: string, now = Date.now()): RateDecision {
    const check = (map: Map<string, { start: number; n: number }>, span: number, limit: number): RateDecision => {
      let w = map.get(key);
      if (!w || now - w.start >= span) {
        w = { start: now, n: 0 };
        map.set(key, w);
      }
      if (w.n >= limit) return { ok: false, retryAfterSec: Math.ceil((w.start + span - now) / 1000) };
      return { ok: true, retryAfterSec: 0 };
    };
    const m = check(this.minute, 60_000, this.perMinute);
    if (!m.ok) return m;
    const d = check(this.day, 86_400_000, this.perDay);
    if (!d.ok) return d;
    this.minute.get(key)!.n += 1;
    this.day.get(key)!.n += 1;
    // Old keys would otherwise accumulate for the life of the process.
    if (this.day.size > 50_000) for (const [k, w] of this.day) if (now - w.start >= 86_400_000) { this.day.delete(k); this.minute.delete(k); }
    return { ok: true, retryAfterSec: 0 };
  }
}

export type Admission =
  | { ok: true; release: () => void }
  | { ok: false; status: 429 | 503; retryAfterSec: number; reason: string };

/**
 * Admission for anything that calls the model. Refuses at once, never queues: a queue would hold a
 * flood's requests (and their memory) until they could spend.
 *
 *   perCaller   answers one caller may have in flight (the widget asks one at a time)
 *   inFlight    answers in flight in all; also bounds how far concurrent answers can overshoot a cap,
 *               since each one's spend is counted when it finishes
 *   global      questions per minute and per day from all callers together
 */
export class Gate {
  private running = 0;
  private readonly byCaller = new Map<string, number>();
  private readonly global: RateLimiter;

  constructor(private readonly opts: { inFlight: number; perCaller: number; globalPerMinute: number; globalPerDay: number }) {
    this.global = new RateLimiter(opts.globalPerMinute, opts.globalPerDay);
  }

  get inFlight(): number {
    return this.running;
  }

  enter(key: string, now = Date.now()): Admission {
    const mine = this.byCaller.get(key) ?? 0;
    if (mine >= this.opts.perCaller) return { ok: false, status: 429, retryAfterSec: 5, reason: "an answer for you is still in progress; wait for it" };
    if (this.running >= this.opts.inFlight) return { ok: false, status: 503, retryAfterSec: 10, reason: "the assistant is busy; try again shortly" };
    const g = this.global.take("*", now);
    if (!g.ok) return { ok: false, status: 503, retryAfterSec: g.retryAfterSec, reason: "the assistant is busy; try again shortly" };
    this.running += 1;
    this.byCaller.set(key, mine + 1);
    let done = false;
    return {
      ok: true,
      release: () => {
        if (done) return;
        done = true;
        this.running -= 1;
        const n = (this.byCaller.get(key) ?? 1) - 1;
        if (n > 0) this.byCaller.set(key, n);
        else this.byCaller.delete(key);
      },
    };
  }
}

export interface MonthSpend {
  month: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  requests: number;
  /** Today (UTC) and the tokens spent on it, for the daily cap. Absent in files written before it. */
  day?: string;
  day_tokens?: number;
}

export function monthOf(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}

function emptyMonth(month: string): MonthSpend {
  return { month, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, requests: 0 };
}

export interface CapState {
  over: boolean;
  /** Which cap: the answer says when to come back. */
  period?: "day" | "month";
  tokens: number;
  usd?: number;
  reason: string;
}

type Prices = Pick<Config, "priceInputPerMTok" | "priceOutputPerMTok" | "priceCacheReadPerMTok" | "priceCacheWritePerMTok">;

/** Spend for the current UTC month, persisted to a small JSON file so a restart does not reset it. */
export class SpendMeter {
  private state: MonthSpend;

  constructor(
    private readonly path: string | null,
    private readonly tokenCap: number,
    private readonly usdCap?: number,
    private readonly prices: Prices = {},
    private readonly now: () => Date = () => new Date(),
    /** All tokens in a UTC day; undefined for none. */
    private readonly dailyTokenCap?: number,
  ) {
    this.state = emptyMonth(monthOf(now()));
    this.reload();
  }

  /**
   * Take the saved spend when it is ahead of ours: the HTTP server and every
   * stdio MCP server (one per coding-agent session) share the file, so each
   * reads it before checking or adding.
   */
  private reload(): void {
    if (!this.path || !existsSync(this.path)) return;
    try {
      const saved = JSON.parse(readFileSync(this.path, "utf8")) as MonthSpend;
      if (saved.month === this.state.month && (saved.requests ?? 0) >= this.state.requests) this.state = { ...this.state, ...saved };
    } catch { /* unreadable: keep what we have rather than refuse to serve */ }
  }

  static fromConfig(config: Config, path: string | null): SpendMeter {
    return new SpendMeter(path, config.monthlyTokenCap, config.monthlyUsdCap, {
      priceInputPerMTok: config.priceInputPerMTok,
      priceOutputPerMTok: config.priceOutputPerMTok,
      priceCacheReadPerMTok: config.priceCacheReadPerMTok,
      priceCacheWritePerMTok: config.priceCacheWritePerMTok,
    }, undefined, config.dailyTokenCap);
  }

  private roll(): void {
    const m = monthOf(this.now());
    if (m !== this.state.month) this.state = emptyMonth(m);
  }

  get current(): MonthSpend {
    this.roll();
    this.reload();
    return { ...this.state };
  }

  totalTokens(s = this.current): number {
    return s.input_tokens + s.output_tokens + s.cache_read_input_tokens + s.cache_creation_input_tokens;
  }

  /** USD so far, or undefined unless every price is configured. */
  usd(s = this.current): number | undefined {
    const p = this.prices;
    if (p.priceInputPerMTok === undefined || p.priceOutputPerMTok === undefined || p.priceCacheReadPerMTok === undefined || p.priceCacheWritePerMTok === undefined) return undefined;
    return (
      (s.input_tokens * p.priceInputPerMTok +
        s.output_tokens * p.priceOutputPerMTok +
        s.cache_read_input_tokens * p.priceCacheReadPerMTok +
        s.cache_creation_input_tokens * p.priceCacheWritePerMTok) / 1e6
    );
  }

  check(): CapState {
    const s = this.current;
    const tokens = this.totalTokens(s);
    const usd = this.usd(s);
    if (tokens >= this.tokenCap) return { over: true, period: "month", tokens, usd, reason: `monthly token cap reached (${tokens} of ${this.tokenCap})` };
    const today = this.now().toISOString().slice(0, 10);
    const dayTokens = s.day === today ? s.day_tokens ?? 0 : 0;
    if (this.dailyTokenCap !== undefined && dayTokens >= this.dailyTokenCap) {
      return { over: true, period: "day", tokens, usd, reason: `daily token cap reached (${dayTokens} of ${this.dailyTokenCap})` };
    }
    if (usd !== undefined && this.usdCap !== undefined && usd >= this.usdCap) {
      return { over: true, period: "month", tokens, usd, reason: `monthly spend cap reached ($${usd.toFixed(2)} of $${this.usdCap})` };
    }
    return { over: false, tokens, usd, reason: "" };
  }

  add(u: ModelUsage): void {
    this.roll();
    this.reload();
    this.state.input_tokens += u.input_tokens;
    this.state.output_tokens += u.output_tokens;
    this.state.cache_read_input_tokens += u.cache_read_input_tokens;
    this.state.cache_creation_input_tokens += u.cache_creation_input_tokens;
    this.state.requests += 1;
    const today = this.now().toISOString().slice(0, 10);
    const spent = u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
    this.state.day_tokens = (this.state.day === today ? this.state.day_tokens ?? 0 : 0) + spent;
    this.state.day = today;
    if (this.path) {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state));
      renameSync(tmp, this.path);
    }
  }
}
