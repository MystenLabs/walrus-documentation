/**
 * Words for the lexical index. Same stop list as tools/pi-evals/src/local-docs.ts
 * so the two indexes agree on what a term is, plus a light suffix fold.
 *
 * The fold exists because questions and pages phrase the same thing differently:
 * "how do I sponsor a transaction" against a page titled "Sponsored
 * Transactions". It is deliberately crude (no dictionary, no Porter rules); it
 * only has to map both sides to the same key, not produce a real stem.
 */

const WORD = /[a-z0-9_]+/g;
const STOP = new Set(`a an and are as at be been but by can do does for from has have how i if in into is it
its may must not of on or should so than that the their then there these this those to
use used using was were what when where which who why will with you your`.split(/\s+/));

export function fold(w: string): string {
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  // "self-host(ed)" is hosting: without this, "self" (rare, and only on the
  // Walrus Memory relayer pages) outweighs what is being hosted, and "self-host
  // publisher" finds the relayer instead of the publisher.
  const lower = text.toLowerCase().replace(/\bself[\s-]?host/g, "host");
  for (const raw of lower.match(WORD) ?? []) {
    if (raw.length < 2 || STOP.has(raw)) continue;
    out.push(fold(raw));
    // `sui::transfer::public_transfer` should match "public transfer" too.
    if (raw.includes("_")) for (const part of raw.split("_")) if (part.length > 1 && !STOP.has(part)) out.push(fold(part));
  }
  return out;
}
