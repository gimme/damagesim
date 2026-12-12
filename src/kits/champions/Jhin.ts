import type { ChampionKit } from "../../engine/kit-types.ts";

// Jhin — patch 16.20.
// Whisper: fixed attack speed (attack speed ratio 0 in the data); bonus AD = P.calc.TotalADPercent of
// total AD; crits deal P.dv.CritReductionPercent less. The 4th shot (AA:4th) always crits and adds
// P.calc.FourthShotExecutePercent of missing health (computed before the shot lands), then Jhin
// reloads for P.dv.ReloadTime seconds (hook). Nothing counts his shots: how many he had left as the
// combo starts isn't known, so the combo says which attack is the 4th, and which shot of Curtain Call.
const kit: ChampionKit = {
  id: "Jhin",
  status: "curated",
  notes: [
    "The 4th shot is the attack step's variant (AA:4th): it crits, adds P.calc.FourthShotExecutePercent of the target's missing health, and the next attack waits P.dv.ReloadTime s for the reload. A plain AA is one of the other three: nothing counts his shots.",
    "Deadly Flourish roots by default (assumes the target was damaged by Jhin, a Lotus Trap or an ally within 4s); W:noroot when it opens the fight.",
    "Lotus Traps placed within 1s of another trap on the same target deal 65% damage (not modeled).",
    "Attack speed comes from Whisper (base × 3% per level growth); Whisper's bonus AD counts item bonus attack speed only.",
  ],
  stats: ({ evalExpr }) => ({ conversions: [{ from: "totalAd", to: "ad", ratio: evalExpr("P.calc.TotalADPercent"), source: "Whisper" }] }),
  attack: {
    critMultiplier: "critDamage * (1 - P.dv.CritReductionPercent)",
    // Whisper sets the attack speed: base × (1 + 3% per level on the stat-growth curve); items don't
    // change it (wiki: 0.625 → ~0.94 at level 18). Whether level growth feeds the AD conversion is
    // unverified, so the conversion uses item bonus attack speed only.
    attackSpeed: "P.dv.BaseAttackSpeed * (1 + P.dv.PercentAttackSpeedPerLevel * (level - 1) * (0.7025 + 0.0175 * (level - 1)))",
    variants: { "4th": { label: "4th shot", note: "The last bullet: a crit with missing-health damage, then the reload." } },
  },
  abilities: {
    Q: {
      notes: ["Bounces to other enemies; a single champion is hit once."],
      components: [{ id: "grenade", label: "Dancing Grenade", type: "physical", amount: "calc.TotalDamage", travel: true }],
    },
    W: {
      cc: [{ kind: "immobilize", duration: "dv.RootDuration" }],
      // Not a missile (wiki): it hits as the 0.75s cast time ends.
      components: [{ id: "flourish", label: "Deadly Flourish", type: "physical", amount: "calc.TotalDamage" }],
      variants: {
        noroot: { label: "no root", cc: [], components: [{ id: "flourish", label: "Deadly Flourish", type: "physical", amount: "calc.TotalDamage" }] },
      },
    },
    E: {
      notes: ["Trap placed on/under the target: arms after dv.TrapArmTime s, then detonates dv.TrapDetonationTime s after it is triggered."],
      cc: [{ kind: "slow", duration: "dv.TrapDetonationTime" }],
      components: [
        { id: "trap", label: "Captive Audience", type: "magic", amount: "calc.TotalDamage", aoe: true, delay: "dv.TrapArmTime + dv.TrapDetonationTime" },
      ],
    },
    R: {
      // Each step is one shot. The first takes the cast (the data's cast time) and fires as it ends; a
      // later one fires at once, dv.MInimumDelayBetweenShots after the shot before it at the earliest,
      // while the 10s of the ultimate last (wiki). Four at most, and the 4th ends it.
      recasts: 4,
      castTime: "recast == 1 ? castTime : 0",
      recastDelay: "castTime + dv.MInimumDelayBetweenShots",
      recastWindow: 10,
      notes: [
        "One R step = one shot, dv.MInimumDelayBetweenShots s after the one before: calc.DamageCalc × (1 + dv.PercentMissingAmp × target missing health %) on reaching the target. The first takes the cast time.",
        "The 4th shot is the step's variant (R:4th): it crits for dv.FourthShotMultiplier (raised by bonus crit damage such as Infinity Edge, without Whisper's reduction) and ends the ultimate. The whole of it is R R R R:4th; nothing counts the shots.",
      ],
      cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
      components: [
        { id: "shot", label: "Curtain Call", type: "physical", amount: "calc.DamageCalc * (1 + dv.PercentMissingAmp * target.missingHpPct)", travel: true },
      ],
      variants: {
        "4th": {
          label: "4th shot",
          endsRecasts: true,
          components: [
            {
              id: "shot",
              label: "Curtain Call (4th shot)",
              type: "physical",
              amount: "calc.DamageCalc * (1 + dv.PercentMissingAmp * target.missingHpPct) * max(dv.FourthShotMultiplier, critDamage)",
              travel: true,
            },
          ],
        },
      },
    },
  },
  hooks: {
    preAttack(sim, atk) {
      if (atk.fromAbility || atk.phantom || atk.variant !== "4th") return;
      atk.crit = true;
      atk.critFactor = sim.evalExpr("critDamage * (1 - P.dv.CritReductionPercent)", { slot: "P" });
      atk.extra.push({
        source: "P",
        sourceLabel: "Whisper",
        label: "Whisper (4th shot)",
        type: "physical",
        amount: sim.evalExpr("P.calc.FourthShotExecutePercent * target.missingHp", { slot: "P" }),
        castId: atk.castId,
        flags: { kind: "ability", slot: "P", onHit: true, ability: false, proc: true },
      });
      // Reload before the next shot, from when this one was fired.
      sim.lockAttacks((atk.launched ?? sim.time) + sim.evalExpr("P.dv.ReloadTime", { slot: "P" }));
    },
  },
};
export default kit;
