// Every number written by hand is still the game's or the wiki's.
//
// The numbers the simulator calculates with are read from the patch's data by name. But a kit also
// writes numbers out: in its notes ("at 25% effectiveness"), and where the game files have no value
// to read, in its expressions (a tick every 0.25s, a missile at 1450, a hit 0.5s after the cast), from
// the wiki. So does an item's or rune's description ("+12 AD plus 3 per statue"). A patch or a wiki
// edit that changes such a number changes nothing here, and nothing said so.
//
// This looks each of them up: a number written in a kit should be among its champion's data or on
// its ability pages on the wiki, one in an item's or rune's description among its data or on its
// wiki pages (as written, or as the percentage or the fraction of it). One that is in neither is
// listed: it has gone stale, to be fixed, or it's the kit's own (worked out from others, a guess it
// says is one, a bound), to be listed in REVIEWED with what it is. The audit fails (exit code 1)
// while one is neither.
//
// That can't tell which of a champion's numbers a written one was meant to be, only that it's still
// one of them: a 25% that became 30% passes while another 25 is on the champion's pages. So it also
// lists, without failing, the written numbers that one of their wiki pages has fewer of than when the
// data was last committed (gone, or one of two: a 25% effectiveness beside a 25% AD ratio), by the
// pages' numbers the build recorded (data/generated/wiki-numbers.json): the update is when to look
// at those. It leaves 0 to 5 and 100 alone: counts, halves and percentages of
// anything.
//
// Usage: node scripts/audit-numbers.ts [Champion ...] [--all]     (the wiki's pages come with npm run data)
//   --all     also list the reviewed and the unverified

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { loadGameData } from "../src/node/load.ts";
import { loadAllKits } from "../src/node/kits.ts";
import { Sim } from "../src/engine/sim.ts";
import { hasItemModel } from "../src/engine/items.ts";
import { hasRuneModel } from "../src/engine/runes.ts";
import { WIKI_CACHE } from "./fetch-wiki.ts";
import { wikiNumbers } from "./wiki-notes.ts";

/** Numbers that are the kit's own, checked by hand. Key: "<champion id, or item or rune name> <number>". */
const REVIEWED: Record<string, string> = {
  "Annie 180": "a bound: the most aura ticks a step can ask for",
  "Caitlyn 1.375": "the wiki's 0.375s cast and 1s channel",
  "Elise 3600": "a form she's in until she leaves it",
  "Galio 2.25": "the wiki's 1.25s channel, ~0.8s leap and ~0.2s dash",
  "Garen 14.15": "measured in the practice tool, as its note says (the wiki has ~6.5%, as a bug)",
  "Gnar 715": "(2500² − 1400²) / (2 × 3000): where the wiki's boomerang has slowed to 1400",
  "Hecarim 3.25": "the rank 5 cooldown less dv.RampageCooldownReduction a stack",
  "JarvanIV 1450": "the flag's speed in the game files, which the built data hasn't",
  "Jhin 0.7025": "the game's stat growth curve (statProgression in calc.ts)",
  "KogMaw 0.83": "0.833 rounded: the wiki's 50% over 60% missing health",
  "Malzahar 17": "levels 1 to 18",
  "MasterYi 18.75": "the data's 75% of the wiki's 25%",
  "MasterYi 131.25": "75% and three repeats of 18.75%",
  "Pantheon 4.35": "the wiki's 0.1s cast, 2s channel and 2.25s leap",
  "Pantheon 4.25": "a moment before he lands at 4.35s",
  "Rell 1.125": "the wiki's 0.625s leap and ~0.5s slide",
  "Shaco 4.1": "a moment after the clone's explosion at 4s",
  "Singed 19": "the tooltip's 4.75s of 4 ticks a second",
  "Sylas 6400": "twice the wiki's 3200 deceleration",
  "Vayne 0.24": "the wiki's 475 knockback at 2000 speed",
  "Veigar 0.0001": "a floor above zero for the cooldown",
  "Veigar 33": "where +1.5% per 1% missing health has doubled the damage",
  "Vi 99": "stacks never reached without Denting Blows",
  "Warwick 140": "twice the wiki's 70",
  "Warwick 220": "twice the wiki's 110",
  "Yasuo 1.33": "a third of the 4s it starts at, the wiki's most reduction",
  "Yunara 8.5": "34 ticks of 0.25s: its range at the bead's 150 units/s, and its 1s linger",
  "Zeri 999": "a charge she holds until she uses it",
  "Jack Of All Trades 10": "the stat counts its values are named for (Adaptive5, Adaptive10)",
  "Triple Tonic 25": "the Elixir of Force's, read from that item's data",
  "Triple Tonic 60": "the Elixir of Force's, read from that item's data",
};

/**
 * Numbers nobody has checked: right or stale, the audit can't tell. They don't fail it; --all lists
 * them. One checked moves to REVIEWED, is corrected, or is just taken off this list.
 */
const UNVERIFIED = new Set([
  // A kit gives the wiki or a measurement as their source, and they aren't on its ability pages now.
  "Annie 1.74",
  "Annie 0.74",
  "Heimerdinger 0.125",
  "Ivern 0.625",
  "Malzahar 0.665",
  "Malzahar 0.891",
  "Nasus 0.26",
  "Nasus 1.26",
  "Nautilus 0.264",
  "Nilah 1.05",
  "Singed 0.693",
  "Swain 0.066",
  "Xerath 0.53",
  "Xerath 0.627",
  "Zeri 15.6",
  // A wiki page of their champion's had fewer of them at 16.24 than at 16.20, before such changes were
  // listed at an update: perhaps another thing's number.
  "Diana 0.5",
  "Ezreal 750",
  "Ivern 0.5",
  "KSante 0.8",
  "Kaisa 0.4",
  "Locke 0.5",
  "Maokai 300",
  "Nidalee 30",
  "Taliyah 25",
  "Varus 0.5",
  "Velkoz 7",
  "Velkoz 0.2",
  "Vi 90",
  "MonkeyKing 0.2",
  "Zoe 6",
  "Briar 25",
  "Briar 0.25",
  "Locke 20",
  "Locke 40",
  "Maokai 0.25",
  "Shaco 0.5",
  "Velkoz 2.6",
  "Yuumi 0.5",
]);

if (!existsSync(WIKI_CACHE)) {
  console.error("No wiki pages: npm run data downloads them.");
  process.exit(1);
}
const data = loadGameData();
await loadAllKits();
/** The numbers on the wiki's pages now, and as the data last committed recorded them (none before it did). */
const wiki = wikiNumbers(
  JSON.parse(readFileSync(WIKI_CACHE, "utf8")).pages,
  Object.values(data.items).map((i) => i.name),
);
const before: Record<string, number[]> | null = (() => {
  try {
    return JSON.parse(
      execFileSync("git", ["show", "HEAD:data/generated/wiki-numbers.json"], {
        cwd: import.meta.dirname,
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "ignore"],
      }).toString(),
    );
  } catch {
    return null;
  }
})();
const showAll = process.argv.includes("--all");
const wanted = process.argv
  .slice(2)
  .filter((a) => !a.startsWith("--"))
  .map((a) => a.toLowerCase());

const NUMBER = /\d+(?:\.\d+)?/g;
const COMMON = new Set([0, 1, 2, 3, 4, 5, 100]);

/** Every number in a value's JSON. */
function numbersOf(value: unknown): number[] {
  const out = new Set<number>();
  JSON.stringify(value, (_, v) => (typeof v === "number" ? (out.add(v), v) : v));
  return [...out];
}

/** Whether a written number is one of them: as it is, as a percentage of one or the fraction a percentage is. */
function among(n: number, have: number[]): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * Math.max(1e-3, Math.abs(b));
  return have.some((v) => near(v, n) || near(v * 100, n) || near(v, n * 100));
}

let checked = 0;
let findings = 0;
let reviewed = 0;
let unverified = 0;
/** Written numbers a wiki page of theirs has fewer of than when the data was last committed. */
let gone = "";

/** The written numbers of `texts` that aren't in the `data` or on the wiki pages `on`, each with the text it's in. */
function audit(owner: string, heading: string, texts: string[], data: unknown, on: string[]) {
  const have = [...numbersOf(data), ...on.flatMap((page) => wiki.get(page) ?? [])];
  // What each of its pages has fewer of than it had (none of it, for a page that's gone).
  const times = (ns: number[] | undefined, n: number) => ns?.filter((x) => x === n).length ?? 0;
  const went = on
    .map((page) => [page, [...new Set(before?.[page] ?? [])].filter((n) => times(wiki.get(page), n) < times(before![page], n))] as const)
    .filter(([, ns]) => ns.length);
  const left: string[] = [];
  const lines: string[] = [];
  const seen = new Set<number>();
  for (const text of texts) {
    // Without the names it refers to (dv.Effect5Amount, spell['SylasE2'], Q{1300u}) and what a template fills in.
    const bare = text.replace(/\$\{[^}]*\}/g, " ").replace(/[A-Za-z_{][\w.'[\]{}]*/g, " ");
    for (const m of bare.matchAll(NUMBER)) {
      const n = Number(m[0]);
      if (COMMON.has(n)) continue;
      checked++;
      if (seen.has(n)) continue;
      seen.add(n);
      const from = went.filter(([, ns]) => among(n, ns)).map(([page]) => page);
      if (from.length) left.push(`  ${m[0].padEnd(8)} fewer on ${from.join(", ")}: ${text.length > 90 ? `${text.slice(0, 90)}…` : text}`);
      const pending = UNVERIFIED.has(`${owner} ${m[0]}`);
      if (!pending && among(n, have)) continue;
      const why = pending ? "unverified" : REVIEWED[`${owner} ${m[0]}`];
      if (pending) unverified++;
      else if (why) reviewed++;
      else findings++;
      if (!why || showAll) lines.push(`  ${m[0].padEnd(8)} ${why ? `(${why}) ` : ""}${text.length > 110 ? `${text.slice(0, 110)}…` : text}`);
    }
  }
  if (lines.length) console.log(`${heading}\n${lines.join("\n")}`);
  if (left.length) gone += `${heading}\n${left.join("\n")}\n`;
}

/** The wiki pages a champion's, an item's or a rune's numbers are looked up on, then and now. */
const pagesOf = (match: (page: string) => boolean) => [...new Set([...wiki.keys(), ...Object.keys(before ?? {})])].filter(match);

// ---------------------------------------------------------------- kits

/** A kit's strings (notes, expressions) and the numbers it gives its timings and counts directly; not its options' bounds or its comments. */
function written(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const out: string[] = [];
  for (const m of code.matchAll(
    /(`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(?:delay|interval|travel|duration|hits|maxHits|castTime|lockout|attackLockout|cooldown|recastDelay|n):\s*(-?\d+(?:\.\d+)?)/g,
  ))
    out.push(m[1] ? m[1].slice(1, -1) : m[2]);
  return out;
}

for (const c of data.championIndex) {
  if (wanted.length && !wanted.includes(c.id.toLowerCase()) && !wanted.includes(c.name.toLowerCase())) continue;
  const file = new URL(`../src/kits/champions/${c.id}.ts`, import.meta.url);
  if (!existsSync(file)) continue;
  audit(
    c.id,
    c.name,
    written(readFileSync(file, "utf8")),
    data.champions[c.id],
    pagesOf((page) => page.startsWith(`${c.name}: `)),
  );
}

// ---------------------------------------------------------------- item and rune descriptions

if (!wanted.length) {
  for (const item of Object.values(data.items).filter((i) => hasItemModel(i.id) && i.inStore)) {
    // What it says for a ranged champion and for a melee one.
    const texts = ["Ahri", "Garen"].flatMap((champion) => {
      const d = new Sim(data, { champion, items: [item.id], combo: [] }).effects.find((e) => e.source === "item" && e.description)?.description;
      return d ? [d] : [];
    });
    audit(item.name, `${item.name} (item)`, [...new Set(texts)], item, [`${item.name} (item)`]);
  }
  for (const rune of data.runes.filter((r) => hasRuneModel(r.id))) {
    const d = new Sim(data, { champion: "Ahri", runes: [rune.id], combo: [] }).effects.find((e) => e.source === "rune" && e.description)?.description;
    if (d) audit(rune.name, `${rune.name} (rune)`, [d], rune, [`${rune.name} (rune)`]);
  }
}

if (gone)
  console.log(
    `\nwritten by hand, and fewer on a wiki page of theirs than when the data was last committed (to look at; they don't fail the audit):\n${gone.trimEnd()}`,
  );
else if (!before) console.log("\nthe data last committed has no record of the wiki's numbers: what goes from its pages is listed from the next update on");
console.log(
  `\n${checked} numbers written by hand, ${findings} in neither the data nor the wiki${reviewed ? `, ${reviewed} reviewed` : ""}${unverified ? `, ${unverified} unverified (--all lists them)` : ""}.`,
);
process.exit(findings ? 1 : 0);
