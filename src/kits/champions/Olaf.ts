import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";
import { SELF_HP, selfHp } from "../../engine/effects.ts";

// Olaf — patch 16.20.
// The axe flies to the target, up to 1000 units (wiki; the data's range is its 425 minimum), at the
// missile's speed.
const UNDERTOW: ComponentSpec[] = [
  { id: "axe", label: "Undertow", type: "physical", amount: "calc.TotalDamage", travel: "min(distance, 1000) / missileSpeed" },
];

const kit: ChampionKit = {
  id: "Olaf",
  status: "curated",
  notes: [
    "Berserker Rage: bonus attack speed scales linearly with your missing health, reaching the maximum at 30% health (MaxStatsThreshold). Set option self.hpPercent (default: full health).",
    "Olaf picks up Undertow's axe by default, which cuts its cooldown to Q.dv.MinimumCooldown s; Q:nopickup leaves it on the ground, for the full cooldown.",
    "Ragnarok's duration is kept up by attacks / Reckless Swing on the champion (each hit refreshes it to at least 2.5 s).",
  ],
  options: [{ ...SELF_HP, icon: "P" }],
  stats: ({ opt, ranks, evalExpr }) => {
    const missing = 1 - selfHp(opt);
    const frac = Math.min(1, Math.max(0, missing / (1 - evalExpr("P.dv.MaxStatsThreshold"))));
    return {
      attackSpeed: evalExpr("P.calc.MaxAttackSpeed") * frac,
      ...(ranks.R > 0 ? { armor: evalExpr("R.dv.Resists"), mr: evalExpr("R.dv.Resists") } : {}),
    };
  },
  abilities: {
    Q: {
      // Picking up the axe reduces the cooldown to MinimumCooldown.
      cooldown: "dv.MinimumCooldown",
      cc: [{ kind: "slow", duration: "dv.MaxSlowDuration" }],
      debuff: { id: "undertow", label: "Undertow shred", duration: "dv.DebuffDuration", armorReduction: "dv.ShredAmount" },
      components: UNDERTOW,
      variants: {
        nopickup: { label: "axe not picked up", cooldown: "cooldown", components: UNDERTOW, note: "The axe stays on the ground: Undertow's full cooldown." },
      },
    },
    W: {
      noTarget: true,
      buff: { id: "toughItOut", label: "Tough It Out", duration: "dv.Duration", stats: { attackSpeed: "dv.Attackspeed" } },
    },
    E: {
      notes: ["Basic attacks reduce the cooldown by 1 s."],
      components: [{ id: "swing", label: "Reckless Swing", type: "true", amount: "calc.TotalDamage" }],
    },
    R: {
      noTarget: true,
      buff: { id: "ragnarok", label: "Ragnarok", duration: "dv.Duration", stats: { ad: "calc.AD" } },
    },
  },
  hooks: {
    afterDamage(sim, inst) {
      if (inst.fromMark) return;
      const isAttack = inst.flags.attack;
      const isE = inst.flags.slot === "E" && inst.flags.kind === "ability";
      if (!isAttack && !isE) return;
      // Attacks lower Reckless Swing's cooldown.
      if (isAttack) {
        const ready = sim.cooldownReadyAt("ability:E");
        if (ready > sim.time) sim.startCooldown("ability:E", ready - sim.time - sim.evalExpr("E.dv.ChampionRefresh", { slot: "E" }));
      }
      // Ragnarok extension.
      const r = sim.getBuff("ragnarok");
      if (r) r.expires = Math.max(r.expires, sim.time + sim.evalExpr("R.dv.DurationExtension", { slot: "R" }));
    },
  },
};
export default kit;
