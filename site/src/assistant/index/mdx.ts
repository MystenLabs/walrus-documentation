/**
 * MDX to plain Markdown, close enough for retrieval and quoting.
 *
 * Follows sites/sui/scripts/copy-markdown-files.js in MystenLabs/sui-docs (the docs.sui.io
 * Markdown export) for which components carry prose and which are decoration,
 * with one difference that matters here: code fences are left byte for byte.
 * A fence holds `<SUI_ADDRESS>`-style placeholders and `import` lines that are
 * part of the example, and the claim check later compares quotes against this
 * text, so anything rewritten inside a fence is something a reader could
 * correctly quote from the page and have rejected.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export interface MdxContext {
  snippetsDir?: string;
  codeRoot?: string;
  /** Snippets already being expanded, so a snippet that includes itself stops. */
  seen?: Set<string>;
}

/** Longest imported code file kept inline. Longer files are referenced, not pasted. */
const MAX_IMPORTED_CODE = 4000;

/**
 * Top-level frontmatter keys as strings. Enough YAML for what the docs use:
 * `key: value`, folded and literal blocks (`>-`, `|`), and lists (joined with
 * "; "). Nested maps are skipped.
 */
export function parseFrontmatter(text: string): { data: Record<string, string>; body: string } {
  if (!text.startsWith("---")) return { data: {}, body: text };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { data: {}, body: text };
  const data: Record<string, string> = {};
  const lines = text.slice(3, end).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
    const [, key, rest] = m;
    const block: string[] = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === "")) block.push(lines[++i]);
    const value = rest.trim();
    if (value && !/^[>|][-+]?$/.test(value)) {
      data[key] = value.replace(/^["']|["']$/g, "");
    } else if (block.some((l) => /^\s+-\s+/.test(l))) {
      data[key] = block.filter((l) => /^\s+-\s+\S/.test(l)).map((l) => l.replace(/^\s+-\s+/, "").replace(/^["']|["']$/g, "")).filter((l) => !l.includes(": ")).join("; ");
    } else if (/^[>|]/.test(value)) {
      data[key] = block.map((l) => l.trim()).filter(Boolean).join(" ");
    }
  }
  return { data, body: text.slice(text.indexOf("\n", end + 1) + 1) };
}

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|\\{["'\`]([^"'\`]*)["'\`]\\})`));
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

function resolveSnippet(source: string, ctx: MdxContext): string {
  if (!ctx.snippetsDir) return "";
  const rel = source.replace(/^\/+/, "");
  for (const candidate of [rel, `${rel}.mdx`, `${rel}.md`]) {
    const full = join(ctx.snippetsDir, candidate);
    if (!existsSync(full) || ctx.seen?.has(full)) continue;
    try {
      const seen = new Set(ctx.seen ?? []);
      seen.add(full);
      return cleanMdx(parseFrontmatter(readFileSync(full, "utf8")).body, { ...ctx, seen });
    } catch {
      return "";
    }
  }
  return "";
}

function resolveCode(source: string, ctx: MdxContext): string {
  if (!ctx.codeRoot) return "";
  const full = isAbsolute(source) && existsSync(source) ? source : join(ctx.codeRoot, source.replace(/^\/+/, ""));
  if (!existsSync(full)) return "";
  try {
    const code = readFileSync(full, "utf8");
    if (code.length > MAX_IMPORTED_CODE) return "";
    const lang = (source.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
    return "\n```" + lang + "\n" + code.trimEnd() + "\n```\n";
  } catch {
    return "";
  }
}

/** Marks where a heading decoration was removed. See cleanProse. */
export const HEADING_GAP = "\u0001";

/** Stand-ins for inline code spans while tags are stripped around them. */
const SPAN = "\u0000";

function cleanProse(text: string, ctx: MdxContext): string {
  const spans: string[] = [];
  let s = text.replace(/`[^`\n]+`/g, (m) => {
    spans.push(m);
    return `${SPAN}${spans.length - 1}${SPAN}`;
  });

  s = s.replace(/^import\s+(?:\{[^}]*\}|[^\n;]*?)\s+from\s+['"][^'"\n]+['"];?[ \t]*$/gm, "");
  s = s.replace(/^\s*export\s+(default\s+)?(const|function|let)\b[\s\S]*?^\s*};?\s*$/gm, "");
  s = s.replace(/^\s*export\s+.*$/gm, "");
  s = s.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");

  s = s.replace(/<ImportContent\b[^>]*?\/>|<ImportContent\b[^>]*>[\s\S]*?<\/ImportContent>/g, (tag) => {
    const source = attr(tag, "source");
    const mode = attr(tag, "mode");
    if (!source) return "";
    if (mode === "snippet") return `\n${resolveSnippet(source, ctx)}\n`;
    if (mode === "code" && !attr(tag, "org")) return resolveCode(source, ctx);
    return "";
  });
  // Docusaurus' `{@include file#region}` pulls a region of another page; the
  // region is indexed where it lives, so the reference is dropped here.
  s = s.replace(/^\s*\{@include [^}]*\}\s*$/gm, "");

  // In a heading, decorations render as nothing, but Docusaurus' anchor keeps
  // the space before them (`Event.timestamp ... <Badge/>` -> `...datetime-`).
  // HEADING_GAP holds that place until chunk.ts computes the anchor.
  s = s.replace(/^(#{1,6}\s.*)$/gm, (line: string) =>
    line.replace(/<Bullet\s*\/>/g, "").replace(/<Badge\b[^>]*?\/>/g, HEADING_GAP));

  s = s.replace(/<Card\b[^>]*?\/>/g, (tag) => {
    const title = attr(tag, "title");
    const href = attr(tag, "href");
    return title ? `\n- ${href ? `[${title}](${href})` : title}\n` : "";
  });
  s = s.replace(/<ToolCard\b[\s\S]*?\/>/g, (tag) => {
    const name = attr(tag, "name") ?? "";
    const desc = attr(tag, "description");
    return name ? `\n- ${name}${desc ? `: ${desc}` : ""}\n` : "";
  });
  s = s.replace(/<Badge\b[^>]*?\/>/g, (tag) => (attr(tag, "text") ? `\`${attr(tag, "text")}\`` : ""));
  s = s.replace(/<Bullet\s*\/>/g, " ");
  s = s.replace(/<TabItem\b[^>]*>/g, (tag) => {
    const label = attr(tag, "label") ?? attr(tag, "value");
    return label ? `\n**${label}**\n` : "\n";
  });
  s = s.replace(/<Admonition\b[^>]*type="([^"]+)"[^>]*>/g, (_m, type: string) => `\n${type[0].toUpperCase()}${type.slice(1)}:\n`);
  s = s.replace(/<summary>([\s\S]*?)<\/summary>/gi, "\n**$1**\n");
  s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  s = s.replace(/<a\s+[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, "[$2]($1)");
  s = s.replace(/<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/g, "**$1**");
  s = s.replace(/<(?:em|i)>([\s\S]*?)<\/(?:em|i)>/g, "*$1*");
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/g, "`$1`");
  s = s.replace(/<br\s*\/?>/g, "\n");
  // Generated reference pages use HTML headings with explicit ids; keep the id
  // so the passage links to the anchor the page really has.
  s = s.replace(/<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/g, (_m, level: string, attrs: string, inner: string) => {
    const id = attrs.match(/\bid="([^"]+)"/)?.[1];
    return `\n${"#".repeat(Number(level))} ${inner.replace(/<[^>]+>/g, "").trim()}${id ? ` {#${id}}` : ""}\n`;
  });

  // Admonition fences: keep the content, name the kind once.
  s = s.replace(/^:::(\w+)[ \t]*(.*)$/gm, (_m, kind: string, title: string) => `${kind[0].toUpperCase()}${kind.slice(1)}:${title ? ` ${title}` : ""}`);
  s = s.replace(/^:::\s*$/gm, "");

  // What is left of JSX: component tags (PascalCase) and HTML tags, opening or
  // closing. ALL-CAPS placeholders like <OBJECT_ID> are prose and are kept.
  s = s.replace(/<\/?[A-Z][a-z][A-Za-z0-9.]*\b(?:[^>"'{}]|"[^"]*"|'[^']*'|\{[^{}]*\})*\/?>/g, "");
  s = s.replace(/<\/?(?:div|span|p|ul|ol|li|table|thead|tbody|tr|td|th|details|section|figure|figcaption|img|iframe|video|source|nav|sup|sub|center|hr)\b[^>]*\/?>/gi, "");
  // A bare JSX expression line (`{SomeComponent}`) renders nothing in Markdown.
  s = s.replace(/^\s*\{[A-Za-z][\w.]*\}\s*$/gm, "");

  s = s.replace(new RegExp(`${SPAN}(\\d+)${SPAN}`, "g"), (_m, i: string) => spans[Number(i)]);
  return s;
}

/** Clean an MDX body (frontmatter already removed). Fenced code is untouched. */
export function cleanMdx(body: string, ctx: MdxContext = {}): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (prose.length) out.push(cleanProse(prose.join("\n"), ctx));
    prose = [];
  };
  for (const line of body.split("\n")) {
    const m = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence === null && m) {
      flush();
      fence = m[1];
      out.push(line.replace(/^\s+/, ""));
      continue;
    }
    if (fence !== null) {
      out.push(line);
      if (line.trim().startsWith(fence) && line.trim().replace(/[`~]/g, "") === "") fence = null;
      continue;
    }
    prose.push(line);
  }
  flush();
  return out.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
