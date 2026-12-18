// Hook interface shared by item passives, runes, summoner spells and champion kit mechanics.

import type { DamageType } from "./damage.ts";
import type { StatMods } from "./stats.ts";
import type { Sim } from "./sim.ts";
import type { ComponentSpec, KitOption } from "./kit-types.ts";

export type Slot = "P" | "Q" | "W" | "E" | "R";

export interface DamageFlags {
  /** What produced the damage. */
  kind: "ability" | "attack" | "item" | "rune" | "summoner";
  slot?: Slot;
  /** Counts as ability damage (Liandry's, Luden's, Electrocute ability hits, spell vamp…). */
  ability: boolean;
  /** The basic attack's own damage. */
  attack: boolean;
  /** On-hit effect damage. */
  onHit: boolean;
  aoe: boolean;
  dot: boolean;
  pet: boolean;
  /** Proc damage (items, runes, champion procs): applies no spell effects and triggers no runes. */
  proc: boolean;
  /** Proc damage that triggers Dark Harvest anyway (Teemo's Toxic Shot). */
  harvest?: boolean;
  /** Adds a Black Cleaver stack in the frame another hit did (ComponentSpec.carve). */
  carve?: boolean;
  crit: boolean;
  /** Not affected by damage-dealt amplifiers (Ignite, First Strike bonus). */
  unamplified?: boolean;
  /**
   * A literal execute (Smolder Q, Pyke R, The Collector): kills the target, so it sets off nothing
   * (no effects, runes, items, marks or detonations). See Sim.deal.
   */
  execute?: boolean;
  /** Persistent aura damage (Sunfire, Unending Despair): doesn't by itself keep you in combat. */
  aura?: boolean;
  /** Basic damage other than the attack itself (Kraken Slayer, attack-like ability hits, an ability's
   *  damage that is basic damage too: ComponentSpec.basic). */
  basic?: boolean;
  /** On-hit damage that reduced on-hit effectiveness doesn't scale (Grasp, Heartsteel, Electrospark). */
  fullOnHit?: boolean;
  /** What an ability or passive adds to the attack it empowers (Garen Q, Vayne Q): the results show
   *  that attack as its. */
  empowered?: boolean;
  /** An item's damage the game deals as the champion's own (Dead Man's Plate): what stores only the
   *  champion's damage stores it too (Yone's Soul Unbound, wiki). */
  championSource?: boolean;
  /** Ultimate damage that isn't the ultimate's slot's own (ComponentSpec.ultimate). See Sim.isUltimateDamage. */
  ultimate?: boolean;
  /** A clone's attack (ComponentSpec.clone): it counts toward what the champion's own hits began
   *  (Electrocute's three), and begins none of it. */
  clone?: boolean;
}

export interface DamageInstance {
  id: number;
  time: number;
  /** Groups the instances of one cast / one attack ("separate hits" for runes). */
  castId: number;
  /**
   * The hit it's part of: a cast's parts landing together (the n-th of each at one moment: Katarina's
   * knife, its magic and AD parts), a mark's, an attack's damage with its on-hit effects (each
   * application: Dusk and Dawn's second is a hit of its own). Anything else is a hit of its own: what
   * a hit sets off (procs, marks, DoTs' ticks), parts landing later, an execute, a multiplier's part
   * recorded as a hit (amps' `hit`). Item value counts hits by it.
   */
  hitId: number;
  /**
   * The castId of the combo action (an ability cast, an attack, an active) that set this off, also
   * for hits counted as casts of their own (Zed's shadow Q, Katarina's R daggers) and for what the
   * action triggered (procs, DoTs). Unset for damage no action set off (an aura from the start).
   */
  action?: number;
  source: string;
  sourceLabel: string;
  /** The HUD icon of the cast it shows under, where the kit picks one (another form's spell, Arc of
   *  Ruin): a path under CommunityDragon's game folder. */
  icon?: string;
  label: string;
  type: DamageType;
  /** Pre-mitigation damage after crit. */
  raw: number;
  flags: DamageFlags;
  /**
   * Damage modifiers (fractions). Since 26.9 "dealt" amplifiers (PTA, Coup de Grace, Liandry's…)
   * add together; "taken" modifiers (Abyssal Mask, damage reduction) and "crit"-like effects
   * (Shadowflame) multiply. `id` is the source as a damage instance's `source` names it
   * ('item:3165', 'rune:8005', 'R'); `source` is its name. A multiplier with a `hit` (and an `id`)
   * is recorded as a hit of its own, so named, under its source: what it adds to the damage, on top
   * of the multipliers before it. For a champion's damage the game deals as an amp, which the results
   * credit to where it comes from (Yunara's passive amping a crit, as her attacks' crits deal it as a
   * hit), and Shadowflame's Cinderbloom, what its crits add most of what the item is worth; other
   * amps stay in the hit (Abyssal Mask, Rabadon's).
   */
  amps: { id?: string; source: string; value: number; kind?: "dealt" | "taken" | "multiplier"; hit?: string }[];
  /** Filled in when applied. */
  effectiveResist?: number;
  resistMult?: number;
  /** The amps together, as they multiply the damage. */
  ampMult?: number;
  final?: number;
  targetHpBefore?: number;
  targetHpAfter?: number;
  note?: string;
  /** Damage dealt by a kit mark/detonation (does not re-trigger marks). */
  fromMark?: string;
}

/** A pending hit to be dealt (before amps/mitigation). */
export interface DamageRequest {
  source: string;
  sourceLabel: string;
  label: string;
  type: DamageType | "adaptive";
  amount: number;
  flags?: Partial<DamageFlags>;
  castId?: number;
  /** The hit it's part of (DamageInstance.hitId); a new one if omitted. */
  hitId?: number;
  note?: string;
  /** Internal: produced by a mark/detonation. */
  markSource?: string;
  /**
   * Extra percent penetration of the resist its damage type goes by, for this hit and for what it sets
   * off as it lands (Gangplank's kegs ignore 40% armor: Voltaic Cyclosword's Firmament, set off by one,
   * ignores it too).
   */
  penPercent?: number;
  /**
   * A melee champion's hit that items and runes take as a ranged champion's, it and what it sets off as
   * it lands (Gangplank's Parrrley): see Sim.countsRanged.
   */
  ranged?: boolean;
  /**
   * A hit that replaces an attack's own damage (Garen Q): of `amount`, what the normal attack would
   * have dealt, recorded as that attack's hit (`amount` of it, named `label`, a crit if `crit`) and
   * the rest as this.
   */
  normalAttack?: { amount: number; source: string; sourceLabel: string; label: string; crit: boolean };
  /**
   * Of `amount`, what guaranteed crits added (AttackInfo.forcedCrit): beyond what the hit would have
   * dealt by its own crit roll, in the step's crit mode. Recorded after the hit as hits of their own,
   * under what gave them, so named; the hit is the rest.
   */
  credited?: { id: string; source: string; label: string; amount: number }[];
  /**
   * A share of the attack's own damage as a full crit, times its natural crit chance (Fiendhunter
   * Bolts' true damage on attacks that would have crit anyway): its amount is set once that's known
   * (Sim.critAttack), of all of the attack's rounds (Zeri's Burst Fire).
   */
  ofNaturalCrit?: number;
  /**
   * Part of an attack that crits with it (canCrit components, Yone's magic half): `amount` is before
   * the crit, which multiplies it by this much on a full crit once the attack's crit is known,
   * guaranteed crits too (Sim.critAttack).
   */
  critMultiplier?: number;
  /** An on-hit dealt before the attack's own damage (Voltaic Cyclosword's Firmament, wiki). */
  beforeAttack?: boolean;
  /** An on-hit dealt first of the attack's on-hits, right after its own damage: the other Energized
   *  effects, which fire with Firmament. */
  firstOnHit?: boolean;
}

export interface AttackInfo {
  castId: number;
  /** Index of this attack in the combo (0-based). */
  index: number;
  crit: boolean;
  /** Expected-value crit factor used when crit mode is "expected". */
  critFactor: number;
  canCrit: boolean;
  /** Chance (0-1) that the attack crits on its own, before guaranteed crits (Sundered Sky…). */
  naturalCrit: number;
  /** Damage multiplier of a full crit for this attack (champion crit modifiers included). */
  critMultiplier: number;
  /**
   * Guaranteed crits, one per item or ability that gives one (forceCrit): of their `modifier` × full
   * crit damage, or `naturalModifier` × full crit damage when the attack would have crit anyway, the
   * highest of each. The modifier scales all of the attack's own damage, with what replaces it
   * (replaceBase) the bonus that doesn't crit too, but not other empowered bonuses or on-hit effects
   * (Sim.critAttack).
   */
  forcedCrit?: ForcedCrit[];
  /** Extra damage requests added by on-hit effects. */
  extra: DamageRequest[];
  /** Multiplier applied to the attack's base damage (e.g. Kraken, Guinsoo?). */
  baseMult: number;
  /** The ability whose hit it is: one that is an attack (`attack` components: Zeri's Burst Fire), or
   *  one that only applies on-hit effects (onHitOnly). */
  fromAbility?: Slot;
  /** An ability's hit that only applies on-hit effects, not an attack (Ezreal's Q). What goes by basic
   *  attacks (Sundered Sky's and Fiendhunter Bolts' crits) takes an ability's hit that is one. */
  onHitOnly?: boolean;
  /**
   * Triggers on-attack effects (stacking: Guinsoo's, Navori, Lethal Tempo…): basic
   * attacks, and abilities on the wiki's on-attack list. On-hit effects apply to every hit.
   */
  onAttack: boolean;
  /** On-hit applied by an area effect (Press the Attack ignores those). */
  areaOnHit?: boolean;
  /** Set to true to remove the attack's own damage (empowered attacks that replace it). */
  replaceBase?: boolean;
  /**
   * The hits in `extra` that replace it: they are recorded as the normal attack for as much as it
   * would have dealt, the rest as their own (Garen Q; hooks add theirs, before the crit: Galio's
   * passive). That much of them is the attack's, which crits (Sim.critAttack).
   */
  replacedBy?: DamageRequest[];
  /** Extra times on-hit effects apply (Guinsoo's Phantom Hit, Dusk and Dawn, Renekton W); sources add up. */
  repeatOnHit?: number;
  /** This pass is the repeated on-hit application (no base damage). */
  phantom?: boolean;
  /** One of its repeats is Guinsoo's Phantom Hit, which a kit may count as a hit of its own where
   *  other repeats aren't (Darius's Hemorrhage, wiki). */
  phantomHit?: boolean;
  /** When a basic attack was launched (its windup ended), when its missile flew before it hit. */
  launched?: number;
  /** A basic attack's variant, where its step names one (kit.attack.variants: Jhin's "4th"). */
  variant?: string;
  /** The number a basic attack takes (kit.attack.variableCount: the pellets of Graves's that hit): its step's, else the default. */
  count?: number;
}

/**
 * A basic attack launched (its windup ended; a ranged one hits when its missile arrives), or an
 * ability hit that triggers on-attack effects (Ezreal Q), which launches as it hits.
 */
export interface AttackLaunch {
  castId: number;
  /** The ability whose hit it is; unset for a basic attack. */
  fromAbility?: Slot;
}

/** The hit triggers on-attack effects (and isn't a repeated on-hit application). */
export function triggersOnAttack(atk: AttackInfo): boolean {
  return atk.onAttack && !atk.phantom;
}

/** Apply the attack's on-hit effects `n` more times. */
export function addOnHitRepeat(atk: AttackInfo, n = 1) {
  atk.repeatOnHit = (atk.repeatOnHit ?? 0) + n;
}

/** A guaranteed crit an item or ability gives an attack (AttackInfo.forcedCrit). */
export interface ForcedCrit {
  modifier: number;
  naturalModifier: number;
  /**
   * The line that shows what it adds to the attack's damage (DamageRequest.credited): what gives it,
   * as damage names its source ('item:2512') and by name, and the line's label ("Opening Barrage
   * (crit)"). Without one, what it adds stays in the attack's hits (Deceive's crit, whose attack it is).
   */
  credit?: { id: string; source: string; label: string };
}

/** Guarantee a crit (see AttackInfo.forcedCrit). */
export function forceCrit(atk: AttackInfo, crit: ForcedCrit) {
  (atk.forcedCrit ??= []).push(crit);
}

export interface CastInfo {
  castId: number;
  /** "P" for a passive step, or an attack that is an ability (kit.attack.ability). */
  slot: Slot;
  /** The ability dashes/blinks the caster (Sudden Impact etc.). */
  dash?: boolean;
  resetsAttack?: boolean;
  variant?: string;
  /** Ability actually hits the target. */
  hitsTarget: boolean;
  /** Cast by an item active (Rocketbelt), not a champion ability. */
  item?: boolean;
  /** The cast of the ultimate, which Experimental Hexplate, Fiendhunter Bolts and Zeke's Convergence
   *  trigger on: an R's that is one (not Udyr's), or a cast the game counts as it (VariantSpec.ultimateCast). */
  isUltimate: boolean;
  label: string;
  /** Seconds the cast takes (0 for item actives). */
  castTime?: number;
  /** Its place in a recast chain (1: the first cast; expressions' `recast`). */
  recast?: number;
  /** Not an ability cast for Spellblade (AbilitySpec.noSpellblade). */
  noSpellblade?: boolean;
  /** How far it goes, where its step sets it (AbilitySpec.variableDistance; expressions' `distance`). */
  distance?: number;
  /** How long it lasts, or the target stays in it, where a step can set it (AbilitySpec.variableDuration;
   *  expressions' `seconds`): the step's, else its default. */
  seconds?: number;
  /** How many it counts of what it doesn't fire by itself, where a step can set it (AbilitySpec.variableCount's
   *  object form; expressions' `count`): the step's, else its default. */
  count?: number;
}

/**
 * Distance to the target (positions are not simulated): what attacks, missiles and dashes at it fly,
 * what Arcane Comet, Hexoptics C44 and Horizon Focus read, and what an item's or rune's area around
 * you has to reach (Immolate, Anguish, Zeke's Convergence's storm, Abyssal Mask, Aftershock). Unset,
 * your attack range (the simulation sets it; `default` is only a fallback).
 */
export const DISTANCE = {
  key: "distance",
  label: "Distance to target (units)",
  default: 550,
  min: 0,
  max: 2000,
  step: 25,
  description:
    "Where the target stands, edge to edge: your attack range unless set. Attacks, missiles and dashes at it fly this far, and what an item or rune does around you (Sunfire Aegis, Zeke's Convergence, Abyssal Mask, Aftershock) reaches it only within its range.",
};

/**
 * Your own health, shared by Last Stand, Absolute Focus, Immortal Path, Overlord's Bloodmail, Olaf,
 * Tryndamere and Dr. Mundo. It stays where it's set, as the target never fights back. Each switches
 * or stops ramping at a multiple of 10% (Absolute Focus 70, Immortal Path 50, Last Stand 60 to 30,
 * the rest 30, Tryndamere 10), so it steps by 10.
 */
export const SELF_HP: KitOption = {
  key: "self.hpPercent",
  label: "Your current HP (%)",
  default: 100,
  min: 10,
  max: 100,
  step: 10,
  description: "Your health as a percentage of your maximum health.",
};

/**
 * Out of the enemies' sight as the combo starts, shared by Umbral Glaive (its next attack readied)
 * and Fiddlesticks (his first ability hit fears).
 */
export const START_UNSEEN: KitOption = {
  key: "start.unseen",
  label: "Start unseen",
  default: 0,
  min: 0,
  max: 1,
  step: 1,
  description:
    "The combo starts with you out of the enemies' sight (or Fiddlesticks as an Effigy): Umbral Glaive's first attack deals its bonus true damage, and Fiddlesticks' first ability hit fears the target, so a later Terrify deals double damage. An unseen step in the combo readies Umbral Glaive again, and so does a second of your abilities' stealth.",
};

/**
 * Seconds you've already been fighting when the combo starts, shared by what builds up over a fight:
 * the damage bonus of Liandry's Torment, Riftmaker and Haunting Guise, and Grasp of the Undying's
 * charge. None takes more than 4 seconds.
 */
export const IN_COMBAT: KitOption = {
  key: "combat.seconds",
  label: "Seconds already in combat",
  default: 0,
  min: 0,
  max: 4,
  step: 1,
  description: "Starts the combo as if you had been fighting the target this long, so what builds up over a fight starts partway.",
};

/**
 * How long the target stays within an aura around you (Immolate, Unending Despair's Anguish) after
 * each of your attacks and casts, and from the combo's start; a wait keeps it there as long as it
 * lasts. In the game an aura keeps itself on for as long as an enemy is in range, which isn't the
 * combo's to say: this says it, 3 seconds as Immolate's own lasts after damage. Not in a combo of no
 * steps, where the target is never there.
 */
export const AURA_SECONDS: KitOption = {
  key: "aura.seconds",
  label: "Seconds in your aura after a cast",
  default: 3,
  min: 0,
  max: 30,
  step: 1,
  description:
    "How long the target stays within an aura around you (Sunfire Aegis, Unending Despair) after each of your attacks and casts, and from the combo's start. A wait keeps it there for as long as the wait lasts. An empty combo has it there for no time at all. In the game it burns for as long as an enemy is in range.",
};

/**
 * An item's or rune's stacks as the combo starts, from hits just before it (none by default), `max`
 * at most: they're fresh, lasting as long from the start as stacks gained then would. They count hits
 * already made, so the combo's first is the next: Kraken Slayer at 2 procs on the first attack.
 */
export function startStacks(name: string, key: string, max: number, description: string): KitOption {
  return { key, label: `${name} stacks at start`, default: 0, min: 0, max, step: 1, description };
}

/** The stacks a startStacks option sets, a whole number within its range. */
export const optStacks = (sim: Sim, o: KitOption) => Math.max(0, Math.min(o.max ?? Infinity, Math.round(sim.opt[o.key] ?? 0)));

/** A fraction as a percentage for a description: 0.075 → 7.5. */
export const pct = (x: number) => +(x * 100).toFixed(1);

/** Your current health as a fraction of your maximum (the option is a percentage). */
export const selfHp = (opt: Record<string, number>) => (opt[SELF_HP.key] ?? SELF_HP.default) / 100;

export interface SetupCtx {
  level: number;
  ranged: boolean;
  opt: Record<string, number>;
  champion: string;
  /** Number of legendary items (for "per legendary" scalings). */
  legendaryCount: number;
}

export interface EffectHooks {
  /** Static stat bonuses (computed once). */
  stats?(ctx: SetupCtx): Partial<StatMods> | void;
  /** Stat bonuses depending on simulation state (stacks, buffs). */
  dynamicStats?(sim: Sim): Partial<StatMods> | void;
  onStart?(sim: Sim): void;
  /** An attack, a cast or an active begins, each of a step's (AA*3), whatever it deals: not a wait. */
  onAct?(sim: Sim): void;
  /** An ability was cast (before its damage). */
  onCast?(sim: Sim, cast: CastInfo): void;
  /**
   * A stealth ended (AbilitySpec.stealth): an attack or a cast broke it, or it ran out. The enemies
   * see you again, after `seconds` out of their sight.
   */
  onStealthEnd?(sim: Sim, seconds: number): void;
  /**
   * An attack is launched: on-attack effects (the wiki's "on-attacking": attack speed stacks, Guinsoo's,
   * Navori, Hail of Blades) trigger now, before abilities cast while a ranged
   * attack's missile flies; what it deals waits for its hit (preAttack, onAttack). Same castId as the hit.
   */
  onLaunch?(sim: Sim, launch: AttackLaunch): void;
  /** Before on-hit effects resolve: may force a crit (atk.crit/critFactor) or request repeatOnHit. */
  preAttack?(sim: Sim, atk: AttackInfo): void;
  /** A basic attack (or on-hit-applying ability) hits the target; push on-hit damage into atk.extra. */
  onAttack?(sim: Sim, atk: AttackInfo): void;
  /**
   * An ability's hit that applies on-hit effects lands, `own` its damage: before they're worked out,
   * which is before its damage is dealt. What its damage fires ahead of itself fires now (Voltaic
   * Cyclosword's Galvanize), landing before the health the on-hit effects go by.
   */
  beforeOnHit?(sim: Sim, own: DamageRequest): void;
  /** Adjust a damage instance before mitigation (push amps, change raw). */
  beforeDamage?(sim: Sim, inst: DamageInstance): void;
  /**
   * An effect's beforeDamage made the hit a critical strike (Shadowflame's Cinderbloom, on magic and
   * true damage), its amp pushed: push what a crit gets (Yunara's passive). An attack's own crit is
   * onAttack's (atk.crit, critFactor).
   */
  onCrit?(sim: Sim, inst: DamageInstance): void;
  /** React to damage that was dealt (procs, burns, stack counters). */
  afterDamage?(sim: Sim, inst: DamageInstance): void;
  /** The target was crowd-controlled by an ability (immobilize: stun/root/knock-up/charm…). */
  onCrowdControl?(sim: Sim, cc: { kind: "immobilize" | "slow" | "impair"; castId: number; slot?: Slot; duration: number }): void;
  /** Resist reductions this effect currently applies to the target. */
  targetResist?(sim: Sim): { armorFlat?: number; armorPercent?: number; mrFlat?: number; mrPercent?: number } | void;
}

export interface Effect extends EffectHooks {
  id: string;
  label: string;
  source: "item" | "rune" | "kit" | "summoner";
  /** Short human-readable description of what the simulator models. */
  description?: string;
  /** Things the simulator does not model for this effect. */
  limitations?: string[];
  /** Item / summoner active usable as a combo step. */
  active?: {
    label: string;
    cooldown: number;
    /** Seconds the cast takes. */
    castTime?: number;
    /** Its cast ends a stealth: the wiki's "cast breaks stealth", the data's mCastingBreaksStealth on
     *  its spell (the Hydras' Crescents, Supersonic, Ignite; not Actualizer's Mana Made Real). */
    breaksStealth?: boolean;
    cast(sim: Sim, castId: number): void;
  };
  /** User-tunable parameters (e.g. stacks). */
  options?: KitOption[];
  /** Spellblade's hit, used up, where it's ready: for an attack landing on something else than the
   *  target, which its onAttack doesn't see (Sim.useSpellblade). */
  spellblade?(sim: Sim): DamageRequest | undefined;
}

export type { ComponentSpec };
