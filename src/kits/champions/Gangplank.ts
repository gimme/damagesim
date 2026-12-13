import type { DamageRequest } from "../../engine/effects.ts";
import { energize, isEnergized } from "../../engine/items.ts";
import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";

// Gangplank — patch 16.24.
// Hooks: Trial by Fire (cooldown-gated burn on basic attacks, refreshed by a Powder Keg exploding), and
// the Powder Kegs. E places one; Parrrley or an attack on one (Q:barrel, AA:barrel) takes 1 of its
// health, and the hit that takes its last sets it off with every other keg out, the one by the target
// last. What the explosion deals is Powder Keg's, whichever set it off.

const BURN_TICK = 0.25; // wiki: the burn ticks every 0.25s over P.dv.DoTDuration
const CLUSTER_GAP = 0.25; // wiki: Cannon Barrage drops waves in clusters of 3, 0.25s apart
const KEG_HEALTH = 3; // wiki: a keg starts with 3 health
const CHAIN_DELAY = 0.33; // wiki: 0.3s between a chain's explosions, as it rounds up to a game tick

/** A Powder Keg out: when it was placed, the hits it has taken, and the Spellblade hit it stores. */
interface Keg {
  placed: number;
  hits: number;
  blade?: DamageRequest;
}
const kegs = new WeakMap<Sim, Keg[]>();

const eValue = (sim: Sim, expr: string) => sim.evalExpr(expr, { slot: "E" });

/** The kegs still out, in the order they were placed: one lasts E.dv.BarrelDuration. */
function kegsOut(sim: Sim): Keg[] {
  const lasts = eValue(sim, "dv.BarrelDuration");
  const out = (kegs.get(sim) ?? []).filter((k) => sim.time < k.placed + lasts - 1e-9);
  kegs.set(sim, out);
  return out;
}

/** A keg's health: 3, less 1 for every E.calc.BarrelDecayTime it has been out, down to 1, and 1 for each hit it took. */
function kegHealth(sim: Sim, keg: Keg): number {
  const decayed = Math.floor((sim.time - keg.placed) / eValue(sim, "calc.BarrelDecayTime") + 1e-9);
  return Math.max(1, KEG_HEALTH - keg.hits - decayed);
}

/**
 * Parrrley or an attack lands on the keg out the longest, for 1 of its health. Spellblade is used up
 * on it: the keg stores what it would have dealt (wiki). At its last health it explodes and sets off
 * the other kegs out, CHAIN_DELAY apart: the target stands by the one placed last. `damage` is the
 * hit's own, its crit applied, which the explosion deals.
 */
function hitKeg(sim: Sim, step: string, by: "Q" | "AA", castId: number, damage: number, crit: boolean) {
  const out = kegsOut(sim);
  const keg = out[0];
  if (!keg) {
    sim.warn(`${step} finds no Powder Keg out: place one with E, or start with one out (the Powder Kegs parameter)`);
    return;
  }
  const blade = sim.useSpellblade();
  if (blade) keg.blade = blade;
  const health = kegHealth(sim, keg);
  if (health > 1) {
    keg.hits++;
    const decay = eValue(sim, "calc.BarrelDecayTime");
    sim.warn(
      `${step} leaves the Powder Keg at ${health - 1} health, so it doesn't explode: a keg has ${KEG_HEALTH} health and loses 1 every ${decay}s down to 1`,
    );
    return;
  }
  kegs.set(sim, []);
  // Wiki: every time a keg explodes, Trial by Fire's cooldown resets.
  sim.startCooldown("trialByFire", 0);
  const chained = out.length - 1;
  // Parrrley is a ranged hit, and so is the explosion of the keg it destroys. A chained keg's isn't,
  // nor one an attack set off (in the practice tool, 16.24).
  const explode = () => explosion(sim, castId, damage, crit, keg.blade, by === "Q" && chained === 0);
  if (chained > 0) sim.schedule(chained * CHAIN_DELAY, explode);
  else explode();
}

/**
 * A keg's explosion on the target: the hit's damage and the bonus to champions, ignoring
 * E.dv.BarrelArmorPenetration% armor, and the Spellblade hit the destroyed keg stored, as physical
 * damage (wiki: Lich Bane's too). Neither the bonus nor Spellblade crits (wiki).
 *
 * In the practice tool (16.24), with chained kegs: what the explosion sets off as it lands ignores the
 * armor too (Voltaic Cyclosword's Firmament: 519 of a 1700 health, 65 armor dummy with Cut Down, where
 * it would be 495 without), and Cut Down amplifies the bonus of an explosion that takes the target
 * under its threshold, so the bonus lands first. With Stormrazor as well the total (1816 of 2000
 * health) is one Bolt more than Galvanize firing once gives, to the point: read here as each of the
 * two parts firing it while you're Energized, Firmament landing once. That's from the total alone,
 * the two Bolts weren't looked for on screen.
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
  const wasEnergized = isEnergized(sim);
  part("Powder Keg (champion bonus)", eValue(sim, "dv.BonusDamageToChampions"), false);
  // Galvanize fired with the bonus: the keg's own damage fires it again.
  if (wasEnergized && !isEnergized(sim)) energize(sim);
  part("Powder Keg", damage, crit);
  if (blade) sim.deal({ ...blade, label: "Spellblade (Powder Keg)", type: "physical", ...share, flags: { ...blade.flags, onHit: false, aoe: true } });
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
    'Powder Keg: E places a keg, and Q:barrel or AA:barrel hits the one out the longest for 1 of its health (3, less 1 every E.calc.BarrelDecayTime s down to 1). The hit that takes its last health sets it off: the explosion deals that hit\'s damage (it can crit) plus the champion bonus, ignoring E.dv.BarrelArmorPenetration% armor, and what it sets off as it lands ignores it too. The combo starts with opt.kegs kegs out at 1 health ("Q:barrel" alone sets one off); a keg placed in the combo needs its time ("E wait{2s} Q:barrel") or the hits.',
    'Chained kegs: every other keg out explodes with the one destroyed, 0.33s apart, and the target stands by the one placed last, so with one keg out "E Q:barrel" reaches it through a chain of two. The explosion of the keg Parrrley destroys is a ranged hit, as Parrrley is; a chained keg\'s and one an attack set off are melee hits.',
    "Parrrley applies on-hit effects as a ranged attack: items and runes take their ranged values for it and for what it sets off (Blade of the Ruined King, Voltaic Cyclosword's Firmament and lethality, Bastionbreaker's Shaped Charge). Spellblade is used up on a keg and added to its explosion, as physical damage; other on-hit effects do nothing through a keg.",
    'Cannon Barrage: by default the target takes the first two clusters of waves before it is out of the area, which slows it; the step\'s seconds are how long it stays, from the cast (R{7s} for every wave). Its upgrades are options: "deathsDaughter" (the first cannonball\'s true damage) and "fireAtWill" (6 more waves, in clusters every dv.ZoneDuration / 6 s).',
  ],
  options: [
    {
      key: "kegs",
      icon: "E",
      label: "Powder Kegs out at start",
      default: 1,
      min: 0,
      max: 5,
      step: 1,
      description:
        "Kegs already placed as the combo starts, at 1 health. Q:barrel or AA:barrel sets them off, and the target stands by the one placed last: with one out, a keg placed with E makes it a chain.",
    },
    // Bought with Silver Serpents, as items: 3902 and 3901.
    { key: "deathsDaughter", label: "Death's Daughter", default: 0, toggle: true, item: 3902 },
    { key: "fireAtWill", label: "Fire at Will", default: 0, toggle: true, item: 3901 },
  ],
  attack: {
    variants: {
      barrel: {
        label: "barrel",
        note: "The attack lands on the Powder Keg out the longest: at 1 health the keg explodes, dealing the attack's damage (it can crit) plus the champion bonus, as a melee hit. The attack itself does not hit the target.",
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
        },
      ],
      variants: {
        barrel: {
          label: "barrel",
          note: "Parrrley lands on the Powder Keg out the longest: at 1 health the keg explodes, dealing the shot's damage (it can crit) plus the champion bonus. With that keg alone the explosion is a ranged hit, as Parrrley is; chained to another it's a melee one. The shot itself does not hit the target.",
          // The explosion slows, not the shot (hooks).
          cc: [],
          components: [],
        },
      },
    },
    W: { noTarget: true, notes: ["Heal/cleanse only."] },
    E: { noTarget: true, notes: ["Places a keg as its cast time ends; Q:barrel or AA:barrel sets it off, and its damage is the explosion's."] },
    R: {
      notes: ["Waves fall in clusters of 3 every dv.CannonInterval s after dv.CannonDelay."],
      // Not the player's choice but the target's way out of the area: R{4s} is 4s in it from the cast.
      variableDuration: "target",
      // Global: the barrage falls dv.CannonDelay after the cast, wherever it is.
      components: [...barrage("dv.TotalWavesTooltip + 6 * opt.fireAtWill", "opt.fireAtWill ? dv.ZoneDuration / 6 : dv.CannonInterval"), deathsDaughter],
    },
  },
  hooks: {
    onStart(sim: Sim) {
      // Out long enough to be down to 1 health; none before Powder Keg is learned.
      const placed = -(KEG_HEALTH - 1) * eValue(sim, "calc.BarrelDecayTime");
      const out = sim.abilityRank("E") > 0 ? Math.max(0, Math.round(sim.opt.kegs ?? 0)) : 0;
      kegs.set(
        sim,
        Array.from({ length: out }, () => ({ placed, hits: 0 })),
      );
    },
    onCast(sim: Sim, cast) {
      if (cast.slot === "E") sim.schedule(cast.castTime ?? 0, () => kegsOut(sim).push({ placed: sim.time, hits: 0 }));
      if (cast.slot !== "Q" || cast.variant !== "barrel") return;
      // The shot flies to the keg, by the target, and lands with its crit.
      sim.schedule((cast.castTime ?? 0) + sim.evalExpr("reach / missileSpeed", { slot: "Q" }), () => {
        const c = sim.critFactor();
        const mult = sim.evalExpr("1 + dv.CritDamageMod * (critDamage - 1)", { slot: "Q" });
        const factor = c.crit ? mult : sim.critMode() === "expected" ? 1 + sim.stats.critChance * (mult - 1) : 1;
        hitKeg(sim, "Q:barrel", "Q", cast.castId, sim.evalExpr("calc.ShotDamage", { slot: "Q" }) * factor, c.crit);
      });
    },
    onAttack(sim: Sim, atk) {
      if (atk.fromAbility || atk.phantom) return;
      if (atk.variant === "barrel") {
        hitKeg(sim, "AA:barrel", "AA", atk.castId, sim.stats.ad * atk.critFactor, atk.crit);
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
