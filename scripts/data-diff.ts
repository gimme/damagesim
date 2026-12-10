// What the data in data/generated changes from the data last committed: what a patch update has to
// look at. The numbers follow the game files by themselves; this lists the rest.
//
//   * champions, items and runes that came or went, and which champions' data changed at all;
//   * names that came or went on a spell, item or rune: its calculations and values, which the kits,
//     items.ts and runes.ts refer to by name (one in use that went fails scripts/check-kits.ts; one
//     that came may be a mechanic to model);
//   * cast times, ranges and missile speeds that changed: the wiki's where it gives one, so an edit
//     there shows here.
//
// Usage: node scripts/data-diff.ts [commit]     (default: HEAD)

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChampionData, DataMeta, ItemData, RuneData, SpellData } from "../src/engine/data-types.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const GENERATED = "data/generated";

interface Data {
  meta: DataMeta;
  champions: Map<string, ChampionData>;
  items: Map<string, ItemData>;
  runes: Map<string, RuneData>;
}

function load(dir: string): Data {
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const champions = readdirSync(join(dir, "champions")).map((f): ChampionData => read(join("champions", f)));
  return {
    meta: read("meta.json"),
    champions: new Map(champions.map((c) => [c.id, c])),
    items: new Map(Object.entries(read("items.json") as Record<string, ItemData>)),
    runes: new Map((read("runes.json") as RuneData[]).map((r) => [String(r.id), r])),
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

const ref = process.argv[2] ?? "HEAD";
const before = committed(ref);
const after = load(join(ROOT, GENERATED));
if (!before) {
  console.log(`patch ${after.meta.patch}: ${ref} has no data to compare it with`);
  process.exit(0);
}

let out = `patch ${before.meta.patch} → ${after.meta.patch}, from the data of ${ref}\n`;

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
for (const [a, b] of changed) {
  const [sa, sb] = [spellsOf(a), spellsOf(b)];
  const lines: string[] = [];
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
process.stdout.write(out);
