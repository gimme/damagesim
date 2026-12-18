// Shapes of the generated game data (data/generated/…), produced by scripts/build-data.ts.

/** One node of a Riot "GameCalculation" formula tree (see calc.ts for semantics). */
export type CalcPart =
  | { t: "dv"; name: string }
  | { t: "stat"; stat: number; formula: number; coef: number; target?: boolean }
  | { t: "statdv"; stat: number; formula: number; dv: string; target?: boolean }
  | { t: "statsub"; stat: number; formula: number; sub: CalcPart; target?: boolean }
  | { t: "num"; v: number }
  | { t: "sum"; parts: CalcPart[] }
  | { t: "prod"; a: CalcPart; b: CalcPart }
  | { t: "lerp"; start: number; end: number; statProgression?: boolean }
  | { t: "bp"; l1: number; init: number; bps: { level: number; perLevel: number; add: number }[] }
  | { t: "lvltable"; values: number[] }
  | { t: "effect"; idx: number }
  | { t: "cdmult" }
  | { t: "resource"; coef: number; formula: number; resource: number }
  | { t: "buff"; buff: string; coef: number }
  | { t: "buffdv"; buff: string; dv: string }
  | { t: "clamp"; floor: number | null; ceil: number | null; parts: CalcPart[] }
  | { t: "pow"; parts: CalcPart[]; exp: any }
  | { t: "ref"; name: string }
  | { t: "extdv"; spell: string; name: string }
  | { t: "lerpdv"; start: string; end: string }
  | { t: "bpdv"; l1: string; init: string; bps: { level: number; perLevel: string; add: string }[] }
  | { t: "lvldv"; base: string; perLevel: string }
  | { t: "buffelapsed"; buff: string; coef: number }
  | { t: "itemcount"; epicness: number; coef: number }
  | { t: "unknown"; type: string };

interface CalcCommon {
  /** Tooltip shows this value ×100 with a % sign. */
  pct?: boolean;
  tooltipOnly?: boolean;
  damageType?: number;
  precision?: number;
}

export type CalcNode =
  | ({ t: "calc"; parts: CalcPart[]; mult?: CalcPart; rangedMult?: CalcPart } & CalcCommon)
  | ({ t: "mod"; of: string; mult: CalcPart; rank?: number } & CalcCommon)
  | ({ t: "cond"; default: string | null; conditional: string; requirement: { type: string; buff?: string } } & CalcCommon);

export interface SpellData {
  path: string;
  scriptName: string;
  name: string;
  /** Raw tooltip with @Placeholders@ (see tooltip.ts to render). */
  tooltip: string;
  levelCount?: number;
  /** Per-rank values; index = rank (index 0 is a placeholder for "unlearned"). */
  dataValues: Record<string, number[]>;
  calcs: Record<string, CalcNode>;
  /** Legacy effect amounts; effects[i][rank]. */
  effects?: number[][];
  /** Cooldown per rank; index = rank. */
  cooldown?: number[];
  /** Cost per rank; index = rank - 1. */
  cost?: number[];
  castTime: number;
  /** Range per rank (index = rank): the wiki's, else the game files' tooltip range. */
  castRange?: number[];
  /** Speed of its missile, or of the caster's dash (the wiki's). */
  missileSpeed?: number;
  channel?: number;
  maxAmmo?: number[] | number;
  ammoRecharge?: number[] | number;
  tags?: string[];
  cooldownFixed?: boolean;
  /** Its HUD icons (one per form or state: Karma's Q, then its Mantra one), as paths under
   *  CommunityDragon's game folder. */
  icons?: string[];
}

export interface AbilityData {
  name: string;
  /** P = passive, X = not bound to a slot (alternate forms, sub-spells). */
  slot: "P" | "Q" | "W" | "E" | "R" | "X";
  spells: SpellData[];
}

export interface ChampionBaseStats {
  hp: number;
  hpPerLevel: number;
  hpRegen: number;
  hpRegenPerLevel: number;
  resource: string;
  mp: number;
  mpPerLevel: number;
  mpRegen: number;
  mpRegenPerLevel: number;
  ad: number;
  adPerLevel: number;
  armor: number;
  armorPerLevel: number;
  mr: number;
  mrPerLevel: number;
  ms: number;
  range: number;
  attackSpeed: number;
  attackSpeedRatio: number;
  /** Fraction per level (0.022 = 2.2%). */
  attackSpeedPerLevel: number;
  critDamageMultiplier: number;
  attackWindupOffset: number;
  attackCastTime?: number;
  attackTotalTime?: number;
  /**
   * The share of the windup's change with attack speed it takes, where not all of it (the data's
   * mAttackDelayCastOffsetPercentAttackSpeedRatio, the wiki's windup modifier): Senna's 0.6, Graves's
   * 0.1. See windupTime.
   */
  attackWindupScaling?: number;
  /** The attack's cast time at base attack speed at level 1 and at 18, between them by level, in place
   *  of attackCastTime (mOverrideAutoattackCastTime: Senna's 0.5s to 0.35s). */
  attackCastTimeByLevel?: [number, number];
  /**
   * The basic attack's missile, for attacks that fire one: its speed, and for one that slows down or
   * speeds up (Aurelion Sol, Ivern), at what rate and down or up to what speed.
   */
  attackMissile?: { speed: number; acceleration?: number; minSpeed?: number; maxSpeed?: number };
}

export interface ChampionData {
  id: string;
  key: number;
  name: string;
  title: string;
  tags: string[];
  partype: string;
  icon: string;
  attackType: "melee" | "ranged";
  adaptive: "physical" | "magic";
  stats: ChampionBaseStats;
  passive: { name: string; description: string };
  /** HUD icon of the passive and each ability slot, as a path under CommunityDragon's game folder. */
  abilityIcons: Partial<Record<"P" | "Q" | "W" | "E" | "R", string>>;
  abilities: AbilityData[];
}

export interface ChampionIndexEntry {
  id: string;
  key: number;
  name: string;
  title: string;
  tags: string[];
  icon: string;
  attackType: "melee" | "ranged";
  adaptive: "physical" | "magic";
  resource: string;
}

export interface ItemData {
  id: number;
  name: string;
  icon: string;
  gold: { total: number; base: number; sell: number; purchasable: boolean };
  tags: string[];
  from: number[];
  into: number[];
  depth: number;
  inStore: boolean;
  requiredChampion?: string;
  /** The groups it's limited to one item of, by the game files' ids (Items/ItemGroups/LifelineItems
   *  is "LifelineItems", an unnamed one its hash): only groups two or more of the data's items share.
   *  ITEM_GROUP_NAMES in items.ts has the names players know them by. */
  groups: string[];
  /** Normalized stat keys (see ITEM_STAT_FIELDS in build-data.ts). Percentages are fractions. */
  stats: Record<string, number>;
  dataValues: Record<string, number>;
  calcs: Record<string, CalcNode>;
  /** Tooltip values that differ for melee and ranged champions: the data value or calculation each
   *  side uses (Serpent's Fang's @ShieldShredMeleeRangedSplit@). */
  rangeSplits?: Record<string, { melee: string; ranged: string }>;
  /** Values the tooltip names @Effect1Amount@… */
  effects?: number[];
  /** The passive and active text with @Placeholders@ the shop text is generated from. */
  tooltip: string;
  /** Tooltip with numbers resolved by the game's own text generator. */
  description: string;
  plaintext: string;
}

export interface RuneData {
  id: number;
  key: string;
  name: string;
  tree: string;
  treeId: number;
  /** 0 = keystone row; -1 = stat shard. */
  row: number;
  icon: string;
  values: Record<string, number>;
  calcs: Record<string, CalcNode>;
  /** Long description (the rune page's text), with @Placeholders@. */
  description: string;
  /** In-game tooltip with @Placeholders@: calculations, and @f1@… values the rune's script sets in play. */
  tooltip: string;
  /** The texts the tooltip's {{ Key_@f1@ }} includes choose between, by lowercase key. */
  includes?: Record<string, string>;
  statModifiers?: unknown;
}

/** A rune tree. Its runes are the RuneData with its key as their `tree`. */
export interface RuneTreeData {
  id: number;
  key: string;
  name: string;
  /** What the tree is for ("Burst damage and target access"). */
  description: string;
  icon: string;
}

/** What a rune page is made of: the trees, in the client's order, and the three rows of stat shards. */
export interface RunePageData {
  trees: RuneTreeData[];
  /** Offense, flex and defense: the shards each row offers. */
  shards: { label: string; options: number[] }[];
}

export interface DataMeta {
  patch: string;
  ddragonVersion: string;
  cdragonVersion: string;
  /** When the wiki pages the build read cast times, ranges and missile speeds from were downloaded. */
  wikiFetchedAt: string;
  champions: number;
  items: number;
  runes: number;
}
