// Item, rune and engine-feature behaviour (trigger rules and timing from docs/research).

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGameData } from "../src/node/load.ts";
import { loadAllKits } from "../src/node/kits.ts";
import { Sim, simulate, type Scenario, type TargetSpec } from "../src/engine/sim.ts";
import type { DamageInstance } from "../src/engine/effects.ts";
import { findItem, findRune } from "../src/engine/gamedata.ts";
import { clampCombo, fitCombo, formatCombo, parseCombo } from "../src/engine/combo.ts";
import { rankItems } from "../src/engine/analysis.ts";
import { TARGET_PRESETS, levelForLegendary, type TargetPreset } from "../src/engine/presets.ts";
import { getKit, curatedChampionIds } from "../src/kits/index.ts";

const data = loadGameData();
await loadAllKits();
const dummy = { maxHp: 5000, armor: 0, mr: 0 };
const bySource = (r: ReturnType<typeof simulate>, src: string) => r.events.filter((e) => e.source === src);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));
const near2 = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test("Press the Attack: proc on the 3rd attack, +8% to later damage but not the trigger", () => {
  const r = simulate(data, { champion: "Garen", level: 11, runes: ["Press the Attack"], combo: "AA*4", target: dummy });
  const attacks = bySource(r, "AA");
  assert.equal(bySource(r, "rune:8005").length, 1);
  assert.equal(attacks[2].amps.length, 0);
  assert.ok(attacks[3].amps.some((a) => a.source === "Press the Attack" && Math.abs(a.value - 0.08) < 1e-6));
});

test("Hubris: no AD until its buff is on, then with 10 statues unless said", () => {
  const ad = (options?: Record<string, number>) =>
    simulate(data, { champion: "Zed", level: 11, items: ["Hubris"], options, combo: "AA", target: dummy }).stats.ad;
  const [off, on, none, ten, twenty] = [
    ad(),
    ad({ "hubris.active": 1 }),
    ad({ "hubris.active": 1, "hubris.stacks": 0 }),
    ad({ "hubris.active": 1, "hubris.stacks": 10 }),
    ad({ "hubris.active": 1, "hubris.stacks": 20 }),
  ];
  assert.equal(ad({ "hubris.stacks": 20 }), off);
  assert.ok(none > off);
  near2(on, ten);
  near2(twenty - ten, ten - none);
  assert.ok(ten > none);
});

test("Lethal Tempo: bolt only once 6 stacks are built", () => {
  const r = simulate(data, { champion: "Jinx", level: 11, runes: ["Lethal Tempo"], combo: "AA*8", target: dummy });
  assert.equal(bySource(r, "rune:8008").length, 2); // attacks 7 and 8
});

test("Hail of Blades: three empowered attacks", () => {
  const r = simulate(data, { champion: "Garen", level: 11, runes: ["Hail of Blades"], combo: "AA*5", target: dummy });
  assert.equal(bySource(r, "rune:9923").length, 3);
});

test("Guinsoo's Rageblade: first Phantom Hit on the 7th attack doubles on-hit", () => {
  const r = simulate(data, { champion: "Jinx", level: 11, items: ["Guinsoo's Rageblade"], combo: "AA*7", target: dummy });
  // 7 attacks → 8 Wrath on-hits (the 7th applies twice).
  assert.equal(r.events.filter((e) => e.label === "Wrath").length, 8);
});

test("Energized: the first attack is (or with energized.ready off, none), and the next after each energize step, however many attacks come between", () => {
  const procs = (combo: string, options: Record<string, number> = {}) => {
    const r = simulate(data, { champion: "Jinx", level: 11, items: ["Rapid Firecannon", "Statikk Shiv"], options, combo, target: dummy });
    const attacks = bySource(r, "AA").map((e) => e.castId);
    return r.events.filter((e) => e.label === "Sharpshooter").map((e) => attacks.indexOf(e.castId));
  };
  assert.deepEqual(procs("AA*20"), [0]);
  assert.deepEqual(procs("AA*3", { "energized.ready": 0 }), []);
  assert.deepEqual(procs("AA energize AA AA energize energize AA", { "energized.ready": 0 }), [1, 3]);
  // An attack launched before the step isn't Energized by it: a ranged one in flight as it's taken.
  assert.deepEqual(procs("AA energize", { "energized.ready": 0 }), []);
  // Without an Energized item the step does nothing, with a warning.
  const none = simulate(data, { champion: "Jinx", level: 11, items: ["Kraken Slayer"], combo: "energize AA", target: dummy });
  assert.ok(none.warnings.some((w) => w.includes("no Energized item")));
  assert.equal(formatCombo(parseCombo("AA energized Q")), "AA energize Q");
});

test("Umbral Glaive's Nightstalker: on no attack unless unseen, the first with start.unseen, and the next after each unseen step; in Item value's ranking too, by the combo's step", () => {
  const procs = (combo: string, options: Record<string, number> = {}) => {
    const r = simulate(data, { champion: "Jinx", level: 11, items: ["Umbral Glaive"], options, combo, target: dummy });
    const attacks = bySource(r, "AA").map((e) => e.castId);
    return r.events.filter((e) => e.label === "Nightstalker").map((e) => attacks.indexOf(e.castId));
  };
  assert.deepEqual(procs("AA*3"), []);
  assert.deepEqual(procs("AA*3", { "start.unseen": 1 }), [0]);
  assert.deepEqual(procs("AA unseen AA AA unseen unseen AA"), [1, 3]);
  // An attack launched before the step has nothing of it: a ranged one in flight as it's taken.
  assert.deepEqual(procs("AA unseen"), []);
  // Without the item the step does nothing, with a warning.
  const none = simulate(data, { champion: "Jinx", level: 11, items: ["Kraken Slayer"], combo: "unseen AA", target: dummy });
  assert.ok(none.warnings.some((w) => w.includes("no Umbral Glaive")));
  assert.equal(formatCombo(parseCombo("AA Unseen Q")), "AA unseen Q");
  // The item ranked for a build without it has the step's attack: its gain is more by the bonus damage.
  const gain = (combo: string) => {
    const r = rankItems(
      data,
      { champion: "Jinx", level: 11, items: ["Kraken Slayer"], combo, target: dummy },
      { candidates: ["Umbral Glaive"], actives: false },
    );
    return r.items[0].gain;
  };
  const bonus = simulate(data, { champion: "Jinx", level: 11, items: ["Kraken Slayer", "Umbral Glaive"], combo: "unseen AA", target: dummy }).events.find(
    (e) => e.label === "Nightstalker",
  )!;
  assert.ok(bonus.final! > 0);
  assert.ok(Math.abs(gain("unseen AA") - gain("AA") - bonus.final!) < 1e-6);
});

test("Start unseen is one parameter for Umbral Glaive and Fiddlesticks: his first ability hit fears, doubling a later Terrify, and the glaive's first attack has its bonus", () => {
  const run = (unseen: number) =>
    simulate(data, { champion: "Fiddlesticks", level: 11, items: ["Umbral Glaive"], options: { "start.unseen": unseen }, combo: "E Q AA", target: dummy })
      .events;
  const terrify = (events: ReturnType<typeof run>) => events.find((e) => e.label === "Terrify")!.final!;
  const [seen, unseen] = [run(0), run(1)];
  assert.ok(!seen.some((e) => e.label === "Nightstalker"));
  assert.ok(unseen.some((e) => e.label === "Nightstalker"));
  assert.ok(Math.abs(terrify(unseen) - 2 * terrify(seen)) < 1e-6);
});

test("Umbral Glaive's Nightstalker after a stealth: ready once an ability's invisibility or camouflage has lasted 1s, until 4s after it ends, an attack or a cast ending it as the wiki has each", () => {
  const procs = (champion: string, combo: string, options: Record<string, number> = {}, items = ["Umbral Glaive"]) => {
    const r = simulate(data, { champion, level: 11, items, options, combo, target: dummy });
    assert.deepEqual(r.warnings, []);
    const attacks = bySource(r, "AA").map((e) => e.castId);
    return r.events.filter((e) => e.label === "Nightstalker").map((e) => attacks.indexOf(e.castId));
  };
  // Kha'Zix's Void Assault, invisible for 1.25s: not for an attack at once, which ends it; for one
  // after a second of it, the attack's windup counted (it breaks the stealth as it ends).
  assert.deepEqual(procs("Khazix", "R AA"), []);
  assert.deepEqual(procs("Khazix", "R wait{1s} AA AA"), [0]);
  assert.deepEqual(procs("Khazix", "R wait{0.9s} AA"), [0]);
  assert.deepEqual(procs("Khazix", "R wait{0.5s} AA"), []);
  // Ready for 4s from when the stealth ended: here as it ran out, at 1.25s.
  assert.deepEqual(procs("Khazix", "R wait{4.5s} AA"), [0]);
  assert.deepEqual(procs("Khazix", "R wait{6s} AA"), []);
  // The step's readiness doesn't run out, a stealth before it or not.
  assert.deepEqual(procs("Khazix", "R wait{5s} unseen wait{6s} AA"), [0]);
  // A cast ends it too, as its cast time starts: before the second is up, nothing; after, it's ready.
  assert.deepEqual(procs("Khazix", "R wait{0.5s} Q wait{1s} AA"), []);
  assert.deepEqual(procs("Khazix", "R wait{1s} Q AA"), [0]);
  // Not the casts the wiki says don't: Shaco's Jack in the Box in Deceive, where Two-Shiv Poison does.
  assert.deepEqual(procs("Shaco", "Q W wait{1s} AA"), [0]);
  assert.deepEqual(procs("Shaco", "Q wait{0.5s} E wait{1s} AA"), []);
  // Nor Wukong's Crushing Blow in Warrior Trickster, whose attack would.
  assert.deepEqual(procs("MonkeyKing", "W Q wait{1s} AA"), [0]);
  // An active that breaks stealth ends it too, Ignite and Tiamat's Crescent; a step that's no cast doesn't, his passive's.
  assert.deepEqual(procs("Khazix", "R wait{0.5s} ignite wait{0.5s} AA"), []);
  assert.deepEqual(procs("Khazix", "R wait{0.5s} item:tiamat wait{0.5s} AA", {}, ["Umbral Glaive", "Tiamat"]), []);
  assert.deepEqual(procs("Khazix", "R wait{0.5s} P wait{0.5s} AA"), [0]);
  // A camouflage cast before the fight has begun is cast ahead of it, faded in and lasting already:
  // Twitch's Ambush, Rengar's Thrill of the Hunt, which Savagery doesn't end, before or after it.
  assert.deepEqual(procs("Twitch", "Q AA AA"), [0]);
  assert.deepEqual(procs("Rengar", "R AA"), [0]);
  assert.deepEqual(procs("Rengar", "R Q AA"), [0]);
  assert.deepEqual(procs("Rengar", "Q R AA"), [0]);
  // Not once it has: after a cast at the target, or with seconds already in combat. Cast in a fight, a
  // fade-in comes first, Ambush camouflaging him 1s after the cast, Thrill of the Hunt after 2s.
  assert.deepEqual(procs("Rengar", "W R AA"), []);
  assert.deepEqual(procs("Twitch", "Q AA", { "combat.seconds": 2 }), []);
  assert.deepEqual(procs("Twitch", "AA Q wait{1.5s} AA"), []);
  assert.deepEqual(procs("Twitch", "AA Q wait{2s} AA"), [1]);
  assert.deepEqual(procs("Rengar", "AA R wait{2.5s} AA"), []);
  assert.deepEqual(procs("Rengar", "AA R wait{3s} Q AA"), [1]);
  // Invisibility isn't: Kha'Zix's first cast is as any.
  // Akali's shroud: an attack breaks her invisibility, which is back 0.825s after its windup started
  // at level 11, and ready again a second after that: for an attack 1.875s after the first.
  assert.deepEqual(procs("Akali", "W wait{1s} AA wait{1.5s} AA"), [0]);
  assert.deepEqual(procs("Akali", "W wait{1s} AA wait{1.7s} AA"), [0, 1]);
  // Vayne's Tumble makes her invisible in Final Hour only, for the second it takes.
  assert.deepEqual(procs("Vayne", "Q wait{1s} AA"), []);
  assert.deepEqual(procs("Vayne", "R Q wait{1s} AA"), [0]);
  // Teemo's option: the combo starts in Guerrilla Warfare's stealth.
  assert.deepEqual(procs("Teemo", "AA AA"), []);
  assert.deepEqual(procs("Teemo", "AA AA", { fromStealth: 1 }), [0]);
  // Item value ranks Umbral Glaive with it, for a build without the item.
  const gain = (combo: string) =>
    rankItems(data, { champion: "Khazix", level: 11, items: [], combo, target: dummy }, { candidates: ["Umbral Glaive"], actives: false }).items[0].gain;
  const bonus = simulate(data, { champion: "Khazix", level: 11, items: ["Umbral Glaive"], combo: "R wait{1s} AA", target: dummy }).events.find(
    (e) => e.label === "Nightstalker",
  )!;
  assert.ok(bonus.final! > 0);
  assert.ok(Math.abs(gain("R wait{1s} AA") - gain("R AA") - bonus.final!) < 1e-6);
});

test("Galvanize after an energize step: the next champion-ability damage fires the Energized items, a hit landing after the step too", () => {
  const firmament = (combo: string) => {
    const r = simulate(data, { champion: "Talon", level: 18, items: ["Voltaic Cyclosword"], options: { "energized.ready": 0 }, combo, target: dummy });
    return r.events.filter((e) => e.label === "Firmament").map((f) => r.events[r.events.indexOf(f) + 1].label);
  };
  assert.deepEqual(firmament("Q wait{0.5s} energize W"), ["Rake (out)"]);
  // Talon's Q is instant, its hit lands as he arrives: after a step right behind it.
  assert.deepEqual(firmament("Q energize W"), ["Noxian Diplomacy"]);
});

test("Shadowflame crits magic damage below 40% health, shown as its own hit (Cinderbloom); Abyssal Mask multiplies", () => {
  const ahri = (hpPercent: number, items: string[]): Scenario => ({
    champion: "Ahri",
    level: 11,
    items,
    combo: "E",
    target: { maxHp: 5000, hpPercent, armor: 0, mr: 0 },
  });
  const low = simulate(data, ahri(30, ["Shadowflame", "Abyssal Mask"]));
  const e = bySource(low, "E")[0];
  const bloom = bySource(low, "item:4645");
  // Right after E, of its cast: raw × 0.2; both × (1 + 0.12) (MR 0, Shadowflame's pen irrelevant).
  assert.deepEqual(
    bloom.map((x) => [x.label, x.castId, low.events.indexOf(x)]),
    [["Cinderbloom", e.castId, low.events.indexOf(e) + 1]],
  );
  assert.ok(near(e.final!, e.raw * 1.12), `${e.final} vs ${e.raw * 1.12}`);
  assert.ok(near(bloom[0].raw, e.raw * 0.2) && near(bloom[0].final!, e.raw * 0.2 * 1.12), `${bloom[0].final}`);
  assert.ok(near(bloom[0].targetHpAfter!, e.targetHpAfter! - bloom[0].final!));
  assert.ok(low.bySource.some((s) => s.source === "item:4645" && s.label === "Shadowflame"));
  // Infinity Edge's +30% crit damage makes it 26% (wiki); above 40% health nothing crits.
  const ie = simulate(data, ahri(30, ["Shadowflame", "Infinity Edge"]));
  assert.ok(near(bySource(ie, "item:4645")[0].raw, bySource(ie, "E")[0].raw * 0.26));
  assert.equal(bySource(simulate(data, ahri(50, ["Shadowflame"])), "item:4645").length, 0);
  // Item value counts it as the item's own damage.
  assert.deepEqual(
    rankItems(data, ahri(30, []), { candidates: ["Shadowflame"] }).items[0].itemHits.map((h) => h.name),
    ["Cinderbloom"],
  );
});

test("Yunara's passive amps Shadowflame's crits of her magic damage, and its own bonus damage once more (wiki)", () => {
  const sc = (combo: string, hpPercent = 30, items = ["Shadowflame"]): Scenario => ({
    champion: "Yunara",
    level: 11,
    items,
    combo,
    target: { maxHp: 5000, hpPercent, armor: 0, mr: 0 },
  });
  const amp = new Sim(data, sc("")).evalExpr("P.calc.Calc_Damage_Amp", { slot: "P" });
  // The two hits recorded after a hit: Cinderbloom's, then the passive's.
  const next = (r: ReturnType<typeof simulate>, x: DamageInstance) => r.events.slice(r.events.indexOf(x) + 1, r.events.indexOf(x) + 3);
  const pinned = (r: ReturnType<typeof simulate>, x: DamageInstance) => {
    const [bloom, vow] = next(r, x);
    assert.deepEqual([bloom.label, vow.label, vow.source], ["Cinderbloom", "Vow of the First Lands (crit)", "P"]);
    // "Amps it directly": of the crit's whole damage, Cinderbloom's included.
    assert.ok(near(bloom.raw, x.raw * 0.2) && near(vow.raw, x.raw * 1.2 * amp), `${x.label}: ${vow.raw} vs ${x.raw * 1.2 * amp}`);
  };
  const r = simulate(data, sc("W AA!"));
  pinned(
    r,
    r.events.find((e) => e.label === "Arc of Judgment")!,
  );
  pinned(
    r,
    r.events.find((e) => e.label === "Cultivation of Spirit")!,
  );
  // The attack's crit (physical) adds its bonus as a new instance of magic damage: Shadowflame crits it, so the passive amps it again.
  const attack = bySource(r, "AA")[0];
  const bonus = r.events.find((e) => e.source === "P" && e.castId === attack.castId && near(e.raw, amp * attack.raw))!;
  pinned(r, bonus);
  // A crit of true damage (Fiendhunter Bolts' Opening Barrage) gets it as a new instance too.
  const fh = simulate(data, sc("R AA!", 30, ["Shadowflame", "Fiendhunter Bolts"]));
  const barrage = fh.events.find((e) => e.label === "Opening Barrage")!;
  const [bloom] = next(fh, barrage);
  assert.deepEqual([bloom.label, bloom.type], ["Cinderbloom", "true"]);
  const vow = fh.events.find((e) => e.castId === barrage.castId && e.source === "P" && near(e.raw, barrage.raw * 1.2 * amp));
  assert.equal(vow?.type, "magic");
  pinned(fh, vow!);
  // Nor on what Cinderbloom doesn't crit: First Strike's unamplified bonus true damage.
  const first = simulate(data, { ...sc("W"), runes: ["First Strike"] });
  const strikes = bySource(first, "rune:8369");
  assert.ok(strikes.length > 0);
  for (const b of strikes)
    assert.deepEqual(
      first.events.filter((e) => e.castId === b.castId),
      [b],
    );
  // No Cinderbloom, nothing more: above 40% health, or without Shadowflame.
  for (const s of [sc("W AA!", 90), sc("W AA!", 30, [])]) {
    const q = simulate(data, s);
    assert.equal(q.events.filter((e) => e.label === "Vow of the First Lands (crit)").length, 1);
  }
  // Item value: Shadowflame's own hits are Cinderbloom's, its procs what its crits unlock (the passive's crit hit, named as it is called).
  const row = rankItems(data, sc("W AA!", 30, []), { candidates: ["Shadowflame"] }).items[0];
  assert.deepEqual([row.itemHits.map((h) => h.name), row.procs.map((p) => [p.source, p.name])], [["Cinderbloom"], [["P", "Vow of the First Lands (crit)"]]]);
});

test("Luden's Echo: one full echo plus five at 20% on a single target", () => {
  const r = simulate(data, { champion: "Ahri", level: 11, items: ["Luden's Echo"], combo: "E", target: dummy });
  const echoes = bySource(r, "item:6655");
  assert.equal(echoes.length, 6);
  const total = echoes.reduce((s, x) => s + x.raw, 0);
  assert.ok(Math.abs(total - 2 * echoes[0].raw) < 0.01);
  // Six enemies take one Echo each, the target's the only one of them here; hitting none, there's none.
  const hit = (targets: number) =>
    bySource(
      simulate(data, { champion: "Ahri", level: 11, items: ["Luden's Echo"], options: { "luden.targets": targets }, combo: "E", target: dummy }),
      "item:6655",
    );
  assert.deepEqual(
    hit(6).map((e) => e.label),
    ["Echo"],
  );
  assert.equal(hit(0).length, 0);
});

test("Stormsurge: on cooldown as the combo starts, where its option says so", () => {
  const squalls = (options: Record<string, number> = {}) =>
    simulate(data, { champion: "Ahri", level: 11, items: ["Stormsurge"], options, combo: "Q W", target: { maxHp: 600, armor: 0, mr: 0 } }).events.filter(
      (e) => e.label === "Squall",
    ).length;
  assert.equal(squalls(), 1);
  assert.equal(squalls({ "stormsurge.ready": 0 }), 0);
});

test("Ultimate Hunter: all five stacks by default", () => {
  const haste = (options: Record<string, number> = {}) =>
    new Sim(data, { champion: "Ahri", level: 11, runes: ["Ultimate Hunter"], options, combo: [] }).stats.ultimateHaste;
  assert.equal(haste(), 31);
  assert.equal(haste({ "ultimateHunter.stacks": 0 }), 6);
});

test("Ability charges (ammo) limit casts: Rengar Q waits for its recharge", () => {
  const r = simulate(data, { champion: "Rengar", level: 11, combo: "Q AA Q AA", target: dummy });
  const steps = r.timeline.filter((s) => s.step === "Q");
  assert.ok(steps[1].start - steps[0].start > 3.5, `second Q at ${steps[1].start}`);
});

test("Cooldown resets from hits apply before the next cast (Diana E on a Moonlit target)", () => {
  // E waits for Q's bolt to land (as in play), so that it consumes the Moonlight.
  const r = simulate(data, { champion: "Diana", level: 11, combo: "Q wait{0.5s} E E", target: dummy });
  const es = r.timeline.filter((s) => s.step === "E");
  assert.equal(es.length, 2);
  assert.ok(es[1].start - es[0].start < 2, `second E waited ${es[1].start - es[0].start}s`);
});

test("Delayed CC: Aftershock detonates 2.5s after the delayed root lands (Senna W)", () => {
  // The target within the shockwave's radius, which Senna's attack range is past.
  const r = simulate(data, { champion: "Senna", level: 11, runes: ["Aftershock"], options: { distance: 300 }, combo: "W", target: dummy });
  const shock = bySource(r, "rune:8439")[0];
  const w = bySource(r, "W")[0];
  assert.ok(shock && shock.time - w.time > 3.4, `aftershock at ${shock?.time}, W hit at ${w.time}`);
});

test("Reduced on-hit effectiveness: Azir soldier stabs apply on-hit at the data's share (W's OnHitMultiplier)", () => {
  const base = simulate(data, { champion: "Azir", level: 11, items: ["Nashor's Tooth"], combo: "AA", target: dummy });
  const stab = simulate(data, { champion: "Azir", level: 11, items: ["Nashor's Tooth"], combo: "W AA", target: dummy });
  const n0 = base.events.find((e) => e.source === "item:3115")!.raw;
  const n1 = stab.events.find((e) => e.source === "item:3115")!.raw;
  const share = new Sim(data, { champion: "Azir", level: 11, combo: [] }).evalExpr("W.dv.OnHitMultiplier", { slot: "W" });
  assert.ok(share > 0 && share < 1, `${share}`);
  assert.ok(Math.abs(n1 - n0 * share) < 0.01, `${n1} vs ${n0} × ${share}`);
});

test("Recast index scales Aatrox Q 1/2/3 (100% / 125% / 150%)", () => {
  const r = simulate(data, { champion: "Aatrox", level: 11, combo: "Q AA Q AA AA Q", target: dummy });
  const q = bySource(r, "Q");
  assert.equal(q.length, 3);
  assert.ok(Math.abs(q[1].raw / q[0].raw - 1.25) < 0.01 && Math.abs(q[2].raw / q[0].raw - 1.5) < 0.01);
});

test("Build legality warnings (two Spellblade items)", () => {
  const r = simulate(data, { champion: "Ezreal", level: 11, items: ["Trinity Force", "Lich Bane"], combo: "Q", target: dummy });
  assert.ok(r.warnings.some((w) => w.includes("Spellblade")));
});

test("Build legality warnings: a seventh item only as boots, in the bot lane quest's slot", () => {
  const warnings = (items: string[]) => simulate(data, { champion: "Ahri", level: 18, items, combo: "Q", target: dummy }).warnings;
  const six = ["Luden's Echo", "Rabadon's Deathcap", "Void Staff", "Shadowflame", "Zhonya's Hourglass", "Banshee's Veil"];
  assert.deepEqual(warnings(six), []);
  assert.deepEqual(warnings([...six, "Sorcerer's Shoes"]), []);
  assert.match(warnings([...six, "Morellonomicon"])[0], /^7 items: a champion can hold 6/);
  assert.match(warnings([...six, "Sorcerer's Shoes", "Morellonomicon"])[0], /^8 items/);
  // Tier 3 boots are boots, Gunmetal Greaves too, though the game's data doesn't tag it.
  assert.deepEqual(warnings([...six, "Gunmetal Greaves"]), []);
});

test("Abilities that apply on-hit and trigger on-attack (Smolder Q): Spellblade, Energized and Lethal Tempo stacks", () => {
  const r = simulate(data, {
    champion: "Smolder",
    level: 11,
    items: ["Essence Reaver", "Rapid Firecannon"],
    combo: "Q",
    target: dummy,
  });
  assert.equal(bySource(r, "item:3508").length, 1, "Spellblade");
  assert.equal(r.events.filter((e) => e.label === "Sharpshooter").length, 1, "Energized proc");
  // On-attack: Lethal Tempo stacks from Q casts, so attacks after 6 Qs fire bolts.
  const lt = simulate(data, { champion: "Smolder", level: 11, runes: ["Lethal Tempo"], combo: "Q AA Q AA Q AA", target: dummy });
  assert.equal(bySource(lt, "rune:8008").length, 0);
  const lt2 = simulate(data, { champion: "Smolder", level: 11, runes: ["Lethal Tempo"], combo: "Q AA Q AA Q AA AA", target: dummy });
  assert.equal(bySource(lt2, "rune:8008").length, 1, "the 7th on-attack (an AA after 3 Q + 3 AA) fires a bolt");
});

test("Smolder E: the full flight, then the next cast; E is not a dash (no Sudden Impact)", () => {
  const r = simulate(data, { champion: "Smolder", level: 11, runes: ["Sudden Impact"], combo: "E Q", target: dummy });
  const bolts = r.events.filter((e) => e.label === "Flap, Flap, Flap");
  assert.equal(bolts.length, 6, "full flight at 125 stacks");
  assert.equal(r.events.filter((e) => e.label === "Flap, Flap, Flap (Dragon Practice)").length, 6);
  const qStart = r.timeline.find((s) => s.step === "Q")!.start;
  assert.ok(qStart >= 1.25, `Q waits for the flight to end (${qStart})`);
  // Fired during the flight, each bolt then flies its range.
  const travel = new Sim(data, { champion: "Smolder", level: 11, combo: [] }).evalExpr("castRange / missileSpeed", { slot: "E" });
  assert.ok(bolts.every((e) => e.time - travel < qStart));
  assert.equal(bySource(r, "rune:8143").length, 0, "Sudden Impact not armed");
});

test("Smolder E: a flight time lands the bolts fired before it ends, and frees Smolder then", () => {
  const at = (r: ReturnType<typeof simulate>, step: string) => r.timeline.find((s) => s.step === step)!.start;
  const bolts = (r: ReturnType<typeof simulate>) => r.events.filter((e) => e.label === "Flap, Flap, Flap").map((e) => e.time);
  const full = simulate(data, { champion: "Smolder", level: 11, combo: "E Q", target: dummy });
  const all = bolts(full);
  const half = simulate(data, { champion: "Smolder", level: 11, combo: "E{0.5s} Q", target: dummy });
  const travel = new Sim(data, { champion: "Smolder", level: 11, combo: [] }).evalExpr("castRange / missileSpeed", { slot: "E" });
  assert.deepEqual(
    bolts(half),
    all.filter((t) => t - travel <= 0.5 + 1e-9),
    "the bolts fired in the first 0.5s, at their times",
  );
  assert.equal(half.events.filter((e) => e.label === "Flap, Flap, Flap (Dragon Practice)").length, bolts(half).length, "Dragon Practice follows the bolts");
  assert.ok(Math.abs(at(half, "Q") - 0.5) < 1e-6, "Q as the flight ends");
  // Never longer than the full flight.
  const long = simulate(data, { champion: "Smolder", level: 11, combo: "E{5s} Q", target: dummy });
  assert.equal(bolts(long).length, all.length);
  assert.equal(at(long, "Q"), at(full, "Q"));
  assert.ok(long.warnings.some((w) => /lasts 0s to 1.25s, so E\{5s\} lasts 1.25s/.test(w)));
  // At least until the first bolt is fired: as the flight starts.
  const none = simulate(data, { champion: "Smolder", level: 11, combo: "E{0s} Q", target: dummy });
  assert.equal(bolts(none).length, 1);
  assert.ok(Math.abs(at(none, "Q")) < 1e-6);
  assert.ok(new Sim(data, { champion: "Smolder", level: 11, combo: [] }).castSetting({ slot: "E" })!.value === 1.25);
});

test("A toggle left on longer ticks longer, without busying the caster; a burn can't be ended early", () => {
  const karthus = (combo: string) => simulate(data, { champion: "Karthus", level: 11, combo, target: dummy });
  const ticks = (combo: string) => karthus(combo).events.filter((e) => e.label === "Defile").length;
  assert.equal(ticks("E"), 16, "4s by default");
  assert.equal(ticks("E{1s}"), 4);
  assert.equal(ticks("E{8s}"), 32);
  assert.equal(karthus("E{8s} W").timeline[1].start, karthus("E W").timeline[1].start, "Karthus acts while Defile is on");
  const r = simulate(data, { champion: "Smolder", level: 11, options: { stacks: 250 }, combo: "Q{1s}", target: dummy });
  assert.equal(r.events.filter((e) => e.label === "Super Scorcher Breath (burn)").length, 3);
  assert.ok(r.warnings.some((m) => /can't be ended early/.test(m)));
  assert.equal(new Sim(data, { champion: "Smolder", level: 11, combo: [] }).castSetting({ slot: "Q" }), null);
});

test("Yunara's W bead lingers on the target for the step's seconds: by default one standing in its path, at most all its range and 1s more", () => {
  const yunara = (combo: string) => simulate(data, { champion: "Yunara", level: 11, combo, target: dummy });
  const ticks = (combo: string) => yunara(combo).events.filter((e) => e.label === "Arc of Judgment (linger)").length;
  assert.equal(ticks("W"), 6, "1.5s: the bead crosses a standing champion at 150 units/s");
  assert.equal(ticks("W{2s}"), 8);
  assert.equal(ticks("W{0.25s}"), 1);
  // W{0s}: the impact alone (a target stepping out of the bead).
  assert.deepEqual(
    yunara("W{0s}").events.map((e) => e.label),
    ["Arc of Judgment"],
  );
  // Its 1150 range at 150 units/s, then the 1s linger there, however far the target stands.
  for (const distance of [100, 550, 1000]) {
    const sim = new Sim(data, { champion: "Yunara", level: 11, combo: [], options: { distance } });
    assert.deepEqual(sim.castSetting({ slot: "W" }), { kind: "stays", value: 1.5, min: 0, max: 8.5, unit: "s" });
  }
  assert.equal(ticks("W{10s}"), 34);
  assert.equal(yunara("W{4s} AA").timeline[1].start, yunara("W AA").timeline[1].start, "Yunara acts while it lingers");
});

test("A zone or an aura is on the target for the step's seconds: by default what one usually takes of it, at most all of it, and the cast goes on", () => {
  const run = (champion: string, combo: string) => simulate(data, { champion, level: 11, combo, target: dummy });
  const hits = (champion: string, combo: string, label: string) => run(champion, combo).events.filter((e) => e.label === label).length;
  const setting = (champion: string, slot: "Q" | "W" | "E" | "R") => new Sim(data, { champion, level: 11, combo: [] }).castSetting({ slot });
  // Make It Rain: 1s of its 2s by default, a tick every 0.25s.
  assert.deepEqual(setting("MissFortune", "E"), { kind: "stays", value: 1, min: 0.25, max: 2, unit: "s" });
  assert.equal(hits("MissFortune", "E", "Make It Rain"), 4);
  assert.equal(hits("MissFortune", "E{2s}", "Make It Rain"), 8);
  assert.equal(hits("MissFortune", "E{0.25s}", "Make It Rain"), 1);
  const past = run("MissFortune", "E{5s}");
  assert.equal(past.events.length, 8);
  assert.ok(past.warnings.some((w) => /Make It Rain hits for 0\.25s to 2s, so E\{5s\} hits for 2s/.test(w)));
  // Cannon Barrage: the first two clusters of three waves by default, every one at most.
  assert.equal(hits("Gangplank", "R", "Cannonball wave"), 6);
  assert.equal(hits("Gangplank", "R{7s}", "Cannonball wave"), 12);
  assert.equal(hits("Gangplank", "R{0.75s}", "Cannonball wave"), 2, "the first cluster's third wave lands after it's out");
  // The field of Mel's orb as it passes over the target it roots; a pool under one Morgana rooted.
  assert.equal(hits("Mel", "E", "Solar Snare (area)"), 6);
  assert.equal(hits("Mel", "E{0s}", "Solar Snare (area)"), 0);
  assert.equal(hits("Morgana", "W", "Tormented Shadow"), 6);
  // An aura that goes with the champion: all of it by default; 5s of one that lasts 15.
  assert.equal(hits("Hecarim", "W", "Spirit of Dread"), hits("Hecarim", "W{4s}", "Spirit of Dread"));
  assert.ok(hits("Hecarim", "W{2s}", "Spirit of Dread") < hits("Hecarim", "W", "Spirit of Dread"));
  assert.equal(hits("Nasus", "R", "Fury of the Sands"), 10);
  assert.equal(hits("Nasus", "R{15s}", "Fury of the Sands"), 30);
  // The cast's own lockout stays: Vladimir is in his pool for its 2s, wherever the target is.
  assert.equal(hits("Vladimir", "W{0.5s}", "Sanguine Pool"), 2);
  assert.equal(run("Vladimir", "W{0.5s} AA").timeline[1].start, run("Vladimir", "W AA").timeline[1].start);
  // A hit after the target is gone doesn't land: Dr. Mundo's detonation.
  assert.equal(hits("DrMundo", "W", "Heart Zapper (detonation)"), 1);
  assert.equal(hits("DrMundo", "W{1s}", "Heart Zapper (detonation)"), 0);
  // A spin the player ends is the cast's: Garen attacks again as it ends, after a second at the soonest.
  assert.deepEqual(setting("Garen", "E"), { kind: "lasts", value: 3, min: 1, max: 3, unit: "s" });
  assert.ok(run("Garen", "E{1.5s} AA").timeline[1].start < run("Garen", "E AA").timeline[1].start);
});

test("What a pet or a tether is on the target for is the step's seconds too, and what ends with them follows: a fear, a shred, a lockout", () => {
  const run = (champion: string, combo: string, options: Record<string, number> = {}) => simulate(data, { champion, level: 11, combo, options, target: dummy });
  const hits = (champion: string, combo: string, label: string) => run(champion, combo).events.filter((e) => e.label === label).length;
  const setting = (champion: string, step: { slot: "Q" | "W" | "E" | "R"; variant?: string }) =>
    new Sim(data, { champion, level: 11, combo: [] }).castSetting(step);
  // Swain's form for as long as he drains the target; left to end by itself, its Demonflare comes then.
  assert.equal(hits("Swain", "R", "Demonic Ascension"), 12);
  assert.equal(hits("Swain", "R{4s}", "Demonic Ascension"), 8);
  const flare = (combo: string) => run("Swain", combo).events.find((e) => e.label === "Demonflare (end of form)")!.time;
  near2(flare("R:endflare{10s}") - flare("R:endflare{4s}"), 6);
  // Heimerdinger's turret shoots, and fires its beam, while the target is in its range.
  assert.equal(hits("Heimerdinger", "Q", "Turret shot"), 8);
  assert.equal(hits("Heimerdinger", "Q{2s}", "Turret shot"), 3);
  assert.equal(hits("Heimerdinger", "Q wait{6s} E", "H-28 G Evolution Turret (beam)"), 0);
  assert.equal(hits("Heimerdinger", "Q{10s} wait{6s} E", "H-28 G Evolution Turret (beam)"), 1);
  // UPGRADE!!! takes none by itself; the Apex Turret it makes of the next Q does, for its 8s at most.
  assert.equal(setting("Heimerdinger", { slot: "R" }), null);
  assert.equal(setting("Heimerdinger", { slot: "Q", variant: "upgraded" })?.kind, "stays");
  assert.equal(hits("Heimerdinger", "R Q", "Apex Turret shot"), 5);
  assert.equal(hits("Heimerdinger", "R Q{8s}", "Apex Turret shot"), 8);
  // Shaco's clone attacks at his attack speed for the step's seconds, and lives.
  const shaco = new Sim(data, { champion: "Shaco", level: 11, combo: [] });
  const as = shaco.evalExpr("as", { slot: "R" });
  const cast = shaco.evalExpr("castTime", { slot: "R" });
  const clone = (combo: string, o: { items?: string[] } = {}) => {
    const r = simulate(data, { champion: "Shaco", level: 11, combo, target: dummy, ...o });
    const at = (label: string) => r.events.filter((e) => e.label === label).map((e) => e.time);
    return { r, attacks: at("Clone attack"), explosion: at("Clone explosion"), boxes: at("Mini Jack in the Box"), own: at("Attack") };
  };
  const [alive, long] = [clone("R"), clone("R{10s}")];
  assert.equal(setting("Shaco", { slot: "R" })?.kind, "stays");
  assert.equal(alive.attacks.length, Math.floor(4 * as));
  near2(alive.attacks[1] - alive.attacks[0], 1 / as);
  assert.ok(long.attacks.length > alive.attacks.length);
  assert.deepEqual([alive.explosion.length, alive.boxes.length, long.explosion.length, long.boxes.length], [0, 0, 0, 0]);
  assert.equal(
    clone(`R{${shaco.evalExpr("R.dv.CloneLifetime", { slot: "R" }) + 5}s}`).attacks.length,
    Math.floor(shaco.evalExpr("R.dv.CloneLifetime", { slot: "R" }) * as),
  );
  // R:death is the clone's death beside the target, a step of its own and no cast: its explosion and
  // the boxes it drops, which fire for the step's seconds, and no attack of the clone's. By itself
  // it comes at once: no cast time, no cooldown for it or for the R after it, nothing for Spellblade.
  assert.deepEqual(setting("Shaco", { slot: "R", variant: "death" }), { kind: "stays", value: 0.94, min: 0, max: 4.94, unit: "s" });
  const death = clone("R:death");
  assert.deepEqual([death.attacks.length, death.boxes.length, clone("R:death{3s}").boxes.length, clone("R:death{9s}").boxes.length], [0, 6, 18, 30]);
  assert.deepEqual([death.explosion[0], death.r.timeline[0].end], [0, 0]);
  assert.ok(death.boxes.every((t) => t > 0));
  const twice = clone("R:death R:death R");
  assert.deepEqual(
    [twice.explosion, twice.r.timeline.map((t) => t.start)],
    [
      [0, 0],
      [0, 0, 0],
    ],
  );
  assert.deepEqual(
    twice.r.notes.filter((n) => n.startsWith("Waited")),
    [],
  );
  const blades = (combo: string) => clone(combo, { items: ["Sheen"] }).r.events.filter((e) => e.label === "Spellblade" && e.raw > 60).length;
  assert.deepEqual([blades("E AA wait{2s} R:death AA"), blades("E AA wait{2s} W AA")], [1, 2]);
  // After an R it's that clone's death, as its seconds on the target end: wherever the step comes in
  // them, with Shaco kept from nothing.
  const until = cast + setting("Shaco", { slot: "R" })!.value;
  for (const combo of ["R R:death", "R AA R:death AA", "R AA AA R:death", "R:behind R:death"]) {
    const c = clone(combo);
    assert.deepEqual(c.attacks, alive.attacks, combo);
    near2(c.explosion[0], until);
    assert.equal(c.boxes.length, 6, combo);
    assert.deepEqual(
      c.r.notes.filter((n) => n.startsWith("Waited")),
      [],
      combo,
    );
  }
  const between = clone("R AA R:death AA").r.timeline;
  assert.deepEqual([between[2].step, between[2].end - between[2].start], ["R:death", 0]);
  assert.deepEqual(clone("R AA R:death AA").own, clone("R AA AA").own);
  near2(clone("R{10s} R:death{2s}").explosion[0], cast + 10);
  assert.equal(clone("R{10s} R:death{2s}").boxes.length, 12);
  // Its seconds over, it dies as the step comes.
  const after = clone("R{2s} wait{3s} R:death");
  near2(after.explosion[0], after.r.timeline[2].start);
  assert.ok(after.explosion[0] > cast + 2 + 0.5);
  // The boxes fear as they're dropped, with the explosion.
  const fears = (combo: string) => {
    const sim = new Sim(data, { champion: "Shaco", level: 11, combo, target: dummy });
    const cc: number[] = [];
    const applyCC = sim.applyCC.bind(sim);
    sim.applyCC = (kind, duration, ...rest) => {
      if (kind === "immobilize") cc.push(sim.time);
      applyCC(kind, duration, ...rest);
    };
    sim.run(parseCombo(combo));
    return cc;
  };
  assert.deepEqual([fears("R"), fears("R:death"), fears("R R:death")], [[], [0], [until]]);
  // Wolf's bites, Voidlings' and plants' attacks, the Maiden's and her walkers'.
  assert.equal(hits("Kindred", "W", "Wolf's Frenzy"), 4);
  assert.ok(hits("Kindred", "W{7s}", "Wolf's Frenzy") > 6);
  assert.ok(hits("Malzahar", "W{8s}", "Voidling") > hits("Malzahar", "W", "Voidling"));
  assert.deepEqual([hits("Zyra", "Q", "Thorn Spitter"), hits("Zyra", "Q{8.25s}", "Thorn Spitter"), hits("Zyra", "Q{0.63s}", "Thorn Spitter")], [4, 7, 0]);
  assert.deepEqual([hits("Zyra", "Q E", "Vine Lasher"), hits("Zyra", "Q E", "Vine Lasher (second plant)")], [0, 4]);
  assert.equal(hits("Yorick", "R", "Maiden of the Mist"), 5);
  assert.equal(hits("Yorick", "R{12s}", "Maiden of the Mist"), 12);
  // Her walkers for the same seconds: the default typed back is the default.
  assert.equal(setting("Yorick", { slot: "R" })?.value, 5);
  assert.equal(hits("Yorick", "R{5s}", "Mist Walkers (R)"), hits("Yorick", "R", "Mist Walkers (R)"));
  assert.equal(hits("Yorick", "E", "Mist Walkers"), 6, "two walkers for the mark's 4s, at their level 11 attack speed");
  assert.ok(hits("Yorick", "E{8s}", "Mist Walkers") > 10);
  // Tibbers: his aura and his attacks for the same seconds, which typed back are the default.
  const tibbers = (combo: string) => [hits("Annie", combo, "Tibbers (aura)"), hits("Annie", combo, "Tibbers (attack)")];
  assert.deepEqual(tibbers("R"), [16, 5]);
  assert.deepEqual(tibbers("R{4s}"), tibbers("R"));
  assert.deepEqual(tibbers("R{1s}"), [4, 2]);
  // Left on the target he attacks all the while; R:chase where he's moved about once his enrage is
  // over: its four attacks, and his aura for the same seconds.
  assert.deepEqual(
    [tibbers("R{10s}"), tibbers("R:chase{10s}")],
    [
      [40, 8],
      [40, 4],
    ],
  );
  assert.deepEqual(
    [tibbers("R:chase"), tibbers("R:chase{4s}"), tibbers("R:chase{1s}")],
    [
      [16, 4],
      [16, 4],
      [4, 2],
    ],
  );
  assert.deepEqual(setting("Annie", { slot: "R", variant: "chase" }), setting("Annie", { slot: "R" }));
  // Nocturne's tether: a target gone before its end takes the ticks until then, and isn't feared.
  const feared = (combo: string) => {
    const sim = new Sim(data, { champion: "Nocturne", level: 11, combo, target: dummy });
    const cc: string[] = [];
    const applyCC = sim.applyCC.bind(sim);
    sim.applyCC = (kind, duration, ...rest) => {
      if (duration > 0) cc.push(kind);
      applyCC(kind, duration, ...rest);
    };
    return [sim.run(parseCombo(combo)).events.filter((e) => e.label === "Unspeakable Horror").length, cc.includes("immobilize")];
  };
  assert.deepEqual(feared("E"), [4, true]);
  assert.deepEqual(feared("E{1s}"), [2, false]);
  // Akshan swings for the step's seconds, and can't attack until he's done.
  assert.equal(hits("Akshan", "E", "Heroic Swing"), 6);
  assert.ok(hits("Akshan", "E{2s}", "Heroic Swing") > 6);
  assert.ok(run("Akshan", "E{2s} AA").timeline[1].start > run("Akshan", "E AA").timeline[1].start + 0.5);
  // Nasus's Spirit Fire shreds armor while the target is in it and a second more: an attack 4s in
  // finds it gone from one that left at once, not from one that stayed.
  const attack = (combo: string) =>
    simulate(data, { champion: "Nasus", level: 11, combo, target: { maxHp: 5000, armor: 100, mr: 0 } }).events.find((e) => e.source === "AA")!;
  assert.ok(attack("E{0.27s} wait{4s} AA").effectiveResist! > attack("E{5.27s} wait{4s} AA").effectiveResist!);
  // Corki's Big One is a cast the combo names, in any order; nothing counts his missiles.
  const missiles = run("Corki", "R:big R R R");
  assert.deepEqual(
    missiles.events.map((e) => e.sourceLabel),
    ["Missile Barrage (Big One)", "Missile Barrage", "Missile Barrage", "Missile Barrage"],
  );
  assert.ok(missiles.events[0].raw > missiles.events[1].raw);
  assert.equal(getKit(data.champions.Corki).options, undefined);
  // Yuumi's waves are counted, not timed: the first so many reach the target.
  assert.deepEqual(setting("Yuumi", { slot: "R" }), { kind: "count", value: 5, min: 1, max: 5, unit: "waves" });
  assert.equal(run("Yuumi", "R{3}").events.length, 3);
  assert.equal(run("Yuumi", "R").events.length, 5);
});

test("Yunara's R resets her attack unless Q is active, cuts W's cooldown and resets E's, as it starts and as it ends", () => {
  const yunara = (combo: string) => simulate(data, { champion: "Yunara", level: 16, combo, target: dummy });
  const starts = (combo: string) => yunara(combo).timeline.map((t) => t.start);
  const sim = new Sim(data, { champion: "Yunara", level: 16, combo: [] });
  const cut = sim.evalExpr("R.dv.RW_CDR", { slot: "R" });
  // W's remaining cooldown as R is cast, less the data's share of it.
  const [w, r, ruin] = starts("W R W");
  const ready = w + 10;
  near2(ruin, r + (ready - r) * (1 - cut));
  // E's is reset: Untouchable Shadow at once.
  const dash = starts("E R E");
  near2(dash[2], dash[1]);
  // The attack timer: reset by R as by Q, unless Q is active already.
  const [, viaR, afterR] = starts("AA R AA");
  near2(afterR, viaR);
  const [, , q, afterQ] = starts("Q AA R AA");
  assert.ok(afterQ > q + 0.1, "no second reset while Q is active");
  // As the state ends: W's cooldown is cut again, and E's reset.
  const state = sim.evalExpr("R.dv.Buff_Duration", { slot: "R" });
  const late = starts(`R wait{${state - 1}s} W wait{1.5s} W`);
  assert.ok(late[4] < late[2] + 10 - 1, "Arc of Judgment sooner than Arc of Ruin's 10s");
});

test("Yunara's W and E cast Arc of Ruin and Untouchable Shadow while Transcendent State lasts", () => {
  const yunara = (combo: string) => simulate(data, { champion: "Yunara", level: 16, combo, target: dummy });
  const cast = (combo: string) => yunara(combo).timeline.map((t) => t.step);
  assert.deepEqual(cast("W E R W E"), ["W", "E", "R", "W:ruin", "E:dash"]);
  assert.deepEqual(
    yunara("R W").events.map((e) => e.sourceLabel),
    ["Arc of Ruin"],
  );
  // Once it ends, W again; W:ruin outside it is W, with a warning.
  const after = new Sim(data, { champion: "Yunara", level: 16, combo: [] }).evalExpr("R.dv.Buff_Duration", { slot: "R" });
  assert.deepEqual(cast(`R wait{${Math.ceil(after) + 1}s} W`).at(-1), "W");
  const named = yunara("W:ruin");
  assert.deepEqual(
    named.timeline.map((t) => t.step),
    ["W"],
  );
  assert.ok(named.warnings.some((w) => /isn't castable now/.test(w)));
  // Arc of Ruin has no linger to set.
  assert.equal(new Sim(data, { champion: "Yunara", level: 16, combo: [] }).castSetting({ slot: "W", variant: "ruin" }), null);
});

test("A form's spells are cast by themselves in it, under their own names: Elise, Jayce, Nidalee, Rek'Sai, Gnar, Karma, Kayn", () => {
  const run = (champion: string, combo: string, options?: Record<string, number>) =>
    simulate(data, { champion, level: 16, combo, options, target: { maxHp: 5000, armor: 50, mr: 50 } });
  const cast = (r: ReturnType<typeof simulate>) => r.timeline.map((t) => t.step);
  const hits = (r: ReturnType<typeof simulate>) => [...new Set(r.events.map((e) => e.sourceLabel))];
  const elise = run("Elise", "Q R Q R");
  assert.deepEqual(cast(elise), ["Q", "R", "Q:spider", "R"]);
  assert.deepEqual(hits(elise).slice(0, 2), ["Neurotoxin", "Venomous Bite"]);
  assert.deepEqual(cast(run("Jayce", "Q R Q")), ["Q", "R", "Q:cannon"]);
  assert.deepEqual(cast(run("Jayce", "Q R Q", { cannon: 1 })), ["Q:cannon", "R:cannon", "Q"]);
  assert.deepEqual(cast(run("Nidalee", "Q R W E Q")), ["Q", "R", "W:pounce", "E:swipe", "Q:takedown"]);
  // Rek'Sai starts burrowed; W toggles it, each form with its own Q cooldown (Queen's Wrath right after Prey Seeker).
  const reksai = run("RekSai", "Q W Q W Q");
  assert.deepEqual(cast(reksai), ["Q:burrowed", "W", "Q", "W:burrow", "Q:burrowed"]);
  assert.ok(reksai.timeline[2].start < 1, "Queen's Wrath isn't held by Prey Seeker's cooldown");
  assert.ok(reksai.timeline[3].start >= reksai.timeline[1].start + 4 - 1e-9, "Burrow's cooldown starts with Un-burrow");
  assert.deepEqual(cast(run("RekSai", "Q W", { burrowed: 0 })), ["Q", "W:burrow"]);
  assert.deepEqual(cast(run("RekSai", "R W")), ["R", "W:burrow"], "Void Rush ends unburrowed");
  // Gnar: Mega by a P step (Rage full) or a Mega-only cast, 15s.
  assert.deepEqual(cast(run("Gnar", "Q P Q")), ["Q", "P", "Q:mega"]);
  assert.deepEqual(cast(run("Gnar", "W E")), ["W", "E:mega"]);
  assert.deepEqual(hits(run("Gnar", "W E")), ["Wallop", "Crunch"]);
  // Karma's Mantra empowers one cast.
  assert.deepEqual(cast(run("Karma", "R Q W")), ["R", "Q:mantra", "W"]);
  assert.deepEqual(cast(run("Kayn", "W", { form: 2 })), ["W:darkin"]);
  assert.deepEqual(cast(run("Kayn", "W")), ["W"]);
  // Options start in the other form.
  assert.deepEqual(cast(run("Elise", "Q R Q", { spider: 1 })), ["Q:spider", "R", "Q"]);
  assert.deepEqual(cast(run("Gnar", "Q", { mega: 1 })), ["Q:mega"]);
  assert.deepEqual(cast(run("Jayce", "Q", { cannon: 1 })), ["Q:cannon"]);
  assert.deepEqual(cast(run("Nidalee", "Q", { cougar: 1 })), ["Q:takedown"]);
});

test("A form's spells show their own icons: on their hits, by source and on their steps", () => {
  const run = (champion: string, combo: string, options?: Record<string, number>) =>
    simulate(data, { champion, level: 16, combo, options, target: { maxHp: 9000, armor: 50, mr: 50 } });
  const file = (p?: string) => p?.split("/").pop();
  const icons = (r: ReturnType<typeof simulate>) => Object.fromEntries(r.bySource.map((s) => [s.label, file(s.icon)]));
  const elise = run("Elise", "Q R Q");
  assert.deepEqual(
    elise.timeline.map((t) => file(t.icon)),
    ["elisehumanq.png", "eliser.png", "elisespiderq.png"],
  );
  assert.equal(icons(elise)["Venomous Bite"], "elisespiderq.png");
  assert.ok(elise.events.filter((e) => e.sourceLabel === "Venomous Bite").every((e) => file(e.icon) === "elisespiderq.png"));
  // A variant without a spell of its own names its icon (Arc of Ruin), or which of its spell's (Soulflare).
  assert.equal(icons(run("Yunara", "R W"))["Arc of Ruin"], "yunara_rw.png");
  assert.equal(icons(run("Karma", "R Q"))["Soulflare"], "karma_q2.png");
  // The empowered attack a cast's buff gives shows the cast's (Takedown); Kayn's icons follow his form.
  assert.equal(icons(run("Nidalee", "Q AA", { cougar: 1 }))["Takedown"], "nidalee_q2.png");
  assert.equal(icons(run("Kayn", "Q", { form: 2 }))["Reaping Slash"], "kayn_q_slay.png");
  assert.equal(icons(run("Kayn", "Q"))["Reaping Slash"], "kayn_q_primary.png");
});

test("Nidalee's Javelin Toss deals more the farther it flies: the step's distance, from 525 to 1300 units (wiki)", () => {
  const javelin = (combo: string) => {
    const r = simulate(data, { champion: "Nidalee", level: 16, combo, target: dummy });
    return { r, hit: r.events.find((e) => e.label === "Javelin Toss")! };
  };
  const sim = new Sim(data, { champion: "Nidalee", level: 16, combo: [] });
  const [min, multi] = [sim.evalExpr("calc.HumanMinimumDamage", { slot: "Q" }), sim.evalExpr("dv.DamageMulti", { slot: "Q" })];
  // By default the target's distance, her attack range: the minimum.
  assert.ok(near(javelin("Q").hit.raw, min));
  assert.ok(near(javelin("Q{900u}").hit.raw, min * (1 + (multi - 1) * (375 / 775))));
  assert.ok(near(javelin("Q{1300u}").hit.raw, min * multi));
  // It flies there at its speed (1300) from the start of the cast.
  const far = javelin("Q{1300u}");
  assert.ok(near(far.hit.time, 1300 / 1300), `${far.hit.time}`);
  // At most its range; nothing to set on Takedown.
  assert.ok(javelin("Q{2000u}").r.warnings.some((w) => /0 to 1500 units/.test(w)));
  assert.deepEqual(sim.castSetting({ slot: "Q" }), { kind: "distance", value: 525, min: 0, max: 1500, unit: "u" });
  assert.equal(sim.castSetting({ slot: "Q", variant: "takedown" }), null);
  assert.deepEqual(parseCombo("Q{1300u}"), [{ type: "ability", slot: "Q", distance: 1300 }]);
  assert.equal(formatCombo(parseCombo("Q{1300u}")), "Q{1300u}");
});

test("Yunara's Q and Samira's R show the HUD's icon once they can be cast, not their first, grayed out", () => {
  const file = (p?: string) => p?.split("/").pop();
  for (const [champion, slot, combo, icon] of [
    ["Yunara", "Q", "AA", "yunara_q2.png"],
    ["Samira", "R", "R", "samirar8.png"],
  ] as const) {
    const r = simulate(data, { champion, level: 16, combo, target: dummy });
    assert.equal(file(new Sim(data, { champion, level: 16, combo: [] }).slotIcon(slot)), icon);
    assert.equal(file(r.keyCasts.at(-1)?.[slot]?.icon), icon);
    // Its hits too, cast or not (Yunara's Q on-hit from attacks alone).
    assert.ok(
      r.bySource.some((s) => s.source === slot && file(s.icon) === icon),
      `${champion} ${slot}`,
    );
  }
});

test("A kit's parameter is shown by the ability it belongs to, a spell's icon or its item, never the champion's face", () => {
  const file = (p?: string) => p?.split("/").pop();
  const mark = (champion: string, key: string, options: Record<string, number> = {}) => {
    const sim = new Sim(data, { champion, level: 16, combo: [], options });
    return sim.optionMark(getKit(data.champions[champion]).options!.find((o) => o.key === key)!);
  };
  // An ability's, as its key shows it, under its name; the passive's too.
  assert.deepEqual(mark("Nasus", "stacks"), { slot: "Q", icon: data.champions.Nasus.abilityIcons.Q, name: "Siphoning Strike" });
  assert.deepEqual(mark("Vex", "doom"), { slot: "P", icon: data.champions.Vex.abilityIcons.P, name: data.champions.Vex.passive.name });
  // A spell's, one of its icons: the evolved Icathian Rain's; Aphelios's weapon by the option, under the parameter's own name.
  assert.equal(file(mark("Kaisa", "evolvedQ")?.icon), "kaisa_q2.png");
  assert.equal(mark("Kaisa", "evolvedQ")?.name, "Icathian Rain");
  assert.equal(file(mark("Aphelios", "weapon")?.icon), "calibrum_m.png");
  assert.equal(file(mark("Aphelios", "weapon", { weapon: 4 })?.icon), "infernum_m.png");
  assert.equal(mark("Aphelios", "weapon")?.name, "Main-hand weapon");
  // Every one has an icon that resolves, or the item it stands for.
  for (const id of curatedChampionIds()) {
    const sim = new Sim(data, { champion: id, level: 16, combo: [] });
    for (const o of getKit(data.champions[id]).options ?? []) assert.ok(o.item ? data.items[o.item] : sim.optionMark(o)?.icon, `${id} ${o.key}`);
  }
});

test("Fizz's shark, Zoe's star and Hecarim's charge go by the step's distance (wiki)", () => {
  const run = (champion: string, combo: string) => simulate(data, { champion, level: 16, combo, target: dummy });
  const hit = (champion: string, combo: string, label: string) => run(champion, combo).events.find((e) => e.label === label)!.raw;
  const sim = (champion: string) => new Sim(data, { champion, level: 16, combo: [] });
  // Fizz: under 455 units, 455 to 910, over 910 (by default the target's distance, in melee).
  const fizz = sim("Fizz");
  const sharks = ["calc.SmallSharkDamage", "calc['{262c3c02}']", "calc.BigSharkDamage"].map((e) => fizz.evalExpr(e, { slot: "R" }));
  assert.deepEqual(
    ["R", "R{454u}", "R{455u}", "R{910u}", "R{911u}"].map((c) => hit("Fizz", c, "Chum the Waters")),
    [sharks[0], sharks[0], sharks[1], sharks[1], sharks[2]],
  );
  // Zoe: +0% to +150% from 800 to 2550 units, +25% at each of the wiki's points, but no more than
  // +146.6% (wiki, a bug in the game); its range at 1200 speed, then 2500.
  const zoe = sim("Zoe");
  const [min, max] = [zoe.evalExpr("calc.TotalDamageTooltip", { slot: "Q" }), zoe.evalExpr("calc.MaxDamageTooltip", { slot: "Q" })];
  assert.ok(near(hit("Zoe", "Q", "Paddle Star!"), min) && near(hit("Zoe", "Q{800u}", "Paddle Star!"), min));
  assert.ok(near(hit("Zoe", "Q{950u}", "Paddle Star!"), min + (max - min) / 6));
  assert.ok(near(hit("Zoe", "Q{1800u}", "Paddle Star!"), min + ((max - min) * 3.5) / 6));
  assert.ok(near(hit("Zoe", "Q{2250u}", "Paddle Star!"), min + ((max - min) * 5) / 6));
  assert.ok(near(hit("Zoe", "Q{2550u}", "Paddle Star!"), min + ((max - min) * 146.6) / 150));
  const star = run("Zoe", "Q{2550u}").events.find((e) => e.label === "Paddle Star!")!;
  assert.ok(near(star.time, zoe.evalExpr("castTime", { slot: "Q" }) + 800 / 1200 + 1750 / 2500), `${star.time}`);
  // Hecarim: the run before the attack, none by default; the buff keeps it through other casts.
  const hec = sim("Hecarim");
  const [hmin, hmax] = [hec.evalExpr("calc.MinDamage", { slot: "E" }), hec.evalExpr("calc.MaxDamage", { slot: "E" })];
  assert.deepEqual(
    ["E AA", "E{600u} AA", "E{1200u} Q AA"].map((c) => hit("Hecarim", c, "Devastating Charge")),
    [hmin, (hmin + hmax) / 2, hmax],
  );
  assert.deepEqual(hec.castSetting({ slot: "E" }), { kind: "distance", value: 0, min: 0, max: 1200, unit: "u" });
  assert.equal(zoe.castSetting({ slot: "Q" })?.max, 2550);
});

test("What each ability key casts through the combo: the form at each step, for the combo card's keys", () => {
  const file = (p?: string) => p?.split("/").pop();
  const r = simulate(data, { champion: "Elise", level: 16, combo: "Q R", target: dummy });
  assert.deepEqual(
    r.keyCasts.map((k) => [k.Q?.name, file(k.Q?.icon)]),
    [
      ["Neurotoxin", "elisehumanq.png"],
      ["Neurotoxin", "elisehumanq.png"],
      ["Venomous Bite", "elisespiderq.png"],
    ],
  );
  // Jayce's R is its other spell in cannon form, and so is the empowered attack it gives.
  const jayce = simulate(data, { champion: "Jayce", level: 16, combo: "R AA", options: { cannon: 1 }, target: dummy });
  assert.equal(file(jayce.timeline[0].icon), "jaycer_melee.png");
  assert.equal(file(jayce.bySource.find((s) => s.label === "Transform: Mercury Hammer")?.icon), "jaycer_melee.png");
  // Shadow Assassin's W, its own spell, and Kayn's passive by form.
  const kayn = simulate(data, { champion: "Kayn", level: 16, combo: "W", options: { form: 1 }, target: dummy });
  assert.deepEqual(
    kayn.bySource.map((s) => file(s.icon)),
    ["kayn_w_ass.png", "kayn_passive_ass.png"],
  );
});

test("A charge held for a step's seconds: damage, crowd control and cast time follow the hold", () => {
  const sion = (combo: string) => simulate(data, { champion: "Sion", level: 11, combo, target: dummy });
  const smash = (r: ReturnType<typeof simulate>) => r.events.find((e) => e.source === "Q")!;
  const sim = new Sim(data, { champion: "Sion", level: 11, combo: [] });
  const [min, max] = [sim.evalExpr("calc.MinDamageTotal", { slot: "Q" }), sim.evalExpr("calc.MaxDamageTotal", { slot: "Q" })];
  assert.ok(Math.abs(smash(sion("Q")).raw - max) < 1e-6, "full charge by default");
  assert.ok(Math.abs(smash(sion("Q{0s}")).raw - min) < 1e-6);
  assert.ok(Math.abs(smash(sion("Q{1s}")).raw - (min + max) / 2) < 1e-6);
  assert.equal(sion("Q{1s}").timeline[0].end, 1.25, "the 1s hold, then locked out for 0.25s");
  assert.deepEqual(sim.castSetting({ slot: "Q" }), { kind: "held", value: 2, min: 0, max: 2, unit: "s" });
  // Stunned only when charged 1s or more: 1.25s, plus 0.25s per 0.25s beyond.
  const stun = (combo: string) => {
    const s = new Sim(data, { champion: "Sion", level: 11, combo: [] });
    s.run(parseCombo(combo));
    return s.evalExpr(s.kit.abilities.Q!.cc![0].duration, { slot: "Q" });
  };
  assert.equal(stun("Q{0.5s}"), 0);
  assert.equal(stun("Q{1s}"), 1.25);
  assert.equal(stun("Q{1.5s}"), 1.75);
  // K'Sante W is released after 0.4s at the earliest.
  assert.ok(Math.abs(simulate(data, { champion: "KSante", level: 11, combo: "W{0s}", target: dummy }).timeline[0].end - 0.4) < 1e-6);
  // Viego W defaults to a quick release.
  assert.equal(simulate(data, { champion: "Viego", level: 11, combo: "W", target: dummy }).timeline[0].end, 0);
  // Janna's tornado grows while she acts: it hits later, harder, and she isn't held up.
  const janna = (combo: string) => simulate(data, { champion: "Janna", level: 11, combo, target: dummy });
  const gale = (r: ReturnType<typeof simulate>) => r.events.find((e) => e.source === "Q")!;
  const j = new Sim(data, { champion: "Janna", level: 11, combo: [] });
  const [jmin, jmax] = [j.evalExpr("calc.MinimumDamage", { slot: "Q" }), j.evalExpr("calc.MaxDamage", { slot: "Q" })];
  assert.ok(Math.abs(gale(janna("Q")).raw - jmin) < 1e-6);
  assert.ok(Math.abs(gale(janna("Q{1.5s}")).raw - (jmin + jmax) / 2) < 1e-6);
  // Sent 3s later, it reaches the target sooner: its range grew, and it always takes 1.25s for all of it.
  const later = gale(janna("Q{3s}")).time - gale(janna("Q")).time;
  assert.ok(Math.abs(gale(janna("Q{3s}")).raw - jmax) < 1e-6 && later > 2.5 && later < 3);
  assert.equal(janna("Q{3s} W").timeline[1].start, janna("Q W").timeline[1].start);
});

test("A channel ended early lands the hits fired by then, not the one at its end", () => {
  // Yuumi R: the waves that reach the target, one at least.
  assert.equal(
    simulate(data, { champion: "Yuumi", level: 11, combo: "R{0}", target: dummy }).events.filter((e) => e.source === "R").length,
    1,
    "at least one wave",
  );
  const fiddle = (combo: string) =>
    simulate(data, { champion: "Fiddlesticks", level: 11, combo, target: dummy }).events.filter((e) => e.label === "Bountiful Harvest (final)").length;
  assert.equal(fiddle("W"), 1);
  assert.equal(fiddle("W{1s}"), 0);
  // Bel'Veth E: another ability ends it.
  const belveth = simulate(data, { champion: "Belveth", level: 11, combo: "E{0.5s} Q", target: dummy });
  assert.ok(belveth.events.filter((e) => e.source === "E").every((e) => e.time <= 0.5));
  assert.equal(belveth.timeline[1].start, 0.5);
});

test("A cast counts what it doesn't fire by itself: the step's number, which its expressions read, not a parameter", () => {
  const run = (champion: string, combo: string) => simulate(data, { champion, level: 11, combo, target: dummy });
  const of = (champion: string, combo: string, source: string) => bySource(run(champion, combo), source);
  const setting = (champion: string, slot: "Q" | "W" | "E" | "R") => new Sim(data, { champion, level: 11, combo: [] }).castSetting({ slot });
  // Mel's Rebuttal destroys one projectile by default, and fires a bolt back for each: none for W{0}.
  assert.deepEqual(setting("Mel", "W"), { kind: "count", value: 1, min: 0, max: 7, unit: "projectiles" });
  const bolts = (combo: string) => of("Mel", combo, "W").map((e) => e.label);
  assert.deepEqual(bolts("W"), ["Rebuttal"]);
  assert.deepEqual(bolts("W{3}"), ["Rebuttal", "Rebuttal (subsequent)", "Rebuttal (subsequent)"]);
  assert.deepEqual(bolts("W{0}"), []);
  assert.equal(bolts("W{9}").length, 7);
  // Each cast has its own.
  assert.equal(bolts("W{3} W{2}").length, 5);
  assert.equal(
    formatCombo(clampCombo(parseCombo("W{9} W{0} W"), (st) => new Sim(data, { champion: "Mel", level: 11, combo: [] }).stepSetting(st))),
    "W{7} W{0} W",
  );
  // Jax's Counter Strike deals 20% more for each attack it dodges, none by default.
  assert.deepEqual(setting("Jax", "E"), { kind: "count", value: 0, min: 0, max: 5, unit: "dodges" });
  near2(of("Jax", "E{2}", "E")[0].raw / of("Jax", "E", "E")[0].raw, 1.4);
  // Rammus's Defensive Ball Curl answers each attack he takes in it, evenly over its duration.
  assert.equal(of("Rammus", "W", "W").length, 0);
  const curl = of("Rammus", "W{2}", "W").map((e) => e.time);
  assert.equal(curl.length, 2);
  near2(curl[1] - curl[0], 2 * curl[0]);
  // Draven's Q empowers the next attack and one more for each catch, two by default.
  const axes = (combo: string) => run("Draven", combo).events.filter((e) => e.label === "Spinning Axe").length;
  assert.equal(axes("Q AA*5"), 3);
  assert.equal(axes("Q{0} AA*5"), 1);
  assert.equal(axes("Q{4} AA*5"), 5);
  // Taliyah's Seismic Shove knocks the target through two of Unraveled Earth's stones by default, where they're on the ground.
  const stones = (combo: string) => of("Taliyah", combo, "W").length;
  assert.equal(stones("E W"), 2);
  assert.equal(stones("E W{4}"), 4);
  assert.equal(stones("W{4}"), 0);
  // None is a parameter of the champion's.
  for (const id of ["Mel", "Jax", "Rammus", "Taliyah"]) assert.equal(getKit(data.champions[id]).options, undefined, id);
  assert.deepEqual(
    getKit(data.champions.Draven).options!.map((o) => o.key),
    ["adoration"],
  );
});

test("A number or hit a cast doesn't take is warned about", () => {
  const warnings = (champion: string, combo: string) => simulate(data, { champion, level: 11, combo, target: dummy }).warnings;
  assert.deepEqual(warnings("Yuumi", "R{2.5}"), ["Final Chapter fires whole waves, so R{2.5} fires 3"]);
  assert.deepEqual(warnings("Yuumi", "R{9}"), ["Final Chapter fires 1 to 5 waves, so R{9} fires 5"]);
  assert.deepEqual(warnings("Xerath", "R{3}"), ["Rite of the Arcane's hits aren't counted: R{3} casts it in full"]);
  assert.deepEqual(warnings("Mel", "W{9}"), ["Rebuttal takes 0 to 7 projectiles, so W{9} takes 7"]);
  assert.deepEqual(warnings("Jax", "E{1.5}"), ["Counter Strike takes whole dodges, so E{1.5} takes 2"]);
  assert.deepEqual(warnings("Ahri", "Q{foo:3}"), ['Orb of Deception has no hit "foo" (available: out, back)']);
  assert.deepEqual(warnings("Swain", "R:endflare"), []);
  // A crit mark on a step that can't crit is ignored; "no crit" asks for what it gets.
  assert.deepEqual(warnings("Ahri", "Q! Q?"), ["Q! can't crit, so it runs as Q"]);
});

test("Viego's second hit on a marked target, after an attack or R (checked in game)", () => {
  const viego = (combo: string, items: string[] = [], runes: string[] = []) =>
    simulate(data, { champion: "Viego", level: 16, items, runes, combo, target: dummy });
  const labels = (r: ReturnType<typeof simulate>) => r.events.map((e) => e.label);
  // After an attack, it counts as one for on-attack effects: Kraken Slayer's 3rd attack is the next.
  assert.ok(viego("Q AA AA", ["Kraken Slayer"]).events.some((e) => e.source === "item:6672"));
  // A separate hit: Q, then the attack or R and its second hit, set off Electrocute.
  assert.ok(viego("Q AA", [], ["Electrocute"]).events.some((e) => e.source === "rune:8112"));
  assert.ok(viego("Q R", [], ["Electrocute"]).events.some((e) => e.source === "rune:8112"));
  // On-hit effects apply to R's strike and its second hit.
  assert.equal(labels(viego("W R", ["Nashor's Tooth"])).filter((l) => l === "Icathian Bite").length, 2);
  // It can crit after R, so R! and R? mark it.
  const second = (combo: string) => viego(combo, ["Infinity Edge"]).events.find((e) => e.label === "Second strike")!.raw;
  assert.ok(second("W R!") > second("W R") && second("W R") > second("W R?"));
  assert.deepEqual(viego("W R!").warnings, []);
});

test("On-hit-only abilities (Fizz Q) consume Spellblade but do not trigger on-attack effects", () => {
  const r = simulate(data, { champion: "Fizz", level: 11, items: ["Lich Bane"], runes: ["Lethal Tempo"], combo: "Q", target: dummy });
  assert.equal(bySource(r, "item:3100").length, 1, "Spellblade");
  const lt = simulate(data, { champion: "Fizz", level: 11, runes: ["Lethal Tempo"], combo: "AA AA AA AA AA AA Q AA", target: dummy });
  // 6 attacks build max stacks; Q (no on-attack) neither adds a stack nor fires; the next AA fires.
  assert.equal(bySource(lt, "rune:8008").length, 1);
});

test("Press the Attack: single-target on-hit abilities stack it, area on-hits (Katarina daggers) do not", () => {
  const yas = simulate(data, { champion: "Yasuo", level: 11, runes: ["Press the Attack"], combo: "Q AA AA", target: dummy });
  assert.equal(bySource(yas, "rune:8005").length, 1);
  // Shunpo + Dagger slash + attack: the slash is an area on-hit, so only two stacks.
  const kat = simulate(data, { champion: "Katarina", level: 11, runes: ["Press the Attack"], combo: "E P AA", target: dummy });
  assert.ok(kat.events.some((e) => e.label === "Voracity (Dagger)"));
  assert.equal(bySource(kat, "rune:8005").length, 0);
});

test("Target presets follow the target level; levelDiff is relative to yours; numbers override", () => {
  const at = (level: number, levelDiff = 0) => simulate(data, { champion: "Ahri", level, combo: "AA", target: { preset: "tank", levelDiff } }).target;
  const t11 = at(11);
  const t13 = at(11, 2);
  assert.equal(t11.level, 11);
  assert.equal(t13.level, 13);
  assert.ok(t13.maxHp > t11.maxHp && t13.armor > t11.armor);
  assert.ok(at(18).maxHp > at(11).maxHp + 1500, "more items at 18");
  const squishy = simulate(data, { champion: "Ahri", level: 11, combo: "AA", target: { preset: "squishy" } }).target;
  assert.ok(squishy.maxHp < t11.maxHp && squishy.armor < t11.armor);
  const over = simulate(data, { champion: "Ahri", level: 11, combo: "AA", target: { preset: "tank", mr: 30 } }).target;
  assert.equal(over.mr, 30);
  const champ = simulate(data, { champion: "Ahri", level: 11, combo: "AA", target: { champion: "Jinx", levelDiff: -2 } }).target;
  assert.equal(champ.level, 9);
});

test("The level the typical build has each item at, its boots aside: 9, 11, 14, 16 and 18", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(levelForLegendary), [9, 11, 14, 16, 18]);
  // One past its last, at the last's.
  assert.deepEqual([6, 7].map(levelForLegendary), [18, 18]);
});

test("A preset's items replace its typical build, and a target has as many of its build as its level buys, a champion too; only their stats count", () => {
  const on = (level: number) => (target: TargetSpec) => simulate(data, { champion: "Ahri", level, combo: "AA", target }).target;
  const at = on(16);
  const armor = (item: string) => findItem(data, item).stats.armor;
  const typical = at({ preset: "fighter" });
  assert.equal(typical.bonusArmor, armor("Plated Steelcaps") + armor("Death's Dance"), "its boots, and Death's Dance as the 5th item at 16");
  const zhonya = at({ preset: "fighter", items: ["Zhonya's Hourglass"] });
  assert.equal(zhonya.bonusArmor, armor("Zhonya's Hourglass"));
  assert.ok(Math.abs(zhonya.armor - zhonya.bonusArmor - (typical.armor - typical.bonusArmor)) < 1e-9, "same base");
  // The squishy's typical build is of damage items, at any level: its shard's health and no resists,
  // until it's given a defensive item. One without health or resists (null) among them adds nothing.
  for (const level of [11, 16, 18]) {
    const squishy = simulate(data, { champion: "Ahri", level, combo: "AA", target: { preset: "squishy" } }).target;
    assert.deepEqual([squishy.bonusArmor, squishy.bonusMr], [0, 0]);
    near2(squishy.bonusHp, 10 + (170 * (level - 1)) / 17);
  }
  assert.equal(at({ preset: "squishy", items: [null, null, "Guardian Angel"] }).bonusArmor, armor("Guardian Angel"));
  // A build of its own follows its level as the typical one does: its boots from 7, then an item
  // more from 9, 11, 14, 16 and 18. Zhonya's Hourglass as its second item and Guardian Angel as its
  // fifth: neither at 9, the first from 11, both from 16; Mercury's Treads from 7, not at 6.
  const own: TargetSpec = { preset: "squishy", items: ["Mercury's Treads", null, "Zhonya's Hourglass", null, null, "Guardian Angel"] };
  assert.deepEqual(
    [6, 7, 9, 10, 11, 14, 16, 17, 18].map((level) => [on(level)(own).bonusArmor, on(level)(own).bonusMr]),
    [
      [0, 0],
      ...[7, 9, 10].map(() => [0, 20]),
      ...[11, 14, 16, 17].map(() => [armor("Zhonya's Hourglass"), 20]),
      [armor("Zhonya's Hourglass") + armor("Guardian Angel"), 20],
    ],
  );
  assert.equal(findItem(data, "Mercury's Treads").stats.mr, 20);
  // By its own level: two ahead of yours, it has at 9 what it buys at 11.
  assert.equal(on(9)({ ...own, levelDiff: 2 }).bonusArmor, armor("Zhonya's Hourglass"));
  assert.equal(on(9)({ ...own, level: 18 }).bonusArmor, armor("Zhonya's Hourglass") + armor("Guardian Angel"));
  // The typical build given as its own is the preset.
  for (const preset of ["squishy", "fighter", "tank"] as const)
    for (const level of [6, 8, 11, 13, 18]) {
      const { label: _, ...given } = on(level)({ preset, items: TARGET_PRESETS[preset].build });
      const { label: __, ...typical } = on(level)({ preset });
      assert.deepEqual(given, typical, `${preset} at ${level}`);
    }
  // A champion's build likewise: Malphite's boots from 7, his second item from 11.
  const malphite: TargetSpec = { champion: "Malphite", items: ["Plated Steelcaps", null, "Thornmail"] };
  assert.deepEqual(
    [6, 7, 10, 11, 18].map((level) => on(level)(malphite).bonusArmor),
    [0, armor("Plated Steelcaps"), armor("Plated Steelcaps"), armor("Plated Steelcaps") + armor("Thornmail"), armor("Plated Steelcaps") + armor("Thornmail")],
  );
  assert.equal(on(10)(malphite).label, "Malphite lvl 10 (Plated Steelcaps)");
  const none = at({ preset: "tank", items: [] });
  assert.equal(none.bonusArmor, 0);
  assert.ok(none.bonusHp > 0, "health shards stay");
});

test("The fighter preset: damage items with health and a resist item or two late, between the squishy and the tank", () => {
  const at = (preset: TargetPreset, level: number) => simulate(data, { champion: "Ahri", level, combo: "AA", target: { preset } }).target;
  const of = (items: string[], stat: string) => items.reduce((sum, x) => sum + (findItem(data, x).stats[stat] ?? 0), 0);
  const build = ["Plated Steelcaps", "Trinity Force", "Sundered Sky", "Sterak's Gage", "Death's Dance", "Maw of Malmortius"];
  // Boots and two items at 11, all six at 18; one health shard, the scaling one (10 to 180).
  const [f11, f18] = [at("fighter", 11), at("fighter", 18)];
  near2(f11.bonusHp, of(build.slice(0, 3), "hp") + 10 + (170 * 10) / 17);
  near2(f11.bonusArmor, of(["Plated Steelcaps"], "armor"));
  near2(f11.bonusMr, 0);
  near2(f18.bonusHp, of(build, "hp") + 180);
  near2(f18.bonusArmor, of(["Plated Steelcaps", "Death's Dance"], "armor"));
  near2(f18.bonusMr, of(["Maw of Malmortius"], "mr"));
  for (const level of [9, 11, 14, 16, 18]) {
    const [squishy, fighter, tank] = (["squishy", "fighter", "tank"] as const).map((p) => at(p, level));
    assert.ok(squishy.maxHp < fighter.maxHp, `more health than the squishy at ${level}`);
    assert.ok(fighter.armor < tank.armor && fighter.mr <= tank.mr, `fewer resists than the tank at ${level}`);
  }
  assert.ok(f18.maxHp < at("tank", 18).maxHp - 1000, "a full tank build has far more health");
});

test("Target totals keep the base and set the bonus; a bonus adds to the base; raw numbers are base", () => {
  const at = (target: TargetSpec) => simulate(data, { champion: "Ahri", level: 11, combo: "AA", target }).target;
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);
  const tank = at({ preset: "tank" });
  const base = tank.armor - tank.bonusArmor;
  const more = at({ preset: "tank", armor: 300 });
  assert.equal(more.armor, 300);
  close(more.armor - more.bonusArmor, base);
  const below = at({ preset: "tank", armor: 10 });
  assert.deepEqual([below.armor, below.bonusArmor], [10, 0]);
  const noItems = at({ preset: "tank", bonusArmor: 0, bonusMr: 0 });
  close(noItems.armor, base);
  close(noItems.mr, tank.mr - tank.bonusMr);
  const raw = at({ maxHp: 2500, armor: 100, mr: 60, bonusMr: 20 });
  assert.deepEqual([raw.maxHp, raw.bonusHp, raw.armor, raw.bonusArmor, raw.mr, raw.bonusMr], [2500, 0, 100, 0, 60, 20]);
});

// -----------------------------------------------------------------------------
// Wiki audit fixes (docs/research/validation.md, "Item and rune audit").

/** Highest adaptive force Conqueror reached from damage dealt before `before` seconds. */
function maxAdaptive(champion: string, combo: string, before = Infinity) {
  const sim = new Sim(data, { champion, level: 18, runes: ["Conqueror"], combo, target: dummy });
  let max = 0;
  const deal = sim.deal.bind(sim);
  sim.deal = (req) => {
    const inst = deal(req);
    if (sim.time < before) max = Math.max(max, sim.stats.adaptiveForce);
    return inst;
  };
  sim.run(parseCombo(combo));
  return max;
}

test("Damage over time shares the cast instance that started it: no Electrocute from one hit, Conqueror once per 4s", () => {
  for (const [champion, combo] of [
    ["Brand", "Q"],
    ["Morgana", "W"],
    ["Teemo", "AA"],
    ["Twitch", "AA"],
  ])
    assert.equal(bySource(simulate(data, { champion, level: 18, runes: ["Electrocute"], combo, target: dummy }), "rune:8112").length, 0, champion);
  // Tormented Shadow's first tick (2 stacks) + ticks within 4s of it (no more): 2 × 4 adaptive at
  // level 18; a tick 4s or more after the first stacks again.
  assert.equal(maxAdaptive("Morgana", "W{5s}", 4), 8);
  assert.equal(maxAdaptive("Morgana", "W{5s}"), 16);
  // Darius's bleed is proc damage: his attack's 2 stacks only.
  assert.equal(maxAdaptive("Darius", "AA"), 8);
});

test("Conqueror: an empowered attack stacks once (Jax W)", () => {
  assert.equal(maxAdaptive("Jax", "W AA"), 8);
});

test("Unending Despair + Liandry's burn stop pulsing after combat", () => {
  const r = simulate(data, { champion: "Ornn", level: 18, items: ["Liandry's Torment", "Unending Despair"], combo: "Q AA W AA E AA AA AA", target: dummy });
  const lastHit = Math.max(...r.events.filter((e) => e.source === "AA").map((e) => e.time));
  const anguish = r.events.filter((e) => e.label === "Anguish").map((e) => e.time);
  assert.ok(Math.max(...anguish) < lastHit + 7, `last Anguish at ${Math.max(...anguish)}, last attack at ${lastHit}`);
});

test("Press the Attack: 6s cooldown between procs; the amp ends 5s after combat", () => {
  const r = simulate(data, { champion: "Jinx", level: 11, runes: ["Press the Attack"], combo: "AA*20", target: dummy });
  assert.equal(bySource(r, "rune:8005").length, 2);
  const gap = simulate(data, { champion: "Jinx", level: 11, runes: ["Press the Attack"], combo: "AA*3 wait{6s} AA", target: dummy });
  assert.equal(bySource(gap, "AA").at(-1)!.amps.length, 0);
});

test("On-hit effectiveness does not reduce Grasp, Heartsteel or Electrospark (Urgot W)", () => {
  const grasp = (combo: string) =>
    simulate(data, { champion: "Urgot", level: 18, runes: ["Grasp of the Undying"], combo, target: dummy }).events.find((e) => e.label === "Grasp")!.raw;
  assert.ok(Math.abs(grasp("W") - grasp("AA")) < 0.01);
});

test("Guinsoo's Phantom Hit and Dusk and Dawn's repeat add up (on-hit applies three times)", () => {
  // W after the 6th attack has landed, which would take Dusk and Dawn's Spellblade in flight.
  const r = simulate(data, { champion: "Jinx", level: 18, items: ["Guinsoo's Rageblade", "Dusk and Dawn"], combo: "AA*6 wait{0.3s} W AA", target: dummy });
  const last = bySource(r, "AA").at(-1)!;
  assert.equal(r.events.filter((e) => e.label === "Wrath" && e.castId === last.castId).length, 3);
});

test("Malignance: the target walks out of Hatefog unless it's held there, and the next zone waits 3s from the last", () => {
  const ticks = (champion: string, combo: string, options?: Record<string, number>) =>
    simulate(data, { champion, level: 18, items: ["Malignance"], combo, options, target: dummy })
      .events.filter((e) => e.label === "Hatefog")
      .map((e) => e.time);
  // The ticks of each zone, 0.25s apart.
  const zones = (times: number[]) => times.reduce<number[][]>((z, t) => (z.length && t - z.at(-1)!.at(-1)! < 0.3 ? (z.at(-1)!.push(t), z) : [...z, [t]]), []);
  const value = (champion: string, expr: string, slot: "P" | "R") => new Sim(data, { champion, level: 18, combo: [] }).evalExpr(expr, { slot });

  // Free to move, it's out 1.5s (the default) after the zone appeared, however many hits of the
  // ultimate follow: Tibbers on it for 10s makes a zone every 3s, each ticking for 1.5s.
  const free = zones(ticks("Annie", "R{10s}", { pyromania: 0 }));
  assert.deepEqual(
    free.map((z) => z.length),
    [6, 6, 6, 6],
  );
  for (let i = 1; i < free.length; i++) near2(free[i][0] - free[i - 1][0], 3);
  // Stunned as Tibbers lands, it's out that much later; suppressed by Malzahar's R, whose hits
  // refresh the zone past its 3s, after the suppression.
  assert.equal(zones(ticks("Annie", "R{10s}"))[0].length, 6 + value("Annie", "P.calc.StunDuration", "P") / 0.25);
  const held = zones(ticks("Malzahar", "R"));
  assert.deepEqual(
    held.map((z) => z.length),
    [(value("Malzahar", "R.dv.CCDuration", "R") + 1.5) / 0.25],
  );
  assert.ok(held[0].at(-1)! - held[0][0] > 3, "refreshed");
  // The option: a target that takes all 3s to leave is in each zone to its end, one that's out at once in none.
  assert.deepEqual(
    zones(ticks("Annie", "R{10s}", { pyromania: 0, "malignance.stay": 3 })).map((z) => z.length),
    [12, 12, 12, 12],
  );
  assert.deepEqual(ticks("Annie", "R{10s}", { pyromania: 0, "malignance.stay": 0 }), []);
});

test("Yunara's Arc of Ruin is ultimate damage, and ultimate haste shortens its cooldown and Untouchable Shadow's (wiki)", () => {
  const yunara = (combo: string, extra: Partial<Scenario> = {}) => simulate(data, { champion: "Yunara", level: 16, combo, target: dummy, ...extra });
  const fog = (combo: string) => yunara(combo, { items: ["Malignance"] }).events.filter((e) => e.label === "Hatefog").length;
  // Malignance's Hatefog: under Arc of Ruin's target, not Arc of Judgment's.
  assert.equal(fog("R W"), 6);
  assert.equal(fog("W"), 0);
  // Axiom Arcanist amps it, as area damage.
  const amps = (combo: string) =>
    yunara(combo, { runes: ["Axiom Arcanist"] })
      .events.filter((e) => /^Arc of/.test(e.label))
      .map((e) => e.amps.map((a) => a.source));
  assert.deepEqual(amps("R W"), [["Axiom Arcanist"]]);
  assert.ok(amps("W").every((a) => !a.length));
  // Malignance's 20 ultimate haste is Arc of Ruin's, on top of its 15 ability haste; not Arc of Judgment's.
  const again = (combo: string) => {
    const t = yunara(combo, { items: ["Malignance"] }).timeline;
    return t.at(-1)!.start - t.at(-2)!.start;
  };
  near2(again("R W W"), 10 / 1.35);
  near2(again("W W"), 10 / 1.15);
  // Untouchable Shadow's too, not Kanmei's Steps'.
  near2(again("R E E"), 9 / 1.35);
  near2(again("E E"), 9 / 1.15);
});

test("Ultimate damage of other slots: Karma's Mantra abilities, Udyr's Awakened lightning and storm; not Udyr's R itself (wiki)", () => {
  // What Malignance's Hatefog is under the target for, and what Axiom Arcanist amps, by the hit's label.
  const run = (champion: string, combo: string) => {
    const r = simulate(data, { champion, level: 13, items: ["Malignance"], runes: ["Axiom Arcanist"], combo, target: dummy });
    const amped = new Set(r.events.filter((e) => e.amps.some((a) => a.source === "Axiom Arcanist")).map((e) => e.label));
    return { fog: r.events.some((e) => e.label === "Hatefog"), amped: [...amped] };
  };
  // Karma: Soulflare and Renewal, in whole; Inner Flame and Focused Resolve aren't.
  assert.deepEqual(run("Karma", "Q W"), { fog: false, amped: [] });
  assert.deepEqual(run("Karma", "R Q"), { fog: true, amped: ["Soulflare (impact)", "Soulflare (field)"] });
  assert.deepEqual(run("Karma", "R W"), { fog: true, amped: ["Focused Resolve", "Focused Resolve (root)"] });
  // Udyr has no ultimate: his R isn't one, nor are the stances' attacks.
  assert.deepEqual(run("Udyr", "R AA AA"), { fog: false, amped: [] });
  assert.deepEqual(run("Udyr", "Q AA AA"), { fog: false, amped: [] });
  // Awakened: the lightning, not the attacks' on-hit damage; the unleashed storm, not the attacks' pulse.
  assert.deepEqual(run("Udyr", "Q Q:awakened AA AA"), { fog: true, amped: ["Awakened Wilding Claw (lightning)"] });
  assert.deepEqual(run("Udyr", "R R:awakened AA"), { fog: true, amped: ["Wingborne Storm", "Wingborne Storm (awakened)"] });
  // The storm of the cast before it stays what it was.
  const storms = simulate(data, { champion: "Udyr", level: 13, runes: ["Axiom Arcanist"], combo: "R R:awakened", target: dummy }).events;
  const [first, awakened] = [...new Set(storms.map((e) => e.castId))];
  assert.ok(storms.every((e) => e.amps.length === (e.castId === awakened ? 1 : 0)) && storms.some((e) => e.castId === first));
});

test("What casting the ultimate sets off, Udyr's Awakened casts do, of any stance, and his R doesn't (wiki)", () => {
  const udyr = (combo: string, item: string) => simulate(data, { champion: "Udyr", level: 13, items: [item], combo, target: dummy });
  // Zeke's Convergence: the storm.
  const storm = (combo: string) => udyr(combo, "Zeke's Convergence").events.filter((e) => e.label === "Frostfire Tempest").length;
  assert.deepEqual([storm("R AA"), storm("Q AA"), storm("R R:awakened AA"), storm("W W:awakened AA")], [0, 0, 5, 5]);
  // Fiendhunter Bolts: the next attacks crit.
  const crits = (combo: string) => bySource(udyr(combo, "Fiendhunter Bolts"), "AA").filter((e) => e.flags.crit).length;
  assert.deepEqual([crits("R AA AA"), crits("E E:awakened AA AA")], [0, 2]);
  // Experimental Hexplate: Overdrive's attack speed, by the time between the attacks after Monk
  // Training's two. W and R give none of their own.
  const gap = (casts: string) => {
    const t = udyr(`${casts} AA AA AA AA`, "Experimental Hexplate").timeline;
    return t.at(-1)!.start - t.at(-2)!.start;
  };
  near2(gap("R"), gap("W"));
  assert.ok(gap("R R:awakened") < gap("R") - 0.05 && gap("W W:awakened") < gap("W") - 0.05);
  // Another champion's is its R's cast, as ever.
  assert.equal(
    simulate(data, { champion: "Garen", level: 13, items: ["Zeke's Convergence"], combo: "R", target: dummy }).events.filter(
      (e) => e.label === "Frostfire Tempest",
    ).length,
    5,
  );
});

test("Spear of Shojin: innate damage grants no stacks; empowered attacks (Garen Q) are amplified", () => {
  const darius = simulate(data, { champion: "Darius", level: 18, items: ["Spear of Shojin"], combo: "AA wait{2s} Q", target: dummy });
  assert.ok(bySource(darius, "Q").every((e) => !e.amps.some((a) => a.source === "Spear of Shojin")));
  const garen = simulate(data, { champion: "Garen", level: 18, items: ["Spear of Shojin"], combo: "E Q AA", target: dummy });
  assert.ok(bySource(garen, "Q").some((e) => e.amps.some((a) => a.source === "Spear of Shojin")));
});

test("Voltaic Cyclosword: Galvanize lands Firmament before the triggering ability, which gets the lethality", () => {
  const r = simulate(data, { champion: "Talon", level: 18, items: ["Voltaic Cyclosword"], combo: "Q", target: { maxHp: 5000, armor: 100, mr: 0 } });
  assert.equal(r.events[0].label, "Firmament");
  const q = bySource(r, "Q")[0];
  assert.ok(q.effectiveResist! < 100 - r.stats.lethality - 1, `effective armor ${q.effectiveResist}`);
});

test("Deathfire Touch: a spell burn has 8 ticks, the last 2 amplified; a burn after expiry starts over", () => {
  const r = simulate(data, { champion: "Ahri", level: 18, runes: ["Deathfire Touch"], combo: "E", target: dummy });
  const ticks = bySource(r, "rune:8992");
  assert.equal(ticks.length, 8);
  assert.equal(ticks.filter((e) => e.label === "Burn (amplified)").length, 2);
});

test("Actualizer: basic ability cooldowns progress 30% faster during the active", () => {
  const qs = (items: string[], combo: string) =>
    simulate(data, { champion: "Ahri", level: 18, items, combo, target: dummy }).timeline.filter((s) => s.step === "Q");
  const [a, b] = qs(["Actualizer"], "item:actualizer Q Q");
  const [c, d] = qs(["Actualizer"], "Q Q");
  assert.ok(Math.abs((b.start - a.start) * 1.3 - (d.start - c.start)) < 0.02, `${b.start - a.start} vs ${d.start - c.start}`);
});

test("Hail of Blades: only basic attacks trigger it (not Ezreal Q)", () => {
  const r = simulate(data, { champion: "Ezreal", level: 18, runes: ["Hail of Blades"], combo: "Q AA AA AA", target: dummy });
  const q = bySource(r, "Q")[0];
  const procs = bySource(r, "rune:9923");
  assert.equal(procs.length, 3);
  assert.ok(procs.every((p) => p.castId !== q.castId));
});

test("Cheap Shot: later hits of the cast that applied the CC trigger it (Malzahar R), its first hit does not", () => {
  const r = simulate(data, { champion: "Malzahar", level: 18, runes: ["Cheap Shot"], combo: "R", target: dummy });
  const shot = bySource(r, "rune:8126");
  assert.equal(shot.length, 1);
  assert.ok(shot[0].time > bySource(r, "R")[0].time);
});

test("Summon Aery: ability damage over time sends her (Malzahar E); persistent proc damage does not", () => {
  assert.ok(bySource(simulate(data, { champion: "Malzahar", level: 18, runes: ["Summon Aery"], combo: "E", target: dummy }), "rune:8214").length >= 1);
});

test("Sudden Impact: a dash during its cooldown does not arm it", () => {
  const r = simulate(data, { champion: "Riven", level: 18, runes: ["Sudden Impact"], combo: "Q wait{8s} E wait{2.5s} AA", target: dummy });
  assert.equal(bySource(r, "rune:8143").length, 1);
});

test("Sudden Impact: leaving a stealth arms it, as a dash does, and not during its cooldown", () => {
  const procs = (champion: string, combo: string, options: Record<string, number> = {}) =>
    bySource(simulate(data, { champion, level: 11, runes: ["Sudden Impact"], options, combo, target: dummy }), "rune:8143").map((e) => +e.time.toFixed(2));
  // Kha'Zix's Void Assault, no dash: the cast that breaks its invisibility deals the bonus damage.
  assert.equal(procs("Khazix", "R Q").length, 1);
  assert.equal(procs("Khazix", "Q").length, 0);
  // Armed for 4s from when the stealth ended: as it ran out, at 1.25s.
  assert.equal(procs("Khazix", "R wait{5s} Q").length, 1);
  assert.equal(procs("Khazix", "R wait{6s} Q").length, 0);
  // The attack out of a camouflage, cast ahead of the fight or in it, and out of Teemo's.
  assert.equal(procs("Twitch", "Q AA AA").length, 1);
  assert.equal(procs("Twitch", "AA AA").length, 0);
  assert.equal(procs("Rengar", "AA R wait{3s} AA").length, 1);
  assert.equal(procs("Teemo", "AA AA", { fromStealth: 1 }).length, 1);
  // A stealth left during the cooldown, 10s from the bonus damage, doesn't arm it: after Leap's.
  assert.equal(procs("Khazix", "E R Q").length, 1);
  assert.equal(procs("Khazix", "E wait{11s} R Q").length, 2);
});

test("Triple Tonic: Elixir of Skill's extra skill point from level 9", () => {
  const ranks = (runes: string[]) =>
    Object.values(simulate(data, { champion: "Ahri", level: 9, runes, combo: "Q", target: dummy }).champion.ranks).reduce((s, x) => s + x, 0);
  assert.equal(ranks(["Triple Tonic"]), ranks([]) + 1);
});

test("Titanic Hydra: the empowered attack replaces Cleave; the cooldown starts when it is used", () => {
  const r = simulate(data, { champion: "Sion", level: 18, items: ["Titanic Hydra"], combo: "item:titanic AA AA", target: dummy });
  assert.deepEqual(
    r.events.filter((e) => e.source === "item:3748").map((e) => e.label),
    ["Titanic Crescent", "Cleave"],
  );
});

test("Sundered Sky + Fiendhunter Bolts: same result in either item order, with the champion crit multiplier", () => {
  const total = (items: string[]) => simulate(data, { champion: "Jhin", level: 18, items, combo: "R AA", target: dummy }).totalDamage;
  assert.ok(Math.abs(total(["Fiendhunter Bolts", "Sundered Sky"]) - total(["Sundered Sky", "Fiendhunter Bolts"])) < 0.01);
});

test("Sundered Sky (practice tool, 16.20): a crit at the attack's multiplier, × 80% with what replaces it (Chomp, Decisive Strike), not Jax's Empower or on-hit effects", () => {
  // Level 1 (the ability measured at rank 1) with the measured links' runes at 0:00, against a dummy
  // without resists. The game shows whole numbers.
  const dealt = (champion: string, items: string[], combo: string, options: Record<string, number>, maxHp = 1000) =>
    simulate(data, {
      champion,
      level: 1,
      skillOrder: champion === "Jax" ? "WQE" : "QWE",
      items,
      runes: ["Absolute Focus", "Gathering Storm", 5005, 5008, 5011],
      options: { gameTime: 0, ...options },
      combo,
      target: { maxHp, armor: 0, mr: 0 },
    }).totalDamage;
  const measured: [string, string[], string, number, Record<string, number>?, number?][] = [
    ["Trundle", [], "Q AA", 96],
    ["Trundle", ["B. F. Sword"], "Q AA", 142],
    ["Trundle", ["Sundered Sky"], "AA", 184],
    ["Trundle", ["Sundered Sky"], "Q AA", 206],
    ["Trundle", ["Sundered Sky", "Recurve Bow"], "AA", 199],
    ["Jax", ["Sundered Sky"], "W AA", 234],
    ["Garen", [], "Q AA", 144],
    ["Garen", ["B. F. Sword"], "Q AA", 204],
    ["Garen", ["Sundered Sky"], "AA", 186],
    // A crit makes Decisive Strike's bonus 14.15% more (the kit's note), on a 2000 health dummy too,
    // and a natural crit (100% crit chance, crit damage 200%) as much as Sundered Sky's.
    ["Garen", ["Sundered Sky"], "Q AA", 266],
    ["Garen", ["Sundered Sky"], "Q AA", 266, {}, 2000],
    ["Garen", ["Sundered Sky", "B. F. Sword"], "Q AA", 349],
    ["Garen", ["Immortal Shieldbow", "The Collector", "Mortal Reminder", "Phantom Dancer"], "AA", 432],
    ["Garen", ["Immortal Shieldbow", "The Collector", "Mortal Reminder", "Phantom Dancer"], "Q AA", 590],
    ["Nasus", ["Sundered Sky"], "Q AA", 231, { stacks: 0 }],
    // Her crits deal no extra damage (multiplier 1), so Sundered Sky's deals 80% of her attack.
    ["Ashe", ["Sundered Sky"], "AA", 85],
  ];
  for (const [champion, items, combo, game, options = {}, maxHp] of measured) {
    const got = dealt(champion, items, combo, options, maxHp);
    assert.ok(Math.abs(got - game) < 0.6, `${champion}, ${items.join(" + ") || "no items"}, ${combo}: ${got} (game: ${game})`);
  }
});

test("Crits on empowered attacks: the attack's part crits (Trundle Q, Renekton W), a canCrit component all of it (Nasus Q); Pick a Card can't crit", () => {
  const run = (champion: string, items: string[], combo: string) => simulate(data, { champion, level: 11, items, combo, target: dummy });
  const sim = (champion: string, items: string[] = []) => new Sim(data, { champion, level: 11, items, combo: [] });
  // A crit adds the attack's 100% AD, not the bonus: Trundle Q (Garen Q too, but for its bug; see the
  // kit), and Renekton W's first strike (wiki).
  for (const [champion, combo] of [
    ["Trundle", "Q AA"],
    ["Renekton", "W AA"],
  ]) {
    const added = run(champion, [], combo + "!").totalDamage - run(champion, [], combo).totalDamage;
    assert.ok(near(added, sim(champion).stats.ad * (sim(champion).stats.critDamage - 1)), `${champion}: ${added}`);
  }
  // Nasus Q's flat damage crits with the attack, not the stacks (the data's CritDamage); Sundered
  // Sky's 80% scales them too. What its crit adds is its line: the Siphoning Strike line keeps its
  // share as it would have been (no crit chance), the stacks their 80%, which it takes away.
  const nasus = sim("Nasus", ["Sundered Sky"]);
  const flat = nasus.evalExpr("Q.dv.BonusDamage", { slot: "Q" });
  const q = run("Nasus", ["Sundered Sky"], "Q AA");
  const line = (label: string) => q.events.find((e) => e.label === label)!.final!;
  assert.ok(near(q.totalDamage, ((flat + nasus.stats.ad) * nasus.stats.critDamage + 150) * 0.8), `${q.totalDamage}`);
  assert.ok(near(line("Siphoning Strike"), flat));
  assert.ok(near(line("Lightshield Strike (crit)"), (flat + nasus.stats.ad) * (nasus.stats.critDamage * 0.8 - 1)));
  assert.ok(near(line("Siphoning Strike (stacks)"), 150 * 0.8));
  // Pick a Card can't crit: Sundered Sky crits the attack after it.
  const tf = run("TwistedFate", ["Sundered Sky"], "W AA AA").events.filter((e) => e.source === "AA" || e.source === "item:6610");
  assert.deepEqual(
    tf.map((e) => [e.label, e.castId === tf[1].castId]),
    [
      ["Attack", false],
      ["Attack", true],
      ["Lightshield Strike (crit)", true],
    ],
  );
  // Yone's magic half crits with Sundered Sky as the physical half does.
  const yone = run("Yone", ["Sundered Sky"], "AA wait{10s} AA").events.filter((e) => e.time > 5);
  assert.deepEqual(
    yone.map((e) => [e.label, e.type]),
    [
      ["Attack", "physical"],
      ["Lightshield Strike (crit)", "physical"],
      ["Azakana sword (magic half)", "magic"],
      ["Lightshield Strike (crit)", "magic"],
    ],
  );
  assert.ok(near(yone[0].raw, yone[2].raw) && near(yone[1].raw, yone[3].raw) && yone[2].flags.crit, `${yone.map((e) => `${e.label} ${e.raw}`)}`);
});

test("A guaranteed crit's line: what it adds beyond the attack's own roll, in the step's crit mode", () => {
  // Jinx with Fiendhunter Bolts (25% crit chance, 200% crit damage) and nothing else, the attack after R.
  const run = (attack: string) => simulate(data, { champion: "Jinx", level: 13, items: ["Fiendhunter Bolts"], combo: `R ${attack}`, target: dummy });
  const sim = new Sim(data, { champion: "Jinx", level: 13, items: ["Fiendhunter Bolts"], combo: [] });
  const { ad, critChance: p, critDamage: m } = sim.stats;
  // The data's 80% is a float (0.800000012).
  const close = (a: number, b: number) => assert.ok(near(a, b), `${a} is not ${b}`);
  const lines = (attack: string) =>
    Object.fromEntries(
      run(attack)
        .events.filter((e) => e.source !== "R")
        .map((e) => [e.label, e.raw]),
    );
  // Expected crits: the attack as its roll has it (its average), the item what the 80% crit adds to
  // that, and 15% true damage on the crit it would have rolled.
  const avg = lines("AA");
  assert.deepEqual(Object.keys(avg), ["Attack (avg. crit)", "Opening Barrage (crit)", "Opening Barrage"]);
  close(avg["Attack (avg. crit)"], ad * (1 + p * (m - 1)));
  close(avg["Opening Barrage (crit)"], ad * (m * (p + (1 - p) * 0.8) - (1 + p * (m - 1))));
  close(avg["Opening Barrage"], p * 0.15 * ad * m);
  // A crit (AA!): the attack would have crit, so the crit adds nothing: only the true damage.
  const crit = lines("AA!");
  assert.deepEqual(Object.keys(crit), ["Attack (crit)", "Opening Barrage"]);
  close(crit["Attack (crit)"], ad * m);
  close(crit["Opening Barrage"], 0.15 * ad * m);
  // No crit (AA?): all of the 80% crit is the item's.
  const none = lines("AA?");
  assert.deepEqual(Object.keys(none), ["Attack", "Opening Barrage (crit)"]);
  close(none["Attack"], ad);
  close(none["Opening Barrage (crit)"], ad * (0.8 * m - 1));
  // Ashe's crits deal no more (multiplier 1): Sundered Sky's takes away, so it has no line.
  const ashe = simulate(data, { champion: "Ashe", level: 11, items: ["Sundered Sky"], combo: "AA", target: dummy }).events;
  assert.deepEqual(
    ashe.map((e) => e.label),
    ["Attack (crit)"],
  );
});

test("Zeri's Burst Fire is an attack for Fiendhunter Bolts: all of its rounds crit, one charge a cast", () => {
  const run = (combo: string) => simulate(data, { champion: "Zeri", level: 13, items: ["Fiendhunter Bolts"], combo, target: dummy });
  const sim = new Sim(data, { champion: "Zeri", level: 13, items: ["Fiendhunter Bolts"], combo: [] });
  const { critChance: p, critDamage: m } = sim.stats;
  const close = (a: number, b: number) => assert.ok(near(a, b), `${a} is not ${b}`);
  const r = run("R Q Q Q Q");
  const casts = [...new Set(r.events.filter((e) => e.source === "Q").map((e) => e.castId))];
  assert.equal(casts.length, 4);
  const of = (castId: number, label: string) => r.events.filter((e) => e.castId === castId && e.label === label);
  // Overcharged: 3 rounds a cast. The first three casts crit, every round, and deal the true damage
  // once, of all of their rounds; the fourth has no charge left.
  for (const [i, castId] of casts.entries()) {
    const rounds = of(castId, "Burst Fire");
    assert.equal(rounds.length, 3);
    const crits = of(castId, "Opening Barrage (crit)");
    assert.equal(crits.length, i < 3 ? 3 : 0, `cast ${i + 1}`);
    if (i === 3) continue;
    const base = rounds[0].raw / (1 + p * (m - 1));
    for (const [k, round] of rounds.entries()) {
      close(round.raw, rounds[0].raw);
      close(crits[k].raw, base * (m * (p + (1 - p) * 0.8) - (1 + p * (m - 1))));
    }
    const barrage = of(castId, "Opening Barrage");
    assert.equal(barrage.length, 1);
    close(barrage[0].raw, p * 0.15 * base * 3 * m);
  }
  // Q?: all of the 80% crit is the item's, on each round.
  const never = run("R Q?").events.filter((e) => e.source === "Q" || e.source === "item:2512");
  assert.deepEqual(
    never.map((e) => e.label),
    ["Burst Fire", "Opening Barrage (crit)", "Burst Fire", "Opening Barrage (crit)", "Burst Fire", "Opening Barrage (crit)"],
  );
  close(never[1].raw, never[0].raw * (0.8 * m - 1));
});

test("Hexoptics C44 amplifies Kraken Slayer's basic damage", () => {
  const r = simulate(data, { champion: "Jinx", level: 18, items: ["Kraken Slayer", "Hexoptics C44"], combo: "AA*3", target: dummy });
  assert.ok(r.events.find((e) => e.label === "Bring It Down")!.amps.some((a) => a.source === "Hexoptics C44"));
});

test("% AP increases add up (Rabadon's + Blackfire Torch while burning)", () => {
  const sim = new Sim(data, { champion: "Brand", level: 18, items: ["Rabadon's Deathcap", "Blackfire Torch"], combo: "E", target: dummy });
  const ap = sim.stats.ap / 1.3;
  sim.setCounter("burn:2503", 1);
  assert.ok(Math.abs(sim.stats.ap - ap * 1.34) < 0.01, `${sim.stats.ap} vs ${ap * 1.34}`);
});

test("Blackfire Torch: +4% AP for each enemy burning, the target and those hit with it", () => {
  const burning = (options: Record<string, number> = {}) => {
    const sim = new Sim(data, { champion: "Brand", level: 18, items: ["Blackfire Torch"], options, combo: "E", target: dummy });
    const ap = sim.stats.ap;
    sim.setCounter("burn:2503", 1);
    return sim.stats.ap / ap;
  };
  near2(burning(), 1.04);
  near2(burning({ "blackfire.targets": 3 }), 1.12);
  // Nothing burns before an ability hits.
  const r = simulate(data, { champion: "Brand", level: 18, items: ["Blackfire Torch"], options: { "blackfire.targets": 5 }, combo: "E Q", target: dummy });
  const [e, q] = [bySource(r, "E")[0], bySource(r, "Q")[0]];
  const plain = simulate(data, { champion: "Brand", level: 18, items: ["Blackfire Torch"], combo: "E Q", target: dummy });
  near2(e.raw, bySource(plain, "E")[0].raw);
  assert.ok(q.raw > bySource(plain, "Q")[0].raw);
});

test("Lethal Tempo: stacks decay one by one after the duration", () => {
  const sim = new Sim(data, { champion: "Jinx", level: 18, runes: ["Lethal Tempo"], combo: "AA*6", target: dummy });
  const attacks: number[] = [];
  sim.run(parseCombo("AA*6"));
  for (const e of sim.events) if (e.source === "AA") attacks.push(e.time);
  // Stacks last from when the attack is launched, its missile's flight before it hits.
  const expiry = attacks.at(-1)! - sim.attackTravel() + 6;
  const asAt = (t: number) => {
    sim.time = t;
    sim.invalidateStats();
    return sim.stats.attackSpeed;
  };
  const [full, one, three] = [asAt(expiry - 0.1), asAt(expiry + 0.1), asAt(expiry + 0.7)];
  assert.ok(full > one && one > three && three > asAt(expiry + 2), `${full} ${one} ${three}`);
});

test("Damage records the combo action that set it off, across separate-cast hits, procs and DoTs", () => {
  const zed = simulate(data, { champion: "Zed", level: 11, combo: "W Q AA*2", target: dummy });
  const [q, shadow] = bySource(zed, "Q");
  assert.notEqual(shadow.castId, q.castId);
  assert.equal(shadow.action, q.castId);
  const attacks = bySource(zed, "AA");
  assert.equal(attacks.length, 2);
  assert.ok(attacks.every((a) => a.action === a.castId));
  const brand = simulate(data, { champion: "Brand", level: 13, items: ["Liandry's Torment"], combo: "E Q", target: dummy });
  const e = bySource(brand, "E")[0];
  const ticks = bySource(brand, "item:6653");
  assert.ok(ticks.length > 1 && ticks.every((t) => t.action === e.castId));
});

test("Iceborn Gauntlet's frost field adds no Electrocute stack; Smolder's execute is part of the hit that executes", () => {
  // W and Q are two hits; Q's Spellblade field doesn't make a third (in game, 16.20).
  const smolder = { champion: "Smolder", level: 11, items: ["Iceborn Gauntlet"], runes: ["Electrocute"], combo: "W Q", target: { preset: "squishy" as const } };
  const iceborn = simulate(data, smolder);
  assert.ok(bySource(iceborn, "item:6662").length > 0);
  assert.equal(bySource(iceborn, "rune:8112").length, 0);
  const r = simulate(data, { ...smolder, level: 9, items: ["Essence Reaver", "Lord Dominik's Regards"], options: { stacks: 225 }, combo: "E Q AA Q" });
  const execute = r.events.find((e) => e.label === "Super Scorcher Breath (execute)")!;
  assert.ok(r.events.some((e) => e.source === "Q" && e.label !== "Super Scorcher Breath (execute)" && e.castId === execute.castId && e.time === execute.time));
});

test("An execute sets off nothing and counts once, for its full value, after the rest of its instant", () => {
  // W slows. Q's hit procs Cheap Shot and its Dragon Practice part lands; then the execute.
  const target = { maxHp: 1500, armor: 50, mr: 50, hpPercent: 24 };
  const smolder = (o = {}) =>
    simulate(data, { champion: "Smolder", level: 11, runes: ["Electrocute", "Cheap Shot"], options: { stacks: 225 }, combo: "W Q AA", target, ...o });
  const r = smolder();
  const execute = r.events.find((e) => e.label === "Super Scorcher Breath (execute)")!;
  const instant = r.events.filter((e) => e.time === execute.time);
  assert.equal(instant.at(-1), execute);
  assert.ok(instant.some((e) => e.label === "Cheap Shot"));
  // 6.5% of max health, also when Q's parts already killed; Collector's smaller one doesn't count on top.
  for (const run of [r, smolder({ target: { ...target, hpPercent: 20 } }), smolder({ items: ["The Collector"] })]) {
    const executes = run.events.filter((e) => e.flags.execute);
    assert.deepEqual(
      executes.map((e) => e.label),
      ["Super Scorcher Breath (execute)"],
    );
    assert.ok(Math.abs(executes[0].final! - 97.5) < 0.01);
  }
  // Only the largest execute counts, whenever it lands: Collector's, on the hit before Q, gives way to
  // Smolder's, and the hits after it find the health it took. Smolder's comes only once Q's hit burns
  // (not on a W landing after Q's cast); either way Collector's execute adds nothing.
  const page = {
    champion: "Smolder",
    level: 15,
    items: ["Essence Reaver", "Voltaic Cyclosword", "Lord Dominik's Regards", "Bastionbreaker"],
    runes: ["Electrocute", "Cheap Shot", "Absolute Focus", "Gathering Storm"],
    options: { stacks: 225 },
    target: { preset: "squishy" as const },
  };
  for (const combo of ["AA W AA Q AA", "AA AA W Q AA"]) {
    const run = simulate(data, { ...page, items: [...page.items, "The Collector"], combo });
    const executes = run.events.filter((e) => e.flags.execute);
    assert.deepEqual(
      executes.map((e) => e.source),
      ["Q"],
      combo,
    );
    assert.ok(executes[0].time >= run.events.find((e) => e.label === "Super Scorcher Breath")!.time, combo);
    run.events.reduce((hp, e) => (assert.ok(Math.abs(e.targetHpBefore! - hp) < 1e-6, combo), e.targetHpAfter!), run.events[0].targetHpBefore!);
    assert.equal(rankItems(data, { ...page, combo }, { candidates: ["The Collector"] }).items[0].itemDamage, 0, combo);
  }
  // Urgot's Mercy on a target he suppresses: no Cheap Shot.
  const urgot = simulate(data, {
    champion: "Urgot",
    level: 11,
    runes: ["Electrocute", "Cheap Shot"],
    combo: "R R:execute",
    target: { preset: "squishy", hpPercent: 20 },
  });
  assert.ok(urgot.events.some((e) => e.label === "Mercy (execute)"));
  assert.equal(bySource(urgot, "rune:8126").length, 0);
});

test("Smolder's Q burn is proc damage: it doesn't keep Liandry's burning, unlike Brand's Blaze", () => {
  const torment = (stacks: number) =>
    bySource(simulate(data, { champion: "Smolder", level: 11, items: ["Liandry's Torment"], options: { stacks }, combo: "Q", target: dummy }), "item:6653");
  const burning = simulate(data, { champion: "Smolder", level: 11, items: ["Liandry's Torment"], options: { stacks: 225 }, combo: "Q", target: dummy });
  assert.ok(burning.events.some((e) => e.label === "Super Scorcher Breath (burn)" && e.flags.proc));
  assert.equal(torment(225).length, torment(125).length);
  // Blaze's ticks refresh Liandry's: it burns past its 3s.
  const brand = simulate(data, { champion: "Brand", level: 11, items: ["Liandry's Torment"], combo: "Q", target: dummy });
  const ticks = bySource(brand, "item:6653");
  assert.ok(ticks[ticks.length - 1].time - ticks[0].time > 3);
});

test("Champion proc damage triggers nothing: Kog'Maw W's on-hit lights no Liandry's, Lux's Illumination is no Electrocute hit", () => {
  const kog = simulate(data, { champion: "KogMaw", level: 11, items: ["Liandry's Torment"], combo: "W AA AA", target: dummy });
  assert.ok(kog.events.some((e) => e.label === "Bio-Arcane Barrage" && e.flags.proc));
  assert.equal(bySource(kog, "item:6653").length, 0);
  // Light Binding, the attack and the detonation are three casts, but only two hits for Electrocute.
  const lux = (combo: string) => bySource(simulate(data, { champion: "Lux", level: 11, runes: ["Electrocute"], combo, target: dummy }), "rune:8112").length;
  assert.equal(lux("Q wait{1s} AA"), 0);
  assert.equal(lux("Q wait{1s} AA E"), 1);
});

test("Teemo's Toxic Shot is proc damage that still triggers Dark Harvest (wiki special case); Warwick's Eternal Hunger doesn't", () => {
  // The attack takes the target from 51% to below 50%: only the on-hit after it can harvest.
  const harvests = (champion: string) =>
    bySource(simulate(data, { champion, level: 11, runes: ["Dark Harvest"], combo: "AA", target: { ...dummy, hpPercent: 51 } }), "rune:8128").length;
  assert.equal(harvests("Teemo"), 1);
  assert.equal(harvests("Warwick"), 0);
});

test("Kalista's Soul-Marked: ability damage, dealt as her next attack goes off and before it lands", () => {
  const r = simulate(data, { champion: "Kalista", level: 11, combo: "AA P AA", target: dummy });
  const i = r.events.findIndex((e) => e.label === "Soul-Marked");
  const attacks = bySource(r, "AA");
  assert.ok(r.events[i].flags.ability);
  assert.equal(r.events[i].source, "W"); // Sentinel's passive, shown under W
  // As the second attack is launched, while its spear flies.
  assert.equal(r.events[i].castId, attacks[1].castId);
  assert.ok(r.events[i].time > attacks[0].time && r.events[i].time < attacks[1].time, `${r.events[i].time} vs attacks at ${attacks.map((a) => a.time)}`);
});

test("Attacks that are also spell damage light Liandry's: Wukong Q's, Kayle E's, Dr. Mundo E's, Galio's Colossal Smash, Diana's third hit", () => {
  const torments = (champion: string, combo: string) =>
    bySource(simulate(data, { champion, level: 11, items: ["Liandry's Torment"], combo, target: dummy }), "item:6653").length;
  assert.equal(torments("MonkeyKing", "AA"), 0);
  assert.ok(torments("MonkeyKing", "Q AA") > 0);
  assert.ok(torments("Kayle", "E AA") > 0);
  assert.ok(torments("DrMundo", "E AA") > 0);
  assert.ok(torments("Galio", "AA") > 0);
  assert.equal(torments("Diana", "AA AA"), 0);
  assert.ok(torments("Diana", "AA AA AA") > 0);
  // Wukong's attack itself is the spell damage (its bonus is proc damage), flagged like Garen Q's strike.
  const wukong = simulate(data, { champion: "MonkeyKing", level: 11, combo: "Q AA", target: dummy });
  const attack = bySource(wukong, "AA")[0];
  assert.deepEqual([attack.flags.attack, attack.flags.ability, attack.flags.slot], [true, true, "Q"]);
  assert.ok(wukong.events.find((e) => e.label === "Crushing Blow")!.flags.proc);
});

test("An ability's passive on-hit shows under that ability: Ekko's Parallel Convergence, Kayle's Starfire Spellblade", () => {
  const ekko = simulate(data, { champion: "Ekko", level: 11, combo: "AA", target: { ...dummy, hpPercent: 25 } });
  const convergence = ekko.events.find((e) => e.label === "Parallel Convergence")!;
  assert.deepEqual([convergence.source, convergence.sourceLabel], ["W", "Parallel Convergence"]);
  const kayle = simulate(data, { champion: "Kayle", level: 11, combo: "AA", target: dummy });
  assert.equal(kayle.events.find((e) => e.label === "Starfire Spellblade")!.source, "E");
});

test("Qiyana: Terrashape's enchantment adds its damage once per Q or E cast, not to R", () => {
  const bonus = (enchanted: number) =>
    simulate(data, { champion: "Qiyana", level: 11, options: { enchanted }, combo: "Q E R", target: { ...dummy, hpPercent: 40 } }).events.filter(
      (e) => e.label === "Terrashape (enchanted)",
    );
  assert.deepEqual(
    bonus(1).map((e) => e.castId === bonus(1)[0].castId),
    [true, false],
  );
  assert.equal(bonus(0).length, 0);
});

test("Kai'Sa: Void Seeker's Plasma stacks deal Caustic Wounds as if applied one by one, rolling over past the burst", () => {
  const plasma = (combo: string) =>
    simulate(data, { champion: "Kaisa", level: 11, combo, target: dummy }).events.filter((e) => e.sourceLabel === "Second Skin");
  const [first, second] = plasma("AA AA").map((e) => e.raw);
  assert.ok(Math.abs(plasma("W")[0].raw - (first + second)) < 1e-6);
  // 4 stacks: the first of W's two stacks bursts, the second starts over.
  assert.deepEqual(
    plasma("AA AA AA AA W")
      .slice(4)
      .map((e) => e.label),
    ["Plasma", "Plasma burst", "Plasma"],
  );
});

test("A ranged attack lands after its missile's flight (attack range / the game's missile speed); a melee one at the end of its windup", () => {
  // Jhin Q (0.25s cast, grenade lands 0.25s later) then AA: the attack only starts after the cast and flies 550 / 2600 s.
  const jhin = new Sim(data, { champion: "Jhin", level: 11, combo: "Q AA", target: dummy });
  const r = jhin.run(parseCombo("Q AA"));
  const [grenade] = bySource(r, "Q");
  const [attack] = bySource(r, "AA");
  assert.ok(grenade.time < attack.time, `grenade ${grenade.time}, attack ${attack.time}`);
  assert.ok(Math.abs(jhin.attackTravel() - 550 / 2600) < 1e-9);
  const step = r.timeline.find((s) => s.step === "AA")!;
  assert.ok(Math.abs(attack.time - (step.end + 550 / 2600)) < 1e-6);
  const garen = new Sim(data, { champion: "Garen", level: 11, combo: "AA", target: dummy });
  assert.equal(garen.attackTravel(), 0);
  // Attacks that hit at once (no missile in the game files) don't fly either.
  assert.equal(new Sim(data, { champion: "Senna", level: 11, combo: "AA", target: dummy }).attackTravel(), 0);
});

test("Jhin reloads after his 4th shot: the 5th waits P.dv.ReloadTime from when the 4th was fired", () => {
  const sim = new Sim(data, { champion: "Jhin", level: 11, combo: "AA*3 AA:4th AA", target: dummy });
  const steps = sim.run(parseCombo("AA*3 AA:4th AA")).timeline;
  assert.ok(Math.abs(steps[4].start - (steps[3].end + 2.5)) < 1e-6, `4th fired at ${steps[3].end}, 5th started at ${steps[4].start}`);
});

test("Jhin's 4th shot is the combo's to name, of his attacks and of Curtain Call's shots: nothing counts them", () => {
  const jhin = (combo: string) => simulate(data, { champion: "Jhin", level: 11, combo, target: dummy });
  const attacks = (combo: string) => bySource(jhin(combo), "AA").map((e) => e.label);
  // Plain attacks never become the 4th, nor reload; the one named is, wherever it comes.
  assert.deepEqual(attacks("AA*6"), Array(6).fill("Attack"));
  const six = jhin("AA*6").timeline;
  near2(six[5].start - six[4].start, six[1].start - six[0].start);
  assert.deepEqual(attacks("AA:4th AA"), ["Attack (crit)", "Attack"]);
  const fourth = jhin("AA:4th AA");
  assert.equal(fourth.events.filter((e) => e.label === "Whisper (4th shot)").length, 1);
  assert.deepEqual(
    fourth.timeline.map((t) => t.step),
    ["AA:4th", "AA"],
  );
  // The variant in any case, as typed; one he hasn't is warned about and runs plain.
  assert.deepEqual(attacks("aa:4TH"), ["Attack (crit)"]);
  assert.deepEqual(jhin("AA:5th").warnings, ['Basic attacks have no variant "5th" (available: 4th)']);
  assert.deepEqual(simulate(data, { champion: "Ahri", level: 11, combo: "AA:4th", target: dummy }).warnings, [
    'Basic attacks have no variant "4th" (available: none)',
  ]);
  // Curtain Call: a shot a step, a second apart after the cast, the 4th the one named.
  const shots = (combo: string) => bySource(jhin(combo), "R").map((e) => [e.label, Math.round((e.time - bySource(jhin(combo), "R")[0].time) * 1000) / 1000]);
  assert.deepEqual(shots("R"), [["Curtain Call", 0]]);
  assert.deepEqual(shots("R R R R:4th"), [
    ["Curtain Call", 0],
    ["Curtain Call", 1],
    ["Curtain Call", 2],
    ["Curtain Call (4th shot)", 3],
  ]);
  const [plain, last] = [bySource(jhin("R"), "R")[0], bySource(jhin("R:4th"), "R")[0]];
  near2(last.raw / plain.raw, 2);
  assert.equal(new Sim(data, { champion: "Jhin", level: 11, combo: [] }).castSetting({ slot: "R" }), null);
  // The 4th ends the ultimate, wherever it comes: the next R is another cast of it, after its cooldown.
  const again = jhin("R R:4th R").timeline;
  assert.ok(again[2].start - again[1].start > 60, `${again[2].start}`);
  const five = jhin("R R R R R").timeline;
  assert.ok(five[4].start - five[3].start > 60, "four shots at most");
});

test("Xerath's Rite of the Arcane is a missile a step, each that hits raising the next ones' damage", () => {
  const xerath = (combo: string, level = 11) => simulate(data, { champion: "Xerath", level, combo, target: dummy });
  const sim = new Sim(data, { champion: "Xerath", level: 11, combo: [] });
  const [base, ramp, shots] = ["R.calc.TooltipTotalDamage", "R.calc.RampDamageCalc", "R.dv.NumberOfShots"].map((e) => sim.evalExpr(e, { slot: "R" }));
  assert.equal(sim.castSetting({ slot: "R" }), null);
  // Fired 0.5s in, then every 0.6s, each landing 0.627s later; free once the last is fired.
  const three = xerath("R R R Q");
  assert.deepEqual(
    bySource(three, "R").map((e) => Math.round(e.time * 1000) / 1000),
    [1.127, 1.727, 2.327],
  );
  near2(three.timeline[3].start, 1.7);
  bySource(three, "R").forEach((e, i) => near2(e.raw, base + i * ramp));
  // One step, one missile; a wait between them doesn't lose the ramp, within the channel.
  assert.equal(bySource(xerath("R"), "R").length, 1);
  near2(bySource(xerath("R wait{3s} R"), "R")[1].raw, base + ramp);
  // As many as its rank has: the next is another channel, after the cooldown, from no ramp.
  const more = xerath(`R*${shots + 1}`);
  assert.ok(more.timeline[shots].start - more.timeline[shots - 1].start > 60);
  near2(bySource(more, "R")[shots].raw, base);
  near2(bySource(more, "R")[shots - 1].raw, base + (shots - 1) * ramp);
  // A missile that misses raises nothing.
  const missed = simulate(data, {
    champion: "Xerath",
    level: 11,
    combo: [
      { type: "ability", slot: "R", miss: true },
      { type: "ability", slot: "R" },
    ],
    target: dummy,
  });
  near2(bySource(missed, "R")[0].raw, base);
});

test("An attack's step takes its champion's variant and number: Graves's pellets that hit", () => {
  const steps = parseCombo("AA:4th AA{2} 3AA:4th{2}! AA{3}*2?");
  assert.deepEqual(steps, [
    { type: "attack", count: 1, variant: "4th" },
    { type: "attack", count: 1, number: 2 },
    { type: "attack", count: 3, variant: "4th", number: 2, crit: true },
    { type: "attack", count: 2, number: 3, crit: false },
  ]);
  assert.equal(formatCombo(steps), "AA:4th AA{2} AA:4th{2}*3! AA{3}*2?");
  assert.throws(() => parseCombo("AA{2s}"), /expected a number like \{2\}/);
  const graves = (combo: string) => simulate(data, { champion: "Graves", level: 11, combo, target: dummy });
  const sim = new Sim(data, { champion: "Graves", level: 11, combo: [] });
  assert.deepEqual(sim.attackSetting(), { kind: "count", value: 4, min: 1, max: 4, unit: "pellets" });
  assert.equal(getKit(data.champions.Graves).options, undefined);
  const [four, two, one] = bySource(graves("AA AA{2} AA{1}"), "AA").map((e) => e.raw);
  const [single, multi] = [sim.evalExpr("P.calc.SingleBulletDamage", { slot: "P" }), sim.evalExpr("P.calc.MultiBulletDamage", { slot: "P" })];
  near2(one, single);
  near2(two, single + multi);
  near2(four, single + 3 * multi);
  // A crit lands 6 pellets only point blank.
  const crit = (combo: string) => bySource(graves(combo), "AA")[0].raw;
  near2(crit("AA!") / crit("AA"), ((1 + sim.evalExpr("P.calc.CritDamageMult", { slot: "P" })) * (single + 5 * multi)) / (single + 3 * multi));
  near2(crit("AA{2}!") / crit("AA{2}"), 1 + sim.evalExpr("P.calc.CritDamageMult", { slot: "P" }));
  // Past what it takes, and where attacks take none.
  assert.deepEqual(graves("AA{9}").warnings, ["Basic attacks take 1 to 4 pellets, so AA{9} takes 4"]);
  assert.deepEqual(simulate(data, { champion: "Ahri", level: 11, combo: "AA{2}", target: dummy }).warnings, ["Basic attacks take no number: AA{2} runs as AA"]);
  assert.equal(formatCombo(clampCombo(parseCombo("AA{9} AA{2} AA"), (st) => sim.stepSetting(st))), "AA{4} AA{2} AA");
  const ahri = new Sim(data, { champion: "Ahri", level: 11, combo: [] });
  assert.equal(formatCombo(clampCombo(parseCombo("AA{2}"), (st) => ahri.stepSetting(st))), "AA");
  // A champion switch keeps what the new one's attacks take.
  const fit = (combo: string, id: string) => formatCombo(fitCombo(parseCombo(combo), getKit(data.champions[id])));
  assert.equal(fit("AA:4th AA{2}*2", "Jhin"), "AA:4th AA*2");
  assert.equal(fit("AA:4th AA{2}*2", "Graves"), "AA AA{2}*2");
  assert.equal(fit("AA:4th AA{2}*2", "Ahri"), "AA AA*2");
});

test("What the player does with one cast is a variant of its step, not a parameter: Olaf's axe, Nocturne's trail, Qiyana's element", () => {
  const run = (champion: string, combo: string) => simulate(data, { champion, level: 11, combo, target: dummy });
  // Olaf picks the axe up by default: Undertow's short cooldown, or its full one.
  const gap = (combo: string) => {
    const [a, b] = run("Olaf", combo).timeline;
    return b.start - a.start;
  };
  const olaf = new Sim(data, { champion: "Olaf", level: 11, combo: [] });
  near2(gap("Q Q"), olaf.evalExpr("Q.dv.MinimumCooldown", { slot: "Q" }));
  near2(gap("Q:nopickup Q"), olaf.evalExpr("Q.cooldown", { slot: "Q" }));
  // Nocturne fights on Duskbringer's trail by default: its AD on the next attack, or not.
  const attack = (combo: string) => bySource(run("Nocturne", combo), "AA")[0].raw;
  assert.ok(attack("Q AA") > attack("Q:offtrail AA") + 1);
  near2(attack("Q:offtrail AA"), attack("AA"));
  // Qiyana's W picks a new element by default, which resets Royal Privilege; the same one doesn't.
  const privilege = (combo: string) => run("Qiyana", combo).events.filter((e) => e.label === "Royal Privilege").length;
  assert.equal(privilege("AA W AA"), 2);
  assert.equal(privilege("AA W:same AA"), 1);
  for (const [id, keys] of [
    ["Olaf", ["self.hpPercent"]],
    ["Qiyana", ["enchanted"]],
  ] as const)
    assert.deepEqual(
      getKit(data.champions[id]).options!.map((o) => o.key),
      keys,
    );
  assert.equal(getKit(data.champions.Nocturne).options, undefined);
});

test("Shaco strikes from behind where the step says so: AA:behind and E:behind, not a parameter; Deceive's attack is then a crit", () => {
  const run = (combo: string, o: Partial<Scenario> = {}) => simulate(data, { champion: "Shaco", level: 11, combo, target: dummy, ...o });
  const sim = new Sim(data, { champion: "Shaco", level: 11, combo: [] });
  const value = (expr: string, slot: "P" | "Q" | "E" = "P") => sim.evalExpr(expr, { slot });
  const labels = (combo: string, o?: Partial<Scenario>) => run(combo, o).events.map((e) => e.label);
  const raw = (combo: string, label: string, o?: Partial<Scenario>) => run(combo, o).events.find((e) => e.label === label)!.raw;
  assert.equal(getKit(data.champions.Shaco).options, undefined);
  // From the front unless the step says: Backstab's bonus on the attack, and on the shiv.
  assert.deepEqual(labels("AA E"), ["Attack", "Two-Shiv Poison"]);
  assert.deepEqual(labels("AA:behind E:behind"), ["Attack", "Backstab", "Two-Shiv Poison", "Two-Shiv Poison (backstab)"]);
  near2(raw("AA:behind", "Backstab"), value("P.calc.BasicAttackDamage"));
  near2(raw("E:behind", "Two-Shiv Poison (backstab)"), value("P.calc.ShivDamage"));
  near2(raw("E:behind", "Two-Shiv Poison (backstab)", { target: { ...dummy, hpPercent: 20 } }), value("P.calc.ShivDamageExecute"));
  // It's the attack's damage: it crits with it, and a repeat of the attack's on-hit effects doesn't deal it again.
  near2(raw("AA:behind!", "Backstab"), value("P.calc.BasicAttackDamage * critDamage"));
  const phantom = run("AA:behind", { items: ["Guinsoo's Rageblade"], options: { "guinsoo.stacks": 6 } }).events.map((e) => e.label);
  assert.deepEqual([phantom.filter((l) => l === "Wrath").length, phantom.filter((l) => l === "Backstab").length], [2, 1]);
  // Deceive's bonus is on the next attack either way; from behind all of it crits for
  // Q.calc.QCritDamageMod, the attack, Deceive's bonus and Backstab's, or in full where a crit was rolled.
  assert.deepEqual(labels("Q AA AA:behind"), ["Attack", "Deceive", "Attack", "Backstab"]);
  const mod = value("Q.calc.QCritDamageMod", "Q");
  assert.ok(mod > 1 && mod < value("critDamage"));
  const behind = run("Q AA:behind").events;
  assert.deepEqual(
    behind.map((e) => [e.label, e.flags.crit]),
    [
      ["Attack (crit)", true],
      ["Deceive", true],
      ["Backstab", true],
    ],
  );
  near2(behind[0].raw, value("ad") * mod);
  near2(behind[1].raw, value("Q.calc.TotalDamage", "Q") * mod);
  near2(behind[2].raw, value("P.calc.BasicAttackDamage") * mod);
  near2(raw("Q AA:behind!", "Deceive"), value("Q.calc.TotalDamage * critDamage", "Q"));
  near2(raw("Q AA:behind?", "Deceive"), value("Q.calc.TotalDamage", "Q") * mod);
  // A champion switch keeps the variants the new one has.
  const fit = (combo: string, id: string) => formatCombo(fitCombo(parseCombo(combo), getKit(data.champions[id])));
  assert.equal(fit("Q AA:behind E:behind", "Shaco"), "Q AA:behind E:behind");
  assert.equal(fit("Q AA:behind E:behind W:placed", "Ahri"), "Q AA E W");
});

test("Shaco's clone applies the on-hit effects of its own copies of his items, for its 60%, as in the practice tool (16.24)", () => {
  // Level 11 on a dummy without resistances, which the clone's hits leave at full health.
  const full = { maxHp: 1e7, armor: 0, mr: 0 };
  const run = (combo: string, o: Partial<Scenario> = {}) => simulate(data, { champion: "Shaco", level: 11, combo, target: full, ...o });
  // What each of the clone's attacks deals in all, with what it applies on-hit, as the dummy shows it.
  const clone = (r: ReturnType<typeof simulate>) =>
    r.events.filter((e) => e.label === "Clone attack").map((a) => Math.round(r.events.filter((e) => e.hitId === a.hitId).reduce((s, e) => s + e.raw, 0)));
  const of = (r: ReturnType<typeof simulate>, label: string) => r.events.filter((e) => e.label === label);
  const sim = new Sim(data, { champion: "Shaco", level: 11, combo: [] });
  // By itself, 54: 60% of his attack damage. From behind 71, with 60% of Backstab's bonus.
  assert.deepEqual(clone(run("R{1s}")), [54]);
  assert.deepEqual(clone(run("R:behind{1s}")), [71]);
  near2(run("R:behind{1s}").events[0].raw, sim.evalExpr("(ad + P.calc.BasicAttackDamage) * R.dv.CloneAADamagePercent", { slot: "R" }));
  assert.deepEqual(
    run("R:behind").events.map((e) => e.label),
    run("R").events.map((e) => e.label),
  );
  // Wit's End's 45 on-hit, 27 from the clone: its share of an effect that doesn't go by attack damage too.
  assert.equal(Math.round(of(run("R{1s}", { items: ["Wit's End"] }), "Fray")[0].raw), 27);
  // Sheen: the clone's first attack 107, with a Spellblade of its own (60% of his base AD), while
  // Shaco's attack has his; the clone's isn't readied again.
  const sheen = run("R{2s} AA", { items: ["Sheen"] });
  assert.deepEqual(clone(sheen), [107, 54]);
  const [his, its] = of(sheen, "Spellblade");
  near2(his.raw, sim.evalExpr("baseAd", { slot: "P" }));
  near2(its.raw, his.raw * sim.evalExpr("R.dv.CloneAADamagePercent", { slot: "R" }));
  assert.equal(his.hitId, bySource(sheen, "AA")[0].hitId);
  // Its Spellblade is the one Shaco has as the clone is made: none while his is on cooldown.
  assert.equal(of(run("E AA R{2s}", { items: ["Sheen"] }), "Spellblade").length, 1);
  // Kraken Slayer: the clone's third attack 180, by a count of its own from none, whatever Shaco's is.
  const kraken = (combo: string) => run(combo, { items: ["Kraken Slayer"] });
  assert.deepEqual(clone(kraken("R{3.5s}")), [81, 81, 180, 81]);
  const both = kraken("AA AA R{3.5s} AA");
  assert.deepEqual(clone(both), [81, 81, 180, 81]);
  assert.deepEqual(
    of(both, "Bring It Down").map((e) => e.hitId === bySource(both, "AA")[2].hitId),
    [true, false],
  );
  // Voltaic Cyclosword: the clone is made with Shaco's Energize, and its first attack fires it by itself.
  const firmament = (combo: string, options?: Record<string, number>) => of(run(combo, { items: ["Voltaic Cyclosword"], options }), "Firmament").length;
  assert.deepEqual([firmament("R{2s}"), firmament("R{2s} AA"), firmament("AA R{2s}"), firmament("R{2s}", { "energized.ready": 0 })], [1, 2, 1, 0]);
  // Electrocute: the clone's attacks count toward its three once a hit of Shaco's own has begun them, each for one.
  const strikes = (combo: string) => of(run(combo, { runes: ["Electrocute"] }), "Strike").length;
  assert.deepEqual([strikes("R{4s}"), strikes("AA R{3s}"), strikes("AA")], [0, 1, 0]);
  // No on-attack effects (Guinsoo's stacks), and none of his runes' on-hit effects (Grasp of the Undying).
  assert.equal(of(run("R{12s}", { items: ["Guinsoo's Rageblade"] }), "Wrath").length, clone(run("R{12s}", { items: ["Guinsoo's Rageblade"] })).length);
  assert.equal(of(run("R{4s}", { runes: ["Grasp of the Undying"], options: { "grasp.charged": 1 } }), "Grasp of the Undying").length, 0);
});

test("What was placed before the combo is a step and no cast: Shaco's boxes and Heimerdinger's turrets, as many as there are steps", () => {
  const run = (champion: string, combo: string, o: Partial<Scenario> = {}) => simulate(data, { champion, level: 11, combo, target: dummy, ...o });
  const count = (r: ReturnType<typeof simulate>, label: string) => r.events.filter((e) => e.label === label).length;
  // Three boxes fire together from the start: no cast time, no cooldown between them, no arming.
  const boxes = run("Shaco", "W:placed W:placed W:placed");
  assert.equal(count(boxes, "Jack In The Box"), 18);
  assert.deepEqual(
    boxes.timeline.map((t) => [t.step, t.start, t.end]),
    [
      ["W:placed", 0, 0],
      ["W:placed", 0, 0],
      ["W:placed", 0, 0],
    ],
  );
  assert.deepEqual(
    boxes.events.slice(0, 3).map((e) => e.time),
    [0, 0, 0],
  );
  assert.deepEqual(
    boxes.notes.filter((n) => n.startsWith("Waited")),
    [],
  );
  assert.deepEqual(boxes.warnings, []);
  // Each for its own seconds, and a box cast now beside them: after its cast time and its arming, its cooldown its own.
  assert.equal(count(run("Shaco", "W:placed{1s} W:placed{5s}"), "Jack In The Box"), 3 + 10);
  const cast = run("Shaco", "W W:placed W:placed");
  near2(cast.timeline[1].start, cast.timeline[0].end);
  near2(bySource(cast, "W").filter((e) => e.castId === cast.events.find((x) => x.sourceLabel === "Jack In The Box")!.castId)[0].time, 0.25 + 2);
  assert.deepEqual(
    cast.notes.filter((n) => n.startsWith("Waited")),
    [],
  );
  // No item or rune takes it for a cast (Spellblade), and it doesn't end a stealth (Umbral Glaive's Nightstalker).
  const blade = (combo: string) => count(run("Shaco", combo, { items: ["Lich Bane"] }), "Spellblade");
  assert.deepEqual([blade("W:placed AA"), blade("W AA")], [0, 1]);
  const glaive = `item:${findItem(data, "Umbral Glaive").id}`;
  const stalker = (combo: string) => bySource(run("Shaco", combo, { items: ["Umbral Glaive"] }), glaive).length;
  assert.deepEqual([stalker("Q W:placed wait{1s} AA"), stalker("Q wait{0.5s} E wait{1s} AA")], [1, 0]);
  // Heimerdinger's turrets standing already: they shoot at once, take no Turret Kit (the three he has
  // are there for those he places), and their beams are charged.
  const turrets = run("Heimerdinger", "Q:placed Q:placed Q:placed Q Q Q");
  assert.equal(turrets.timeline[2].end, 0);
  assert.ok(turrets.timeline[5].start < 3, "Q's own cooldown between the casts, no Turret Kit's");
  const beams = turrets.events.filter((e) => e.label === "H-28 G Evolution Turret (beam)");
  assert.deepEqual(
    beams.map((e) => [e.time, e.sourceLabel]),
    Array(3).fill([0.25, "H-28 G Evolution Turret (beam)"]),
  );
  assert.equal(turrets.events.find((e) => e.label === "Turret shot")!.time, 0);
  assert.equal(turrets.events.find((e) => e.label === "Turret shot")!.sourceLabel, "H-28 G Evolution Turret (placed)");
  assert.equal(count(run("Heimerdinger", "Q"), "H-28 G Evolution Turret (beam)"), 0);
});

test("Heimerdinger's UPGRADE!!! is a step that upgrades the next Q, W or E, cast under its own name, its damage ultimate damage", () => {
  const run = (combo: string, o: Partial<Scenario> = {}) => simulate(data, { champion: "Heimerdinger", level: 11, combo, target: dummy, ...o });
  const sources = (combo: string) => [...new Set(run(combo).events.map((e) => e.sourceLabel))];
  // By itself it deals nothing; the ability after it is the upgraded one, and the one after that isn't.
  assert.deepEqual(run("R").events, []);
  assert.deepEqual(sources("R Q{0s} Q{0s}"), ["H-28Q Apex Turret", "H-28 G Evolution Turret"]);
  assert.deepEqual(sources("R W W"), ["Hextech Rocket Swarm", "Hextech Micro-Rockets"]);
  assert.deepEqual(sources("R E"), ["CH-3X Lightning Grenade"]);
  assert.deepEqual(
    run("R W E").timeline.map((t) => t.step),
    ["R", "W:upgraded", "E"],
  );
  // Its cooldown starts with the upgraded cast, and that cast is the one Spellblade takes (wiki).
  const again = run("R wait{5s} E R").timeline;
  near2(again[3].start - again[2].start, new Sim(data, { champion: "Heimerdinger", level: 11, combo: [] }).evalExpr("R.cooldown", { slot: "R" }));
  const blade = (combo: string) => run(combo, { items: ["Lich Bane"] }).events.filter((e) => e.label === "Spellblade").length;
  assert.deepEqual([blade("R AA"), blade("R E AA")], [0, 1]);
  // The Apex Turret takes no Turret Kit: after his three turrets it's placed at once, a fourth turret isn't.
  const wait = (combo: string) => run(combo).notes.filter((n) => /^Waited 1\d\./.test(n)).length;
  assert.deepEqual([wait("Q Q Q R Q"), wait("Q Q Q Q")], [0, 1]);
  // Ultimate damage (wiki: Malignance and Axiom Arcanist name the three): the upgraded abilities', not the others'.
  const ult = (combo: string) => {
    const r = run(combo, { level: 13, items: ["Malignance"], runes: ["Axiom Arcanist"] });
    const amped = new Set(r.events.filter((e) => e.amps.some((a) => a.source === "Axiom Arcanist")).map((e) => e.label));
    return { fog: r.events.some((e) => e.label === "Hatefog"), amped: [...amped] };
  };
  assert.deepEqual(ult("Q W E"), { fog: false, amped: [] });
  assert.deepEqual(ult("R Q"), { fog: true, amped: ["Apex Turret shot", "H-28Q Apex Turret (beam)"] });
  assert.deepEqual(ult("R W"), { fog: true, amped: ["Rocket Swarm", "Rocket Swarm (2nd-5th)", "Rocket Swarm (6th+)"] });
  assert.deepEqual(ult("R E"), { fog: true, amped: ["Lightning Grenade"] });
});

test("Heimerdinger's rockets are counted, all by default, and his turrets' beams fire at full charge: by time, rockets, a grenade, the Apex Turret's attacks, and by nothing while they fire", () => {
  const run = (combo: string, o: Partial<Scenario> = {}) => simulate(data, { champion: "Heimerdinger", level: 11, combo, target: dummy, ...o });
  const labels = (combo: string, source: string) =>
    run(combo)
      .events.filter((e) => e.sourceLabel === source)
      .map((e) => e.label);
  const setting = (variant?: string) => new Sim(data, { champion: "Heimerdinger", level: 11, combo: [] }).castSetting({ slot: "W", variant });
  // The rockets that hit: the first in full, the rest reduced; of Rocket Swarm's 20, those past the fifth halved.
  assert.deepEqual(setting(), { kind: "count", value: 5, min: 1, max: 5, unit: "rockets" });
  assert.deepEqual(setting("upgraded"), { kind: "count", value: 20, min: 1, max: 20, unit: "rockets" });
  const rockets = (combo: string) => labels(combo, "Hextech Micro-Rockets");
  assert.deepEqual(rockets("W{1}"), ["Micro-Rocket"]);
  assert.deepEqual(rockets("W{3}"), ["Micro-Rocket", "Micro-Rocket (extra)", "Micro-Rocket (extra)"]);
  assert.equal(rockets("W").length, 5);
  const swarm = (combo: string) => {
    const hits = labels(combo, "Hextech Rocket Swarm");
    return ["Rocket Swarm", "Rocket Swarm (2nd-5th)", "Rocket Swarm (6th+)"].map((l) => hits.filter((x) => x === l).length);
  };
  assert.deepEqual(
    [swarm("R W"), swarm("R W{7}"), swarm("R W{2}")],
    [
      [1, 4, 15],
      [1, 4, 2],
      [1, 1, 0],
    ],
  );
  // A beam: a grenade's full charge, five rockets' 20% each, and not four's.
  // It shows under its turret's name with (beam), a source of its own beside the turret's shots.
  const beams = (combo: string, o?: Partial<Scenario>) => run(combo, o).events.filter((e) => e.label.endsWith(" (beam)"));
  assert.deepEqual([beams("Q E").length, beams("Q W").length, beams("Q W{4}").length, beams("Q Q E wait{0.7s} W").length], [1, 1, 0, 4]);
  assert.ok(beams("Q Q E wait{0.7s} W").every((e) => e.sourceLabel === "H-28 G Evolution Turret (beam)" && e.label === e.sourceLabel && e.source === "Q"));
  // A turret firing its beam takes no charge for 43 frames (measured): W and E right after each other
  // are one beam from it, and two with a wait between them. What lands after those frames charges
  // it: the last two of five rockets here, so that three more are a beam and two aren't.
  assert.deepEqual([beams("Q E W").length, beams("Q W E").length, beams("Q Q E W").length], [1, 1, 2]);
  assert.deepEqual([beams("Q E wait{0.7s} W").length, beams("Q W wait{0.7s} E").length], [2, 2]);
  const rocketsLate = run("Q E wait{0.5s} W").events.filter((e) => e.sourceLabel === "Hextech Micro-Rockets");
  assert.deepEqual(
    rocketsLate.map((e) => e.time > beams("Q E")[0].time - 0.25 + 43 / 60),
    [false, false, false, true, true],
  );
  assert.deepEqual(
    ["Q{12s} E wait{0.5s} W", "Q{12s} E wait{0.5s} W wait{7s} W{2}", "Q{12s} E wait{0.5s} W wait{7s} W{3}"].map((c) => beams(c).length),
    [1, 1, 2],
  );
  // A placed turret fires at once: a grenade right away is lost on it, and one a moment later isn't.
  assert.deepEqual([beams("Q:placed E").length, beams("Q:placed wait{0.3s} E").length], [1, 2]);
  // The upgraded abilities charge turrets as the basic ones do: the Lightning Grenade in full, and
  // Rocket Swarm's rockets 20% each, every five a full charge. It's one beam all the same: its 20
  // land over 35 frames (measured), those after the first five as the turret fires for its 43, and
  // leave it nothing (four more later aren't a beam, five are). A turret that fired before them
  // takes those after its frames: a second beam from a placed one, and from one a grenade just hit
  // only with a wait.
  assert.deepEqual([beams("Q R W").length, beams("Q R W{4}").length, beams("Q R E").length], [1, 0, 1]);
  const swarmed = run("Q R W").events.filter((e) => e.sourceLabel === "Hextech Rocket Swarm");
  near2(beams("Q R W")[0].time, swarmed[4].time + 0.25);
  near2(swarmed[19].time - swarmed[0].time, 35 / 60);
  assert.deepEqual([beams("Q E R W").length, beams("Q E wait{0.3s} R W").length], [1, 2]);
  assert.deepEqual([beams("Q{12s} R W wait{7s} W{4}").length, beams("Q{12s} R W wait{7s} W").length, beams("Q:placed R W").length], [1, 2, 2]);
  // By itself a turret is charged in Q.calc.BeamCooldown seconds: the last fifth of it comes with time.
  const sim = new Sim(data, { champion: "Heimerdinger", level: 11, combo: [] });
  const full = sim.evalExpr("Q.calc.BeamCooldown", { slot: "Q" });
  assert.equal(full, 90);
  assert.equal(beams("Q{30s}").length, 0);
  const [late] = beams("Q{30s} W{4}");
  const lastRocket = run("Q{30s} W{4}")
    .events.filter((e) => e.label === "Micro-Rocket (extra)")
    .at(-1)!.time;
  near2(late.time, 0.25 + 0.2 * full + 0.25);
  assert.ok(late.time > lastRocket + 15);
  // Ability haste charges it sooner.
  assert.ok(beams("Q{30s} W{4}", { items: ["Cosmic Drive"] })[0].time < late.time - 1);
  // The Apex Turret: 12.5% a second and 20% an attack, so one beam in its default stay and two in its 8s; a grenade charges it too.
  assert.deepEqual([beams("R Q").length, beams("R Q{8s}").length, beams("R Q E").length], [1, 2, 2]);
  assert.ok(beams("R Q").every((e) => e.sourceLabel === "H-28Q Apex Turret (beam)" && e.label === e.sourceLabel && /heimerdinger_q2/.test(e.icon ?? "")));
  // A turret the target has left fires no beam at it.
  assert.deepEqual([beams("Q wait{6s} E").length, beams("Q{10s} wait{6s} E").length], [0, 1]);
});

test("Smolder's Achooo! counts the hits whose explosions catch the target: its own by default, each explosion 75% of the one before", () => {
  const run = (combo: string, stacks = 125) => simulate(data, { champion: "Smolder", level: 11, options: { stacks }, combo, target: dummy });
  const sim = new Sim(data, { champion: "Smolder", level: 11, combo: [] });
  assert.deepEqual(sim.castSetting({ slot: "W" }), { kind: "count", value: 1, min: 1, max: 5, unit: "hits" });
  const parts = (combo: string, stacks?: number) => {
    const events = run(combo, stacks).events;
    return ["Achooo!", "Achooo! (explosion)", "Achooo! (Dragon Practice)"].map((l) => events.filter((e) => e.label === l).map((e) => e.raw));
  };
  const penalty = sim.evalExpr("W.dv.ExplosionDamageMultihitPenalty", { slot: "W" });
  const [explosion, practice] = [sim.evalExpr("W.calc.ExplosionDamage", { slot: "W" }), sim.evalExpr("P.calc.Passive_WDamageIncrease", { slot: "P" })];
  assert.deepEqual(parts("W{1}"), parts("W"));
  const [glob, explosions, bonus] = parts("W{3}");
  assert.equal(glob.length, 1);
  assert.equal(explosions.length, 3);
  explosions.forEach((x, k) => near2(x, explosion * penalty ** k));
  bonus.forEach((x, k) => near2(x, practice * penalty ** k));
  assert.equal(bonus.length, 3);
  // Without stacks the explosions have no Dragon Practice damage; five champions at most.
  assert.deepEqual(
    parts("W{2}", 0).map((x) => x.length),
    [1, 2, 0],
  );
  assert.deepEqual(run("W{9}").warnings, ["Achooo! takes 1 to 5 hits, so W{9} takes 5"]);
  // They land together, with the glob.
  assert.equal(new Set(run("W{3}").events.map((e) => e.time)).size, 1);
});

test("What kit buffs add to an attack is decided at launch: a cast while it flies empowers the next one (Vayne Q, Kog'Maw W)", () => {
  const vayne = simulate(data, { champion: "Vayne", level: 11, combo: "AA Q AA", target: dummy });
  const tumble = bySource(vayne, "Q").filter((e) => e.label === "Tumble");
  assert.equal(tumble.length, 1);
  assert.equal(tumble[0].castId, bySource(vayne, "AA")[1].castId);
  const kog = simulate(data, { champion: "KogMaw", level: 11, combo: "AA W AA", target: dummy });
  const [first, second] = bySource(kog, "AA");
  const barrage = kog.events.filter((e) => e.label === "Bio-Arcane Barrage");
  assert.ok(barrage.every((e) => e.castId !== first.castId) && barrage.some((e) => e.castId === second.castId));
});

test("On-attack effects trigger at launch (Lucian's double shot), on-hit ones as it hits (Spellblade, granted as a cast starts)", () => {
  // Each ability grants its own second shot, though the next cast comes while the first attack flies.
  const lucian = simulate(data, { champion: "Lucian", level: 11, combo: "Q AA W AA", target: dummy });
  assert.equal(lucian.events.filter((e) => e.label === "Lightslinger (2nd shot)").length, 2);
  // Sheen's Spellblade, granted by W while the attack flies, is used by that attack (on-hit, wiki).
  const ezreal = simulate(data, { champion: "Ezreal", level: 11, items: ["Sheen"], combo: "AA W", target: dummy });
  const blade = ezreal.events.find((e) => e.label === "Spellblade")!;
  assert.equal(blade.castId, bySource(ezreal, "AA")[0].castId);
});

const timelineOf = (champion: string, combo: string) => new Sim(data, { champion, level: 11, combo, target: dummy }).run(parseCombo(combo)).timeline;

test("An attack reset doesn't end an attack lockout: the attack an ability empowers waits like any other (Fizz Q W AA)", () => {
  // W is cast during Urchin Strike's dash, and its attack waits for the dash to end.
  const [, w, aa] = timelineOf("Fizz", "Q W AA");
  assert.ok(w.start < 1e-9);
  assert.ok(Math.abs(aa.start - 0.35) < 1e-9);
});

test("A cast lockout holds only the abilities it lists, not attacks (Fizz Q: E; Aurora R: all of them, after her leap)", () => {
  assert.ok(Math.abs(timelineOf("Fizz", "Q E")[1].start - 0.5) < 1e-9);
  assert.ok(timelineOf("Fizz", "Q W")[1].start < 1e-9);
  assert.ok(Math.abs(timelineOf("Aurora", "R Q")[1].start - 0.9) < 1e-9);
  assert.ok(Math.abs(timelineOf("Aurora", "R AA")[1].start - 0.4) < 1e-9);
});

test("The target stands at your attack range unless the distance option places it: missiles fly there, at most their range, and range gained later leaves it (Twitch R); a melee form's attacks don't fly (Nidalee's cougar)", () => {
  const lands = (champion: string, combo: string, options = {}) =>
    bySource(simulate(data, { champion, level: 11, combo, options, target: dummy }), "Q")[0].time;
  const ezreal = new Sim(data, { champion: "Ezreal", level: 11, combo: "Q", target: dummy });
  const speed = ezreal.evalExpr("Q.missileSpeed", { slot: "Q" });
  assert.equal(ezreal.distance, 550);
  assert.ok(Math.abs(lands("Ezreal", "Q", { distance: 1000 }) - lands("Ezreal", "Q") - 450 / speed) < 1e-9);
  // Jhin Q reaches 550: no further.
  assert.ok(Math.abs(lands("Jhin", "Q", { distance: 1000 }) - lands("Jhin", "Q")) < 1e-9);
  const flight = (combo: string, champion = "Twitch", options = {}) => {
    const r = simulate(data, { champion, level: 11, combo, options, target: dummy });
    return bySource(r, "AA")[0].time - r.timeline.find((s) => s.step === "AA")!.end;
  };
  assert.ok(flight("AA") > 0);
  assert.ok(Math.abs(flight("R AA") - flight("AA")) < 1e-9);
  // Out of attack range, attacks fly from it.
  assert.ok(Math.abs(flight("AA", "Jhin", { distance: 2000 }) - flight("AA", "Jhin")) < 1e-9);
  assert.ok(flight("AA", "Nidalee") > 0);
  assert.equal(flight("R AA", "Nidalee"), 0);
});

test("What each option is unless set (Sim.optDefault): the kit's and the effects' own defaults and, for the distance, your attack range, whatever the scenario sets", () => {
  const vex = (options = {}) => new Sim(data, { champion: "Vex", level: 11, items: ["Malignance"], combo: [], options, target: dummy });
  const plain = vex();
  assert.deepEqual(plain.optDefault, { doom: 1, "malignance.stay": 1.5, distance: 550 });
  assert.deepEqual(plain.opt, plain.optDefault);
  const set = vex({ doom: 0, "malignance.stay": 3, distance: 300 });
  assert.deepEqual(set.opt, { doom: 0, "malignance.stay": 3, distance: 300 });
  assert.deepEqual(set.optDefault, plain.optDefault);
  // The range is the champion's own: Zed's, placed at Vex's.
  assert.equal(new Sim(data, { champion: "Zed", level: 11, combo: [], options: { distance: 550 }, target: dummy }).optDefault.distance, 125);
});

test("Kalista: Rend counts the spears that land during its cast; those still flying when it goes off are ripped out as they land", () => {
  const rend = (combo: string, distance?: number) =>
    bySource(simulate(data, { champion: "Kalista", level: 11, combo, ...(distance ? { options: { distance } } : {}), target: dummy }), "E");
  const sim = new Sim(data, { champion: "Kalista", level: 11, combo: [], target: dummy });
  const [one] = rend("AA E");
  assert.ok(Math.abs(one.raw - sim.evalExpr("E.calc.NormalDamage", { slot: "E" })) < 1e-9);
  // From 1100 units the second spear is still flying when Rend goes off: the same damage, part later.
  // From 1100 units Pierce is still flying when Rend goes off: the same damage, part later.
  const flying = rend("AA Q E", 1100);
  const total = (hits: ReturnType<typeof rend>) => hits.reduce((s, e) => s + e.raw, 0);
  assert.equal(flying.length, 2);
  assert.ok(flying[1].time > flying[0].time);
  assert.ok(Math.abs(total(flying) - total(rend("AA Q wait{1s} E", 1100))) < 1e-9);
  // From 600 units Pierce lands as Rend goes off (0.25s): in the target, counted once.
  assert.equal(rend("Q E", 600).length, 1);
  // Without spears it does nothing, slows neither: no Cheap Shot on the attack.
  const bare = simulate(data, { champion: "Kalista", level: 11, runes: ["Cheap Shot"], combo: "E AA", target: dummy });
  assert.deepEqual(
    bare.events.map((e) => e.label),
    ["Attack"],
  );
});

test("Vex R is two parts: the recast dashes to the target once the shadow lands", () => {
  const r = simulate(data, { champion: "Vex", level: 11, combo: "R R", target: dummy });
  const sim = new Sim(data, { champion: "Vex", level: 11, combo: [], target: dummy });
  const [surge, dash] = bySource(r, "R");
  assert.ok(Math.abs(r.timeline[1].start - surge.time) < 1e-9);
  assert.ok(Math.abs(dash.time - surge.time - sim.distance / 2200) < 1e-9);
  assert.equal(bySource(simulate(data, { champion: "Vex", level: 11, combo: "R", target: dummy }), "R").length, 1);
});

test("Xayah: Bladecaller recalls feathers still flying once they land (Q E), each after the last", () => {
  const r = simulate(data, { champion: "Xayah", level: 11, combo: "Q E", target: dummy });
  const [d1, d2] = bySource(r, "Q");
  const [f1, f2] = bySource(r, "E");
  assert.equal(bySource(r, "E").length, 2);
  assert.ok(f1.time > d1.time && f2.time > d2.time && f2.raw < f1.raw);
  // A Clean Cuts attack still flying counts too.
  assert.equal(bySource(simulate(data, { champion: "Xayah", level: 11, combo: "W AA AA E", target: dummy }), "E").length, 2);
});

test("Zed: Death Mark lands as R's dash ends, so a shuriken landing during the dash isn't stored; the recast only swaps", () => {
  const pop = (combo: string) => simulate(data, { champion: "Zed", level: 11, combo, target: dummy }).events.find((e) => e.label === "Death Mark (pop)")!;
  const base = new Sim(data, { champion: "Zed", level: 11, combo: [], target: dummy }).evalExpr("R.calc.RCalculatedDamage", { slot: "R" });
  assert.ok(Math.abs(pop("Q R").raw - base) < 1e-9);
  assert.ok(pop("R Q").raw > base);
  // The recast swaps with the Shadow: at once, and the mark keeps what it stored.
  const [, recast] = timelineOf("Zed", "R R Q");
  assert.ok(recast.end - recast.start < 1e-9);
  assert.ok(Math.abs(pop("R R Q").raw - pop("R Q").raw) < 1e-9);
});

test("Voltaic Cyclosword's Firmament lands before the attack or ability that fires it (wiki)", () => {
  const order = (combo: string) =>
    simulate(data, { champion: "Talon", level: 11, items: ["Voltaic Cyclosword"], combo, target: dummy })
      .events.slice(0, 2)
      .map((e) => e.source);
  assert.deepEqual(order("AA"), ["item:6699", "AA"]);
  assert.deepEqual(order("Q"), ["item:6699", "Q"]);
});

test("On-hit effects applied again (Dusk and Dawn, Guinsoo's Phantom Hit) take the buffs active as the attack lands: Yunara AA Q AA", () => {
  const r = simulate(data, { champion: "Yunara", level: 11, items: ["Dusk and Dawn"], combo: "AA Q AA", target: dummy });
  const first = bySource(r, "AA")[0].castId;
  // Q, cast while the first attack flies, isn't part of it, but Spellblade's second on-hit pass gets it.
  const active = r.events.filter((e) => e.label === "Cultivation of Spirit (active)");
  assert.equal(active.filter((e) => e.castId === first).length, 1);
  assert.ok(r.events.some((e) => e.label === "Spellblade" && e.castId === first));
});

test("A cast's hits landing together come first, then their on-hits and procs: Smolder Q, its Dragon Practice bonus, then Spellblade", () => {
  const at = (r: ReturnType<typeof simulate>, slot: string) => r.events.filter((e) => e.time === bySource(r, slot)[0].time).map((e) => e.label);
  const q = simulate(data, { champion: "Smolder", level: 11, items: ["Essence Reaver"], combo: "Q", target: dummy });
  assert.deepEqual(at(q, "Q"), ["Super Scorcher Breath", "Super Scorcher Breath (Dragon Practice)", "Spellblade"]);
  const w = simulate(data, { champion: "Smolder", level: 11, items: ["Luden's Echo"], combo: "W", target: dummy });
  assert.deepEqual(at(w, "W"), ["Achooo!", "Achooo! (explosion)", "Achooo! (Dragon Practice)", "Echo"]);
  // An empowered attack's parts (the attack's normal damage recorded out of the first) and its
  // items' on-hits land before what they set off.
  const nasus = simulate(data, { champion: "Nasus", level: 11, items: ["Luden's Echo", "Lich Bane"], combo: "Q AA", target: dummy });
  assert.deepEqual(at(nasus, "Q"), ["Siphoning Strike", "Attack", "Siphoning Strike (stacks)", "Spellblade", "Echo"]);
});

test('Hit labels name the hit on their own: an ability part is "Ability (part)", never a bare Execute or Bleed', () => {
  const bare = /^(Execute|Bleed|Burn|Poison|Venom|Curse|Spin|Lightning|Stored damage|Wake-up bonus|Crit bonus)( \(.*\))?$/;
  const bad = new Set<string>();
  for (const id of curatedChampionIds()) {
    const kit = getKit(data.champions[id]);
    const steps = Object.entries(kit.abilities).flatMap(([slot, a]) => [slot, ...Object.keys(a?.variants ?? {}).map((v) => `${slot}:${v}`)]);
    const options = Object.fromEntries((kit.options ?? []).map((o) => [o.key, o.max ?? o.default]));
    const r = simulate(data, {
      champion: id,
      level: 18,
      options,
      combo: `${steps.map((s) => `${s} AA`).join(" ")} AA AA`,
      target: { maxHp: 30000, armor: 50, mr: 50, hpPercent: 10 },
    });
    for (const e of r.events) {
      if (!/^[PQWER]$/.test(e.source)) continue;
      const base = e.sourceLabel.replace(/ \(.*\)$/, "");
      if (bare.test(e.label) || [e.sourceLabel, base].some((s) => e.label.startsWith(`${s} `) && !e.label.startsWith(`${s} (`)))
        bad.add(`${id}: ${e.sourceLabel} → ${e.label}`);
    }
  }
  assert.deepEqual([...bad], []);
});

test("An attack that is an ability (Zeri's right-click) arms Spellblade, is spell damage, and applies no on-hit or on-attack effects", () => {
  const zeri = (combo: string, items: string[]) => simulate(data, { champion: "Zeri", level: 11, items, combo, target: dummy });
  const blades = (r: ReturnType<typeof simulate>) => r.events.filter((e) => e.label === "Spellblade");
  // The attack arms Sheen and Burst Fire, which applies on-hit, uses it; Burst Fire doesn't arm it, and the attack doesn't use it.
  const armed = zeri("AA Q", ["Sheen"]);
  assert.deepEqual(
    blades(armed).map((e) => e.castId),
    [bySource(armed, "Q")[0].castId],
  );
  assert.equal(blades(zeri("Q Q", ["Sheen"])).length, 0);
  assert.equal(blades(zeri("W AA AA", ["Sheen"])).length, 0);
  // The attack counts as a cast as it hits, after the first round of the Burst Fire before it (Q AA),
  // which applies its on-hit effects; the next Burst Fire uses it. Its first round only.
  assert.equal(blades(zeri("Q AA", ["Sheen"])).length, 0);
  const next = zeri("Q AA Q", ["Sheen"]);
  const second = bySource(next, "Q").filter((e) => e.castId !== bySource(next, "Q")[0].castId);
  assert.deepEqual(
    blades(next).map((e) => [e.castId, e.time]),
    [[second[0].castId, second[0].time]],
  );
  // Spell effects (Liandry's burn), no on-hit (Blade of the Ruined King) or on-attack (Kraken Slayer's stacks) effects.
  const items = ["Liandry's Torment", "Blade of The Ruined King", "Kraken Slayer"];
  const aa = zeri("AA AA AA", items);
  assert.ok(bySource(aa, "AA").every((e) => e.flags.ability && e.flags.attack));
  assert.deepEqual([...new Set(aa.events.filter((e) => e.source.startsWith("item:")).map((e) => e.sourceLabel))], ["Liandry's Torment"]);
  // Burst Fire is basic damage: on-hit and on-attack effects, no spell effects.
  const q = zeri("Q Q Q", items);
  assert.deepEqual([...new Set(q.events.filter((e) => e.source.startsWith("item:")).map((e) => e.label))].sort(), ["Bring It Down", "Mist's Edge"]);
  // Its first round applies them: once a cast.
  assert.equal(q.events.filter((e) => e.label === "Mist's Edge").length, 3);
});

test("An ability whose cooldown is an attack timer (Zeri's Burst Fire): attack resets reset it, haste, Navori and Actualizer don't shorten it", () => {
  const run = (combo: string, items: string[] = []) => {
    const r = simulate(data, { champion: "Zeri", level: 11, items, combo, target: dummy });
    const qs = r.timeline.filter((t) => t.step === "Q").map((t) => t.start);
    return { starts: r.timeline.map((t) => t.start), qs, period: 1 / r.stats.attackSpeed };
  };
  // Spark Surge resets it: the next Burst Fire comes as the dash ends (it can't be cast during it).
  const reset = run("Q E Q");
  assert.ok(reset.starts[2] < reset.period - 0.2, `${reset.starts[2]} vs ${reset.period}`);
  for (const items of [["Navori Flickerblade"], ["Ionian Boots of Lucidity"]]) {
    const { starts, period } = run("Q Q", items);
    assert.ok(Math.abs(starts[1] - period) < 1e-6, `${items}: ${starts[1]} vs ${period}`);
  }
  // Mana Made Real's faster cooldowns, used before Burst Fire or while it's on cooldown.
  for (const combo of ["item:actualizer Q Q", "Q item:actualizer Q"]) {
    const { qs, period } = run(combo, ["Actualizer"]);
    assert.ok(Math.abs(qs[1] - qs[0] - period) < 1e-6, `${combo}: ${qs[1] - qs[0]} vs ${period}`);
  }
});

test("Zeri's Burst Fire takes her attack windup and blocks the attack after it; its rounds fire over it, the first landing before that attack, all of them closer in (Q AA can execute)", () => {
  const zeri = (options = {}) => simulate(data, { champion: "Zeri", level: 11, options, combo: "Q AA", target: { maxHp: 200, armor: 80, mr: 50 } });
  const r = zeri();
  const [q, aa] = r.timeline;
  const windup = aa.end - aa.start;
  assert.ok(Math.abs(q.end - q.start - windup) < 1e-9 && Math.abs(aa.start - q.end) < 1e-9);
  // 7 rounds, fired from the start of the cast to its end, each flying as long.
  const rounds = bySource(r, "Q");
  const flight = rounds[0].time - q.start;
  assert.equal(rounds.length, 7);
  assert.ok(Math.abs(rounds[6].time - q.end - flight) < 1e-9);
  assert.ok(rounds[0].time < bySource(r, "AA")[0].time);
  const near = zeri({ distance: 300 });
  assert.ok(bySource(near, "Q").every((e) => e.time < bySource(near, "AA")[0].time));
  assert.ok(near.events.some((e) => e.label === "Living Battery (execute)"));
});

test("Zeri's attack speed cap is 1.5, raised only by Overcharged's attack speed; 0.6 AD per 1% bonus attack speed past it", () => {
  const items = ["Berserker's Greaves", "Runaan's Hurricane", "Statikk Shiv", "Phantom Dancer", "Rapid Firecannon"];
  const zeri = (o: object = {}) => new Sim(data, { champion: "Zeri", level: 18, items, combo: [], ...o }).stats;
  const st = zeri();
  const itemAd = items.reduce((s, i) => s + (findItem(data, i).stats.ad ?? 0), 0);
  const past = st.bonusAttackSpeed - (1.5 - st.baseAttackSpeed) / st.attackSpeedRatio;
  assert.ok(past > 0.5);
  assert.equal(st.attackSpeed, 1.5);
  assert.ok(Math.abs(st.bonusAd - itemAd - 60 * past) < 1e-3, `${st.bonusAd} vs ${itemAd} + 60 × ${past}`);
  // Hail of Blades doesn't raise it (wiki).
  assert.equal(zeri({ runes: ["Hail of Blades"] }).attackSpeedCap, 1.5);
  // Overcharged raises it by its 30% (× her ratio), and doesn't change the AD: Burst Fire comes every 1 / 1.6875s.
  const r = simulate(data, { champion: "Zeri", level: 18, items, combo: "R Q Q", target: dummy });
  const [, q1, q2] = r.timeline;
  assert.ok(Math.abs(q2.start - q1.start - 1 / (1.5 + 0.3 * st.attackSpeedRatio)) < 1e-6, `${q2.start - q1.start}`);
  // Others keep the game's.
  assert.equal(new Sim(data, { champion: "Jinx", level: 18, items, combo: [] }).stats.attackSpeedCap, 3);
});

test("An execute's line shows in the results whether it's reached or not; settings.executes off, executes deal nothing and show none", () => {
  const zeri = (hp: number, executes?: boolean) =>
    simulate(data, {
      champion: "Zeri",
      level: 11,
      options: { distance: 300 },
      combo: "Q AA",
      target: { maxHp: hp, armor: 30, mr: 30 },
      settings: { executes },
    });
  const line = new Sim(data, { champion: "Zeri", level: 11, combo: [] }).evalExpr("Q.calc.PassiveExecuteThreshold", { slot: "Q" });
  for (const hp of [220, 2000]) {
    const r = zeri(hp);
    assert.deepEqual(
      r.executeLines.map((l) => [l.label, l.hp]),
      [["Living Battery (execute)", line]],
    );
    assert.equal(
      r.events.some((e) => e.flags.execute),
      hp === 220,
    );
  }
  const off = zeri(220, false);
  assert.equal(off.executeLines.length, 0);
  assert.ok(!off.events.some((e) => e.flags.execute) && !off.killed);
  // Pyke's R deals its other hit above the line, which shows all the same.
  const pyke = simulate(data, { champion: "Pyke", level: 11, combo: "R", target: { maxHp: 3000, armor: 30, mr: 30 } });
  assert.deepEqual(
    pyke.executeLines.map((l) => l.label),
    ["Death From Below (execute)"],
  );
  assert.ok(!pyke.events.some((e) => e.flags.execute));
});

test("Zeri's AA:charged is her fully charged attack: an attack, a cast as it hits, no execute; her AAs are uncharged", () => {
  const zeri = (combo: string, o: object = {}) => simulate(data, { champion: "Zeri", level: 11, items: ["Sheen"], combo, target: dummy, ...o });
  // It waits for the attack timer and restarts it.
  const r = zeri("AA AA:charged AA");
  const [aa, p, aa2] = r.timeline;
  const period = 1 / r.stats.attackSpeed;
  assert.equal(p.step, "AA:charged");
  assert.ok(Math.abs(p.start - aa.start - period) < 1e-6 && Math.abs(aa2.start - p.start - period) < 1e-6);
  const max = new Sim(data, { champion: "Zeri", level: 11, combo: [], target: dummy }).evalExpr(
    "Q.calc.PassiveMaxDamage + Q.calc.PassiveMaxChargePercentHealth * target.maxHp",
    {
      slot: "Q",
    },
  );
  assert.equal(r.events.filter((e) => e.label === "Charged attack").length, 1);
  assert.ok(Math.abs(r.events.filter((e) => e.castId === bySource(r, "P")[0].castId).reduce((s, e) => s + e.raw, 0) - max) < 1e-6);
  // It arms Spellblade as it hits, for the Burst Fire after it.
  const pq = zeri("AA:charged Q");
  assert.equal(pq.events.find((e) => e.label === "Spellblade")?.castId, bySource(pq, "Q")[0].castId);
  // Below the execute line, it doesn't execute.
  assert.ok(!zeri("AA:charged", { target: { maxHp: 150, armor: 30, mr: 30 } }).events.some((e) => e.flags.execute));
});

test("Black Cleaver: a Carve stack from each of Burst Fire's rounds (in game)", () => {
  const r = simulate(data, { champion: "Zeri", level: 11, items: ["Black Cleaver"], combo: "Q", target: { maxHp: 5000, armor: 100, mr: 0 } });
  const dealt = bySource(r, "Q").map((e) => e.final!);
  assert.equal(dealt.length, 7);
  // Each round deals more with the stacks of those before it, up to 5.
  for (let k = 1; k <= 5; k++) assert.ok(dealt[k] > dealt[k - 1], `round ${k + 1}`);
  assert.ok(Math.abs(dealt[6] - dealt[5]) < 1e-9);
});

test("Burst Fire's first round lands before the attack after it, also at her attack speed cap at her range (no Spellblade from that attack, in game)", () => {
  const items = ["Sheen", "Berserker's Greaves", "Runaan's Hurricane", "Statikk Shiv", "Phantom Dancer", "Rapid Firecannon"];
  const zeri = (combo: string) => simulate(data, { champion: "Zeri", level: 18, items, combo, target: dummy });
  for (const combo of ["Q AA", "R Q AA"]) {
    const r = zeri(combo);
    assert.ok(bySource(r, "Q")[0].time < bySource(r, "AA").at(-1)!.time, combo);
  }
  assert.ok(!zeri("Q AA").events.some((e) => e.label === "Spellblade"));
});

test("Burst Fire's rounds: at most one a server tick (1/30s), and she can't attack until the last is fired (practice tool, 1.5 attack speed)", () => {
  const items = ["Berserker's Greaves", "Runaan's Hurricane", "Statikk Shiv", "Phantom Dancer", "Rapid Firecannon"];
  const r = simulate(data, { champion: "Zeri", level: 18, items, combo: "Q AA", target: dummy });
  assert.equal(r.stats.attackSpeed, 1.5);
  const times = bySource(r, "Q").map((e) => e.time);
  for (let k = 1; k < 7; k++) assert.ok(Math.abs(times[k] - times[k - 1] - 1 / 30) < 1e-9);
  // Over 0.2s, longer than her 0.104s cast time: the attack starts as the last round is fired.
  const [q, aa] = r.timeline;
  assert.ok(Math.abs(q.end - q.start - 0.2) < 1e-9 && Math.abs(aa.start - q.end) < 1e-9);
});

test("Items' stacks at start count hits already made: Kraken Slayer at 2 and Hullbreaker at 4 proc on the first attack, Guinsoo's at 6 makes it a Phantom Hit", () => {
  const first = (champion: string, item: string, options: Record<string, number>, label: string) => {
    const r = simulate(data, { champion, level: 18, items: [item], options, combo: "AA*3", target: dummy });
    return r.events.filter((e) => e.label === label && e.castId === bySource(r, "AA")[0].castId).length;
  };
  assert.equal(first("Jinx", "Kraken Slayer", {}, "Bring It Down"), 0);
  assert.equal(first("Jinx", "Kraken Slayer", { "kraken.stacks": 1 }, "Bring It Down"), 0);
  assert.equal(first("Jinx", "Kraken Slayer", { "kraken.stacks": 2 }, "Bring It Down"), 1);
  assert.equal(first("Garen", "Hullbreaker", { "hullbreaker.stacks": 3 }, "Skipper"), 0);
  assert.equal(first("Garen", "Hullbreaker", { "hullbreaker.stacks": 4 }, "Skipper"), 1);
  assert.equal(first("Jinx", "Guinsoo's Rageblade", { "guinsoo.stacks": 6 }, "Wrath"), 2);
  // At full stacks the attack speed is there from the start, and the third attack is the Phantom Hit.
  const guinsoo = (n: number) =>
    simulate(data, { champion: "Jinx", level: 18, items: ["Guinsoo's Rageblade"], options: { "guinsoo.stacks": n }, combo: "AA*3", target: dummy });
  const [none, full] = [guinsoo(0), guinsoo(4)];
  assert.ok(bySource(full, "AA")[0].time < bySource(none, "AA")[0].time);
  assert.deepEqual(
    bySource(full, "AA").map((a) => full.events.filter((e) => e.label === "Wrath" && e.castId === a.castId).length),
    [1, 1, 2],
  );
});

test("Items' stacks at start: Terminus's penetration, Black Cleaver's and Bloodletter's shred and Shojin's amp apply from the first hit, and run out as stacks gained then would", () => {
  const target = { maxHp: 5000, armor: 100, mr: 100 };
  const terminus = simulate(data, { champion: "Jinx", level: 18, items: ["Terminus"], options: { "terminus.stacks": 3 }, combo: "AA", target });
  assert.ok(near(bySource(terminus, "AA")[0].effectiveResist!, 70));
  const cleaver = simulate(data, {
    champion: "Garen",
    level: 18,
    items: ["Black Cleaver"],
    options: { "blackCleaver.stacks": 5 },
    combo: "AA wait{7s} AA",
    target,
  });
  assert.deepEqual(
    bySource(cleaver, "AA").map((e) => Math.round(e.effectiveResist!)),
    [70, 100],
  );
  const curse = simulate(data, { champion: "Ahri", level: 18, items: ["Bloodletter's Curse"], options: { "bloodletter.stacks": 4 }, combo: "Q", target });
  assert.ok(near(bySource(curse, "Q")[0].effectiveResist!, 70));
  const shojin = simulate(data, { champion: "Ahri", level: 18, items: ["Spear of Shojin"], options: { "shojin.stacks": 4 }, combo: "Q", target });
  assert.ok(near(bySource(shojin, "Q")[0].amps.find((a) => a.source === "Spear of Shojin")!.value, 0.12));
  // None by default: nothing changes until the field is set.
  const items = ["Kraken Slayer", "Guinsoo's Rageblade", "Terminus", "Black Cleaver", "Hullbreaker", "Spear of Shojin"];
  const zero = Object.fromEntries(["kraken", "guinsoo", "terminus", "blackCleaver", "hullbreaker", "shojin"].map((k) => [`${k}.stacks`, 0]));
  const build = (options: Record<string, number>) =>
    simulate(data, { champion: "Jax", level: 18, items, options, combo: "AA Q AA W AA E AA", target }).totalDamage;
  assert.equal(build(zero), build({}));
});

test("Where an item sits changes nothing: a build in any slot order deals the same hits in the same order (the result lists its items as given)", () => {
  const target = { maxHp: 3000, armor: 60, mr: 40 };
  const builds: Scenario[] = [
    // On-hits whose order shows (Black Cleaver's stacks from Kraken's hit, the current health Mist's
    // Edge and Firmament read), Energized items, Guinsoo's and Terminus's stacks.
    {
      champion: "Fiora",
      items: ["Black Cleaver", "Kraken Slayer", "Blade of The Ruined King", "Sundered Sky", "Stormrazor", "Statikk Shiv"],
      combo: "AA Q AA E AA AA W AA*4",
    },
    {
      champion: "Jinx",
      items: ["Kraken Slayer", "Rapid Firecannon", "Blade of The Ruined King", "Guinsoo's Rageblade", "Terminus", "Voltaic Cyclosword"],
      combo: "AA*12",
    },
    // Procs set off by ability damage (Luden's, Liandry's, Stormsurge), Shadowflame below 40%.
    {
      champion: "Ahri",
      items: ["Luden's Echo", "Shadowflame", "Liandry's Torment", "Rabadon's Deathcap", "Stormsurge", "Void Staff"],
      combo: "E Q W R AA R AA R",
    },
    // Galvanize, Manamune's Shock and Bastionbreaker on the same ability hit, Spellblade.
    {
      champion: "Ezreal",
      items: ["Manamune", "Trinity Force", "Voltaic Cyclosword", "Bastionbreaker", "Serylda's Grudge", "Rapid Firecannon"],
      combo: "Q AA W AA E Q AA R",
    },
  ];
  for (const b of builds) {
    const items = b.items as string[];
    const orders = [[...items].reverse(), [...items.slice(1), items[0]], [items[2], items[0], items[4], items[1], items[5], items[3]]];
    const { items: given, ...base } = simulate(data, { ...b, level: 18, target });
    assert.deepEqual(
      given.map((i) => i.name),
      items,
    );
    for (const order of orders) {
      const { items: listed, ...r } = simulate(data, { ...b, items: order, level: 18, target });
      assert.deepEqual(r, base, `${b.champion}: ${order.join(", ")}`);
      assert.deepEqual(
        listed.map((i) => i.name),
        order,
      );
    }
  }
});

test("Energized effects land together (wiki): Firmament before the attack's damage, the others first of its on-hits, right after it, ahead of the champion's and other items'", () => {
  const at = (r: ReturnType<typeof simulate>, slot: string, label?: string) => {
    const hit = r.events.find((e) => e.source === slot && (!label || e.label === label))!;
    return r.events.filter((e) => e.time === hit.time).map((e) => e.label);
  };
  // In slots that used to put Kraken's and BotRK's on-hits between them.
  const items = ["Kraken Slayer", "Blade of The Ruined King", "Voltaic Cyclosword", "Statikk Shiv", "Rapid Firecannon", "Stormrazor"];
  const jinx = simulate(data, { champion: "Jinx", level: 18, items, options: { "kraken.stacks": 2 }, combo: "AA", target: dummy });
  assert.deepEqual(at(jinx, "AA").slice(0, 5), ["Firmament", bySource(jinx, "AA")[0].label, "Electrospark", "Sharpshooter", "Bolt"]);
  const kaisa = simulate(data, {
    champion: "Kaisa",
    level: 18,
    items: ["Nashor's Tooth", "Voltaic Cyclosword", "Rapid Firecannon"],
    combo: "AA",
    target: dummy,
  });
  assert.deepEqual(at(kaisa, "AA").slice(0, 4), ["Firmament", bySource(kaisa, "AA")[0].label, "Sharpshooter", "Plasma"]);
  // An empowered attack's own parts are its damage: they come first.
  const nasus = simulate(data, { champion: "Nasus", level: 18, items: ["Sheen", "Rapid Firecannon", "Stormrazor"], combo: "Q AA", target: dummy });
  assert.deepEqual(at(nasus, "Q", "Siphoning Strike"), [
    "Siphoning Strike",
    bySource(nasus, "AA")[0].label,
    "Siphoning Strike (stacks)",
    "Sharpshooter",
    "Bolt",
    "Spellblade",
  ]);
});

test("Galvanize fires every Energized effect before the champion ability's damage, as one cast instance of its own (wiki), Firmament first", () => {
  const r = simulate(data, { champion: "Talon", level: 18, items: ["Stormrazor", "Rapid Firecannon", "Voltaic Cyclosword"], combo: "Q", target: dummy });
  const [firmament, ...rest] = r.events.slice(0, 3);
  assert.deepEqual(
    [firmament, ...rest].map((e) => e.label),
    ["Firmament", "Sharpshooter", "Bolt"],
  );
  assert.ok(rest.every((e) => e.castId === firmament.castId));
  assert.equal(r.events[3].source, "Q");
  assert.notEqual(r.events[3].castId, firmament.castId);
});

test("Runes' stacks at start: Press the Attack at 2 procs on the first attack, at 3 it procced just before (its amp on, the proc on cooldown); Lethal Tempo at 6 fires a bolt on it; Conqueror's adaptive force from the start", () => {
  const jinx = (rune: string, options: Record<string, number>) =>
    simulate(data, { champion: "Jinx", level: 18, runes: [rune], options, combo: "AA*3", target: dummy });
  const onFirst = (r: ReturnType<typeof simulate>, src: string) => r.events.filter((e) => e.source === src && e.castId === bySource(r, "AA")[0].castId).length;
  assert.equal(onFirst(jinx("Press the Attack", { "pressTheAttack.stacks": 1 }), "rune:8005"), 0);
  assert.equal(onFirst(jinx("Press the Attack", { "pressTheAttack.stacks": 2 }), "rune:8005"), 1);
  const procced = jinx("Press the Attack", { "pressTheAttack.stacks": 3 });
  assert.equal(bySource(procced, "rune:8005").length, 0);
  assert.ok(bySource(procced, "AA").every((e) => e.amps.some((a) => a.source === "Press the Attack")));
  assert.equal(onFirst(jinx("Lethal Tempo", { "lethalTempo.stacks": 5 }), "rune:8008"), 0);
  assert.equal(onFirst(jinx("Lethal Tempo", { "lethalTempo.stacks": 6 }), "rune:8008"), 1);
  // Attack speed from the start: the first attack's windup is shorter.
  assert.ok(bySource(jinx("Lethal Tempo", { "lethalTempo.stacks": 6 }), "AA")[0].time < bySource(jinx("Lethal Tempo", {}), "AA")[0].time);
  const garen = (n: number) =>
    simulate(data, { champion: "Garen", level: 18, runes: ["Conqueror"], options: { "conqueror.stacks": n }, combo: "AA", target: dummy });
  assert.ok(bySource(garen(12), "AA")[0].raw > bySource(garen(0), "AA")[0].raw);
  assert.equal(garen(0).totalDamage, simulate(data, { champion: "Garen", level: 18, runes: ["Conqueror"], combo: "AA", target: dummy }).totalDamage);
});

test("Conqueror: Garen's Judgment and Wukong's Cyclone stack with every tick (wiki); another channel once per cast in 4s (Nilah R)", () => {
  const ticks = (champion: string, combo: string, label: string) =>
    simulate(data, { champion, level: 11, runes: ["Conqueror"], combo, target: dummy })
      .events.filter((e) => e.label === label)
      .map((e) => e.raw);
  // Two stacks a spin until the twelve are full: each of the first seven spins deals more than the last.
  const spins = ticks("Garen", "E", "Judgment");
  for (let i = 1; i < 7; i++) assert.ok(spins[i] > spins[i - 1] + 1e-9, `spin ${i + 1}`);
  const cyclone = ticks("MonkeyKing", "R", "Cyclone");
  for (let i = 1; i < 7; i++) assert.ok(cyclone[i] > cyclone[i - 1] + 1e-9, `tick ${i + 1}`);
  // Nilah's spin: the first tick's stacks, and no more from the ticks after it.
  const nilah = ticks("Nilah", "R", "Apotheosis (spin)");
  assert.ok(nilah[1] > nilah[0]);
  assert.ok(near(nilah[2], nilah[1]) && near(nilah[3], nilah[1]));
});

test("Bloodletter's Curse: two of Azir's soldiers striking together apply it twice, a third no more (wiki)", () => {
  const shred = findItem(data, "Bloodletter's Curse").dataValues.ShredPerStack;
  const second = (combo: string) => {
    const r = simulate(data, { champion: "Azir", level: 11, items: ["Bloodletter's Curse"], combo, target: { maxHp: 5000, armor: 0, mr: 100 } });
    return r.events.filter((e) => e.label === "Sand Soldier")[1].effectiveResist!;
  };
  assert.ok(near(second("W AA AA"), 100 * (1 - shred)));
  assert.ok(near(second("W W AA AA"), 100 * (1 - 2 * shred)));
  assert.ok(near(second("W W wait{8s} W AA AA"), 100 * (1 - 2 * shred)));
});

test("An aura (Immolate, Anguish) reaches a target within its range from the combo's start, for its option's seconds after each attack and cast, 3 by default, and through a wait; after the combo's end as a burn does; not in a combo of no steps", () => {
  const run = (champion: string, combo: string, options: Record<string, number> = {}, item = "Sunfire Aegis", finishDots = true) =>
    simulate(data, { champion, level: 11, items: [item], options, combo, target: dummy, settings: { finishDots } });
  const burns = (champion: string, combo: string, options: Record<string, number> = {}, item = "Sunfire Aegis", label = "Immolate", finishDots = true) =>
    run(champion, combo, options, item, finishDots)
      .events.filter((e) => e.label === label)
      .map((e) => Math.round(e.time * 100) / 100);
  const seconds = (n: number) => Array.from({ length: n }, (_, k) => k + 1);
  // Immolate, a second apart from the combo's start, for 3s after an attack: a combo over in a moment has those.
  assert.deepEqual(burns("Garen", "AA"), [1, 2, 3]);
  // A combo of no steps is no time beside the target: nothing from Sunfire Aegis, Hollow Radiance or
  // Bami's Cinder, however long the option says. An active alone is a cast: 3s after it.
  for (const item of ["Sunfire Aegis", "Hollow Radiance", "Bami's Cinder"]) {
    assert.equal(run("Garen", "", {}, item).totalDamage, 0, item);
    assert.equal(run("Garen", "", { "aura.seconds": 30 }, item).totalDamage, 0, item);
    assert.deepEqual(burns("Garen", "AA", {}, item), [1, 2, 3], item);
  }
  const bolt = simulate(data, { champion: "Garen", level: 11, items: ["Sunfire Aegis", "Hextech Gunblade"], combo: "item:Hextech_Gunblade", target: dummy });
  assert.equal(bolt.events.filter((e) => e.label === "Immolate").length, 3);
  // A wait is time beside the target, as long as it says: all through it and no longer, alone or after
  // an attack, whose 3s a shorter one doesn't cut; then 3s after the next attack.
  assert.deepEqual(burns("Garen", "wait{10s}"), seconds(10));
  assert.deepEqual(burns("Garen", "AA wait{10s}"), seconds(10));
  assert.deepEqual(burns("Garen", "AA wait{1s}"), seconds(3));
  assert.deepEqual(burns("Garen", "AA wait{6s} AA"), seconds(9));
  // A wait for a cooldown isn't one: Garen's Decisive Strike twice, 3s after each, a second apart from the
  // second's start. A cast that deals nothing is one all the same.
  const strikes = run("Garen", "Q Q");
  assert.deepEqual(
    strikes.events.filter((e) => e.label === "Immolate").map((e) => Math.round(e.time * 100) / 100),
    [1, 2, 3, ...[1, 2, 3].map((k) => Math.round((strikes.timeline.at(-1)!.start + k) * 100) / 100)],
  );
  assert.ok(strikes.timeline.at(-1)!.start > 6);
  // Its option: the target there for longer after a cast, or not at all.
  assert.deepEqual(burns("Garen", "AA", { "aura.seconds": 8 }), seconds(8));
  assert.deepEqual(burns("Garen", "AA", { "aura.seconds": 0 }), []);
  assert.deepEqual(burns("Garen", "wait{4s}", { "aura.seconds": 0 }), seconds(4));
  // Each of a step's attacks is one: through AA*10, a second apart without a gap, and for 3s after the last.
  const many = run("Garen", "AA*10");
  assert.deepEqual(
    many.events.filter((e) => e.label === "Immolate").map((e) => Math.round(e.time)),
    seconds(Math.floor(many.comboTime + 3)),
  );
  // Where burns and bleeds stop with the combo, it does: none after its end, a wait there time for it.
  assert.deepEqual(burns("Garen", "AA", {}, "Sunfire Aegis", "Immolate", false), []);
  assert.deepEqual(burns("Garen", "AA wait{2s}", {}, "Sunfire Aegis", "Immolate", false), [1, 2]);
  // The item's range, in the data: Jinx's target stands at her attack range, outside it.
  const range = findItem(data, "Sunfire Aegis").dataValues.Range;
  assert.ok(data.champions.Jinx.stats.range > range);
  assert.deepEqual(burns("Jinx", "AA*6"), []);
  assert.ok(burns("Jinx", "AA*6", { distance: range }).length > 0);
  // Unending Despair's pulse, every Cooldown seconds while the target is there: 3s after an attack isn't
  // enough for one; a string of attacks is, a wait is, and the option.
  const despair = findItem(data, "Unending Despair").dataValues;
  const pulses = (combo: string, options: Record<string, number> = {}, finishDots = true) =>
    burns("Garen", combo, options, "Unending Despair", "Anguish", finishDots);
  const every = (n: number) => seconds(n).map((k) => k * despair.Cooldown);
  assert.deepEqual(pulses("AA"), []);
  assert.deepEqual(pulses("AA*10"), every(3));
  assert.deepEqual(pulses("AA*10", {}, false), every(2));
  assert.deepEqual(pulses("AA wait{10s}"), every(2));
  assert.deepEqual(pulses("AA", { "aura.seconds": 10 }), every(2));
  assert.deepEqual(pulses("AA*10", { distance: despair.DrainRange + 25 }), []);
});

test("What an item or a rune does around you reaches a target within its range, at the distance option: Zeke's Convergence's storm, Abyssal Mask, Aftershock's shockwave", () => {
  const count = (label: string, s: Pick<Scenario, "champion" | "combo" | "items" | "runes">, distance?: number) =>
    simulate(data, { level: 11, ...s, ...(distance !== undefined ? { options: { distance } } : {}), target: dummy }).events.filter((e) => e.label === label)
      .length;
  // The storm, summoned once an enemy champion is near: Jinx's target stands at her attack range,
  // outside it, and has none of it; brought to its edge, all of it. Garen's is beside him.
  const storm = findItem(data, "Zeke's Convergence").dataValues;
  const zeke = (champion: string, distance?: number) => count("Frostfire Tempest", { champion, combo: "R", items: ["Zeke's Convergence"] }, distance);
  assert.ok(data.champions.Jinx.stats.range > storm.StormRadius && data.champions.Garen.stats.range < storm.StormRadius);
  assert.deepEqual(
    [zeke("Jinx"), zeke("Jinx", storm.StormRadius + 25), zeke("Jinx", storm.StormRadius), zeke("Garen")],
    [0, 0, storm.Duration, storm.Duration],
  );
  assert.equal(zeke("Garen", 2000), 0);
  // Abyssal Mask's 12%: Ahri's target, at her attack range, is within it, and farther isn't.
  const mask = findItem(data, "Abyssal Mask").dataValues;
  const unmade = (distance?: number) =>
    simulate(data, {
      champion: "Ahri",
      level: 11,
      items: ["Abyssal Mask"],
      combo: "E",
      ...(distance !== undefined ? { options: { distance } } : {}),
      target: dummy,
    }).events.map((e) => e.amps.some((a) => a.source === "Abyssal Mask"));
  assert.ok(data.champions.Ahri.stats.range < mask.Radius);
  assert.deepEqual([unmade(), unmade(mask.Radius), unmade(mask.Radius + 25)], [[true], [true], [false]]);
  // Aftershock detonates around you, wherever the stun or root reached its target: Leona's is in it,
  // Morgana's, bound at her attack range, isn't.
  const shock = findRune(data, "Aftershock").values;
  const shockwave = (champion: string, distance?: number) => count("Shockwave", { champion, combo: "Q AA", runes: ["Aftershock"] }, distance);
  assert.ok(data.champions.Morgana.stats.range > shock.DamageRadius);
  assert.deepEqual(
    [shockwave("Leona"), shockwave("Morgana"), shockwave("Morgana", shock.DamageRadius), shockwave("Leona", shock.DamageRadius + 25)],
    [1, 0, 1, 0],
  );
});

test("Horizon Focus isn't triggered by Jhin's Deadly Flourish (wiki, a bug in the game), which a mark from another ability still amplifies", () => {
  const amped = (combo: string) =>
    simulate(data, { champion: "Jhin", level: 11, items: ["Horizon Focus"], options: { distance: 700 }, combo, target: dummy }).events.map((e) =>
      e.amps.some((a) => a.source === "Horizon Focus"),
    );
  assert.deepEqual(amped("W AA"), [false, false]);
  assert.deepEqual(amped("Q W"), [true, true]);
});

test("Shadowflame's Cinderbloom doesn't take the true damage of Corki's Hextech Munitions (wiki, a bug in the game)", () => {
  const r = simulate(data, { champion: "Corki", level: 11, items: ["Shadowflame"], combo: "AA Q", target: { maxHp: 5000, armor: 0, mr: 0, hpPercent: 30 } });
  // What it adds is a hit of its own, of the type of the damage it's added to.
  assert.ok(r.events.some((e) => e.label === "Hextech Munitions" && e.type === "true"));
  assert.deepEqual(
    r.events.filter((e) => e.label === "Cinderbloom").map((e) => e.type),
    ["magic"],
  );
});

test("Darius: Guinsoo's Phantom Hit applies a Hemorrhage stack of its own, Dusk and Dawn's repeat doesn't (wiki)", () => {
  const bleed = (items: string[], combo: string, options: Record<string, number> = {}) =>
    simulate(data, { champion: "Darius", level: 11, items, options, combo, target: dummy }).events.find((e) => e.label === "Hemorrhage (bleed)")!.raw;
  const one = bleed([], "AA");
  // The bleed's AD ratio is the same for both: by the stacks.
  const perStack = (items: string[], combo: string, options?: Record<string, number>) =>
    bleed(items, combo, options) /
    simulate(data, { champion: "Darius", level: 11, items, combo: "AA", target: dummy }).events.find((e) => e.label === "Hemorrhage (bleed)")!.raw;
  assert.ok(one > 0);
  assert.ok(near(perStack(["Guinsoo's Rageblade"], "AA", { "guinsoo.stacks": 6 }), 2));
  assert.ok(near(perStack(["Guinsoo's Rageblade"], "AA", { "guinsoo.stacks": 5 }), 1));
  assert.ok(near(perStack(["Dusk and Dawn"], "E AA"), 1));
});

test("Kennen: a repeat of the enhanced attack's on-hit effects deals Electrical Surge's bonus damage and marks again (wiki)", () => {
  const run = (items: string[]) => {
    const sim = new Sim(data, { champion: "Kennen", level: 11, items, combo: "AA*4 wait{1s} W AA", target: dummy });
    const r = sim.run(parseCombo("AA*4 wait{1s} W AA"));
    return { surges: r.events.filter((e) => e.label === "Electrical Surge (passive)").length, marks: sim.counter("storm") };
  };
  assert.deepEqual(run([]), { surges: 1, marks: 1 });
  assert.deepEqual(run(["Dusk and Dawn"]), { surges: 2, marks: 2 });
});

test("Yone's Soul Unbound stores his attacks' and abilities' physical and magic damage, not an item's or a rune's, but Dead Man's Plate's (wiki)", () => {
  const run = (items: string[], runes: string[] = []) => {
    const r = simulate(data, { champion: "Yone", level: 11, items, runes, combo: "E AA Q AA", target: dummy });
    const stored = r.events.find((e) => e.label === "Soul Unbound (stored damage)")!.raw;
    const of = (pick: (e: DamageInstance) => boolean) => r.events.filter((e) => e.source !== "E" && pick(e)).reduce((s, e) => s + e.final!, 0);
    return {
      stored,
      own: of((e) => e.flags.kind === "attack" || e.flags.kind === "ability"),
      items: of((e) => e.flags.kind === "item"),
      runes: of((e) => e.flags.kind === "rune"),
    };
  };
  const share = getKit(data.champions.Yone) && simulate(data, { champion: "Yone", level: 11, combo: "E AA", target: dummy });
  const fraction = share.events.find((e) => e.label === "Soul Unbound (stored damage)")!.raw / bySource(share, "AA")[0].final!;
  const blade = run(["Blade of The Ruined King"], ["Electrocute"]);
  assert.ok(blade.items > 0 && blade.runes > 0);
  assert.ok(near(blade.stored, fraction * blade.own));
  const plate = run(["Dead Man's Plate"]);
  assert.ok(plate.items > 0);
  assert.ok(near(plate.stored, fraction * (plate.own + plate.items)));
});

test("Taric's Bravado is total attack speed (wiki): the attacks come twice as fast, and Lethal Tempo's bolt, which grows with bonus attack speed, stays as it is", () => {
  const r = simulate(data, {
    champion: "Taric",
    level: 11,
    runes: ["Lethal Tempo"],
    options: { "lethalTempo.stacks": 6 },
    combo: "AA AA Q AA AA",
    target: dummy,
  });
  const bolts = bySource(r, "rune:8008").map((e) => e.raw);
  assert.equal(bolts.length, 4);
  assert.ok(bolts.every((b) => near(b, bolts[0])));
  const [a, b, c, d] = bySource(r, "AA").map((e) => e.time);
  assert.ok(near((b - a) / (d - c), 2));
});

test("Udyr: Iron Mantle's attacks are spell damage as well as basic damage, and Awakened Wilding Claw's lightning area damage (wiki)", () => {
  const mantle = simulate(data, { champion: "Udyr", level: 11, combo: "W AA AA AA", target: dummy });
  assert.deepEqual(
    bySource(mantle, "AA").map((e) => !!e.flags.ability),
    [true, true, false],
  );
  const claw = simulate(data, { champion: "Udyr", level: 11, combo: "Q Q:awakened AA", target: dummy });
  assert.ok(claw.events.filter((e) => e.label === "Awakened Wilding Claw (lightning)").every((e) => e.flags.aoe));
});

test("K'Sante's Path Maker dashes at the data's speeds: DashSpeedBase, and DashSpeedAO while All Out", () => {
  const w = data.champions.KSante.abilities.find((a) => a.slot === "W")!.spells[0].dataValues;
  const range = data.champions.KSante.stats.range;
  const lands = (combo: string) => simulate(data, { champion: "KSante", level: 11, combo, target: dummy }).events.find((e) => e.label === "Path Maker")!.time;
  const first = lands("W");
  assert.ok(near(first, w.MinChargeTime[1] + range / w.DashSpeedBase[1]));
  assert.notEqual(w.DashSpeedBase[1], w.DashSpeedAO[1]);
});

// Gangplank, as measured in the practice tool (16.24) on a dummy of 65 armor and 40 magic resist, at level 11 with Q 5 and E 3.
// The dummy counts its health above 1000 as bonus health.
const gangplankDummy = (maxHp: number) => ({ maxHp, bonusHp: Math.max(0, maxHp - 1000), armor: 65, mr: 40 });
const gangplank = (combo: string, items: string[], more: Partial<Scenario> = {}) =>
  simulate(data, {
    champion: "Gangplank",
    level: 11,
    skillOrder: "QEW",
    items,
    // The page measured with: of these Cut Down and Scorch deal or amplify damage, and two Adaptive Force shards give AD.
    runes: ["Stormraider's Surge", "Nimbus Cloak", "Transcendence", "Scorch", "Legend: Haste", "Cut Down", 5008, 5008, 5011],
    combo,
    target: gangplankDummy(1700),
    ...more,
  });
/** A result's total before Scorch and after it, as the dummy shows them. */
const seen = (r: ReturnType<typeof simulate>) => {
  const scorch = r.events.filter((e) => e.label === "Scorch").reduce((s, e) => s + e.final!, 0);
  return [Math.round(r.totalDamage - scorch), Math.round(r.totalDamage)];
};

test("Gangplank: a keg's armor penetration is also that of what its explosion sets off (Voltaic Cyclosword's Firmament), as in the practice tool", () => {
  const r = gangplank("Q:chain", ["Voltaic Cyclosword"]);
  const [firmament, bonus, keg, scorch] = r.events;
  assert.deepEqual(
    r.events.map((e) => e.label),
    ["Firmament", "Powder Keg (champion bonus)", "Powder Keg", "Scorch"],
  );
  // 65 armor less the keg's 40%, then Voltaic's 10 lethality and Firmament's 15: for all three.
  for (const e of [firmament, bonus, keg]) near2(e.effectiveResist!, 65 * 0.6 - 25);
  assert.deepEqual(seen(r), [519, 543]);
  assert.equal(Math.round(gangplank("Q:chain", ["Voltaic Cyclosword"], { options: { "energized.ready": 0 } }).totalDamage), 369);
  // A hit of another type takes none of it: Scorch's magic damage, against all 40 magic resist.
  assert.equal(scorch.effectiveResist, 40);
});

test("Gangplank: a keg's champion bonus lands before its damage, with Cut Down; Hexoptics C44 adds nothing to a keg or what it sets off, and to Parrrley its share, as in the practice tool", () => {
  // From as far as Parrrley reaches, on a dummy of 2000 health, 1000 of it bonus: Lord Dominik's Regards adds 10% to all of it.
  const far = { target: gangplankDummy(2000), options: { distance: 600 } };
  const crits = ["Hexoptics C44", "Infinity Edge", "Lord Dominik's Regards", "Stormrazor"];
  const amps = (e: DamageInstance) => e.amps.map((a) => a.source).sort();
  const plain = gangplank("Q:chain!", crits, far);
  // No Galvanize without Voltaic: the keg's two parts, then Scorch.
  assert.deepEqual(
    plain.events.map((e) => e.label),
    ["Powder Keg (champion bonus)", "Powder Keg", "Scorch"],
  );
  assert.deepEqual(seen(plain), [1097, 1122]);
  const r = gangplank("Q:chain!", [...crits, "Voltaic Cyclosword"], far);
  assert.deepEqual(
    r.events.map((e) => e.label),
    ["Firmament", "Bolt", "Powder Keg (champion bonus)", "Powder Keg", "Scorch"],
  );
  for (const e of r.events.slice(0, 4)) assert.deepEqual(amps(e), ["Cut Down", "Lord Dominik's Regards"]);
  // The keg takes the target under Cut Down's 60%: Scorch, a second later, has none of it.
  assert.deepEqual(amps(r.events[4]), ["Lord Dominik's Regards"]);
  assert.equal(Math.round(r.totalDamage), 1816);
  // Parrrley on the champion is basic damage: 194 without Hexoptics, about 213 seen with it (212 here).
  const shot = gangplank("Q?", ["Hexoptics C44"], { options: { distance: 600 } }).events[0];
  assert.deepEqual(amps(shot), ["Cut Down", "Hexoptics C44"]);
  assert.equal(Math.round(shot.final!), 212);
});

test("Gangplank: Parrrley is a ranged hit, and so is the explosion of the keg it lands on; a chained keg's and one an attack set off are melee hits, as in the practice tool", () => {
  const voltaic = data.items[6699].dataValues;
  const firmament = (combo: string) => {
    const r = gangplank(combo, ["Voltaic Cyclosword"]);
    const f = r.events.find((e) => e.label === "Firmament")!;
    // The lethality it grants is on the hit after it.
    const lethality = 65 * 0.6 - r.stats.lethality - r.events[r.events.indexOf(f) + 1].effectiveResist!;
    return [Math.round((f.raw / 1700) * 100), Math.round(lethality)];
  };
  const melee = [voltaic.PercentCurrentHPMelee, voltaic.LethalityBonusModMelee];
  const ranged = [voltaic.PercentCurrentHPRanged, voltaic.LethalityBonusModRanged];
  assert.deepEqual(firmament("Q:barrel"), ranged);
  assert.deepEqual(firmament("Q:chain"), melee);
  assert.deepEqual(firmament("AA:barrel"), melee);
  assert.deepEqual(seen(gangplank("Q:barrel", ["Voltaic Cyclosword"])), [474, 499]);
  // On the champion itself: Firmament by its ranged share of full health, before the shot, which has the ranged lethality.
  // The dummy shows 315 then 339 at 2000 health, and 451 at 5000.
  const straight = (hp: number) => gangplank("Q", ["Voltaic Cyclosword"], { target: gangplankDummy(hp) });
  const [first, shot] = straight(2000).events;
  assert.deepEqual([first.label, shot.label], ["Firmament", "Parrrley"]);
  near2(first.raw, (2000 * voltaic.PercentCurrentHPRanged) / 100);
  near2(shot.effectiveResist!, 65 - 10 - voltaic.LethalityBonusModRanged);
  assert.deepEqual(seen(straight(2000)), [315, 339]);
  assert.equal(seen(straight(5000))[0], 451);
  // Blade of the Ruined King by its ranged value for the shot, by the melee one for an attack: of the health either found, worked out
  // before its own damage (the shot's as Senna's Piercing Darkness's in the practice tool; not measured with Parrrley).
  const blade = data.items[3153].dataValues;
  const edge = (combo: string) => gangplank(combo, ["Blade of the Ruined King"]).events.find((x) => x.label === "Mist's Edge")!;
  near2(edge("Q").raw / 1700, blade.RangedValue);
  near2(edge("AA").raw / 1700, blade.MeleeValue);
  // Bastionbreaker's Shaped Charge at its ranged share for the shot and the keg it lands on.
  const charge = (combo: string) => gangplank(combo, ["Bastionbreaker"]).events.find((e) => e.label === "Shaped Charge")!.raw;
  const share = data.items[2520].dataValues.AbilityDamageRangeMod;
  for (const combo of ["Q", "Q:barrel"]) near2(charge(combo), charge("Q:chain") * share);
  near2(charge("AA:barrel"), charge("Q:chain"));
});

test("Gangplank: Parrrley or an attack on a keg sets it off, Q:chain a chain's explosion later; the explosion is Powder Keg's, with its hit's crit; E deals nothing", () => {
  const kegs = (r: ReturnType<typeof simulate>) => r.events.filter((e) => e.label === "Powder Keg");
  const e = data.champions.Gangplank.abilities.find((a) => a.slot === "E")!.spells[0];
  const one = gangplank("Q:barrel", []);
  const chained = gangplank("Q:chain", []);
  assert.deepEqual(
    kegs(one).map((k) => [k.source, k.sourceLabel, k.flags.slot, k.flags.aoe]),
    [["E", "Powder Keg", "E", true]],
  );
  near2(kegs(chained)[0].time, kegs(one)[0].time + 0.33);
  near2(kegs(one)[0].raw, kegs(chained)[0].raw);
  assert.ok(one.events.every((x) => x.action === one.events[0].action));
  assert.equal(gangplank("E", []).totalDamage, 0);
  near2(gangplank("E Q:barrel", []).totalDamage, one.totalDamage);
  // The shot's damage with its crit, the attack's with its own; the champion bonus never crits.
  const crit = (combo: string) => gangplank(combo, ["Infinity Edge"]).events.filter((x) => x.source === "E");
  const [bonus, shot] = crit("Q:barrel!");
  assert.ok(shot.flags.crit && !bonus.flags.crit);
  near2(shot.raw, crit("Q:barrel?")[1].raw * gangplank("Q", ["Infinity Edge"]).stats.critDamage);
  near2(crit("Q:chain!")[1].raw, shot.raw);
  near2(bonus.raw, e.dataValues.BonusDamageToChampions[3]);
  near2(crit("AA:barrel!")[1].raw, gangplank("AA!", ["Infinity Edge"]).events[0].raw);
  // An attack on a keg deals the target nothing by itself and applies nothing to it: no on-hit, no Trial by Fire.
  const attack = gangplank("AA:barrel", ["Blade of the Ruined King"]);
  assert.deepEqual([...new Set(attack.events.map((x) => x.source))], ["E", "rune:8237"]);
  // The explosion refreshes Trial by Fire.
  assert.ok(gangplank("AA Q:barrel AA", []).events.filter((x) => x.label === "Trial by Fire (burn)").length > 10);
});

test("Gangplank: Spellblade is used up on the keg and dealt with its explosion as physical damage, through the keg's armor penetration, as in the practice tool", () => {
  const r = gangplank("Q:barrel AA", ["Lich Bane"]);
  const blade = r.events.find((e) => e.label === "Spellblade (Powder Keg)")!;
  assert.equal(blade.type, "physical");
  near2(blade.effectiveResist!, 65 * 0.6);
  assert.equal(blade.hitId, r.events.find((e) => e.label === "Powder Keg")!.hitId);
  assert.ok(!r.events.some((e) => e.label === "Spellblade"));
  // With Sheen the dummy shows 355, then 380 (355.5 here).
  const sheen = gangplank("Q:barrel", ["Sheen"]);
  assert.ok(Math.abs(sheen.totalDamage - 380) < 0.5);
  // It lands before the keg's own damage, so with Cut Down where that takes the target under its 60%: 991 for a crit on the keg
  // Parrrley lands on with Essence Reaver and Voltaic Cyclosword, 990 for a chained keg with Bastionbreaker too.
  const crit = gangplank("Q:barrel!", ["Essence Reaver", "Voltaic Cyclosword"]);
  const labels = crit.events.map((e) => e.label);
  assert.ok(labels.indexOf("Spellblade (Powder Keg)") < labels.indexOf("Powder Keg"));
  assert.ok(crit.events.find((e) => e.label === "Spellblade (Powder Keg)")!.amps.some((a) => a.source === "Cut Down"));
  assert.ok(crit.events.find((e) => e.label === "Powder Keg")!.targetHpAfter! < 1700 * 0.6);
  assert.equal(Math.round(crit.totalDamage), 991);
  assert.equal(Math.round(gangplank("Q:chain?", ["Bastionbreaker", "Essence Reaver", "Voltaic Cyclosword"]).totalDamage), 990);
  // The same two with a crit through a chain, and Essence Reaver alone, whose Spellblade grows with crit chance.
  assert.equal(Math.round(gangplank("Q:chain!", ["Essence Reaver", "Voltaic Cyclosword"]).totalDamage), 1049);
  assert.equal(Math.round(gangplank("Q:chain!", ["Bastionbreaker", "Essence Reaver", "Voltaic Cyclosword"]).totalDamage), 1424);
  assert.equal(Math.round(gangplank("Q:chain!", ["Essence Reaver"]).totalDamage), 675);
  assert.equal(Math.round(gangplank("Q:chain!", ["Essence Reaver", "Voltaic Cyclosword"], { options: { "energized.ready": 0 } }).totalDamage), 815);
});

// Caitlyn at 18 with two adaptive force shards against the practice tool's 1000 health dummy, as the
// dummy shows each of her shots, an attack and its Headshot one hit.
const caitlyn = (combo: string, items: string[] = []) =>
  simulate(data, { champion: "Caitlyn", level: 18, items, runes: [5008, 5008], combo, target: { maxHp: 1000, armor: 0, mr: 0 } });
const caitlynShots = (r: ReturnType<typeof simulate>) => {
  const shots = new Map<number, number>();
  for (const e of r.events) if (e.source === "AA" || e.label.startsWith("Headshot")) shots.set(e.castId, (shots.get(e.castId) ?? 0) + e.final!);
  return [...shots.values()].map(Math.round);
};

test("Caitlyn's passive Headshot is the step's (AA:headshot): nothing counts her stacks (practice tool: 137, then 247)", () => {
  assert.deepEqual(caitlynShots(caitlyn("AA*7")), [137, 137, 137, 137, 137, 137, 137]);
  assert.deepEqual(caitlynShots(caitlyn("AA*5 AA:headshot AA")), [137, 137, 137, 137, 137, 247, 137]);
});

test("Caitlyn: a trap springing (W:snap) and the net (E) each give a Headshot of their own, one an attack, the trap's first, the passive's (AA:headshot) taking neither (practice tool)", () => {
  // The trap's deals Yordle Snap Trap's extra damage, the net's doesn't, the target trapped or not.
  assert.deepEqual(caitlynShots(caitlyn("W W:snap E AA AA AA")), [466, 247, 137]);
  // With the passive's ready too, her next three are Headshots.
  assert.deepEqual(caitlynShots(caitlyn("W:snap E AA AA AA:headshot AA")), [466, 247, 247, 137]);
  assert.deepEqual(caitlynShots(caitlyn("W:snap E AA:headshot AA AA AA")), [247, 466, 247, 137]);
  // Placing a trap does nothing until one springs; the net's Headshot is fired within 1.8s of its hit.
  assert.deepEqual(caitlynShots(caitlyn("W AA")), [137]);
  assert.deepEqual(caitlynShots(caitlyn("E wait{2.2s} AA")), [137]);
  // A Headshot is a basic attack's damage, not an ability's.
  assert.ok(
    caitlyn("W:snap E AA AA:headshot")
      .events.filter((e) => e.label.startsWith("Headshot"))
      .every((e) => !e.flags.ability),
  );
  // A trapped target can't spring another trap for 3s.
  assert.ok(caitlyn("W:snap AA W:snap AA").warnings.some((w) => w.includes("can't spring another")));
});

test("Caitlyn with Infinity Edge, as the practice tool shows it: only the attack crits, the Headshot's crit scaling is in its bonus, Ace in the Hole never crits", () => {
  const ie = (combo: string) => caitlynShots(caitlyn(combo, ["Infinity Edge"]));
  assert.deepEqual(ie("AA? AA! AA:headshot? AA:headshot!"), [212, 489, 438, 714]);
  assert.deepEqual(ie("W:snap AA?"), [678]);
  assert.deepEqual(ie("W:snap AA!"), [954]);
  assert.equal(Math.round(caitlyn("R", ["Infinity Edge"]).totalDamage), 808);
});

test("Caitlyn: a trap springing or the net landing on her target refunds part of her attack timer (practice tool: sooner than usual, not at once)", () => {
  const starts = (combo: string) =>
    caitlyn(combo)
      .timeline.filter((t) => t.step === "AA")
      .map((t) => t.start);
  const [, plain] = starts("AA AA");
  // The wiki's estimate: half the attack timer (at 18, sooner than 0.5s after the last attack's windup).
  const [, trapped] = starts("AA W:snap AA");
  assert.ok(Math.abs(trapped - plain / 2) < 1e-6, `${trapped} vs ${plain}`);
  // The net lands after half of it: her next attack starts then, as her recoil ends.
  const net = caitlyn("AA E AA");
  const [, netted] = net.timeline.filter((t) => t.step === "AA").map((t) => t.start);
  assert.ok(Math.abs(netted - bySource(net, "E")[0].time) < 1e-6 && netted < plain - 0.1, `${netted} vs ${plain}`);
});

test("Caitlyn's Piltover Peacemaker fires as its cast time ends (practice tool), the attack after it starting then, as its bolt flies or not (its hit cancelling it, a bug, isn't modeled)", () => {
  const at = (distance: number, combo: string) =>
    simulate(data, { champion: "Caitlyn", level: 18, runes: [5008, 5008], options: { distance }, combo, target: { maxHp: 5000, armor: 0, mr: 0 } });
  const q = at(650, "Q");
  const castTime = q.timeline[0].end;
  assert.ok(Math.abs(bySource(q, "Q")[0].time - (castTime + 650 / 2200)) < 1e-6);
  for (const distance of [650, 300]) {
    const r = at(distance, "Q AA");
    assert.ok(Math.abs(r.timeline[1].start - castTime) < 1e-6, `${distance}: ${r.timeline[1].start}`);
  }
});

// Senna at 18 with two adaptive force shards against the practice tool's 1000 health dummy (16.24), as
// the dummy shows each of her hits: an attack or Piercing Darkness with its Relic Cannon and Absolution.
const senna = (combo: string, items: string[] = [], mist = 0, target: TargetSpec = { maxHp: 1000, armor: 0, mr: 0 }) =>
  simulate(data, { champion: "Senna", level: 18, items, runes: [5008, 5008], options: { mist }, combo, target });
const sennaHits = (r: ReturnType<typeof simulate>) => {
  const hits = new Map<number, number>();
  for (const e of r.events) hits.set(e.castId, (hits.get(e.castId) ?? 0) + e.final!);
  return [...hits.values()];
};
/** Within what the dummy's numbers round away. */
const shown = (actual: number[], expected: number[]) =>
  assert.ok(actual.length === expected.length && actual.every((x, i) => Math.abs(x - expected[i]) < 1), `${actual.map((x) => x.toFixed(1))} for ${expected}`);
const swords = Array(6).fill("B. F. Sword");

test("Senna's Piercing Darkness applies Relic Cannon with the other on-hit effects, worked out by the health it finds (practice tool: 149; 241 with Blade of the Ruined King)", () => {
  shown(sennaHits(senna("AA")), [73]);
  shown(sennaHits(senna("Q")), [149]);
  assert.deepEqual(
    senna("Q").events.map((e) => e.label),
    ["Piercing Darkness", "Relic Cannon"],
  );
  shown(sennaHits(senna("W")), [240]);
  shown(sennaHits(senna("R")), [562]);
  // Blade of the Ruined King's 6% is of the dummy's 1000, on Piercing Darkness as on an attack.
  shown(sennaHits(senna("Q", ["Blade of the Ruined King"])), [241]);
  shown(sennaHits(senna("AA", ["Blade of the Ruined King"])), [181]);
  assert.ok(near(senna("Q", ["Blade of the Ruined King"]).events.find((e) => e.label === "Mist's Edge")!.raw, 60));
  // Relic Cannon doesn't crit: 160% of her AD and its 20%.
  shown(sennaHits(senna("AA!", Array(6).fill("Cloak of Agility"))), [109]);
});

test("Senna's crits with Infinity Edge deal 182.5%, not 80% of its 230% (practice tool: 183% in her tooltip, a crit of 248 at 135.8 AD and 275 with Relic Cannon)", () => {
  const r = senna("AA!", ["Infinity Edge", ...Array(5).fill("Cloak of Agility")]);
  near2(r.stats.critChance, 1);
  shown([r.events[0].raw], [248]);
  shown([r.totalDamage], [275]);
  near2(r.events[0].raw / r.stats.ad, 1.825);
  near2(senna("AA!", Array(6).fill("Cloak of Agility")).events[0].raw / 60.8, 1.6);
});

test("An ability's on-hit effects are worked out as its hit lands, by the health it finds, and dealt after its damage (Ezreal's Mystic Shot with Blade of the Ruined King)", () => {
  const r = simulate(data, { champion: "Ezreal", level: 11, items: ["Blade of the Ruined King"], combo: "Q", target: dummy });
  assert.deepEqual(
    r.events.map((e) => e.label),
    ["Mystic Shot", "Mist's Edge"],
  );
  assert.ok(near(r.events[1].raw, data.items[3153].dataValues.RangedValue * dummy.maxHp));
});

test("Senna's Absolution takes its share of the health the hit that consumes the mark found, an attack's or Piercing Darkness's, and of what Last Embrace or Dawning Shadow left (practice tool)", () => {
  // Two attacks: 361, then 425 with 10% of the 639 the first left (786 in all).
  const two = senna("AA AA", swords);
  shown(sennaHits(two), [361, 425]);
  near2(two.events.find((e) => e.label === "Absolution")!.raw, 0.1 * (1000 - sennaHits(two)[0]));
  shown([two.totalDamage], [786]);
  // Piercing Darkness consumes it as an attack does, and marks as one (with 1 and 2 Mist, as measured).
  shown(sennaHits(senna("AA Q", swords, 1)), [362, 405]);
  shown([senna("AA Q", swords, 1).totalDamage], [767]);
  shown(sennaHits(senna("Q AA", swords, 2)), [341.5, 428.5]);
  shown([senna("Q AA", swords, 2).totalDamage], [770]);
  // Last Embrace and Dawning Shadow mark (3 and 4 Mist): the attack after them deals 151 and 119.
  shown(sennaHits(senna("W wait{1s} AA", [], 3)).slice(1), [151]);
  shown(sennaHits(senna("R AA", [], 4)).slice(1), [119.5]);
  // Last Embrace and Dawning Shadow consume it after their damage, for 10% of what they leave: with Black
  // Cleaver (no armor to shred) and 48 and 49 Mist, 170 then 364 (535 in all), and 171 then 673 (845).
  // (Attacks that didn't crit: 40 Mist give her 20% crit chance.)
  const w = senna("AA? W", ["Black Cleaver"], 48);
  shown(sennaHits(w), [170, 364]);
  shown([w.totalDamage], [535]);
  const absolution = w.events.find((e) => e.label === "Absolution")!;
  near2(absolution.raw, 0.1 * absolution.targetHpBefore!);
  const ult = senna("AA? R", ["Black Cleaver"], 49);
  shown(sennaHits(ult), [171, 673.5]);
  shown([ult.totalDamage], [845]);
  // One alone marks and no more, the root of Last Embrace neither.
  for (const step of ["AA", "Q", "W", "R"]) assert.ok(!senna(step).events.some((e) => e.label === "Absolution"), step);
});

test("Kraken Slayer's Bring It Down goes by the health missing before the hit that fires it, an attack's or an ability's that applies on-hit effects (practice tool: Senna's third attack 387 at 53 Mist, Piercing Darkness as the third hit 427 at 51)", () => {
  const third = (combo: string, mist: number) => {
    const r = senna(combo, ["Kraken Slayer"], mist);
    const kraken = r.events.find((e) => e.label === "Bring It Down")!;
    const hit = r.events.filter((e) => e.castId === kraken.castId);
    return { kraken, found: hit[0].targetHpBefore!, shows: hit.reduce((sum, e) => sum + e.final!, 0) };
  };
  // Taken after the hit's damage they'd be 404 and 449.
  const attack = third("AA? AA? AA?", 53);
  const q = third("AA? AA? Q", 51);
  shown([attack.shows], [387]);
  shown([q.shows], [427]);
  // 160 at 18 for a ranged champion, and up to 75% more by the health missing as the hit lands.
  const more = data.items[6672].dataValues.MaxAmpNumber - 1;
  for (const { kraken, found } of [attack, q]) assert.ok(near(kraken.raw, 160 * (1 + more * (1 - found / 1000))), `${kraken.raw} at ${found}`);
});

test("Senna's mark lasts 4s, and its target can't be marked for 4s (at 18) once it's consumed: of 8 attacks the 2nd and the 7th (practice tool: 169 and 122)", () => {
  const hits = sennaHits(senna("AA*8", [], 5));
  shown(hits, [77.5, 169.5, 77.5, 77.5, 77.5, 77.5, 122, 77.5]);
  assert.ok(senna("AA wait{2.5s} AA").events.some((e) => e.label === "Absolution"));
  assert.ok(!senna("AA wait{4.5s} AA").events.some((e) => e.label === "Absolution"));
});

test("Senna's Relic Cannon adds a Black Cleaver stack of its own: two an attack (practice tool: 88 armor of 100 after one)", () => {
  const r = senna("AA AA", ["Black Cleaver"], 0, { maxHp: 3000, armor: 100, mr: 0 });
  assert.deepEqual(
    r.events.map((e) => [e.label, Math.round(e.effectiveResist!)]),
    [
      ["Attack", 100],
      ["Relic Cannon", 94],
      ["Attack", 88],
      ["Absolution", 82],
      ["Relic Cannon", 82],
    ],
  );
  // Absolution adds none: 4 after two attacks (76 armor in the practice tool).
  const third = senna("AA AA AA", ["Black Cleaver"], 0, { maxHp: 3000, armor: 100, mr: 0 });
  assert.equal(Math.round(bySource(third, "AA")[2].effectiveResist!), 76);
});

test("Piercing Darkness's cooldown: a second off with each attack, and with its own hit (practice tool: 14s from a cast, ready as the 7th attack after it fires)", () => {
  const starts = (combo: string) => senna(combo, [], 0, dummy).timeline.map((t) => t.start);
  near2(starts("Q Q")[1], 14);
  const attacks = senna("Q AA*7 Q", [], 0, dummy);
  near2(attacks.timeline[8].start, bySource(attacks, "AA")[6].time);
});

test("Senna's windup is 0.5s at level 1 and 0.35s at 18 at base attack speed, and takes 60% of what attack speed would change it by (game data, wiki); Piercing Darkness casts in 80% of it", () => {
  const timing = (level: number, items: string[] = []) => new Sim(data, { champion: "Senna", level, items, combo: [], target: dummy }).attackTiming();
  near2(timing(1).windup, 0.5);
  near2(timing(1).period, 1.6);
  // At 18 her level's attack speed alone: 0.35s at 0.625, and 60% of the way to the 0.273s of 0.802.
  const at18 = timing(18);
  near2(at18.windup, 0.35 + 0.6 * ((0.35 / 1.6) * at18.period - 0.35));
  assert.ok(Math.abs(at18.windup - 0.304) < 1e-3, `${at18.windup}`);
  // Past 18 it shortens with attack speed only.
  const at20 = timing(20);
  near2(at20.windup, 0.35 + 0.6 * ((0.35 / 1.6) * at20.period - 0.35));
  const q = senna("Q AA", [], 0, dummy);
  assert.ok(Math.abs(q.timeline[0].end - 0.8 * q.timeline[1].end + 0.8 * q.timeline[1].start) < 1e-6);
  near2(q.timeline[1].start, q.timeline[0].end);
});

test("A windup that attack speed changes by a share only (the data's ratio, the wiki's windup modifier): Thresh's by a quarter, Ahri's wholly", () => {
  const timing = (champion: string, items: string[]) => new Sim(data, { champion, level: 11, items, combo: [], target: dummy }).attackTiming();
  const thresh = data.champions.Thresh.stats;
  const share = 0.3 + thresh.attackWindupOffset;
  assert.equal(thresh.attackWindupScaling, 0.25);
  const t = timing("Thresh", ["Berserker's Greaves"]);
  near2(t.windup, share / thresh.attackSpeed + 0.25 * (share * t.period - share / thresh.attackSpeed));
  assert.ok(t.windup > share * t.period);
  const a = timing("Ahri", ["Berserker's Greaves"]);
  near2(a.windup, a.period * (0.3 + data.champions.Ahri.stats.attackWindupOffset));
});
