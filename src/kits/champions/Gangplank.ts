import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";

// Gangplank — patch 16.20.
// Hook: Trial by Fire (cooldown-gated burn on basic attacks, refreshed by destroying a Powder Keg).

const BURN_TICK = 0.25; // wiki: the burn ticks every 0.25s over P.dv.DoTDuration
const CLUSTER_GAP = 0.25; // wiki: Cannon Barrage drops waves in clusters of 3, 0.25s apart

/** Cannon Barrage waves: clusters of 3 waves every `interval` seconds, the first two by default. */
function barrage(waves: string, interval: string): ComponentSpec[] {
  return [0, 1, 2].map((k) => ({
    id: `wave${k + 1}`,
    label: "Cannonball wave",
    type: "magic" as const,
    amount: "calc.OneWaveDamage",
    hits: 2,
    maxHits: `(${waves}) / 3`,
    interval,
    delay: `dv.CannonDelay + ${k * CLUSTER_GAP}`,
    aoe: true,
  }));
}
const deathsDaughter: ComponentSpec = {
  id: "deathsDaughter",
  label: "Death's Daughter",
  type: "true",
  amount: "calc.DeathsDaughterDamage",
  // Wiki: lands after the first cluster of waves.
  delay: `dv.CannonDelay + ${2 * CLUSTER_GAP}`,
  aoe: true,
  hits: "opt.deathsDaughter",
  condition: "Death's Daughter upgrade",
};

const kit: ChampionKit = {
  id: "Gangplank",
  status: "curated",
  notes: [
    "Trial by Fire: off cooldown, a basic attack burns for P.calc.TotalDamage true damage over P.dv.DoTDuration (10 ticks); Parrrley does not trigger it. Destroying a Powder Keg (Q:barrel) refreshes the cooldown.",
    'Powder Keg: E only places the keg. Detonate it next to the target with Q:barrel once it is down to 1 health (3 health, decaying 1 per P.calc.BarrelDecayTime: ~4s before level 7, 2s at 7-12, 1s from 13), e.g. "E wait{2s} Q:barrel".',
    'Cannon Barrage: by default the target takes the first two clusters of waves before it is out of the area, which slows it; the step\'s seconds are how long it stays, from the cast (R{7s} for every wave). Its upgrades are options: "deathsDaughter" (the first cannonball\'s true damage) and "fireAtWill" (6 more waves, in clusters every dv.ZoneDuration / 6 s).',
  ],
  options: [
    // Bought with Silver Serpents, as items: 3902 and 3901.
    { key: "deathsDaughter", label: "Death's Daughter (Cannon Barrage upgrade)", default: 0, toggle: true, item: 3902 },
    { key: "fireAtWill", label: "Fire at Will (Cannon Barrage upgrade)", default: 0, toggle: true, item: 3901 },
  ],
  abilities: {
    Q: {
      notes: ["Applies on-hit effects; crits for calc.ShotCrit."],
      // The shot flies to the target at its speed.
      components: [
        {
          id: "shot",
          label: "Parrrley",
          type: "physical",
          amount: "calc.ShotDamage",
          onHit: true,
          onAttack: true,
          canCrit: true,
          critMultiplier: "1 + dv.CritDamageMod * (critDamage - 1)",
          travel: true,
        },
      ],
      variants: {
        barrel: {
          label: "barrel",
          note: "Parrrley hits a Powder Keg next to the target: the explosion deals the shot's damage (can crit) plus the champion bonus, ignoring 40% armor. The shot itself does not hit the target (no on-hit on it).",
          cc: [{ kind: "slow", duration: "E.dv.DebuffDuration" }],
          // The shot flies to the keg (next to the target), which explodes at once.
          components: [
            {
              id: "keg",
              label: "Powder Keg",
              type: "physical",
              amount: "calc.ShotDamage",
              canCrit: true,
              critMultiplier: "1 + dv.CritDamageMod * (critDamage - 1)",
              penPercent: "E.dv.BarrelArmorPenetration / 100",
              aoe: true,
              travel: true,
            },
            {
              id: "kegBonus",
              label: "Powder Keg (champion bonus)",
              type: "physical",
              amount: "E.dv.BonusDamageToChampions",
              penPercent: "E.dv.BarrelArmorPenetration / 100",
              aoe: true,
              travel: true,
            },
          ],
        },
      },
    },
    W: { noTarget: true, notes: ["Heal/cleanse only."] },
    E: { noTarget: true, notes: ["Places a keg; damage is dealt by Q:barrel."] },
    R: {
      notes: ["Waves fall in clusters of 3 every dv.CannonInterval s after dv.CannonDelay."],
      // Not the player's choice but the target's way out of the area: R{4s} is 4s in it from the cast.
      variableDuration: "target",
      // Global: the barrage falls dv.CannonDelay after the cast, wherever it is.
      components: [...barrage("dv.TotalWavesTooltip + 6 * opt.fireAtWill", "opt.fireAtWill ? dv.ZoneDuration / 6 : dv.CannonInterval"), deathsDaughter],
    },
  },
  hooks: {
    onCast(sim: Sim, cast) {
      if (cast.slot === "Q" && cast.variant === "barrel") sim.startCooldown("trialByFire", 0);
    },
    onAttack(sim: Sim, atk) {
      if (atk.fromAbility || atk.phantom || !sim.isReady("trialByFire")) return;
      sim.startCooldown("trialByFire", sim.evalExpr("P.dv.Cooldown", { slot: "P" }));
      const ticks = Math.round(sim.evalExpr("P.dv.DoTDuration", { slot: "P" }) / BURN_TICK);
      const perTick = sim.evalExpr("P.calc.TotalDamage", { slot: "P" }) / ticks;
      const castId = sim.newCastId();
      for (let i = 1; i <= ticks; i++)
        sim.schedule(i * BURN_TICK, () =>
          sim.deal({
            source: "P",
            sourceLabel: "Trial by Fire",
            label: "Trial by Fire (burn)",
            type: "true",
            amount: perTick,
            castId,
            flags: { kind: "ability", slot: "P", ability: false, proc: true, dot: true },
            markSource: "trialByFire",
          }),
        );
    },
  },
};
export default kit;
