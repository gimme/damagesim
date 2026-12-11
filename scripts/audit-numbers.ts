// Every number written by hand is still the game's or the wiki's.
//
// The numbers the simulator calculates with are read from the patch's data by name. But a kit also
// writes numbers out: in its notes ("at 25% effectiveness"), and where the game files have no value
// to read, in its expressions and properties (a tick every 0.25s, a missile at 1450, a hit 0.5s after
// the cast, on-hit effects at 25%), from the wiki. So does an item's or rune's description ("+12 AD
// plus 3 per statue"). A patch or a wiki edit that changes such a number changes nothing here, and
// nothing said so.
//
// This looks each of them up: a number written in a kit should be among its champion's data or on
// its ability pages on the wiki, one in an item's or rune's description among its data or on its
// wiki pages (as written, or as the percentage or the fraction of it; a time the wiki rounds up to a
// game tick, as it shows it). One that is in neither is listed: it has gone stale, to be fixed, or
// it's the kit's own (worked out from others, a guess it says is one, a bound), to be listed in
// REVIEWED with what it is. The audit fails (exit code 1) while one is neither. A number in REVIEWED
// counts as the kit's own also where the champion has the same number for something else.
//
// That can't tell which of a champion's numbers a written one was meant to be, only that it's still
// one of them: a 25% that became 30% passes while another 25 is on the champion's pages. So it also
// lists, without failing, the written numbers that one of their wiki pages has fewer of than when the
// data was last committed (gone, or one of two: a 25% effectiveness beside a 25% AD ratio), by the
// pages' numbers the build recorded (data/generated/wiki-numbers.json): the update is when to look
// at those. It leaves 0 to 5 and 100 alone: counts, halves and percentages of
// anything.
//
// Usage: node scripts/audit-numbers.ts [Champion ...] [--all] [--since=<commit>]     (the wiki's pages come with npm run data)
//   --all     also list the reviewed and the unverified
//   --since   the commit whose record of the wiki's numbers to compare with (default: HEAD)

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { loadGameData } from "../src/node/load.ts";
import { loadAllKits } from "../src/node/kits.ts";
import { Sim } from "../src/engine/sim.ts";
import { hasItemModel } from "../src/engine/items.ts";
import { hasRuneModel } from "../src/engine/runes.ts";
import { WIKI_CACHE } from "./fetch-wiki.ts";
import { wikiNumbers } from "./wiki-notes.ts";
import { COMMON, among, numbersIn, written } from "./kit-numbers.ts";

/** Numbers that are the kit's own, checked by hand. Key: "<champion id, or item or rune name> <number>". */
const REVIEWED: Record<string, string> = {
  "Annie 180": "a bound: the most aura ticks a step can ask for",
  "Ashe 99": "every attack while Ranger's Focus lasts",
  "Azir 99": "every attack while a soldier stands",
  "Briar 0.25": "a guess, as its comment says: how far the wall is isn't the data's (the whole 575 units at 1800 take 0.32s)",
  "Caitlyn 1.375": "the wiki's 0.375s cast and 1s channel",
  "Diana 0.5": "a guess, as its note says: how far apart the orbs reach a target in melee range is in neither",
  "Elise 3600": "a form she's in until she leaves it",
  "Galio 2.25": "the wiki's 1.25s channel, ~0.8s leap and ~0.2s dash",
  "Garen 14.15": "measured in the practice tool, as its note says (the wiki has ~6.5%, as a bug)",
  "Gnar 715": "(2500² − 1400²) / (2 × 3000): where the wiki's boomerang has slowed to 1400",
  "Heimerdinger 30": "a bound: the most seconds a step can keep a turret on the target",
  "Hecarim 3.25": "the rank 5 cooldown less dv.RampageCooldownReduction a stack",
  "JarvanIV 1450": "the flag's speed in the game files, which the built data hasn't",
  "KSante 0.8": "a guess, as its comment says: the pull over a wall has no fixed length (the wiki's strike is 0.125s into the airborne after it)",
  "Jhin 0.7025": "the game's stat growth curve (statProgression in calc.ts)",
  "KogMaw 0.83": "0.833 rounded: the wiki's 50% over 60% missing health",
  "Malzahar 17": "levels 1 to 18",
  "MasterYi 18.75": "the data's 75% of the wiki's 25%",
  "MasterYi 131.25": "75% and three repeats of 18.75%",
  "Mel 0.25":
    "the orb's stop where its travel ends: the 26.3 patch notes' End of Travel Linger Duration (0.5s ⇒ 0.25s), which the data and the wiki's page haven't",
  "Mel 0.75": "the kit's own default: the field's 230 radius ahead of the orb and behind it at 1100, and the 0.25s it lingers (0.67s), in eighths",
  "Mel 999": "a mark with no cap on its stacks",
  "MonkeyKing 0.2": "a guess, as its comment says: Nimbus Strike's dash has no speed in the data or on the wiki",
  "Nautilus 0.264": "the wiki's third wave at 0.561s less its second at 0.297s",
  "Pantheon 4.35": "the wiki's 0.1s cast, 2s channel and 2.25s leap",
  "Pantheon 4.25": "a moment before he lands at 4.35s",
  "Rell 1.125": "the wiki's 0.625s leap and ~0.5s slide",
  "Shaco 4.1": "a moment after the clone's explosion at 4s",
  "Singed 19": "the tooltip's 4.75s of 4 ticks a second",
  "Singed 30": "a bound: the most seconds a step can keep the trail on the target",
  "Swain 30": "a bound: the most seconds a step can keep the drain on the target",
  "Sylas 6400": "twice the wiki's 3200 deceleration",
  "Vayne 0.24": "the wiki's 475 knockback at 2000 speed",
  "Veigar 0.0001": "a floor above zero for the cooldown",
  "Veigar 33": "where +1.5% per 1% missing health has doubled the damage",
  "Vi 99": "stacks never reached without Denting Blows",
  "Warwick 140": "twice the wiki's 70",
  "Warwick 220": "twice the wiki's 110",
  "Yorick 30": "a bound: the most seconds of his pets' attacks a step can ask for",
  "Yorick 17": "levels 1 to 18",
  "Yasuo 1.33": "a third of the 4s it starts at, the wiki's most reduction",
  "Yunara 8.5": "34 ticks of 0.25s: its range at the bead's 150 units/s, and its 1s linger",
  "Zeri 999": "a charge she holds until she uses it",
  "Zeri 15.6": "15.625 rounded: the data's attack cast time of 0.25s in its 1.6s attack time",
  "Jack Of All Trades 10": "the stat counts its values are named for (Adaptive5, Adaptive10)",
  "Triple Tonic 25": "the Elixir of Force's, read from that item's data",
  "Triple Tonic 60": "the Elixir of Force's, read from that item's data",
};

/**
 * Numbers nobody could check: right or stale, the audit can't tell. They don't fail it; --all lists
 * them. One checked moves to REVIEWED, is corrected, or is just taken off this list.
 */
const UNVERIFIED = new Set([
  // A pet's, which a kit has from the wiki's section on the champion's pets: no ability page has
  // them, nor the champion's game file (the pet's own isn't downloaded).
  "Annie 1.74",
  "Annie 0.74",
  "Annie 0.625",
  "Heimerdinger 0.125",
  "Ivern 0.5",
  "Ivern 0.625",
  "Malzahar 0.665",
  "Malzahar 0.891",
  "Yorick 0.54",
  "Yorick 0.96",
  // The burst after the spin: the wiki has the spin over 1 second and the burst "then".
  "Nilah 1.05",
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
const since = process.argv.find((a) => a.startsWith("--since="))?.slice(8) ?? "HEAD";
const before: Record<string, number[]> | null = (() => {
  try {
    return JSON.parse(
      execFileSync("git", ["show", `${since}:data/generated/wiki-numbers.json`], {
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

/** Every number in a value's JSON. */
function numbersOf(value: unknown): number[] {
  const out = new Set<number>();
  JSON.stringify(value, (_, v) => (typeof v === "number" ? (out.add(v), v) : v));
  return [...out];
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
    for (const num of numbersIn(text)) {
      const n = Number(num);
      if (COMMON.has(n)) continue;
      checked++;
      if (seen.has(n)) continue;
      seen.add(n);
      const from = went.filter(([, ns]) => among(n, ns)).map(([page]) => page);
      if (from.length) left.push(`  ${num.padEnd(8)} fewer on ${from.join(", ")}: ${text.length > 90 ? `${text.slice(0, 90)}…` : text}`);
      // The kit's own is listed as that, also where the champion has the number for something else.
      const pending = UNVERIFIED.has(`${owner} ${num}`);
      const why = pending ? "unverified" : REVIEWED[`${owner} ${num}`];
      if (!why && among(n, have)) continue;
      if (pending) unverified++;
      else if (why) reviewed++;
      else findings++;
      if (!why || showAll) lines.push(`  ${num.padEnd(8)} ${why ? `(${why}) ` : ""}${text.length > 110 ? `${text.slice(0, 110)}…` : text}`);
    }
  }
  if (lines.length) console.log(`${heading}\n${lines.join("\n")}`);
  if (left.length) gone += `${heading}\n${left.join("\n")}\n`;
}

/** The wiki pages a champion's, an item's or a rune's numbers are looked up on, then and now. */
const pagesOf = (match: (page: string) => boolean) => [...new Set([...wiki.keys(), ...Object.keys(before ?? {})])].filter(match);

// ---------------------------------------------------------------- kits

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
    `\nwritten by hand, and fewer on a wiki page of theirs than in the data of ${since} (to look at; they don't fail the audit):\n${gone.trimEnd()}\n\n» ${gone.split("\n").filter((l) => l.startsWith("  ")).length} numbers written by hand that a wiki page has fewer of`,
  );
else if (!before) console.log(`\nthe data of ${since} has no record of the wiki's numbers: what goes from its pages is listed from the next update on`);
console.log(
  `\n${checked} numbers written by hand, ${findings} in neither the data nor the wiki${reviewed ? `, ${reviewed} reviewed` : ""}${unverified ? `, ${unverified} unverified (--all lists them)` : ""}.`,
);
process.exit(findings ? 1 : 0);
