import type { ChampionKit } from "../../engine/kit-types.ts";

// Xerath — patch 16.20.
const kit: ChampionKit = {
  id: "Xerath",
  status: "curated",
  notes: ["Mana Surge (mana restore) has no damage and is not modeled."],
  abilities: {
    Q: {
      // Typical charge ≈1s plus the 0.528s release lock before the beam fires (wiki). Damage does not
      // depend on charge time.
      castTime: 1.5,
      notes: ["Cast time = ~1s charge + 0.528s release (approximation for a mid-range Arcanopulse)."],
      components: [{ id: "beam", label: "Arcanopulse", type: "magic", amount: "calc.TooltipTotalDamage", aoe: true }],
    },
    W: {
      cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
      notes: ['Default: outer area. "W:center" = sweet spot (more damage, stronger slow).'],
      components: [{ id: "blast", label: "Eye of Destruction", type: "magic", amount: "calc.TotalDamage", aoe: true, delay: "dv.DamageDelay" }],
      variants: {
        center: {
          label: "center",
          cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
          components: [
            { id: "blast", label: "Eye of Destruction (center)", type: "magic", amount: "calc.SweetSpotTotalDamage", aoe: true, delay: "dv.DamageDelay" },
          ],
        },
      },
    },
    E: {
      notes: ["Stun scales with the distance the orb travels to the target (wiki: up to the maximum at 1050 units)."],
      cc: [{ kind: "immobilize", duration: "lerp(dv.MinStunDuration, dv.MaxStunDuration, min(1, reach / 1050))" }],
      components: [{ id: "orb", label: "Shocking Orb", type: "magic", amount: "calc.TooltipTotalDamage", travel: true }],
    },
    R: {
      // Each step is one missile. The first takes the 0.5s before he can recast (wiki) and fires as
      // they end; a later one fires at once, dv.CDPerShot after the one before it at the earliest,
      // while the channel's dv.Duration lasts. dv.NumberOfShots at most.
      recasts: "dv.NumberOfShots",
      castTime: "recast == 1 ? castTime + 0.5 : 0",
      recastDelay: "castTime + dv.CDPerShot",
      recastWindow: "dv.Duration",
      notes: [
        "One R step = one missile, landing 0.627s after it's fired (wiki), dv.CDPerShot s after the one before; the first takes the 0.5s before he can recast. dv.NumberOfShots of them at most: the whole of it at this rank is that many R steps.",
        "Each missile that hits the champion raises the damage of those after it in the channel by calc.RampDamageCalc (wiki).",
      ],
      components: [
        {
          id: "shot",
          label: "Rite of the Arcane",
          type: "magic",
          amount: "calc.TooltipTotalDamage + calc.RampDamageCalc * stacks.xerathRite",
          travel: 0.627,
          aoe: true,
        },
      ],
    },
  },
  hooks: {
    onCast(sim, cast) {
      // A new channel starts without the last one's ramp.
      if (cast.slot === "R" && cast.recast === 1) sim.setCounter("xerathRite", 0);
    },
    afterDamage(sim, inst) {
      // A missile that hit: the next ones deal more.
      if (inst.flags.slot === "R" && inst.flags.kind === "ability" && !inst.fromMark) sim.setCounter("xerathRite", sim.counter("xerathRite") + 1);
    },
  },
};
export default kit;
