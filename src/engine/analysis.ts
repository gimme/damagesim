// Higher-level analyses built on simulate(): compare builds, rank items and sets of items, optimize
// item sets, order combos, and sweep target resistances. Used by the CLI and the web UI. What says
// which items to buy (rankItems, searchItemSets, optimizeItems) has each item's active used, in the
// combo or not (ActiveUse), unless told not to (their `actives` option).

import type { GameData } from "./gamedata.ts";
import { UPGRADED_FROM, findChampion, findItem, isUpgraded } from "./gamedata.ts";
import { simulate, isLegendary, usesMana, Sim, type Scenario, type SimResult } from "./sim.ts";
import type { DamageInstance } from "./effects.ts";
import { parseCombo, formatCombo, type ComboStep } from "./combo.ts";
import { groupRivals, itemGroups } from "./items.ts";
import type { ItemData } from "./data-types.ts";
import { itemsAtLevel, levelForLegendary } from "./presets.ts";

export type Metric = "damage" | "burst" | "percentHp" | "damagePerGold" | "killTime" | "dps";
/** What an item's gain is of: the combo's damage, or its damage per second (SimResult.dps). */
export type GainMetric = Extract<Metric, "damage" | "dps">;

export interface Summary {
  label: string;
  totalDamage: number;
  comboDamage: number;
  dotDamage: number;
  percentOfHp: number;
  killed: boolean;
  killTime?: number;
  duration: number;
  dps: number;
  gold: number;
  items: string[];
  byType: SimResult["byType"];
  warnings: string[];
}

export function summarize(r: SimResult, label: string): Summary {
  return {
    label,
    totalDamage: round(r.totalDamage),
    comboDamage: round(r.comboDamage),
    dotDamage: round(r.dotDamage),
    percentOfHp: round(r.percentOfHp, 4),
    killed: r.killed,
    ...(r.killTime !== undefined ? { killTime: round(r.killTime, 3) } : {}),
    duration: round(r.duration, 3),
    dps: round(r.dps),
    gold: r.gold,
    items: r.items.map((i) => i.name),
    byType: { physical: round(r.byType.physical), magic: round(r.byType.magic), true: round(r.byType.true) },
    warnings: r.warnings,
  };
}

export function metricValue(r: SimResult, metric: Metric): number {
  switch (metric) {
    case "damage":
      return r.totalDamage;
    case "burst":
      return r.comboDamage;
    case "percentHp":
      return r.percentOfHp;
    case "damagePerGold":
      return r.gold > 0 ? r.totalDamage / r.gold : r.totalDamage;
    case "killTime":
      // Lower is better: return negative time (kills first), unkilled ranked by damage.
      return r.killTime !== undefined ? 1e6 - r.killTime : r.totalDamage;
    case "dps":
      return r.dps;
  }
}

export function round(v: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

// -----------------------------------------------------------------------------
// Compare builds / scenarios

export interface Variant {
  label?: string;
  /** Fields that replace the base scenario's (items, runes, level, ranks, combo, options…). */
  changes: Partial<Scenario>;
}

export function compare(data: GameData, base: Scenario, variants: Variant[], metric: Metric = "damage") {
  const results = variants.map((v, i) => {
    const sc: Scenario = { ...base, ...v.changes, options: { ...base.options, ...v.changes.options } };
    const r = simulate(data, sc);
    return { ...summarize(r, v.label ?? describeVariant(v, i)), score: metricValue(r, metric) };
  });
  results.sort((a, b) => b.score - a.score);
  return { metric, results };
}

function describeVariant(v: Variant, i: number): string {
  const parts: string[] = [];
  if (v.changes.items) parts.push(v.changes.items.join(" + "));
  if (v.changes.runes) parts.push(`runes: ${v.changes.runes.join(", ")}`);
  if (v.changes.combo) parts.push(`combo: ${typeof v.changes.combo === "string" ? v.changes.combo : formatCombo(v.changes.combo)}`);
  if (v.changes.level) parts.push(`level ${v.changes.level}`);
  return parts.join(" | ") || `variant ${i + 1}`;
}

// -----------------------------------------------------------------------------
// Actives: an item to buy is worth what it adds with its active used.

/**
 * An item's active as its item is ranked with it, where the combo has no step for it: Hextech
 * Gunblade's Lightning Bolt is half of what it adds, and its step is in no combo before it's bought.
 * Its step, to add to the combo with the item, and where it goes.
 */
export interface ActiveUse {
  /** The item, by id. */
  id: number;
  /** The active's name (Lightning Bolt). */
  name: string;
  /** Its step, as the combo's shorthand has it (item:Hextech_Gunblade). */
  step: string;
  /** Where the step goes: before the combo's step of this index, from 0, the first; after the last, at their number. */
  at: number;
}

/** How much more a build has to be worth with an active's step, or with it elsewhere, for it to go there: above what two runs of the same hits differ by. */
const WORTH = 1e-6;

const stepsOf = (sc: Pick<Scenario, "combo">): ComboStep[] => (typeof sc.combo === "string" ? parseCombo(sc.combo) : sc.combo);

/** The items a combo has steps for the actives of, in the build or not. */
function stepItems(data: GameData, steps: ComboStep[]): Set<number> {
  const ids = new Set<number>();
  for (const s of steps) {
    if (s.type !== "item") continue;
    try {
      ids.add(findItem(data, s.item).id);
    } catch {
      // No such item: a step that's skipped.
    }
  }
  return ids;
}

/** What an active's step is placed for the most of: a ranking's metric; per gold, the damage, the gold being the same wherever it goes. */
const placedFor = (metric: Metric) => (r: SimResult) => metricValue(r, metric === "damagePerGold" ? "damage" : metric);

/**
 * A build (`sc`'s, with its combo's `steps`) simulated as its item `it` is ranked: with the item's
 * active used, where it's modeled and the combo has no step for it. The step is tried before each of
 * the combo's steps and after the last, and goes where the build is worth the most (`value`), the
 * first of those where several are: Gunblade's bolt deals the same anywhere in most combos, and after
 * Zed's Death Mark more; Actualizer's Mana Made Real is for the abilities after it, Titanic Hydra's
 * Crescent for the next attack, a Hydra's reset for the attack after it sooner (damage per second).
 * Not where its cast keeps the target beside you (keepsBeside), after a wait that nothing follows.
 * Nowhere, where the build is worth no more for it (a Crescent with no attack to follow): the item is
 * ranked without. Null for an item with no active to place: none modeled, or a step for it in the
 * combo, which is where its player has it, in the build or not.
 */
function withActive(
  data: GameData,
  sc: Scenario,
  steps: ComboStep[],
  it: ItemData,
  value: (r: SimResult) => number,
): { r: SimResult; active?: ActiveUse } | null {
  if (stepItems(data, steps).has(it.id)) return null;
  const sim = new Sim(data, sc);
  const name = sim.itemActive(it)?.active?.label;
  if (name === undefined) return null;
  let best: { r: SimResult; active?: ActiveUse } = { r: sim.run(steps) };
  const step: ComboStep = { type: "item", item: it.name };
  for (let at = 0; at <= steps.length; at++) {
    const r = simulate(data, { ...sc, combo: [...steps.slice(0, at), step, ...steps.slice(at)] });
    if (value(r) > value(best.r) + WORTH && !keepsBeside(r, `item:${it.name}`)) best = { r, active: { id: it.id, name, step: formatCombo([step]), at } };
  }
  return best;
}

/**
 * Whether an active's cast (`cast`, as a run's timeline names it) is what keeps the target beside you
 * there: right after a wait, with no attack or cast at once after it. An aura (Immolate) reaches the
 * target for 3s after an attack or a cast and through a wait, no longer (items.ts, aura): after an
 * attack or a cast, an active's is at the moment that one's over and adds no time; after a wait it's
 * 3s more of the aura, as long again as a combo that's a wait of 3s, unless the next step's attack or
 * cast begins then too (not one that waits on its cooldown). That's the time's worth and not the
 * active's, so no place to rank it.
 */
function keepsBeside(r: SimResult, cast: string): boolean {
  const waits = (t?: { step: string }) => !!t && /^wait\b/.test(t.step);
  const taken = r.timeline.filter((t) => t.step !== "energize" && t.step !== "unseen");
  const k = taken.findIndex((t) => t.step === cast);
  if (k < 0 || !waits(taken[k - 1])) return false;
  const next = taken[k + 1];
  return !next || waits(next) || next.start > taken[k].start + 1e-9;
}

/**
 * A combo's steps with those of the actives a build was ranked with (ActiveUse), each before the step
 * it was placed before, those placed before the same one in the order given; a step placed past the
 * combo's end (in a longer combo's ranking) goes last. Not of an item the combo has a step for.
 * The same steps where there's none to add.
 */
export function withActiveSteps(data: GameData, steps: ComboStep[], uses: ActiveUse[]): ComboStep[] {
  const has = stepItems(data, steps);
  const add = uses.filter((u) => !has.has(u.id));
  if (!add.length) return steps;
  const out: ComboStep[] = [];
  for (let k = 0; k <= steps.length; k++) {
    for (const u of add) if (Math.min(u.at, steps.length) === k) out.push(...parseCombo(u.step));
    if (k < steps.length) out.push(steps[k]);
  }
  return out;
}

/** Where an active's step goes in a combo of `steps` steps, in words: "first", "last", "as step 3"; nothing in a combo of none, where it's the only one. */
export const activePlace = (use: Pick<ActiveUse, "at">, steps: number): string =>
  !steps ? "" : use.at <= 0 ? "first" : use.at >= steps ? "last" : `as step ${use.at + 1}`;

// -----------------------------------------------------------------------------
// Item ranking: marginal value of adding one item to the current build.

/**
 * The candidates given, else the legendaries and boots, and every component with `components`. `held`
 * is a candidate the build has where the others would go (the item Item value ranks in place of, left
 * out of `base`): ranked as it is in the build, at its price and beside the items it's built from.
 *
 * A candidate is ranked with its active used (withActive): where the combo has no step for it, with
 * one where the build is worth the most by `metric`, which its row names (active); `held` as the combo
 * has it, with its step or without. Every candidate as the combo has it with `actives` false: an
 * active is used only by the combo's own step for it.
 */
export function rankItems(
  data: GameData,
  base: Scenario,
  opts: { candidates?: (number | string)[]; components?: boolean; metric?: Metric; limit?: number; held?: number; actives?: boolean } = {},
) {
  if (opts.candidates && opts.components)
    throw new Error("components adds every component to the default candidates: with candidates, list the components among them");
  const metric = opts.metric ?? "damage";
  const steps = stepsOf(base);
  const baseRes = simulate(data, { ...base, combo: steps });
  const baseScore = metricValue(baseRes, metric);
  const baseTally = tally(baseRes);
  const baseItems = (base.items ?? []).map((q) => findItem(data, q));
  const baseIds = baseItems.map((b) => b.id);
  const candidates = opts.candidates
    ? opts.candidates.map((q) => findItem(data, q))
    : [...defaultCandidates(data, base), ...(opts.components ? componentCandidates(data) : [])];
  const rows = [];
  for (const it of candidates) {
    // An item built from items of the build takes their place, for the difference in gold.
    const held = it.id === opts.held;
    const used = held ? [] : builtFrom(data, baseIds, it.id);
    const kept = baseItems.filter((_, k) => !used.includes(k));
    if (!held && conflicts(kept, it)) continue;
    const gold = it.gold.total - used.reduce((sum, k) => sum + baseItems[k].gold.total, 0);
    // A free upgrade isn't bought: the mid lane role quest's tier 3 boots.
    if (used.length && gold <= 0) continue;
    const sc: Scenario = { ...base, combo: steps, items: [...kept.map((b) => b.id), it.id] };
    const place = !held && opts.actives !== false;
    const { r, active } = (place && withActive(data, sc, steps, it, placedFor(metric))) || { r: simulate(data, sc), active: undefined };
    const gain = r.totalDamage - baseRes.totalDamage;
    const perGold = gold > 0 ? (gain / gold) * 1000 : 0;
    const parts = gainParts(baseRes, baseTally, r, new Set([`item:${it.id}`]));
    rows.push({
      item: it.name,
      id: it.id,
      gold,
      /** The build's items it's built from, which it replaces (Boots, for a pair of boots). */
      ...(used.length ? { replaces: used.map((k) => ({ item: baseItems[k].name, id: baseItems[k].id })) } : {}),
      /** Its active, which it's ranked with and the combo has no step for: the step, and where it goes. */
      ...(active ? { active } : {}),
      totalDamage: round(r.totalDamage),
      gain: round(gain),
      gainPerGold: round(perGold, 2),
      ...perSecond(baseRes, r, gold),
      ...parts,
      // The item's hits by name alone: they're all its own.
      itemHits: parts.itemHits.map(({ name, damage }) => ({ name, damage })),
      killed: r.killed,
      ...(r.killTime !== undefined ? { killTime: round(r.killTime, 2) } : {}),
      // Per gold ranks the item's own efficiency (gain ÷ its cost), not the whole build's damage per gold.
      score: metric === "damagePerGold" ? perGold : metricValue(r, metric) - baseScore,
    });
  }
  rows.sort((a, b) => b.score - a.score);
  return {
    metric,
    base: summarize(baseRes, "current build"),
    items: rows.slice(0, opts.limit ?? 25),
    note: "gold is what the item costs: its price, less that of the build's items it's built from, which it replaces (replaces lists them). gainPerGold is damage gained per 1000 of that gold. The gain is baseDamage + itemDamage + procDamage + lostDamage: baseDamage its stats making your other hits deal more; itemDamage what the item deals itself; procDamage hits of your other damage that land only with it (procs lists them, e.g. Electrocute); lostDamage (negative) what it takes away from your other damage (lost lists it, e.g. a proc it makes land later). adaptive is your adaptive force's type with the item, where it turns it. active is the item's active, which it's ranked with where the combo has no step for it: its name, its step (to add to the combo with the item) and at, the index of the combo's step it's cast before (the number of steps: after the last), where the build is worth the most by the metric; none where the combo has its step or it adds nothing, nor any with the actives option off. dpsGain is the damage per second gained, dpsGainPerGold per 1000 of the gold: dps is the damage over duration, the seconds the combo's actions take (over a second, where they take less), so an item adds to it by adding damage and by making the combo shorter (attack speed, ability haste); with settings.castDuration off, the seconds from the first action to the last damage, so an item takes from it where its damage lasts longer (a burn's last tick).",
  };
}

/** A build's damage per second beside the base's: its duration, which that's over, and what it gains of it, in all and per 1000 of `gold`. */
function perSecond(baseRes: SimResult, r: SimResult, gold: number) {
  const gain = r.dps - baseRes.dps;
  return {
    /** Seconds the combo lasts with it (SimResult.duration): those its actions take, or with settings.castDuration off those to the last damage. */
    duration: round(r.duration, 3),
    dps: round(r.dps),
    /** Damage per second gained: by more damage, and by the same in less time; negative where it lasts longer. */
    dpsGain: round(gain, 2),
    /** Damage per second gained per 1000 of the gold. */
    dpsGainPerGold: round(gold > 0 ? (gain / gold) * 1000 : 0, 2),
  };
}

/** A hit's name without its variant (Luden's Echo and its repeats, Varus's detonation at any stacks). */
const hitName = (label: string) => label.replace(/ \(.*\)$/, "");

/** How a hit of your damage is matched across the runs with and without an item: by its rune or item
 *  (Electrocute), by the champion's hit without its variant (Achooo! with its explosion, an attack
 *  critting or not), an execute by its own (Super Scorcher Breath (execute)). A line is named otherwise
 *  (shownAs). */
const nameOf = (e: DamageInstance) => (e.source.includes(":") ? e.sourceLabel : e.flags.execute ? e.label : hitName(e.label));

/** What a hit is called in its run, as a line shows it: by its rune or item, or as the champion's hit is
 *  labelled, with its variant (Achooo! (explosion), Vow of the First Lands (crit)). */
const shownAs = (e: DamageInstance) => (e.source.includes(":") ? e.sourceLabel : e.label);

/** Damage by name, and what the hits of each are called in the run it comes from, with what each deals there. */
type Named = Map<string, { source: string; damage: number; shown: Map<string, number> }>;

const sum = (named: Named) => [...named.values()].reduce((total, n) => total + n.damage, 0);

const addTo = (named: Named, key: string, source: string, damage: number, shown?: ReadonlyMap<string, number>) => {
  if (!named.has(key)) named.set(key, { source, damage: 0, shown: new Map() });
  const n = named.get(key)!;
  n.damage += damage;
  for (const [as, d] of shown ?? []) n.shown.set(as, (n.shown.get(as) ?? 0) + d);
};

/** Damage by name, largest first, leaving out what rounds to nothing. Each named as its hits are called
 *  in the run it comes from (Vow of the First Lands (crit)), or where they're called several things
 *  there (Achooo! and its explosion), by the name they share. */
const byName = (named: Named) =>
  [...named]
    .filter(([, n]) => n.damage >= 0.5)
    .sort((a, b) => b[1].damage - a[1].damage)
    .map(([key, n]) => {
      const shown = [...n.shown].filter(([, d]) => d > 0);
      return { source: n.source, name: shown.length === 1 ? shown[0][0] : key.slice(key.indexOf("|") + 1), damage: round(n.damage) };
    });

/** The damage of the items' own hits (their sources: item:3089) by their name (Squall, Spellblade, Echo), largest first. */
function ownHits(r: SimResult, items: ReadonlySet<string>) {
  const hits: Named = new Map();
  for (const e of r.events) if (items.has(e.source)) addTo(hits, `${e.source}|${hitName(e.label)}`, e.source, e.final ?? 0);
  return byName(hits);
}

/** A result's kinds of hit (source, its label and the hit's: Smolder's Q hit, its burn, its execute):
 *  how many land and what they deal; its hits (DamageInstance.hitId: a Death Lotus knife's magic and AD
 *  parts are one, Nashor's Tooth applied twice by one attack two), source by source by their makeup, the
 *  kinds they land (Achooo! with its explosion); and its damage by name. */
function tally(r: SimResult) {
  const names: Named = new Map();
  const kinds = new Map<string, { source: string; name: string; shown: string; events: number; damage: number }>();
  const hits = new Map<string, { src: string; kinds: Map<string, number> }>();
  for (const e of r.events) {
    const src = `${e.source}|${e.sourceLabel}`;
    const kind = `${src}|${e.label}`;
    const name = `${e.source}|${nameOf(e)}`;
    addTo(names, name, e.source, e.final ?? 0, new Map([[shownAs(e), e.final ?? 0]]));
    if (!kinds.has(kind)) kinds.set(kind, { source: e.source, name, shown: shownAs(e), events: 0, damage: 0 });
    const k = kinds.get(kind)!;
    k.events++;
    k.damage += e.final ?? 0;
    const key = `${src}|${e.hitId}`;
    if (!hits.has(key)) hits.set(key, { src, kinds: new Map() });
    const hit = hits.get(key)!;
    hit.kinds.set(kind, (hit.kinds.get(kind) ?? 0) + 1);
  }
  const makeups = new Map<string, Map<string, { hits: number; events: Map<string, number> }>>();
  for (const hit of hits.values()) {
    const makeup = [...hit.kinds.keys()].sort().join("\n");
    if (!makeups.has(hit.src)) makeups.set(hit.src, new Map());
    const of = makeups.get(hit.src)!;
    if (!of.has(makeup)) of.set(makeup, { hits: 0, events: new Map() });
    const m = of.get(makeup)!;
    m.hits++;
    for (const [kind, n] of hit.kinds) m.events.set(kind, (m.events.get(kind) ?? 0) + n);
  }
  return { names, kinds, makeups };
}

/**
 * What a build gains over the base with items added (their sources: item:3089), in parts, as Item value
 * splits a row's bar. gain = baseDamage + itemDamage + procDamage + lostDamage.
 */
function gainParts(baseRes: SimResult, baseTally: ReturnType<typeof tally>, r: SimResult, items: ReadonlySet<string>) {
  const parts = attribute(baseTally, tally(r), items);
  return {
    /** Part of the gain from the items' stats and amplifiers making your other hits deal more. */
    baseDamage: round(parts.base),
    /** Part of the gain dealt by the items themselves (their procs, burns, actives). */
    itemDamage: round(r.bySource.filter((s) => items.has(s.source)).reduce((sum, s) => sum + s.damage, 0)),
    /** The itemDamage by hit (Squall, Spellblade, Echo) and item, largest first. */
    itemHits: ownHits(r, items),
    /** Part of the gain dealt by hits of your other damage that land only with the items (Electrocute they proc, an execute they bring the target into range of). */
    procDamage: round(sum(parts.procs)),
    /** The procDamage by what it is (Electrocute, Liandry's Torment, Super Scorcher Breath (execute)), largest first. */
    procs: byName(parts.procs),
    /** Damage of your other hits the items take away, negative: hits that land only without them, and
     *  hits that deal less with them (adaptive force turning AD, a proc landing later). */
    lostDamage: round(-sum(parts.lost)) || 0,
    /** The lostDamage by what it is, most lost first. */
    lost: byName(parts.lost).map((l) => ({ ...l, damage: -l.damage })),
    /** Your adaptive force's type with the items, where they turn it (from AP to AD with AD items). */
    ...(r.stats.adaptiveType !== baseRes.stats.adaptiveType ? { adaptive: r.stats.adaptiveType } : {}),
  };
}

/**
 * Items' gain from your other damage (their own hits aside), by comparing your hits with and without
 * them, source by source by their makeup:
 * - procs: the hits that land only with it, a makeup's more hits: Electrocute striking only with it,
 *   Dusk and Dawn's second Spider Queen and Spiderlings, an execute it brings the target into range of.
 *   Not a hit that changed: fewer hits of one makeup and more of another with a name in common are the
 *   same hits (an attack now critting, Katarina's knives with their AD part). Their parts at their
 *   kind's average, as many as the kind lands more often: hits regrouped are none (Tibbers' aura and
 *   attack no longer landing at one moment), nor Electrocute striking on its hit instead of a later one.
 * - lost: the same the other way, hits that land only without it (at their average without it), and
 *   by name, what the same hits deal less with it (adaptive force turning AD, a proc landing later at
 *   less health, an amp no longer before them).
 * - base: by name, what the same hits deal more with it.
 * A kind's and a name's new hits are at most what it gained (First Strike's hit on an aura tick is
 * smaller than its average), their lost ones at most what it lost. base + procs − lost is the gain less
 * the items' own damage. Matched by the rune or item, or by the champion's hit (nameOf), and named as
 * the hits are called in the run each number comes from (byName): procs and what deals less as with the
 * items, what lands only without them as without.
 */
function attribute(was: ReturnType<typeof tally>, now: ReturnType<typeof tally>, items: ReadonlySet<string>) {
  // The events of each kind the hits that land only with the item (+) or only without it (−) have.
  const landed = new Map<string, number>();
  for (const src of new Set([...was.makeups.keys(), ...now.makeups.keys()])) {
    const [a, b] = [was.makeups.get(src), now.makeups.get(src)];
    const makeups = [...new Set([...(a?.keys() ?? []), ...(b?.keys() ?? [])])].map((makeup) => {
      const [before, after] = [a?.get(makeup), b?.get(makeup)];
      const kinds = [...(before ?? after)!.events.keys()];
      const names = new Set(kinds.map((kind) => (was.kinds.get(kind) ?? now.kinds.get(kind))!.name));
      return { more: (after?.hits ?? 0) - (before?.hits ?? 0), before, after, names };
    });
    const more = makeups.filter((m) => m.more > 0);
    for (const fewer of makeups.filter((m) => m.more < 0))
      for (const m of more) {
        if (!m.more || ![...fewer.names].some((name) => m.names.has(name))) continue;
        const same = Math.min(-fewer.more, m.more);
        fewer.more += same;
        m.more -= same;
      }
    for (const m of makeups) {
      if (!m.more) continue;
      const at = m.more > 0 ? m.after! : m.before!;
      for (const [kind, events] of at.events) landed.set(kind, (landed.get(kind) ?? 0) + (events / at.hits) * m.more);
    }
  }
  const procs: Named = new Map();
  const lost: Named = new Map();
  for (const [kind, n] of landed) {
    const [a, b] = [was.kinds.get(kind), now.kinds.get(kind)];
    const k = (a ?? b)!;
    if (items.has(k.source)) continue;
    const sign = Math.sign(n);
    const events = Math.min(Math.abs(n), sign * ((b?.events ?? 0) - (a?.events ?? 0)));
    if (!(events > 0)) continue;
    const at = sign > 0 ? b! : a!;
    const damage = Math.min((at.damage / at.events) * events, sign * ((b?.damage ?? 0) - (a?.damage ?? 0)));
    if (damage > 0) addTo(sign > 0 ? procs : lost, k.name, k.source, damage, new Map([[k.shown, damage]]));
  }
  // A name's new hits are at most what it gained, its lost ones at most what it lost; the rest of its
  // gain is the same hits dealing more or less.
  let base = 0;
  for (const name of new Set([...was.names.keys(), ...now.names.keys()])) {
    const { source } = (was.names.get(name) ?? now.names.get(name))!;
    if (items.has(source)) continue;
    const d = (now.names.get(name)?.damage ?? 0) - (was.names.get(name)?.damage ?? 0);
    const [p, l] = [procs.get(name), lost.get(name)];
    if (p) p.damage = Math.min(p.damage, Math.max(0, d));
    if (l) l.damage = Math.min(l.damage, Math.max(0, -d));
    const rest = d - (p?.damage ?? 0) + (l?.damage ?? 0);
    if (rest > 0) base += rest;
    else addTo(lost, name, source, -rest, (now.names.get(name) ?? was.names.get(name))!.shown);
  }
  return { base, procs, lost };
}

/** An item the shop sells on Summoner's Rift, to any champion. */
const onRift = (i: ItemData) => i.inStore && !i.requiredChampion;

/** A legendary item or a pair of boots on Summoner's Rift (not a champion-specific one). */
const isCandidate = (i: ItemData | undefined) => !!i && onRift(i) && (isLegendary(i) || (i.tags.includes("Boots") && i.depth >= 2));

/**
 * Legendary items + boots on Summoner's Rift (excluding champion-specific ones), and what a legendary
 * turns into (Muramana, Seraph's Embrace): beside its item, at its price (builtFrom). Not for a
 * champion without mana (`base`'s), whose Manaflow never fills.
 */
export function defaultCandidates(data: GameData, base?: Pick<Scenario, "champion">): ItemData[] {
  const turns = !base || usesMana(findChampion(data, base.champion));
  return Object.values(data.items).filter((i) => (isUpgraded(i.id) ? turns && isCandidate(data.items[UPGRADED_FROM[i.id]]) : isCandidate(i)));
}

/** An item the shop sells to build into others (Serrated Dirk, B. F. Sword, Dark Seal), but boots and potions. */
export const isComponent = (it: ItemData) => it.into.length > 0 && !it.tags.includes("Boots") && !it.tags.includes("Consumable");

/** The components on Summoner's Rift (excluding champion-specific ones): rankItems ranks them with the
 *  legendaries and boots when asked to; sets of items and optimize keep to those. */
export function componentCandidates(data: GameData): ItemData[] {
  return Object.values(data.items).filter((i) => onRift(i) && isComponent(i));
}

/** What an item is made of: its components, or for one another turns into (Muramana), that item. */
const recipe = (data: GameData, id: number): number[] => (isUpgraded(id) ? [UPGRADED_FROM[id]] : (data.items[id]?.from ?? []));

/**
 * The items of a build an item is built from, as the shop combines them: each of its components the
 * build has, else that component's own components, recursively. Indices into `build`, which may have
 * empty slots. What an item turns into is made of that item: Muramana of a Manamune for nothing, as
 * the game turns it, or of what the build has of a Manamune's components, at a Manamune's price.
 */
export function builtFrom(data: GameData, build: readonly (number | null)[], id: number): number[] {
  const used: number[] = [];
  const take = (c: number) => {
    const k = build.findIndex((b, j) => b === c && !used.includes(j));
    if (k >= 0) used.push(k);
    else for (const f of recipe(data, c)) take(f);
  };
  for (const c of recipe(data, id)) take(c);
  return used;
}

/**
 * How many of a build's items a set of items can be bought in place of, as searchItemSets buys it:
 * each of its items built from items of the build in their place, for more gold, at most one of an item
 * group (conflicts). Each frees a slot for one more item: Zhonya's Hourglass in place of two Amplifying
 * Tomes is one, and anything in the other's slot. Of two Sheens, none: a Spellblade item in place of
 * one leaves the other; nor a Sheen beside a Trinity Force. Of the candidates given, else the
 * legendaries and boots.
 */
export function upgradeRoom(data: GameData, items: readonly (number | null)[], candidates?: (number | string)[]): number {
  type Held = { it: ItemData; held: boolean };
  const idsOf = (build: Held[]) => build.map((e) => e.it.id);
  const itemsOf = (build: Held[]) => build.map((e) => e.it);
  const start: Held[] = items.flatMap((x) => (x != null && data.items[x] ? [{ it: data.items[x], held: true }] : []));
  const pool = (candidates ? candidates.map((q) => findItem(data, q)) : defaultCandidates(data)).filter((it) => builtFrom(data, idsOf(start), it.id).length);
  /** The build with `it` bought in place of what it's built from; null where it can't be. */
  const buy = (build: Held[], it: ItemData): Held[] | null => {
    const used = builtFrom(data, idsOf(build), it.id);
    // Not an upgrade of an item of the set: each one bought takes a slot of its own.
    if (!used.length || used.some((k) => !build[k].held)) return null;
    const rest = build.filter((_, k) => !used.includes(k));
    if (conflicts(itemsOf(rest), it)) return null;
    // A free upgrade isn't bought: the mid lane role quest's tier 3 boots.
    if (it.gold.total <= used.reduce((sum, k) => sum + build[k].it.gold.total, 0)) return null;
    return [...rest, { it, held: false }];
  };
  const heldIn = (build: Held[]) => build.filter((e) => e.held).map((e) => e.it.id);
  let most = 0;
  // The build's items an item at a time, the one fewest can be bought in place of first: each of those
  // bought, or none, its copy kept; never more than the items left to try. Copies are alike, so a copy
  // kept is any of them, as the shop takes the first.
  const go = (build: Held[], kept: number[]) => {
    const held = heldIn(build);
    const used = start.length - held.length;
    most = Math.max(most, used);
    const left = [...kept];
    const open = held.filter((x) => (left.includes(x) ? (left.splice(left.indexOf(x), 1), false) : true));
    if (most === start.length || used + open.length <= most) return;
    const next = pool.map((it) => buy(build, it)).filter((b): b is Held[] => b != null);
    const ids = [...new Set(open)];
    const copies = (xs: number[], x: number) => xs.filter((y) => y === x).length;
    const ways = ids.map((x) => next.filter((b) => copies(heldIn(b), x) < copies(held, x)));
    const k = ways.reduce((m, w, i) => (w.length < ways[m].length ? i : m), 0);
    for (const b of ways[k]) go(b, kept);
    go(build, [...kept, ids[k]]);
  };
  go(start, []);
  return most;
}

/** Item-group conflicts (only one Spellblade, Hydra, Fatality, Blight… item; one pair of boots), and a
 *  legendary's second copy; a component's copies stack (two Long Swords), its unique passive once.
 *  An item bought in place of what it's built from doesn't conflict with it: the callers take those
 *  out of the build first (Thornmail from a Bramble Vest, Trinity Force from a Sheen). */
export function conflicts(build: ItemData[], it: ItemData): string | null {
  if (isLegendary(it) && build.some((b) => b.id === it.id)) return "duplicate";
  if (it.tags.includes("Boots") && build.some((b) => b.tags.includes("Boots"))) return "boots";
  const groups = itemGroups(it);
  if (groups.length) for (const b of build) if (groupRivals(b, it)) for (const g of itemGroups(b)) if (groups.includes(g)) return g;
  return null;
}

// -----------------------------------------------------------------------------
// Optimize: best k items out of a pool (exhaustive over combinations, capped). A build has the actives
// of its items from the pool used, each where it's worth the most with the fixed items alone
// (withActive), which the build names (actives); not with `actives` false.

export function optimizeItems(
  data: GameData,
  base: Scenario,
  opts: {
    pool?: (number | string)[];
    slots: number;
    fixed?: (number | string)[];
    metric?: Metric;
    maxEvaluations?: number;
    top?: number;
    actives?: boolean;
  },
) {
  const metric = opts.metric ?? "damage";
  const fixed = (opts.fixed ?? base.items ?? []).map((q) => findItem(data, q));
  let pool = (opts.pool ? opts.pool.map((q) => findItem(data, q)) : defaultCandidates(data, base)).filter((p) => !fixed.some((f) => f.id === p.id));
  const maxEval = opts.maxEvaluations ?? 20000;

  // Prune a large pool by single-item marginal value first.
  const combos = (n: number, k: number) => {
    let c = 1;
    for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
    return c;
  };
  if (combos(pool.length, opts.slots) > maxEval) {
    const ranked = rankItems(
      data,
      { ...base, items: fixed.map((f) => f.id) },
      { candidates: pool.map((p) => p.id), metric, limit: pool.length, actives: opts.actives },
    );
    let keep = pool.length;
    while (keep > opts.slots && combos(keep, opts.slots) > maxEval) keep--;
    const keepIds = new Set(ranked.items.slice(0, keep).map((r) => r.id));
    pool = pool.filter((p) => keepIds.has(p.id));
  }

  const steps = stepsOf(base);
  const placed = new Map<number, ActiveUse>();
  for (const it of opts.actives === false ? [] : pool) {
    if (conflicts(fixed, it)) continue;
    const active = withActive(data, { ...base, combo: steps, items: [...fixed, it].map((i) => i.id) }, steps, it, placedFor(metric))?.active;
    if (active) placed.set(it.id, active);
  }

  const results: { items: string[]; ids: number[]; actives?: ActiveUse[]; score: number; summary: Summary }[] = [];
  const choose = (start: number, picked: ItemData[]) => {
    if (picked.length === opts.slots) {
      const ids = [...fixed, ...picked].map((i) => i.id);
      const actives = picked.flatMap((p) => placed.get(p.id) ?? []);
      const r = simulate(data, { ...base, items: ids, combo: withActiveSteps(data, steps, actives) });
      results.push({
        items: [...fixed, ...picked].map((i) => i.name),
        ids,
        ...(actives.length ? { actives } : {}),
        score: metricValue(r, metric),
        summary: summarize(r, picked.map((p) => p.name).join(" + ")),
      });
      return;
    }
    for (let i = start; i < pool.length; i++) {
      const it = pool[i];
      if (conflicts([...fixed, ...picked], it)) continue;
      picked.push(it);
      choose(i + 1, picked);
      picked.pop();
    }
  };
  choose(0, []);
  results.sort((a, b) => b.score - a.score);
  return { metric, evaluated: results.length, poolSize: pool.length, best: results.slice(0, opts.top ?? 10) };
}

// -----------------------------------------------------------------------------
// Item sets: the best few items to buy together, for Item value and rank-items --size. A beam search
// rather than optimizeItems' brute force: it adds one item at a time to the sets it keeps, so an item
// counts for what it adds to the others (Rabadon's Deathcap on more AP, Void Staff on more magic
// damage), and it keeps sets of AD items and of AP items both, whichever are ahead. A generator, so
// its caller can show progress and give way between simulations.

/** A set of items bought together, as rankItems' rows: what it gains for the gold it costs, and from what. */
export interface ItemSet extends GainParts {
  /** The items bought, in the order to buy them: each the one that adds the most damage per gold to those before it, at the level it's bought at (see searchItemSets). */
  items: { item: string; id: number }[];
  /** The build's items they're built from, which they replace (Boots, for a pair of boots). */
  replaces?: { item: string; id: number }[];
  /** Their actives the set is ranked with, which the combo has no steps for: the steps, and where they go. */
  actives?: ActiveUse[];
  gold: number;
  totalDamage: number;
  gain: number;
  /** Damage gained per 1000 of the gold. */
  gainPerGold: number;
  /** Seconds the combo lasts with them (SimResult.duration). */
  duration: number;
  dps: number;
  /** Damage per second gained, and per 1000 of the gold. */
  dpsGain: number;
  dpsGainPerGold: number;
  killed: boolean;
  killTime?: number;
}

/** The parts of a gain (gainParts); a set's own hits name their item (its source, item:3089). */
export type GainParts = ReturnType<typeof gainParts>;

export interface ItemSetOptions {
  /** How many items each set adds: fewer, where no set of as many has each of its items adding (see searchItemSets). */
  size: number;
  /** The items to choose from (by default the legendaries and boots, defaultCandidates). */
  candidates?: (number | string)[];
  /** What the sets are searched for adding the most of, and ranked by: damage (the default), or damage per second. */
  metric?: GainMetric;
  /** How many sets of each size the search builds on, the best by damage and the best per gold each (6). */
  beam?: number;
  /** Whether a build's items fit its slots (the bot lane quest's boots slot); by default six items do. */
  fits?: (items: ItemData[]) => boolean;
  /** How many sets to return, the best by damage and the best per gold each (25). */
  limit?: number;
  /** Whether a set has its items' actives used where the combo has no steps for them (true), or only by the combo's own steps. */
  actives?: boolean;
}

/** Progress, in simulations: those run, and a guess at how many the search takes in all (the buy order's aside), which can go up as well as down. */
export interface SearchProgress {
  done: number;
  total: number;
}

/** Rounds of swapping the best sets' items, at most. */
const REFINE_ROUNDS = 3;

/** The types of damage a build's items are for, AD's and AP's: the search builds on sets for each (see searchItemSets). */
const KINDS = ["physical", "magic"] as const;

/** How many sets of each size the search builds on for adding the most damage of a type. */
const OF_A_KIND = 2;

/** How near the best set's gain the best set of the other type of damage has to come for its items to be swapped too. */
const OTHER_KIND = 0.85;

/** How many of the best sets found, by damage and per gold each, have their items swapped for those of the sets returned. */
const LIST_SWAPS = 5;

/**
 * The best sets of `size` items to add to the build, as the shop buys them: one at a time, an item
 * built from items of the build in their place, at most one of an item group (conflicts), and the
 * build fitting its slots. Each build is simulated once.
 *
 * First every candidate alone, as rankItems. Then, size by size, each of the sets kept of the size
 * before with each candidate added that adds damage alone. Kept are the `beam` best sets by damage
 * and the `beam` best per gold, and the 2 that add the most physical damage and the 2 that add the
 * most magic damage: AP items can add less than AD ones at every size but the last, each adding more
 * to the others, and the other way. An attack of Yunara's in Transcendent State gains less from two
 * to four AP items than from as many AD and crit ones, and more from five (Rabadon's Deathcap's AP,
 * Void Staff's penetration, Stormsurge's Squall once they deal a quarter of the target's health),
 * with no set of AP items among the best of two to four either way. A candidate that adds no damage
 * alone (idle: most add nothing to the build, as boots with nothing to scale with move speed, but
 * some nothing yet, as Stormsurge short of its burst) is tried with the best set by damage and the
 * best per gold of each size instead, and once it makes a set kept there, with the other sets kept
 * too and from then on with each; a set it adds nothing to isn't one.
 *
 * Last, swaps of the items of the best sets of the last size, each kind up to 3 rounds. The best set
 * by damage and the best per gold with each of their items swapped for each candidate not idle, and
 * again from a better one found. Then the best set mostly of the other type of damage than the best
 * set's, where it adds at least 85% of what the best adds, the same way: the sets kept for the damage
 * of its type they add aren't its kind's best. Ornn's best set of AD items found adds 7% less than
 * his best, of AP items; three rounds of swaps make that 5%, with seven sets of AD items among his
 * ten best by damage. And the 5 best sets by damage and the 5 best per gold with each of their items
 * swapped for each item of the sets to return, again with the sets that puts among them: the sets one
 * item from a good set other than the best (Lich Bane in Dusk and Dawn's place in Yunara's fourth
 * best), as all the sets missing among the 25 best were, of items the sets returned had.
 *
 * At most candidates + (size − 1) × (2 × beam + 4) × candidates simulations and 2 × size × candidates
 * a round of the first swaps, fewer as idle candidates are tried with two sets of a size, the sets
 * kept for a type's damage are often among the best, and a build reached two ways is simulated once:
 * for the five builds the benchmark ranks items for (test/corpus.ts), 800 to 1,050 for 2 items of some
 * 115 candidates, 1,600 to 2,000 for 3, 2,500 to 3,300 for 4, 2,400 to 3,600 for 5 (from one item);
 * 2,800 to 7,000 for a build of 6 from nothing.
 *
 * A set's items come in the order to buy them: a greedy pass over its own items, the one that adds the
 * most damage per gold alone first, then the one that adds the most per gold to it, and so on, each
 * at the level it's bought at: the level the typical build has as many legendaries at as the build
 * then has with one more (levelForLegendary: the first at 9, then 11, 14, 16 and 18), whatever the
 * scenario's level, which is where the set is ranked whole. What adds the most there, on a target
 * with its last items, isn't what does on the way: after Essence Reaver, Gangplank's chained keg on
 * a fighter gains the most per gold from Lord Dominik's Regards at level 18 and from Voltaic
 * Cyclosword at 11, where the second item is bought. A pair of boots takes no legendary's level, nor does any item
 * that isn't one: it's ranked with the items left at each level, bought at the one where it adds the
 * most per gold of them, and the next item is ranked at that level still. The scenario is at a level
 * as its page has it there (atLevel): a preset has what it has bought of its build by that level,
 * as at any; a champion given items has as many of them as it has bought by then (targetBuildAt), at
 * the scenario's own level too, where a set is ranked whole on all of them. A build at the
 * scenario's own level is one the search simulated, mostly, where the target
 * is the same there; those at the other levels are simulated once for all the sets on whose way they
 * are, up to some 290 simulations more for 2 to 6 items, at most 7% of the search's.
 *
 * What it misses: a set none of whose smaller sets was kept and that differs from the best ones by
 * more than one item, as items that add little alone but much together; and one with an idle
 * candidate that makes no set kept with the best ones of a size, though it would with another. Of
 * the sets whose items all add damage, for 2 items it found the 8 best by damage and the 8 best per
 * gold of every one in each of those five builds, and in 159 of 160 builds of tank items with short
 * combos or none (where trying only the candidates that add damage alone missed some in 27, the best
 * itself in 16); for 3 to 5 items, as a search keeping 24 and trying every candidate found, in each
 * of the five but for 2 of one's 16 at 4 items, and for 3 in 56 of 60 of the others, as many as
 * trying every candidate with each set kept. That was without the sets kept for a type's damage,
 * which keeping more doesn't make up for: without them it took keeping 100 to find Yunara's AP
 * items, and 24 didn't. Of a build of 6 from nothing for every champion with each of three combos
 * (519 searches), the search without them missed the best set both ways in 5 (Yunara's, Bard's,
 * Fiora's, Warwick's and Bel'Veth's, by up to an eighth of its gain); with them, in none a search
 * keeping 3 for each type found, nor, in 189 of them, those five among them, one keeping 60. One for
 * each type missed 2 of the 5. They take a fifth more simulations there, and 26% to 30% more for 2
 * to 4 items in the five builds.
 *
 * The sets returned beside the best one: in 40 builds (25 of 6 or 7 items from nothing, the five for
 * 2 to 4 items), it returned the 10 best by damage and the 10 best per gold in each, and 99% of the
 * 25 best, of its sets and those of the same search keeping 200 sets of a size, 14 times the
 * simulations. Without the last two kinds of swaps, the 10 best both ways in 30 of the 40, 94% and
 * 96% of them, and 89% of the 25 best; they take 7% more simulations there. Where every set of six
 * of 16 candidates can be simulated, it returned Yunara's and Ornn's 25 best both ways, and without
 * them 8 and 6 of the 10 best by damage. The other kind's best set, over the 519 searches: where it
 * adds under 85% of the best set's gain (486 of them), swapping its items put no set among the 25
 * best either way; where it adds more, in 5 of 32, in 2 among the 10 best (Ornn's and Mordekaiser's).
 * The 5 best sets' items swapped for every candidate, in place of the returned sets' items, took 28%
 * more simulations and returned no more of the best; the 8 best in place of 5, 3% more, for all 25
 * best both ways in 35 of the 40 in place of 31 (15 without these swaps).
 *
 * A set has its items' actives used, as rankItems has an item's: each where the combo has no step for
 * it, with one where the item alone is worth the most (withActive), some 8 more simulations for each
 * of the 8 legendaries with one in a combo of 6 steps, before the search's own. The steps are the
 * set's to name (actives), not the search's to place again: two actives of a set go where each would
 * alone. None with `actives` false.
 *
 * Sets of fewer items than `size`, where none of as many has each of them adding: of as many as
 * there are such sets of, the search ending at the first size it finds none of. The bot lane quest's
 * boots slot takes only a pair of boots, and no pair adds damage on a target without magic resist
 * (Sorcerer's Shoes neither): a build of seven from nothing is the best sets of six there, the same a
 * search for six finds, as for any size from theirs to the one asked for. None where no item adds
 * anything.
 *
 * With `metric` "dps" the same search is for damage per second: what a set adds, alone or to another,
 * is what it adds to that, in all and per gold, so an item that only makes the combo shorter (attack
 * speed, ability haste) adds; and where the duration ends with the last damage (settings.castDuration
 * off), one whose damage lasts longer than it's worth (a burn) doesn't. The sets kept for a type's
 * damage are still those adding the most of it. The numbers above are damage's.
 */
export function* searchItemSets(
  data: GameData,
  base: Scenario,
  opts: ItemSetOptions,
): Generator<SearchProgress, { base: Summary; sets: ItemSet[]; evaluated: number }> {
  const beam = opts.beam ?? 6;
  const fits = opts.fits ?? ((items: ItemData[]) => items.length <= 6);
  const steps = stepsOf(base);
  const baseRes = simulate(data, { ...base, combo: steps });
  /** What a build is ranked by: its damage, or its damage per second. A set's gain is what it adds to the base's. */
  const value = (r: SimResult) => metricValue(r, opts.metric ?? "damage");
  type Node = { added: ItemData[]; replaced: ItemData[]; build: ItemData[]; gold: number; r?: SimResult; gain: number; perGold: number };
  const root: Node = { added: [], replaced: [], build: (base.items ?? []).map((q) => findItem(data, q)), gold: 0, r: baseRes, gain: 0, perGold: 0 };
  const candidates = opts.candidates ? opts.candidates.map((q) => findItem(data, q)) : defaultCandidates(data, base);

  /** The set with one more item, as the shop buys it; null where it can't be bought. */
  const buy = (n: Node | null, it: ItemData): Node | null => {
    if (!n) return null;
    const used = builtFrom(
      data,
      n.build.map((b) => b.id),
      it.id,
    );
    // Not an upgrade of an item of the set: each one bought takes a slot of its own.
    if (used.some((k) => n.added.includes(n.build[k]))) return null;
    const rest = n.build.filter((_, k) => !used.includes(k));
    if (conflicts(rest, it)) return null;
    const gold = it.gold.total - used.reduce((sum, k) => sum + n.build[k].gold.total, 0);
    // A free upgrade isn't bought: the mid lane role quest's tier 3 boots.
    if (used.length && gold <= 0) return null;
    const build = [...rest, it];
    if (!fits(build)) return null;
    return { added: [...n.added, it], replaced: [...n.replaced, ...used.map((k) => n.build[k])], build, gold: n.gold + gold, gain: 0, perGold: 0 };
  };

  // Each candidate's active, where the combo has no step for it: placed for the item alone, and cast
  // there in every set with the item.
  const placed = new Map<number, ActiveUse>();
  for (const it of opts.actives === false ? [] : candidates) {
    const alone = buy(root, it);
    if (!alone) continue;
    const active = withActive(data, { ...base, combo: steps, items: alone.build.map((b) => b.id) }, steps, it, value)?.active;
    if (active) placed.set(it.id, active);
  }
  const activesOf = (added: ItemData[]) => added.flatMap((it) => placed.get(it.id) ?? []);
  /** A set's build simulated, its actives used: in the scenario, or in it as it is where an item is bought (atLevel, targetBuildAt). */
  const sim = (n: Node, sc: Scenario = base) =>
    simulate(data, {
      ...sc,
      items: n.build.map((b) => b.id),
      combo: withActiveSteps(data, steps, activesOf(n.added)),
    });

  // Simulates each set not seen before; `ahead` guesses how many more the search takes after them.
  const keyOf = (build: ItemData[]) =>
    build
      .map((b) => b.id)
      .sort((a, b) => a - b)
      .join();
  /** What each build simulated is ranked by (value), by its items: the scenario's own, and the sets'. */
  const totals = new Map<string, number>([[keyOf(root.build), value(baseRes)]]);
  let done = 0;
  let last: SearchProgress = { done: 0, total: 0 };
  function* run(sets: (Node | null)[], ahead: number): Generator<SearchProgress, Node[]> {
    const fresh: Node[] = [];
    const batch = new Set<string>();
    for (const n of sets) {
      const key = n && keyOf(n.build);
      if (!n || totals.has(key!) || batch.has(key!)) continue;
      batch.add(key!);
      fresh.push(n);
    }
    const total = done + fresh.length + ahead + orderAhead;
    for (const n of fresh) {
      n.r = sim(n);
      totals.set(keyOf(n.build), value(n.r));
      n.gain = value(n.r) - value(baseRes);
      n.perGold = n.gold > 0 ? (n.gain / n.gold) * 1000 : 0;
      yield (last = { done: ++done, total });
    }
    return fresh.filter((n) => n.gain > 0.5);
  }

  /** What a set adds of a type of damage. */
  const adds = (n: Node, type: (typeof KINDS)[number]) => n.r!.byType[type] - baseRes.byType[type];
  /** The sets of a size to build on: the `beam` best by damage and the `beam` best per gold, and the
   *  OF_A_KIND that add the most damage of each type, of those that add any; by damage. */
  const leading = (xs: Node[]): Node[] => {
    const most = KINDS.flatMap((type) =>
      xs
        .filter((x) => adds(x, type) > 0.5)
        .sort((a, b) => adds(b, type) - adds(a, type) || b.gain - a.gain)
        .slice(0, OF_A_KIND),
    );
    return [...new Set([...best(xs, beam), ...most])].sort((a, b) => b.gain - a.gain);
  };

  const limit = opts.limit ?? 25;
  // The candidates tried with every set kept: those that add damage alone, and those that have made a
  // set kept since. The others, idle, are tried with the best set by damage and the best per gold of
  // each size until they do.
  let pool: ItemData[] = [];
  let idle = candidates;
  // A guess at what the sizes after `size` take, and the swaps: about beam + 3 sets kept of each (the
  // best by damage and the best per gold mostly the same, and half of those kept for a type's damage
  // among them), each with the pool, two sets with each idle candidate, none waking, a quarter of a
  // round of the best sets' swaps, most of whose sets have been simulated, and a tenth of one for the
  // 5 best sets' (listSwaps), none for the other kind's best set, seldom near enough. Until the first
  // size sorts them, every candidate counts as in the pool.
  const listSwaps = (n: number) => Math.round(0.2 * opts.size * n);
  const after = (size: number) => {
    const [n, idling] = size === 1 ? [candidates.length, 0] : [pool.length, idle.length];
    return (opts.size - size) * ((beam + 3) * n + 2 * idling) + Math.round(0.5 * opts.size * n) + listSwaps(n);
  };
  // And what the buy order takes after all of those, which every guess counts: about a build at
  // another level for each item but the last of `limit` sets, the sets returned sharing most of the
  // builds on their way (see the order's numbers above).
  const orderAhead = (opts.size - 1) * limit;
  let kept = [root];
  let found: Node[] = [];
  for (let size = 1; size <= opts.size; size++) {
    const leads = best(kept, 1);
    const tries = leads.flatMap((from) => idle.map((it) => ({ from, it, set: buy(from, it) })));
    const fresh = yield* run([...tries.map((t) => t.set), ...kept.flatMap((n) => pool.map((it) => buy(n, it)))], after(size));
    // An idle candidate that adds nothing to the set it was tried with makes no set there. One that adds
    // damage wakes, alone, or after that with its set among those kept: one that adds a little to the
    // best sets, as many do, isn't tried with the others but again with the next size's best.
    const none = new Set(tries.filter((t) => t.set && totals.get(keyOf(t.set.build))! - value(t.from.r!) <= 0.5).map((t) => t.set));
    const larger = fresh.filter((n) => !none.has(n));
    const keep = new Set(size === 1 ? larger : leading(larger));
    const wakes = new Set(tries.filter((t) => t.set && keep.has(t.set)).map((t) => t.it));
    const woke = idle.filter((it) => wakes.has(it));
    if (woke.length) {
      // Woken, it's tried with the other sets kept too, and from then on with each.
      pool = [...pool, ...woke];
      idle = idle.filter((it) => !wakes.has(it));
      const more = yield* run(
        kept.flatMap((n) => woke.map((it) => buy(n, it))),
        after(size),
      );
      larger.push(...more);
    }
    // No set of this many in which each item adds: those of the size before are the largest there are.
    if (!larger.length) break;
    found = larger;
    kept = leading(found);
  }
  /** A set with each of its items swapped for each of `items`: the sets one item from it. */
  const swaps = (s: Node, items: ItemData[]) =>
    s.added.flatMap((_, i) => items.map((it) => [...s.added.slice(0, i), ...s.added.slice(i + 1), it].reduce(buy, root)));
  // Each of the best sets' items swapped for each candidate.
  const top = () => [best(found, 1, "gain")[0], best(found, 1, "perGold")[0]];
  let was: (Node | undefined)[] = [];
  for (let pass = 0; pass < REFINE_ROUNDS; pass++) {
    const now = top();
    const seeds = [...new Set(now.filter((n, i) => n && n !== was[i]))] as Node[];
    if (!seeds.length) break;
    was = now;
    const near = seeds.flatMap((s) => swaps(s, pool));
    // Guessed the last round: another comes only of a better set found.
    found.push(...(yield* run(near, listSwaps(pool.length))));
  }
  // The best set of the other kind than the best one's, where it comes near it: its items swapped the
  // same way, as the sets kept of its kind were those adding the most of its type of damage, not the
  // most damage. Ornn's best AD set found is 7% behind his best set, of AP items, in gain; three rounds
  // of swaps put it 5% behind, with its like fourth to tenth by damage.
  const kind = (n: Node) => (adds(n, "magic") > adds(n, "physical") ? "magic" : "physical");
  let climbed: Node | undefined;
  for (let pass = 0; pass < REFINE_ROUNDS; pass++) {
    const lead = best(found, 1, "gain")[0];
    if (!lead) break;
    const others = found.filter((n) => kind(n) !== kind(lead));
    const other = best(others, 1, "gain")[0];
    if (!other || other === climbed || other.gain < OTHER_KIND * lead.gain) break;
    climbed = other;
    found.push(...(yield* run(swaps(other, pool), listSwaps(pool.length))));
  }
  // The best sets found with each of their items swapped for each of the items of the sets returned:
  // the good sets one item from a good set other than the best, of items good sets are made of.
  const swapped = new Set<Node>();
  for (let pass = 0; pass < REFINE_ROUNDS; pass++) {
    const seeds = best(found, LIST_SWAPS).filter((n) => !swapped.has(n));
    if (!seeds.length) break;
    for (const s of seeds) swapped.add(s);
    const own = [...new Set(best(found, limit).flatMap((n) => n.added))];
    const near = seeds.flatMap((s) => swaps(s, own));
    found.push(...(yield* run(near, 0)));
  }

  // Each set's items in the order to buy them, a greedy pass over its own items: first the one that
  // adds the most damage per gold alone, then the one that adds the most per gold to it, and so on,
  // each at the level the build's next legendary is bought at (levelForLegendary). A build at the
  // scenario's own level is mostly one the search simulated, which isn't simulated again; one at
  // another level is simulated once for all the sets on whose way it is.
  const chosen = best(found, limit);
  const level = baseRes.champion.level;
  /** The scenario where an item is bought at its own level: itself, unless its target is a champion given more items than it has bought by then. */
  const own = targetBuildAt(base, level);
  /** What each build simulated at another level than the scenario's is ranked by (value), by the level and its items. */
  const elsewhere = new Map<string, number>();
  let ordering = 0;
  /** What a build is ranked by at a level, simulated once. */
  function* totalAt(n: Node, at: number): Generator<SearchProgress, number> {
    const [had, key] = at === level && own === base ? [totals, keyOf(n.build)] : [elsewhere, `${at}:${keyOf(n.build)}`];
    let total = had.get(key);
    if (total === undefined) {
      had.set(key, (total = value(sim(n, at === level ? own : atLevel(base, at)))));
      yield (last = { done: done + ++ordering, total: done + Math.max(orderAhead, ordering) });
    }
    return total;
  }
  const legendaries = (build: ItemData[]) => build.filter(isLegendary).length;
  const ordered: ItemData[][] = [];
  for (const n of chosen) {
    let at = root;
    const rest = [...n.added];
    while (rest.length > 1) {
      // The next legendary's level: a pair of boots bought takes none, and the next item is ranked at the same one.
      const lvl = levelForLegendary(legendaries(at.build) + 1);
      const atTotal = yield* totalAt(at, lvl);
      let pick: { k: number; next: Node; perGold: number } | null = null;
      for (let k = 0; k < rest.length; k++) {
        const next = buy(at, rest[k]);
        if (!next) continue;
        const perGold = ((yield* totalAt(next, lvl)) - atTotal) / (next.gold - at.gold);
        if (!pick || perGold > pick.perGold) pick = { k, next, perGold };
      }
      // Bought in no other order (never, as the shop's rules go): the rest as found.
      if (!pick) break;
      at = pick.next;
      rest.splice(pick.k, 1);
    }
    ordered.push([...at.added, ...rest]);
  }

  const baseTally = tally(baseRes);
  const sets = chosen.map((n, i): ItemSet => {
    const gain = n.r!.totalDamage - baseRes.totalDamage;
    return {
      items: ordered[i].map((it) => ({ item: it.name, id: it.id })),
      ...(n.replaced.length ? { replaces: n.replaced.map((it) => ({ item: it.name, id: it.id })) } : {}),
      ...(activesOf(ordered[i]).length ? { actives: activesOf(ordered[i]) } : {}),
      gold: n.gold,
      totalDamage: round(n.r!.totalDamage),
      gain: round(gain),
      gainPerGold: round(n.gold > 0 ? (gain / n.gold) * 1000 : 0, 2),
      ...perSecond(baseRes, n.r!, n.gold),
      ...gainParts(baseRes, baseTally, n.r!, new Set(n.added.map((it) => `item:${it.id}`))),
      killed: n.r!.killed,
      ...(n.r!.killTime !== undefined ? { killTime: round(n.r!.killTime, 2) } : {}),
    };
  });
  return { base: summarize(baseRes, "current build"), sets, evaluated: done + ordering };
}

/**
 * A scenario at another level, as its page has it there: with default leveling, the ranks it gives
 * being its own level's. What follows the level does: the champion's stats and runes, the target's
 * level where it's by levelDiff, and with it a champion's or a preset's stats and its build: what a
 * preset has bought of its own by then, as the simulator has it at any level, and of the items a
 * champion is given as many (targetBuildAt), where the page has them all. The numbers a target is
 * given stay.
 */
function atLevel(sc: Scenario, level: number): Scenario {
  const { ranks: _, ...rest } = sc;
  return targetBuildAt({ ...rest, level }, level);
}

/**
 * A scenario, at `level`, with what its target, a champion, has bought by then of the items it's
 * given: as many as the typical build has at the target's level (itemsAtLevel: boots and one item
 * at 9, six at 18), in the order given, the order it buys them in; all of them once that's no
 * fewer. So six items given a champion aren't what it has at level 9, where a set's first item is
 * bought. The scenario itself where nothing changes: a preset (its build follows its level in the
 * simulator, the typical one or its own), no items given, none fewer bought, or a target at a level
 * of its own, which doesn't follow yours.
 */
function targetBuildAt(sc: Scenario, level: number): Scenario {
  const t = sc.target;
  if (!t?.champion || !t.items || t.level !== undefined) return sc;
  const bought = itemsAtLevel(level + (t.levelDiff ?? 0));
  return bought < t.items.length ? { ...sc, target: { ...t, items: t.items.slice(0, bought) } } : sc;
}

/** The `n` best by damage and the `n` best per gold (or by one of them), by damage. */
function best<T extends { gain: number; perGold: number }>(xs: T[], n: number, by?: "gain" | "perGold"): T[] {
  const top = (k: "gain" | "perGold") => [...xs].sort((a, b) => b[k] - a[k]).slice(0, n);
  return [...new Set([...(by !== "perGold" ? top("gain") : []), ...(by !== "gain" ? top("perGold") : [])])].sort((a, b) => b.gain - a.gain);
}

/** searchItemSets, run to its end. */
export function rankItemSets(data: GameData, base: Scenario, opts: ItemSetOptions) {
  const search = searchItemSets(data, base, opts);
  for (;;) {
    const step = search.next();
    if (step.done) return step.value;
  }
}

// -----------------------------------------------------------------------------
// Combo ordering: try permutations of the given steps.

export function optimizeCombo(data: GameData, base: Scenario, opts: { metric?: Metric; keepFirst?: number; maxPermutations?: number; top?: number } = {}) {
  const metric = opts.metric ?? "damage";
  const steps = typeof base.combo === "string" ? parseCombo(base.combo) : base.combo;
  const keep = opts.keepFirst ?? 0;
  const head = steps.slice(0, keep);
  const tail = steps.slice(keep);
  const max = opts.maxPermutations ?? 5040;
  const seen = new Set<string>();
  const out: { combo: string; score: number; summary: Summary }[] = [];
  const permute = (rest: ComboStep[], acc: ComboStep[]) => {
    if (out.length >= max) return;
    if (!rest.length) {
      const combo = [...head, ...acc];
      const key = formatCombo(combo);
      if (seen.has(key)) return;
      seen.add(key);
      const r = simulate(data, { ...base, combo });
      out.push({ combo: key, score: metricValue(r, metric), summary: summarize(r, key) });
      return;
    }
    for (let i = 0; i < rest.length; i++) permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, rest[i]]);
  };
  permute(tail, []);
  out.sort((a, b) => b.score - a.score);
  return { metric, evaluated: out.length, best: out.slice(0, opts.top ?? 10) };
}

// -----------------------------------------------------------------------------
// Resistance sweep: damage vs. target armor/MR (for charts and breakpoints).

export function resistSweep(data: GameData, base: Scenario, opts: { stat: "armor" | "mr"; from?: number; to?: number; step?: number }) {
  const from = opts.from ?? 0;
  const to = opts.to ?? 300;
  const step = opts.step ?? 10;
  // The target keeps its base resist (lowered where the sweep goes below it); the rest is bonus.
  const t = new Sim(data, base).target;
  const baseResist = opts.stat === "armor" ? t.baseArmor : t.baseMr;
  const points = [];
  for (let v = from; v <= to + 1e-9; v += step) {
    const target = { ...(base.target ?? {}), [opts.stat]: v, [opts.stat === "armor" ? "bonusArmor" : "bonusMr"]: Math.max(0, v - baseResist) };
    const r = simulate(data, { ...base, target });
    points.push({
      [opts.stat]: v,
      totalDamage: round(r.totalDamage),
      physical: round(r.byType.physical),
      magic: round(r.byType.magic),
      true: round(r.byType.true),
    });
  }
  return points;
}
