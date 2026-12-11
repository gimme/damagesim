import type { ChampionKit } from "../../engine/kit-types.ts";

// Nasus — patch 16.20.
const kit: ChampionKit = {
  id: "Nasus",
  status: "curated",
  notes: ["Siphoning Strike stacks are an option (default 150, a typical mid-game count)."],
  options: [{ key: "stacks", icon: "Q", label: "Siphoning Strike stacks", default: 150, min: 0, max: 2000, step: 10 }],
  // Q's TotalDamage reads the stack counter buff.
  buffStacks: { "{1b1d7345}": "opt.stacks" },
  abilities: {
    Q: {
      resetsAttack: true,
      // Fury of the Sands reduces Siphoning Strike's cooldown.
      cooldown: "buff.nasusR ? cooldown * (1 - R.dv.QCDR) : cooldown",
      notes: [
        "Empowers the next attack: it deals Q damage instead of normal attack damage (follow Q with AA).",
        "Crits multiply only the base + AD part, not the stacks (game CritDamage formula).",
      ],
      buff: {
        id: "nasusQ",
        label: "Siphoning Strike",
        duration: "dv.BuffDuration",
        empowerAttacks: {
          count: 1,
          replaceBase: true,
          resetsAttack: true,
          components: [
            { id: "strike", label: "Siphoning Strike", type: "physical", amount: "Q.calc.TotalDamage - opt.stacks", canCrit: true },
            { id: "stacks", label: "Siphoning Strike (stacks)", type: "physical", amount: "opt.stacks" },
          ],
        },
      },
    },
    W: {
      cc: [{ kind: "slow", duration: "dv.Duration" }],
      components: [],
    },
    E: {
      notes: [
        "Initial hit after 0.264 s (wiki), then a tick a second while the target stays in the area, up to dv.Duration: 2 by default, a target walking out of it; the step's seconds are how long it stays (E{4.5s} for 4 of them). The armor shred lasts while it's in the area and a second more (wiki).",
      ],
      // Not the player's choice but the target's way out of the fire.
      variableDuration: "target",
      // From the initial hit, while the target is in the area, lingering for 1 second (wiki).
      debuff: { id: "nasusE", label: "Spirit Fire shred", duration: "seconds - 0.264 + 1", armorReduction: "-dv.ArmorShredPercent" },
      components: [
        { id: "initial", label: "Spirit Fire", type: "magic", amount: "calc.InitialDamage", aoe: true, delay: 0.264 },
        {
          id: "burn",
          label: "Spirit Fire (burn)",
          type: "magic",
          amount: "calc.TotalDotDamage / dv.Duration",
          hits: 2,
          maxHits: "dv.Duration",
          interval: 1,
          delay: "0.264 + 1",
          aoe: true,
          dot: true,
        },
      ],
    },
    R: {
      notes: [
        "Storm ticks every 0.5 s for 15 s (30 ticks) while the target stays nearby: for 5s by default (10 ticks), or the step's seconds (R{15s} for all of it). The 240/s cap is assumed to apply to monsters only.",
        "Siphoning Strike cooldown is halved while the storm is active.",
      ],
      buff: {
        id: "nasusR",
        label: "Fury of the Sands",
        duration: "dv.Duration",
        stats: { hp: "dv.BonusHealth", armor: "dv.InitialResistGain", mr: "dv.InitialResistGain" },
      },
      // How long the target is within the storm around him.
      variableDuration: "target",
      components: [
        {
          id: "storm",
          label: "Fury of the Sands",
          type: "magic",
          amount: "calc.DamageCalc * target.maxHp * dv.TickRate",
          hits: "5 / dv.TickRate",
          maxHits: "dv.Duration / dv.TickRate",
          interval: "dv.TickRate",
          delay: "dv.TickRate",
          aoe: true,
          dot: true,
        },
      ],
    },
  },
};
export default kit;
