import type { ChampionKit } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";
import { effectiveResist, resistMultiplier } from "../../engine/damage.ts";

// Mel — patch 16.24.

const OVERWHELM = "P.dv.OverwhelmDuration";
const PROJECTILE = "Searing Brilliance (projectile)";
const STORED = "spell['MelR'].calc.PassiveFlatDamage + spell['MelR'].calc.PassiveStackDamage * stacks.overwhelm";

/** Overwhelm execute: once the stored damage (after MR) reaches the target's health, it is executed. */
function checkExecute(sim: Sim) {
  if (!sim.markStacks("overwhelm")) return;
  const stored = sim.evalExpr(STORED, { slot: "P" });
  const s = sim.stats;
  const red = sim.targetReductions();
  const mr = effectiveResist(
    { base: sim.target.baseMr, bonus: sim.target.bonusMr },
    { flat: red.mrFlat, percent: red.mrPercent },
    { percent: s.magicPenPercent, bonusPercent: s.bonusMagicPenPercent, flat: s.magicPenFlat },
  );
  sim.deal({
    source: "P",
    sourceLabel: "Searing Brilliance",
    label: "Overwhelm execute",
    type: "true",
    amount: stored * resistMultiplier(mr) * (1 - sim.target.damageReduction),
    flags: { kind: "ability", slot: "P", proc: true, execute: true },
  });
}

const kit: ChampionKit = {
  id: "Mel",
  status: "curated",
  notes: [
    "Overwhelm: every damage instance of Mel's attacks, passive projectiles and abilities adds a stack (5s, refreshed). When the stored damage (R.calc.PassiveFlatDamage + R.calc.PassiveStackDamage per stack, after MR) reaches the target's health, the target is executed.",
    "Each ability cast gives the next attack P.dv.PassiveBonusMissiles extra projectiles (max P.dv.MaxPassiveBonusMissiles, P.dv.BonusAttackDuration s); all are assumed to hit the target.",
    "Rebuttal's shield and move speed are not modeled. Its bolts need the target to fire projectiles into the nova: it fires none by itself, so how many is an option.",
    "Radiant Barrage hitting the target reduces its current cooldown by Q.calc.CDRefundChampHit.",
  ],
  options: [
    {
      key: "rebuttal",
      icon: "W",
      label: "Projectiles destroyed by Rebuttal",
      default: 0,
      min: 0,
      max: 7,
      description:
        "The target's projectiles (attacks and abilities) each Rebuttal destroys: it fires a bolt back for each, at most dv.MaxRetaliation at one enemy.",
    },
  ],
  marks: [
    {
      id: "overwhelm",
      label: "Overwhelm",
      maxStacks: 999,
      duration: OVERWHELM,
      appliedBy: ["attack", "onhit", "ability"],
      oncePerCast: false,
    },
  ],
  hooks: {
    onCast(sim, cast) {
      if (cast.slot === "P") return;
      // Searing Brilliance: each cast loads extra projectiles for the next attack.
      const active = sim.time <= sim.counter("melMissilesUntil");
      const max = sim.evalExpr("P.dv.MaxPassiveBonusMissiles", { slot: "P" });
      sim.setCounter("melMissiles", Math.min(max, (active ? sim.counter("melMissiles") : 0) + sim.evalExpr("P.dv.PassiveBonusMissiles", { slot: "P" })));
      sim.setCounter("melMissilesUntil", sim.time + sim.evalExpr("P.dv.BonusAttackDuration", { slot: "P" }));
    },
    onAttack(sim, atk) {
      if (!atk.fromAbility && !atk.phantom) sim.setCounter("melMissiles", 0);
    },
    afterDamage(sim, inst) {
      // The projectiles are proc damage (no mark stacks from the engine) but still apply Overwhelm.
      if (inst.flags.proc && inst.label === PROJECTILE)
        sim.setMarkStacks("overwhelm", (sim.markStacks("overwhelm") ?? 0) + 1, sim.evalExpr(OVERWHELM, { slot: "P" }));
      // Radiant Barrage: a champion hit takes time off its cooldown, once a cast.
      if (inst.flags.slot === "Q" && inst.flags.kind === "ability" && !inst.fromMark && sim.counter("melQ.refunded") !== inst.castId) {
        sim.setCounter("melQ.refunded", inst.castId);
        const left = sim.cooldownReadyAt("ability:Q") - sim.time;
        if (left > 0) sim.startCooldown("ability:Q", Math.max(0, left - sim.evalExpr("Q.calc.CDRefundChampHit", { slot: "Q" })));
      }
      // Marks are updated after afterDamage hooks: check the execute once this hit's stack is in.
      if (!inst.fromMark && (inst.flags.kind === "ability" || inst.flags.kind === "attack")) sim.schedule(0, () => checkExecute(sim));
    },
  },
  attack: {
    onHit: [
      {
        id: "radiance",
        label: PROJECTILE,
        type: "magic",
        amount: "P.calc.PassiveBonusMissileDamage",
        hits: "time <= stacks.melMissilesUntil ? stacks.melMissiles : 0",
        proc: true,
      },
    ],
  },
  abilities: {
    Q: {
      notes: [
        "All dv.Count bolts hit a target standing at the cast location (explosion radius dv.Radius, offsets ≤ 50): the first for calc.InitialDamage, the rest for calc.SubsequentDamage each.",
      ],
      components: [
        // Bolts fly to the target location at their speed, exploding as they land: the first after the
        // cast time, the last dv.PostCastTime later (wiki: 0.5s between the first and last explosion).
        { id: "first", label: "Radiant Barrage", type: "magic", amount: "calc.InitialDamage", travel: true, aoe: true },
        {
          id: "more",
          label: "Radiant Barrage (subsequent)",
          type: "magic",
          amount: "calc.SubsequentDamage",
          hits: "dv.Count - 1",
          maxHits: "dv.Count - 1",
          interval: "dv.PostCastTime / (dv.Count - 1)",
          delay: "dv.PostCastTime / (dv.Count - 1)",
          travel: true,
          aoe: true,
        },
      ],
    },
    W: {
      notes: [
        "The nova turns each projectile of an enemy's it destroys into a bolt and fires them back as it ends: the first for calc.InitialDamage, the rest for calc.SubsequentDamage each. Option \"rebuttal\": how many of the target's it destroys.",
      ],
      // The bolts home to the target at their speed (wiki) once the nova ends, dv.Duration after the cast.
      components: [
        {
          id: "bolt",
          label: "Rebuttal",
          type: "magic",
          amount: "calc.InitialDamage",
          hits: "min(1, opt.rebuttal)",
          delay: "dv.Duration",
          travel: "distance / missileSpeed",
          aoe: true,
        },
        {
          id: "more",
          label: "Rebuttal (subsequent)",
          type: "magic",
          amount: "calc.SubsequentDamage",
          hits: "min(opt.rebuttal, dv.MaxRetaliation) - 1",
          delay: "dv.Duration",
          travel: "distance / missileSpeed",
          aoe: true,
        },
      ],
    },
    E: {
      notes: [
        "The field goes with the orb (dv.AreaTicksPerSecond ticks per second), which stays 0.25s where its travel ends (the patch notes' End of Travel Linger Duration, which neither the data nor the wiki's page has). A target rooted by the orb takes the field as it passes over, dv.MaxAreaRadius ahead of the orb and behind it at the orb's speed, or as it stops next to one near the end of its range, and the 0.25s it lingers on one that's out of it (wiki): about 0.75s either way, the default (6 ticks). The step's seconds are how long the target is in it (E{0.5s}), at most the orb's whole flight and its stop for one that moves along with it.",
        "The root lasts dv.RootDurationMin to dv.RootDurationMax by how far the orb flew: assumed to grow evenly over its range.",
      ],
      // Not the player's choice but where the target is as the orb flies on: E{1s} is 1s in its field.
      variableDuration: "target",
      cc: [
        { kind: "immobilize", duration: "lerp(dv.RootDurationMin, dv.RootDurationMax, reach / castRange)" },
        { kind: "slow", duration: "seconds + dv.AreaSlowDuration" },
      ],
      components: [
        { id: "orb", label: "Solar Snare", type: "magic", amount: "calc.Damage", travel: true },
        {
          id: "area",
          label: "Solar Snare (area)",
          type: "magic",
          amount: "calc.AreaDamagePerSecond / dv.AreaTicksPerSecond",
          hits: "0.75 * dv.AreaTicksPerSecond",
          // The flight, the 0.25s the orb stays at its end, and the linger.
          maxHits: "floor(dv.AreaTicksPerSecond * (castRange / missileSpeed + 0.25 + dv.AreaSlowDuration))",
          interval: "1 / dv.AreaTicksPerSecond",
          // From the orb's arrival.
          delay: "1 / dv.AreaTicksPerSecond",
          travel: true,
          aoe: true,
          dot: true,
        },
      ],
    },
    R: {
      notes: ["Damage per Overwhelm stack on the target at impact."],
      components: [{ id: "eclipse", label: "Golden Eclipse", type: "magic", amount: "calc.UltFlatDamage + calc.UltStackDamage * stacks.overwhelm", aoe: true }],
    },
  },
};
export default kit;
