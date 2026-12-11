import type { ChampionKit } from "../../engine/kit-types.ts";

// Yuumi — patch 16.20.
const kit: ChampionKit = {
  id: "Yuumi",
  status: "curated",
  notes: [
    "Yuumi is assumed Attached (her usual state): Prowling Projectile is steered and accelerates for the empowered damage; Q:unattached is the plain missile. She cannot attack while Attached.",
    "Best Friend bonuses (ally on-hit, enhanced heals) and all healing/shielding are not modeled; You and Me!'s adaptive-stat sharing goes to the ally.",
  ],
  abilities: {
    Q: {
      variants: {
        unattached: {
          label: "unattached",
          cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
          components: [{ id: "missile", label: "Prowling Projectile", type: "magic", amount: "calc.TotalMissileDamage", travel: true }],
        },
      },
      cc: [{ kind: "slow", duration: "dv.EmpoweredSlowDuration" }],
      // Wiki: steered for TimeToAfterburners (1.35s), then it accelerates for 0.5s, its longest flight:
      // the data's MissileLifetime (1.85s).
      components: [
        {
          id: "empowered",
          label: "Prowling Projectile (empowered)",
          type: "magic",
          amount: "calc.TotalMissileDamageEmpowered",
          travel: "dv.MissileLifetime",
        },
      ],
    },
    W: { noTarget: true, notes: ["Attach to an ally; no damage."], components: [] },
    E: {
      noTarget: true,
      cooldown: 10, // missing from the data; wiki: 10s
      notes: ["Unattached: shields Yuumi and grants her attack speed (Attached: affects the ally instead)."],
      buff: { id: "yuumiE", label: "Zoomies", duration: "dv.MSDuration", stats: { attackSpeed: "calc.TotalAttackSpeed / 100" } },
    },
    R: {
      notes: [
        "Five waves; a target already hit takes 25% damage (MultiMissileReduction) from later waves. All of them hit by default: the step's count is how many do before the target is out of their path, the first so many (R{3}).",
      ],
      // Not how many she fires but how many reach the target.
      variableCount: "waves",
      cc: [{ kind: "slow", duration: "dv.CCDuration" }],
      components: [
        { id: "first", label: "Final Chapter (first wave)", type: "magic", amount: "calc.TotalMissileDamage", aoe: true, travel: true },
        {
          id: "waves",
          label: "Final Chapter (later waves)",
          type: "magic",
          amount: "calc.MultiMissileTotal",
          hits: "dv.NumberOfWaves - 1",
          maxHits: "dv.NumberOfWaves - 1",
          interval: "dv.TimeBetweenWaves",
          delay: "dv.TimeBetweenWaves",
          travel: true,
          aoe: true,
        },
      ],
    },
  },
};
export default kit;
