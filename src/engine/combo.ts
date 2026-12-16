// Combo steps and the shorthand parser ("E Q AA W R AA ignite").

import type { Slot } from "./effects.ts";
import type { AbilitySpec, AttackVariantSpec, ChampionKit, VariantSpec } from "./kit-types.ts";
import type { CastSetting } from "./sim.ts";

export type ComboStep =
  | {
      type: "ability";
      slot: Slot;
      /** Variant key from the kit (e.g. "empowered", "Q2"). */
      variant?: string;
      /** Override hit counts per component id (0 disables a component). */
      hits?: Record<string, number>;
      /** Seconds the cast lasts, where the player chooses it (Smolder E's flight, Karthus E's toggle), or is held to charge (Sion Q). */
      duration?: number;
      /** How many of its hits it fires, the first in the order they're fired, or reach the target (Yuumi R's waves). */
      count?: number;
      /** How far the target stands for the cast, in units, where what it deals goes by it (Nidalee's Javelin Toss). */
      distance?: number;
      /** Treat this cast as missing the target (still triggers on-cast effects). */
      miss?: boolean;
      /** Crit mark ("Q!", "Q?"): see the attack step's. */
      crit?: boolean;
    }
  | {
      type: "attack";
      /** How many attacks (AA*3). */
      count?: number;
      /** Variant key from the kit's attack (Jhin's 4th shot: "4th"): each attack of the step is that one. */
      variant?: string;
      /** What each attack of the step counts, where the champion's attacks take a number (the pellets of Graves's that hit). */
      number?: number;
      /**
       * Crit mark ("AA!", "AA?"): true crits, false doesn't, unset deals the expected value. It holds
       * for every crit the step causes, follow-up attacks included (Akshan's second shot).
       */
      crit?: boolean;
    }
  | { type: "item"; item: number | string }
  | { type: "summoner"; spell: "ignite" }
  /** You're Energized: the next attack (or Voltaic's Galvanize) fires your Energized items. */
  | { type: "energize" }
  /** You've been out of the enemies' sight: the next attack has what waits on that (Umbral Glaive's Nightstalker). */
  | { type: "unseen" }
  | {
      type: "wait";
      /** Default 1. */
      seconds?: number;
    };

export type AbilityStep = Extract<ComboStep, { type: "ability" }>;
export type AttackStep = Extract<ComboStep, { type: "attack" }>;

/** `spec`'s variant called `key` in any case (Q:Tornado for Q:tornado), and its own key. */
export function findVariant(spec: AbilitySpec | undefined, key: string): [string, VariantSpec] | undefined {
  return Object.entries(spec?.variants ?? {}).find(([k]) => k.toLowerCase() === key.toLowerCase());
}

/** The variant of `kit`'s attack called `key` in any case, and its own key. */
export function findAttackVariant(kit: ChampionKit, key: string): [string, AttackVariantSpec] | undefined {
  return Object.entries(kit.attack?.variants ?? {}).find(([k]) => k.toLowerCase() === key.toLowerCase());
}

/** Whether `kit` makes something of a P step: hits, variants or a buff (Kha'Zix's Unseen Threat). */
export function hasPassiveStep(kit: ChampionKit): boolean {
  const p = kit.abilities.P;
  return !!(p?.components?.length || Object.keys(p?.variants ?? {}).length || p?.buff);
}

const SLOTS = new Set(["P", "Q", "W", "E", "R"]);

/**
 * Shorthand grammar (tokens separated by spaces, commas or ">"):
 *   Q W E R P          cast an ability (P = passive proc where the kit defines one)
 *   Q:empowered        cast a variant
 *   Q{out:1,back:0}    override component hit counts
 *   E{0.5s}  R{3}      how long the cast lasts (a channel ended early, a toggle left on, a
 *                      charge held), or how many of its hits land (Yuumi R's waves)
 *   Q{1300u}           how far the target stands for the cast (Nidalee's Javelin Toss)
 *   AA  A  AA*3  3AA   basic attacks;  AA! = forced crit,  AA? = forced non-crit
 *   AA:4th  AA{2}      an attack's variant (Jhin's 4th shot), or the number it takes (the pellets of
 *                      Graves's that hit)
 *   Q!  Q?             a cast whose hits that can crit all crit, or none do
 *   ignite             Ignite
 *   energize           you're Energized: the next attack fires your Energized items
 *   unseen             you've been out of sight: the next attack has Umbral Glaive's bonus damage
 *   item:3152  item:rocketbelt   item active by id or name
 *   wait  wait{1.5s}   wait 1 second, or that many
 */
export function parseCombo(src: string): ComboStep[] {
  const steps: ComboStep[] = [];
  const tokens = src
    .replace(/\{[^}]*\}/g, (m) => m.replace(/[\s,]+/g, ";"))
    .split(/[\s,>]+/)
    .filter(Boolean);
  for (const raw of tokens) {
    const tok = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /^(?:(\d+)\s*[x*]?\s*)?(AA|A)(?:[:.]([A-Za-z0-9_-]+))?(\{[^}]*\})?(?:\s*[x*]\s*(\d+))?([!?])?$/i.exec(tok))) {
      const count = Number(m[1] ?? m[5] ?? 1);
      if (count < 1) throw new Error(`"${tok}" attacks 0 times (expected 1 or more)`);
      const n = m[4] ? /^\{(\d*\.?\d+)\}$/.exec(m[4]) : null;
      if (m[4] && !n) throw new Error(`bad "${m[4]}" in "${tok}" (expected a number like {2})`);
      steps.push({
        type: "attack",
        count,
        ...(m[3] ? { variant: m[3] } : {}),
        ...(n ? { number: Number(n[1]) } : {}),
        ...(m[6] === "!" ? { crit: true } : m[6] === "?" ? { crit: false } : {}),
      });
      continue;
    }
    if ((m = /^wait(?:\{(\d*\.?\d+)s?\})?$/i.exec(tok))) {
      steps.push(m[1] !== undefined ? { type: "wait", seconds: Number(m[1]) } : { type: "wait" });
      continue;
    }
    if (/^(ignite|ign|dot)$/i.test(tok)) {
      steps.push({ type: "summoner", spell: "ignite" });
      continue;
    }
    if (/^energi[sz]ed?$/i.test(tok)) {
      steps.push({ type: "energize" });
      continue;
    }
    if (/^unseen$/i.test(tok)) {
      steps.push({ type: "unseen" });
      continue;
    }
    if ((m = /^item:(.+)$/i.exec(tok))) {
      const v = m[1].replace(/_/g, " ");
      steps.push({ type: "item", item: /^\d+$/.test(v) ? Number(v) : v });
      continue;
    }
    if ((m = /^([PQWER])(?:[:.]([A-Za-z0-9_-]+))?(\{[^}]*\})?([!?])?(?:\s*[x*]\s*(\d+))?$/i.exec(tok))) {
      const slot = m[1].toUpperCase() as Slot;
      if (!SLOTS.has(slot)) throw new Error(`bad ability "${tok}"`);
      const step: ComboStep = { type: "ability", slot };
      if (m[2]) step.variant = m[2];
      if (m[3]) {
        for (const kv of m[3].slice(1, -1).split(/[;,]/).filter(Boolean)) {
          const n = /^(\d*\.?\d+)(s|u)?$/i.exec(kv.trim());
          if (n) {
            if (n[2]?.toLowerCase() === "s") step.duration = Number(n[1]);
            else if (n[2]) step.distance = Number(n[1]);
            else step.count = Number(n[1]);
            continue;
          }
          const [k, v] = kv.split(":");
          if (v === undefined || !/^\s*\d+\s*$/.test(v))
            throw new Error(`bad "${kv}" in "${tok}" (expected seconds like {0.5s}, a count like {3}, a distance like {1300u}, or hits like {id:3})`);
          (step.hits ??= {})[k.trim()] = Number(v);
        }
      }
      if (m[4]) step.crit = m[4] === "!";
      const times = Number(m[5] ?? 1);
      if (times < 1) throw new Error(`"${tok}" casts 0 times (expected 1 or more)`);
      for (let i = 0; i < times; i++) steps.push({ ...step });
      continue;
    }
    throw new Error(`can't parse combo token "${tok}" (expected Q/W/E/R/P, AA, ignite, item:<name>, wait{<s>s})`);
  }
  return steps;
}

export function formatCombo(steps: ComboStep[]): string {
  return steps
    .map((s) => {
      switch (s.type) {
        case "ability": {
          let t = s.slot + (s.variant ? ":" + s.variant : "");
          const inner = [
            ...(s.duration !== undefined ? [`${s.duration}s`] : []),
            ...(s.count !== undefined ? [String(s.count)] : []),
            ...(s.distance !== undefined ? [`${s.distance}u`] : []),
            ...Object.entries(s.hits ?? {}).map(([k, v]) => `${k}:${v}`),
          ];
          if (inner.length) t += "{" + inner.join(",") + "}";
          return t + critSuffix(s.crit);
        }
        case "attack":
          return (
            "AA" +
            (s.variant ? ":" + s.variant : "") +
            (s.number !== undefined ? `{${s.number}}` : "") +
            (s.count && s.count > 1 ? `*${s.count}` : "") +
            critSuffix(s.crit)
          );
        case "item":
          return `item:${String(s.item).replace(/\s+/g, "_")}`;
        case "summoner":
          return "ignite";
        case "energize":
          return "energize";
        case "unseen":
          return "unseen";
        case "wait":
          return s.seconds === undefined ? "wait" : `wait{${s.seconds}s}`;
      }
    })
    .join(" ");
}

const critSuffix = (crit?: boolean) => (crit === true ? "!" : crit === false ? "?" : "");

/**
 * The steps as `kit`'s champion takes them, for a champion switch: another champion's variants,
 * durations, counts, hit counts and crit marks are dropped, its attacks' variants and numbers too.
 */
export function fitCombo(steps: ComboStep[], kit: ChampionKit): ComboStep[] {
  return steps.map((step) => {
    if (step.type === "attack") {
      if (step.variant === undefined && step.number === undefined) return fitCrit(step, kit);
      const { variant: key, number, ...rest } = step;
      const variant = key ? findAttackVariant(kit, key)?.[0] : undefined;
      return fitCrit({ ...rest, ...(variant ? { variant } : {}), ...(number !== undefined && kit.attack?.variableCount ? { number } : {}) }, kit);
    }
    if (step.type !== "ability") return step;
    const spec = kit.abilities[step.slot];
    const { variant: key, duration, count, distance, hits, ...rest } = step;
    const [variant, vspec] = (key && findVariant(spec, key)) || [];
    const comps = vspec?.components ?? spec?.components ?? [];
    const keptHits = Object.entries(hits ?? {}).filter(([id]) => comps.some((c) => c.id === id));
    return fitCrit(
      {
        ...rest,
        ...(variant ? { variant } : {}),
        ...(duration !== undefined && ((vspec?.variableDuration ?? spec?.variableDuration) || spec?.charge) ? { duration } : {}),
        ...(count !== undefined && spec?.variableCount ? { count } : {}),
        ...(distance !== undefined && spec?.variableDistance ? { distance } : {}),
        ...(keptHits.length ? { hits: Object.fromEntries(keptHits) } : {}),
      },
      kit,
    );
  });
}

/**
 * The steps with each number they set kept within what its cast allows now (`range`, a CastSetting),
 * and dropped where it takes none: after a lower rank, Urgot's W{10s} lasts 4s and says so, and
 * Ahri's Q{3} is a plain Q. An attack's number likewise (Graves's AA{9} hits with 4 pellets).
 */
export function clampCombo(steps: ComboStep[], range: (step: AbilityStep | AttackStep) => Pick<CastSetting, "kind" | "min" | "max"> | null): ComboStep[] {
  return steps.map((step) => {
    if (step.type === "attack") {
      if (step.number === undefined) return step;
      const r = range(step);
      const c = r ? Math.max(r.min, Math.min(Math.round(step.number), r.max)) : undefined;
      if (c === step.number) return step;
      const { number: _n, ...rest } = step;
      return c === undefined ? rest : { ...rest, number: c };
    }
    if (step.type !== "ability" || (step.duration === undefined && step.count === undefined && step.distance === undefined)) return step;
    const r = range(step);
    const key = settingKey(r?.kind ?? "lasts");
    const v = step[key];
    const c = r && v !== undefined ? Math.max(r.min, Math.min(key === "count" ? Math.round(v) : v, r.max)) : undefined;
    if (c === v && SETTING_KEYS.every((k) => k === key || step[k] === undefined)) return step;
    const { duration: _d, count: _c, distance: _x, ...rest } = step;
    return c === undefined ? rest : { ...rest, [key]: c };
  });
}

/** The step fields the cast settings set. */
export const SETTING_KEYS = ["duration", "count", "distance"] as const;
/** Which of them a cast setting's number goes in. */
export const settingKey = (kind: CastSetting["kind"]): (typeof SETTING_KEYS)[number] =>
  kind === "count" ? "count" : kind === "distance" ? "distance" : "duration";

/** How crits resolve: their expected value, or every crit-capable hit crits or doesn't. */
export type CritMode = "expected" | "always" | "never";

type MarkableStep = Extract<ComboStep, { type: "attack" | "ability" }>;
const CRIT_MARK: Record<CritMode, boolean | undefined> = { expected: undefined, always: true, never: false };
const markMode = (crit?: boolean): CritMode => (crit === true ? "always" : crit === false ? "never" : "expected");

/** Whether a step rolls crits: basic attacks (unless the champion's can't crit), and casts with a hit
 *  that can crit (its variant's hits, for a variant). */
export function rollsCrits(step: ComboStep, kit: ChampionKit): boolean {
  if (step.type === "attack") return kit.attack?.canCrit !== false;
  if (step.type !== "ability") return false;
  const spec = kit.abilities[step.slot];
  const key = step.variant ?? spec?.defaultVariant;
  const variant = key ? findVariant(spec, key)?.[1] : undefined;
  return !!spec?.followUpCrits || (variant?.components ?? spec?.components ?? []).some((c) => c.canCrit || (c.attack && c.canCrit !== false));
}

/** The step without its crit mark where it rolls no crits (Miss Fortune's Q!, where her Q:bounce! can crit); else the step itself. */
export function fitCrit(step: ComboStep, kit: ChampionKit): ComboStep {
  if ((step.type !== "attack" && step.type !== "ability") || step.crit === undefined || rollsCrits(step, kit)) return step;
  const { crit: _, ...rest } = step;
  return rest;
}

/** A step with the crit mark for `mode`: none for expected, or where it rolls no crits. */
export function markCrit(step: ComboStep, kit: ChampionKit, mode: CritMode): ComboStep {
  if (!rollsCrits(step, kit)) return fitCrit(step, kit);
  const { crit: _, ...rest } = step as MarkableStep;
  const crit = CRIT_MARK[mode];
  return crit === undefined ? rest : { ...rest, crit };
}

/** How the steps that roll crits are marked: their mode when they agree, 'mixed' when they don't,
 *  null when no step rolls crits. */
export function critMarking(steps: ComboStep[], kit: ChampionKit): CritMode | "mixed" | null {
  const modes = new Set(steps.filter((s) => rollsCrits(s, kit)).map((s) => markMode((s as MarkableStep).crit)));
  return modes.size === 0 ? null : modes.size > 1 ? "mixed" : [...modes][0];
}
