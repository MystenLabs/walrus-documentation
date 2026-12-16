/**
 * Which browser origins may call the assistant, and for which sites.
 *
 * Each docs site's own origin (from src/sites.ts) may ask about that site
 * only: docs.wal.app gets Walrus answers, not Sui ones, so one site's widget
 * cannot spend another's quota under its name. Extra origins from
 * ASSISTANT_CORS_ORIGINS (staging and preview hosts) may ask about any site,
 * as may localhost when it is allowed (by default when the server itself
 * listens on loopback) and the server's own origin (the /demo page).
 *
 * Requests without an Origin header (curl, the MCP channel, server-to-server)
 * are not browser requests and are not affected; the per-IP rate limit
 * applies to them as to everyone.
 */
import type { Config } from "./config";
import { SITES, type SiteId } from "./sites";

export type OriginGrant = SiteId[] | "any";

export interface CorsPolicy {
  /** Sites a browser origin may ask about, or null when the origin is not allowed. */
  grant(origin: string, hostHeader?: string): OriginGrant | null;
}

export function siteOrigins(): Map<string, SiteId[]> {
  const out = new Map<string, SiteId[]>();
  for (const site of Object.values(SITES)) {
    const origin = new URL(site.baseUrl).origin;
    out.set(origin, [...(out.get(origin) ?? []), site.id]);
  }
  return out;
}

const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

export function corsPolicy(config: Pick<Config, "corsOrigins" | "corsLocalhost">): CorsPolicy {
  const bySite = siteOrigins();
  const extra = new Set(config.corsOrigins.map((o) => o.replace(/\/+$/, "")));
  return {
    grant(origin, hostHeader) {
      if (extra.has(origin)) return "any";
      const sites = bySite.get(origin);
      if (sites) return sites;
      if (config.corsLocalhost && LOCALHOST.test(origin)) return "any";
      // The server's own pages (/demo). A browser sets Origin itself, so a page elsewhere cannot claim this.
      if (hostHeader && (origin === `http://${hostHeader}` || origin === `https://${hostHeader}`)) return "any";
      return null;
    },
  };
}

export function corsHeaders(origin: string): Record<string, string> {
  return {
    "access-control-allow-origin": origin,
    // x-recaptcha-token: the widget's reCAPTCHA action token, which the load balancer checks.
    "access-control-allow-headers": "content-type, mcp-protocol-version, x-recaptcha-token",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-expose-headers": "retry-after",
    "access-control-max-age": "600",
    vary: "origin",
  };
}
