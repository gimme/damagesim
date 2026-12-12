import type { ChampionKit } from "../../engine/kit-types.ts";

// Draven — patch 16.20.
const kit: ChampionKit = {
  id: "Draven",
  status: "curated",
  options: [
    {
      key: "adoration",
      icon: "P",
      label: "League of Draven (Adoration) stacks",
      default: 0,
      min: 0,
      max: 2000,
      description: "Whirling Death executes champions below this much health.",
    },
  ],
  buffStacks: { "{577427b5}": "opt.adoration" },
  notes: [
    "Spinning Axe: Q empowers the next attack and one more for each time its axe is caught, with bonus physical damage on top of the attack; the step says how many catches (Q{4}), 2 by default. The bonus is assumed not to crit.",
    "Whirling Death hits a lone champion twice (out and back, full damage each — the per-enemy reduction resets on reversal) and executes it if left below the Adoration stacks (option adoration).",
  ],
  abilities: {
    Q: {
      // Each catch re-empowers one more attack.
      variableCount: { unit: "catches", default: 2, max: 20 },
      buff: {
        id: "spinningAxe",
        label: "Spinning Axe",
        duration: "dv.AxeDuration * (1 + count)",
        empowerAttacks: {
          count: "1 + count",
          components: [{ id: "axe", label: "Spinning Axe", type: "physical", amount: "Q.calc.TotalDamage" }],
        },
      },
      noTarget: true,
    },
    W: {
      noTarget: true,
      buff: { id: "bloodRush", label: "Blood Rush", duration: "dv.AttackSpeedDuration", stats: { attackSpeed: "dv.AttackSpeed" } },
    },
    E: {
      cc: [
        { kind: "immobilize", duration: "dv.KnockbackDuration" },
        { kind: "slow", duration: "dv.SlowDuration" },
      ],
      components: [{ id: "standAside", label: "Stand Aside", type: "physical", amount: "calc.TotalDamage", aoe: true, travel: true }],
    },
    R: {
      // The axes fly to the target and reverse on hitting the champion, hitting it again as they turn.
      components: [
        { id: "out", label: "Whirling Death (out)", type: "physical", amount: "calc.RCalculatedDamage", aoe: true, travel: true },
        { id: "back", label: "Whirling Death (return)", type: "physical", amount: "calc.RCalculatedDamage", aoe: true, travel: true },
        {
          id: "execute",
          label: "Whirling Death (execute)",
          type: "true",
          amount: "calc.RPassiveTrueDamage",
          hits: "opt.adoration > 0 ? 1 : 0",
          travel: true,
          execute: true,
          condition: "target below Adoration stacks",
          note: "Execute after the return hit",
        },
      ],
    },
  },
};
export default kit;
