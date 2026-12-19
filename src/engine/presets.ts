// Target archetypes ("squishy", "fighter", "tank") whose stats follow the target's level.
//
// A preset = the average base stats of its champion class (game data, Riot's primary class tag)
// at the target level + what it has bought of its build by that level + health rune shards. Its
// build is a pair of boots, then five items, in the order bought (real items from the game data):
// the typical one, or the one the scenario gives instead. It has the boots from level 7 and an
// item more from 9, 11, 14, 16 and 18 (ITEMS_BY_LEVEL), whichever build it is: the boots have a
// level of their own and take none of the items'. A champion target's build, the one it's given,
// is bought at the same levels (boughtAt). Only the items' stats count: the target never fights
// back, so their passives and actives don't apply. The squishy's typical build is of damage items
// alone: the defensive item it buys in some games isn't one it has in most, so those are options
// to give it (the Target card's, a click each).

import type { ChampionBaseStats, ItemData } from "./data-types.ts";
import { findItem, type GameData } from "./gamedata.ts";
import { GAME } from "./stats.ts";

export type TargetPreset = "squishy" | "fighter" | "tank";

export interface PresetDef {
  label: string;
  /** Primary class tags whose base stats are averaged. */
  classes: string[];
  /** Its boots, then five items in purchase order; null = one without health or resists (damage items, boots without resists). */
  build: (string | null)[];
  /** Defensive items it buys in some games, none of them in its typical build: the Target card offers them, to add with a click. */
  options?: string[];
  /** Health shards: flat (+65) and/or scaling (+10–180 by level). */
  shards: { flat: boolean; scaling: boolean };
  description: string;
}

export const TARGET_PRESETS: Record<TargetPreset, PresetDef> = {
  squishy: {
    label: "Squishy",
    classes: ["Marksman", "Mage", "Assassin"],
    build: [null, null, null, null, null, null],
    // Either pair of resist boots, and an armor and a magic resist item each for those who build AP and AD.
    options: ["Plated Steelcaps", "Mercury's Treads", "Zhonya's Hourglass", "Banshee's Veil", "Guardian Angel", "Maw of Malmortius"],
    shards: { flat: false, scaling: true },
    description: "Average marksman, mage and assassin with a damage build: no defensive items but the ones you add.",
  },
  // What a Camille or a Jax buys: damage with health on it, and a resist item or two late.
  fighter: {
    label: "Fighter",
    classes: ["Fighter"],
    build: ["Plated Steelcaps", "Trinity Force", "Sundered Sky", "Sterak's Gage", "Death's Dance", "Maw of Malmortius"],
    shards: { flat: false, scaling: true },
    description: "Average fighter with a damage-and-health build, as Camille or Jax buys.",
  },
  tank: {
    label: "Tank",
    classes: ["Tank"],
    build: ["Plated Steelcaps", "Sunfire Aegis", "Kaenic Rookern", "Thornmail", "Jak'Sho, The Protean", "Warmog's Armor"],
    shards: { flat: true, scaling: true },
    description: "Average tank with a full tank build.",
  },
};

/**
 * Finished items (boots included) at a champion level, for a laner with typical gold income:
 * boots around level 7, first legendary around 9, then one item every ~2 levels (6 at 18).
 */
const ITEMS_BY_LEVEL = [0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 6, 6];

/** How {@link itemsAtLevel} picks the item count, for people reading it. */
export const ITEMS_BY_LEVEL_RULE = "boots around level 7, the first item around 9, then one every ~2 levels (6 items at 18)";

export function itemsAtLevel(level: number): number {
  return ITEMS_BY_LEVEL[Math.max(1, Math.min(GAME.maxLevel, Math.round(level)))];
}

/** The level at which the typical build reaches `count` items (undefined beyond 6). */
export function levelForItems(count: number): number | undefined {
  const level = ITEMS_BY_LEVEL.findIndex((n, l) => l >= 1 && n >= count);
  return level > 0 ? level : undefined;
}

/**
 * The level the typical build has its `n`th item at, its boots aside: the first at 9, then at 11, 14,
 * 16 and 18; one past its last at the last's.
 */
export function levelForLegendary(n: number): number {
  return levelForItems(Math.max(1, Math.min(n, Math.max(...ITEMS_BY_LEVEL) - 1)) + 1)!;
}

export function isTargetPreset(s: unknown): s is TargetPreset {
  return typeof s === "string" && s in TARGET_PRESETS;
}

/** The levels a build's six are bought at: its boots at 7, then its five items at 9, 11, 14, 16 and 18. */
export const BUILD_LEVELS: readonly number[] = [1, 2, 3, 4, 5, 6].map((n) => levelForItems(n)!);

/**
 * What a target has bought of its build at its level, a preset's or a champion's: the first of them,
 * as many as its level buys (itemsAtLevel), those without health or resists (null) among them.
 */
export function boughtAt<T>(build: readonly T[], level: number): T[] {
  return build.slice(0, itemsAtLevel(level));
}

/** The preset's typical build, all six: its boots, then five items in purchase order; null = one without health or resists. */
export function typicalBuild(data: GameData, preset: TargetPreset): (ItemData | null)[] {
  return TARGET_PRESETS[preset].build.map((x) => (x === null ? null : findItem(data, x)));
}

const classCache = new WeakMap<GameData, Map<string, ChampionBaseStats>>();

/** Average base stats (and growth) of champions whose primary class is one of `classes`. */
export function classAverageStats(data: GameData, classes: string[]): ChampionBaseStats {
  const key = classes.join(",");
  let cache = classCache.get(data);
  if (!cache) classCache.set(data, (cache = new Map()));
  const hit = cache.get(key);
  if (hit) return hit;
  const champs = Object.values(data.champions).filter((c) => classes.includes(c.tags?.[0] ?? ""));
  if (!champs.length) throw new Error(`no champions of class ${key}`);
  const avg = { ...champs[0].stats } as ChampionBaseStats & Record<string, unknown>;
  for (const k of Object.keys(avg)) {
    const vals = champs.map((c) => (c.stats as unknown as Record<string, unknown>)[k]).filter((v): v is number => typeof v === "number");
    if (vals.length === champs.length) (avg as Record<string, unknown>)[k] = vals.reduce((s, v) => s + v, 0) / vals.length;
  }
  cache.set(key, avg);
  return avg;
}

/** Health from the preset's rune shards at a level. */
export function presetShardHp(data: GameData, preset: TargetPreset, level: number): number {
  const def = TARGET_PRESETS[preset];
  const scaling = data.runes.find((r) => r.id === 5001);
  const flat = data.runes.find((r) => r.id === 5011);
  let hp = 0;
  if (def.shards.scaling && scaling) hp += scaling.values.StatGainMin + ((scaling.values.StatGainMax - scaling.values.StatGainMin) * (level - 1)) / 17;
  if (def.shards.flat && flat) hp += flat.values.StatGain;
  return hp;
}

export interface ResolvedPreset {
  preset: TargetPreset;
  level: number;
  base: ChampionBaseStats;
  /** The ones whose stats count: those of its build it has bought at its level that have health or resists. */
  items: ItemData[];
  /** Bonus health from rune shards. */
  shardHp: number;
  label: string;
}

/**
 * A preset at a level, with what it has bought by then of its build: the typical one, or `build` in
 * its place when given, in the order bought (its boots first; null = one without health or resists).
 * Either way as many as its level buys (itemsAtLevel), so a build of its own follows its level too.
 */
export function resolvePreset(data: GameData, preset: TargetPreset, level: number, build?: (ItemData | null)[]): ResolvedPreset {
  const def = TARGET_PRESETS[preset];
  const bought = boughtAt(build ?? typicalBuild(data, preset), level);
  const owned = bought.filter((x): x is ItemData => x !== null);
  return {
    preset,
    level,
    base: classAverageStats(data, def.classes),
    items: owned,
    shardHp: presetShardHp(data, preset, level),
    label: `${def.label} lvl ${level}, ${bought.length} item${bought.length === 1 ? "" : "s"}${owned.length ? ` (${owned.map((i) => i.name).join(", ")})` : ""}`,
  };
}
