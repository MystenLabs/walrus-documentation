/**
 * The docs sites the assistant answers for, and where their pages come from.
 *
 * One site per Ask AI widget. Walrus is one site with three sections (Walrus,
 * Oyster, Walrus Memory) because docs.wal.app serves all three from one
 * Docusaurus build; Oyster and Walrus Memory are not separate sites and the
 * assistant never treats them as such.
 *
 * Repos and content paths are the ones the content audit reads (the matrix in
 * .github/workflows/docs-review.yml), so the assistant and the audit look at
 * the same pages. The indexer shallow-clones each repo into
 * .data/src/<repo>/ and indexes that, never a working checkout someone is
 * editing. A section's root can still be overridden with an env var or
 * --root, for CI or a local branch.
 *
 * Adding a site is one entry here: repo, content path, URL layout, and
 * Kapa's names for it.
 */
import { join } from "node:path";

import type { WebSource } from "./index/web";

export type SiteId = "sui" | "walrus" | "move-book" | "hashi" | "sdk";

export interface Section {
  /** Short name, kept on every passage so answers can say which part of the site they came from. */
  name: string;
  /** GitHub repo, owner/name. */
  repo: string;
  /** Directory of .md and .mdx pages inside the repo. */
  contentPath: string;
  /** Env var that overrides the content root. */
  rootEnv: string;
  /** URL path the section is served under, e.g. "/docs" for Walrus. Empty for the site root. */
  routeBase: string;
  /** Where `<ImportContent mode="snippet">` sources resolve from, relative to the content root. */
  snippetsPath?: string;
  /** Path prefixes, relative to the content root, the site's Docusaurus config excludes. */
  exclude?: string[];
  /** Check out only these paths of the repo (a sparse, blobless clone), for a large repo whose docs are one folder. */
  sparse?: string[];
  /** Prefixed to the first folder of each page's route: the framework reference serves docs/sui/bcs.md at sui_sui/bcs. */
  dirPrefix?: string;
  /**
   * For a site's secondary sections (Oyster, Walrus Memory): words a question
   * about this section uses. A question that names none of them, asked from
   * another section's page, ranks this section's passages lower (see
   * context.ts `SectionBias`), so "self-host publisher" asked from the Walrus
   * docs gets the Walrus publisher, not the Walrus Memory relayer. The first
   * section of a site is its main one and never has terms: it is never ranked
   * lower.
   */
  terms?: RegExp;
  /**
   * Where the pages come from. docs (the default): a docs site's source folder, cited at the site's URLs. github:
   * Markdown files in a repo (a course, READMEs, skills), cited at their GitHub URLs. web: a website's pages, from
   * the Markdown copies it publishes (index/web.ts), cited at their own URLs; `repo` is empty.
   */
  source?: "docs" | "github" | "web";
  /**
   * Not the site's official docs but what Kapa also answers from (11 December 2026): blogs, marketing pages, a
   * course, repo READMEs. Ranked below the docs (context.ts SUPPLEMENTARY_DEMOTE), shown to the model as such, and
   * never over the docs where they disagree (prompt.ts). Named for the reader in `label`.
   */
  supplementary?: boolean;
  /** What the reader and the model are told the source is: "sui.io blog", "Sui Move intro course". */
  label?: string;
  /** web: the sitemap and which of its pages to keep. */
  web?: WebSource;
  /** github: the branch the GitHub URLs point at (default main). */
  branch?: string;
}

export interface Site {
  id: SiteId;
  label: string;
  /** Origin plus any base path, no trailing slash. */
  baseUrl: string;
  /** Which docs framework builds the site; it decides how files map to routes. */
  framework: "docusaurus" | "fumadocs";
  /** Docusaurus `trailingSlash: true`, or a host that serves pages as directories. Page URLs then end in "/". */
  trailingSlash: boolean;
  sections: Section[];
  /** What Kapa reports in `integration_type` for this site's widget, so log records match it. */
  kapaIntegration: string;
  /** File-name prefix of this site's `*_kapa_raw.json` in tools/data_report/reports. */
  kapaFile: string;
  /**
   * Other sites' pages to search as well when this site's own retrieval is
   * weak: the site and the URL path prefixes of the pages that count. Answers
   * cite those pages with their own URLs.
   */
  fallback?: SiteFallback[];
}

export interface SiteFallback {
  site: SiteId;
  /** URL paths on that site, such as "/sui-stack/walrus" (the page and everything under it). */
  pathPrefixes: string[];
}

export const SITES: Record<SiteId, Site> = {
  sui: {
    id: "sui",
    label: "Sui",
    baseUrl: "https://docs.sui.io",
    framework: "docusaurus",
    trailingSlash: false,
    kapaIntegration: "docs.sui.io",
    kapaFile: "docs-sui-io",
    sections: [{
      name: "sui",
      repo: "MystenLabs/sui-docs",
      contentPath: "content/sui",
      rootEnv: "ASSISTANT_SUI_ROOT",
      routeBase: "",
      snippetsPath: "snippets",
      // Mirrors the `exclude` list in sites/sui/docusaurus.config.js.
      exclude: ["snippets/", "standards/deepbook-ref/", "app-examples/ts-sdk-ref/"],
    }, {
      // The Move framework reference (std, sui, sui_system, bridge), which the site generates at build from the
      // sui repo's docs (sui-docs sites/sui/src/plugins/framework). Added 10 December 2026: "is there a function
      // for X" questions (bcs::peel_u128, vector) had no source without it, and Kapa answered them from it.
      name: "framework",
      repo: "MystenLabs/sui",
      contentPath: "crates/sui-framework/docs",
      rootEnv: "ASSISTANT_SUI_FRAMEWORK_ROOT",
      routeBase: "/references/framework",
      dirPrefix: "sui_",
      sparse: ["crates/sui-framework/docs"],
      exclude: ["deepbook/"],
    },
    // What else Kapa answers Sui questions from (its answers' links, 11 December 2026): sui.io (804 links to its
    // blog, more to its Hashi, Mysticeti, research and token pages), the Sui Move intro course and bootcamp, the
    // `sui prompt` skills and READMEs in the sui repo, SIPs, awesome-sui and suiup. All supplementary.
    {
      name: "sui-io", label: "sui.io", source: "web", supplementary: true, repo: "", contentPath: "", rootEnv: "ASSISTANT_SUI_IO_ROOT", routeBase: "",
      web: { sitemap: "https://www.sui.io/sitemap.xml", include: /^https:\/\/www\.sui\.io\//, exclude: /\/(tag|tags|category|categories|author|authors|page)\/|\/(terms|privacy|privacy-policy|cookie-policy)$/ },
    },
    { name: "move-intro-course", label: "Sui Move intro course", source: "github", supplementary: true, repo: "sui-foundation/sui-move-intro-course", contentPath: "", rootEnv: "ASSISTANT_MOVE_COURSE_ROOT", routeBase: "" },
    { name: "move-bootcamp", label: "Sui Move bootcamp", source: "github", supplementary: true, repo: "MystenLabs/sui-move-bootcamp", contentPath: "", rootEnv: "ASSISTANT_MOVE_BOOTCAMP_ROOT", routeBase: "" },
    {
      name: "sui-repo", label: "sui repository", source: "github", supplementary: true, repo: "MystenLabs/sui", contentPath: "crates", rootEnv: "ASSISTANT_SUI_CRATES_ROOT", routeBase: "",
      sparse: ["crates/sui-prompt/src", "crates/sui-source-verification", "crates/sui-light-client"],
    },
    { name: "sips", label: "Sui Improvement Proposals", source: "github", supplementary: true, repo: "sui-foundation/sips", contentPath: "", rootEnv: "ASSISTANT_SIPS_ROOT", routeBase: "" },
    { name: "awesome-sui", label: "awesome-sui", source: "github", supplementary: true, repo: "sui-foundation/awesome-sui", contentPath: "", rootEnv: "ASSISTANT_AWESOME_SUI_ROOT", routeBase: "" },
    { name: "suiup", label: "suiup", source: "github", supplementary: true, repo: "MystenLabs/suiup", contentPath: "", rootEnv: "ASSISTANT_SUIUP_ROOT", routeBase: "" },
    ],
  },
  walrus: {
    id: "walrus",
    label: "Walrus",
    baseUrl: "https://docs.wal.app",
    framework: "docusaurus",
    trailingSlash: false,
    kapaIntegration: "docs.wal.app",
    kapaFile: "docs-wal-app",
    // docs.sui.io's Sui Stack pages on Walrus cover what Walrus is for and how
    // it fits with Sui, which Walrus questions about cost, hosting and fit ask.
    fallback: [{ site: "sui", pathPrefixes: ["/sui-stack/walrus"] }],
    sections: [
      { name: "walrus", repo: "MystenLabs/walrus-documentation", contentPath: "content/walrus", rootEnv: "ASSISTANT_WALRUS_ROOT", routeBase: "/docs", snippetsPath: "snippets", exclude: ["snippets/"] },
      { name: "oyster", repo: "MystenLabs/walrus-documentation", contentPath: "content/oyster", rootEnv: "ASSISTANT_OYSTER_ROOT", routeBase: "/oyster" },
      // Mirrors the walrus-memory plugin's `exclude` in site/docusaurus.config.js.
      {
        name: "walrus-memory", repo: "MystenLabs/walrus-documentation", contentPath: "content/walrus-memory", rootEnv: "ASSISTANT_WALRUS_MEMORY_ROOT", routeBase: "/walrus-memory", exclude: ["contributing/"],
        terms: /\b(memor(y|ies)|memwal|relayers?|agents?|agentic|mcp|namespaces?|remember|recall|delegates?|llm|embeddings?|claude|cursor|codex)\b|trí nhớ|記憶|记忆|память|памяти|mémoire|memoria/i,
      },
      // What else Kapa answers Walrus questions from: walrus.xyz (68 links, its blog above all) and walrus-sites.
      {
        name: "walrus-xyz", label: "walrus.xyz", source: "web", supplementary: true, repo: "", contentPath: "", rootEnv: "ASSISTANT_WALRUS_XYZ_ROOT", routeBase: "",
        web: { sitemap: "https://walrus.xyz/sitemap.xml", include: /^https:\/\/walrus\.xyz\//, exclude: /\/(tag|tags|category|categories|author|authors|page)\/|\/(flipperflip|wallpapers|talk-to-us|newsletter|privacy|terms)(\/|$)/ },
      },
      { name: "walrus-sites-repo", label: "walrus-sites repository", source: "github", supplementary: true, repo: "MystenLabs/walrus-sites", contentPath: "", rootEnv: "ASSISTANT_WALRUS_SITES_ROOT", routeBase: "" },
    ],
  },
  // Docusaurus, `book` served at the root (site/docusaurus.config.ts). The
  // config leaves trailingSlash unset, but the site is on GitHub Pages and the
  // URLs Kapa logs end in "/" (https://move-book.com/move-basics/option/).
  "move-book": {
    id: "move-book",
    label: "The Move Book",
    baseUrl: "https://move-book.com",
    framework: "docusaurus",
    trailingSlash: true,
    kapaIntegration: "move-book.com",
    kapaFile: "move-book-com",
    sections: [{ name: "move-book", repo: "MystenLabs/move-book", contentPath: "book", rootEnv: "ASSISTANT_MOVE_BOOK_ROOT", routeBase: "" }],
  },
  // Docusaurus with baseUrl /hashi/design/, routeBasePath "/" and
  // `trailingSlash: true` (design/docusaurus.config.js), matching Kapa's
  // origin URLs such as https://mystenlabs.github.io/hashi/design/hbtc/faq/.
  hashi: {
    id: "hashi",
    label: "Hashi",
    baseUrl: "https://mystenlabs.github.io/hashi/design",
    framework: "docusaurus",
    trailingSlash: true,
    kapaIntegration: "Hashi docs",
    kapaFile: "mystenlabs-github-io-hashi-design",
    sections: [
      { name: "hashi", repo: "MystenLabs/hashi", contentPath: "design/docs", rootEnv: "ASSISTANT_HASHI_ROOT", routeBase: "", snippetsPath: "snippets", exclude: ["snippets/"] },
      // What else Kapa answers Hashi questions from: the repo's READMEs and sui.io's Hashi page and posts.
      { name: "hashi-repo", label: "hashi repository", source: "github", supplementary: true, repo: "MystenLabs/hashi", contentPath: "", rootEnv: "ASSISTANT_HASHI_REPO_ROOT", routeBase: "", exclude: ["design/"] },
      {
        name: "sui-io-hashi", label: "sui.io", source: "web", supplementary: true, repo: "", contentPath: "", rootEnv: "ASSISTANT_SUI_IO_HASHI_ROOT", routeBase: "",
        web: { sitemap: "https://www.sui.io/sitemap.xml", include: /^https:\/\/www\.sui\.io\/(hashi|blog\/[^/]*(hashi|bitcoin|btc)[^/]*)$/ },
      },
    ],
  },
  // Fumadocs on Next.js (packages/docs/source.config.ts, lib/source.ts with
  // baseUrl "/"), so a page's route is its path under content/ with no
  // trailing slash. Kapa has no question history for this site: every saved
  // sdk-mystenlabs-com_kapa_raw.json is empty ("no Kapa API key or project id
  // for this site"), so the replay has nothing to sample here yet.
  sdk: {
    id: "sdk",
    label: "Sui TypeScript SDK",
    baseUrl: "https://sdk.mystenlabs.com",
    framework: "fumadocs",
    trailingSlash: false,
    kapaIntegration: "sdk.mystenlabs.com",
    kapaFile: "sdk-mystenlabs-com",
    sections: [{ name: "sdk", repo: "MystenLabs/ts-sdks", contentPath: "packages/docs/content", rootEnv: "ASSISTANT_SDK_ROOT", routeBase: "" }],
  },
};

export function isSiteId(s: unknown): s is SiteId {
  return typeof s === "string" && Object.hasOwn(SITES, s);
}

/** Where the indexer keeps its clone of a repo. */
export function cloneDir(dataDir: string, repo: string): string {
  return join(dataDir, "src", repo.split("/")[1]);
}

/** The section's content root: the env override, else the clone under .data/src. */
export function sectionRoot(section: Section, dataDir: string, env = process.env): string {
  if (env[section.rootEnv]) return env[section.rootEnv]!;
  // A website's pages, saved per section (two sections may keep different pages of one site).
  if (section.web) return join(dataDir, "src", "web", section.name);
  return join(cloneDir(dataDir, section.repo), section.contentPath);
}

/** Whether a passage URL is under one of the path prefixes on that site. */
export function underPrefixes(url: string, site: Site, prefixes: string[]): boolean {
  let path: string;
  try {
    const u = new URL(url);
    if (u.origin !== new URL(site.baseUrl).origin) return false;
    path = u.pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
  return prefixes.some((p) => {
    const prefix = p.replace(/\/+$/, "");
    return path === prefix || path.startsWith(`${prefix}/`);
  });
}
