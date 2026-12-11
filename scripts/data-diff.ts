// What the data in data/generated changes from the data last committed: what a patch update has to
// look at. The numbers follow the game files by themselves; this lists the rest.
//
//   * champions, items and runes that came or went, and which champions' data changed at all;
//   * names that came or went on a spell, item or rune: its calculations and values, which the kits,
//     items.ts and runes.ts refer to by name (one in use that went fails scripts/check-kits.ts; one
//     that came may be a mechanic to model);
//   * cast times, ranges and missile speeds that changed: the wiki's where it gives one, so an edit
//     there shows here;
//   * values and calculations of a champion's that changed and that its kit doesn't read, by name or
//     through a calculation it names: a shield or a heal the kit leaves out, or a number the kit
//     wrote by hand, which is the old one now (marked where the kit writes the old number). A name
//     two of its spells share counts as read for both;
//   * the patch notes, for every champion, item and rune they list, marking those whose data
//     didn't change: a mechanic or a bug fix isn't in the game files, and a number that changed in
//     the notes and not in the data is one the build doesn't read;
//   * notes new on the wiki's ability, item and rune pages since the data was built: interactions and
//     bugs it documents.
//
// The last three are to go through by hand, line by line, with the wiki's pages at hand
// (scripts/wiki-page.ts prints one). It ends by saying how much there is of each, on lines that
// start with », which the update's run repeats when it's done (scripts/update-data.ts).
//
// Usage: node scripts/data-diff.ts [commit]     (default: HEAD; after an update's data is committed, the commit before it)

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChampionData, DataMeta, ItemData, RuneData, SpellData } from "../src/engine/data-types.ts";
import { COMMON, among, numbersIn, withoutComments, written } from "./kit-numbers.ts";
import { noteHash, patchNotes, wikiNotes } from "./wiki-notes.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const GENERATED = "data/generated";

interface Data {
  meta: DataMeta;
  champions: Map<string, ChampionData>;
  items: Map<string, ItemData>;
  runes: Map<string, RuneData>;
  /** The hashes of the wiki's notes it was built beside, by page; none in data from before they were kept. */
  notes?: Record<string, string[]>;
}

function load(dir: string): Data {
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const champions = readdirSync(join(dir, "champions")).map((f): ChampionData => read(join("champions", f)));
  return {
    meta: read("meta.json"),
    champions: new Map(champions.map((c) => [c.id, c])),
    items: new Map(Object.entries(read("items.json") as Record<string, ItemData>)),
    runes: new Map((read("runes.json") as RuneData[]).map((r) => [String(r.id), r])),
    ...(existsSync(join(dir, "wiki-notes.json")) ? { notes: read("wiki-notes.json") } : {}),
  };
}

/** The data of a commit, unpacked to a temporary folder; null when the commit has none. */
function committed(ref: string): Data | null {
  const tmp = mkdtempSync(join(tmpdir(), "data-diff-"));
  try {
    const tar = execFileSync("git", ["archive", ref, GENERATED], { cwd: ROOT, maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
    execFileSync("tar", ["-x", "-C", tmp], { input: tar });
    return existsSync(join(tmp, GENERATED, "meta.json")) ? load(join(tmp, GENERATED)) : null;
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const only = <T>(a: Map<string, T>, b: Map<string, T>) => [...a].filter(([k]) => !b.has(k)).map(([, v]) => v);
const both = <T>(a: Map<string, T>, b: Map<string, T>) => [...b].filter(([k]) => a.has(k)).map(([k, v]) => [a.get(k)!, v] as const);
const list = (label: string, names: string[]) => (names.length ? `  ${label}: ${names.join(", ")}\n` : "");

/** The names that came and went between two records, as "+ A, B  − C". */
function names(before: Record<string, unknown> = {}, after: Record<string, unknown> = {}): string {
  const came = Object.keys(after).filter((k) => !(k in before));
  const went = Object.keys(before).filter((k) => !(k in after));
  return [came.length ? `+ ${came.join(", ")}` : "", went.length ? `− ${went.join(", ")}` : ""].filter(Boolean).join("  ");
}

/** A value per rank as the tooltip would give it: one number where the ranks agree. */
const perRank = (v: number | number[] | undefined) => (v === undefined ? "none" : Array.isArray(v) ? [...new Set(v)].join("/") : String(v));

const spellsOf = (c: ChampionData) => new Map(c.abilities.flatMap((a) => a.spells.map((s): [string, SpellData] => [s.scriptName, s])));

/** Every number in a value's JSON, and every string. */
function partsOf(value: unknown): { numbers: number[]; strings: string[] } {
  const [numbers, strings] = [new Set<number>(), new Set<string>()];
  JSON.stringify(value, (_, v) => (typeof v === "number" ? numbers.add(v) : typeof v === "string" ? strings.add(v) : 0, v));
  return { numbers: [...numbers], strings: [...strings] };
}
const round = (n: number) => Number(n.toFixed(4));
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * What changed in a spell that the champion's kit doesn't read: not a name the kit writes, nor one
 * that a calculation the kit writes reads. Each as a line, with the kit's text for one whose old
 * number the kit writes.
 */
function unread(x: SpellData, y: SpellData, words: Set<string>, texts: string[]): string[] {
  const all: Record<string, unknown> = { ...y.dataValues, ...y.calcs };
  const read = new Set(Object.keys(all).filter((k) => words.has(k)));
  for (const k of read) for (const s of partsOf(y.calcs?.[k]).strings) if (s in all) read.add(s);
  const before: Record<string, unknown> = { ...x.dataValues, ...x.calcs };
  const out: string[] = [];
  for (const k of Object.keys(all)) {
    if (read.has(k) || !(k in before) || same(before[k], all[k])) continue;
    const [was, is] = [partsOf(before[k]).numbers, partsOf(all[k]).numbers];
    const went = was.filter((n) => !is.some((m) => near(n, m)));
    const came = is.filter((n) => !was.some((m) => near(n, m)));
    // Each old number the kit writes, with the first of its texts that has it.
    const hand = new Map<string, string>();
    for (const text of texts)
      for (const n of numbersIn(text))
        if (!COMMON.has(Number(n)) && among(Number(n), went) && !hand.has(n)) hand.set(n, text.length > 100 ? `${text.slice(0, 100)}…` : text);
    out.push(
      `${y.scriptName} ${k}: ${went.map(round).join("/") || "—"} → ${came.map(round).join("/") || "—"}${[...hand].map(([n, text]) => `\n        the kit writes ${n}: ${text}`).join("")}`,
    );
  }
  return out;
}

const ref = process.argv[2] ?? "HEAD";
const before = committed(ref);
const after = load(join(ROOT, GENERATED));
if (!before) {
  console.log(`patch ${after.meta.patch}: ${ref} has no data to compare it with`);
  process.exit(0);
}

let out = `patch ${before.meta.patch} → ${after.meta.patch}, from the data of ${ref}\n`;
/** What it leaves to go through by hand: how many lines, of what. */
const left: string[] = [];
const entries = (list: string, indent: string) => list.split("\n").filter((l) => l.startsWith(indent) && l[indent.length] !== " ").length;
// Nothing to compare: nothing new, or the update's data is what the commit has already.
const unchanged = same([...before.champions], [...after.champions]) && same([...before.items], [...after.items]) && same([...before.runes], [...after.runes]);

const changed = both(before.champions, after.champions).filter(([a, b]) => !same(a, b));
out += `\nchampions: ${changed.length} of ${after.champions.size} changed\n`;
out += list(
  "new",
  only(after.champions, before.champions).map((c) => c.name),
);
out += list(
  "gone",
  only(before.champions, after.champions).map((c) => c.name),
);
out += list(
  "changed",
  changed.map(([, c]) => c.name),
);

let renamed = "";
let timing = "";
let passed = "";
for (const [a, b] of changed) {
  const [sa, sb] = [spellsOf(a), spellsOf(b)];
  const lines: string[] = [];
  const kit = join(ROOT, `src/kits/champions/${b.id}.ts`);
  if (existsSync(kit)) {
    const source = readFileSync(kit, "utf8");
    const words = new Set(withoutComments(source).match(/[A-Za-z_{][\w{}]*/g) ?? []);
    const texts = written(source);
    const its = both(sa, sb).flatMap(([x, y]) => unread(x, y, words, texts));
    if (its.length) passed += `  ${b.name}\n${its.map((l) => `    ${l}\n`).join("")}`;
  }
  const spells = names(Object.fromEntries(sa), Object.fromEntries(sb));
  if (spells) lines.push(`spells  ${spells}`);
  for (const [x, y] of both(sa, sb)) {
    for (const [kind, key] of [
      ["calculations", "calcs"],
      ["values", "dataValues"],
    ] as const) {
      const n = names(x[key], y[key]);
      if (n) lines.push(`${y.scriptName} ${kind}  ${n}`);
    }
    for (const [label, key] of [
      ["cast time", "castTime"],
      ["range", "castRange"],
      ["missile speed", "missileSpeed"],
    ] as const)
      if (!same(x[key], y[key])) timing += `  ${b.name} ${y.name} (${y.scriptName}): ${label} ${perRank(x[key])} → ${perRank(y[key])}\n`;
  }
  if (lines.length) renamed += `  ${b.name}\n${lines.map((l) => `    ${l}\n`).join("")}`;
}

const items = both(before.items, after.items).filter(([a, b]) => !same(a, b));
out += `\nitems: ${items.length} of ${after.items.size} changed\n`;
out += list(
  "new",
  only(after.items, before.items).map((i) => `${i.name} (${i.id})`),
);
out += list(
  "gone",
  only(before.items, after.items).map((i) => `${i.name} (${i.id})`),
);
out += list(
  "changed",
  items.map(([, i]) => i.name),
);
for (const [a, b] of items) {
  const lines = [
    ["calculations", names(a.calcs, b.calcs)],
    ["values", names(a.dataValues, b.dataValues)],
    ["stats", names(a.stats, b.stats)],
  ].filter(([, n]) => n);
  if (lines.length) renamed += `  ${b.name} (item ${b.id})\n${lines.map(([kind, n]) => `    ${kind}  ${n}\n`).join("")}`;
}

const runes = both(before.runes, after.runes).filter(([a, b]) => !same(a, b));
out += `\nrunes: ${runes.length} of ${after.runes.size} changed\n`;
out += list(
  "new",
  only(after.runes, before.runes).map((r) => `${r.name} (${r.id})`),
);
out += list(
  "gone",
  only(before.runes, after.runes).map((r) => `${r.name} (${r.id})`),
);
out += list(
  "changed",
  runes.map(([, r]) => r.name),
);
for (const [a, b] of runes) {
  const lines = [
    ["calculations", names(a.calcs, b.calcs)],
    ["values", names(a.values, b.values)],
    ["place", a.tree === b.tree && a.row === b.row ? "" : `${a.tree} row ${a.row} → ${b.tree} row ${b.row}`],
  ].filter(([, n]) => n);
  if (lines.length) renamed += `  ${b.name} (rune ${b.id})\n${lines.map(([kind, n]) => `    ${kind}  ${n}\n`).join("")}`;
}

if (renamed) out += `\nnames that came (+) or went (−):\n${renamed}`;
if (timing) out += `\ncast times, ranges and missile speeds:\n${timing}`;
if (passed) {
  out += `\nchanged, and not read by the champion's kit (left out of it, or written in it by hand):\n${passed}`;
  left.push(`${entries(passed, "    ")} changed values that the kits don't read`);
}

// What the wiki has that the game files haven't, from the pages as downloaded.
const cache = join(ROOT, "data/raw/wiki/pages.json");
if (existsSync(cache)) {
  const pages = JSON.parse(readFileSync(cache, "utf8")).pages;
  const later = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }) > 0;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  // Whatever changed, came or went: the update read something for it.
  const touched = {
    Champions: [...changed.map(([, c]) => c), ...only(after.champions, before.champions), ...only(before.champions, after.champions)].flatMap((c) => [
      c.name,
      c.id,
    ]),
    Items: [...items.map(([, i]) => i), ...only(after.items, before.items), ...only(before.items, after.items)].map((i) => i.name),
    Runes: [...runes.map(([, r]) => r), ...only(after.runes, before.runes), ...only(before.runes, after.runes)].map((r) => r.name),
  };
  const notes = patchNotes(pages).filter((n) => later(n.patch, before.meta.patch) && !later(n.patch, after.meta.patch));
  // Every line of theirs, to read against what the update did: the numbers the build reads follow by
  // themselves, a mechanic or a bug fix doesn't. One whose data didn't change at all is marked: what
  // its lines say, the update took nothing in for.
  // A patch between the two that the wiki has no notes for (as far as they are of one year): its
  // pages may not describe the patch yet, and what its audits compare the kits with is then the last.
  const [[major, from], [to, minor]] = [before.meta.patch.split(".").map(Number), after.meta.patch.split(".").map(Number)];
  const without = Array.from({ length: Math.max(0, major === to ? minor - from : 0) }, (_, k) => `${major}.${from + 1 + k}`).filter(
    (patch) => !notes.some((n) => n.patch === patch),
  );
  if (without.length) {
    out += `\nno patch notes on the wiki for ${without.join(", ")}\n`;
    left.push(
      `The wiki has no patch notes for ${without.join(", ")}: its pages may describe the patch before, and a wiki audit that disagrees with the new data is then the wiki's lag. Run the update again when it has them`,
    );
  }
  if (notes.length) {
    left.push(`${notes.reduce((n, note) => n + note.lines.length, 0)} lines of patch notes (${[...new Set(notes.map((n) => n.patch))].join(", ")})`);
    out += `\nthe patch notes of ${[...new Set(notes.map((n) => n.patch))].join(", ")}:\n`;
    for (const title of new Set(notes.map((n) => n.title))) {
      const its = notes.filter((n) => n.title === title);
      const read = its.some((n) => n.names.some((name) => touched[n.kind].some((x) => norm(x) === norm(name))));
      out += `  ${title}${read ? "" : "  (nothing changed in its data)"}\n${its.flatMap((n) => n.lines.map((l) => `    ${n.patch}  ${l}\n`)).join("")}`;
    }
  }

  if (before.notes) {
    let fresh = "";
    for (const [name, lines] of wikiNotes(pages)) {
      const known = new Set(before.notes[name]);
      const added = lines.filter((l) => !known.has(noteHash(l)));
      if (added.length) fresh += `  ${name}${before.notes[name] ? "" : " (a new page)"}\n${added.map((l) => `    + ${l}\n`).join("")}`;
    }
    if (fresh) {
      out += `\nnew in the wiki's notes:\n${fresh}`;
      left.push(`${entries(fresh, "    ")} new notes on the wiki's pages`);
    }
  } else out += `\nthe data of ${ref} was built before the wiki's notes were kept: new ones are listed from the next update on\n`;
}
if (unchanged && !left.length)
  left.push(
    `The champions, items and runes are the same as ${ref}'s, and the wiki's notes: nothing to go through. If the update's data is committed already, compare with the commit before it (--since <commit>)`,
  );
out += `\n${left.map((l) => `» ${l}\n`).join("")}`;
process.stdout.write(out);
