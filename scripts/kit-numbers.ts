// The numbers a kit writes by hand, for what looks them up: the audit of them (audit-numbers.ts) and
// the report of what an update changes (data-diff.ts).

export const NUMBER = /\d+(?:\.\d+)?/g;
/** Counts, halves and percentages of anything: nothing to look up. */
export const COMMON = new Set([0, 1, 2, 3, 4, 5, 100]);

/** A kit's code without its comments. */
export const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/**
 * What a kit writes: its strings (notes, expressions) and the numbers it gives a property directly
 * (a delay, a count of hits, an on-hit share); not its comments, nor the bounds of its options and
 * charges (default, min, max, step) or the item an option shows.
 */
export function written(source: string): string[] {
  const out: string[] = [];
  for (const m of withoutComments(source).matchAll(
    /(`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(?<![\w.])(?!(?:default|min|max|step|item):)[A-Za-z_]\w*:\s*(-?\d+(?:\.\d+)?)/g,
  ))
    out.push(m[1] ? m[1].slice(1, -1) : m[2]);
  return out;
}

/** The numbers of a written text as it has them, without the names it refers to (dv.Effect5Amount, spell['SylasE2'], Q{1300u}) and what a template fills in. */
export const numbersIn = (text: string): string[] =>
  text
    .replace(/\$\{[^}]*\}/g, " ")
    .replace(/[A-Za-z_{][\w.'[\]{}]*/g, " ")
    .match(NUMBER) ?? [];

/** Whether a written number is one of them: as it is, as a percentage of one or the fraction a percentage is. */
export function among(n: number, have: number[]): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * Math.max(1e-3, Math.abs(b));
  return have.some((v) => near(v, n) || near(v * 100, n) || near(v, n * 100));
}
