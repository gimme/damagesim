// Core engine tests. Expected values are derived by hand from the game data / wiki formulas (first for
// 16.20). The tests run on the current patch's data: a patch that changes a number here means working
// its expected value out again.

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGameData } from "../src/node/load.ts";
import { loadAllKits } from "../src/node/kits.ts";
import { simulate, Sim, resolveRanks, type Scenario, type TargetSpec } from "../src/engine/sim.ts";
import { effectiveResist, resistMultiplier } from "../src/engine/damage.ts";
import { computeStats, emptyMods, levelStats } from "../src/engine/stats.ts";
import { statProgression, evalPart } from "../src/engine/calc.ts";
import { compile } from "../src/engine/expr.ts";
import { clampCombo, critMarking, fitCombo, fitCrit, formatCombo, markCrit, parseCombo, rollsCrits } from "../src/engine/combo.ts";
import { getKit } from "../src/kits/index.ts";
import { combineAmps } from "../src/engine/sim.ts";
import {
  activePlace,
  builtFrom,
  componentCandidates,
  conflicts,
  defaultCandidates,
  isComponent,
  optimizeItems,
  rankItems,
  rankItemSets,
  searchItemSets,
  upgradeRoom,
  withActiveSteps,
  type ItemSet,
} from "../src/engine/analysis.ts";
import { findItem } from "../src/engine/gamedata.ts";
import { TARGET_PRESETS, itemsAtLevel, presetShardHp } from "../src/engine/presets.ts";
import type { ItemData } from "../src/engine/data-types.ts";
import { stackedStats } from "../src/engine/items.ts";
import { formatNumber, itemText, renderTooltip, runeText } from "../src/engine/tooltip.ts";
import { choosePrimary, chooseSecondary, onRunePage, pageRunes, pickRune, pickShard, settledPage, treePicks, type RunePage } from "../src/engine/rune-page.ts";
import { DEMO_STATE, toScenario } from "../src/web/state.ts";

const data = loadGameData();
await loadAllKits();
const near = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);
const dummy = { maxHp: 2000, armor: 0, mr: 0 };
/** A squishy that buys Guardian Angel and Banshee's Veil as its last two items, at 16 and 18. */
const guarded: TargetSpec = { preset: "squishy", items: [null, null, null, null, "Guardian Angel", "Banshee's Veil"] };

test("resist multiplier for positive and negative resist", () => {
  near(resistMultiplier(100), 0.5);
  near(resistMultiplier(0), 1);
  near(resistMultiplier(-50), 2 - 100 / 150);
});

test("penetration order: flat reduction, % reduction, % pen, flat pen", () => {
  // 100 armor (60 base + 40 bonus), 10 flat reduction, 30% reduction, 35% pen, 18 lethality.
  // 100 → 90 → 63 → 40.95 → 22.95
  near(effectiveResist({ base: 60, bonus: 40 }, { flat: 10, percent: 0.3 }, { percent: 0.35, bonusPercent: 0, flat: 18 }), 22.95);
  // Penetration never takes armor below zero; reduction can.
  near(effectiveResist({ base: 20, bonus: 0 }, { flat: 0, percent: 0 }, { percent: 0, bonusPercent: 0, flat: 50 }), 0);
  near(effectiveResist({ base: 20, bonus: 0 }, { flat: 30, percent: 0.5 }, { percent: 0.4, bonusPercent: 0, flat: 10 }), -10);
  // Bonus-only percent penetration.
  near(effectiveResist({ base: 50, bonus: 50 }, { flat: 0, percent: 0 }, { percent: 0, bonusPercent: 0.5, flat: 0 }), 75);
});

test("stat growth curve", () => {
  near(statProgression(1), 0);
  near(statProgression(18), 1);
  // Level 11: n=10 → 10 × (0.7025 + 0.175) = 8.775 of 17
  near(statProgression(11) * 17, 8.775, 1e-9);
  const ahri = data.champions.Ahri;
  near(levelStats(ahri.stats, 11).ad, 53 + 3 * 8.775, 1e-6);
});

test("attack speed: base + bonus × ratio, capped at 3.0", () => {
  const jinx = data.champions.Jinx;
  const mods = emptyMods();
  mods.attackSpeed = 10; // absurd bonus
  const st = computeStats({ base: jinx.stats, level: 18, adaptiveDefault: "physical", ranged: true, mana: true }, mods);
  near(st.attackSpeed, 3.0);
  const st0 = computeStats({ base: jinx.stats, level: 1, adaptiveDefault: "physical", ranged: true, mana: true }, emptyMods());
  near(st0.attackSpeed, jinx.stats.attackSpeed, 1e-9);
});

test("adaptive force goes to the higher of bonus AD and AP, ties to champion type", () => {
  const ahri = data.champions.Ahri;
  const m = emptyMods();
  m.adaptive = 9;
  const st = computeStats({ base: ahri.stats, level: 1, adaptiveDefault: "magic", ranged: true, mana: true }, m);
  near(st.ap, 9);
  m.ad = 10;
  const st2 = computeStats({ base: ahri.stats, level: 1, adaptiveDefault: "magic", ranged: true, mana: true }, m);
  near(st2.bonusAd, 10 + 5.4);
});

test("adaptive force's choice counts what items' passives give but Manamune's and Staff of Flowing Water's (wiki, Adaptive_force)", () => {
  // Katarina on the page's default runes (an adaptive force shard), combo R, no items: no bonus AD or AP, her type, AP.
  const kat = toScenario(data, { ...DEMO_STATE, champion: "Katarina", items: [null, null, null, null, null, null], combo: "R" });
  const stats = (items: string[]) => simulate(data, { ...kat, items }).stats;
  assert.equal(stats([]).adaptiveType, "magic");
  // Sterak's Gage's 50% base AD (The Claws that Catch) counts: it turns AD, and the ranking's row says so.
  assert.equal(stats(["Sterak's Gage"]).adaptiveType, "physical");
  assert.equal(rankItems(data, kat, { candidates: ["Sterak's Gage"] }).items[0].adaptive, "physical");
  // Manamune's AD from 2% max mana (Awe) doesn't: Ahri's, with two Amplifying Tomes' 40 AP, is its 35 AD, which counts,
  // and Awe's 23 more, which don't, and AP stays, where Sterak's 43 AD turn Katarina's.
  const tomes = { ...kat, items: ["Amplifying Tome", "Amplifying Tome"] };
  const mana = simulate(data, { ...tomes, champion: "Ahri", items: [...tomes.items, "Manamune"] }).stats;
  assert.equal(mana.adaptiveType, "magic");
  near(mana.maxMana, levelStats(data.champions.Ahri.stats, 11).mana + 500);
  near(mana.bonusAd, 35 + 0.02 * mana.maxMana);
  assert.ok(mana.bonusAd > 40);
  const rows = rankItems(data, tomes, { candidates: ["Manamune", "Sterak's Gage"] }).items;
  assert.deepEqual(
    ["Manamune", "Sterak's Gage"].map((item) => rows.find((r) => r.item === item)!.adaptive),
    [undefined, "physical"],
  );
  // Staff of Flowing Water's 40 AP from Rapids doesn't: its 35 AP is less than a B. F. Sword's 40 AD, though 75 is more.
  const rapids = simulate(data, { ...kat, items: ["Staff of Flowing Water", "B. F. Sword"], options: { "flowingWater.active": 1 } }).stats;
  assert.equal(rapids.adaptiveType, "physical");
});

test("adaptive force's choice and Rabadon's Deathcap: Magical Opus counts, of champion passives' AP too (the wiki's example)", () => {
  // Veigar at level 1 (52 AD) with two adaptive force shards (18 AP or 10.8 AD) and Phenomenal Evil's stacks (1 AP each).
  const veigar = (items: string[], stacks: number) =>
    new Sim(data, { champion: "Veigar", level: 1, items, runes: [5008, 5008], options: { stacks }, combo: [] }).stats;
  const at = (st: ReturnType<typeof veigar>, type: string, ad: number, ap: number) => {
    assert.equal(st.adaptiveType, type);
    near(st.ad, ad, 0.01);
    near(st.ap, ap, 0.01);
  };
  at(veigar([], 0), "magic", 52, 18);
  // Rabadon's 130 AP, 39 more from Magical Opus, which amplifies the shards' too: 23.4 AP.
  const cap = ["Rabadon's Deathcap"];
  at(veigar(cap, 0), "magic", 52, 192.4);
  // 4 B. F. Swords' 160 AD are more than Rabadon's 130 AP, but Magical Opus counts: 169 against 160, AP.
  const swords = [...cap, "B. F. Sword", "B. F. Sword", "B. F. Sword", "B. F. Sword"];
  at(veigar(swords, 0), "magic", 212, 192.4);
  // A Long Sword: 170 AD against 169, AD.
  at(veigar([...swords, "Long Sword"], 0), "physical", 232.8, 169);
  // 10 Phenomenal Evil AP don't count by themselves, Magical Opus' 3 of them do: 172 against 170, AP.
  at(veigar([...swords, "Long Sword"], 10), "magic", 222, 205.4);
  // A Long Sword alone and 20 stacks: 10 AD against no AP that counts, AD.
  at(veigar(["Long Sword"], 20), "physical", 72.8, 20);
});

test("breakpoint formulas (Ignite 16.20: 70 +20/level, +25/level from 6)", () => {
  const env = { level: 1 } as any;
  const ignite = data.summoners.SummonerDot.calcs.TooltipTrueDamageCalculation as any;
  const at = (level: number) => evalPart(ignite.parts[0], { ...env, level });
  near(at(1), 70);
  near(at(5), 150);
  near(at(6), 175);
  near(at(11), 300);
  near(at(18), 475);
});

test("expression language", () => {
  const r = (p: string[]) => ({ a: 2, b: 3, "calc.X": 10 })[p.join(".")] ?? 0;
  assert.equal(compile("a + b * 2")(r), 8);
  assert.equal(compile("(a + b) * 2")(r), 10);
  assert.equal(compile("a > 1 ? calc.X : 0")(r), 10);
  assert.equal(compile("min(a, b) + max(a, b) + clamp(10, 0, 4)")(r), 9);
  assert.equal(compile("2 ^ 3 ^ 2")(r), 512);
  assert.equal(compile("calc['X']")(r), 10);
});

test("combo shorthand round-trips", () => {
  const steps = parseCombo("E > Q, W R:dash AA*3 AA! ignite item:Hextech_Rocketbelt wait{1.5s} wait wait{1s} Q{out:1,back:0}");
  assert.equal(steps.filter((s) => s.type === "attack").length, 2);
  assert.equal(formatCombo(steps), "E Q W R:dash AA*3 AA! ignite item:Hextech_Rocketbelt wait{1.5s} wait wait{1s} Q{out:1,back:0}");
  assert.deepEqual(
    steps.filter((s) => s.type === "wait"),
    [{ type: "wait", seconds: 1.5 }, { type: "wait" }, { type: "wait", seconds: 1 }],
  );
  assert.throws(() => parseCombo("Q X"));
  assert.equal(formatCombo(parseCombo("Q! E? Q:tornado{a:1}!*2 AA*3?")), "Q! E? Q:tornado{a:1}! Q:tornado{a:1}! AA*3?");
  assert.deepEqual(parseCombo("E{0.5s} R{1.5s,zone:10}"), [
    { type: "ability", slot: "E", duration: 0.5 },
    { type: "ability", slot: "R", duration: 1.5, hits: { zone: 10 } },
  ]);
  assert.equal(formatCombo(parseCombo("E{0.5s}! R{1.5s,zone:10}")), "E{0.5s}! R{1.5s,zone:10}");
  assert.deepEqual(parseCombo("R{3}"), [{ type: "ability", slot: "R", count: 3 }]);
  assert.throws(() => parseCombo("E{a}"));
  for (const bad of ["AA*0", "0AA", "Q*0", "Q{out:2.5}", "Q{out:-1}"]) assert.throws(() => parseCombo(bad), Error, bad);
});

test("a champion switch drops the other champion's variants, durations, hit counts and crit marks", () => {
  const ahri = getKit(data.champions.Ahri);
  assert.equal(formatCombo(fitCombo(parseCombo("Q:tap{tick:3}! E{0.5s} W AA! R:Q2{3} ignite wait"), ahri)), "Q E W AA! R ignite wait");
  const smolder = getKit(data.champions.Smolder);
  assert.equal(formatCombo(fitCombo(parseCombo("E{0.5s} R:Center Q{burn:1}"), smolder)), "E{0.5s} R:center Q{burn:1}");
});

test("a step's number is clamped to what its cast allows at the build's ranks", () => {
  // Urgot's Purge is a toggle at its last rank, and lasts 4s before.
  const steps = parseCombo("W{10s} Q");
  const at = (w: number) => new Sim(data, { champion: "Urgot", level: 18, ranks: { Q: 5, W: w, E: 5, R: 3 }, combo: [] });
  assert.equal(formatCombo(clampCombo(steps, (st) => at(1).stepSetting(st))), "W{4s} Q");
  const kept = clampCombo(steps, (st) => at(5).stepSetting(st));
  assert.ok(
    kept.every((st, i) => st === steps[i]),
    "unchanged steps stay the same objects",
  );
  // A count is a whole number of what there is.
  const yuumi = new Sim(data, { champion: "Yuumi", level: 18, combo: [] });
  assert.equal(formatCombo(clampCombo(parseCombo("R{9} R{2.4}"), (st) => yuumi.stepSetting(st))), "R{5} R{2}");
  // A number the cast doesn't take is dropped: seconds on a count, a count on a cast that has none.
  assert.equal(formatCombo(clampCombo(parseCombo("R{2s} Q{3} W{1s}"), (st) => yuumi.stepSetting(st))), "R Q W");
});

test("a step that does nothing for the champion or build is skipped, and says why", () => {
  const ahri = { champion: "Ahri", level: 11, items: ["Luden's Echo"], target: dummy };
  const run = (combo: string, items = ahri.items) => simulate(data, { ...ahri, items, combo });
  // Ahri has no P step, and Hextech Gunblade isn't bought: the combo runs as without them.
  const plain = run("E Q W R AA");
  const r = run("E Q P W item:Hextech_Gunblade R AA");
  assert.equal(r.totalDamage, plain.totalDamage);
  assert.deepEqual(
    r.timeline.map((t) => t.step),
    plain.timeline.map((t) => t.step),
  );
  assert.deepEqual(r.warnings, ["Ahri has no P step; step skipped", "Hextech Gunblade isn't in the build; step skipped"]);
  // Bought, its active fires.
  const bought = run("E Q W item:Hextech_Gunblade R AA", [...ahri.items, "Hextech Gunblade"]);
  assert.deepEqual(bought.warnings, []);
  assert.ok(bought.bySource.some((s) => s.source === "item:3146" && s.damage > 0));
  const sim = (s: object) => new Sim(data, { ...ahri, combo: [], ...s });
  assert.equal(sim({}).skipReason({ type: "ability", slot: "Q" }), null);
  assert.equal(sim({ level: 1 }).skipReason({ type: "ability", slot: "W" }), "W is not learned at level 1 (rank 0)");
  assert.equal(sim({}).skipReason({ type: "item", item: "Luden's Echo" }), "Luden's Echo has no modeled active");
  // A passive with only a buff is a step: Kha'Zix's Unseen Threat.
  assert.equal(sim({ champion: "Khazix" }).skipReason({ type: "ability", slot: "P" }), null);
});

test("crit marks: the steps that roll crits, marked all at once", () => {
  const yasuo = getKit(data.champions.Yasuo);
  const steps = parseCombo("Q E AA R Q:tornado");
  assert.deepEqual(
    steps.map((s) => rollsCrits(s, yasuo)),
    [true, false, true, false, true],
  );
  assert.equal(critMarking(steps, yasuo), "expected");
  const marked = steps.map((s) => markCrit(s, yasuo, "always"));
  assert.equal(formatCombo(marked), "Q! E AA! R Q:tornado!");
  assert.equal(critMarking(marked, yasuo), "always");
  assert.equal(formatCombo(marked.map((s) => markCrit(s, yasuo, "expected"))), "Q E AA R Q:tornado");
  assert.equal(critMarking(parseCombo("Q! AA?"), yasuo), "mixed");
  assert.equal(critMarking(parseCombo("E R"), yasuo), null);
  // A step that can't crit has no mark, and loses one it had: Miss Fortune's Q crits only as its bounce.
  const mf = getKit(data.champions.MissFortune);
  const marks = parseCombo("Q! Q:bounce! Q:bounceKill? AA?");
  assert.equal(formatCombo(marks.map((s) => fitCrit(s, mf))), "Q Q:bounce! Q:bounceKill AA?");
  assert.equal(formatCombo(marks.map((s) => markCrit(s, mf, "always"))), "Q Q:bounce! Q:bounceKill AA!");
  assert.equal(formatCombo(marks.map((s) => markCrit(s, mf, "expected"))), "Q Q:bounce Q:bounceKill AA");
  const plain = parseCombo("Q AA!");
  assert.ok(
    plain.every((s) => fitCrit(s, mf) === s),
    "unchanged steps stay the same objects",
  );
});

test("default skill ranks: R at 6/11/16, one point in each basic, then max order", () => {
  const r = resolveRanks(data.champions.Ahri, 11, undefined, "QWE");
  assert.deepEqual([r.Q, r.W, r.E, r.R], [5, 3, 1, 2]);
  const r1 = resolveRanks(data.champions.Ahri, 1, undefined);
  assert.equal(r1.Q + r1.W + r1.E + r1.R, 1);
});

test("Ahri Q matches the game formula (35/60/85/110/135 + 50% AP)", () => {
  const sim = new Sim(data, { champion: "Ahri", level: 11, items: ["Rabadon's Deathcap"], combo: [] });
  // Rabadon's: 130 AP × 1.3 = 169 AP
  near(sim.stats.ap, 169);
  near(sim.evalExpr("calc.TotalDamage", { slot: "Q", rank: 5 }), 135 + 0.5 * 169);
});

test("a combo against a true-dummy deals the sum of its hits", () => {
  const r = simulate(data, { champion: "Ahri", level: 11, combo: "Q", target: dummy });
  // Out (magic) + return (true) at rank 5 with 0 AP and 0 MR.
  near(r.totalDamage, 270);
});

test("the damage's share of the target's health is of its maximum, whatever it starts at", () => {
  const run = (hpPercent: number) => simulate(data, { champion: "Ahri", level: 11, combo: "Q", target: { maxHp: 2000, armor: 0, mr: 0, hpPercent } });
  const [full, half] = [run(100), run(50)];
  assert.equal(half.target.startHp, 1000);
  assert.equal(half.totalDamage, full.totalDamage);
  near(full.percentOfHp, full.totalDamage / 2000, 1e-12);
  assert.equal(half.percentOfHp, full.percentOfHp);
});

test("Ignite: true damage in 5 ticks, not amplified", () => {
  const r = simulate(data, { champion: "Ahri", level: 11, runes: ["Coup de Grace"], combo: "ignite", target: { ...dummy, hpPercent: 30 } });
  near(r.totalDamage, 300);
  assert.equal(r.events.length, 5);
});

test("crit: 200% base, +30% with Infinity Edge, expected value unless marked", () => {
  const jinx = (combo: string) => simulate(data, { champion: "Jinx", level: 1, items: ["Infinity Edge"], combo, target: dummy });
  const crit = jinx("AA!");
  const ad = crit.stats.ad;
  near(crit.events[0].raw, ad * 2.3);
  near(jinx("AA").events[0].raw, ad * (1 + 0.25 * 1.3));
  near(jinx("AA?").events[0].raw, ad);
});

test("crit marks hold for everything the step causes: casts, and follow-up attacks", () => {
  const sim = (champion: string, combo: string) =>
    simulate(data, { champion, level: 18, items: ["Infinity Edge", "Bloodthirster"], combo, target: { preset: "tank" } });
  const yasuo = (combo: string) => sim("Yasuo", combo).totalDamage;
  assert.ok(yasuo("Q!") > yasuo("Q") && yasuo("Q") > yasuo("Q?"));
  // Follow-up attacks crit with the attack that caused them.
  const followUpCrits = (champion: string, combo: string, source: string) => sim(champion, combo).events.find((e) => e.sourceLabel === source)!.flags.crit;
  for (const [champion, combo, source] of [
    ["Akshan", "AA", "Dirty Fighting"],
    ["Lucian", "Q AA", "Lightslinger"],
    ["MasterYi", "AA*4", "Double Strike"],
  ]) {
    assert.equal(followUpCrits(champion, `${combo}!`, source), true, champion);
    assert.equal(followUpCrits(champion, `${combo}?`, source), false, champion);
  }
});

test("lethality is flat armor penetration at all levels", () => {
  const r = simulate(data, { champion: "Ahri", level: 1, items: ["Serrated Dirk"], combo: "AA", target: { maxHp: 2000, armor: 50, mr: 0 } });
  near(r.target.effectiveArmor, 40);
});

test("damage-dealt amplifiers add; damage-taken modifiers multiply", () => {
  const amps = [
    { source: "a", value: 0.08, kind: "dealt" as const },
    { source: "b", value: 0.08, kind: "dealt" as const },
    { source: "c", value: 0.12, kind: "taken" as const },
  ];
  near(combineAmps(amps), 1.16 * 1.12, 1e-9);
});

test("Electrocute triggers on the third separate hit within 3s", () => {
  const r = simulate(data, { champion: "Ahri", level: 11, runes: ["Electrocute"], combo: "E Q W", target: dummy });
  const strike = r.events.filter((e) => e.source === "rune:8112");
  assert.equal(strike.length, 1);
  // 60 + 10 × level at level 11 with no bonus AD/AP.
  near(strike[0].raw, 170);
});

test("Liandry's burn: 2% max HP per second for 3s on ability damage", () => {
  const r = simulate(data, { champion: "Ahri", level: 11, items: ["Liandry's Torment"], combo: "E", target: { maxHp: 3000, armor: 0, mr: 0 } });
  const burns = r.events.filter((e) => e.source === "item:6653");
  assert.equal(burns.length, 6);
  near(burns[0].raw, 0.01 * 3000);
});

test("Spellblade: Sheen procs once per 1.5s on the attack after a cast", () => {
  const r = simulate(data, { champion: "Garen", level: 9, items: ["Sheen"], combo: "E AA AA", target: dummy });
  const procs = r.events.filter((e) => e.label === "Spellblade");
  assert.equal(procs.length, 1);
  near(procs[0].raw, r.stats.baseAd);
});

test("Black Cleaver shreds armor per physical hit (max 30%)", () => {
  const r = simulate(data, { champion: "Garen", level: 11, items: ["Black Cleaver"], combo: "AA*6", target: { maxHp: 5000, armor: 100, mr: 0 } });
  const last = r.events[r.events.length - 1];
  near(last.effectiveResist!, 70, 0.5);
});

test("Garen Q replaces the next attack (shown as the attack for its normal damage, Q for the rest); E hits 7 + bonus attack speed spins", () => {
  const r = simulate(data, { champion: "Garen", level: 11, combo: "Q AA", target: dummy });
  const hits = r.events.filter((e) => e.source === "Q" || e.source === "AA");
  assert.deepEqual(
    hits.map((e) => e.source),
    ["Q", "AA"],
  );
  assert.ok(hits[0].flags.empowered && !hits[1].flags.empowered);
  const sim = new Sim(data, { champion: "Garen", level: 11, combo: [] });
  near(hits[1].raw, r.stats.ad);
  near(hits[0].raw + hits[1].raw, sim.evalExpr("calc.TotalDamage", { slot: "Q" }));
  const e = simulate(data, { champion: "Garen", level: 11, combo: "E", target: dummy });
  assert.equal(e.events.length, 7 + Math.floor(e.stats.bonusAttackSpeed / 0.25));
});

test("Darius R scales with Hemorrhage stacks and caps at 200%", () => {
  const r = simulate(data, { champion: "Darius", level: 11, combo: "AA AA AA AA AA R", target: { maxHp: 9000, armor: 0, mr: 0 } });
  const rHit = r.events.find((e) => e.source === "R")!;
  const sim = new Sim(data, { champion: "Darius", level: 11, combo: [] });
  // 5 stacks → ×2 (the cap), and Noxian Might's bonus AD feeds the 75% bonus AD ratio.
  const might = sim.evalExpr("P.calc.NoxianMightBonusAD", { slot: "P" });
  near(rHit.raw, 2 * (sim.evalExpr("dv.RBaseDamage", { slot: "R" }) + 0.75 * might), 0.1);
});

test("Collector executes below 5% health", () => {
  const r = simulate(data, { champion: "Jinx", level: 18, items: ["The Collector"], combo: "AA?", target: { maxHp: 1000, hpPercent: 20, armor: 0, mr: 0 } });
  assert.ok(r.killed);
  assert.ok(r.events.some((e) => e.label === "Execute"));
});

test("Collector's execute counts 5% of max health once, also when the hit that took the target there killed", () => {
  const target = { maxHp: 1000, armor: 0, mr: 0 };
  const run = (hpPercent: number) =>
    simulate(data, { champion: "Jinx", level: 18, items: ["The Collector"], combo: "AA? AA?", target: { ...target, hpPercent } });
  for (const hpPercent of [8, 30]) {
    const execs = run(hpPercent).events.filter((e) => e.label === "Execute");
    assert.equal(execs.length, 1, `${hpPercent}%`);
    near(execs[0].final!, 50, 0.01);
  }
});

test("rank items per gold: sorted by damage gained per 1000 gold of the item", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo", "Sorcerer's Shoes"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  const res = rankItems(data, base, { metric: "damagePerGold", limit: 200 });
  for (let i = 1; i < res.items.length; i++)
    assert.ok(res.items[i - 1].gainPerGold >= res.items[i].gainPerGold, `${res.items[i - 1].item} before ${res.items[i].item}`);
  const lich = res.items.find((x) => x.item === "Lich Bane")!;
  near(lich.gainPerGold, (lich.gain / lich.gold) * 1000, 0.2);
  // Lich Bane's own Spellblade hit is part of its gain; Rabadon's only raises your other damage.
  assert.ok(lich.itemDamage > 0 && lich.itemDamage < lich.gain);
  assert.equal(res.items.find((x) => x.item === "Rabadon's Deathcap")!.itemDamage, 0);
});

test("rank items: an item built from one of the build's takes its place, for the difference in gold", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo", "Boots"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  const [shoes] = rankItems(data, base, { candidates: ["Sorcerer's Shoes"] }).items;
  assert.equal(shoes.gold, 1100 - 300);
  assert.deepEqual(shoes.replaces, [{ item: "Boots", id: 1001 }]);
  const upgraded = simulate(data, { ...base, items: ["Luden's Echo", "Sorcerer's Shoes"] }).totalDamage - simulate(data, base).totalDamage;
  near(shoes.gain, upgraded, 0.1);
  near(shoes.gainPerGold, (upgraded / 800) * 1000, 0.1);
  // A second pair isn't bought; the mid lane quest's upgrade to tier 3 is free, so isn't ranked.
  const shod = { ...base, items: ["Luden's Echo", "Sorcerer's Shoes"] };
  assert.deepEqual(
    rankItems(data, shod, { candidates: ["Berserker's Greaves", "Spellslinger's Shoes", "Rabadon's Deathcap"] }).items.map((x) => x.item),
    ["Rabadon's Deathcap"],
  );
  assert.equal(rankItems(data, shod, { candidates: ["Rabadon's Deathcap"] }).items[0].replaces, undefined);
});

test("rank items: the item held in the candidates' place is ranked as it is in the build, beside what it's built from", () => {
  const base = { champion: "Talon", level: 11, items: ["Serrated Dirk"], combo: "W E Q AA R AA", target: { preset: "squishy" as const } };
  // In place of Youmuu's Ghostblade, with a Dirk in another slot: the Ghostblade itself keeps the Dirk,
  // at its whole price; The Collector, also built from a Dirk, is bought in the Dirk's place.
  const rows = rankItems(data, base, { candidates: ["Youmuu's Ghostblade", "The Collector"], held: 3142 }).items;
  const [held, other] = [rows.find((r) => r.id === 3142)!, rows.find((r) => r.item === "The Collector")!];
  assert.equal(held.replaces, undefined);
  assert.equal(held.gold, 2800);
  near(held.totalDamage, simulate(data, { ...base, items: ["Serrated Dirk", "Youmuu's Ghostblade"] }).totalDamage, 0.1);
  assert.deepEqual(other.replaces, [{ item: "Serrated Dirk", id: 3134 }]);
  near(other.totalDamage, simulate(data, { ...base, items: ["The Collector"] }).totalDamage, 0.1);
  // Held, it's ranked whatever the rest of the build has: a second Spellblade item is left out otherwise.
  const sheen = { ...base, items: ["Sheen"] };
  assert.deepEqual(rankItems(data, sheen, { candidates: ["Trinity Force"] }).items[0].replaces, [{ item: "Sheen", id: 3057 }]);
  assert.equal(rankItems(data, sheen, { candidates: ["Trinity Force"], held: 3078 }).items[0].replaces, undefined);
});

test("rank items: components only when asked for, every one of them; sets and optimize keep to the legendaries and boots", () => {
  const base = { champion: "Talon", level: 6, items: [], runes: ["Electrocute"], combo: "W E Q AA R AA", target: { preset: "squishy" as const } };
  const names = (opts: { components?: boolean }) => rankItems(data, base, { ...opts, limit: Infinity }).items.map((r) => r.item);
  assert.ok(!names({}).some((n) => ["Serrated Dirk", "Long Sword"].includes(n)));
  assert.ok(["Serrated Dirk", "Long Sword", "Pickaxe", "Tiamat"].every((n) => names({ components: true }).includes(n)));
  // A component the build has, again: its stats stack. A legendary isn't bought twice.
  const sword = rankItems(data, { ...base, items: ["Long Sword"] }, { components: true, limit: Infinity }).items.find((r) => r.item === "Long Sword");
  assert.ok(sword && sword.gain > 0 && !sword.replaces);
  assert.ok(!rankItems(data, { ...base, items: ["Youmuu's Ghostblade"] }, { limit: Infinity }).items.some((r) => r.item === "Youmuu's Ghostblade"));
  // No candidates rank none; components are the default candidates', not with others.
  assert.deepEqual(rankItems(data, base, { candidates: [] }).items, []);
  assert.throws(() => rankItems(data, base, { candidates: ["Long Sword"], components: true }), /list the components among them/);
  // Bought, what's built from it takes its place, for the rest of its price.
  const youmuu = rankItems(data, { ...base, items: ["Serrated Dirk"] }, { limit: Infinity }).items.find((r) => r.item === "Youmuu's Ghostblade")!;
  assert.deepEqual(youmuu.replaces, [{ item: "Serrated Dirk", id: 3134 }]);
  assert.equal(youmuu.gold, 2800 - 1000);
  // Neither Boots, nor a potion, nor Seeker's Armguard spent (not sold); none among the legendaries and boots.
  const components = componentCandidates(data).map((i) => i.name);
  assert.ok(components.includes("Serrated Dirk") && components.includes("Dark Seal"));
  assert.ok(!components.some((n) => ["Boots", "Refillable Potion", "Shattered Armguard"].includes(n)));
  assert.ok(!defaultCandidates(data).some(isComponent));
});

test("rank items: what a legendary turns into is ranked beside it, at its price, for a champion with mana", () => {
  const base = { champion: "Ezreal", level: 11, items: [] as string[], combo: "Q AA W Q AA", target: { preset: "squishy" as const } };
  const ranked = (sc: Scenario, opts: Parameters<typeof rankItems>[2] = {}) => rankItems(data, sc, { ...opts, limit: Infinity }).items;
  const row = (rows: ReturnType<typeof ranked>, item: string) => rows.find((r) => r.item === item);
  const pairs = ["Manamune", "Muramana", "Archangel's Staff", "Seraph's Embrace", "Winter's Approach", "Fimbulwinter"];
  // Each beside its item, at the same price; Muramana, with twice Manamune's mana and Shock, adds more.
  const rows = ranked(base);
  assert.deepEqual(
    pairs.map((item) => row(rows, item)?.gold),
    [2900, 2900, 2900, 2900, 2400, 2400],
  );
  assert.ok(row(rows, "Muramana")!.gain > row(rows, "Manamune")!.gain);
  assert.ok(row(rows, "Muramana")!.itemHits.some((h) => h.name === "Shock"));
  assert.ok(row(rows, "Seraph's Embrace")!.gain > row(rows, "Archangel's Staff")!.gain);
  // By name too, though the shop doesn't sell them.
  assert.deepEqual(
    ["Muramana", "Seraph's Embrace", "seraphs", "Fimbulwinter"].map((q) => findItem(data, q).id),
    [3042, 3040, 3040, 3121],
  );
  // Built as its item is: from a Tear of the Goddess, in its place and for the rest of the price.
  const tear = ranked({ ...base, items: ["Tear of the Goddess"] });
  for (const item of ["Manamune", "Muramana"]) {
    assert.equal(row(tear, item)!.gold, 2900 - 400);
    assert.deepEqual(row(tear, item)!.replaces, [{ item: "Tear of the Goddess", id: 3070 }]);
  }
  assert.deepEqual([builtFrom(data, [3070, 1036], 3042), builtFrom(data, [3004], 3042), builtFrom(data, [3042], 3004)], [[0, 1], [0], []]);
  // With a Manamune, neither is the next item: Muramana is that Manamune, turned for nothing. In the
  // Manamune's place, both are.
  const held = ranked({ ...base, items: ["Manamune"] });
  assert.ok(!held.some((r) => r.item === "Manamune" || r.item === "Muramana"));
  assert.equal(upgradeRoom(data, [3004, null]), 0);
  const inPlace = ranked(base, { candidates: defaultCandidates(data, base).map((i) => i.id), held: 3004 });
  assert.deepEqual([row(inPlace, "Manamune")?.gold, row(inPlace, "Muramana")?.gold], [2900, 2900]);
  // One of the two in a set, as one is owned (conflicts); Muramana beside another Tear item, as in game.
  const of = (q: string) => findItem(data, q);
  assert.equal(conflicts([of("Manamune")], of("Muramana")), "Manamune");
  assert.equal(conflicts([of("Archangel's Staff")], of("Seraph's Embrace")), "Lifeline");
  assert.equal(conflicts([of("Muramana")], of("Archangel's Staff")), null);
  // A champion without mana never fills its Manaflow: only the items the shop sells.
  const turned = (champion?: string) => defaultCandidates(data, champion ? { champion } : undefined).filter((i) => !i.inStore);
  assert.deepEqual(
    turned()
      .map((i) => i.name)
      .sort(),
    ["Fimbulwinter", "Muramana", "Seraph's Embrace"],
  );
  assert.equal(turned("Ezreal").length, 3);
  assert.deepEqual([turned("Garen"), turned("Zed"), turned("Viego")], [[], [], []]);
  assert.ok(!ranked({ ...base, champion: "Garen", combo: "AA Q AA" }).some((r) => r.item === "Muramana"));
});

test("mana is a champion's whose resource it is: one without gains none, nor anything of it from Awe or Shock", () => {
  const run = (champion: string, items: string[]) => simulate(data, { champion, level: 11, items, combo: "AA Q AA", target: dummy });
  // Ezreal's Muramana: 1000 mana, 2% of his max mana as AD, Shock on his attacks and his Q.
  const ezreal = run("Ezreal", ["Muramana"]);
  near(ezreal.stats.maxMana, levelStats(data.champions.Ezreal.stats, 11).mana + 1000);
  near(ezreal.stats.bonusAd, 35 + 0.02 * ezreal.stats.maxMana);
  assert.ok(ezreal.bySource.some((s) => s.label === "Muramana" && s.damage > 0));
  // Garen has none, Zed energy, Viego nothing the data's 10,000 stands for: its 35 AD alone, and no Shock.
  for (const champion of ["Garen", "Zed", "Viego"]) {
    const r = run(champion, ["Muramana"]);
    assert.deepEqual([r.stats.maxMana, r.stats.baseMana, r.stats.bonusMana], [0, 0, 0], champion);
    near(r.stats.bonusAd, 35);
    assert.ok(!r.bySource.some((s) => s.label === "Muramana"), champion);
    near(run(champion, ["Manamune"]).stats.bonusAd, 35);
    near(run(champion, ["Seraph's Embrace"]).stats.ap, 70);
  }
});

test("Yun Tal Wildarrows is fully stacked by default: 25% crit chance, in its stats and on its card, less with its parameter", () => {
  const yunTal = findItem(data, "Yun Tal Wildarrows");
  const jinx = (options?: Record<string, number>) => new Sim(data, { champion: "Jinx", level: 13, items: ["Yun Tal Wildarrows"], combo: [], options });
  const crit = (text: { stats: string[] }) => text.stats.map((l) => l.replace(/<[^>]+>/g, "").trim()).find((l) => l.includes("Critical Strike Chance"));
  near(jinx().stats.critChance, 0.25);
  near(jinx({ "yuntal.crit": 10 }).stats.critChance, 0.1);
  near(jinx({ "yuntal.crit": 80 }).stats.critChance, 0.25);
  // The shop's text has it at 0%: the card has what the simulator does, with or without a build to ask.
  assert.match(yunTal.description, /scaleCrit% 0%/);
  assert.equal(crit(itemText(yunTal)), "25% Critical Strike Chance");
  assert.equal(crit(itemText(yunTal, jinx())), "25% Critical Strike Chance");
  assert.equal(crit(itemText(yunTal, jinx({ "yuntal.crit": 10 }))), "10% Critical Strike Chance");
  // Another crit item's line is its own.
  assert.equal(crit(itemText(findItem(data, "Infinity Edge"), jinx())), "25% Critical Strike Chance");
  assert.deepEqual([stackedStats(yunTal), stackedStats(findItem(data, "Infinity Edge"))], [{ critChance: 0.25 }, {}]);
});

test("rank items: what an item's hits proc is split from its own damage and its stats", () => {
  // W Q is two hits; Stormsurge's Squall is the third, so Electrocute strikes only with it.
  const base = {
    champion: "Smolder",
    level: 11,
    items: ["Essence Reaver", "Ionian Boots of Lucidity"],
    runes: ["Electrocute"],
    combo: "W Q",
    target: { preset: "squishy" as const },
  };
  assert.ok(!simulate(data, base).bySource.some((s) => s.label === "Electrocute"));
  const electrocute = simulate(data, { ...base, items: [...base.items, "Stormsurge"] }).bySource.find((s) => s.label === "Electrocute")!.damage;
  const res = rankItems(data, base, { candidates: ["Stormsurge", "Rabadon's Deathcap"] });
  const storm = res.items.find((x) => x.item === "Stormsurge")!;
  assert.deepEqual(
    storm.procs.map((p) => p.name),
    ["Electrocute"],
  );
  near(storm.procDamage, electrocute, 0.1);
  // The rest of the gain beyond Squall itself is its AP raising W and Q.
  assert.ok(storm.itemDamage > 0 && storm.baseDamage > 0);
  near(storm.baseDamage + storm.itemDamage + storm.procDamage + storm.lostDamage, storm.gain, 0.2);
  const cap = res.items.find((x) => x.item === "Rabadon's Deathcap")!;
  assert.equal(cap.procDamage, 0);
  assert.deepEqual(cap.procs, []);
  // With an attack after it, Electrocute strikes without Squall too: on Squall instead isn't a proc.
  const later = { ...base, combo: "W Q wait{2s} AA" };
  assert.ok(simulate(data, later).bySource.some((s) => s.label === "Electrocute"));
  assert.equal(rankItems(data, later, { candidates: ["Stormsurge"] }).items[0].procDamage, 0);
  // Any hit that lands only with the item counts: here Smolder's execute, in range only with its damage.
  const exec = { ...base, level: 9, items: ["Essence Reaver"], options: { stacks: 225 }, combo: "E Q AA Q" };
  const executes = (items: string[]) => simulate(data, { ...exec, items }).events.filter((e) => e.label === "Super Scorcher Breath (execute)");
  assert.equal(executes(exec.items).length, 0);
  const [execute] = executes([...exec.items, "Lord Dominik's Regards"]);
  const ldr = rankItems(data, exec, { candidates: ["Lord Dominik's Regards"] }).items[0];
  assert.deepEqual(
    ldr.procs.map((p) => [p.source, p.name]),
    [["Q", "Super Scorcher Breath (execute)"]],
  );
  near(ldr.procDamage, execute.final!, 0.1);
});

test("rank items: a part a stat adds to hits that land anyway is the item's base, not a proc", () => {
  // Katarina's knives deal an AD part only with bonus AD: with Infinity Edge, 15 more events but the same 15 knives.
  const kat = { champion: "Katarina", level: 11, runes: ["Electrocute", "Absolute Focus"], combo: "R", target: { preset: "squishy" as const } };
  const knivesAd = (items: string[]) => simulate(data, { ...kat, items }).events.filter((e) => e.label === "Death Lotus (knife, AD)").length;
  assert.deepEqual([knivesAd([]), knivesAd(["Infinity Edge"])], [0, 15]);
  const res = rankItems(data, kat, { candidates: ["Infinity Edge", "Rabadon's Deathcap"] });
  const ie = res.items.find((x) => x.item === "Infinity Edge")!;
  assert.deepEqual(ie.procs, []);
  assert.ok(ie.baseDamage > ie.gain);
  // Its AD turns the adaptive force AD, and Electrocute physical: less of it lands through the target's armor.
  assert.equal(ie.adaptive, "physical");
  assert.deepEqual(
    ie.lost.map((l) => [l.source, l.name]),
    [["rune:8112", "Electrocute"]],
  );
  const cap = res.items.find((x) => x.item === "Rabadon's Deathcap")!;
  assert.deepEqual([cap.lost, cap.adaptive, cap.baseDamage], [[], undefined, cap.gain]);
  // A hit applied twice is two: Dusk and Dawn's Spellblade applies Nashor's Tooth again, on the same attack.
  const gwen = { champion: "Gwen", level: 11, items: ["Nashor's Tooth"], combo: "Q AA E AA W R", target: { preset: "squishy" as const } };
  const dawn = rankItems(data, gwen, { candidates: ["Dusk and Dawn"] }).items[0];
  assert.ok(dawn.procs.some((p) => p.name === "Nashor's Tooth"));
});

test("rank items: a hit that lands only with the item is a proc with all its parts; hits only regrouped aren't", () => {
  // Dusk and Dawn applies Elise's Spider Form on-hits again, a hit of its own: its Spider Queen and three Spiderlings.
  const elise = { champion: "Elise", level: 11, combo: "R AA", target: { preset: "squishy" as const } };
  const spider = simulate(data, { ...elise, items: ["Dusk and Dawn"] }).events.filter((e) => e.sourceLabel === "Spider Form");
  const again = spider.filter((e) => e.hitId !== spider[0].hitId);
  assert.deepEqual(
    again.map((e) => e.label),
    ["Spider Queen", "Spiderling", "Spiderling", "Spiderling"],
  );
  const dealt = (label: string) => Math.round(again.filter((e) => e.label === label).reduce((sum, e) => sum + e.final!, 0) * 10) / 10;
  const dawn = rankItems(data, elise, { candidates: ["Dusk and Dawn"] }).items[0];
  assert.deepEqual(
    dawn.procs.map((p) => [p.name, p.damage]),
    [
      ["Spiderling", dealt("Spiderling")],
      ["Spider Queen", dealt("Spider Queen")],
    ],
  );
  // Tibbers' aura ticks and attacks land as one hit when at one moment: Terminus's attack speed moves one
  // apart, a hit more but no more of either.
  const annie = {
    champion: "Annie",
    level: 13,
    items: ["Kraken Slayer", "Infinity Edge", "Berserker's Greaves", "Phantom Dancer"],
    runes: ["Lethal Tempo", "Presence of Mind", "Legend: Alacrity", "Cut Down", 5005, 5008, 5001],
    combo: "AA Q AA W AA E AA R AA AA AA",
    target: { preset: "fighter" as const, levelDiff: 1 },
  };
  const tibbers = (items: string[]) => {
    const events = simulate(data, { ...annie, items }).events.filter((e) => e.sourceLabel === "Summon: Tibbers");
    return [new Set(events.map((e) => e.hitId)).size, events.length];
  };
  assert.deepEqual(
    [tibbers(annie.items), tibbers([...annie.items, "Terminus"])],
    [
      [21, 22],
      [22, 22],
    ],
  );
  assert.deepEqual(rankItems(data, annie, { candidates: ["Terminus"] }).items[0].procs, []);
});

test("rank items: what an item takes away from your other damage is lost, and the parts add up to the gain", () => {
  // Rapid Firecannon's attack speed launches the attack before Achooo! lands: the attack fires the Energized
  // items, so Voltaic's Firmament lands with it, later, on less health, and its lethality misses Achooo!.
  const base = {
    champion: "Smolder",
    level: 15,
    items: ["Essence Reaver", "Voltaic Cyclosword", "Lord Dominik's Regards"],
    runes: ["Electrocute", "Cheap Shot"],
    options: { stacks: 225 },
    target: { preset: "squishy" as const },
  };
  const firmament = (combo: string, items: string[]) => simulate(data, { ...base, combo, items }).events.find((e) => e.label === "Firmament")!.time;
  const rfc = (combo: string) => rankItems(data, { ...base, combo }, { candidates: ["Rapid Firecannon"] }).items[0];
  const [waited, rushed] = [rfc("W wait Q AA"), rfc("W Q AA")];
  assert.deepEqual([waited.lost, waited.lostDamage], [[], 0]);
  assert.ok(firmament("W Q AA", [...base.items, "Rapid Firecannon"]) > firmament("W Q AA", base.items));
  // Achooo! and its explosion both deal less: a line named by what they share.
  assert.deepEqual(
    rushed.lost.map((l) => [l.source, l.name]),
    [
      ["item:6699", "Voltaic Cyclosword"],
      ["W", "Achooo!"],
    ],
  );
  const achooo = simulate(data, { ...base, combo: "W Q AA", items: [...base.items, "Rapid Firecannon"] }).events.filter((e) => e.source === "W");
  assert.ok(["Achooo!", "Achooo! (explosion)"].every((label) => achooo.some((e) => e.label === label)));
  assert.ok(rushed.lostDamage < -50);
  for (const x of [waited, rushed]) near(x.baseDamage + x.itemDamage + x.procDamage + x.lostDamage, x.gain, 0.2);
});

test("rank items: a proc or lost line is named as its hits are called in the run its number comes from", () => {
  const labels = (sc: Scenario, source: string) => [
    ...new Set(
      simulate(data, sc)
        .events.filter((e) => e.source === source)
        .map((e) => e.label),
    ),
  ];
  // A proc, with the item: Sundered Sky crits Yunara's attack, so her passive's crit hit lands, which without it doesn't.
  const yunara: Scenario = { champion: "Yunara", level: 11, combo: "Q W E R AA AA", target: { maxHp: 2200, armor: 80, mr: 55 } };
  assert.ok(!labels(yunara, "P").includes("Vow of the First Lands (crit)"));
  assert.ok(labels({ ...yunara, items: ["Sundered Sky"] }, "P").includes("Vow of the First Lands (crit)"));
  assert.deepEqual(
    rankItems(data, yunara, { candidates: ["Sundered Sky"] }).items[0].procs.map((p) => [p.source, p.name]),
    [["P", "Vow of the First Lands (crit)"]],
  );
  // A hit that lands only without the item, as it's called without it: Lucian's second Lightslinger shot.
  const lucian: Scenario = {
    champion: "Lucian",
    level: 16,
    items: ["Luden's Echo", "Sorcerer's Shoes", "Rabadon's Deathcap", "Void Staff"],
    runes: ["Electrocute", "Cheap Shot", 5008, 5008, 5001],
    combo: "Q W E R AA",
    target: { maxHp: 2800, armor: 110, mr: 75, bonusHp: 900 },
  };
  assert.ok(!labels({ ...lucian, items: [...lucian.items!, "Lord Dominik's Regards"] }, "AA").includes("Lightslinger (2nd shot)"));
  const ldr = rankItems(data, lucian, { candidates: ["Lord Dominik's Regards"] }).items[0];
  assert.ok(ldr.lost.some((l) => l.source === "AA" && l.name === "Lightslinger (2nd shot)"));
  // Hits called several things there are named by what they share: Achooo! and its explosion (see the lost test).
});

test("rank items: an item is ranked with its active cast, where it adds the most; the combo's own step for it where the combo has it", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  const gunblade = (combo: string, opts: { held?: number } = {}) => rankItems(data, { ...base, combo }, { candidates: ["Hextech Gunblade"], ...opts }).items[0];
  const was = simulate(data, base).totalDamage;
  const total = (combo: string, items = [...base.items, "Hextech Gunblade"]) => simulate(data, { ...base, items, combo }).totalDamage;
  // The combo has no step for Lightning Bolt: cast first, where it deals as much as anywhere, the row says.
  const used = gunblade(base.combo);
  assert.deepEqual(used.active, { id: 3146, name: "Lightning Bolt", step: "item:Hextech_Gunblade", at: 0 });
  assert.deepEqual(
    used.itemHits.map((h) => h.name),
    ["Lightning Bolt"],
  );
  near(used.gain, total("item:Hextech_Gunblade " + base.combo) - was, 0.1);
  near(used.gain, total(base.combo) - was + used.itemDamage, 0.2);
  // The combo's own step for it, though the build hasn't the item: cast there, and the row has none to add.
  const own = gunblade(base.combo + " item:Hextech_Gunblade");
  assert.equal(own.active, undefined);
  near(own.gain, total(base.combo + " item:Hextech_Gunblade") - was, 0.1);
  // The item held in the candidates' place is as the combo has it: without.
  const held = gunblade(base.combo, { held: 3146 });
  assert.equal(held.active, undefined);
  assert.equal(held.itemDamage, 0);
  near(held.gain, total(base.combo) - was, 0.1);
  // An item without an active has none.
  assert.equal(rankItems(data, base, { candidates: ["Rabadon's Deathcap"] }).items[0].active, undefined);
});

test("rank items: an active goes before the step it's worth the most before, by the ranking's metric; nowhere where it adds nothing", () => {
  const rank = (base: Scenario, item: string, metric?: "damage" | "dps") => rankItems(data, base, { candidates: [item], metric }).items[0];
  // After Zed's Death Mark, which deals a part of the damage dealt after it again.
  const zed: Scenario = { champion: "Zed", level: 11, items: ["Youmuu's Ghostblade"], combo: "R W E Q AA", target: { preset: "squishy" } };
  const bolt = rank(zed, "Hextech Gunblade");
  assert.equal(bolt.active?.at, 1);
  const zedTotal = (combo: string) => simulate(data, { ...zed, items: [...zed.items!, "Hextech Gunblade"], combo }).totalDamage;
  near(bolt.totalDamage, zedTotal("R item:Hextech_Gunblade W E Q AA"), 0.1);
  assert.ok(bolt.totalDamage > zedTotal("item:Hextech_Gunblade R W E Q AA") + 10);
  // Titanic Hydra's Crescent is for the next attack: first with one to follow, and with none, not cast.
  const ahri: Scenario = { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: "E Q W R AA", target: { preset: "squishy" } };
  assert.deepEqual(rank(ahri, "Titanic Hydra").active, { id: 3748, name: "Titanic Crescent", step: "item:Titanic_Hydra", at: 0 });
  const none = rank({ ...ahri, combo: "E Q W R" }, "Titanic Hydra");
  assert.equal(none.active, undefined);
  near(none.totalDamage, simulate(data, { ...ahri, combo: "E Q W R", items: [...ahri.items!, "Titanic Hydra"] }).totalDamage, 0.1);
  // By damage a Hydra's Crescent deals the same before any step; by DPS it's worth the most after an
  // attack, which it resets: the next one comes sooner.
  const jax: Scenario = { champion: "Jax", level: 11, items: ["Trinity Force"], combo: "E Q AA W AA AA R AA", target: { preset: "squishy" } };
  const [byDamage, byDps] = [rank(jax, "Ravenous Hydra", "damage"), rank(jax, "Ravenous Hydra", "dps")];
  assert.equal(byDps.active?.at, 5);
  assert.notEqual(byDamage.active?.at, 5);
  assert.ok(byDps.dpsGain > 2 * byDamage.dpsGain);
  assert.ok(byDps.duration < byDamage.duration - 0.5);
  // An empty combo's only step.
  const alone = rank({ ...ahri, combo: "" }, "Hextech Gunblade");
  assert.equal(alone.active?.at, 0);
  assert.ok(alone.gain > 100);
});

test("rank items: an active isn't cast where it keeps the target beside you: after a wait, with no attack or cast at once after it", () => {
  // Sunfire Aegis' Immolate burns for 3s after an attack or a cast, and through a wait, no longer. An
  // active after an attack is cast as that one's over: no more of the burn. After a wait it's 3s more.
  const singed = { champion: "Singed", level: 6, items: ["Sunfire Aegis"], target: { maxHp: 2000, armor: 0, mr: 0 } };
  const ticks = (r: { events: { flags: { aura?: boolean } }[] }) => r.events.filter((e) => e.flags.aura).length;
  const run = (base: Scenario, item: string, combo: string) => simulate(data, { ...base, items: [...base.items!, item], combo });
  const rank = (base: Scenario, item: string) => rankItems(data, base, { candidates: [item] }).items[0];
  const bolt = "item:Hextech_Gunblade";
  assert.equal(ticks(run({ ...singed, combo: "" }, "Hextech Gunblade", "AA " + bolt)), ticks(run({ ...singed, combo: "" }, "Hextech Gunblade", "AA")));
  // A combo that's a wait: after it, the burn is twice as long, more than the bolt deals and all a
  // Crescent with no attack to follow would add. First, the bolt alone; the Crescent, not cast.
  const wait = { ...singed, combo: "wait{3s}" };
  const after = run(wait, "Hextech Gunblade", "wait{3s} " + bolt);
  assert.equal(ticks(after), 2 * ticks(simulate(data, wait)));
  const gunblade = rank(wait, "Hextech Gunblade");
  assert.equal(gunblade.active?.at, 0);
  near(gunblade.totalDamage, run(wait, "Hextech Gunblade", bolt + " wait{3s}").totalDamage, 0.1);
  assert.ok(gunblade.totalDamage < after.totalDamage - 50);
  assert.equal(rank(wait, "Titanic Hydra").active, undefined);
  // Nor between two waits, nor before a cast that waits on its cooldown: Garen's second Q.
  const waits = { ...singed, combo: "AA wait{2s} wait{1s}" };
  assert.equal(rank(waits, "Hextech Gunblade").active?.at, 0);
  assert.ok(ticks(run(waits, "Hextech Gunblade", "AA wait{2s} " + bolt + " wait{1s}")) > ticks(simulate(data, waits)));
  const garen = { champion: "Garen", level: 11, items: ["Sunfire Aegis"], combo: "Q wait{1s} Q", target: { maxHp: 3000, armor: 50, mr: 50 } };
  const held = rank(garen, "Hextech Gunblade");
  assert.equal(held.active?.at, 0);
  assert.ok(run(garen, "Hextech Gunblade", "Q wait{1s} " + bolt + " Q").totalDamage > held.totalDamage + 10);
  // After a wait an attack or a cast follows at once, it's a place like any other: Actualizer's 8s of
  // Mana Made Real are for the abilities, not the wait before them.
  const ahri: Scenario = { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: "wait{8s} E Q W R", target: { preset: "squishy" } };
  const real = rank(ahri, "Actualizer");
  assert.equal(real.active?.at, 1);
  assert.ok(real.totalDamage > run(ahri, "Actualizer", "item:Actualizer wait{8s} E Q W R").totalDamage + 100);
  // And after the last step, where that's an attack or a cast: Zed's Death Mark alone, the bolt after it.
  const zed: Scenario = { champion: "Zed", level: 11, items: ["Youmuu's Ghostblade"], combo: "R", target: { preset: "squishy" } };
  const last = rank(zed, "Hextech Gunblade");
  assert.equal(last.active?.at, 1);
  near(last.totalDamage, run(zed, "Hextech Gunblade", "R " + bolt).totalDamage, 0.1);
  assert.ok(last.totalDamage > run(zed, "Hextech Gunblade", bolt + " R").totalDamage + 10);
});

test("rank items, item sets and optimize without actives: an item's active only where the combo has its step", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: "E Q W R AA", target: { preset: "squishy" as const } };
  const candidates = ["Hextech Gunblade", "Hextech Rocketbelt", "Rabadon's Deathcap", "Shadowflame"];
  const was = simulate(data, base).totalDamage;
  const plain = (items: (number | string)[], combo = base.combo) => simulate(data, { ...base, items: [...base.items, ...items], combo }).totalDamage - was;
  const rows = rankItems(data, base, { candidates, actives: false }).items;
  for (const row of rows) {
    assert.equal(row.active, undefined);
    near(row.gain, plain([row.id]), 0.1);
  }
  assert.equal(rows.find((x) => x.item === "Hextech Gunblade")!.itemDamage, 0);
  assert.ok(rankItems(data, base, { candidates }).items.find((x) => x.item === "Hextech Gunblade")!.gain > plain([3146]) + 100);
  // The combo's own step still casts it.
  const own = base.combo + " item:Hextech_Gunblade";
  const cast = rankItems(data, { ...base, combo: own }, { candidates: ["Hextech Gunblade"], actives: false }).items[0];
  near(cast.gain, plain([3146], own), 0.1);
  assert.ok(cast.itemDamage > 100);
  const sets = rankItemSets(data, base, { size: 2, candidates, actives: false }).sets;
  assert.equal(sets.length, 6);
  for (const s of sets) {
    assert.equal(s.actives, undefined);
    near(s.gain, plain(s.items.map((x) => x.id)), 0.1);
  }
  const best = optimizeItems(data, base, { slots: 2, pool: candidates, actives: false }).best;
  for (const b of best) {
    assert.equal(b.actives, undefined);
    near(b.summary.totalDamage, simulate(data, { ...base, items: b.ids }).totalDamage, 0.1);
  }
});

test("actives' steps go in a combo where they were ranked, but those the combo has", () => {
  const steps = parseCombo("E Q W R");
  const bolt = { id: 3146, name: "Lightning Bolt", step: "item:Hextech_Gunblade", at: 1 };
  const rocket = { id: 3152, name: "Supersonic", step: "item:Hextech_Rocketbelt", at: 0 };
  const placed = (combo: string, uses: (typeof bolt)[]) => formatCombo(withActiveSteps(data, parseCombo(combo), uses));
  assert.equal(placed("E Q W R", [bolt]), "E item:Hextech_Gunblade Q W R");
  assert.equal(placed("E Q W R", [bolt, rocket]), "item:Hextech_Rocketbelt E item:Hextech_Gunblade Q W R");
  // Before the same step, in the order given.
  assert.equal(placed("E Q", [bolt, { ...rocket, at: 1 }]), "E item:Hextech_Gunblade item:Hextech_Rocketbelt Q");
  // Placed in a longer combo than this one: last.
  assert.equal(placed("E", [{ ...bolt, at: 4 }]), "E item:Hextech_Gunblade");
  assert.equal(placed("", [bolt]), "item:Hextech_Gunblade");
  // The combo has a step for the item, by any name of it: none added, and the steps are the same.
  assert.equal(placed("E item:gunblade Q", [bolt, rocket]), "item:Hextech_Rocketbelt E item:gunblade Q");
  const own = parseCombo("E item:3146 Q");
  assert.equal(withActiveSteps(data, own, [bolt]), own);
  assert.equal(withActiveSteps(data, steps, []), steps);
  // In words, among a combo's steps.
  assert.equal(activePlace({ at: 0 }, 4), "first");
  assert.equal(activePlace({ at: 2 }, 4), "as step 3");
  assert.equal(activePlace({ at: 4 }, 4), "last");
  assert.equal(activePlace({ at: 0 }, 0), "");
});

test("item sets and optimize: a build has its items' actives cast, each where its item alone is ranked with it", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: "E Q W R AA", target: { preset: "squishy" as const } };
  const candidates = ["Hextech Gunblade", "Hextech Rocketbelt", "Rabadon's Deathcap", "Shadowflame"];
  const alone = new Map(rankItems(data, base, { candidates }).items.map((x) => [x.id, x.active]));
  assert.deepEqual(
    [...alone.values()]
      .filter(Boolean)
      .map((a) => a!.name)
      .sort(),
    ["Lightning Bolt", "Supersonic"],
  );
  const was = simulate(data, base).totalDamage;
  const sets = rankItemSets(data, base, { size: 2, candidates }).sets;
  assert.equal(sets.length, 6);
  for (const s of sets) {
    const uses = s.items.flatMap((x) => alone.get(x.id) ?? []);
    assert.deepEqual(s.actives, uses.length ? uses : undefined);
    const combo = withActiveSteps(data, parseCombo(base.combo), uses);
    near(s.gain, simulate(data, { ...base, items: [...base.items, ...s.items.map((x) => x.id)], combo }).totalDamage - was, 0.1);
  }
  const both = sets.find((s) => s.actives?.length === 2)!;
  assert.deepEqual(both.itemHits.map((h) => h.name).sort(), ["Lightning Bolt", "Supersonic"]);
  // The combo's own step for one of them: cast there, and no set has it to add.
  const own = rankItemSets(data, { ...base, combo: base.combo + " item:Hextech_Gunblade" }, { size: 2, candidates }).sets;
  assert.ok(own.every((s) => (s.actives ?? []).every((a) => a.name === "Supersonic")));
  assert.ok(own.some((s) => s.itemHits.some((h) => h.name === "Lightning Bolt")));
  // optimize's builds, the same.
  const best = optimizeItems(data, base, { slots: 2, pool: candidates }).best;
  assert.equal(best.length, 6);
  for (const b of best) {
    const uses = b.ids.flatMap((id) => alone.get(id) ?? []);
    assert.deepEqual(b.actives, uses.length ? uses : undefined);
    near(b.summary.totalDamage, sets.find((s) => s.items.every((x) => b.ids.includes(x.id)))!.totalDamage, 0.1);
  }
});

test("rank items: what an item adds per second, by more damage and by the same sooner", () => {
  const base = { champion: "Jinx", level: 11, items: ["Berserker's Greaves", "Kraken Slayer"], combo: "AA*3 W AA*4", target: { preset: "squishy" as const } };
  const was = simulate(data, base);
  const res = rankItems(data, base, { candidates: ["Infinity Edge", "Yun Tal Wildarrows"], metric: "dps" });
  // Its numbers, as simulate has them: the damage over the seconds the combo's actions take.
  for (const row of res.items) {
    const r = simulate(data, { ...base, items: [...base.items, row.item] });
    near(row.duration, r.comboTime, 0.001);
    near(row.dps, r.totalDamage / r.comboTime, 0.1);
    near(row.dpsGain, r.dps - was.dps);
    near(row.dpsGainPerGold, ((r.dps - was.dps) / row.gold) * 1000);
  }
  // Yun Tal Wildarrows' attack speed: less damage than Infinity Edge, in less time, for more per second.
  assert.deepEqual(
    res.items.map((r) => r.item),
    ["Yun Tal Wildarrows", "Infinity Edge"],
  );
  const [arrows, edge] = res.items;
  assert.ok(arrows.gain < edge.gain && arrows.dpsGain > edge.dpsGain);
  assert.equal(edge.duration, res.base.duration);
  assert.ok(arrows.duration < res.base.duration - 0.5);
  // Infinity Edge's is its damage over the combo's seconds; Yun Tal Wildarrows' has the build's own damage sooner too.
  near(edge.dpsGain, edge.gain / edge.duration, 0.1);
  near(arrows.dpsGain, arrows.gain / arrows.duration + was.totalDamage * (1 / arrows.duration - 1 / was.duration), 0.1);
  assert.ok(arrows.dpsGain > arrows.gain / arrows.duration + 30);
});

test("settings.finishDots off: burns and bleeds stop with the combo, a wait as its last step putting its end later; a hit on its way lands whenever", () => {
  const ahri = { champion: "Ahri", level: 11, items: ["Luden's Echo", "Sorcerer's Shoes"], target: { preset: "squishy" as const } };
  const run = (combo: string, finishDots = false) => simulate(data, { ...ahri, combo, settings: { finishDots } });
  const ticks = (r: { events: { time: number; flags: { dot: boolean } }[] }) => r.events.filter((e) => e.flags.dot);
  // Ignite, cast last: five ticks a second apart where burns finish, none of them once the combo has ended.
  const whole = run("E Q W R AA R ignite", true);
  assert.equal(ticks(whole).length, 5);
  const stopped = run("E Q W R AA R ignite");
  assert.equal(ticks(stopped).length, 0);
  near(stopped.totalDamage, whole.totalDamage - whole.dotDamage, 1e-6);
  // The combo's last hit lands after its last cast all the same.
  assert.ok(stopped.events.at(-1)!.time > stopped.comboTime + 0.5);
  // A wait as the last step puts the combo's end later: the ticks in it count, the one at its very end too.
  for (const [wait, n] of [
    ["wait", 1],
    ["wait{2s}", 2],
    ["wait{2.4s}", 2],
    ["wait{8s}", 5],
  ] as const) {
    const r = run(`E Q W R AA R ignite ${wait}`);
    assert.equal(ticks(r).length, n, wait);
    assert.ok(
      ticks(r).every((e) => e.time <= r.comboTime + 1e-9),
      wait,
    );
  }
  near(run("E Q W R AA R ignite wait{2s}").comboTime, stopped.comboTime + 2, 1e-9);
  // Cast first, it burns through the combo.
  assert.ok(ticks(run("ignite E Q W R AA R")).length >= 1);
  // Brand's last Pyroclasm bounce lands seconds after his last cast, burns stopped or not; his Blaze stops with the combo.
  const brand = simulate(data, { ...ahri, champion: "Brand", combo: "E Q W R", settings: { finishDots: false } });
  const bounce = brand.events.filter((e) => e.label === "Pyroclasm (bounce)").at(-1)!;
  assert.ok(bounce.time > brand.comboTime + 3);
  assert.ok(ticks(brand).length > 0 && ticks(brand).every((e) => e.time <= brand.comboTime + 1e-9));
});

test("settings.castDuration: the duration, which DPS is over, ends with the combo's last action, what lands after it adding damage and no time; off, with the last damage", () => {
  const ahri = { champion: "Ahri", level: 11, items: ["Luden's Echo", "Sorcerer's Shoes"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  const toDamage = { ...ahri, settings: { castDuration: false } };
  const [r, was] = [simulate(data, ahri), simulate(data, toDamage)];
  // The same combo either way, its last hit landing well after its last cast.
  assert.equal(r.totalDamage, was.totalDamage);
  assert.equal(r.comboTime, was.comboTime);
  assert.equal(r.duration, r.comboTime);
  near(r.dps, r.totalDamage / r.comboTime, 1e-9);
  assert.equal(was.duration, was.events.at(-1)!.time);
  assert.ok(was.duration > was.comboTime + 0.5);
  near(was.dps, was.totalDamage / was.duration, 1e-9);
  // Liandry's Torment burns on after the combo and Stormsurge's Squall strikes late: they add their damage, all of
  // it, and to the last cast no time; to the last damage, time too, for less per second than their damage over it.
  for (const item of ["Liandry's Torment", "Stormsurge"]) {
    const [row] = rankItems(data, ahri, { candidates: [item] }).items;
    const [late] = rankItems(data, toDamage, { candidates: [item] }).items;
    assert.ok(row.gain > 100, item);
    assert.equal(late.gain, row.gain, item);
    near(row.duration, r.comboTime, 0.001);
    near(row.dpsGain, row.gain / r.comboTime, 0.1);
    assert.ok(late.duration > was.duration + 0.2, item);
    assert.ok(late.dpsGain < late.gain / late.duration - 20, item);
  }
  // The burn, seconds long: to the last damage, less per second than without it.
  const [torment] = rankItems(data, toDamage, { candidates: ["Liandry's Torment"] }).items;
  assert.ok(torment.duration > was.duration + 2 && torment.dpsGain < -100 && torment.dpsGainPerGold < 0);
  // Nothing cast, Ignite alone: no duration, and its DPS over a second, as damage all at once is; to the last damage, over its burn.
  const ignite = simulate(data, { ...ahri, combo: "ignite" });
  assert.equal(ignite.duration, 0);
  assert.equal(ignite.dps, ignite.totalDamage);
  // A cast of under a second, likewise: what it deals, not that several times over.
  const quick = simulate(data, { ...ahri, combo: "Q" });
  assert.ok(quick.duration > 0 && quick.duration < 1 && quick.totalDamage > 100);
  assert.equal(quick.dps, quick.totalDamage);
  const burnt = simulate(data, { ...toDamage, combo: "ignite" });
  assert.ok(burnt.duration > 4);
  near(burnt.dps, burnt.totalDamage / burnt.duration, 1e-9);
});

test("item sets: the best by damage and per gold of every set of the candidates", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo", "Sorcerer's Shoes"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  const candidates = [
    "Rabadon's Deathcap",
    "Shadowflame",
    "Stormsurge",
    "Void Staff",
    "Lich Bane",
    "Zhonya's Hourglass",
    "Cosmic Drive",
    "Horizon Focus",
    "Blackfire Torch",
    "Liandry's Torment",
    "Morellonomicon",
  ];
  const res = rankItemSets(data, base, { size: 3, candidates });
  // Every set of three, simulated.
  const was = simulate(data, base).totalDamage;
  const every: { key: string; gain: number; perGold: number }[] = [];
  for (let i = 0; i < candidates.length; i++)
    for (let j = i + 1; j < candidates.length; j++)
      for (let k = j + 1; k < candidates.length; k++) {
        const set = [candidates[i], candidates[j], candidates[k]];
        const gain = simulate(data, { ...base, items: [...base.items, ...set] }).totalDamage - was;
        const gold = set.reduce((sum, q) => sum + findItem(data, q).gold.total, 0);
        every.push({ key: [...set].sort().join(" + "), gain, perGold: (gain / gold) * 1000 });
      }
  const keys = (xs: { key: string }[]) => xs.slice(0, 5).map((x) => x.key);
  const found = res.sets.map((s) => ({
    key: s.items
      .map((x) => x.item)
      .sort()
      .join(" + "),
    gain: s.gain,
    perGold: s.gainPerGold,
  }));
  for (const by of ["gain", "perGold"] as const)
    assert.deepEqual(keys([...found].sort((a, b) => b[by] - a[by])), keys(every.sort((a, b) => b[by] - a[by])), by);
  // Fewer simulations than the 165 sets of three, let alone the 231 builds with one to three more items.
  assert.ok(res.evaluated < 165, `${res.evaluated} simulations`);
  // Its numbers, as simulate has them.
  const top = res.sets[0];
  const gold = top.items.reduce((sum, x) => sum + data.items[x.id].gold.total, 0);
  assert.equal(top.gold, gold);
  near(top.gain, simulate(data, { ...base, items: [...base.items, ...top.items.map((x) => x.id)] }).totalDamage - was, 0.1);
  near(top.gainPerGold, (top.gain / gold) * 1000, 0.1);
});

test("item sets by DPS: the best in all and per gold of every set of the candidates, not those that add the most damage", () => {
  const base = { champion: "Jinx", level: 11, items: ["Berserker's Greaves", "Kraken Slayer"], combo: "AA*3 W AA*4", target: { preset: "squishy" as const } };
  const candidates = [
    "Infinity Edge",
    "Yun Tal Wildarrows",
    "Lord Dominik's Regards",
    "The Collector",
    "Stormrazor",
    "Blade of The Ruined King",
    "Phantom Dancer",
    "Guinsoo's Rageblade",
    "Bloodthirster",
    "Statikk Shiv",
    "Liandry's Torment",
  ];
  const res = rankItemSets(data, base, { size: 3, candidates, metric: "dps" });
  // Every set of three the shop sells together, simulated.
  const was = simulate(data, base);
  const every: { key: string; gain: number; perGold: number }[] = [];
  for (let i = 0; i < candidates.length; i++)
    for (let j = i + 1; j < candidates.length; j++)
      for (let k = j + 1; k < candidates.length; k++) {
        const set = [candidates[i], candidates[j], candidates[k]].map((q) => findItem(data, q));
        if (set.some((it, n) => conflicts(set.slice(0, n), it))) continue;
        const gain = simulate(data, { ...base, items: [...base.items, ...set.map((it) => it.id)] }).dps - was.dps;
        const gold = set.reduce((sum, it) => sum + it.gold.total, 0);
        every.push({
          key: set
            .map((it) => it.name)
            .sort()
            .join(" + "),
          gain,
          perGold: (gain / gold) * 1000,
        });
      }
  const keys = (xs: { key: string }[]) => xs.slice(0, 5).map((x) => x.key);
  const keyOf = (s: ItemSet) =>
    s.items
      .map((x) => x.item)
      .sort()
      .join(" + ");
  const found = res.sets.map((s) => ({ key: keyOf(s), gain: s.dpsGain, perGold: s.dpsGainPerGold }));
  for (const by of ["gain", "perGold"] as const)
    assert.deepEqual(keys([...found].sort((a, b) => b[by] - a[by])), keys(every.sort((a, b) => b[by] - a[by])), by);
  // Ranked by the DPS they add, with their damage beside it: each as simulate has it.
  assert.ok(res.sets.every((s, i) => i === 0 || res.sets[i - 1].dpsGain >= s.dpsGain));
  const top = res.sets[0];
  const r = simulate(data, { ...base, items: [...base.items, ...top.items.map((x) => x.id)] });
  near(top.dpsGain, r.dps - was.dps);
  near(top.dpsGainPerGold, ((r.dps - was.dps) / top.gold) * 1000);
  near(top.gain, r.totalDamage - was.totalDamage, 0.1);
  near(top.duration, r.duration, 0.001);
  // The search by damage has another best set, slower and of more damage.
  const byDamage = rankItemSets(data, base, { size: 3, candidates }).sets[0];
  assert.notEqual(keyOf(byDamage), keyOf(top));
  assert.ok(byDamage.gain > top.gain && byDamage.dpsGain < top.dpsGain && byDamage.duration > top.duration);
  // Where the duration ends with the last damage, a burn that mostly makes it longer is in none of the best.
  const late = rankItemSets(data, { ...base, settings: { castDuration: false } }, { size: 3, candidates, metric: "dps" }).sets;
  assert.ok(late.length > 0 && !late.some((s) => s.items.some((x) => x.item === "Liandry's Torment")));
});

test("item sets: an item that adds nothing alone, tried with the best sets until it adds to one: Stormsurge, short of its burst alone", () => {
  // With only a wait for a combo (Immolate deals nothing after a combo's end), Singed's items deal some
  // 215 in Stormsurge's 2.5s, short of the 25% of the target's 925 HP that sets off its Squall; each of
  // the other items that add damage takes them past it.
  const base = {
    champion: "Singed",
    level: 6,
    items: ["Sunfire Aegis", "Warmog's Armor", "Heartsteel", "Abyssal Mask"],
    combo: "wait{3s}",
    target: { maxHp: 925, armor: 0, mr: 0 },
  };
  const others = ["Winter's Approach", "Protoplasm Harness", "Titanic Hydra", "Riftmaker", "Liandry's Torment"];
  const candidates = ["Stormsurge", ...others, "Rabadon's Deathcap", "Boots of Swiftness"];
  assert.equal(rankItems(data, base, { candidates: ["Stormsurge"] }).items[0].gain, 0);
  for (const it of others) assert.equal(rankItems(data, { ...base, items: [...base.items, it] }, { candidates }).items[0].item, "Stormsurge", it);
  const names = (s: ItemSet) => s.items.map((x) => x.item);
  const key = (s: ItemSet) => names(s).sort().join(" + ");
  // The best pairs, both ways: Stormsurge with each of them.
  const pairs = rankItemSets(data, base, { size: 2, candidates }).sets;
  const withIt = new Set(others.map((it) => [it, "Stormsurge"].sort().join(" + ")));
  assert.deepEqual(new Set(pairs.slice(0, 5).map(key)), withIt);
  assert.deepEqual(
    new Set(
      [...pairs]
        .sort((a, b) => b.gainPerGold - a.gainPerGold)
        .slice(0, 5)
        .map(key),
    ),
    withIt,
  );
  const was = simulate(data, base).totalDamage;
  near(pairs[0].gain, simulate(data, { ...base, items: [...base.items, ...names(pairs[0])] }).totalDamage - was, 0.1);
  // Not with an item that adds nothing to the set it's tried with: the boots, or Rabadon's Deathcap,
  // whose only AP to multiply is Stormsurge's, for a Squall no pair of the two sets off.
  assert.ok(pairs.every((s) => !names(s).includes("Boots of Swiftness") && !names(s).includes("Rabadon's Deathcap")));
  // In seven slots, Rabadon's Deathcap adds to the best pair, Stormsurge's Squall: so it's tried with the others too.
  const threes = rankItemSets(data, base, { size: 3, candidates, fits: (b) => b.length <= 7 }).sets;
  assert.ok(names(threes[0]).includes("Stormsurge"));
  const deathcap = threes.find((s) => key(s) === "Liandry's Torment + Rabadon's Deathcap + Stormsurge")!;
  near(deathcap.gain, simulate(data, { ...base, items: [...base.items, ...names(deathcap)] }).totalDamage - was, 0.1);
  assert.ok(threes.some((s) => key(s) === "Rabadon's Deathcap + Stormsurge + Winter's Approach"));
  assert.ok(threes.every((s) => !names(s).includes("Boots of Swiftness")));
});

test("item sets: of as many items as each add, where that's fewer than asked for, as a search for as many finds them: the boots slot's pair, on a target without magic resist", () => {
  // A slot and the boots slot: a set of two has a pair of boots. Sorcerer's Shoes add their magic
  // penetration's worth, and nothing on a target with no magic resist, as Boots of Swiftness do on any.
  const base = { champion: "Ahri", level: 11, combo: "E Q W R AA R" };
  const candidates = ["Rabadon's Deathcap", "Shadowflame", "Sorcerer's Shoes", "Boots of Swiftness"];
  const fits = (b: ItemData[]) => b.length <= 2 && b.filter((it) => !it.tags.includes("Boots")).length <= 1;
  const names = (s: ItemSet) => s.items.map((x) => x.item);
  const resisting = rankItemSets(data, { ...base, target: { preset: "squishy" as const } }, { size: 2, candidates, fits });
  assert.ok(resisting.sets.length > 0);
  assert.ok(resisting.sets.every((s) => names(s).length === 2 && names(s).includes("Sorcerer's Shoes")));
  // No pair adds anything: the sets of one, each item that adds damage.
  const target = { maxHp: 2000, armor: 0, mr: 0 };
  const bare = rankItemSets(data, { ...base, target }, { size: 2, candidates, fits });
  const ones = rankItemSets(data, { ...base, target }, { size: 1, candidates, fits });
  assert.deepEqual(bare.sets.map(names).sort(), [["Rabadon's Deathcap"], ["Shadowflame"]]);
  assert.deepEqual(bare.sets, ones.sets);
  assert.ok(bare.evaluated > ones.evaluated);
  // None where nothing adds anything: a combo of nothing.
  assert.deepEqual(rankItemSets(data, { ...base, combo: "", target }, { size: 2, candidates, fits }).sets, []);
  // A build of seven from nothing, the seventh the boots slot's: the sets of six, the same a search
  // for six finds, their order and their parts too.
  const more = ["Luden's Echo", "Lich Bane", "Stormsurge", "Malignance", "Hextech Gunblade", "Void Staff", "Berserker's Greaves"];
  const seven = { candidates: [...candidates, ...more], fits: (b: ItemData[]) => b.length <= 7 && b.filter((it) => !it.tags.includes("Boots")).length <= 6 };
  const full = rankItemSets(data, { ...base, target }, { size: 7, ...seven });
  assert.ok(full.sets.length > 0);
  assert.ok(full.sets.every((s) => s.items.length === 6));
  assert.deepEqual(full.sets, rankItemSets(data, { ...base, target }, { size: 6, ...seven }).sets);
  assert.notDeepEqual(full.sets, rankItemSets(data, { ...base, target }, { size: 5, ...seven }).sets);
});

test("item sets: a build of the other kind than the best smaller sets': Yunara's AP items, behind her AD ones up to five and ahead at six", () => {
  // An attack in Transcendent State: its physical damage, which AD and crit add to, and Cultivation of
  // Spirit's two magic on-hits, which AP does. Of these, two to five AP items add less than as many AD
  // ones; six add more, each adding more to the others (Rabadon's Deathcap's AP, Void Staff's
  // penetration, Stormsurge's Squall once they deal a quarter of the target's health). The search built
  // only on the best sets of each size, by damage and per gold: AD ones, so its six were AD too.
  // On a squishy with Guardian Angel and Banshee's Veil: without their resists, five AP items are ahead already.
  const base = { champion: "Yunara", level: 18, combo: "R E AA", target: guarded };
  const ad = ["Essence Reaver", "Voltaic Cyclosword", "Lord Dominik's Regards", "Infinity Edge", "Hexoptics C44", "Umbral Glaive"];
  const ap = ["Dusk and Dawn", "Void Staff", "Nashor's Tooth", "Rabadon's Deathcap", "Stormsurge", "Luden's Echo"];
  const candidates = [...ad, ...ap];
  const names = (s: ItemSet) => s.items.map((x) => x.item).sort();
  const key = (s: ItemSet) => names(s).join(" + ");
  const was = simulate(data, base).totalDamage;
  const gain = (items: string[]) => simulate(data, { ...base, items }).totalDamage - was;
  const subsets = (xs: string[], k: number): string[][] =>
    k === 0 ? [[]] : xs.length < k ? [] : [...subsets(xs.slice(1), k - 1).map((s) => [xs[0], ...s]), ...subsets(xs.slice(1), k)];
  for (const size of [2, 3, 4, 5]) {
    const top = rankItemSets(data, base, { size, candidates }).sets[0];
    assert.ok(
      names(top).every((q) => ad.includes(q)),
      `${size}: ${key(top)}`,
    );
    // No set of AP items of the size adds as much.
    assert.ok(Math.max(...subsets(ap, size).map(gain)) < top.gain, `${size}`);
  }
  // Six: the AP items, the best both ways of every set of six, simulated.
  const res = rankItemSets(data, base, { size: 6, candidates });
  const every = subsets(candidates, 6).map((set) => {
    const g = gain(set);
    return { key: [...set].sort().join(" + "), gain: g, perGold: g / set.reduce((sum, q) => sum + findItem(data, q).gold.total, 0) };
  });
  assert.equal(key(res.sets[0]), [...ap].sort().join(" + "));
  assert.equal(key(res.sets[0]), every.sort((a, b) => b.gain - a.gain)[0].key);
  assert.equal(key([...res.sets].sort((a, b) => b.gainPerGold - a.gainPerGold)[0]), every.sort((a, b) => b.perGold - a.perGold)[0].key);
  near(res.sets[0].gain, gain(ap), 0.1);
  assert.ok(res.sets[0].gain > 1.05 * gain(ad));
  // Under three fifths of the 924 sets of six, with the builds on the way to the sets returned at the levels they're bought at.
  assert.ok(res.evaluated < 0.6 * every.length, `${res.evaluated} simulations`);
});

test("item sets: the best sets beside the best one, an item from another of the best: Yunara's ten best both ways of every set", () => {
  // The search swaps each item of its best set for each candidate: the sets one item from the best.
  // The sets one item from the second or the fifth best (Lich Bane in Dusk and Dawn's place, Sundered
  // Sky in Nashor's Tooth's) it had only by chance, 9 of the 10 best by damage here and 7 of the 10 per
  // gold, until it swapped the items of its five best both ways for those of the sets it returns.
  const base = { champion: "Yunara", level: 18, combo: "R E AA", target: { preset: "squishy" as const } };
  const candidates = [
    ...["Essence Reaver", "Voltaic Cyclosword", "Lord Dominik's Regards", "Infinity Edge", "Hexoptics C44", "Umbral Glaive"],
    ...["Dusk and Dawn", "Void Staff", "Nashor's Tooth", "Rabadon's Deathcap", "Stormsurge", "Luden's Echo", "Lich Bane", "Sundered Sky"],
  ];
  const was = simulate(data, base).totalDamage;
  const subsets = (xs: string[], k: number): string[][] =>
    k === 0 ? [[]] : xs.length < k ? [] : [...subsets(xs.slice(1), k - 1).map((s) => [xs[0], ...s]), ...subsets(xs.slice(1), k)];
  // Every set of six the shop sells: one Spellblade item (Essence Reaver, Lich Bane, Dusk and Dawn).
  const every = subsets(candidates, 6)
    .filter((set) =>
      set.every(
        (q, i) =>
          !conflicts(
            set.slice(0, i).map((x) => findItem(data, x)),
            findItem(data, q),
          ),
      ),
    )
    .map((set) => {
      const gain = simulate(data, { ...base, items: set }).totalDamage - was;
      return { key: [...set].sort().join(" + "), gain, perGold: gain / set.reduce((sum, q) => sum + findItem(data, q).gold.total, 0) };
    });
  assert.ok(every.length > 1500);
  const res = rankItemSets(data, base, { size: 6, candidates });
  const have = new Set(
    res.sets.map((s) =>
      s.items
        .map((x) => x.item)
        .sort()
        .join(" + "),
    ),
  );
  for (const by of ["gain", "perGold"] as const)
    assert.deepEqual(
      every
        .sort((a, b) => b[by] - a[by])
        .slice(0, 10)
        .filter((s) => !have.has(s.key)),
      [],
      by,
    );
  // Two fifths of the sets, with the builds on the way to those returned at the levels they're bought at.
  assert.ok(res.evaluated < 0.4 * every.length, `${res.evaluated} simulations`);
});

test("item sets: the best set of the other kind where it comes near the best one: Ornn's AD items, a little behind his AP ones", () => {
  // His best six are AP items; the best six of the AD ones add 6% less. The search builds on the two
  // sets of each size that add the most physical damage, which aren't the AD sets that add the most
  // damage: the only set of AD items it had was eighth, 9% behind, with an Essence Reaver and an Infinity
  // Edge. Now it swaps the items of the best set of the other type of damage too, as it does the best set's.
  // On a squishy with Guardian Angel and Banshee's Veil: without its armor, the best AD six have an
  // Essence Reaver and an Infinity Edge where a Youmuu's Ghostblade and an Umbral Glaive.
  const base = { champion: "Ornn", level: 18, combo: "Q W E R AA R", target: guarded };
  const ap = ["Blackfire Torch", "Liandry's Torment", "Lich Bane", "Shadowflame", "Stormsurge", "Void Staff"];
  const others = ["Luden's Echo", "Abyssal Mask", "Rabadon's Deathcap", "Sorcerer's Shoes", "Cryptbloom", "Malignance", "Horizon Focus", "Cosmic Drive"];
  const ad = [
    "Bastionbreaker",
    "Lord Dominik's Regards",
    "The Collector",
    "Umbral Glaive",
    "Voltaic Cyclosword",
    "Youmuu's Ghostblade",
    "Essence Reaver",
    "Infinity Edge",
  ];
  const { sets } = rankItemSets(data, base, { size: 6, candidates: [...ap, ...others, ...ad] });
  const names = (s: ItemSet) => s.items.map((x) => x.item).sort();
  assert.deepEqual(names(sets[0]), [...ap].sort());
  // The best of every set of six of the AD items, simulated.
  const was = simulate(data, base).totalDamage;
  const sixes = ad.flatMap((a, i) => ad.slice(i + 1).map((b) => ad.filter((q) => q !== a && q !== b)));
  const gains = sixes.map((set) => simulate(data, { ...base, items: set }).totalDamage - was);
  const best = sixes[gains.indexOf(Math.max(...gains))];
  assert.deepEqual([...best].sort(), [
    "Bastionbreaker",
    "Lord Dominik's Regards",
    "The Collector",
    "Umbral Glaive",
    "Voltaic Cyclosword",
    "Youmuu's Ghostblade",
  ]);
  const at = sets.findIndex((s) => names(s).join() === [...best].sort().join());
  assert.ok(at > 0 && at < 6, `${at}`);
  near(sets[at].gain, Math.max(...gains), 0.1);
  assert.ok(sets[at].gain > 0.9 * sets[0].gain && sets[at].gain < sets[0].gain);
  // Its like too: the other sets of AD items alone among the best.
  assert.ok(sets.filter((s) => names(s).every((q) => ad.includes(q))).length >= 4);
});

test("item sets: bought as the shop buys them, fitting the build's slots", () => {
  const base = { champion: "Ahri", level: 11, items: ["Luden's Echo", "Boots"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  const candidates = ["Sorcerer's Shoes", "Berserker's Greaves", "Spellslinger's Shoes", "Rabadon's Deathcap", "Shadowflame", "Lich Bane", "Trinity Force"];
  const { sets } = rankItemSets(data, base, { size: 2, candidates });
  const names = (s: ItemSet) => s.items.map((x) => x.item);
  const shoes = sets.find((s) => names(s).includes("Sorcerer's Shoes") && names(s).includes("Rabadon's Deathcap"))!;
  // A pair of boots takes the place of the Boots, for the difference in gold.
  assert.deepEqual(shoes.replaces, [{ item: "Boots", id: 1001 }]);
  assert.equal(shoes.gold, 1100 - 300 + 3500);
  near(
    shoes.gain,
    simulate(data, { ...base, items: ["Luden's Echo", "Sorcerer's Shoes", "Rabadon's Deathcap"] }).totalDamage - simulate(data, base).totalDamage,
    0.1,
  );
  for (const s of sets) {
    const items = s.items.map((x) => data.items[x.id]);
    // One pair of boots, one Spellblade item (Lich Bane, Trinity Force).
    assert.ok(
      items.every((it, i) => !conflicts(items.slice(0, i), it)),
      names(s).join(" + "),
    );
    // Not a pair and its upgrade, which is bought for nothing.
    assert.ok(!(names(s).includes("Sorcerer's Shoes") && names(s).includes("Spellslinger's Shoes")));
  }
  assert.ok(sets.some((s) => s.items.every((x) => !data.items[x.id].tags.includes("Boots"))));
  // With a slot for boots and one for anything else, a set of two is a pair of boots and another item.
  const slots = (b: ItemData[]) => b.filter((it) => !it.tags.includes("Boots")).length <= 2;
  const fitted = rankItemSets(data, base, { size: 2, candidates, fits: slots }).sets;
  assert.ok(fitted.length > 0);
  for (const s of fitted) assert.equal(s.items.filter((x) => data.items[x.id].tags.includes("Boots")).length, 1, names(s).join(" + "));
});

test("item sets: of more items than the build's empty slots, as many bought in place of its components; of as many, with or without", () => {
  const base = { champion: "Talon", level: 13, runes: ["Electrocute"], combo: "W E Q AA R AA", target: { preset: "squishy" as const } };
  // Youmuu's Ghostblade and The Collector are built from a Serrated Dirk, the rest not.
  const candidates = ["Youmuu's Ghostblade", "The Collector", "Infinity Edge", "Lord Dominik's Regards", "Eclipse", "Serylda's Grudge"];
  const sets = (items: string[]) => rankItemSets(data, { ...base, items }, { size: 3, candidates }).sets;
  // 3 items and a Serrated Dirk: 3 more only with one in the Dirk's place.
  const full = sets(["Ionian Boots of Lucidity", "Voltaic Cyclosword", "Hubris", "Serrated Dirk"]);
  assert.ok(full.length > 0);
  for (const s of full) assert.deepEqual(s.replaces, [{ item: "Serrated Dirk", id: 3134 }]);
  // 2 items and the Dirk: 3 more, in place of it or, of none built from it, beside it.
  const roomy = sets(["Ionian Boots of Lucidity", "Voltaic Cyclosword", "Serrated Dirk"]);
  assert.ok(roomy.some((s) => s.replaces) && roomy.some((s) => !s.replaces));
  // How many of a build's items legendaries and boots can be bought in place of, for more gold: a
  // Serrated Dirk, a Long Sword, Boots; not Dark Seal (Mejai's Soulstealer isn't one), nor a pair of
  // boots (its tier 3 is free), nor a legendary.
  const room = (items: string[], candidates?: string[]) => upgradeRoom(data, [...items.map((q) => findItem(data, q).id), null], candidates);
  assert.deepEqual(
    ["Serrated Dirk", "Long Sword", "Boots", "Dark Seal", "Sorcerer's Shoes", "Luden's Echo"].map((q) => room([q])),
    [1, 1, 1, 0, 0, 0],
  );
  // Two Long Swords, two items; two Amplifying Tomes too, as Zhonya's Hourglass in place of both
  // leaves a slot. Two Sheens, none: a Spellblade item in place of one, the other's still there; nor a
  // Sheen beside a Trinity Force. One pair of boots.
  assert.equal(room(["Long Sword", "Long Sword"]), 2);
  assert.equal(room(["Amplifying Tome", "Amplifying Tome"], ["Zhonya's Hourglass"]), 2);
  assert.equal(room(["Sheen", "Sheen"]), 0);
  assert.equal(room(["Sheen", "Trinity Force"]), 0);
  assert.equal(room(["Sheen", "Tiamat", "Serrated Dirk"]), 3);
  assert.equal(room(["Boots", "Boots"]), 0);
  // Of the candidates given: the Dirk's room, with Youmuu's Ghostblade, none without.
  assert.equal(room(["Serrated Dirk"], ["Youmuu's Ghostblade"]), 1);
  assert.equal(room(["Serrated Dirk"], ["Infinity Edge"]), 0);
});

test("item sets: their gain split as an item's is, their own hits by item; a set of one as its item's row", () => {
  // Smolder's Rapid Firecannon takes away from Voltaic's Firmament and Achooo! (see rank items' lost test).
  const base = {
    champion: "Smolder",
    level: 15,
    items: ["Essence Reaver", "Voltaic Cyclosword", "Lord Dominik's Regards"],
    runes: ["Electrocute", "Cheap Shot"],
    options: { stacks: 225 },
    combo: "W Q AA",
    target: { preset: "squishy" as const },
  };
  const candidates = ["Rapid Firecannon", "Stormsurge", "Rabadon's Deathcap", "Infinity Edge"];
  const rows = rankItems(data, base, { candidates, limit: Infinity }).items;
  const ones = rankItemSets(data, base, { size: 1, candidates }).sets;
  assert.equal(ones.length, rows.length);
  for (const s of ones) {
    const { baseDamage, itemDamage, itemHits, procDamage, procs, lostDamage, lost, adaptive } = s;
    const row = rows.find((r) => r.id === s.items[0].id)!;
    assert.ok(itemHits.every((h) => h.source === `item:${row.id}`));
    assert.deepEqual(
      { baseDamage, itemDamage, itemHits: itemHits.map(({ name, damage }) => ({ name, damage })), procDamage, procs, lostDamage, lost, adaptive },
      {
        baseDamage: row.baseDamage,
        itemDamage: row.itemDamage,
        itemHits: row.itemHits,
        procDamage: row.procDamage,
        procs: row.procs,
        lostDamage: row.lostDamage,
        lost: row.lost,
        adaptive: row.adaptive,
      },
      row.item,
    );
  }
  assert.ok(ones.some((s) => s.lostDamage < -50));
  const pairs = rankItemSets(data, base, { size: 2, candidates }).sets;
  const both = pairs.find((s) => s.items.some((x) => x.item === "Stormsurge") && s.items.some((x) => x.item === "Rapid Firecannon"))!;
  // Each item's own hits, named by it: Stormsurge's Squall and Rapid Firecannon's Sharpshooter.
  assert.deepEqual(new Set(both.itemHits.map((h) => h.source)), new Set(["item:4646", "item:3094"]));
  for (const s of pairs) {
    const own = new Set(s.items.map((x) => `item:${x.id}`));
    assert.ok(s.itemHits.every((h) => own.has(h.source)));
    near(
      s.itemHits.reduce((sum, h) => sum + h.damage, 0),
      s.itemDamage,
      0.1 * s.itemHits.length + 0.6,
    );
    near(s.baseDamage + s.itemDamage + s.procDamage + s.lostDamage, s.gain, 0.3);
  }
});

/**
 * A set's items in the order to buy them, from scratch: the greedy pass, each step at the level the
 * build's next item is bought at, its boots aside (the first at 9, then 11, 14, 16 and 18), where the
 * one that adds the most per gold of those left is bought, a pair of boots among them. On the
 * scenario's target as it's given at every level, or on `targetAt`'s at each.
 */
function buyOrder(base: Scenario & { items: string[] }, ids: number[], metric: "damage" | "dps" = "damage", targetAt?: (level: number) => TargetSpec) {
  const LEVELS = [9, 11, 14, 16, 18];
  const boots = (id: number) => data.items[id].tags.includes("Boots");
  const owned = base.items.map((q) => findItem(data, q).id);
  const total = (items: number[], level: number) => {
    const r = simulate(data, { ...base, level, ...(targetAt ? { target: targetAt(level) } : {}), items: [...owned, ...items] });
    return metric === "dps" ? r.dps : r.totalDamage;
  };
  const order: number[] = [];
  const rest = [...ids];
  while (rest.length) {
    const level = LEVELS[Math.min([...owned, ...order].filter((id) => !boots(id)).length, LEVELS.length - 1)];
    const was = total(order, level);
    const perGold = rest.map((id) => (total([...order, id], level) - was) / data.items[id].gold.total);
    order.push(...rest.splice(perGold.indexOf(Math.max(...perGold)), 1));
  }
  return order;
}

const idsOf = (s: ItemSet) => s.items.map((x) => x.id);
const sameItems = (s: ItemSet) => [...idsOf(s)].sort((a, b) => a - b).join();

test("item sets: a set's items in the order to buy them, each adding the most damage per gold to those before it at the level it's bought at", () => {
  const candidates = ["Rabadon's Deathcap", "Shadowflame", "Stormsurge", "Void Staff", "Lich Bane", "Cosmic Drive", "Blackfire Torch", "Liandry's Torment"];
  const ahri = { champion: "Ahri", items: ["Luden's Echo", "Sorcerer's Shoes"], combo: "E Q W R AA R", target: { preset: "squishy" as const } };
  // With Luden's Echo, the build's second item at level 11 and its third at 14, then the last.
  const ordered = (level: number) => {
    const { sets } = rankItemSets(data, { ...ahri, level }, { size: 3, candidates, limit: 5 });
    for (const s of sets) assert.deepEqual(idsOf(s), buyOrder({ ...ahri, level }, idsOf(s)), s.items.map((x) => x.item).join(" → "));
    return sets;
  };
  const [at11, at18] = [ordered(11), ordered(18)];
  // Not the order the search found them in: Rabadon's Deathcap, best alone, multiplies the others' AP, so it's bought last.
  assert.ok(at11.some((s) => s.items.at(-1)!.item === "Rabadon's Deathcap"));
  // Whatever the scenario's level: a set both have is bought in one order.
  const both = at18.filter((s) => at11.some((x) => sameItems(x) === sameItems(s)));
  assert.ok(both.length > 0);
  for (const s of both) assert.deepEqual(idsOf(s), idsOf(at11.find((x) => sameItems(x) === sameItems(s))!));
});

test("item sets: the order to buy a set in is each item's level's, not the scenario's: Gangplank's second item of five", () => {
  const base = {
    champion: "Gangplank",
    level: 18,
    skillOrder: "QEW",
    items: [] as string[],
    runes: ["Stormraider's Surge", "Nimbus Cloak", "Transcendence", "Scorch", "Legend: Haste", "Cut Down", 5008, 5008, 5011],
    options: { "energized.ready": 1 },
    combo: "Q:chain Q",
    target: { preset: "fighter" as const },
  };
  const [reaver, voltaic, dominik] = ["Essence Reaver", "Voltaic Cyclosword", "Lord Dominik's Regards"];
  const candidates = [reaver, voltaic, dominik, "Infinity Edge", "The Collector", "Bastionbreaker", "Mortal Reminder", "Trinity Force"];
  // After Essence Reaver, Lord Dominik's Regards adds the most per gold at level 18, on a fighter with
  // all its items' health and armor; at level 11, where the second item is bought, on its boots and two
  // items, Voltaic Cyclosword does.
  const second = (level: number) =>
    rankItems(data, { ...base, level, items: [reaver] }, { candidates: [voltaic, dominik], metric: "damagePerGold" }).items[0].item;
  assert.equal(second(18), dominik);
  assert.equal(second(11), voltaic);
  const { sets } = rankItemSets(data, base, { size: 5, candidates, limit: 3 });
  assert.deepEqual(
    sets[0].items.map((x) => x.item),
    [reaver, voltaic, dominik, "Infinity Edge", "The Collector"],
  );
  for (const s of sets) assert.deepEqual(idsOf(s), buyOrder(base, idsOf(s)));
});

test("item sets: a target given items has, where each item of a set is bought, as many of them as it has bought by then, in the order given", () => {
  const base = {
    champion: "Gangplank",
    level: 18,
    skillOrder: "QEW",
    items: [] as string[],
    runes: ["Stormraider's Surge", "Nimbus Cloak", "Transcendence", "Scorch", "Legend: Haste", "Cut Down", 5008, 5008, 5011],
    options: { "energized.ready": 1 },
    combo: "Q:chain Q",
  };
  const candidates = [
    "Essence Reaver",
    "Voltaic Cyclosword",
    "Lord Dominik's Regards",
    "Infinity Edge",
    "The Collector",
    "Bastionbreaker",
    "Mortal Reminder",
    "Trinity Force",
  ];
  const sets = (target: TargetSpec, level = 18) => rankItemSets(data, { ...base, level, target }, { size: 5, candidates, limit: 3 }).sets;
  const names = (ids: number[]) => ids.map((id) => data.items[id].name);
  /** A champion with what it has bought of its items at your level: as many as the typical build has at its own. */
  const bought =
    (t: TargetSpec, levelDiff = 0) =>
    (level: number): TargetSpec => ({ ...t, items: t.items!.slice(0, itemsAtLevel(level + levelDiff)) });

  // A preset given its typical build is the preset, at 18 with all six and at 11 with its boots and
  // two items: the same sets, bought in the same order.
  for (const preset of ["squishy", "fighter", "tank"] as const)
    for (const level of [18, 11])
      assert.deepEqual(sets({ preset, items: TARGET_PRESETS[preset].build }, level), sets({ preset }, level), `${preset} at ${level}`);
  // A preset's own build follows its level in the simulator, an item without health or resists one
  // of it all the same: Guardian Angel after four of them is the squishy's fifth, which it has at 16,
  // not at 14.
  const armorAt = (level: number) => simulate(data, { ...base, level, target: guarded }).target.bonusArmor;
  assert.deepEqual([armorAt(14), armorAt(16)], [0, findItem(data, "Guardian Angel").stats.armor]);
  for (const s of sets(guarded)) assert.deepEqual(idsOf(s), buyOrder({ ...base, target: guarded }, idsOf(s)));

  // Not the order on all six at every level: with the tank's whole build's armor where the first item is
  // bought, at 9, Voltaic Cyclosword then Lord Dominik's Regards then Essence Reaver; with its boots and
  // Sunfire Aegis there, Essence Reaver first, and Voltaic Cyclosword third.
  const tank: TargetSpec = { preset: "tank", items: TARGET_PRESETS.tank.build };
  const stat = (name: string) => TARGET_PRESETS.tank.build.reduce((sum, x) => sum + (findItem(data, x!).stats[name] ?? 0), 0);
  /** The tank with all six items' stats at any level. */
  const allSix = (level: number): TargetSpec => ({
    preset: "tank",
    items: [],
    bonusHp: stat("hp") + presetShardHp(data, "tank", level),
    bonusArmor: stat("armor"),
    bonusMr: stat("mr"),
  });
  near(simulate(data, { ...base, target: allSix(18) }).totalDamage, simulate(data, { ...base, target: tank }).totalDamage, 1e-6);
  const [best] = sets(tank);
  const whole = buyOrder({ ...base, target: tank }, idsOf(best), "damage", allSix);
  assert.deepEqual(
    [names(idsOf(best)).slice(0, 3), names(whole).slice(0, 3)],
    [
      ["Essence Reaver", "Lord Dominik's Regards", "Voltaic Cyclosword"],
      ["Voltaic Cyclosword", "Lord Dominik's Regards", "Essence Reaver"],
    ],
  );
  assert.deepEqual(idsOf(best), buyOrder({ ...base, target: tank }, idsOf(best)));
  // A build of two: its boots and an item, both from level 9 on.
  const two: TargetSpec = { preset: "tank", items: ["Plated Steelcaps", "Thornmail"] };
  for (const s of sets(two)) assert.deepEqual(idsOf(s), buyOrder({ ...base, target: two }, idsOf(s)));

  // A champion's items, which it has all of at the scenario's level, are by its level too where an
  // item of a set is bought: two ahead of yours, it has boots and two items where your first is.
  const ornn: TargetSpec = { champion: "Ornn", levelDiff: 2, items: TARGET_PRESETS.tank.build };
  assert.equal(itemsAtLevel(9 + 2), 3);
  for (const s of sets(ornn)) assert.deepEqual(idsOf(s), buyOrder({ ...base, target: ornn }, idsOf(s), "damage", bought(ornn, 2)));
  // And where its level is its own, not yours by a difference: it's the same target at every level.
  const fixed: TargetSpec = { champion: "Ornn", level: 18, items: TARGET_PRESETS.tank.build };
  for (const s of sets(fixed)) assert.deepEqual(idsOf(s), buyOrder({ ...base, target: fixed }, idsOf(s)));

  // More items than it has bought at the scenario's own level, Jax with the fighter's six at 11: the
  // sets are ranked on them all, as the page has a champion's, and bought in the order on his boots
  // and two items there, as at any level, which isn't the order with all six at 11, where the second
  // item is bought: after Essence Reaver, Lord Dominik's Regards on those, Voltaic Cyclosword on
  // Plated Steelcaps' armor alone.
  const jax: TargetSpec = { champion: "Jax", items: TARGET_PRESETS.fighter.build };
  const early = sets(jax, 11);
  assert.ok(early.length > 0);
  for (const s of early) {
    near(s.totalDamage, simulate(data, { ...base, level: 11, target: jax, items: idsOf(s) }).totalDamage, 0.05);
    assert.deepEqual(idsOf(s), buyOrder({ ...base, level: 11, target: jax }, idsOf(s), "damage", bought(jax)));
  }
  const wholeAt11 = (level: number) => (level === 11 ? jax : bought(jax)(level));
  assert.deepEqual(
    [names(idsOf(early[0])).slice(0, 2), names(buyOrder({ ...base, level: 11, target: jax }, idsOf(early[0]), "damage", wholeAt11)).slice(0, 2)],
    [
      ["Essence Reaver", "Voltaic Cyclosword"],
      ["Essence Reaver", "Lord Dominik's Regards"],
    ],
  );
});

test("item sets: a pair of boots takes no item's level: bought where it adds the most per gold of the items left", () => {
  // Six attacks on a tank, in DPS: Berserker's Greaves' attack speed is worth more per gold than some legendaries'.
  const base = { champion: "Vayne", level: 18, items: [] as string[], combo: "AA AA AA AA AA AA", target: { preset: "tank" as const } };
  const greaves = findItem(data, "Berserker's Greaves").id;
  const candidates = [
    ...["Berserker's Greaves", "Infinity Edge", "Kraken Slayer", "Lord Dominik's Regards", "Phantom Dancer", "Yun Tal Wildarrows"],
    ...["Bloodthirster", "Blade of The Ruined King", "Runaan's Hurricane", "The Collector"],
  ];
  const { sets } = rankItemSets(data, base, { size: 3, candidates, metric: "dps" });
  const withBoots = sets.filter((s) => idsOf(s).includes(greaves));
  for (const s of withBoots) assert.deepEqual(idsOf(s), buyOrder(base, idsOf(s), "dps"), s.items.map((x) => x.item).join(" → "));
  // Second in some, after the first item, and last in others.
  assert.ok(withBoots.some((s) => idsOf(s)[1] === greaves));
  assert.ok(withBoots.some((s) => idsOf(s)[2] === greaves));
});

test("item sets: progress, one simulation at a time, its total a guess near the end's", () => {
  const base = { champion: "Jinx", level: 13, items: ["Infinity Edge"], combo: "AA AA AA W AA AA", target: { preset: "fighter" as const } };
  const search = searchItemSets(data, base, { size: 2, limit: 5 });
  let step = search.next();
  const steps: { done: number; total: number }[] = [];
  while (!step.done) {
    const { done: now, total } = step.value;
    assert.equal(now, steps.length + 1);
    assert.ok(total >= now, `${now} of ${total}`);
    steps.push(step.value);
    step = search.next();
  }
  const res = step.value;
  const done = steps.length;
  assert.equal(res.evaluated, done);
  // A quarter, half and three quarters of the way, it says about so (0.23, 0.45, 0.68, where a bound on the total said 0.11, 0.21, 0.32).
  for (const part of [0.25, 0.5, 0.75]) {
    const at = steps.find((s) => s.done >= part * done)!;
    near(at.done / at.total, part, 0.15);
  }
  // The 5 best by damage and the 5 best per gold, by damage.
  assert.ok(res.sets.length >= 5 && res.sets.length <= 10);
  assert.ok(res.sets.every((s, i) => i === 0 || res.sets[i - 1].gain >= s.gain));
  assert.equal(
    new Set(
      res.sets.map((s) =>
        s.items
          .map((x) => x.id)
          .sort()
          .join(),
      ),
    ).size,
    res.sets.length,
  );
});

test("item hover text: numbers for the attacker from the template the shop text is generated from", () => {
  const sim = new Sim(data, { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: [] });
  const luden = data.items[6655];
  const live = itemText(luden, sim);
  assert.ok(live.live);
  assert.deepEqual(live.stats, ["<attention> 100</attention> Ability Power", "<attention> 600</attention> Mana", "<attention> 10</attention> Ability Haste"]);
  assert.ok(live.body.includes(`${formatNumber(sim.evalDataCalc(luden.calcs, luden.dataValues, "Damage"))} bonus magic damage`), live.body);
  // Without a simulator: the shop text, which leaves the damage blank.
  const shop = itemText(luden);
  assert.ok(!shop.live && shop.body.includes("Damaging Abilities fire 6 Echoes"));
  // Ravenous Hydra's own tooltip string leaves out its active; the template has it.
  const hydra = data.items[3074];
  const hydraText = itemText(hydra, sim).body;
  const crescent = formatNumber(sim.evalDataCalc(hydra.calcs, hydra.dataValues, "PrimaryDamage"));
  assert.ok(hydraText.includes(`<active>Ravenous Crescent</active> (10s)<br>Deal <physicalDamage>${crescent} physical damage`), hydraText);
  // Melee/ranged values take the champion's side: Serpent's Fang's split, Voltaic Cyclosword's,
  // Black Cleaver's include, Celestial Opposition's pair written out.
  const caitlyn = new Sim(data, { champion: "Caitlyn", level: 11, combo: [] });
  const darius = new Sim(data, { champion: "Darius", level: 11, combo: [] });
  const body = (id: number, s: Sim) => itemText(data.items[id], s).body.replace(/<[^>]+>/g, "");
  assert.ok(body(6695, darius).includes("reduces Shields they gain by 50% for 3 seconds"));
  assert.ok(body(6695, caitlyn).includes("reduces Shields they gain by 35% for 3 seconds"));
  const voltaic = data.items[6699].dataValues;
  assert.ok(voltaic.PercentCurrentHPMelee > voltaic.PercentCurrentHPRanged && voltaic.LethalityBonusModMelee > voltaic.LethalityBonusModRanged);
  const firmament = (hp: number, lethality: number) => `deals ${hp}% target's Current Health as bonus physical damage and grants you ${lethality} Lethality`;
  assert.ok(body(6699, darius).includes(firmament(voltaic.PercentCurrentHPMelee, voltaic.LethalityBonusModMelee)));
  assert.ok(body(6699, caitlyn).includes(firmament(voltaic.PercentCurrentHPRanged, voltaic.LethalityBonusModRanged)));
  assert.ok(body(3071, darius).includes("grants 20 Move Speed") && body(3071, caitlyn).includes("grants 10 Move Speed"));
  assert.ok(body(3869, darius).includes("damage by 35% for") && body(3869, caitlyn).includes("damage by 25% for"));
  for (const item of Object.values(data.items).filter((i) => i.inStore && !i.requiredChampion)) {
    for (const s of [sim, caitlyn]) {
      const t = itemText(item, s);
      // Every item with passive or active text gets numbers.
      assert.ok(t.live || !item.tooltip, `${item.name} falls back to the shop text`);
      for (const line of [...t.stats, t.body]) assert.ok(!/%i:|\{\{|@|^<br>|<br>$/.test(line), `${item.name}: ${line}`);
    }
  }
});

test("rune hover text: the in-game tooltip with numbers for the attacker, else the description", () => {
  const ahri = new Sim(data, { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: [] });
  const darius = new Sim(data, { champion: "Darius", level: 11, items: ["Black Cleaver"], combo: [] });
  const rune = (id: number) => data.runes.find((r) => r.id === id)!;
  const electrocute = rune(8112);
  const live = runeText(electrocute, ahri);
  assert.ok(live.live);
  assert.ok(
    live.body.includes(`<magicDamage>${formatNumber(ahri.evalDataCalc(electrocute.calcs, electrocute.values, "TotalDamage"))}</magicDamage>`),
    live.body,
  );
  // The stats the rune tracks in game are left out.
  assert.ok(!/Total Damage Dealt/i.test(live.body), live.body);
  assert.ok(runeText(electrocute, darius).body.includes("<physicalDamage>adaptive damage</physicalDamage>"));
  // Without a simulator: the description, with ranges and ratios.
  const desc = runeText(electrocute);
  assert.ok(!desc.live && desc.body.includes("Damage: 70 - 240 (+0.1 bonus AD, +0.05 AP) damage."), desc.body);
  // Numbers the game's script sets in play come from the simulator's model of the rune: Press the
  // Attack's damage at your level, Dark Harvest's with its souls.
  const pta = simulate(data, { champion: "Ahri", level: 11, runes: ["Press the Attack"], combo: "AA AA AA", target: dummy });
  const ptaText = runeText(rune(8005), ahri);
  assert.ok(
    ptaText.live &&
      ptaText.body.includes(
        `deals <scaleLevel>${formatNumber(pta.events.find((e) => e.source === "rune:8005")!.raw)}</scaleLevel> bonus <magicDamage>adaptive damage</magicDamage>`,
      ),
    ptaText.body,
  );
  assert.ok(ptaText.body.includes("3-Hit Cooldown: 6s") && !/Bonus Damage Dealt/.test(ptaText.body), ptaText.body);
  assert.ok(runeText(rune(8005)).body.includes("40 - 160 bonus <attention>adaptive damage</attention>"));
  const souls = { champion: "Ahri", level: 11, items: ["Luden's Echo"], runes: ["Dark Harvest"], options: { "darkHarvest.souls": 10 } };
  const harvest = simulate(data, { ...souls, combo: "Q", target: { ...dummy, hpPercent: 30 } }).events.find((e) => e.source === "rune:8128")!;
  const dh = runeText(rune(8128), new Sim(data, { ...souls, combo: [] }));
  assert.ok(dh.body.includes(`deals <magicDamage>${formatNumber(harvest.raw)} magic damage</magicDamage>`), dh.body);
  assert.ok(dh.body.includes("Souls harvested: <font color='#fc314e'>10</font>") && !/Total damage dealt/i.test(dh.body), dh.body);
  assert.equal(runeText(rune(5008), darius).body, "<scaleAD>+5.4 Attack Damage</scaleAD>");
  // Adaptive Force: colored by what it gives at the attacker's stats.
  assert.match(runeText(rune(8233), ahri).body, /<magicDamage>[\d.]+ Adaptive Force<\/magicDamage>/);
  assert.match(runeText(rune(8233), darius).body, /<physicalDamage>[\d.]+ Adaptive Force<\/physicalDamage>/);
  // Melee/ranged splits take the attacker's side; the ranged share is a modified percentage.
  assert.ok(runeText(rune(8369), ahri).body.includes("<gold>35%</gold> of that damage"));
  assert.ok(runeText(rune(8369), darius).body.includes("<gold>50%</gold> of that damage"));
  assert.ok(runeText(rune(9923), darius).body.includes("gain 90% Attack Speed"));
  // Hashed values get the names the text uses: Jack of All Trades' Adaptive5 and Adaptive10.
  assert.ok(runeText(rune(8316), ahri).body.includes("Gain 8 or 20 bonus <magicDamage>Adaptive Force</magicDamage>"));
  for (const r of data.runes.filter((r) => onRunePage(data, r))) {
    for (const sim of [ahri, darius]) {
      const t = runeText(r, sim);
      assert.ok(t.body && !/%i:|\{\{|@|…|^<br>|<br>$|\(\s*\)|\[|\|\|/.test(t.body), `${r.name}: ${t.body}`);
    }
  }
});

test("rune pages: a pick takes its row; the secondary tree gives two, the older going first; the picks a set, sorted", () => {
  const id = (name: string) => data.runes.find((r) => r.name === name)!.id;
  const ids = (...names: string[]) => names.map(id).sort((a, b) => a - b);
  const ahri: RunePage = {
    primary: "Domination",
    secondary: "Sorcery",
    picks: ids("Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus", "Scorch"),
    shards: [5008, 5008, 5001],
  };
  // A keystone or a primary rune takes the place of the one in its row.
  assert.deepEqual(
    pickRune(data, ahri, id("Dark Harvest")).picks,
    ids("Dark Harvest", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus", "Scorch"),
  );
  assert.deepEqual(
    treePicks(data, pickRune(data, ahri, id("Sudden Impact")), "Domination"),
    ids("Electrocute", "Sudden Impact", "Grisly Mementos", "Ultimate Hunter"),
  );
  // A secondary rune in its picks' rows replaces that one; in the third row the older pick, by the
  // order given (Absolute Focus before Scorch), else the one in the earlier row.
  assert.deepEqual(treePicks(data, pickRune(data, ahri, id("Celerity")), "Sorcery"), ids("Scorch", "Celerity"));
  assert.deepEqual(treePicks(data, pickRune(data, ahri, id("Manaflow Band"), [id("Absolute Focus"), id("Scorch")]), "Sorcery"), ids("Scorch", "Manaflow Band"));
  assert.deepEqual(
    treePicks(data, pickRune(data, ahri, id("Manaflow Band"), [id("Scorch"), id("Absolute Focus")]), "Sorcery"),
    ids("Absolute Focus", "Manaflow Band"),
  );
  assert.deepEqual(treePicks(data, pickRune(data, ahri, id("Manaflow Band")), "Sorcery"), ids("Scorch", "Manaflow Band"));
  // No keystone in the secondary tree, nothing from a third tree; picking a pick unpicks it.
  assert.equal(pickRune(data, ahri, id("Arcane Comet")), ahri);
  assert.equal(pickRune(data, ahri, id("Conqueror")), ahri);
  assert.deepEqual(pickRune(data, ahri, id("Scorch")).picks, ids("Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus"));
  // A shard takes its row, or leaves it empty picked again.
  assert.deepEqual(pickShard(ahri, 1, 5005).shards, [5008, 5005, 5001]);
  assert.deepEqual(pickShard(ahri, 2, 5001).shards, [5008, 5008, null]);
  // As a scenario: keystone, primary rows, secondary rows, the shards there are, whatever the order picked.
  assert.deepEqual(pageRunes(data, pickRune(data, pickRune(data, ahri, id("Cheap Shot")), id("Cheap Shot"))), [
    ...["Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus", "Scorch"].map(id),
    5008,
    5008,
    5001,
  ]);
  assert.deepEqual(pageRunes(data, pickShard(ahri, 0, 5008)), [
    ...["Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus", "Scorch"].map(id),
    5008,
    5001,
  ]);
  // Settled: sorted, nothing of a third tree or a keystone in the secondary tree, a shard of its row.
  assert.deepEqual(settledPage(data, { ...ahri, picks: [id("Scorch"), id("Arcane Comet"), id("Conqueror"), id("Electrocute")], shards: [5001, 5008, 5008] }), {
    ...ahri,
    picks: ids("Electrocute", "Scorch"),
    shards: [null, 5008, null],
  });
  // As picking them in turn by id leaves them: one keystone, one a row, two in the secondary tree,
  // the earlier row's going.
  const crowded = ids("Electrocute", "Dark Harvest", "Cheap Shot", "Taste of Blood", "Manaflow Band", "Absolute Focus", "Scorch");
  assert.deepEqual(settledPage(data, { ...ahri, picks: crowded }), { ...ahri, picks: ids("Dark Harvest", "Taste of Blood", "Absolute Focus", "Scorch") });
  // One tree twice: the secondary the first other in the client's order, Precision; Sorcery's picks a third tree's.
  assert.deepEqual(settledPage(data, { ...ahri, secondary: "Domination" }), {
    ...ahri,
    secondary: "Precision",
    picks: ids("Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter"),
  });
});

test("rune pages: a tree that changes place keeps the picks that fit there, one that leaves takes its picks, one that comes on starts empty", () => {
  const id = (name: string) => data.runes.find((r) => r.name === name)!.id;
  const ids = (...names: string[]) => names.map(id).sort((a, b) => a - b);
  const ahri: RunePage = {
    primary: "Domination",
    secondary: "Sorcery",
    picks: ids("Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus", "Scorch"),
    shards: [5008, 5008, 5001],
  };
  const shown = (page: RunePage, tree: string) => treePicks(data, page, tree);
  const order = (...names: string[]) => names.map(id);
  // Taking the secondary tree as primary swaps the two: the new primary keeps its two, the new
  // secondary its newest two minors by the order given, the one in the earlier row counting as the
  // older where it says nothing; the keystone goes.
  const swapped = choosePrimary(data, ahri, "Sorcery", order("Cheap Shot", "Grisly Mementos", "Ultimate Hunter"));
  assert.deepEqual([swapped.primary, swapped.secondary], ["Sorcery", "Domination"]);
  assert.deepEqual(swapped.picks, ids("Absolute Focus", "Scorch", "Grisly Mementos", "Ultimate Hunter"));
  assert.deepEqual(chooseSecondary(data, ahri, "Domination", order("Cheap Shot", "Grisly Mementos", "Ultimate Hunter")), swapped);
  assert.deepEqual(choosePrimary(data, ahri, "Sorcery").picks, ids("Absolute Focus", "Scorch", "Grisly Mementos", "Ultimate Hunter"));
  assert.deepEqual(
    choosePrimary(data, ahri, "Sorcery", order("Grisly Mementos", "Cheap Shot", "Ultimate Hunter")).picks,
    ids("Absolute Focus", "Scorch", "Cheap Shot", "Ultimate Hunter"),
  );
  // Swapped back: what's left fits the primary tree as it is.
  assert.deepEqual(shown(choosePrimary(data, swapped, "Domination"), "Domination"), ids("Grisly Mementos", "Ultimate Hunter"));
  // A tree taken off the page takes its picks; a new tree starts empty; the one that stays is left alone.
  const precision = choosePrimary(data, ahri, "Precision");
  assert.deepEqual([precision.primary, precision.secondary, precision.picks], ["Precision", "Sorcery", ids("Absolute Focus", "Scorch")]);
  assert.deepEqual(chooseSecondary(data, ahri, "Precision").picks, ids("Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter"));
  assert.equal(choosePrimary(data, ahri, "Domination"), ahri);
  assert.equal(chooseSecondary(data, ahri, "Sorcery"), ahri);
});

test("rune pages: the simulator warns about runes no page holds together", () => {
  const warnings = (runes: (string | number)[]) => simulate(data, { champion: "Ahri", level: 11, runes, combo: "Q", target: dummy }).warnings;
  assert.deepEqual(warnings(["Electrocute", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter", "Absolute Focus", "Scorch", 5008, 5008, 5001]), []);
  assert.deepEqual(warnings(["Electrocute", "Cheap Shot", "Sudden Impact"]), ["Cheap Shot and Sudden Impact share a row of Domination: a rune page takes one"]);
  assert.deepEqual(warnings(["Electrocute", "Arcane Comet"]), ["more than one keystone (Electrocute and Arcane Comet): a rune page has one"]);
  assert.match(warnings(["Electrocute", "Manaflow Band", "Transcendence", "Scorch"])[0], /^3 runes from Sorcery, the secondary tree/);
  assert.match(warnings(["Electrocute", "Triumph", "Scorch"])[0], /^runes from 3 trees/);
  // Without a keystone, either tree can be the primary one.
  assert.deepEqual(warnings(["Absolute Focus", "Scorch", "Cheap Shot", "Grisly Mementos", "Ultimate Hunter"]), []);
  // Shards: one from each row, in any order. Adaptive Force is offense or flex, not defense.
  assert.deepEqual(warnings([5011, 5008, 5001]), []);
  assert.match(warnings([5008, 5008, 5008])[0], /^no rune page has the shards Adaptive Force, Adaptive Force and Adaptive Force/);
  assert.equal(warnings([5005, 5008, 5005]).length, 1);
  assert.match(warnings([5008, 5008, 5001, 5011])[0], /^4 shards/);
});

test("a modified calculation shows in the format of the one it modifies", () => {
  const sim = new Sim(data, { champion: "Jax", level: 11, items: [], combo: [] });
  const passive = sim.champ.abilities.flatMap((a) => a.spells).find((s) => s.scriptName === "JaxPassive")!;
  assert.match(renderTooltip(sim, "P", passive), /\(max \d+(\.\d+)?% Attack Speed\)/);
});
