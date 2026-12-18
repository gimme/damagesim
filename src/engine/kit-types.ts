// Champion kit definitions: how an ability's game formulas turn into damage instances.
//
// Numbers never live here — amounts are expressions over the game's own calculations (calc.X),
// data values (dv.X), stats and the target. A kit only says *which* formula is dealt as *what*.
//
// Expression names (see sim.ts `resolvePath` for the full list):
//   calc.Name / dv.Name / rank            this ability's spell (calc evaluated at current rank, level, stats)
//   Q.calc.Name, P.dv.Name, R.rank        another slot's spell
//   spell['ScriptName'].calc.Name         any spell of the champion by script name
//   ad bonusAd baseAd ap maxHp bonusHp baseHp hp armor bonusArmor mr bonusMr as bonusAs critChance
//   critDamage lethality level ms bonusMs mana bonusMana range ah
//   target.maxHp target.hp target.missingHp target.hpPct target.missingHpPct target.bonusHp
//   target.armor target.mr target.bonusArmor target.bonusMr target.baseHp
//   opt.name        champion option (stacks etc., see KitOption)
//   stacks.name     a counter the kit maintains (hooks)
//   buff.name       1 if the caster has that buff, else 0;  debuff.name likewise on the target
//   hit             0-based index of the hit within a multi-hit component; hits = total
//   recast          1-based index of the cast within a recast chain (Riven Q1/Q2/Q3)
//   charge          seconds the slot's cast was held to charge (AbilitySpec.charge; its default before a cast)
//   seconds         seconds the slot's cast lasts, or the target stays in it (AbilitySpec.variableDuration):
//                   the step's, else its default; 0 for a cast without them
//   count           how many the slot's cast counts of what it doesn't fire by itself (AbilitySpec.variableCount's
//                   object form: the projectiles Mel's Rebuttal destroys): the step's, else its default; in
//                   the kit's `attack`, the number the attack takes (attack.variableCount)

import type { DamageType } from "./damage.ts";
import type { StatMods } from "./stats.ts";

export type Expr = string | number;

/** Seconds from a cast's start: for every ability, or per slot (see AbilitySpec.castLockout). */
export type CastLockout = Expr | Partial<Record<"Q" | "W" | "E" | "R", Expr>>;

export interface ComponentSpec {
  id: string;
  label: string;
  type: DamageType | "adaptive";
  /** Raw (pre-mitigation) damage of one hit. */
  amount: Expr;
  /** Number of hits in a default cast (user can override per combo step). */
  hits?: Expr;
  /** The most hits a longer duration or a step's count fires (variableDuration, variableCount; default: `hits`). */
  maxHits?: Expr;
  /** Seconds between hits. */
  interval?: Expr;
  /** Seconds after the cast completes before the first hit is fired (or lands, without travel). */
  delay?: Expr;
  /**
   * Seconds a fired hit is in flight before it lands, after `delay`: `true` to the target at its
   * missile's speed (reach / missileSpeed, from the data). A cast ended early still lands the hits
   * fired before it ends (Yuumi R's waves).
   */
  travel?: Expr | true;
  /** Area damage (some items/runes treat AoE differently). */
  aoe?: boolean;
  /** Damage over time (periodic). */
  dot?: boolean;
  /** This hit is a basic attack (applies on-hit, counts for attack-based runes, may crit). */
  attack?: boolean;
  /** Applies on-hit effects although not an attack (e.g. Ezreal Q). */
  onHit?: boolean;
  /**
   * Also triggers on-attack effects: stacking effects such as Guinsoo's, Rapid Firecannon charges,
   * Navori and Lethal Tempo (wiki "Attack effects", "Triggering on-attack effects"). Basic attacks
   * always do. Use with `onHit` or `attack`.
   */
  onAttack?: boolean;
  /**
   * On-hit applied by an area effect, which Press the Attack ignores (Katarina's daggers and R,
   * Evelynn's empowered E, Master Yi's Q). Single-target hits of area abilities (Yasuo Q) still count.
   */
  areaOnHit?: boolean;
  /**
   * Can critically strike; amount is multiplied by crit damage (or critMultiplier). Of an attack's
   * parts, it crits with the attack, guaranteed crits too. An empowered attack's components that
   * replace it (replaceBase) crit for the attack's part unless one says canCrit (then those crit,
   * all of them) or the first says canCrit: false (then the attack can't crit). See Sim.critAttack.
   */
  canCrit?: boolean;
  /** Custom crit multiplier expression, e.g. Yasuo Q. */
  critMultiplier?: Expr;
  /** Damage dealt by a pet/summon. */
  pet?: boolean;
  /**
   * Ultimate damage though no hit of the ultimate's own slot, or of an R that's no ultimate
   * (`notUltimate`): what the wiki says counts as it for Malignance's Hatefog and Axiom Arcanist
   * (Yunara's Arc of Ruin, Karma's Mantra abilities, Udyr's Awakened lightning and storm).
   */
  ultimate?: boolean;
  /**
   * Not counted as ability damage for item/rune triggers (e.g. passive procs): no spell effects,
   * still runes. Also an ability's attack that deals basic damage only (`attack: true`: Zeri's Burst Fire).
   */
  noProc?: boolean;
  /** Proc damage (the wiki's "deals proc damage", Smolder's Q burn): no spell effects (Liandry's,
   *  Luden's) and no rune triggers (Dark Harvest). */
  proc?: boolean;
  /** Proc damage special-cased to trigger Dark Harvest anyway (Teemo's Toxic Shot). */
  harvest?: boolean;
  /** Physical damage that adds a Black Cleaver stack in the frame another hit did: an attack's part
   *  that stacks it as the attack does (the wiki's list on the item; Senna's Relic Cannon, in the practice tool). */
  carve?: boolean;
  /**
   * A literal execute: `amount` is the health it executes below (`calc.Threshold`); it kills a target
   * at or under it as it lands, counting for that full value, and sets off nothing. The results mark
   * the line whether it's reached or not. See Sim.deal.
   */
  execute?: boolean;
  /**
   * Spell damage where the hit otherwise isn't: a passive's part of an attack (Diana's Moonsilver
   * Blade), which is the attack's default damage unless marked.
   */
  spell?: boolean;
  /** Short condition shown in the UI, e.g. "if the target is isolated". */
  condition?: string;
  note?: string;
  /** Display name of the damage source (default: the ability or passive name). */
  source?: string;
  /**
   * The basic ability whose passive deals this hit of the kit's `attack` (Ekko W's Parallel
   * Convergence): shown under that ability, and `calc.`/`dv.` are its spell's.
   */
  slot?: "Q" | "W" | "E" | "R";
  /** Extra percent armor/MR penetration (fraction) for this hit and what it sets off as it lands. */
  penPercent?: Expr;
  /**
   * A melee champion's hit that counts as a ranged one's (Gangplank's Parrrley, "applies on-hit effects
   * as a ranged attack"): the on-hit effects it applies and what its damage sets off as it lands take
   * the ranged values of items and runes (Blade of the Ruined King, Voltaic Cyclosword, Bastionbreaker).
   */
  ranged?: boolean;
  /**
   * Its damage is basic damage as well as spell damage (the wiki's "deals basic damage, but also
   * triggers spell effects": Gangplank's Parrrley): what goes by basic damage takes it (Hexoptics C44).
   */
  basic?: boolean;
  /** For attack/onHit components: fraction of item on-hit damage applied (Azir's soldiers, Akshan's E and R). */
  onHitEffectiveness?: Expr;
  /**
   * A clone's attack (Shaco's Hallucination; with `onHit`). The clone has its own copies of the
   * champion's items: the on-hit effects it applies are theirs, each with a state of its own from the
   * cast on (stacks at none, cooldowns over; Spellblade and Energize as the champion had them then),
   * so it takes nothing of the champion's (his Spellblade, his stacks) and gives him none. It applies
   * none of the runes' on-hit effects and no on-attack effects, and `onHitEffectiveness` is the share
   * of all the items' damage it deals. Its hits count toward what the champion's own began
   * (Electrocute's three), and begin none. As in the practice tool (16.24).
   */
  clone?: boolean;
  /**
   * Whether all hits share the cast (count once for "N separate hits" effects like Electrocute).
   * Default: true, except multi-hit `attack: true` components, whose hits are separate attacks.
   * On an empowered attack's hit (`empowerAttacks.components`), false makes it a cast instance of
   * its own beside the attack's (Udyr's Wingborne Storm pulse).
   */
  sameCast?: boolean;
  /**
   * An `attack: true` component whose hits are one attack fired as several (Zeri's Burst Fire
   * rounds): the first to land applies its on-hit and on-attack effects, the rest only deal its basic
   * damage. They share the cast.
   */
  onHitOnce?: boolean;
  /** Bonus damage on top of the basic attack (attack: true components only replace when replaceAttack). */
  /** Clamp min/max of the computed amount (after evaluation). */
  min?: Expr;
  max?: Expr;
}

/** What empowers an attack: a buff's next attacks (BuffSpec.empowerAttacks), an attack variant's (AttackVariantSpec.empower). */
export interface EmpowerAttacks {
  count: Expr;
  components: ComponentSpec[];
  /**
   * The empowered attack's own physical damage is replaced by the components. The results credit
   * the basic attack with what it would have dealt and the ability with the rest (Garen Q). That
   * part is the attack's, which crits; the rest crits only where a component says canCrit.
   */
  replaceBase?: boolean;
  /** With replaceBase: someone else attacks instead (Azir's soldiers), so all of it is the ability's. */
  otherAttacker?: boolean;
  /**
   * The attack itself is also the ability's spell damage, the wiki's "basic damage and spell
   * damage" (Wukong Q, Kayle E): like an attack the components replace (Garen Q).
   */
  spell?: boolean;
  /** Attack resets the auto-attack timer. */
  resetsAttack?: boolean;
  /** Extra times on-hit effects apply with each empowered attack (Renekton W: 1 or 2). */
  onHitRepeats?: Expr;
  /** Crowd control applied when the empowered attack lands (TF gold card, Trundle Q slow). */
  cc?: CCSpec[];
  /**
   * Of the empowerments of a group an attack takes one: its variant's (AttackVariantSpec.empower),
   * else the one applied first (Caitlyn's Headshots, one an attack: AA:headshot, her passive's, or a
   * trap's or the net's).
   */
  group?: string;
}

export interface BuffSpec {
  id: string;
  label: string;
  /** Seconds. */
  duration: Expr;
  /** Stat bonuses while active, as expressions (keys of StatMods with numeric values). */
  stats?: Partial<Record<NumericStatKey, Expr>>;
  /** Percent penetration while active (fractions); the bonus* forms apply to bonus resists only. */
  armorPenPercent?: Expr;
  magicPenPercent?: Expr;
  bonusArmorPenPercent?: Expr;
  bonusMagicPenPercent?: Expr;
  /** Empowers the next N basic attacks with extra components. */
  empowerAttacks?: EmpowerAttacks;
  /** Extra components on every basic attack while active. */
  onHit?: ComponentSpec[];
  /** Multiplies outgoing damage while active (e.g. 0.1 for +10%). */
  damageAmp?: Expr;
}

export type NumericStatKey = {
  [K in keyof StatMods]: StatMods[K] extends number ? K : never;
}[keyof StatMods];

export interface DebuffSpec {
  id: string;
  label: string;
  duration: Expr;
  /** Apply before the first hit's damage (default: after, so the applying hit isn't amplified). */
  applyBeforeHit?: boolean;
  /** Percent armor/MR reduction (fraction) and flat reduction. */
  armorReduction?: Expr;
  armorReductionFlat?: Expr;
  mrReduction?: Expr;
  mrReductionFlat?: Expr;
  /** Target takes this much more damage from the caster (fraction). */
  damageTakenAmp?: Expr;
  /** Stacks up to this many times (each application adds a stack). */
  maxStacks?: Expr;
  /** Apply only once the cast has landed this many hits (e.g. Garen E shred after 6 strikes). */
  afterHits?: number;
  /**
   * The debuff is a mark detonated by a later attack/ability from a *different* cast (Lux passive):
   * the components are dealt and the mark is removed.
   */
  /** `slot`: which slot the detonation counts as (default: the slot that applied the debuff; Lux passive uses 'P'). */
  consume?: { by: ConsumeBy | ConsumeBy[]; components: ComponentSpec[]; slot?: "P" | "Q" | "W" | "E" | "R" };
  /**
   * Delayed detonation when the debuff expires (Zed R, Tahm…): deals the components plus
   * `storeFraction` × the post-mitigation damage you dealt to the target while it was active. With
   * `storeOwn`, only the physical and magic damage of the champion's own attacks and abilities, not
   * items', runes' or summoner spells', nor true damage (Yone E, wiki).
   */
  detonate?: { components: ComponentSpec[]; storeFraction?: Expr; storeType?: "physical" | "magic" | "true"; storeOwn?: boolean; label?: string };
}

/**
 * A stacking mark on the target driven by your hits (Darius bleed, Vayne silver bolts, Brand
 * blaze, Kai'Sa plasma, Ekko resonance…). Use `stacks.<id>` in expressions to read the count.
 */
export interface MarkSpec {
  id: string;
  label: string;
  maxStacks: Expr;
  /** Seconds; refreshed whenever a stack is added. */
  duration: Expr;
  /** Which hits add a stack: 'attack' (basic attacks), 'ability' (any ability), or slots. */
  appliedBy: ("attack" | "ability" | "onhit" | "P" | "Q" | "W" | "E" | "R")[];
  /** Stacks added per qualifying hit (default 1). Expression may use `hit` context. */
  stacksPerHit?: Expr;
  /** Count at most one stack per cast (default true). */
  oncePerCast?: boolean;
  /** Damage dealt each time a stack is applied (after the hit). */
  onStack?: ComponentSpec[];
  /** Damage over time while the mark is active, scaling with `stacks.<id>`. */
  dot?: { interval: Expr; components: ComponentSpec[] };
  /** When stacks reach maxStacks: deal components, optionally consume all stacks, optional cooldown. */
  atMax?: { components: ComponentSpec[]; consume?: boolean; cooldown?: Expr; buff?: BuffSpec; debuff?: DebuffSpec; cc?: CCSpec[] };
  /** Slot whose spell provides calc./dv. context for this mark's expressions (default 'P'). */
  slot?: "P" | "Q" | "W" | "E" | "R";
  /** Percent armor / magic resist reduction per stack while the mark is active (fractions). */
  armorReductionPerStack?: Expr;
  mrReductionPerStack?: Expr;
}

export type ConsumeBy = "attack" | "ability" | "any" | "Q" | "W" | "E" | "R";

/** Crowd control applied to the target when the ability first hits. */
export interface CCSpec {
  /** immobilize = stun/root/knock-up/charm/fear/taunt/suppress/sleep; impair = silence/blind/ground/polymorph/disarm. */
  kind: "immobilize" | "slow" | "impair";
  /** Seconds; ≤ 0 means no CC (lets an expression make it conditional). */
  duration: Expr;
  /** Seconds after the first hit before the CC lands (delayed stuns/roots). */
  delay?: Expr;
}

/**
 * Stealth a cast gives: invisibility or camouflage, the enemies not seeing you while it lasts
 * (camouflage at any distance: who stands near enough to see through it isn't simulated). An attack
 * ends it, and a cast other than those it names. What waits on your having been unseen reads it
 * (Umbral Glaive's Nightstalker), as it would the combo's `unseen` step, and what waits on your
 * leaving stealth (Sudden Impact).
 */
export interface StealthSpec {
  /** Seconds it lasts once it has begun; none at 0 or less (Vayne's Tumble outside Final Hour). */
  duration: Expr;
  /**
   * Camouflage, the wiki's word for it, where not invisibility: the stealth to come to a fight in.
   * Cast before the fight has begun (no attack yet, no cast at the target, no active, no seconds
   * already in combat), it's taken as cast ahead of it: you're in it as the step is taken and have
   * been for long, its fade-in over (Twitch's "Q AA", Rengar's "R AA"). Cast in a fight it begins when
   * it does, as invisibility always.
   */
  camouflage?: boolean;
  /** Seconds from the cast's start until it begins, where not the cast time: a fade-in (Twitch's
   *  Ambush), a hop to complete (Aurora's). An attack or a cast before then doesn't end it. */
  delay?: Expr;
  /** The abilities whose cast doesn't end it (Shaco's Jack in the Box and Hallucinate in Deceive). */
  keeps?: ("Q" | "W" | "E" | "R")[];
  /** An attack ends it as its windup ends (the wiki's "breaks the stealth at the end of the attack
   *  windup"), where otherwise as the windup starts. */
  untilLaunch?: boolean;
  /** Seconds after an attack or a cast ended it until it's back, while it lasts (Akali's shroud,
   *  Senna's mist), each attack and cast starting them anew. */
  regain?: Expr;
}

/**
 * An alternate cast. Fields it doesn't set fall back to the ability's (buff, debuff, cc, castTime…);
 * set `cc: []` / `buff: []` to clear them.
 */
export interface VariantSpec {
  label: string;
  /**
   * Its own name, a spell of its own (another form's: Venomous Bite; Arc of Ruin): its hits show
   * under it rather than under the ability's name with the label ("Neurotoxin (Venomous Bite)").
   */
  name?: string;
  /** Its icon, where not its `spell`'s (see AbilitySpec.icon): Yunara's Arc of Ruin 'YunaraW2'. */
  icon?: string;
  /**
   * Cast in place of the ability while this holds, the step naming no variant (Yunara's W and E in
   * Transcendent State: `buff.yunaraR`); only then when it names it. The combo card doesn't offer it.
   */
  when?: Expr;
  /** Script name of the spell providing calc./dv. for this variant (e.g. another form's spell). */
  spell?: string;
  /**
   * Ultimate haste is its cooldown's, not basic ability haste (Yunara's Arc of Ruin and Untouchable
   * Shadow, wiki). Its damage is ultimate damage where its components say so (ComponentSpec.ultimate);
   * its cast isn't the ultimate's (Experimental Hexplate).
   */
  ultimateHaste?: boolean;
  /**
   * Its cast is the ultimate's for what casting the ultimate sets off (Experimental Hexplate,
   * Fiendhunter Bolts, Zeke's Convergence), though the ability isn't one: Udyr's Awakened casts (wiki).
   */
  ultimateCast?: boolean;
  components: ComponentSpec[];
  resetsAttack?: boolean;
  dash?: boolean;
  /** Its own stealth, where not the ability's (Qiyana's grass Elemental Wrath). */
  stealth?: StealthSpec;
  cc?: CCSpec[];
  lockout?: Expr;
  attackLockout?: Expr;
  castLockout?: CastLockout;
  cooldown?: Expr;
  buff?: BuffSpec | BuffSpec[];
  /** `null` clears the ability's debuff for this variant. */
  debuff?: DebuffSpec | null;
  castTime?: Expr;
  /** Not the ability's variableDistance (another form's spell: Takedown). */
  variableDistance?: boolean;
  /** Its own variableDuration, where not the ability's: a cast that leaves a pet or a zone, of an ability whose others don't. */
  variableDuration?: boolean | "target";
  /** Its cast is the last of the ability's recasts, however many came before (Jhin's 4th shot): the cooldown starts. */
  endsRecasts?: boolean;
  /**
   * What it leaves was put there before the combo (a box of Shaco's, armed and hidden; a turret of
   * Heimerdinger's, its beam charged): the step is the target meeting it, not a cast. It takes no
   * cast time, cooldown or charge and locks nothing out, no item or rune takes it for a cast (the
   * kit's own hooks get it), and it doesn't end a stealth. As many steps, as many of them. So too an
   * event that is no cast of the champion's (the death of Shaco's clone, `R:death`).
   */
  placed?: boolean;
  /**
   * Seconds from a `placed` step until what it stands for happens, where not at once (the death of
   * Shaco's clone, as its time on the target ends): its hits, and the seconds a step sets for them,
   * count from then. The champion isn't kept meanwhile.
   */
  wait?: Expr;
  /** It takes none of the ability's charges and waits for none (Heimerdinger's Apex Turret, placed without a Turret Kit). */
  noCharge?: boolean;
  note?: string;
}

/**
 * An alternate basic attack the combo picks (`AA:4th`, Jhin's fourth shot), where which attack is that
 * one goes by what came before the combo: nothing counts the attacks to tell. The kit's hooks make it
 * what it is, reading `atk.variant`.
 */
export interface AttackVariantSpec {
  label: string;
  note?: string;
  /**
   * It empowers the attack, as a buff's next attacks are (BuffSpec.empowerAttacks): Zeri's AA:charged,
   * which replaces it, Caitlyn's AA:headshot.
   */
  empower?: Omit<EmpowerAttacks, "count">;
  /**
   * The attack lands on something else than the target (one of Gangplank's Powder Kegs): it deals the
   * target nothing by itself and applies no on-hit or on-attack effects of items, runes or buffs to it.
   * The kit's own hooks get it (`atk.variant`, its crit) and deal what comes of it.
   */
  offTarget?: boolean;
}

export interface AbilitySpec {
  /** Script name of the spell holding the calcs (default: the slot's root spell). */
  spell?: string;
  /** Display name override. */
  name?: string;
  /**
   * The HUD icon its hits and steps show, where not its spell's first: a spell's script name and,
   * after `#`, which of its icons, an expression (Karma's Mantra 'KarmaQ#1', Kayn's 'KaynQ#opt.form').
   */
  icon?: string;
  /** Passive only: rank used for its data values (e.g. 'R.rank + 1' or 'level >= 11 ? 3 : 1'). Default 1. */
  rank?: Expr;
  /** Seconds the cast takes (default: the spell's cast time); may be an expression. */
  castTime?: Expr;
  components?: ComponentSpec[];
  /** Alternate casts (e.g. Lee Sin Q2, Nidalee cougar form, empowered Rengar abilities). */
  variants?: Record<string, VariantSpec>;
  /** Default variant key when the combo doesn't specify one. */
  defaultVariant?: string;
  /** Self buff(s) applied on cast. */
  buff?: BuffSpec | BuffSpec[];
  /**
   * Seconds the caster is busy from the start of the cast (channels, dashes), without delaying the
   * damage (which follows castTime + delay). Default: the cast time.
   */
  lockout?: Expr;
  /**
   * Seconds from the start of the cast the caster can't attack, while still free to cast (the wiki's
   * "unable to move or attack while Rocket Grab is in flight"): delays the next attack, not the next
   * cast. A lockout that stops casting too ("unable to act") is `lockout`. Attack resets don't end
   * it: an ability that empowers the next attack (Blitzcrank E) can be cast, but its attack waits.
   */
  attackLockout?: Expr;
  /**
   * Seconds from the start of the cast the caster can't cast abilities, while still free to attack
   * (the wiki's "unable to cast Decimate or Apprehend for 0.25 seconds after Noxian Guillotine's
   * cast time"): every ability, or the listed slots each until its own seconds.
   */
  castLockout?: CastLockout;
  /**
   * The player chooses how long it lasts: ends the channel early (Smolder E: cast something, or fly
   * out of range) or leaves the toggle on (Karthus E). A combo step sets its seconds after the cast
   * time (`E{0.5s}`): its repeating hits land within them, up to their maxHits, and its lockout
   * ends with them. By default it lasts its lockout, or as long as its hits take.
   *
   * `'target'`: the target chooses, by staying in what the cast leaves or walking out of it: a zone on
   * the ground (Miss Fortune's Make It Rain), an aura around the champion (Hecarim's Spirit of
   * Dread), what follows the target as it moves (Yunara W's bead). The step's seconds are how long the
   * target is in it, from the cast time's end: its repeating hits land within them, up to their
   * maxHits, and a later hit doesn't. The cast itself goes on: its lockouts are as they are. By
   * default as long as its hits take, so `hits` is what a target usually takes of it.
   *
   * Either way expressions read the seconds, the step's or the default, as `seconds`: what ends with
   * them (a slow while in the zone, a shred that lingers a second after it, a lockout for as long as
   * a swing lasts), though not the hits and timing the default is worked out from.
   */
  variableDuration?: boolean | "target";
  /** The most seconds a variableDuration cast lasts after its cast time (default: its lockout, else as long as its hits' maxHits take). */
  maxDuration?: Expr;
  /** The fewest seconds, when it can't be ended sooner (a recast allowed after 0.5s); never less than until its first hit is fired. */
  minDuration?: Expr;
  /**
   * A cast of a few separate hits that a target takes only some of, called this ("waves": Yuumi R): a combo
   * step sets the count (`R{3}`), the first that many in the order they're fired, and its lockout
   * ends when the last of them is fired.
   *
   * As an object, a number of something the cast doesn't fire by itself, `unit` what it's called: what
   * the target does to it while it lasts, never acting by itself (the projectiles Mel's Rebuttal
   * destroys, the attacks Rammus takes in Defensive Ball Curl, those Jax's Counter Strike dodges), or
   * what comes of it afterwards (the axes Draven catches, the stones Taliyah's Seismic Shove knocks
   * the target through). A step sets it for its cast (`W{3}`), a whole number from `min` (default 0)
   * to `max`, `default` otherwise, and expressions read it as `count`: its hits, amounts and timing,
   * and its buffs'. A number that holds for the champion rather than for one cast is an option.
   */
  variableCount?: string | { unit: string; default: Expr; min?: Expr; max: Expr };
  /**
   * What it deals goes by how far it goes, which a combo step sets (`Q{1300u}`): the target's distance
   * for what flies at it (Nidalee's Javelin Toss, Fizz's lure), the star's whole flight (Zoe's Paddle
   * Star), the run before the attack it empowers (Hecarim's Devastating Charge). Its expressions, and
   * its buffs', read it as `distance` (`reach` capped at its range). By default `default`, else the
   * target's distance; at most `max`, else its range.
   */
  variableDistance?: boolean | { default?: Expr; max?: Expr };
  /**
   * Held to charge (Sion Q, Varus Q): a combo step sets the seconds held (`Q{0.5s}`), which
   * expressions read as `charge` (castTime, amounts, cc). `default`: the hold when the step doesn't
   * say (usually the full charge); `min`: the earliest release (default 0); `max`: the longest hold
   * (default `default`).
   */
  charge?: { default: Expr; min?: Expr; max?: Expr };
  /** Base cooldown (before haste) when the data's cooldown is missing or wrong, e.g. 'calc.CD'. */
  cooldown?: Expr;
  /** This slot isn't an ultimate (Udyr R): no ultimate haste, its cast isn't the ultimate's for items
   *  but where a variant says so (VariantSpec.ultimateCast), and its damage isn't ultimate damage but
   *  where a component says so (ComponentSpec.ultimate). */
  notUltimate?: boolean;
  debuff?: DebuffSpec;
  resetsAttack?: boolean;
  /** Crowd control applied on the first hit (drives Aftershock, Cheap Shot, Glacial…). */
  cc?: CCSpec[];
  /** The cast dashes or blinks (Sudden Impact). */
  dash?: boolean;
  /** The cast makes you invisible or camouflaged (see StealthSpec). */
  stealth?: StealthSpec;
  /** Ability can be cast this many times per cooldown (Ahri R, Akali R, Riven Q…; Xerath R's missiles, by its rank). */
  recasts?: Expr;
  /** Seconds before the next recast is possible (default: the cast time). */
  recastDelay?: Expr;
  /** Seconds during which the next recast is allowed; afterwards the chain ends and the cooldown applies. */
  recastWindow?: Expr;
  /** Measure recastWindow from the first cast (default) or from the previous cast (Aatrox Q, Riven Q). */
  recastWindowFrom?: "first" | "previous";
  /** Doesn't hit the target (self buff) — still counts as an ability cast for Sheen etc. */
  noTarget?: boolean;
  /** An ability cast for on-cast effects, but not for Spellblade (Zeri's Burst Fire, wiki). */
  noSpellblade?: boolean;
  /**
   * Its cooldown (`cooldown`) is an attack timer (Zeri's Burst Fire, "1 / attack speed"): ability
   * haste, Navori's Transcendence and Actualizer's faster cooldowns don't shorten it, and attack
   * resets reset it.
   */
  attackTimer?: boolean;
  /** Sets off a hit that can crit outside its components (Viego R's second strike), so a crit mark (R!) applies to it. */
  followUpCrits?: boolean;
  notes?: string[];
}

export interface KitOption {
  key: string;
  label: string;
  default: number;
  min?: number;
  max?: number;
  step?: number;
  /** Boolean toggle when true (0/1). */
  toggle?: boolean;
  /** The item it stands for, whose icon it's shown by in place of the champion's (Gangplank's upgrades, bought as items). */
  item?: number;
  /**
   * What it's shown by in place of the champion's icon: the ability it's a parameter of, by its slot
   * ('P', 'Q'…), with that ability's icon as its key shows it; or a spell of the champion's, named as
   * AbilitySpec.icon names one ('JayceStanceHtG', 'KarmaQ#1').
   */
  icon?: string;
  description?: string;
}

/** Static stat modifications from a champion's passive (e.g. stacking AP, bonus AD from crit). */
export type KitStatsFn = (ctx: {
  level: number;
  opt: Record<string, number>;
  ranks: Record<string, number>;
  evalExpr: (e: Expr, slot?: string) => number;
}) => Partial<StatMods>;

export interface ChampionKit {
  id: string;
  /**
   * verified – checked against in-game/wiki numbers by a person or reviewer
   * curated  – hand-written mapping of game formulas to damage instances
   * auto     – generated from tooltips (damage values exact, semantics best-effort)
   */
  status: "verified" | "curated" | "auto";
  notes?: string[];
  options?: KitOption[];
  abilities: Partial<Record<"P" | "Q" | "W" | "E" | "R", AbilitySpec>>;
  /** Basic attack modifications. */
  attack?: {
    /** Extra components on every attack (passive on-hits). */
    onHit?: ComponentSpec[];
    /** `onHit` is an on-hit effect: an ability that applies on-hit effects applies it too (Senna's
     *  Relic Cannon with Piercing Darkness, in the practice tool), where otherwise only her attacks do. */
    onHitEffect?: boolean;
    /** Multiplier on the basic attack's AD portion (e.g. Kalista 0.9?). */
    damageMult?: Expr;
    /** Every Nth attack gets these components (Jhin 4th shot, Vayne W, Diana P…). With `onRepeats`,
     *  so does each repeated application of that attack's on-hit effects (Kennen W, wiki). */
    everyNth?: { n: number; components: ComponentSpec[]; label: string; counts?: "attacks" | "hits"; resetAfter?: number; onRepeats?: boolean };
    /** Damage type of the basic attack itself (default physical). */
    type?: DamageType;
    /** Can this champion's basic attacks critically strike (default true; an ability's attack hit crits by its own canCrit). */
    canCrit?: boolean;
    critMultiplier?: Expr;
    /** Fixed attack speed (attacks/second) replacing the normal formula (Jhin). */
    attackSpeed?: Expr;
    /** Nonzero while a ranged champion's form attacks in melee (Elise's Spider Form, Nidalee's
     *  cougar): its attacks land as their windup ends, with no missile. */
    melee?: Expr;
    /**
     * Each attack is an ability (Zeri's Living Battery: "treated as Abilities"), with an attack's
     * timing: on-cast effects trigger as it hits (it arms Spellblade then), all it deals is spell
     * damage (spell effects: Liandry's, Luden's), and it applies no on-hit or on-attack effects of
     * items or runes (it doesn't use Spellblade). What the kit's own buffs add to it still applies.
     */
    ability?: boolean;
    /** Alternate attacks an attack step names (`AA:4th`); the Combo card offers them on the step. */
    variants?: Record<string, AttackVariantSpec>;
    /**
     * A number each attack takes, which an attack step sets (`AA{2}`), as a cast's count is
     * (AbilitySpec.variableCount's object form): the pellets of Graves's attack that hit. The attack's
     * expressions (damageMult, critMultiplier, onHit) read it as `count`, hooks as `atk.count`.
     */
    variableCount?: { unit: string; default: Expr; min?: Expr; max: Expr };
  };
  stats?: KitStatsFn;
  /** Stacking marks on the target (see MarkSpec). */
  marks?: MarkSpec[];
  /** Map buff-hash references in game formulas (BuffCounter parts) to expressions, e.g. option values. */
  buffStacks?: Record<string, Expr>;
  /** Free-form hooks for mechanics the declarative format can't express. */
  hooks?: import("./effects.ts").EffectHooks;
}
