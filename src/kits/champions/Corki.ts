import type { ChampionKit } from "../../engine/kit-types.ts";

// Corki — patch 16.20.
// Valkyrie's dash: to the target at 650 + movement speed (DashSpeedBase, DashSpeedRatio).
const W_DASH = "reach / (dv.DashSpeedBase + dv.DashSpeedRatio * ms)";
const kit: ChampionKit = {
  id: "Corki",
  status: "curated",
  options: [{ key: "rCycle", icon: "MissileBarrage#1", label: "Missiles fired since the last Big One", default: 0, min: 0, max: 2 }],
  notes: [
    "Hextech Munitions: attacks deal P.calc.BasicAttackTOOLTIP bonus true damage (affected by crits). The Spellblade part is not modeled.",
    'Valkyrie: the target is assumed to burn for 3 of the 5 half-second ticks, a patch crossed and the second its burn lingers; the step\'s seconds are how long it does, from the cast (W{2s}), at most all 5 for the full "up to" damage. Special Delivery (the Package) is not modeled.',
    "Gatling Gun: 16 ticks over 4s, for a target kept in the cone all the while by default: the step's seconds are how long it is (E{2s}). The full armor/MR shred (4 stacks) is applied from the 4th tick and lasts 2s after the spray.",
    "Missile Barrage: every third cast is a Big One, cast by itself (R:big; counts casts, option rCycle sets the starting point). Ammo recharge is not modeled.",
  ],
  attack: {
    onHit: [{ id: "munitions", label: "Hextech Munitions", type: "true", amount: "P.calc.BasicAttackTOOLTIP", canCrit: true }],
  },
  hooks: {
    // Big One every third Missile Barrage cast: count casts (kit expressions can't count casts themselves).
    onStart(sim) {
      sim.setCounter("corkiMissile", sim.opt.rCycle ?? 0);
    },
    onCast(sim, cast) {
      if (cast.slot === "R") sim.setCounter("corkiMissile", sim.counter("corkiMissile") + 1);
    },
  },
  abilities: {
    Q: {
      components: [{ id: "bomb", label: "Phosphorus Bomb", type: "magic", amount: "calc.TotalDamage", aoe: true, travel: true }],
    },
    W: {
      dash: true,
      // Wiki: Gatling Gun can be cast during the dash.
      attackLockout: W_DASH,
      castLockout: { Q: W_DASH, R: W_DASH },
      // Not the player's choice but the target's way out of the fire.
      variableDuration: "target",
      components: [
        {
          id: "burn",
          label: "Valkyrie (burn)",
          type: "magic",
          amount: "calc.MaximumDamage / dv.MaximumTicks",
          hits: 3,
          maxHits: "dv.MaximumTicks",
          interval: "1 / dv.TicksPerSecond",
          // The patch under the target is dropped as the dash ends.
          delay: W_DASH,
          aoe: true,
          dot: true,
        },
      ],
    },
    E: {
      debuff: {
        id: "corkiShred",
        label: "Gatling Gun shred",
        afterHits: 4, // = E.dv.ShredCap stacks at one stack per tick
        // From the 4th tick, for as long as the target is in the cone and dv.ShredDuration more.
        duration: "seconds - (dv.ShredCap - 1) / dv.TicksPerSecond + dv.ShredDuration",
        armorReductionFlat: "-dv.ShredMax",
        mrReductionFlat: "-dv.ShredMax",
      },
      // How long the target is in the cone, which turns with Corki.
      variableDuration: "target",
      components: [
        {
          id: "spray",
          label: "Gatling Gun",
          type: "physical",
          amount: "calc.TotalDamage / (dv.SprayDuration * dv.TicksPerSecond)",
          hits: "dv.SprayDuration * dv.TicksPerSecond",
          maxHits: "dv.SprayDuration * dv.TicksPerSecond",
          interval: "1 / dv.TicksPerSecond",
          aoe: true,
        },
      ],
    },
    R: {
      // Fired at the target as the cast time starts (wiki: {{Effect at cast time start}}).
      components: [
        { id: "missile", label: "Missile Barrage", type: "physical", amount: "calc.RSmallMissileDamage", aoe: true, travel: "reach / missileSpeed - castTime" },
      ],
      variants: {
        big: {
          label: "Big One",
          icon: "MissileBarrage#1",
          // The third missile, counted before the cast is.
          when: "stacks.corkiMissile % 3 == 2",
          note: "Every third missile, cast by itself.",
          // Its range is 1500 (wiki).
          components: [
            {
              id: "missile",
              label: "Missile Barrage (Big One)",
              type: "physical",
              amount: "calc.RBigMissileDamage",
              aoe: true,
              travel: "min(distance, 1500) / missileSpeed - castTime",
            },
          ],
        },
      },
    },
  },
};
export default kit;
