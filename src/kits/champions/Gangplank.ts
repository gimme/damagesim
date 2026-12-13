import type { DamageRequest } from "../../engine/effects.ts";
import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";

// Gangplank — patch 16.24.
// Hooks: Trial by Fire (cooldown-gated burn on basic attacks, refreshed by a Powder Keg exploding), and
// the Powder Keg's explosion, set off by Parrrley (Q:barrel, or Q:chain through a chain of kegs) or by
// an attack (AA:barrel). What it deals is Powder Keg's, whichever set it off.

const BURN_TICK = 0.25; // wiki: the burn ticks every 0.25s over P.dv.DoTDuration
const CLUSTER_GAP = 0.25; // wiki: Cannon Barrage drops waves in clusters of 3, 0.25s apart
const CHAIN_DELAY = 0.33; // wiki: 0.3s between the explosions of a chain, as it rounds up to a game tick

const eValue = (sim: Sim, expr: string) => sim.evalExpr(expr, { slot: "E" });

/**
 * Parrrley or an attack lands on a keg at 1 health: the keg by the target explodes, that one or,
 * `chained`, the next in its chain, CHAIN_DELAY later. Spellblade is used up on the keg, whose
 * explosion deals it (wiki). `damage` is the hit's own, its crit applied, which the explosion deals.
 */
function setOffKeg(sim: Sim, by: "Q" | "AA", chained: boolean, castId: number, damage: number, crit: boolean) {
  const blade = sim.useSpellblade();
  // Wiki: every time a keg explodes, Trial by Fire's cooldown resets.
  sim.startCooldown("trialByFire", 0);
  // The explosion of the keg Parrrley lands on is a ranged hit, as the shot is. A chained keg's isn't,
  // nor one an attack set off (in the practice tool, 16.24: 474 or 519 of a 1700 health, 65 armor
  // dummy with Voltaic Cyclosword and Cut Down).
  const explode = () => explosion(sim, castId, damage, crit, blade, by === "Q" && !chained);
  if (chained) sim.schedule(CHAIN_DELAY, explode);
  else explode();
}

/**
 * A keg's explosion on the target: the hit's damage and the bonus to champions, ignoring
 * E.dv.BarrelArmorPenetration% armor, and the Spellblade hit used up on the keg, as physical damage
 * (wiki: Lich Bane's too). Neither the bonus nor Spellblade crits (wiki).
 *
 * In the practice tool (16.24), whose dummy counts its health above 1000 as bonus health: what the
 * explosion sets off as it lands ignores the armor too (Voltaic Cyclosword's Firmament: 519 of a
 * 1700 health, 65 armor dummy with Cut Down, through a chain), and Cut Down amplifies the bonus of an
 * explosion that takes the target under its threshold, so the bonus lands first (1097 of a 2000
 * health dummy with the four crit items, 1816 with Voltaic Cyclosword too), and Spellblade with it
 * (991 of 1700 with Essence Reaver and Voltaic Cyclosword, a crit on the keg Parrrley lands on). Those
 * with Hexoptics C44 were from as far as Parrrley reaches: it adds nothing to a chained keg, nor to
 * what it sets off.
 */
function explosion(sim: Sim, castId: number, damage: number, crit: boolean, blade: DamageRequest | undefined, ranged: boolean) {
  const pen = eValue(sim, "dv.BarrelArmorPenetration / 100");
  const hitId = sim.newHitId();
  const share = { castId, hitId, penPercent: pen, ...(ranged ? { ranged: true } : {}) };
  const part = (label: string, amount: number, crits: boolean) =>
    sim.deal({
      source: "E",
      sourceLabel: "Powder Keg",
      label,
      type: "physical",
      amount,
      ...share,
      flags: { kind: "ability", slot: "E", ability: true, aoe: true, crit: crits },
    });
  part("Powder Keg (champion bonus)", eValue(sim, "dv.BonusDamageToChampions"), false);
  // With the bonus, before the keg's own damage: Cut Down amplifies it too where that takes the target under its threshold.
  if (blade) sim.deal({ ...blade, label: "Spellblade (Powder Keg)", type: "physical", ...share, flags: { ...blade.flags, onHit: false, aoe: true } });
  part("Powder Keg", damage, crit);
  sim.applyCC("slow", eValue(sim, "dv.DebuffDuration"), castId, "E");
}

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
    "Trial by Fire: off cooldown, a basic attack burns for P.calc.TotalDamage true damage over P.dv.DoTDuration (10 ticks); Parrrley does not trigger it, nor an attack on a keg. A Powder Keg exploding refreshes the cooldown.",
    "Powder Keg: Q:barrel is Parrrley on a keg by the target, Q:chain on one whose explosion reaches the target's through a chain, 0.33s later, and AA:barrel an attack on a keg by the target. The explosion deals that hit's damage (it can crit) plus the champion bonus, ignoring E.dv.BarrelArmorPenetration% armor, as does what it sets off as it lands. The keg is taken to be there at 1 health; E, which places one, deals nothing by itself.",
    "Parrrley is basic damage as well as spell damage, and applies on-hit effects as a ranged attack: items and runes take their ranged values for it, for what it sets off, and for the explosion of the keg it lands on (Q:barrel: Blade of the Ruined King, Voltaic Cyclosword's Firmament and lethality, Bastionbreaker's Shaped Charge). A chained keg's explosion (Q:chain) and one an attack set off (AA:barrel) are melee hits. Spellblade is used up on a keg and added to its explosion, as physical damage; other on-hit effects do nothing through a keg.",
    "Not reproduced: a chained keg (Q:chain) set off by a crit with Spellblade used up on it deals 2 to 3% more in the practice tool than here, by something not yet understood.",
    'Cannon Barrage: by default the target takes the first two clusters of waves before it is out of the area, which slows it; the step\'s seconds are how long it stays, from the cast (R{7s} for every wave). Its upgrades are options: "deathsDaughter" (the first cannonball\'s true damage) and "fireAtWill" (6 more waves, in clusters every dv.ZoneDuration / 6 s).',
  ],
  options: [
    // Bought with Silver Serpents, as items: 3902 and 3901.
    { key: "deathsDaughter", label: "Death's Daughter", default: 0, toggle: true, item: 3902 },
    { key: "fireAtWill", label: "Fire at Will", default: 0, toggle: true, item: 3901 },
  ],
  attack: {
    variants: {
      barrel: {
        label: "barrel",
        note: "The attack lands on a Powder Keg by the target: the explosion deals the attack's damage (it can crit) plus the champion bonus, as a melee hit. The attack itself does not hit the target.",
        offTarget: true,
      },
    },
  },
  abilities: {
    Q: {
      notes: ["Applies on-hit effects, as a ranged attack; crits for calc.ShotCrit."],
      // The keg's explosion crits with the shot (Q:barrel!).
      followUpCrits: true,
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
          ranged: true,
          basic: true,
        },
      ],
      variants: {
        barrel: {
          label: "barrel",
          note: "Parrrley lands on a Powder Keg by the target: the explosion deals the shot's damage (it can crit) plus the champion bonus, as a ranged hit, like Parrrley. The shot itself does not hit the target.",
          // The explosion slows, not the shot (hooks).
          cc: [],
          components: [],
        },
        chain: {
          label: "chained barrel",
          note: "Parrrley lands on a Powder Keg whose explosion sets off the one by the target, 0.33s later: it deals the shot's damage (it can crit) plus the champion bonus, as a melee hit. The shot itself does not hit the target.",
          cc: [],
          components: [],
        },
      },
    },
    W: { noTarget: true, notes: ["Heal/cleanse only."] },
    E: { noTarget: true, notes: ["Places a keg, which deals nothing by itself: its explosion is Q:barrel's, Q:chain's or AA:barrel's."] },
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
      if (cast.slot !== "Q" || (cast.variant !== "barrel" && cast.variant !== "chain")) return;
      // The shot flies to the keg, as far as the target, and lands with its crit.
      sim.schedule((cast.castTime ?? 0) + sim.evalExpr("reach / missileSpeed", { slot: "Q" }), () => {
        const c = sim.critFactor();
        const mult = sim.evalExpr("1 + dv.CritDamageMod * (critDamage - 1)", { slot: "Q" });
        const factor = c.crit ? mult : sim.critMode() === "expected" ? 1 + sim.stats.critChance * (mult - 1) : 1;
        setOffKeg(sim, "Q", cast.variant === "chain", cast.castId, sim.evalExpr("calc.ShotDamage", { slot: "Q" }) * factor, c.crit);
      });
    },
    onAttack(sim: Sim, atk) {
      if (atk.fromAbility || atk.phantom) return;
      if (atk.variant === "barrel") {
        setOffKeg(sim, "AA", false, atk.castId, sim.stats.ad * atk.critFactor, atk.crit);
        return;
      }
      if (!sim.isReady("trialByFire")) return;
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
