import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";

// Annie — patch 16.20.
// Pyromania: every ability cast adds a stack; with 4 stacks the next Q, W or R stuns (counter
// 'annieStacks', starting from the 'pyromania' option).
// When each stunning ability's hit lands, from the cast's start.
const STUNNING: Record<string, string> = { Q: "castTime + reach / missileSpeed", W: "castTime", R: "castTime" };

// Tibbers on the target: his landing, his aura, and his attacks while enraged.
const tibbers: ComponentSpec[] = [
  { id: "burst", label: "Summon: Tibbers", type: "magic", amount: "calc.InitialBurstDamage", aoe: true },
  {
    id: "aura",
    label: "Tibbers (aura)",
    type: "magic",
    amount: "calc.TibbersAuraDamage / 4",
    hits: 16,
    maxHits: 180,
    interval: 0.25,
    delay: 0.25,
    aoe: true,
    dot: true,
    pet: true,
  },
  { id: "claw", label: "Tibbers (attack)", type: "magic", amount: "calc.TibbersAADamage", hits: 4, maxHits: 4, interval: 0.65, delay: 0.3, pet: true },
];
// Calmed down: at his own attack speed from the fourth on, where he's left to attack.
const calmAttacks: ComponentSpec = {
  id: "clawCalm",
  label: "Tibbers (attack)",
  type: "magic",
  amount: "calc.TibbersAADamage",
  hits: 1,
  // Until his 45s are up.
  maxHits: "floor((45 - 0.3 - 3 * 0.65) * 0.625)",
  interval: "1 / 0.625",
  delay: "0.3 + 3 * 0.65 + 1 / 0.625",
  pet: true,
};

const kit: ChampionKit = {
  id: "Annie",
  status: "curated",
  options: [
    {
      key: "pyromania",
      icon: "P",
      label: "Pyromania stacks at start",
      default: 4,
      min: 0,
      max: 4,
      description: "4 = the first Q/W/R stuns (Annie starts and respawns with the stun ready).",
    },
  ],
  notes: [
    'Pyromania: the stunning Q/W/R is chosen automatically from the stack count (option "pyromania").',
    "Tibbers: initial burst, aura every 0.25s and his attacks; 4s of Tibbers on the target by default, or the step's seconds (R{10s}), up to his 45. He attacks all that time; R:chase when he only does while enraged, moved about after it (his aura still burns the target).",
  ],
  stats: ({ ranks, evalExpr }) => (ranks.R > 0 ? { magicPenPercent: [evalExpr("R.dv.RPercentPenBuff")] } : {}),
  abilities: {
    P: { notes: ["Stun from Pyromania is applied by the hook on the 5th ability cast."] },
    Q: {
      components: [{ id: "fireball", label: "Disintegrate", type: "magic", amount: "calc.TotalDamage", travel: true }],
    },
    W: {
      components: [{ id: "cone", label: "Incinerate", type: "magic", amount: "calc.TotalDamage", aoe: true }],
    },
    E: {
      notes: [
        "Shield on Annie or an ally. An enemy that damages the shield takes its reflect damage, once a cast: the target does when the step says so (E:reflect).",
      ],
      components: [],
      variants: {
        reflect: {
          label: "reflect",
          note: "The target damages the shield and takes its reflect damage.",
          components: [{ id: "reflect", label: "Molten Shield (reflect)", type: "magic", amount: "calc.DamageReturn" }],
        },
      },
    },
    R: {
      notes: [
        "Passive: % magic penetration. Tibbers aura ticks every 0.25s (per-second damage / 4).",
        "Tibbers is enraged for 3s as he's summoned, attacking with decaying attack speed (≈1.74 → 0.74 over 5 attacks): modeled as 4 attacks 0.65s apart, then one every 1.6s at his own 0.625 attack speed (wiki).",
        "He attacks for as long as he's on the target. R:chase when he only does while enraged: after it Annie moves him about, his aura burning the target for the step's seconds without his attacks.",
      ],
      // How long Tibbers is on the target.
      variableDuration: "target",
      components: [...tibbers, calmAttacks],
      variants: {
        chase: {
          label: "chase",
          note: "Annie moves Tibbers about once his enrage is over: he attacks only while enraged, and his aura burns the target for the step's seconds.",
          components: tibbers,
        },
      },
    },
  },
  hooks: {
    onStart(sim) {
      sim.setCounter("annieStacks", sim.opt.pyromania ?? 4);
    },
    onCast(sim, cast) {
      if (cast.slot === "P") return;
      const stacks = sim.counter("annieStacks");
      const max = sim.evalExpr("P.dv.MaxStacks", { slot: "P" });
      if (stacks >= max && cast.slot in STUNNING) {
        sim.setCounter("annieStacks", 0);
        if (!cast.hitsTarget) return;
        const duration = sim.evalExpr("P.calc.StunDuration", { slot: "P" });
        sim.schedule(sim.evalExpr(STUNNING[cast.slot], { slot: cast.slot }), () => sim.applyCC("immobilize", duration, cast.castId, cast.slot));
        return;
      }
      sim.setCounter("annieStacks", Math.min(max, stacks + 1));
    },
  },
};
export default kit;
