import type { ChampionKit } from "../../engine/kit-types.ts";

// Yorick — patch 16.20.
// Mist Walkers (passive) and the Maiden of the Mist (R) are pets: how long they attack the target is
// the step's seconds.
// Wiki, Pets: a Mist Walker's attack speed is 0.54 to 0.96 by level (taken as even steps), the Maiden's 1.
const WALKER_AS = "(0.54 + (0.96 - 0.54) * (min(level, 18) - 1) / 17)";
const MOST = 30; // a bound: the most seconds of attacks a step can ask for
const kit: ChampionKit = {
  id: "Yorick",
  status: "curated",
  notes: [
    "Mist Walkers: option ghouls (awakened by Mourning Mist, default 2) attack at 0.54 to 0.96 attacks a second by level (wiki), for the mark's duration by default, or for the step's seconds, how long they're on the target (E{8s}); R adds its own Mist Walkers.",
    "Maiden of the Mist attacks once a second (wiki), starting after the summon delay, and her Mist Walkers at their own speed: for 4s from then by default (5 of her attacks), or the step's seconds (R{12s}). While she is out, Yorick's attacks and Mourning Mist deal the mark's %max-health bonus (assumes the Maiden keeps the target marked).",
    "Last Rites heal, graves and Awakening recast are not modeled.",
  ],
  options: [{ key: "ghouls", icon: "P", label: "Mist Walkers attacking (from graves)", default: 2, min: 0, max: 4, step: 1 }],
  abilities: {
    Q: {
      resetsAttack: true,
      notes: ['Next attack deals bonus physical damage (write "Q AA").'],
      buff: {
        id: "yorickQ",
        label: "Last Rites",
        duration: "dv.BuffDuration",
        empowerAttacks: { count: 1, resetsAttack: true, components: [{ id: "rites", label: "Last Rites", type: "physical", amount: "Q.calc.BonusDamage" }] },
      },
    },
    W: { noTarget: true, notes: ["Wall of spirits; no damage."], components: [] },
    E: {
      cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
      debuff: { id: "yorickE", label: "Mourning Mist", duration: "dv.MarkDuration", armorReduction: "dv.ArmorShred" },
      // How long the Mist Walkers are on the target.
      variableDuration: "target",
      components: [
        { id: "mist", label: "Mourning Mist", type: "magic", amount: "calc.Calc_HealthDamage * target.maxHp", aoe: true, travel: true },
        {
          id: "maidenMark",
          label: "Maiden mark",
          type: "magic",
          amount: "R.dv.RMarkDamagePercent / 100 * target.maxHp",
          hits: "buff.yorickMaiden",
          maxHits: 1,
          travel: true,
          condition: "while the Maiden is out",
        },
        {
          id: "walkers",
          label: "Mist Walkers",
          type: "physical",
          amount: "P.calc.YorickPassiveGhoulDamage",
          hits: `floor(dv.MarkDuration * ${WALKER_AS} * opt.ghouls)`,
          maxHits: `floor(${MOST} * ${WALKER_AS} * opt.ghouls)`,
          interval: `1 / (${WALKER_AS} * max(1, opt.ghouls))`,
          // Raised from the graves 1s after the mist lands.
          delay: "reach / missileSpeed + P.dv.YorickGhoulSpawnDelay",
          pet: true,
          noProc: true,
        },
      ],
    },
    R: {
      notes: ["Maiden persists until killed (buff 60s)."],
      buff: {
        id: "yorickMaiden",
        label: "Maiden of the Mist",
        duration: 60,
        onHit: [{ id: "mark", label: "Maiden mark", type: "magic", amount: "R.dv.RMarkDamagePercent / 100 * target.maxHp" }],
      },
      // How long the Maiden and her Mist Walkers are on the target.
      variableDuration: "target",
      components: [
        {
          id: "maiden",
          label: "Maiden of the Mist",
          type: "magic",
          amount: "calc.YorickBigGhoulDamage",
          hits: 5,
          maxHits: MOST,
          interval: 1,
          delay: "dv.RSummonDelay",
          pet: true,
          noProc: true,
        },
        {
          id: "walkers",
          label: "Mist Walkers (R)",
          type: "physical",
          amount: "P.calc.YorickPassiveGhoulDamage",
          // As many as the Maiden's 5 attacks leave time for: the 4s from the first.
          hits: `floor(4 * ${WALKER_AS} * dv.RGhoulNumbers) + 1`,
          maxHits: `floor((${MOST} - 1) * ${WALKER_AS} * dv.RGhoulNumbers) + 1`,
          interval: `1 / (${WALKER_AS} * max(1, dv.RGhoulNumbers))`,
          delay: "dv.RSummonDelay",
          pet: true,
          noProc: true,
        },
      ],
    },
  },
};
export default kit;
