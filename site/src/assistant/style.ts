/**
 * An answer's shape, measured: length and the Markdown structures a reader sees (14 December 2026). Kapa's Sui
 * answers run about 210 words, half with section headings, three quarters with bullets, and a fifth each with
 * numbered steps and tables; ours ran 157 words with almost no headings, steps or tables. The style run
 * (scripts/style-run.ts) prints these for our answers beside Kapa's on the same questions, so a prompt change can be
 * judged on shape before paying for a graded, judged replay.
 */
export interface StyleStats {
  n: number;
  medianChars: number;
  medianWords: number;
  /** Shares of answers, 0 to 100. */
  headings: number;
  bullets: number;
  numbered: number;
  code: number;
  bold: number;
  table: number;
  medianParagraphs: number;
}

/** The answer as the reader sees it, without the source list a replay or judge appends. */
export function answerBody(text: string): string {
  return text.split(/\n\nSources:\n/)[0];
}

export function styleStats(texts: string[]): StyleStats {
  const t = texts.map(answerBody);
  const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0);
  const share = (f: (s: string) => boolean) => (t.length ? Math.round((100 * t.filter(f).length) / t.length) : 0);
  return {
    n: t.length,
    medianChars: median(t.map((s) => s.length)),
    medianWords: median(t.map((s) => s.split(/\s+/).filter(Boolean).length)),
    headings: share((s) => /^#{1,4} /m.test(s)),
    bullets: share((s) => /^\s*[-*] /m.test(s)),
    numbered: share((s) => /^\s*\d+\. /m.test(s)),
    code: share((s) => /```/.test(s)),
    bold: share((s) => /\*\*[^*\n]+\*\*/.test(s)),
    table: share((s) => /^\|.*\|\s*$/m.test(s)),
    medianParagraphs: median(t.map((s) => s.split(/\n\n+/).length)),
  };
}

export function styleRow(label: string, s: StyleStats): string {
  return `| ${label} | ${s.n} | ${s.medianWords} | ${s.medianChars} | ${s.headings}% | ${s.bullets}% | ${s.numbered}% | ${s.table}% | ${s.code}% | ${s.bold}% |`;
}

export const STYLE_HEADER = "| Answers | n | Median words | Median chars | Headings | Bullets | Numbered | Table | Code | Bold |\n|---|---|---|---|---|---|---|---|---|---|";
