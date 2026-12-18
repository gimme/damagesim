// Turns the raw game files from scripts/fetch-data.ts into the compact JSON the engine loads: the one
// patch data/generated holds, replaced as a whole.
//
//   data/generated/meta.json
//   data/generated/champions.json        (index: id, name, icon, roles…)
//   data/generated/champions/<id>.json   (stats + every ability's values, formulas and tooltip)
//   data/generated/items.json
//   data/generated/runes.json
//   data/generated/rune-page.json        (rune trees and stat shard rows)
//   data/generated/summoners.json
//   data/generated/wiki-notes.json       (a hash of each note of the wiki's pages, see scripts/wiki-notes.ts)
//   data/generated/wiki-numbers.json     (the numbers on the wiki's ability, item and rune pages)
//
// Cast times, ranges and missile speeds are the wiki's (scripts/fetch-wiki.ts), so its pages are
// downloaded before this: npm run data runs the steps in order.
//
// Usage: node scripts/build-data.ts [patch]   (default: the newest patch downloaded)

import { readFile, writeFile, mkdir, rm, rename } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { newestRaw } from "./fetch-data.ts";
import { notesDigest, numbersDigest } from "./wiki-notes.ts";
import type {
  CalcNode,
  CalcPart,
  ChampionData,
  ChampionIndexEntry,
  ItemData,
  RuneData,
  RunePageData,
  SpellData,
  AbilityData,
} from "../src/engine/data-types.ts";

const ROOT = new URL("..", import.meta.url).pathname;

const readJson = async (p: string) => JSON.parse(await readFile(p, "utf8"));

// ---------------------------------------------------------------------------
// String table (tooltips)

let STRINGS: Record<string, string> = {};

function str(key: string | undefined): string {
  if (!key) return "";
  return STRINGS[key.toLowerCase()] ?? "";
}

/** Resolve {{ Include_Key }} references, which tooltips use to share sentences. */
function resolveIncludes(text: string, depth = 0): string {
  if (depth > 5) return text;
  return text.replace(/\{\{\s*([A-Za-z0-9_@.]+)\s*\}\}/g, (m, key: string) => {
    if (key.includes("@")) return m; // dynamic (e.g. per game mode) – leave as is
    const s = STRINGS[key.toLowerCase()];
    return s === undefined ? m : resolveIncludes(s, depth + 1);
  });
}

// ---------------------------------------------------------------------------
// Calculation trees: convert the bin representation into a compact, typed form.

const KNOWN_HASH_TYPES: Record<string, string> = {
  "{f3cbe7b2}": "ref",
  "{9e9e2e5c}": "extdv",
  "{ee18a47b}": "lerpdv",
  "{4ce08984}": "bpdv",
  "{b22609db}": "lvldv",
};

/** GameCalculation variant whose result is multiplied by mRangedMultiplier for ranged champions. */
const RANGED_CALC_TYPE = "{e9a3c91d}";

const unknownParts = new Map<string, number>();

function convPart(p: any): CalcPart {
  if (p == null) return { t: "num", v: 0 };
  const type: string = p.__type;
  switch (KNOWN_HASH_TYPES[type] ?? type) {
    case "NamedDataValueCalculationPart":
      return { t: "dv", name: p.mDataValue };
    case "StatByCoefficientCalculationPart":
      return { t: "stat", stat: p.mStat ?? 0, formula: p.mStatFormula ?? 0, coef: p.mCoefficient ?? 0, ...(p["{a8cb9c14}"] ? { target: true } : {}) };
    case "StatByNamedDataValueCalculationPart":
      return { t: "statdv", stat: p.mStat ?? 0, formula: p.mStatFormula ?? 0, dv: p.mDataValue, ...(p["{a8cb9c14}"] ? { target: true } : {}) };
    case "StatBySubPartCalculationPart":
      return { t: "statsub", stat: p.mStat ?? 0, formula: p.mStatFormula ?? 0, sub: convPart(p.mSubpart), ...(p["{a8cb9c14}"] ? { target: true } : {}) };
    case "NumberCalculationPart":
      return { t: "num", v: p.mNumber ?? 0 };
    case "SumOfSubPartsCalculationPart":
      return { t: "sum", parts: (p.mSubparts ?? []).map(convPart) };
    case "ProductOfSubPartsCalculationPart":
      return { t: "prod", a: convPart(p.mPart1), b: convPart(p.mPart2) };
    case "ByCharLevelInterpolationCalculationPart":
      return {
        t: "lerp",
        start: p.mStartValue ?? 0,
        end: p.mEndValue ?? 0,
        ...(p.mScaleByStatProgressionMultiplier ? { statProgression: true } : {}),
      };
    case "ByCharLevelBreakpointsCalculationPart":
      return {
        t: "bp",
        l1: p.mLevel1Value ?? 0,
        init: p.mInitialBonusPerLevel ?? 0,
        bps: (p.mBreakpoints ?? []).map((b: any) => ({
          level: b.mLevel ?? 1,
          perLevel: b.mBonusPerLevelAtAndAfter ?? 0,
          add: b.mAdditionalBonusAtThisLevel ?? 0,
        })),
      };
    case "ByCharLevelFormulaCalculationPart":
      return { t: "lvltable", values: p.values ?? [] };
    case "EffectValueCalculationPart":
      return { t: "effect", idx: p.mEffectIndex ?? 0 };
    case "CooldownMultiplierCalculationPart":
      return { t: "cdmult" };
    case "AbilityResourceByCoefficientCalculationPart":
      return { t: "resource", coef: p.mCoefficient ?? 0, formula: p.mStatFormula ?? 0, resource: p.mAbilityResource ?? 0 };
    case "BuffCounterByCoefficientCalculationPart":
      return { t: "buff", buff: p.mBuffName, coef: p.mCoefficient ?? 0 };
    case "BuffCounterByNamedDataValueCalculationPart":
      return { t: "buffdv", buff: p.mBuffName, dv: p.mDataValue };
    case "ClampSubPartsCalculationPart":
      return { t: "clamp", floor: p.mFloor ?? null, ceil: p.mCeiling ?? null, parts: (p.mSubparts ?? []).map(convPart) };
    case "ExponentSubPartsCalculationPart":
      return { t: "pow", parts: (p.mSubparts ?? []).map(convPart), exp: p.mExponent ?? p.mPart2 ?? 1 };
    case "ref":
      return { t: "ref", name: p.mSpellCalculationKey };
    case "extdv":
      return { t: "extdv", spell: p.SourceObject, name: p.DataValue };
    case "lerpdv":
      // Field names are sometimes unhashed (StartDataValue) and sometimes hashed.
      return { t: "lerpdv", start: p.StartDataValue ?? p["{0589a59c}"], end: p.EndDataValue ?? p["{0b65bc23}"] };
    case "bpdv":
      return {
        t: "bpdv",
        l1: p["{91d404a5}"],
        init: p["{bbd778a2}"],
        bps: (p["{9823b29a}"] ?? []).map((b: any) => ({ level: b.level, perLevel: b["{b0d8b2ac}"], add: b["{ae9b464d}"] })),
      };
    case "lvldv":
      return { t: "lvldv", base: p["{91d404a5}"], perLevel: p["{b2cd0eb0}"] };
    case "PercentageOfBuffNameElapsed":
      return { t: "buffelapsed", buff: p.buffName, coef: p.Coefficient ?? 1 };
    case "ByItemEpicnessCountCalculationPart":
      return { t: "itemcount", epicness: p.epicness ?? 0, coef: p.Coefficient ?? 1 };
    default:
      unknownParts.set(type, (unknownParts.get(type) ?? 0) + 1);
      return { t: "unknown", type };
  }
}

function convCalc(c: any): CalcNode {
  const common: any = {};
  if (c.mDisplayAsPercent) common.pct = true;
  if (c.tooltipOnly) common.tooltipOnly = true;
  if (c.DamageType !== undefined) common.damageType = c.DamageType;
  if (c.mPrecision !== undefined) common.precision = c.mPrecision;
  switch (c.__type) {
    case "GameCalculation":
    case RANGED_CALC_TYPE:
      return {
        t: "calc",
        parts: (c.mFormulaParts ?? []).map(convPart),
        ...(c.mMultiplier ? { mult: convPart(c.mMultiplier) } : {}),
        ...(c.mRangedMultiplier ? { rangedMult: convPart(c.mRangedMultiplier) } : {}),
        ...common,
      };
    case "GameCalculationModified":
      return {
        t: "mod",
        of: c.mModifiedGameCalculation,
        mult: convPart(c.mMultiplier),
        ...(c.mOverrideSpellLevel !== undefined ? { rank: c.mOverrideSpellLevel } : {}),
        ...common,
      };
    case "GameCalculationConditional": {
      const req = c.mConditionalCalculationRequirements ?? {};
      return {
        t: "cond",
        default: c.mDefaultGameCalculation ?? null,
        conditional: c.mConditionalGameCalculation,
        requirement: { type: req.__type, ...(req.mBuffName ? { buff: req.mBuffName } : {}) },
        ...common,
      };
    }
    default:
      unknownParts.set(c.__type, (unknownParts.get(c.__type) ?? 0) + 1);
      return { t: "calc", parts: [], ...common };
  }
}

function convCalcs(obj: any): Record<string, CalcNode> {
  const out: Record<string, CalcNode> = {};
  for (const [k, v] of Object.entries(obj ?? {})) out[k] = convCalc(v);
  return out;
}

/** Riot hashes names with 32-bit FNV-1a over the lowercase string; CDragon prints unknown ones as {xxxxxxxx}. */
export function fnv1a(name: string): string {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(name.toLowerCase(), "utf8")) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `{${h.toString(16).padStart(8, "0")}}`;
}

const HASHED = /^\{[0-9a-f]{8}\}$/;
let unresolvedHashes = 0;
const unresolvedNames = new Set<string>();
let resolvedHashes = 0;

/**
 * Replace hashed data-value / calculation names inside calc trees with their real names, using the
 * names that exist on the same entity (and optionally sibling spells).
 */
function unhashCalcs(calcs: Record<string, CalcNode>, dvNames: string[], extraCalcNames: string[] = []) {
  const dvMap = new Map(dvNames.map((n) => [fnv1a(n), n]));
  for (const n of dvNames) if (HASHED.test(n)) dvMap.set(n, n);
  const calcMap = new Map([...Object.keys(calcs), ...extraCalcNames].map((n) => [fnv1a(n), n]));
  for (const n of Object.keys(calcs)) if (HASHED.test(n)) calcMap.set(n, n);
  const fix = (name: any, map: Map<string, string>) => {
    if (typeof name !== "string" || !HASHED.test(name)) return name;
    const real = map.get(name);
    if (real === name) return name;
    if (!real) unresolvedNames.add(name);
    if (real) resolvedHashes++;
    else unresolvedHashes++;
    return real ?? name;
  };
  const walk = (p: any): any => {
    if (!p || typeof p !== "object") return p;
    if (Array.isArray(p)) return p.map(walk);
    const o: any = { ...p };
    switch (o.t) {
      case "dv":
        o.name = fix(o.name, dvMap);
        break;
      case "statdv":
      case "buffdv":
        o.dv = fix(o.dv, dvMap);
        break;
      case "lerpdv":
        o.start = fix(o.start, dvMap);
        o.end = fix(o.end, dvMap);
        break;
      case "lvldv":
        o.base = fix(o.base, dvMap);
        o.perLevel = fix(o.perLevel, dvMap);
        break;
      case "bpdv":
        o.l1 = fix(o.l1, dvMap);
        o.init = fix(o.init, dvMap);
        o.bps = o.bps.map((b: any) => ({ ...b, perLevel: fix(b.perLevel, dvMap), add: fix(b.add, dvMap) }));
        break;
      case "ref":
        o.name = fix(o.name, calcMap);
        break;
      case "mod":
        o.of = fix(o.of, calcMap);
        break;
      case "cond":
        o.default = fix(o.default, calcMap);
        o.conditional = fix(o.conditional, calcMap);
        break;
    }
    for (const [k, v] of Object.entries(o)) if (v && typeof v === "object") o[k] = walk(v);
    return o;
  };
  for (const k of Object.keys(calcs)) calcs[k] = walk(calcs[k]);
}

/** Give hashed data values or calculations the names a text uses for them (Jack of All Trades' @Adaptive5@). */
function unhashValues<T>(values: Record<string, T>, texts: string[]): Record<string, T> {
  const names = new Map<string, string>();
  for (const t of texts) for (const m of t.matchAll(/@\s*([A-Za-z_]\w*)/g)) names.set(fnv1a(m[1]), m[1]);
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => {
      const real = HASHED.test(k) ? names.get(k) : undefined;
      if (real) resolvedHashes++;
      return [real ?? k, v];
    }),
  );
}

// ---------------------------------------------------------------------------
// Champions

const mf = (v: any, dflt = 0): number => (v == null ? dflt : typeof v === "number" ? v : (v.baseValue ?? dflt));

const RESOURCE_TYPES: Record<number, string> = {
  0: "mana",
  1: "energy",
  2: "none",
  3: "shield",
  4: "battlefury",
  5: "dragonfury",
  6: "rage",
  7: "heat",
  8: "gnarfury",
  9: "ferocity",
  10: "bloodwell",
  11: "wind",
  12: "ammo",
  13: "moonlight",
  14: "other",
};

/** A HUD icon as CommunityDragon serves it: a path under its game folder, lowercase .png. */
const iconPath = (icon: string) => icon.toLowerCase().replace(/\.dds$/, ".png");

/** The spell's range per rank, as its tooltip shows it; none for global ones (25000). */
function castRange(sp: any): number[] | undefined {
  const r: number[] | undefined = sp.castRangeDisplayOverride ?? sp.castRangeValues?.values ?? sp.castRange;
  return r?.length && r.some((x) => x > 0 && x < 5000) ? r : undefined;
}

function convSpell(path: string, obj: any): SpellData | null {
  const sp = obj?.mSpell;
  if (!sp) return null;
  const tip = sp.mClientData?.mTooltipData;
  const keys = tip?.mLocKeys ?? {};
  const tooltip = resolveIncludes(str(keys.keyTooltip));
  // A name the game files give only as its hash is the tooltip's for it (a patch's new names:
  // Varus's @TotalDamageMin@).
  let dataValues: Record<string, number[]> = {};
  for (const dv of sp.DataValues ?? []) if (dv.name) dataValues[dv.name] = (dv.values ?? []).map((x: number) => x ?? 0);
  dataValues = unhashValues(dataValues, [tooltip]);
  const effects: number[][] = (sp.mEffectAmount ?? []).map((e: any) => (e?.value ?? []).map((x: number) => x ?? 0));
  const levelCount = tip?.mLists?.LevelUp?.levelCount;
  const calcs = unhashValues(convCalcs(sp.mSpellCalculations), [tooltip]);
  unhashCalcs(calcs, Object.keys(dataValues));
  const spell: SpellData = {
    path,
    scriptName: obj.mScriptName ?? path.split("/").pop()!,
    name: str(keys.keyName) || obj.mScriptName || path.split("/").pop()!,
    tooltip,
    ...(levelCount ? { levelCount } : {}),
    dataValues,
    calcs,
    ...(effects.some((e) => e.some((x) => x !== 0)) ? { effects } : {}),
    // The game files hold a spell's cooldown, cost and range per rank twice, and a patch may change
    // only the newer field (Cooldown, manaValues, castRangeValues): where the two differ, in 34
    // cooldowns and 17 costs on 16.24, the wiki has the newer one's every time (Kayle's Radiant
    // Blast, 10 to 8 seconds since 16.22, was still 12 to 8 in cooldownTime).
    // The bin omits fields equal to their default; cooldownTime's default is 10s at every rank
    // (verified against the wiki for Morgana Q, Milio Q, Yi W, Jayce hammer W, Yunara W, Yuumi E).
    cooldown: sp.Cooldown?.values ?? sp.cooldownTime ?? [10, 10, 10, 10, 10, 10, 10],
    ...((sp.manaValues?.values ?? sp.mana) ? { cost: sp.manaValues?.values ?? sp.mana } : {}),
    castTime: sp.mCastTime ?? sp.spellCastTime ?? 0,
    ...(castRange(sp) ? { castRange: castRange(sp) } : {}),
    ...(sp.mChannelDuration ? { channel: sp.mChannelDuration } : {}),
    ...(sp.mMaxAmmo ? { maxAmmo: sp.mMaxAmmo, ammoRecharge: sp.mAmmoRechargeTime } : {}),
    ...(sp.mSpellTags ? { tags: sp.mSpellTags } : {}),
    ...(sp.mCooldownNotAffectedByCDR ? { cooldownFixed: true } : {}),
  };
  const icons = (sp.mImgIconName ?? []).filter((i: unknown) => typeof i === "string" && i.startsWith("ASSETS/")).map(iconPath);
  if (icons.length) spell.icons = icons;
  return spell;
}

/** The wiki's ability data templates ("Template:Data <Champion>/<Ability>") from the cache that
 *  scripts/fetch-wiki.ts downloads, by lowercase "<champion>/<ability>" (redirects followed; a
 *  template for "A / B" also under "A" and "B"); empty without it. */
const WIKI_ABILITIES = new Map<string, string>();

function loadWikiAbilities(pages: Record<string, { content: string }>) {
  const PREFIX = "Template:Data ";
  const content = (title: string, hops = 0): string | undefined => {
    const c = pages[title]?.content;
    const to = c && /^#REDIRECT\s*\[\[([^\]]+)\]\]/i.exec(c.trim())?.[1];
    return to && hops < 3 ? content(to, hops + 1) : c;
  };
  const alias: [string, string][] = [];
  for (const title of Object.keys(pages)) {
    if (!title.startsWith(PREFIX)) continue;
    const c = content(title);
    if (!c) continue;
    const key = title.slice(PREFIX.length).toLowerCase();
    WIKI_ABILITIES.set(key, c);
    const [champ, ability] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
    for (const part of ability.split(" / ")) if (part !== ability) alias.push([`${champ}/${part}`, c]);
  }
  for (const [k, c] of alias) if (!WIKI_ABILITIES.has(k)) WIKI_ABILITIES.set(k, c);
}

/** The wiki template of a spell, by its name (or, for "A / B" names, its first form's). */
function wikiAbility(champion: string, spell: string): string | undefined {
  for (const name of [spell, ...spell.split(/ [\/|] /)]) {
    const c = WIKI_ABILITIES.get(`${champion}/${name.trim()}`.toLowerCase());
    if (c) return c;
  }
  return undefined;
}

/** A wiki template call's name and arguments (split at top-level |), when `s` is exactly one call. */
function templateCall(s: string): string[] | null {
  if (!s.startsWith("{{") || !s.endsWith("}}")) return null;
  const args: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 2; i < s.length - 2; i++) {
    const pair = s.slice(i, i + 2);
    if (pair === "{{" || pair === "}}") {
      depth += pair === "{{" ? 1 : -1;
      if (depth < 0) return null;
      cur += pair;
      i++;
    } else if (s[i] === "|" && depth === 0) {
      args.push(cur);
      cur = "";
    } else cur += s[i];
  }
  if (depth !== 0) return null;
  args.push(cur);
  return args;
}

/** A field of a wiki ability template as one value: the first of several ({{dv|…}}), without
 *  tooltips ({{tt|900|Missile range}}) or icons ({{tip|cr|icononly = true}}). Of several ranges
 *  (`reach`), the first the wiki doesn't call a minimum: {{tt|500|Minimum target range}} is how
 *  near Kled's Chaaaaaaaarge!!! can be cast, not how far it reaches. */
function wikiField(template: string, field: string, reach = false): string | undefined {
  const raw = new RegExp(`^\\|\\s*${field}\\s*=(.*)$`, "m").exec(template)?.[1];
  if (raw === undefined) return undefined;
  const clean = (x: string) => x.replace(/\{\{tip\|[^{}]*icononly[^{}]*\}\}/g, "").trim();
  const minimum = (x: string) => {
    const tt = templateCall(x);
    return tt?.[0].trim() === "tt" && /^\s*minimum\b/i.test(tt[2] ?? "") && !/\bmaximum\b/i.test(tt[2]);
  };
  let v = clean(raw.replace(/<!--[\s\S]*?-->/g, ""));
  for (let call = templateCall(v); call && ["dv", "tt", "fd"].includes(call[0].trim()); call = templateCall(v)) {
    const values = call.slice(1).map(clean);
    v = (reach && call[0].trim() === "dv" && values.find((x) => !minimum(x))) || values[0];
  }
  return v;
}

/** The cast time the wiki gives an ability, in seconds ("none" is 0): the first cast's when it lists
 *  several. Null when it isn't one number (cast times that scale with attack speed, missing ones). */
function wikiCastTime(template: string): number | null {
  const v = wikiField(template, "cast time");
  if (v === undefined) return null;
  if (/^(none|n\/a|false)$/i.test(v)) return 0;
  return /^\d*\.?\d+$/.test(v) ? Number(v) : null;
}

/** A wiki field that is one number (a range, a missile speed), else null. */
function wikiNumber(template: string, field: string, reach = false): number | null {
  const v = wikiField(template, field, reach)?.replace(/,/g, "");
  return v !== undefined && /^\d*\.?\d+$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

function slotOfAbility(rec: any, abilityPath: string, rootSpell: string | undefined, mType: number | undefined): AbilityData["slot"] {
  const slots = ["Q", "W", "E", "R"] as const;
  const idx = (rec.spells ?? []).indexOf(rootSpell);
  if (idx >= 0 && idx < 4) return slots[idx];
  if (mType === 3) return "P";
  if (rootSpell && rec.mCharacterPassiveSpell && rootSpell === rec.mCharacterPassiveSpell) return "P";
  return "X";
}

/** The basic attack's missile: of the first of the champion's attacks that fires one (Draven's
 *  basic attack spell doesn't; his axe throws do). None for melee or instant attacks (Senna, Zeri). */
function attackMissile(rec: any, bin: any): ChampionData["stats"]["attackMissile"] {
  const names = [rec.basicAttack?.mAttackName ?? `${rec.mCharacterName}BasicAttack`, ...(rec.extraAttacks ?? []).map((a: any) => a?.mAttackName)].filter(
    Boolean,
  );
  const spells = new Map<string, any>();
  for (const [k, v] of Object.entries(bin) as [string, any][])
    if (v?.__type === "SpellObject" && !spells.has(k.split("/").pop()!)) spells.set(k.split("/").pop()!, v.mSpell);
  for (const name of names) {
    const mv = spells.get(name)?.mMissileSpec?.movementComponent;
    if (mv?.mSpeed) return { speed: mv.mSpeed };
    if (mv?.mInitialSpeed)
      return { speed: mv.mInitialSpeed, acceleration: mv.mAcceleration ?? 0, minSpeed: mv.mMinSpeed ?? 0, maxSpeed: mv.mMaxSpeed ?? mv.mInitialSpeed };
  }
  return undefined;
}

/** What an attack's windup goes by besides its share of the attack: how much of its change with attack
 *  speed it takes where not all, and a cast time by level in place of the attack's (Senna's). */
function attackWindup(attack: any): Pick<ChampionData["stats"], "attackWindupScaling" | "attackCastTimeByLevel"> {
  const scaling = attack.mAttackDelayCastOffsetPercentAttackSpeedRatio;
  const parts = attack.mOverrideAutoattackCastTime?.mOverrideAutoattackCastTimeCalculation?.mFormulaParts;
  const byLevel = parts?.length === 1 && parts[0].__type === "ByCharLevelInterpolationCalculationPart" ? parts[0] : undefined;
  if (parts && !byLevel) console.warn("an attack's cast time is overridden by a calculation that isn't one by level:", JSON.stringify(parts));
  return {
    ...(typeof scaling === "number" && scaling !== 1 ? { attackWindupScaling: scaling } : {}),
    ...(byLevel ? { attackCastTimeByLevel: [byLevel.mStartValue ?? 0, byLevel.mEndValue ?? 0] } : {}),
  };
}

function buildChampion(dd: any, bin: any): ChampionData {
  const rec = Object.entries(bin).find(([k, v]: [string, any]) => k.endsWith("/CharacterRecords/Root") && v?.__type === "CharacterRecord")?.[1] as any;
  if (!rec) throw new Error(`no CharacterRecord for ${dd.id}`);
  const par = rec.primaryAbilityResource ?? {};
  const stats: ChampionData["stats"] = {
    hp: mf(rec.baseHPModifiable),
    hpPerLevel: mf(rec.hpPerLevelModifiable),
    hpRegen: mf(rec.baseStaticHPRegenModifiable),
    hpRegenPerLevel: mf(rec.hpRegenPerLevelModifiable),
    resource: RESOURCE_TYPES[par.arType ?? 0] ?? "other",
    mp: mf(par["{726ee5cd}"]),
    mpPerLevel: mf(par["{6216bf7b}"]),
    mpRegen: mf(par["{c4ab3550}"]),
    mpRegenPerLevel: mf(par["{3a509002}"]),
    ad: mf(rec.baseDamageModifiable),
    adPerLevel: mf(rec.damagePerLevelModifiable),
    armor: mf(rec.baseArmorModifiable),
    armorPerLevel: mf(rec.armorPerLevelModifiable),
    mr: mf(rec.baseMR),
    mrPerLevel: mf(rec.mrPerLevel),
    ms: mf(rec.baseMoveSpeedModifiable),
    range: mf(rec.attackRangeModifiable),
    attackSpeed: mf(rec.attackSpeedModifiable),
    attackSpeedRatio: mf(rec.attackSpeedRatioModifiable, mf(rec.attackSpeedModifiable)),
    attackSpeedPerLevel: mf(rec.attackSpeedPerLevelModifiable) / 100,
    critDamageMultiplier: rec.critDamageMultiplier ?? 2,
    attackWindupOffset: rec.basicAttack?.mAttackDelayCastOffsetPercent ?? 0,
    ...(rec.basicAttack?.mAttackCastTime ? { attackCastTime: rec.basicAttack.mAttackCastTime, attackTotalTime: rec.basicAttack.mAttackTotalTime } : {}),
    ...attackWindup(rec.basicAttack ?? {}),
  };
  const identities: string[] = (rec.purchaseIdentities ?? []).filter((x: string) => x === "Melee" || x === "Ranged");
  const missile = attackMissile(rec, bin);
  if (missile) stats.attackMissile = missile;

  // Abilities: every AbilityObject, with its root + child spells.
  const abilities: AbilityData[] = [];
  const seenSpells = new Set<string>();
  for (const path of rec.mAbilities ?? []) {
    const ab = bin[path];
    if (!ab) continue;
    const spells: SpellData[] = [];
    for (const sp of [ab.mRootSpell, ...(ab.mChildSpells ?? [])]) {
      if (!sp || seenSpells.has(sp)) continue;
      seenSpells.add(sp);
      const s = convSpell(sp, bin[sp]);
      if (s) spells.push(s);
    }
    if (!spells.length) continue;
    abilities.push({ name: ab.mName ?? path.split("/").pop(), slot: slotOfAbility(rec, path, ab.mRootSpell, ab.mType), spells });
  }
  // Spells referenced by the record but not owned by an AbilityObject (older champions).
  const loose: SpellData[] = [];
  for (const [k, v] of Object.entries(bin) as [string, any][]) {
    if (v?.__type !== "SpellObject" || seenSpells.has(k)) continue;
    const sp = v.mSpell;
    const hasEffects = (sp?.mEffectAmount ?? []).some((e: any) => (e?.value ?? []).some((x: number) => x));
    const hasTooltip = !!sp?.mClientData?.mTooltipData?.mLocKeys?.keyTooltip;
    if (!sp?.mSpellCalculations && !sp?.DataValues && !hasEffects && !hasTooltip) continue;
    if (/Skin\d|Manager$|VFX|Emote/i.test(k)) continue;
    const s = convSpell(k, v);
    if (s) loose.push(s);
  }
  // Older champions keep Q/W/E/R spells directly in record.spells without AbilityObjects.
  const slotOrder = ["Q", "W", "E", "R"] as const;
  (rec.spells ?? []).slice(0, 4).forEach((sp: string, i: number) => {
    if (abilities.some((a) => a.slot === slotOrder[i])) return;
    const j = loose.findIndex((s) => s.path === sp);
    const s = j >= 0 ? loose.splice(j, 1)[0] : convSpell(sp, bin[sp]);
    if (s) abilities.push({ name: s.scriptName, slot: slotOrder[i], spells: [s] });
  });
  if (!abilities.some((a) => a.slot === "P") && rec.mCharacterPassiveSpell) {
    const sp = rec.mCharacterPassiveSpell;
    const j = loose.findIndex((s) => s.path === sp);
    const s = j >= 0 ? loose.splice(j, 1)[0] : convSpell(sp, bin[sp]);
    if (s) abilities.push({ name: s.scriptName, slot: "P", spells: [s] });
  }
  if (loose.length) abilities.push({ name: "Other", slot: "X", spells: loose });

  // Cast times: the wiki's, for the spells it documents by name. The game files' don't tell instant
  // casts apart (Garen Q's 0.52s, Ahri W's 0.25s are animations; the wiki: none), nor give spells
  // without one their 0.5s default (Cho'Gath Q).
  // Ranges and missile (or dash) speeds: the wiki's, which names the one that matters; the game
  // files have several missiles per spell and placeholder ranges (25000 for global ones).
  for (const sp of abilities.flatMap((a) => a.spells)) {
    const t = wikiAbility(dd.name, sp.name);
    if (t === undefined) continue;
    const ct = wikiCastTime(t);
    if (ct !== null) sp.castTime = ct;
    const range = wikiNumber(t, "range", true) ?? wikiNumber(t, "target range", true);
    if (range !== null) sp.castRange = sp.castRange?.map(() => range) ?? [range, range, range, range, range, range];
    const speed = wikiNumber(t, "speed");
    if (speed !== null) sp.missileSpeed = speed;
  }

  const passiveName = str(rec.passiveName) || abilities.find((a) => a.slot === "P")?.spells[0]?.name || "Passive";
  const passiveText = resolveIncludes(str(rec.passiveToolTip));
  // The HUD's icons: the slot spells' first icon, served by CommunityDragon as lowercase .png. A kit
  // picks another where the HUD shows it (AbilitySpec.icon): Yunara's Q, Samira's R once they can be
  // cast, their first grayed out (nothing in the bin tells them apart).
  const abilityIcons: ChampionData["abilityIcons"] = {};
  const slotSpells = { P: rec.mCharacterPassiveSpell, Q: rec.spells?.[0], W: rec.spells?.[1], E: rec.spells?.[2], R: rec.spells?.[3] };
  for (const [slot, sp] of Object.entries(slotSpells) as [keyof typeof slotSpells, string | undefined][]) {
    const icon: string | undefined = sp && bin[sp]?.mSpell?.mImgIconName?.[0];
    if (icon?.startsWith("ASSETS/")) abilityIcons[slot] = iconPath(icon);
  }

  return {
    id: dd.id,
    key: Number(dd.key),
    name: dd.name,
    title: dd.title,
    tags: dd.tags,
    partype: dd.partype,
    icon: `champion/${dd.image.full}`,
    // The game's own: Lillia (325) and Rakan (300) are melee; champions with both forms by their range.
    attackType: identities.length === 1 ? (identities[0] === "Melee" ? "melee" : "ranged") : stats.range >= 300 ? "ranged" : "melee",
    adaptive: (rec.mAdaptiveForceToAbilityPowerWeight ?? 0) >= 0.5 ? "magic" : "physical",
    stats,
    passive: { name: passiveName, description: passiveText },
    abilityIcons,
    abilities,
  };
}

// ---------------------------------------------------------------------------
// Items

const ITEM_STAT_FIELDS: Record<string, string> = {
  mFlatHPPoolMod: "hp",
  mFlatMPPoolMod: "mana",
  flatMPPoolMod: "mana",
  mFlatPhysicalDamageMod: "ad",
  mFlatMagicDamageMod: "ap",
  mFlatArmorMod: "armor",
  mFlatSpellBlockMod: "mr",
  mPercentAttackSpeedMod: "attackSpeed",
  mPercentMultiplicativeAttackSpeedMod: "attackSpeedMult",
  mFlatCritChanceMod: "critChance",
  mFlatCritDamageMod: "critDamage",
  PhysicalLethality: "lethality",
  mFlatArmorPenetrationMod: "armorPenFlat",
  mPercentArmorPenetrationMod: "armorPenPercent",
  mFlatMagicPenetrationMod: "magicPenFlat",
  mPercentMagicPenetrationMod: "magicPenPercent",
  mAbilityHasteMod: "abilityHaste",
  mFlatMovementSpeedMod: "msFlat",
  mPercentMovementSpeedMod: "msPercent",
  mPercentLifeStealMod: "lifeSteal",
  PercentOmnivampMod: "omnivamp",
  mFlatHPRegenMod: "hpRegen",
  mPercentBaseHPRegenMod: "baseHpRegen",
  percentBaseMPRegenMod: "baseMpRegen",
  flatMPRegenMod: "mpRegen",
  mPercentHealingAmountMod: "healShieldPower",
  mPercentTenacityItemMod: "tenacity",
  mPercentSlowResistMod: "slowResist",
  mFlatAttackRangeMod: "range",
  mPercentCooldownMod: "cdr",
};

/**
 * The text the game generates an item's shop description from, with its values as placeholders: its
 * passives, then its actives. Its other sections are the rules (Requires Smite…), the stats (the shop
 * text has those) and the flavor text. Items' own tooltip strings leave out actives and some are out of
 * date (Stormrazor's "Crit Harder").
 */
function itemTemplate(id: string): string {
  const sections = [...str(`generatedtip_item_${id}_description`).matchAll(/<section>([\s\S]*?)<\/section>/g)].map((m) => m[1].trim());
  if (sections.length < 5) return resolveIncludes(str(`item_${id}_tooltip`));
  return resolveIncludes(sections.slice(2, 4).filter(Boolean).join("<br><br>"));
}

function buildItems(ddItems: any, bin: any): Record<string, ItemData> {
  const out: Record<string, ItemData> = {};
  for (const [id, dd] of Object.entries(ddItems.data) as [string, any][]) {
    if (Number(id) >= 100000) continue; // other modes (Arena etc.)
    if (!dd.maps?.["11"]) continue; // Summoner's Rift only
    const b = bin[`Items/${id}`];
    if (!b) continue;
    const stats: Record<string, number> = {};
    for (const [field, key] of Object.entries(ITEM_STAT_FIELDS)) if (typeof b[field] === "number" && b[field] !== 0) stats[key] = (stats[key] ?? 0) + b[field];
    const tooltip = itemTemplate(id);
    const rangeSplits: Record<string, { melee: string; ranged: string }> = {};
    for (const [name, s] of Object.entries(b.StringCalculations ?? {}) as [string, any][]) {
      const ref = (v: string) => /^@(\w+)@$/.exec(v ?? "")?.[1];
      const melee = ref(s.MeleeResult);
      const ranged = ref(s.RangedResult);
      if (melee && ranged) rangeSplits[name] = { melee, ranged };
    }
    const names = [tooltip, ...Object.values(rangeSplits).map((s) => `@${s.melee}@ @${s.ranged}@`)];
    const dataValues: Record<string, number> = {};
    for (const dv of b.mDataValues ?? []) if (dv.mName) dataValues[dv.mName] = dv.mValue ?? 0;
    // The text names some of the item's stats by their field (Guardian's Horn's @FlatHPRegenMod*5@).
    for (const [, name] of tooltip.matchAll(/@(\w+)/g)) {
      const field = Object.keys(b).find((k) => [`m${name}`, name].some((n) => n.toLowerCase() === k.toLowerCase()));
      if (field && typeof b[field] === "number" && !(name in dataValues)) dataValues[name] = b[field];
    }
    const calcs = unhashValues(convCalcs(b.mItemCalculations), names);
    unhashCalcs(calcs, Object.keys(dataValues));
    const effects: number[] = (b.mEffectAmount ?? []).map((v: any) => (typeof v === "number" ? v : 0));
    const resolved = str(`generatedtip_item_${id}_externaldescription`);
    out[id] = {
      id: Number(id),
      name: dd.name,
      icon: `item/${dd.image.full}`,
      gold: { total: dd.gold.total, base: dd.gold.base, sell: dd.gold.sell, purchasable: !!dd.gold.purchasable },
      tags: dd.tags ?? [],
      from: (dd.from ?? []).map(Number),
      into: (dd.into ?? []).map(Number),
      depth: dd.depth ?? 1,
      inStore: dd.inStore !== false && !dd.hideFromAll && !!dd.gold.purchasable,
      requiredChampion: dd.requiredChampion,
      groups: [],
      stats,
      dataValues,
      calcs,
      ...(Object.keys(rangeSplits).length ? { rangeSplits } : {}),
      ...(effects.some((e) => e !== 0) ? { effects } : {}),
      tooltip,
      description: resolved,
      plaintext: dd.plaintext ?? "",
    };
  }
  // The tier 3 boots, built from a pair, are boots too: Gunmetal Greaves lacks the tag.
  for (const it of Object.values(out)) if (!it.tags.includes("Boots") && it.from.some((c) => out[c]?.tags.includes("Boots"))) it.tags.push("Boots");
  // Item groups: the game's limits of one item owned from a group (Spellblade, Lifeline, the starter
  // items…). An item's own group (a legendary's one copy) and the boots' aren't kept: the engine has
  // those rules by the item and by its Boots tag.
  const members = new Map<string, ItemData[]>();
  for (const it of Object.values(out)) {
    for (const key of (bin[`Items/${it.id}`].mItemGroups ?? []) as string[]) {
      const group = bin[key];
      if (group?.__type !== "ItemGroup" || group.mMaxGroupOwnable !== 1) continue;
      members.set(group.mItemGroupID, [...(members.get(group.mItemGroupID) ?? []), it]);
    }
  }
  for (const [group, items] of members) {
    if (new Set(items.map((it) => it.name)).size < 2 || items.every((it) => it.tags.includes("Boots"))) continue;
    for (const it of items) it.groups.push(group);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Runes

/** The texts a tooltip's {{ Key_@f1@ }} includes choose between by a value the rune's script sets
 *  (Dark Harvest's damage type), by lowercase key. */
function scriptIncludes(tooltip: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const m of tooltip.matchAll(/\{\{\s*(\w+)@f\d+@\s*\}\}/g)) {
    const prefix = m[1].toLowerCase();
    for (const key of Object.keys(STRINGS)) if (key.startsWith(prefix) && /^\w+$/.test(key.slice(prefix.length))) out[key] = resolveIncludes(STRINGS[key]);
  }
  return Object.keys(out).length ? out : undefined;
}

/** A perk's long description and in-game tooltip, with its values and calculations under their real names. */
function perkTexts(b: any, longDesc: string) {
  const sd = b?.mScript?.mSpellScriptData ?? {};
  const description = resolveIncludes(longDesc);
  const tooltip = resolveIncludes(str(b?.mTooltipNameLocalizationKey));
  const values = unhashValues<number>(sd.mEffectAmount ?? {}, [description, tooltip]);
  const calcs = convCalcs(sd.mCalculations);
  unhashCalcs(calcs, Object.keys(values));
  const includes = scriptIncludes(tooltip);
  return { values, calcs, description, tooltip, ...(includes ? { includes } : {}) };
}

function buildRunes(ddRunes: any, bin: any): RuneData[] {
  const byId = new Map<number, any>();
  for (const v of Object.values(bin) as any[]) if (v?.__type === "Perk" && v.mPerkId) byId.set(v.mPerkId, v);
  const out: RuneData[] = [];
  for (const tree of ddRunes) {
    tree.slots.forEach((slot: any, row: number) => {
      for (const r of slot.runes) {
        const b = byId.get(r.id);
        out.push({
          id: r.id,
          key: r.key,
          name: r.name,
          tree: tree.key,
          treeId: tree.id,
          row,
          icon: r.icon,
          ...perkTexts(b, str(b?.mLongDescLocalizationKey) || r.longDesc || ""),
        });
      }
    });
  }
  // Stat shards are not part of runesReforged.json.
  for (const v of Object.values(bin) as any[]) {
    if (v?.__type !== "Perk" || !v.mPerkId || v.mPerkId < 5000 || v.mPerkId > 5999) continue;
    out.push({
      id: v.mPerkId,
      key: v.mPerkName,
      name: str(v.mDisplayNameLocalizationKey) || v.mPerkName,
      tree: "Shards",
      treeId: 0,
      row: -1,
      icon: (v.mIconTextureName ?? "").replace(/\.tex$/, ".png"),
      ...perkTexts(v, str(v.mLongDescLocalizationKey) || str(v.mShortDescLocalizationKey) || ""),
      ...(v.mStatModifiers ? { statModifiers: v.mStatModifiers } : {}),
    });
  }
  return out;
}

/** The client's order of the trees: Precision, Domination, Sorcery, Resolve, Inspiration. */
const TREE_ORDER = [8000, 8100, 8200, 8400, 8300];

function buildRunePage(ddRunes: any, bin: any): RunePageData {
  const idOf = new Map<string, number>();
  for (const [k, v] of Object.entries(bin) as [string, any][]) if (v?.__type === "Perk" && v.mPerkId) idOf.set(k, v.mPerkId);
  const ids = (keys: string[] = []) => keys.map((k) => idOf.get(k)!).filter((x) => x !== undefined);
  const styles = (Object.values(bin) as any[]).filter((v) => v?.__type === "PerkStyle");
  const trees = ddRunes
    .map((tree: any) => {
      const style = styles.find((s) => s.mPerkStyleId === tree.id);
      return { id: tree.id, key: tree.key, name: tree.name, description: str(style?.mTooltipNameLocalizationKey).trim(), icon: tree.icon };
    })
    .sort((a: any, b: any) => TREE_ORDER.indexOf(a.id) - TREE_ORDER.indexOf(b.id));
  // Every tree links the same three shard rows.
  const shards = (styles[0]?.mSlotlinks ?? []).map((k: string) => ({ label: str(bin[k]?.mSlotLabelKey), options: ids(bin[k]?.mPerks) }));
  return { trees, shards };
}

// ---------------------------------------------------------------------------

export async function buildData(patch: string) {
  const rawRoot = join(ROOT, "data/raw");
  const raw = join(rawRoot, patch);
  // Build into a temporary folder and swap it in at the end, so readers never see a half-written patch.
  const finalDir = join(ROOT, "data/generated");
  const outDir = `${finalDir}.tmp`;
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, "champions"), { recursive: true });

  STRINGS = (await readJson(join(raw, "stringtable.json"))).entries;
  const meta = await readJson(join(raw, "meta.json"));
  const ddChamps = await readJson(join(raw, "dd_champion.json"));

  // Without the wiki's pages most kits' missiles have no speed.
  const wikiCache = join(rawRoot, "wiki", "pages.json");
  if (!existsSync(wikiCache)) throw new Error(`no wiki pages (${wikiCache}): npm run data downloads them before building`);
  const wiki = await readJson(wikiCache);
  loadWikiAbilities(wiki.pages);

  const index: ChampionIndexEntry[] = [];
  for (const dd of Object.values(ddChamps.data) as any[]) {
    const bin = await readJson(join(raw, "champions", `${dd.id.toLowerCase()}.bin.json`));
    const champ = buildChampion(dd, bin);
    await writeFile(join(outDir, "champions", `${champ.id}.json`), JSON.stringify(champ));
    index.push({
      id: champ.id,
      key: champ.key,
      name: champ.name,
      title: champ.title,
      tags: champ.tags,
      icon: champ.icon,
      attackType: champ.attackType,
      adaptive: champ.adaptive,
      resource: champ.stats.resource,
    });
  }
  index.sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(join(outDir, "champions.json"), JSON.stringify(index));

  const items = buildItems(await readJson(join(raw, "dd_item.json")), await readJson(join(raw, "items.bin.json")));
  await writeFile(join(outDir, "items.json"), JSON.stringify(items));

  const runes = buildRunes(await readJson(join(raw, "dd_runes.json")), await readJson(join(raw, "perks.bin.json")));
  await writeFile(join(outDir, "runes.json"), JSON.stringify(runes));
  await writeFile(
    join(outDir, "rune-page.json"),
    JSON.stringify(buildRunePage(await readJson(join(raw, "dd_runes.json")), await readJson(join(raw, "perks.bin.json"))), null, 2),
  );

  // Summoner spells (Ignite) live in the shared bin.
  const shared = await readJson(join(raw, "shared.bin.json"));
  const summoners: Record<string, SpellData> = {};
  for (const name of ["SummonerDot"]) {
    const path = `Shared/Spells/${name}`;
    const s = convSpell(path, shared[path]);
    if (s) summoners[name] = s;
  }
  await writeFile(join(outDir, "summoners.json"), JSON.stringify(summoners));
  await writeFile(join(outDir, "wiki-notes.json"), notesDigest(wiki.pages));
  await writeFile(
    join(outDir, "wiki-numbers.json"),
    numbersDigest(
      wiki.pages,
      Object.values(items).map((i) => i.name),
    ),
  );

  await writeFile(
    join(outDir, "meta.json"),
    JSON.stringify({ ...meta, wikiFetchedAt: wiki.fetchedAt, champions: index.length, items: Object.keys(items).length, runes: runes.length }, null, 2),
  );
  await rm(`${finalDir}.old`, { recursive: true, force: true });
  await rename(finalDir, `${finalDir}.old`).catch(() => {});
  await rename(outDir, finalDir);
  await rm(`${finalDir}.old`, { recursive: true, force: true });

  console.log(`patch ${patch}: ${index.length} champions, ${Object.keys(items).length} items, ${runes.length} runes -> ${finalDir}`);
  if (unknownParts.size) console.warn("unknown calculation part types:", Object.fromEntries(unknownParts));
  console.log(`hashed names resolved: ${resolvedHashes}, unresolved: ${unresolvedHashes}`);
}

if (import.meta.main) {
  const patch = process.argv[2] ?? (await newestRaw());
  if (!patch) throw new Error("no game data downloaded; run npm run data");
  await buildData(patch);
}
