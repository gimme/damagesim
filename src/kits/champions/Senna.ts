import type { ChampionKit } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";

// Senna — patch 16.24, her hits as the practice tool shows them.
// Absolution: attacks and abilities mark an enemy champion; the next hit consumes the mark for
// % current health physical damage, of the health that hit found, then the target is immune to marks
// for 6/5/4s (by level).
// Mist stacks are an option (AD, and every 20 stacks attack range + crit chance).

/** Shorten the remaining cooldown of an ability (no-op if it is ready). */
function reduceCooldown(sim: Sim, slot: "Q" | "W" | "E" | "R", seconds: number) {
  const key = `ability:${slot}`;
  const left = sim.cooldownReadyAt(key) - sim.time;
  if (left > 0) sim.startCooldown(key, Math.max(0, left - seconds));
}

const kit: ChampionKit = {
  id: "Senna",
  status: "curated",
  notes: [
    'Mist stacks (option "mist") grant AD; every 20 stacks +20 range and +10% crit chance. Stacks gained during the combo are ignored.',
    "Senna's critical strikes deal 80% of normal crit damage (Absolution CritDamageMod).",
    "Absolution: the first attack/ability hit marks the target for 4s; the next hit consumes it for % current health physical damage, of its health before that hit's damage. Afterwards the target is immune to marks for 6/5/4s (by level).",
    "Every attack deals an extra 20% AD physical damage on-hit (Relic Cannon), and so does Piercing Darkness, which applies on-hit effects; each of them takes 1s off Piercing Darkness's cooldown, its own hit too (14s from a cast that hits).",
    "Relic Cannon adds a Black Cleaver stack of its own: two an attack.",
  ],
  options: [{ key: "mist", icon: "P", label: "Mist stacks", default: 40, min: 0, max: 400, step: 1, description: "Absolution stacks collected so far." }],
  buffStacks: { "{e88568f8}": "opt.mist" },
  stats: ({ opt, evalExpr }) => {
    const tiers = Math.floor(opt.mist / evalExpr("P.dv.StacksForBonus"));
    return {
      ad: opt.mist * evalExpr("P.dv.ADPerStack"),
      critChance: (tiers * evalExpr("P.dv.BonusCritChance")) / 100,
      range: tiers * evalExpr("P.dv.BonusRange"),
    };
  },
  attack: {
    critMultiplier: "critDamage * P.dv.CritDamageMod",
    // An on-hit effect, Piercing Darkness's too (149 from a Q of 136 at 61 AD); with Black Cleaver an attack leaves two stacks.
    onHit: [{ id: "relic", label: "Relic Cannon", type: "physical", amount: "P.calc.BonusOnHitDamage", proc: true, carve: true }],
    onHitEffect: true,
  },
  marks: [
    {
      id: "absolution",
      label: "Absolution",
      maxStacks: 2,
      duration: "P.dv.MarkDuration",
      appliedBy: ["attack", "Q", "W", "R"],
      atMax: {
        consume: true,
        // Per-target immunity after a proc (6/5/4s by level).
        cooldown: "P.calc.DebuffDuration",
        // Of the health the hit found: an attack's, Piercing Darkness's, and an attack's after Last Embrace or Dawning Shadow.
        components: [{ id: "siphon", label: "Absolution", type: "physical", amount: "P.calc.BonusCurentHealthDamage / 100 * target.hpBefore", proc: true }],
      },
    },
  ],
  abilities: {
    Q: {
      // Wiki: 80% of her attack windup.
      castTime: "0.8 * windup",
      cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
      notes: ["Applies on-hit effects and triggers on-attack effects on the target (wiki), its own cooldown's second off among them."],
      components: [{ id: "bolt", label: "Piercing Darkness", type: "physical", amount: "calc.TotalDamage", aoe: true, onHit: true, onAttack: true }],
    },
    W: {
      notes: ["The root lands DelayTime (1s) after the hit."],
      cc: [{ kind: "immobilize", duration: "dv.RootDuration", delay: "dv.DelayTime" }],
      components: [{ id: "mist", label: "Last Embrace", type: "physical", amount: "calc.Damage", travel: true }],
    },
    // Wiki: camouflaged once the cast time is over; broken, she regains it after 1.75s without
    // attacking or casting (the data's DurationBeforeRestealth is 1.5).
    E: { noTarget: true, stealth: { camouflage: true, duration: "dv.BuffDuration", regain: 1.75 }, components: [] },
    R: {
      // The beam fires after the 1s charge, although the wiki marks it {{Effect at cast time start}},
      // and flies to the target at its speed.
      components: [{ id: "beam", label: "Dawning Shadow", type: "physical", amount: "calc.TotalDamage", aoe: true, travel: true }],
    },
  },
  hooks: {
    // On-attack: an attack's, and Piercing Darkness's own as it hits (its cooldown 14s then).
    onAttack(sim, atk) {
      if (atk.phantom || !atk.onAttack) return;
      if (sim.rankOf("Q") > 0) reduceCooldown(sim, "Q", sim.evalExpr("Q.dv.CDReductionOnHit", { slot: "Q" }));
    },
  },
};
export default kit;
