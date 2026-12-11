import type { ChampionKit } from "../../engine/kit-types.ts";

// Cassiopeia — patch 16.20.
// Poisoned state (Q / W) is a debuff that Twin Fang reads for its bonus damage.
const BLAST_DELAY = 0.4; // wiki: Noxious Blast explodes 0.4s after the cast time
const kit: ChampionKit = {
  id: "Cassiopeia",
  status: "curated",
  notes: [
    "Noxious Blast explodes 0.4s after the cast (wiki) and poisons for Q.dv.PoisonDuration s in Q.dv.NumDamageTicks equal ticks.",
    "Miasma ticks 19 times over W.dv.CloudDuration s for a quarter of the per-second damage each (wiki: 19 ticks, not 20). The target is assumed to stay in the clouds, grounded and slowed, for 2s (7 ticks): the step's seconds are how long it does (W{5s} for all of them). Poison is assumed to last 1s (W.dv.PoisonDuration) after it's out of them.",
    "Twin Fang adds its poisoned bonus when the target is Poisoned (Q or W) at impact; like in game it waits for a pending Noxious Blast to explode first.",
    "Petrifying Gaze assumes the target faces Cassiopeia (stun rather than slow).",
  ],
  hooks: {
    // Remember when the last Noxious Blast explodes: Twin Fang waits for it (wiki).
    onCast(sim, cast) {
      if (cast.slot === "Q" && cast.hitsTarget) sim.setCounter("cassBlastAt", sim.time + sim.spellFor("Q").castTime + BLAST_DELAY);
    },
  },
  abilities: {
    Q: {
      debuff: { id: "cassPoison", label: "Poisoned", duration: "dv.PoisonDuration", applyBeforeHit: true },
      components: [
        {
          id: "blast",
          label: "Noxious Blast",
          type: "magic",
          amount: "calc.TooltipTotalDamage / dv.NumDamageTicks",
          hits: "dv.NumDamageTicks",
          maxHits: "dv.NumDamageTicks",
          interval: "dv.PoisonDuration / dv.NumDamageTicks",
          delay: BLAST_DELAY,
          aoe: true,
          dot: true,
        },
      ],
    },
    W: {
      // Grounded + slowed while in the clouds, and poisoned a while longer.
      cc: [
        { kind: "impair", duration: "seconds" },
        { kind: "slow", duration: "seconds" },
      ],
      debuff: { id: "cassPoison", label: "Poisoned", duration: "seconds + dv.PoisonDuration", applyBeforeHit: true },
      // Not the player's choice but the target's way out of the clouds.
      variableDuration: "target",
      components: [
        {
          id: "cloud",
          label: "Miasma",
          type: "magic",
          amount: "calc.DamagePerSecond / 4",
          hits: "floor(2 * 19 / dv.CloudDuration)",
          maxHits: 19,
          interval: "dv.CloudDuration / 19",
          delay: "dv.CloudDuration / 19",
          travel: true,
          aoe: true,
          dot: true,
        },
      ],
    },
    E: {
      components: [
        {
          id: "fang",
          label: "Twin Fang",
          type: "magic",
          amount: "calc.BasicDamage + (debuff.cassPoison ? calc.BonusPoisonedDamage : 0)",
          // Lands after flying to the target, or once a pending Noxious Blast explodes.
          delay: "max(0, stacks.cassBlastAt - time - castTime - reach / missileSpeed)",
          travel: true,
          condition: "bonus if Poisoned",
        },
      ],
    },
    R: {
      cc: [{ kind: "immobilize", duration: "dv.RCCDuration" }],
      components: [{ id: "gaze", label: "Petrifying Gaze", type: "magic", amount: "calc.RDamage", aoe: true }],
    },
  },
};
export default kit;
