/**
 * Retrieval beyond the question's own words, from what is known about where
 * and how it was asked. Each was a miss in the 9 December Walrus replays:
 *
 * - The page the reader is on. "Is this page served through Walrus Sites?"
 *   asked from /docs/console/overview means that page. Its sections join the
 *   results when they match the question about as well as the best result does
 *   (or always, when the question says "this page"), and are then ranked with
 *   the rest, so an unrelated page the reader happens to be on does not crowd
 *   out better passages.
 * - Other sites' pages, per site (src/sites.ts `fallback`), when the site's
 *   own retrieval is weak: Walrus questions about cost and hosting are
 *   answered on docs.sui.io's Sui Stack pages about Walrus.
 * - Questions about the reader's own wallet, address or balance, which the
 *   docs answer with the commands to check them.
 */
import type { Passage } from "./index/chunk";
import { diversify, type Bm25Retriever, type Hit, type Retriever } from "./index/retrieve";
import { SITES, underPrefixes, type SiteId } from "./sites";

/** Page sections join the results when their score is at least this share of the best result's. */
export const PAGE_MIN_SHARE = 0.3;
/** At most this many sections of the reader's page are added. */
export const PAGE_MAX_PASSAGES = 2;

/** Origin and path, lower-case host, no query, fragment or trailing slash. Null for anything that is not an http(s) URL. */
export function normalizePageUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

const DEICTIC = /\b(this|current|the above)\s+(page|doc|docs|section|guide|tutorial|example|article|site)\b/i;

/** The question refers to the page it was asked from. */
export function refersToPage(question: string): boolean {
  return DEICTIC.test(question);
}

export interface PageHits {
  /** The page's sections to fuse with the results, best first. */
  hits: Hit[];
  /** The page's title, when it is in the index. */
  title: string | null;
}

/**
 * Sections of the reader's page that should join the results. `mainTop` is
 * the best BM25 score over the whole site, the bar a section has to come near.
 */
export function pageHits(lexical: Bm25Retriever, pageUrl: string, query: string, mainTop: number, deictic: boolean): PageHits {
  const key = normalizePageUrl(pageUrl);
  if (!key) return { hits: [], title: null };
  const onPage = (p: Passage) => normalizePageUrl(p.url.split("#")[0]) === key;
  const first = lexical.passages.find(onPage);
  if (!first) return { hits: [], title: null };
  let hits = lexical.searchWithin(query, PAGE_MAX_PASSAGES, onPage);
  if (!deictic) hits = hits.filter((h) => h.score >= PAGE_MIN_SHARE * mainTop);
  // "this page": the page's opening section, even when no word matches.
  if (deictic && !hits.length) hits = [{ passage: first, score: 0 }];
  return { hits, title: first.title };
}

/**
 * Another site's pages under the configured path prefixes, searched with that
 * site's BM25 index. Passages keep their own site and URLs.
 */
export class FallbackRetriever implements Retriever {
  constructor(private readonly targets: Array<{ lexical: Bm25Retriever; keep: (p: Passage) => boolean }>) {}

  get size(): number {
    return this.targets.reduce((n, t) => n + t.lexical.passages.filter(t.keep).length, 0);
  }

  search(query: string, k: number): Hit[] {
    return this.targets.flatMap((t) => t.lexical.searchWithin(query, k, t.keep)).sort((a, b) => b.score - a.score).slice(0, k);
  }
}

/** One fallback retriever per site that has `fallback` configured and whose targets are indexed. */
export function fallbackRetrievers(lexical: Partial<Record<SiteId, Bm25Retriever>>): Partial<Record<SiteId, FallbackRetriever>> {
  const out: Partial<Record<SiteId, FallbackRetriever>> = {};
  for (const site of Object.values(SITES)) {
    const targets = (site.fallback ?? []).flatMap((f) => {
      const index = lexical[f.site];
      return index ? [{ lexical: index, keep: (p: Passage) => underPrefixes(p.url, SITES[f.site], f.pathPrefixes) }] : [];
    });
    if (!targets.length) continue;
    const r = new FallbackRetriever(targets);
    if (r.size) out[site.id] = r;
  }
  return out;
}

const OWN = /\b(my|mine|our|own|i)\b/i;
const ACCOUNT_THING = /\b(wallet|address(es)?|balance|account|coins?|funds|tokens?|sui|wal|objects?|blobs?|key ?pair|keys?)\b/i;
const CHECK = /\b(show|see|check|find|get|view|what('s| is| are)|where('s| is| are)|how much|how many|list|display|know)\b/i;

/**
 * For a question about the reader's own wallet, address or balance, a search
 * query for the commands that let them check it themselves; else null. The
 * answer then gives those commands, never the reader's own data.
 */
export function selfServiceQuery(question: string): string | null {
  const q = question.slice(0, 300);
  if (!OWN.test(q) || !ACCOUNT_THING.test(q) || !CHECK.test(q)) return null;
  // "my" must sit near the account word: "my wallet id", "my balance", "what's in my account".
  if (!/\b(my|mine|our|own)\b\W+(\w+\W+){0,3}(wallet|address(es)?|balance|account|coins?|funds|tokens?|objects?|blobs?|key ?pair|keys?)\b/i.test(q) &&
      !/\b(wallet|address|balance|account)\b\W+(\w+\W+){0,2}(do|have|own)\s+i\b/i.test(q)) return null;
  return "sui client active-address balance gas objects getting started wallet";
}

/**
 * "Which chain / which network" questions, in the languages they arrive in.
 * The answer is on a page about networks (Hashi's networks page pairs Sui
 * Mainnet with Bitcoin Mainnet and Testnet with Signet), which shares no
 * words with "which chain do I deposit BTC on". The written Hashi set's
 * hashi-dep-08 (zh) missed it for that reason.
 */
const WHICH_NETWORK = /\b(which|what)\s+(block)?(chain|network)s?\b|\bon\s+which\s+(block)?(chain|network)\b|哪个链|哪条链|哪个网络|什么链|什么网络|哪一?条?链|какой\s+(сети|цепи|блокчейн)|какую\s+сеть|в\s+какой\s+сети|mạng nào|chuỗi nào|hangi\s+(ağ|zincir)|quale\s+(rete|catena)|qué\s+(red|cadena)/i;

export function networkQuery(question: string): string | null {
  return WHICH_NETWORK.test(question.slice(0, 500)) ? "networks Mainnet Testnet chain network pairs" : null;
}

/** Scores of passages in a section the question is not about are multiplied by this. */
export const SECTION_DEMOTE = 0.5;

/**
 * Supplementary sources (blogs, a course, READMEs; sites.ts `supplementary`) are searched apart from the docs, and at
 * most this many of their passages join an answer's docs passages, each scoring at least the weak-retrieval bar. The
 * docs retrieval is the same with or without them: a ranking that let them compete (11 December 2026) put walrus.xyz
 * posts above the bandwidth and large-upload docs for "upload Aggressive với walrus cli".
 */
export const SUPPLEMENTARY_MAX = 3;

const supplementary = new Map<SiteId, Set<string>>(
  (Object.keys(SITES) as SiteId[]).map((id) => [id, new Set(SITES[id].sections.filter((s) => s.supplementary).map((s) => s.name))]),
);

/** Whether a passage comes from a supplementary source, not the docs. */
export function isSupplementary(p: Pick<Passage, "site" | "section">): boolean {
  return supplementary.get(p.site as SiteId)?.has(p.section) ?? false;
}

/**
 * The site's secondary sections (Oyster, Walrus Memory) that this question is
 * not about: none of `texts` (the question, and its English rendering when
 * there is one) uses the section's `terms`, and the reader's page is not in
 * it. Empty for a site with one section. The main section is never listed.
 *
 * From the 10 December Walrus replay: "tự host publisher" asked from the
 * Walrus getting-started page was answered with the Walrus Memory relayer,
 * an upload-speed question got the Memory SDK's "methods", and a question
 * about which server OS to run a node on got the Memory MCP setup pages,
 * because those sections share words ("self-hosted", "methods",
 * "prerequisites", Node versions) with questions that are not about them.
 */
export function offTopicSections(siteId: SiteId, texts: string[], page?: string | null): Set<string> {
  const site = SITES[siteId];
  const out = new Set<string>();
  const text = texts.join("\n").slice(0, 4000);
  for (const section of site.sections.slice(1)) {
    if (!section.terms) continue;
    if (section.terms.test(text)) continue;
    if (page && underPrefixes(page, site, [section.routeBase])) continue;
    out.add(section.name);
  }
  return out;
}

/**
 * Ranks passages from sections the question is not about lower: their scores
 * are multiplied by SECTION_DEMOTE before the top k are taken. Lower, not
 * removed, so a passage that matches far better than anything else still
 * comes through. Passages from other sites (fallbacks) are not affected.
 */
export class SectionBias implements Retriever {
  constructor(private readonly inner: Retriever, private readonly site: SiteId, private readonly sections: Set<string>, private readonly factor = SECTION_DEMOTE) {}

  async search(query: string, k: number): Promise<Hit[]> {
    const hits = await this.inner.search(query, k * 3);
    const off = (p: Passage) => p.site === this.site && this.sections.has(p.section);
    const scored = hits.map((h) => (off(h.passage) ? { passage: h.passage, score: h.score * this.factor } : h));
    scored.sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id));
    return diversify(scored, k);
  }
}

/** `retriever` with passages from off-topic sections ranked lower, or unchanged when there are none. */
export function biased(retriever: Retriever, siteId: SiteId, sections: Set<string>): Retriever {
  return sections.size ? new SectionBias(retriever, siteId, sections) : retriever;
}

/**
 * Questions whose answer sits on a page that shares few words with them.
 * Each intent is a pattern (in the languages questions arrive in) and a
 * search query per site in the docs' own words; the query's best few
 * passages join the results. From the 10 December Walrus replay:
 *
 * - requirements: "на каком сервере рекомендуется ранить валрус ... на
 *   22-м ... на 24-ку" (which server, Ubuntu 22 or 24) is answered by the
 *   storage-node setup page's Prerequisites ("Linux operating system (Ubuntu
 *   24.04 recommended)"); the bare 22 and 24 matched Node versions on MCP
 *   setup pages instead.
 * - cost: "combien faudrait-il de token pour publier un jeu" (how many tokens
 *   to publish a game) is answered by the storage cost page's price and
 *   formula, which the deploy pages retrieved for it do not give.
 * - rewards: "operator has 43TB ... 21 shards ... 60%" is a reward estimate,
 *   answered from the storage fund, the epoch burn and the commission rate.
 * - upload_speed: "tốc độ upload tối đa" (maximum upload speed) and "upload
 *   Aggressive với walrus cli" are answered by the bandwidth, throughput and
 *   relay sections, which say throughput where questions say speed.
 * - about: "what is sui" (10 December 2026, tried by hand). Every Sui page
 *   says "Sui", so the word scores nothing, and the answer was assembled from
 *   the tokenomics and consensus pages and marked incomplete. The pages that
 *   define each product, in the docs' own words, answer it.
 * - start: "I'm new to blockchain. Where should I start with Sui?" (newcomer
 *   set, 10 December) found the onboarding steps but never Getting Started,
 *   the page that says where to begin.
 */
interface Intent {
  name: "requirements" | "cost" | "rewards" | "upload_speed" | "about" | "start";
  /** One pattern, or several that must all match. */
  pattern: RegExp | RegExp[];
  /** Search query per site; a site without one is not searched for this intent. */
  query: Partial<Record<SiteId, string>>;
}

/** The products an "about" question can name. */
const ABOUT_NAMES = "(?:sui|walrus|move|hashi|this\\s+sdk|the\\s+sdk|sui\\s+sdk)";

const REQUIREMENTS_QUERY = "prerequisites system requirements operating system Linux Ubuntu recommended hardware";

export const INTENTS: Intent[] = [
  {
    name: "requirements",
    pattern:
      /\b(ubuntu|debian|linux|windows|macos|operating\s+systems?|os\s+versions?|(system|hardware|server|node)\s+(requirements?|specs?)|minimum\s+(specs?|requirements?|hardware)|(cpu|ram|vcpus?|cores?|disk)\s+(requirements?|needed|recommended))\b|\b(which|what|recommended)\s+(os|server|machine|hardware|vps|instance)\b|убунт|операционн\S*\s+систем|каком\s+сервер|какой\s+сервер|требовани\S*\s+к\s+(серверу|железу|системе)|hệ điều hành|cấu hình (máy|server)|yêu cầu (hệ thống|phần cứng)|máy chủ nào|操作系统|系统要求|硬件要求|服务器配置|什么服务器|système d'exploitation|configuration requise|quel serveur|sistema operativo|requisitos (del sistema|de hardware)|requisiti (di sistema|hardware)|işletim sistemi|sistem gereksinim/i,
    query: { walrus: REQUIREMENTS_QUERY, sui: REQUIREMENTS_QUERY },
  },
  {
    name: "cost",
    pattern:
      /\bhow\s+much\b[^?.\n]{0,40}\b(cost|pay|charge|wal|sui|tokens?)\b|\bhow\s+many\s+(wal|sui|tokens?)\b|\b(costs?|pricing|prices?|expensive|cheap(er|est)?)\b|combien|coût|co[uû]te|\bprix\b|cuánto cuesta|\bcosto\b|\bprecio\b|quanto costa|prezzo|bao nhiêu (tiền|token|wal|sui)|chi phí|多少钱|费用|价格|成本|сколько\s+(стоит|токенов|wal|sui)|стоимост|ücret|maliyet|fiyat|비용|가격/i,
    query: {
      // Walrus only: on Sui, "cost" in pasted code and logs pinned the gas pages to unrelated questions.
      walrus: "storage cost price per GB per month encoded size WAL estimate",
    },
  },
  {
    name: "rewards",
    pattern:
      /\b(rewards?|earn(s|ed|ings?)?|revenue|income|profit(s|able)?|apy|apr|yield|commission)\b|\boperator\b[^?]{0,80}(\d+\s*%|\bshards?\b|\d+\s*tb\b)|награ|доход|заработ|комисси|phần thưởng|lợi nhuận|thu nhập|hoa hồng|奖励|收益|佣金|récompense|revenu|gagner|recompensa|ganancia|ricompens|guadagn|ödül|kazanç|komisyon/i,
    query: {
      // Walrus only: on Sui, "reward" in app code (game and staking contracts) pinned the validator reward pages to unrelated questions.
      walrus: "storage node rewards storage fund distributes WAL each epoch commission stakers",
    },
  },
  {
    name: "upload_speed",
    pattern: [
      /\b(upload|uploads|uploading|store|storing|download|ingest\w*)\b|tải lên|загруз|上传|下载|téléchar|televers|caric|yükle/i,
      /\b(speed|throughput|bandwidth|fast|faster|fastest|slow|slower|aggressive|parallel\w*|concurren\w*)\b|tốc độ|nhanh|chậm|скорост|быстр|медлен|速度|快|慢|vitesse|rapide|lent|velocidad|rápid|lento|velocità|veloce|hız|yavaş/i,
    ],
    query: { walrus: "upload throughput network bandwidth speed tune uploads" },
  },
  {
    name: "start",
    pattern:
      /\b(get(ting)?\s+started|where\s+(do|should|can)\s+i\s+(start|begin)|how\s+(do|should|can)\s+i\s+(start|begin)(?=\s*(\?|$|with|on|building|learning|developing|coding|using))|new\s+to\s+(sui|walrus|move|blockchains?|web3|crypto|smart\s+contracts?)|first\s+steps?|beginners?|complete\s+(newbie|beginner)|i'?m\s+new)\b|bắt đầu|người mới|入门|从哪里开始|新手|с\s+чего\s+начать|новичок|par\s+où\s+commencer|débutant|por\s+dónde\s+empiezo|principiante|nereden\s+başla/i,
    query: {
      sui: "To start building on Sui pick the starting point Hello World first Move package Example Apps",
      walrus: "Getting started Walrus install store and read a blob first steps",
    },
  },
  {
    name: "about",
    // The whole question asks what the product is: "what is sui", "explain
    // walrus", "what is the move language?", "sui là gì", "什么是sui". A
    // question about something in it ("what is a shared object in sui") is not.
    pattern: new RegExp(
      `^\\s*(?:(?:what(?:'s|\\s+is|\\s+are)?|whats|explain|describe|define|tell\\s+me\\s+about|overview\\s+of|intro(?:duction)?\\s+to|qu['’]est[- ]ce\\s+que|c['’]est\\s+quoi|qu[eé]\\s+es|cos['’]?\\s*[eè]|что\\s+такое|什么是)\\s*(?:the\\s+|là\\s+)?${ABOUT_NAMES}|${ABOUT_NAMES}\\s*(?:là\\s+gì|是什么|nedir|ist\\s+was))(?:\\s+(?:blockchain|network|chain|protocol|language|platform|ts\\s+sdk|typescript\\s+sdk|sdk))?\\s*(?:used\\s+for|for)?\\s*[?!.？]*\\s*$`,
      "i",
    ),
    query: {
      sui: "Sui is a layer 1 blockchain delegated proof-of-stake consensus model Mysten Labs",
      walrus: "Walrus verifiable data platform decentralized storage network stores data as blobs coordinated onchain through Sui",
      "move-book": "Move is a language for writing smart contracts programs stored and run on the blockchain",
      hashi: "Hashi native Bitcoin orchestrator move BTC onto Sui and back",
      sdk: "Sui TypeScript SDK modular library of tools for interacting with the Sui blockchain",
    },
  },
];

/** A question with a code block or code-like lines, or longer than MAX_INTENT_CHARS, is pasted material: no intent queries. */
const PASTED = /```|^\s*(?:(?:public\s+)?(?:entry\s+)?fun|module|use|let|const|import|struct)\s|[{};]\s*$/m;
const MAX_INTENT_CHARS = 1000;

/** Passages an intent's query adds, at most. */
export const INTENT_PASSAGES = 3;

/** The intents the texts (the question, and its English rendering) match that have a query for this site, with that query. */
export function intentQueries(siteId: SiteId, texts: string[]): Array<{ name: Intent["name"]; query: string }> {
  // Pasted code and logs: their words ("reward", "cost") are the reader's program, not the question's intent.
  if (texts.some((t) => PASTED.test(t) || t.length > MAX_INTENT_CHARS)) return [];
  const text = texts.join("\n").slice(0, 4000);
  const matches = (i: Intent) => (Array.isArray(i.pattern) ? i.pattern : [i.pattern]).every((p) => p.test(text));
  return INTENTS.flatMap((i) => (i.query[siteId] && matches(i) ? [{ name: i.name, query: i.query[siteId]! }] : []));
}

/** Passages of each intent's query kept in the final results however the fusion ranks them, and at most this many in all. */
export const INTENT_PINNED = 2;
export const MAX_PINNED = 4;

/**
 * `hits` with the `pinned` passages guaranteed a place in the top k: pinned
 * passages already there keep their rank, missing ones replace the lowest
 * ranked others. An intent's query is one list among several in the fusion,
 * so without this its passages lose to whatever the question's own words
 * match in every list (the cost page lost to the deploy pages for "how many
 * tokens to publish a game").
 */
export function withPinned(hits: Hit[], pinned: Hit[], k: number): Hit[] {
  const pins = [...new Map(pinned.map((h) => [h.passage.id, h])).values()].slice(0, Math.min(MAX_PINNED, k));
  if (!pins.length) return hits;
  const pinIds = new Set(pins.map((h) => h.passage.id));
  const rest = new Set(hits.filter((h) => !pinIds.has(h.passage.id)).slice(0, Math.max(0, k - pins.length)).map((h) => h.passage.id));
  const kept = hits.filter((h) => pinIds.has(h.passage.id) || rest.has(h.passage.id));
  const missing = pins.filter((p) => !hits.some((h) => h.passage.id === p.passage.id));
  return [...kept, ...missing];
}
