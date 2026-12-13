// Validate the behaviour written by hand against the patch's data: what a patch renamed or removed
// fails here, not as a number that quietly became 0.
//
// Champion kits: every expression compiles and evaluates to a finite, non-negative number at several
// levels; referenced game formulas exist; a smoke combo runs without warnings.
//
// Item and rune effects (items.ts, runes.ts): through the audit's probe combos, with its options as
// they are and at their most, an effect reads no value and no calculation its item's or rune's data
// hasn't, and the combos run.
//
// Item groups: each group the data's items are limited to one of has its name (ITEM_GROUPS in
// items.ts), so a group a patch adds isn't passed over unseen.
//
// Usage: node scripts/check-kits.ts [Champion ...] [--all] [--verbose]
//   (default: all curated kits, then the item and rune effects, listing what fails; --all also checks
//   auto-generated kits; with champions named, their kits alone, each with its smoke combo's damage)

import { loadGameData } from "../src/node/load.ts";
import { loadAllKits } from "../src/node/kits.ts";
import { Sim, simulate, maxRanks, type Scenario } from "../src/engine/sim.ts";
import { getKit, curatedChampionIds } from "../src/kits/index.ts";
import { references } from "../src/engine/expr.ts";
import { hasItemModel, ITEM_GROUPS } from "../src/engine/items.ts";
import { hasRuneModel } from "../src/engine/runes.ts";
import type { ChampionKit, CastLockout, ComponentSpec, Expr } from "../src/engine/kit-types.ts";
import type { Slot } from "../src/engine/effects.ts";
import { PROBES, RUNE_PROBE_ITEMS, type Probe } from "./probes.ts";

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const data = loadGameData();
await loadAllKits();

/** The values read that an item's or rune's data hasn't, by "item:<id>" or "rune:<id>". items.ts and
 *  runes.ts take such a value for 0, so the read itself is what's caught: where an object hasn't a
 *  property, its prototype is asked. */
const absent = new Map<string, Set<string>>();
function watch(values: object, owner: string) {
  const seen = new Set<string>();
  absent.set(owner, seen);
  Object.setPrototypeOf(
    values,
    new Proxy(Object.prototype, {
      get(proto, key, self) {
        if (typeof key === "string" && !(key in proto)) seen.add(key);
        return Reflect.get(proto, key, self);
      },
    }),
  );
}
for (const item of Object.values(data.items)) watch(item.dataValues, `item:${item.id}`);
for (const rune of data.runes) watch(rune.values, `rune:${rune.id}`);

const names = args.filter((a) => !a.startsWith("--"));
const ids = names.length
  ? names.map((n) => data.championIndex.find((c) => c.id.toLowerCase() === n.toLowerCase() || c.name.toLowerCase() === n.toLowerCase())?.id ?? n)
  : args.includes("--all")
    ? data.championIndex.map((c) => c.id)
    : curatedChampionIds();

let failures = 0;

/** A castLockout's expressions, keyed ".Q" etc. when per slot. */
function castLockouts(l: CastLockout | undefined): [string, Expr][] {
  if (l === undefined) return [];
  return typeof l === "object" ? Object.entries(l).map(([s, x]) => [`.${s}`, x as Expr]) : [["", l]];
}

/** Every expression in a kit, tagged with the slot whose spell gives it context. */
function* expressions(kit: ChampionKit): Generator<{ where: string; slot: Slot; expr: Expr; amount?: boolean; spell?: string }> {
  const comps = function* (where: string, slot: Slot, cs: ComponentSpec[] | undefined, spell?: string) {
    for (const c of cs ?? []) {
      yield { where: `${where}.${c.id}.amount`, slot, expr: c.amount, amount: true, spell };
      for (const k of ["hits", "maxHits", "interval", "delay", "critMultiplier", "min", "max"] as const)
        if (c[k] !== undefined) yield { where: `${where}.${c.id}.${k}`, slot, expr: c[k]!, spell };
      if (c.travel !== undefined) yield { where: `${where}.${c.id}.travel`, slot, expr: c.travel === true ? "reach / missileSpeed" : c.travel, spell };
    }
  };
  for (const [slot, a] of Object.entries(kit.abilities) as [Slot, any][]) {
    if (!a) continue;
    yield* comps(slot, slot, a.components);
    for (const [vk, v] of Object.entries(a.variants ?? {}) as [string, any][]) {
      // Variants evaluate against their own spell (other forms), like the simulator does.
      const vs = v.spell ?? a.spell;
      yield* comps(`${slot}:${vk}`, slot, v.components, vs);
      for (const vb of (Array.isArray(v.buff) ? v.buff : [v.buff]).filter(Boolean)) {
        if (vb.empowerAttacks) yield* comps(`${slot}:${vk}.buff`, slot, vb.empowerAttacks.components, vs);
        for (const [k, x] of Object.entries(vb.stats ?? {})) yield { where: `${slot}:${vk}.buff.stats.${k}`, slot, expr: x as Expr, spell: vs };
        if (vb.duration !== undefined) yield { where: `${slot}:${vk}.buff.duration`, slot, expr: vb.duration, spell: vs };
      }
      for (const cc of v.cc ?? []) yield { where: `${slot}:${vk}.cc.${cc.kind}`, slot, expr: cc.duration, spell: vs };
      for (const k of ["castTime", "lockout", "attackLockout", "cooldown"] as const)
        if (v[k] !== undefined) yield { where: `${slot}:${vk}.${k}`, slot, expr: v[k], spell: vs };
      for (const [s, x] of castLockouts(v.castLockout)) yield { where: `${slot}:${vk}.castLockout${s}`, slot, expr: x, spell: vs };
      for (const k of ["duration", "delay", "regain"] as const)
        if (v.stealth?.[k] !== undefined) yield { where: `${slot}:${vk}.stealth.${k}`, slot, expr: v.stealth[k], spell: vs };
    }
    for (const b of (Array.isArray(a.buff) ? a.buff : [a.buff]).filter(Boolean)) {
      yield { where: `${slot}.buff.duration`, slot, expr: b.duration };
      for (const [k, v] of Object.entries(b.stats ?? {})) yield { where: `${slot}.buff.stats.${k}`, slot, expr: v as Expr };
      if (b.empowerAttacks) {
        yield { where: `${slot}.buff.empower.count`, slot, expr: b.empowerAttacks.count };
        yield* comps(`${slot}.buff.empower`, slot, b.empowerAttacks.components);
      }
      yield* comps(`${slot}.buff.onHit`, slot, b.onHit);
      if (b.damageAmp !== undefined) yield { where: `${slot}.buff.damageAmp`, slot, expr: b.damageAmp };
    }
    for (const d of [a.debuff].filter(Boolean)) {
      yield { where: `${slot}.debuff.duration`, slot, expr: d.duration };
      for (const k of ["armorReduction", "armorReductionFlat", "mrReduction", "mrReductionFlat", "damageTakenAmp", "maxStacks"])
        if (d[k] !== undefined) yield { where: `${slot}.debuff.${k}`, slot, expr: d[k] };
      if (d.consume) yield* comps(`${slot}.debuff.consume`, slot, d.consume.components);
    }
    for (const cc of a.cc ?? []) yield { where: `${slot}.cc.${cc.kind}`, slot, expr: cc.duration };
    if (a.recastDelay !== undefined) yield { where: `${slot}.recastDelay`, slot, expr: a.recastDelay };
    for (const k of ["castTime", "lockout", "attackLockout", "cooldown", "recastWindow"] as const)
      if (a[k] !== undefined) yield { where: `${slot}.${k}`, slot, expr: a[k] };
    for (const [s, x] of castLockouts(a.castLockout)) yield { where: `${slot}.castLockout${s}`, slot, expr: x };
    for (const k of ["duration", "delay", "regain"] as const)
      if (a.stealth?.[k] !== undefined) yield { where: `${slot}.stealth.${k}`, slot, expr: a.stealth[k] };
  }
  for (const m of kit.marks ?? []) {
    const slot = (m.slot ?? "P") as Slot;
    yield { where: `mark.${m.id}.maxStacks`, slot, expr: m.maxStacks };
    yield { where: `mark.${m.id}.duration`, slot, expr: m.duration };
    if (m.stacksPerHit !== undefined) yield { where: `mark.${m.id}.stacksPerHit`, slot, expr: m.stacksPerHit };
    yield* comps(`mark.${m.id}.onStack`, slot, m.onStack);
    if (m.dot) {
      yield { where: `mark.${m.id}.dot.interval`, slot, expr: m.dot.interval };
      yield* comps(`mark.${m.id}.dot`, slot, m.dot.components);
    }
    if (m.atMax) {
      yield* comps(`mark.${m.id}.atMax`, slot, m.atMax.components);
      if (m.atMax.cooldown !== undefined) yield { where: `mark.${m.id}.atMax.cooldown`, slot, expr: m.atMax.cooldown };
      for (const [k, v] of Object.entries(m.atMax.buff?.stats ?? {})) yield { where: `mark.${m.id}.atMax.buff.${k}`, slot, expr: v as Expr };
    }
  }
  yield* comps("attack.onHit", "P", kit.attack?.onHit);
  if (kit.attack?.everyNth) yield* comps("attack.everyNth", "P", kit.attack.everyNth.components);
  if (kit.attack?.damageMult !== undefined) yield { where: "attack.damageMult", slot: "P", expr: kit.attack.damageMult };
  if (kit.attack?.critMultiplier !== undefined) yield { where: "attack.critMultiplier", slot: "P", expr: kit.attack.critMultiplier };
  for (const [k, v] of Object.entries(kit.buffStacks ?? {})) yield { where: `buffStacks.${k}`, slot: "P", expr: v };
}

for (const id of ids) {
  const champ = data.champions[id];
  if (!champ) {
    console.log(`✗ unknown champion ${id}`);
    failures++;
    continue;
  }
  const kit = getKit(champ);
  const problems: string[] = [];
  const optionKeys = new Set((kit.options ?? []).map((o) => o.key));

  // Static checks: referenced options exist.
  for (const e of expressions(kit)) {
    try {
      for (const p of references(e.expr))
        if (p[0] === "opt" && !optionKeys.has(p[1]) && !p[1].includes(".")) problems.push(`${e.where}: opt.${p[1]} is not declared in kit.options`);
    } catch (err) {
      problems.push(`${e.where}: ${(err as Error).message}`);
    }
  }

  // Evaluate at several levels with a mixed stat profile.
  const table: string[] = [];
  for (const level of [1, 6, 11, 16, 18]) {
    const sim = new Sim(data, { champion: id, level, combo: [], items: ["Rabadon's Deathcap", "B. F. Sword"] });
    for (const e of expressions(kit)) {
      const rank = e.slot === "P" ? undefined : Math.max(1, sim.rankOf(e.slot));
      let v: number;
      try {
        const spell = e.spell ? sim.findSpell(e.spell) : undefined;
        if (e.spell && !spell) throw new Error(`unknown spell ${e.spell}`);
        v = sim.evalExpr(e.expr, { slot: e.slot, rank, ...(spell ? { spell } : {}) });
      } catch (err) {
        problems.push(`L${level} ${e.where}: ${(err as Error).message}`);
        continue;
      }
      if (!Number.isFinite(v)) problems.push(`L${level} ${e.where}: not finite (${v})`);
      else if (e.amount && v < 0) problems.push(`L${level} ${e.where}: negative damage ${v.toFixed(2)}`);
      if (level === 11 && e.amount) table.push(`    ${e.where.padEnd(42)} ${v.toFixed(1)}`);
    }
    // A parameter has its icon (KitOption.icon), an ability's or a spell's the champion has, or its item.
    for (const o of kit.options ?? []) {
      try {
        if (!o.icon && !o.item) problems.push(`option ${o.key}: no icon (the ability it's a parameter of)`);
        else if (o.icon && !sim.optionMark(o)?.icon) problems.push(`option ${o.key}: no icon "${o.icon}"`);
      } catch (err) {
        problems.push(`option ${o.key}: icon "${o.icon}": ${(err as Error).message}`);
      }
    }
    for (const w of sim.warnings) problems.push(`L${level}: ${w}`);
  }

  // Smoke combo: every ability once, two attacks.
  const max = maxRanks(champ);
  const r = simulate(data, {
    champion: id,
    level: 18,
    ranks: { Q: max.Q, W: max.W, E: max.E, R: max.R },
    combo: "Q W E R AA AA",
    target: { maxHp: 3000, armor: 100, mr: 80 },
  });
  for (const w of r.warnings) problems.push(`smoke: ${w}`);
  if (!(r.totalDamage > 0)) problems.push("smoke: combo dealt no damage");

  const uniq = [...new Set(problems)];
  if (uniq.length) failures++;
  if (uniq.length || names.length || verbose)
    console.log(`${uniq.length ? "✗" : "✓"} ${id} (${kit.status})  smoke combo L18 vs 3000/100/80: ${r.totalDamage.toFixed(0)} dmg`);
  for (const p of uniq.slice(0, 20)) console.log(`    ! ${p}`);
  if (verbose) console.log(table.join("\n"));
}

console.log(`${ids.length - failures}/${ids.length} kits OK`);

// ---------------------------------------------------------------- item and rune effects

/** What an effect doesn't find in the data, over the probes: its options as they are, then each at its most. */
function effectProblems(owner: string, scenario: (p: Probe) => Scenario): string[] {
  const problems: string[] = [];
  const own = new Sim(data, { ...scenario(PROBES[0]), combo: [] }).effects.filter((e) => e.source !== "kit");
  const most = Object.fromEntries(own.flatMap((e) => e.options ?? []).map((o) => [o.key, o.max ?? Math.max(1, o.default)]));
  const active = own.find((e) => e.id === owner && e.active);
  for (const p of PROBES) {
    for (const options of [{}, most]) {
      const sc = scenario(p);
      for (const combo of active && p === PROBES[0] ? [sc.combo, `${owner} AA AA Q`] : [sc.combo]) {
        try {
          const r = simulate(data, { ...sc, combo, options: { ...p.options, ...options } });
          for (const w of r.warnings) if (w.startsWith("missing ")) problems.push(w);
        } catch (err) {
          problems.push(`${p.key}: ${(err as Error).message}`);
        }
      }
    }
  }
  for (const name of absent.get(owner) ?? []) problems.push(`missing data value ${name}`);
  return [...new Set(problems)];
}

if (!names.length) {
  const effects: [name: string, owner: string, scenario: (p: Probe) => Scenario][] = [
    ...Object.values(data.items)
      .filter((i) => hasItemModel(i.id))
      .map((i): (typeof effects)[number] => [
        i.name,
        `item:${i.id}`,
        (p) => ({ champion: p.champion, level: 18, items: [i.id], combo: p.combo, target: p.target }),
      ]),
    ...data.runes
      .filter((r) => hasRuneModel(r.id))
      .map((r): (typeof effects)[number] => [
        r.name,
        `rune:${r.id}`,
        (p) => ({ champion: p.champion, level: 18, items: RUNE_PROBE_ITEMS, runes: [r.id], combo: p.combo, target: p.target }),
      ]),
  ];
  let failed = 0;
  for (const [name, owner, scenario] of effects) {
    const problems = effectProblems(owner, scenario);
    if (problems.length) failed++;
    if (problems.length || verbose) console.log(`${problems.length ? "✗" : "✓"} ${name} (${owner})`);
    for (const p of problems) console.log(`    ! ${p}`);
  }
  console.log(`${effects.length - failed}/${effects.length} item and rune effects OK`);
  failures += failed;

  const groups = new Map<string, Set<string>>();
  for (const item of Object.values(data.items)) for (const g of item.groups) groups.set(g, (groups.get(g) ?? new Set()).add(item.name));
  const unknown = [...groups].filter(([g]) => !(g in ITEM_GROUPS));
  for (const [g, items] of unknown) console.log(`✗ item group ${g} (${[...items].join(", ")})\n    ! has no name in ITEM_GROUPS (items.ts)`);
  const gone = Object.keys(ITEM_GROUPS).filter((g) => !groups.has(g));
  for (const g of gone) console.log(`✗ item group ${g} (${ITEM_GROUPS[g]})\n    ! in ITEM_GROUPS (items.ts), but no two items of the data share it`);
  console.log(`${groups.size - unknown.length}/${groups.size + gone.length} item groups OK`);
  failures += unknown.length + gone.length;
}

process.exit(failures ? 1 : 0);
