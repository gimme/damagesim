// Item value: what each legendary or pair of boots would add to the current build (each component too,
// with its setting), or the best sets of several to buy together (item-sets.tsx), in damage or in
// damage per second, ranked by it per gold or in all, as a list or a gold-vs-damage map. Recomputed
// live as the build changes, in the ranking worker (ranking.ts), a ranking had before there at once.
// An item is ranked with its active cast, in the combo or not (ActiveUse): its card says where, and
// bought here, its step goes there. Not with the actives setting off: an active counts only where the
// combo has its step. An item's icon, in its row or in a set's, leaves it out of the ranking.

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { DATA } from "../data.ts";
import { BootsGlyph, Icon, ItemIcon, sourceMark } from "./icons.tsx";
import { ItemTip, useHoverCard } from "./hover.tsx";
import { useItemSlots } from "./drag.tsx";
import { Card, Chevron, fmt } from "./common.tsx";
import { GoldScatter, useTooltip, type GoldPoint } from "./charts.tsx";
import { CountPicker, Excluded, SetItems, setKey, setList, setName } from "./item-sets.tsx";
import { activePlace, componentCandidates, defaultCandidates, withActiveSteps, type ActiveUse, type GainMetric, type ItemSet } from "../../engine/analysis.ts";
import { formatCombo, parseCombo } from "../../engine/combo.ts";
import type { Scenario, Sim } from "../../engine/sim.ts";
import { buildItems, room, setPool, settled, type Set, type UIState } from "../state.ts";
import { useRanking, type ItemRanking, type RunProgress } from "../ranking.ts";
import { BOOTS_SLOT, buyItem, buyItems, isBoots, slotFits, withItems } from "../slots.ts";

/** In DPS, what the duration of a row's build adds or takes away beside the base's: the seconds it's
 *  longer by (shorter: negative), and the DPS that's worth (perSecond). */
type Timed = { time?: { seconds: number; dps: number } };
type Row = ItemRanking["items"][number] & Timed;
type Sets = ItemSet & Timed;
/** A row of the list: an item, or a set of items. */
type Entry = Row | Sets;
/** Ranked by what's gained per gold, or in all. */
type By = "perGold" | "total";

/** What the card's numbers are of, and how many decimals they show per gold: DPS is a few times
 *  smaller than damage, and a long combo's too small to tell items apart in whole numbers. */
const METRICS = {
  damage: { name: "damage", label: "Damage", decimals: 0 },
  dps: { name: "DPS", label: "DPS", decimals: 1 },
} as const satisfies Record<GainMetric, unknown>;

const isSet = (r: Entry): r is Sets => "items" in r;
/** A row's own hits, named by their item. */
const hitsOf = (r: Entry) => (isSet(r) ? r.itemHits : r.itemHits.map((h) => ({ ...h, source: `item:${r.id}` })));
/** The actives a row is ranked with, which the combo has no steps for (ActiveUse). */
const usesOf = (r: Entry): ActiveUse[] => (isSet(r) ? (r.actives ?? []) : r.active ? [r.active] : []);

/** How many steps a combo has; none for one that doesn't read. */
function stepCount(combo: Scenario["combo"]): number {
  try {
    return (typeof combo === "string" ? parseCombo(combo) : combo).length;
  } catch {
    return 0;
  }
}

/** The state with the steps of actives in its combo, where they were ranked (withActiveSteps). */
function withActives(s: UIState, uses: ActiveUse[]): UIState {
  if (!uses.length) return s;
  try {
    const steps = parseCombo(s.combo);
    const next = withActiveSteps(DATA, steps, uses);
    return next === steps ? s : { ...s, combo: formatCombo(next) };
  } catch {
    return s;
  }
}

/** What's ranked: the legendaries and boots, which sets are of, with what a legendary turns into
 *  (Muramana), and every component with its setting. */
const DEFAULT_IDS = defaultCandidates(DATA).map((i) => i.id);
const COMPONENT_IDS = componentCandidates(DATA).map((i) => i.id);
const BOOTS_IDS = DEFAULT_IDS.filter(isBoots);
const NO_IDS: number[] = [];
/** Whether a search for sets is for sets of as many items as another: its result stands in for that one's. */
const sameSize = (was: { size: number }, now: { size: number }) => was.size === now.size;
const SHOWN = 8;
/** How far ahead of the next best an item has to be, per gold, to stand out. */
const STANDOUT = 1.15;
/** Whether a number shows as 0, to d decimals. */
const nil = (v: number, d = 0) => Math.abs(v) < 0.5 / 10 ** d;
/** A gain: + or −, and no sign for one that shows as 0. */
const signed = (v: number) => (nil(v) ? "0" : `${v > 0 ? "+" : "−"}${fmt(Math.abs(v))}`);
/** Per gold: − for a loss, as a gain has it. */
const perGold = (v: number, d = 0) => `${v < 0 && !nil(v, d) ? "−" : ""}${fmt(Math.abs(v), d)}`;

/** A duration as DPS has it: a second, where there's none (SimResult.dps). */
const seconds = (r: { duration: number }) => r.duration || 1;

/**
 * A row in DPS: its gain, and each part of it over its build's duration (to the last cast, or with
 * the Duration setting off to the last damage), with `time`: what that duration adds itself, the
 * damage of the build without the items dealt in it rather than in its own (attacks sooner with Yun
 * Tal Wildarrows' attack speed, casts with ability haste), or takes away, where it's longer: to the
 * last damage, with the items' damage lasting longer (a burn's last tick, a hit on its way), which to
 * the last cast it doesn't. The parts and it add up to the gain, as the parts do for damage. None
 * where the two durations show the same: the difference is their rounding's.
 */
function perSecond<R extends Entry>(r: R, base: { duration: number }): R {
  const per = 1 / seconds(r);
  // Each hit named that shows as any DPS, as those that show as any damage are.
  const each = <H extends { damage: number }>(hits: H[]) => hits.map((h) => ({ ...h, damage: h.damage * per })).filter((h) => !nil(h.damage));
  const longer = seconds(r) - seconds(base);
  return {
    ...r,
    gain: r.dpsGain,
    gainPerGold: r.dpsGainPerGold,
    baseDamage: r.baseDamage * per,
    itemDamage: r.itemDamage * per,
    itemHits: each(r.itemHits),
    procDamage: r.procDamage * per,
    procs: each(r.procs),
    lostDamage: r.lostDamage * per,
    lost: each(r.lost),
    time: { seconds: longer, dps: longer ? r.dpsGain - r.gain * per : 0 },
  } as R;
}

/** The parts of an item's bar: base, what it adds to your other damage (its stats, Rabadon's-style
 *  multipliers); effect, the damage it deals itself (its procs, burns); procs, the hits of your other
 *  damage that land only with it (Electrocute it procs, an execute it brings the target into range of);
 *  faster, in DPS, your other damage dealt in less time (its attack speed, its ability haste); lost,
 *  what it takes away from your other damage (a proc it makes land later, adaptive force turning AD)
 *  and, in DPS, by making the duration longer (its damage lasting longer, where the duration ends
 *  with the last damage), struck out from the item's number to what it adds: past 0 where it's more. */
const PARTS = ["base", "effect", "procs", "faster", "lost"] as const;
type Part = (typeof PARTS)[number];

/** How much shorter or longer a duration is: to the hundredth of a second, as durations show, or to
 *  the thousandth where that would show none (Lich Bane's attack, a moment sooner). */
const stretch = (s: number) => `${Math.abs(s).toFixed(Math.abs(s) < 0.005 ? 3 : 2)}s`;

/** What a shorter duration adds to a row's DPS, and what a longer one takes away. */
const faster = (r: Entry) => Math.max(0, r.time?.dps ?? 0);
const slower = (r: Entry) => Math.max(0, -(r.time?.dps ?? 0));

/** A row's bar: a segment per entry of its card, the base, each of the items' hits, each proc and the
 *  time saved, largest first within each part; a negligible one is left out. */
function segments(r: Entry): { part: Part; key: string; damage: number }[] {
  return [
    { part: "base" as const, key: "base", damage: r.baseDamage },
    ...hitsOf(r).map((h) => ({ part: "effect" as const, key: `effect|${h.source}|${h.name}`, damage: h.damage })),
    ...r.procs.map((p) => ({ part: "procs" as const, key: `procs|${p.source}|${p.name}`, damage: p.damage })),
    { part: "faster" as const, key: "faster", damage: faster(r) },
  ].filter((s) => s.damage > 0.5);
}

/** What the bar's segments add up to, before what the items take away. */
const added = (r: Entry) => r.baseDamage + r.itemDamage + r.procDamage + faster(r);
/** What the items take away, the bar's struck part: none, where it rounds to nothing. */
const taken = (r: Entry) => (slower(r) - r.lostDamage >= 0.5 ? slower(r) - r.lostDamage : 0);
const loses = (r: Entry) => taken(r) > 0;
/** The bar's solid part: what the items add, less what they take away. */
const kept = (r: Entry) => Math.max(0, added(r) - taken(r));
/** The segments drawn: none where nothing's kept. */
const drawnSegments = (r: Entry) => (kept(r) >= 0.5 ? segments(r) : []);
/** Where a bar starts and ends, 0 the zero line: the solid part from 0 to what the items keep, then the
 *  struck part to what they add; where they take away more than that, struck from the loss to it. */
function span(r: Entry): [number, number] {
  const net = added(r) - taken(r);
  if (net <= -0.5) return [net, added(r)];
  return [0, (drawnSegments(r).length ? kept(r) : 0) + taken(r)];
}

const Swatch = ({ part, gap }: { part: Part; gap?: boolean }) => <span className={`swatch iv-${part}`} style={gap ? { marginRight: 6 } : undefined} />;

/**
 * The items far more gold-efficient than the rest: the best one, or the best two, when they're 15%
 * or more ahead of the next best per gold. About 2 rankings in 5 have one. Only items whose damage
 * per gold shows as more than 0 (to `decimals`) count: being ahead of a pair of boots that adds nothing
 * isn't standing out.
 */
function standouts(rows: Row[], decimals: number): ReadonlySet<number> {
  const v = rows.filter((r) => r.gainPerGold > 0 && !nil(r.gainPerGold, decimals)).sort((a, b) => b.gainPerGold - a.gainPerGold);
  for (let k = 0; k < 2 && k + 1 < v.length; k++) {
    if (v[k].gainPerGold >= STANDOUT * v[k + 1].gainPerGold) return new Set(v.slice(0, k + 1).map((r) => r.id));
  }
  return new Set();
}

export function ItemValueCard({ state, set, scenario, sim }: { state: UIState; set: Set; scenario: Scenario; sim: Sim | null }) {
  // What an item's value is: the damage it adds, or the damage per second (state.metric, so in the
  // address: a link to a ranking in DPS opens in DPS). Either way ranked per gold first; its order and
  // its view are the card's own.
  const { metric } = state;
  const setMetric = (m: GainMetric) => set((s) => ({ ...s, metric: m }));
  const [by, setBy] = useState<By>("perGold");
  const [view, setView] = useState<"list" | "map">("list");
  const [showAll, setShowAll] = useState(false);
  // How many items to rank together, the build's (state.next, so in the address), never more than its
  // empty slots and its items to upgrade (Serrated Dirk, Boots), which sets of more than one fill or
  // are bought in place of: items bought, by any route, take it down by as many (withItems), and undo
  // brings it back. Sets are for those, so more than one picks no item to replace.
  const count = state.next;
  const setCount = (n: number) => set((s) => ({ ...s, next: n, replace: n > 1 ? null : s.replace }));
  // What's ranked: what could take the place of the build's item picked (state.replace, so in the
  // address; it follows its item moved, and sold or bought over, nothing is picked: withItems), or the
  // next item, for an empty slot: the one clicked, else the first; a full build's in place of its last
  // item, the boots slot's aside. The empty slot clicked is the card's own, not the build's (empty
  // slots are alike but for where the item lands), and for the next change to the build's items, any
  // (a buy, here or in Items, a sale, a move, an undo, another build), after which it's the first.
  const [emptySlot, setEmptySlot] = useState<number | null>(null);
  useLayoutEffect(() => setEmptySlot(null), [state.items]);
  const picked = state.replace != null ? state.items.indexOf(state.replace) : -1;
  const firstEmpty = state.items.findIndex((x) => x == null);
  const slot = picked >= 0 ? picked : (emptySlot ?? (firstEmpty >= 0 ? firstEmpty : Math.min(state.items.length, BOOTS_SLOT) - 1));
  const current = count === 1 ? state.items[slot] : null;
  const bootsSlot = state.items.length > BOOTS_SLOT;
  const forBoots = bootsSlot && slot === BOOTS_SLOT && count === 1;

  // What can be bought: the tier of boots the tier 3 boots setting has, and the components only with
  // theirs. Sets are of those not excluded. One item's ranking has every one, and its list leaves out
  // those excluded and those the slot doesn't take: the ranking is of the build without the slot's
  // item and of nothing else, so an item excluded or put back, another empty slot clicked, or the
  // item ranked in place of sold (the same build without it) shows at once, with nothing to simulate.
  const offer = useMemo(() => setPool(DATA, { ...state, excluded: NO_IDS }), [state.champion, state.settings.questBoots]);
  const pool = useMemo(() => offer.filter((id) => !state.excluded.includes(id)), [offer, state.excluded]);
  const components = state.settings.components ? COMPONENT_IDS : NO_IDS;
  // An item's active goes where it adds the most damage, or the most DPS (a Hydra's reset, the attack
  // after it sooner): a ranking for each, both kept current, so the switch between them doesn't wait.
  // With the actives setting off there's none to place: one ranking has both of every candidate.
  const { actives } = state.settings;
  const itemsJobs = useMemo(() => {
    if (count > 1) return { damage: null, dps: null, held: null };
    // An empty slot ranks what to buy next, as the shop places it: a pair of boots in the boots slot, an
    // upgrade in place of what it's built from. In place of an item, what to buy without it, an
    // upgrade of another of the build's items in that one's place too; and the item itself, as it is
    // in the build (held), excluded or not: a ranking of its own, of the one item, the same for
    // damage and for DPS (it's as the combo has it, its active not placed).
    const base: Scenario = { ...scenario, items: buildItems(state.items.map((x, i) => (i === slot ? null : x))) };
    const job = { kind: "items" as const, base, candidates: [...offer, ...components] };
    return {
      ...(actives ? { damage: { ...job, metric: "damage" as const }, dps: { ...job, metric: "dps" as const } } : { damage: { ...job, actives }, dps: null }),
      held: current != null ? { kind: "items" as const, base, candidates: [current], held: current } : null,
    };
  }, [scenario, state.items, slot, current, offer, components, count, actives]);
  // Sets fill the build's empty slots, a pair of boots the boots slot, and an item built from one of the
  // build's takes its place (Youmuu's Ghostblade, the Dirk's); of legendaries and boots, components or not.
  // Searched for by the card's metric: the best sets by DPS aren't among the best by damage. One item's
  // ranking has both of every candidate.
  const setsJob = useMemo(
    () => (count > 1 ? { kind: "sets" as const, base: scenario, size: count, slots: state.items.length, candidates: pool, metric, actives } : null),
    [scenario, state.items.length, pool, count, metric, actives],
  );
  const most = useMemo(() => room(DATA, state), [state.champion, state.items, state.settings.questBoots, state.excluded]);

  // Simulated in the worker, a moment after the job last changed, so typing in the combo box doesn't
  // start a ranking on every key. ~120 simulations for the next item (~180 with the components) and a
  // combo's steps more for each active to place, some 800 to 7,000 for a set. A ranking had before
  // (another count of items, another slot, another build's tab, and back) is there at once (useRanking).
  const itemsBy = { damage: useRanking(itemsJobs.damage, 250), dps: useRanking(itemsJobs.dps, 250) };
  const items = itemsBy[actives ? metric : "damage"];
  const held = useRanking(itemsJobs.held, 250);
  // Until a ranking is ready the last one stays on screen, dimmed: one item's for one item's, the
  // build's own item's row with the rest once both are ready; sets only for sets of as many, as sets
  // of 4 say nothing of the sets of 2 awaited. Else the list's skeleton (Skeleton).
  const sets = useRanking(setsJob, 250, sameSize);
  const ranked =
    count > 1
      ? sets
      : { result: items.result, stale: items.stale || (current != null && held.stale), error: items.error ?? (current != null ? held.error : undefined) };

  const ranking = items.result;
  const own = current != null ? held.result?.items.find((r) => r.id === current) : undefined;
  const { name: unit, decimals } = METRICS[metric];
  /** A ranking's rows in the card's metric, as the list and the map show them. */
  const inMetric = <R extends Entry>(rows: R[], base: { duration: number }) => (metric === "dps" ? rows.map((r) => perSecond(r, base)) : rows);
  const rows = useMemo(() => {
    // The items that add damage, or DPS, of those the slot takes: an empty one any, as the shop places
    // them; in place of an item, what could go in its slot (with the boots slot, boots in it and the
    // rest in the others); for the boots slot, every pair that could go there, whatever it adds, as
    // it holds boots or nothing. And the build's own item, as it is in the build.
    const fits = (id: number) => (current == null && !forBoots) || slotFits(state.items, slot, id);
    const all = [...(ranking?.items ?? []).filter((r) => r.id !== current), ...(own ? [own] : [])];
    const useful = inMetric<Row>(all, ranking?.base ?? { duration: 0 }).filter(
      (r) => r.id === current || (fits(r.id) && (forBoots || r.gain > 0.5) && !state.excluded.includes(r.id)),
    );
    useful.sort((a, b) => (by === "perGold" ? b.gainPerGold - a.gainPerGold : b.gain - a.gain));
    return useful;
  }, [ranking, own, metric, by, current, forBoots, slot, state.items, state.excluded]);
  const lead = useMemo(() => standouts(rows, decimals), [rows, decimals]);
  // A set with an item just excluded goes at once, before the ranking without it is ready.
  const setRows = useMemo(() => {
    const kept = (sets.result?.sets ?? []).filter((s) => !s.items.some((x) => state.excluded.includes(x.id)));
    return inMetric<Sets>(kept, sets.result?.base ?? { duration: 0 }).sort((a, b) => (by === "perGold" ? b.gainPerGold - a.gainPerGold : b.gain - a.gain));
  }, [sets.result, metric, by, state.excluded]);
  const shown: Entry[] = count > 1 ? setRows : rows;
  // The last ranking stands in only with rows to show.
  const listed = ranked.result != null && (!ranked.stale || shown.length > 0);
  // Where nothing's ranked, why (Nothing). No set of this many items: how many the largest sets found
  // have, and whether the boots slot is why: empty, it takes only a pair of boots, which a set of more
  // items than fit without one has, and none adds anything to the best sets of one fewer.
  const largest = count > 1 ? Math.min(sets.result?.most ?? 0, count - 1) : 0;
  const pairless = useMemo(
    () => room(DATA, { ...state, excluded: [...state.excluded, ...BOOTS_IDS] }) - (bootsSlot && state.items[BOOTS_SLOT] == null ? 1 : 0),
    [state.champion, state.items, state.settings.questBoots, state.excluded, bootsSlot],
  );
  const forPair = bootsSlot && state.items[BOOTS_SLOT] == null && count > pairless && largest === count - 1;

  // An item bought here comes as it's ranked, its active cast: its step goes in the combo, where it was
  // placed. By any route: a click on its row, its set's, or a drag from one to a slot.
  const uses = useMemo(() => new Map(shown.flatMap(usesOf).map((u) => [u.id, u])), [shown]);
  const bought = (s: UIState, items: (number | null)[]) =>
    withActives(
      withItems(s, items),
      items.flatMap((id) => (id != null && !s.items.includes(id) && uses.get(id)) || []),
    );
  // In place of an item, bought for the build without it, as it's ranked: an upgrade of another of the
  // build's items takes that one's place, and the item's slot is left empty.
  const pick = (id: number) => set((s) => bought(s, buyItem(current != null ? s.items.map((x, k) => (k === slot ? null : x)) : s.items, slot, id)));
  const buySet = (s: ItemSet) =>
    set((st) =>
      bought(
        st,
        buyItems(
          st.items,
          s.items.map((x) => x.id),
        ),
      ),
    );
  const buy = (r: Entry) => (isSet(r) ? buySet(r) : pick(r.id));
  // An item excluded can take the count down, where a set needs it to be bought in place of one of the build's (settled).
  const exclude = (id: number) => set((s) => (s.excluded.includes(id) ? s : settled(DATA, { ...s, excluded: [...s.excluded, id] })));
  // Those excluded, the components among them while they're ranked.
  const excluded = state.settings.components ? state.excluded : state.excluded.filter((id) => !COMPONENT_IDS.includes(id));

  // How many steps the combo has, for where an active's goes among them.
  const steps = useMemo(() => stepCount(scenario.combo), [scenario.combo]);

  const hover = useHoverCard();
  const slots = useItemSlots(state.items, (fn) => set((s) => bought(s, fn(s.items))), { onPick: hover.hide, onSell: hover.hide });
  // A row's item, or a set's, dragged onto a slot is bought there alone; with a mouse or a pen, as a
  // finger on a row scrolls the list or opens its card.
  const dragOut = (id: number) => {
    const own = slots.source(id);
    return { ...own, onPointerDown: (e: PointerEvent<HTMLElement>) => e.pointerType !== "touch" && own.onPointerDown(e) };
  };

  const slotLabel = (r: Row) => {
    // The item ranked in place of, and the build's items the row's is built from.
    const gone = [...(current != null ? [DATA.items[current]?.name] : []), ...(r.replaces ?? []).map((x) => x.item)];
    return gone.length ? `in place of ${gone.join(" and ")}` : bootsSlot && isBoots(r.id) ? "in the boots slot" : `in slot ${slot + 1}`;
  };
  const buyLabel = (r: Entry) =>
    (isSet(r) ? `Buy ${setList(r)}${r.replaces ? `, in place of ${r.replaces.map((x) => x.item).join(" and ")}` : ""}` : `Buy ${r.item} ${slotLabel(r)}`) +
    usesOf(r)
      .map((u) => `, with ${cast(u, steps)}`)
      .join("");

  return (
    <Card
      title="Item value"
      right={
        <div className="row">
          <div className="segmented small" role="group" aria-label="Value in">
            {(["damage", "dps"] as const).map((m) => (
              <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>
                {METRICS[m].label}
              </button>
            ))}
          </div>
          <div className="segmented small" role="group" aria-label="View">
            <button aria-pressed={view === "list"} onClick={() => setView("list")}>
              List
            </button>
            <button aria-pressed={view === "map"} onClick={() => setView("map")}>
              Gold map
            </button>
          </div>
        </div>
      }
    >
      {/* The slot being ranked, picked from the build's slots, which are also the build's inventory:
          an item is dragged to another slot, and sold with its ✕. A set fills the empty ones, an item
          of it built from one of the build's in that one's place; a slot picked then ranks one item for it. */}
      <div className="iv-for">
        <div
          className="slots compact"
          ref={slots.box}
          role="group"
          aria-label="Slot to rank items for"
          style={{ "--slots": state.items.length } as CSSProperties}
        >
          {state.items.map((id, i) => {
            const name = id != null ? DATA.items[id]?.name : null;
            const ranks = count === 1 && i === slot;
            const foot = ranks ? undefined : "Click to rank what could take its place.";
            const pickSlot = () => {
              if (id == null) setEmptySlot(i);
              set((s) => ({ ...s, replace: id, next: 1 }));
            };
            return (
              <div
                key={i}
                aria-pressed={ranks}
                aria-label={
                  bootsSlot && i === BOOTS_SLOT
                    ? name
                      ? `In place of ${name}, in the boots slot. Delete sells it.`
                      : "Boots slot"
                    : name
                      ? `In place of ${name}. Arrow keys move it, Delete sells it.`
                      : `Next item, in slot ${i + 1}`
                }
                title={id == null && !ranks ? `Rank ${bootsSlot && i === BOOTS_SLOT ? "boots" : "items"} for this slot` : undefined}
                {...slots.slot(i, {
                  ...(id != null ? hover.bind(<ItemTip id={id} sim={sim} foot={foot} />) : {}),
                  onClick: pickSlot,
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                    e.preventDefault();
                    pickSlot();
                  },
                })}
              >
                {id != null ? <ItemIcon id={id} /> : bootsSlot && i === BOOTS_SLOT ? <BootsGlyph /> : "+"}
                {slots.remove(i)}
              </div>
            );
          })}
          {slots.incoming}
          {slots.vacated}
        </div>
        <div className="iv-caption small secondary">
          {count > 1 ? (
            `Next ${count} items`
          ) : current != null ? (
            <>
              In place of <strong>{DATA.items[current]?.name}</strong>
            </>
          ) : forBoots ? (
            "Boots"
          ) : (
            "Next item"
          )}
        </div>
        <CountPicker count={count} slots={state.items.length} room={most} onChange={setCount} />
      </div>
      {excluded.length > 0 && (
        <Excluded
          ids={excluded}
          onInclude={(id) => set((s) => ({ ...s, excluded: s.excluded.filter((x) => x !== id) }))}
          onClear={() => {
            hover.hide();
            set((s) => ({ ...s, excluded: [] }));
          }}
          bind={(id) => hover.bind(<ItemTip id={id} sim={sim} foot="Click to put it back in the ranking." />)}
        />
      )}
      {hover.node}
      {ranked.error && <div className="notice warn small">{ranked.error}</div>}
      <div className="iv-results">
        {count > 1 && <Progress since={sets.since} progress={sets.progress} />}
        {!listed && (ranked.stale || !ranked.error) && <Skeleton count={count} by={by} view={view} />}
        {listed && (
          <div className="iv-body" style={{ opacity: ranked.stale ? 0.55 : 1 }} aria-busy={ranked.stale}>
            {!shown.length ? (
              <Nothing count={count} largest={largest} forPair={forPair} forBoots={forBoots} unit={unit} onCount={setCount} />
            ) : view === "list" ? (
              <RankList
                rows={shown}
                shown={SHOWN}
                expanded={showAll}
                onExpand={setShowAll}
                metric={metric}
                by={by}
                setBy={setBy}
                current={current}
                lead={lead}
                buyLabel={buyLabel}
                onBuy={buy}
                onExclude={exclude}
                dragOut={dragOut}
                dragging={slots.bringing}
                sim={sim}
                champion={state.champion}
                steps={steps}
              />
            ) : (
              <GoldScatter
                unit={METRICS[metric].name}
                points={shown.map((r, k): GoldPoint =>
                  isSet(r)
                    ? { id: k, label: setName(r), gold: r.gold, gain: r.gain, perGold: r.gainPerGold }
                    : {
                        id: r.id,
                        label: r.item,
                        gold: r.gold,
                        gain: r.gain,
                        perGold: r.gainPerGold,
                        highlight: r.id === current,
                        standout: lead.has(r.id),
                      },
                )}
                tip={(p, touch) => {
                  const r = count > 1 ? setRows[p.id] : rows.find((x) => x.id === p.id)!;
                  const mine = !isSet(r) && r.id === current;
                  return (
                    <RowTip
                      row={r}
                      metric={metric}
                      current={current}
                      champion={state.champion}
                      steps={steps}
                      view="map"
                      action={mine || touch ? undefined : buyHint(r)}
                    />
                  );
                }}
                onPick={(p) => buy(count > 1 ? setRows[p.id] : rows.find((x) => x.id === p.id)!)}
              />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/** How wide a skeleton's rows have their names and their bars, in percent: a ranking's look, longest first. */
const BONES = [
  [62, 100],
  [78, 86],
  [54, 77],
  [70, 71],
  [58, 62],
  [82, 55],
  [50, 51],
  [66, 44],
];

/**
 * In place of the list while a ranking is awaited with none to stand in for it (the first on a page,
 * or sets of another size than the last): the list's outline, as many rows as it shows at first, an
 * icon for each item of a set, laid out as the list is, so nothing moves when it comes; for the map,
 * its room. Pulsing, but with reduced motion.
 */
function Skeleton({ count, by, view }: { count: number; by: By; view: "list" | "map" }) {
  const bone = (className: string, width?: number) => <span className={`iv-bone ${className}`} style={width ? { width: `${width}%` } : undefined} />;
  return (
    <div className="iv-list iv-skeleton" role="status" aria-busy aria-label="Simulating">
      {view === "map" ? (
        <div className="iv-bone iv-bone-map" />
      ) : (
        <div className="iv-grid" aria-hidden>
          <div className="iv-row iv-head">
            <span className="iv-item" />
            <span className="iv-track">&nbsp;</span>
            <span className="iv-pg" />
            <span className="iv-dmg" />
            <span className="iv-swap" />
          </div>
          {count > 1 ? setSizer(count) : SIZER}
          {BONES.map(([name, bar], k) => (
            <div key={k} className="iv-row">
              <span className="iv-item">
                {count > 1 ? (
                  <span className="iv-set">
                    {Array.from({ length: count }, (_, i) => (
                      <span key={i} className="iv-set-item">
                        {bone("icon sm")}
                      </span>
                    ))}
                  </span>
                ) : (
                  <>
                    {bone("icon sm")}
                    {bone("iv-name", name)}
                  </>
                )}
              </span>
              <span className="iv-track">{bone("iv-bars", bar)}</span>
              <span className={`iv-pg ${by === "perGold" ? "on" : ""}`}>{bone("iv-bone-num")}</span>
              <span className={`iv-dmg ${by === "total" ? "on" : ""}`}>{bone("iv-bone-num")}</span>
            </div>
          ))}
          {/* Show more's room: most rankings have more rows than show at first */}
          <div className="iv-more-row" style={{ visibility: "hidden" }}>
            <div className="iv-more">
              <span>Show more</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * In place of a list with nothing to list: that nothing adds any, or for sets that there's none of
 * as many items in which each adds, why where the boots slot is why (`forPair`: its pair of boots is
 * the one that adds nothing), and a button that ranks sets of as many as the largest found have.
 */
function Nothing({
  count,
  largest,
  forPair,
  forBoots,
  unit,
  onCount,
}: {
  count: number;
  largest: number;
  forPair: boolean;
  forBoots: boolean;
  unit: string;
  onCount: (n: number) => void;
}) {
  return (
    <div className="iv-none small secondary" role="status">
      {forBoots
        ? "Every pair of boots is left out of the ranking."
        : !largest
          ? `No item adds any ${unit} here.`
          : `No set of ${count} items in which each adds ${unit}: ${
              forPair
                ? `the boots slot takes only a pair of boots, and none adds any ${largest > 1 ? `to the best sets of ${largest}` : "with the best item"}.`
                : `the largest ${largest > 1 ? `are of ${largest}` : "is of one"}.`
            }`}
      {largest > 0 && (
        <button type="button" className="iv-clear" onClick={() => onCount(largest)}>
          Rank {largest === 1 ? "one item" : `${largest} items`}
        </button>
      )}
    </div>
  );
}

/** How long a search's progress is heard before its time left is judged, and how long that must be for its progress to show. */
const PROGRESS_SAMPLE = 150;
const PROGRESS_WORTH = 1000;

/**
 * How far a search for sets has got, shown only for one that will take a while: once its progress has
 * been heard a moment, its time left is judged by its speed since it was first heard, what's left of
 * its guessed total at that speed as last heard, less the time since, and the bar shows once that's a
 * second or more; a search done sooner never shows one. The speed leaves out the wait for the first
 * word, which on a page just opened is mostly the worker's start (with the first job, sent the game
 * data first): judged from the job's start, every search there looked slow. Drawn each frame, easing
 * toward the progress the worker's messages keep current, never going back (it holds where a guess
 * grows), and faded out as the search finishes; a run in place of another in the same wait (its job
 * changed under way) fills what's left of the bar from where it stood, where it had held until the run
 * caught up. `since` is when the wait for a result began, null once there's one.
 */
function Progress({ since, progress }: { since: number | null; progress: RefObject<RunProgress | null> }) {
  const bar = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  // What the frames share: whether the wait goes on, how full the bar is drawn, whether it's in view,
  // when it began to fade (0: it hasn't), and the run filling it (when it began) and from how full.
  const draw = useRef({ since, at: 0, on: false, fade: 0, run: 0, from: 0 });
  draw.current.since = since;
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const d = draw.current;
    // Another search while the last one's bar fades: it's judged afresh.
    if (since != null && d.on && d.fade) {
      d.on = false;
      setShown(false);
    }
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const running = d.since != null;
      const dt = now - last;
      last = now;
      const p = progress.current;
      if (p && p.start !== d.run) [d.run, d.from] = [p.start, d.on ? d.at : 0];
      const f = p ? d.from + (1 - d.from) * Math.min(1, p.done / p.total) : d.at;
      if (!d.on) {
        if (!running) return;
        const ran = p ? p.at - p.first.at : 0;
        const speed = ran > 0 ? (p!.done - p!.first.done) / ran : 0;
        if (ran >= PROGRESS_SAMPLE && speed > 0 && (p!.total - p!.done) / speed - (now - p!.at) >= PROGRESS_WORTH) {
          [d.on, d.at, d.fade] = [true, 0, 0];
          setShown(true);
        }
      } else {
        // Filling as it fades once the search is done.
        const to = running ? f : 1;
        d.at = Math.max(d.at, still ? to : d.at + (to - d.at) * (1 - Math.exp(-dt / 80)));
        if (!running && !d.fade) d.fade = now;
        const el = bar.current;
        el?.style.setProperty("--at", d.at.toFixed(4));
        el?.setAttribute("aria-valuenow", String(Math.round(d.at * 100)));
        el?.classList.toggle("fading", !!d.fade);
        if (d.fade && now - d.fade >= 200) {
          d.on = false;
          return setShown(false);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [since]);
  if (!shown) return null;
  return (
    <div ref={bar} className="iv-progress" role="progressbar" aria-label="Simulating" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
      <span />
    </div>
  );
}

/** What a click on a row, or a dot on the map, does. */
const buyHint = (r: Entry) => (isSet(r) ? `Click to buy all ${r.items.length}` : "Click to buy");

/** An active a row is ranked with, and where in a combo of `steps` steps ("Lightning Bolt cast first in the combo"): bought with the row, its step goes there. */
const cast = (u: ActiveUse, steps: number) => {
  const place = activePlace(u, steps);
  return `${u.name}${place ? ` cast ${place}` : ""} in the combo`;
};

/** Sizes the item column for every item that can be ranked, listed or not, so the bars stay put as the
 *  list expands and collapses, as the slot or build changes and as the components come and go. */
const SIZER = (
  <div className="iv-row iv-sizer" aria-hidden>
    <span className="iv-item">
      {[...DEFAULT_IDS, ...COMPONENT_IDS].map((id) => (
        <span key={id}>
          <span className="icon sm" />
          <span className="iv-name">{DATA.items[id].name}</span>
        </span>
      ))}
    </span>
  </div>
);

/** Sizes the item column for a set's icons, which take less room than a name. */
const setSizer = (n: number) => (
  <div className="iv-row iv-sizer" aria-hidden>
    <span className="iv-item">
      <span className="iv-set">
        {Array.from({ length: n }, (_, k) => (
          <span key={k} className="iv-set-item">
            <span className="icon sm" />
          </span>
        ))}
      </span>
    </span>
  </div>
);

function RankList({
  rows: all,
  shown,
  expanded,
  onExpand,
  metric,
  by,
  setBy,
  current,
  lead,
  buyLabel,
  onBuy,
  onExclude,
  dragOut,
  dragging,
  sim,
  champion,
  steps,
}: {
  rows: Entry[];
  shown: number;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  metric: GainMetric;
  by: By;
  setBy: (by: By) => void;
  current: number | null;
  lead: ReadonlySet<number>;
  buyLabel: (r: Entry) => string;
  onBuy: (r: Entry) => void;
  onExclude: (id: number) => void;
  dragOut: (id: number) => object;
  dragging: boolean;
  sim: Sim | null;
  champion: string;
  steps: number;
}) {
  const tt = useTooltip();
  const { name: unit, decimals } = METRICS[metric];
  const isCurrent = (r: Entry) => !isSet(r) && r.id === current;
  // Under the top rows, a line with Show more / Show less, then the rest: collapsed, only the current
  // item, when it isn't in the top rows. Rows come and go only under the line, so it stays in place.
  const rank = all.findIndex(isCurrent) + 1;
  const top = all.slice(0, shown);
  const rest = expanded ? all.slice(shown) : rank > shown ? [all[rank - 1]] : [];
  // The legend has the parts the bars listed have.
  const drawn = PARTS.filter((p) => [...top, ...rest].some((r) => (p === "lost" ? loses(r) : drawnSegments(r).some((s) => s.part === p))));
  const hidden = all.length - shown - (rank > shown ? 1 : 0);
  // A bar's solid part ends at its number, per gold or in all, its segments scaled down to it from what
  // the item adds; then, struck out, what the item takes away, as long as it is. Where that's more than
  // the item adds, the number is below 0: the struck part runs from it, left of a zero line all the
  // bars share, to what the item adds.
  const perUnit = (r: Entry) => (by === "perGold" ? (r.gold > 0 ? 1000 / r.gold : 0) : 1);
  const spans = new Map(all.map((r) => [r, span(r).map((v) => v * perUnit(r))] as const));
  const lo = Math.min(0, ...[...spans.values()].map(([a]) => a));
  const range = Math.max(1e-9, ...[...spans.values()].map(([, b]) => b)) - lo;
  const pct = (v: number) => `${(v / range) * 100}%`;
  const zero = lo < 0 && <span className="iv-zero" style={{ left: pct(-lo) }} />;
  // A click on a row buys its item, or its set. The item shows its details, the rest of the row where
  // its damage comes from; a card from hovering says a click buys, one from a tap has the Buy button.
  // An item's icon, a row's own or one of a set's, shows its details too, and a click on it leaves the
  // item out of the ranking, as the Exclude button of its card from a tap does; a row's own item's
  // has Buy too, as a phone's row has only the icon of it.
  const show = (e: { clientX: number; clientY: number; pointerType?: string }, r: Entry, at: Spot, how: "hover" | "hold" | "tap") => {
    const buy =
      isCurrent(r) || how === "hold" ? null : how === "tap" ? (
        <button
          className="btn small primary iv-tip-buy"
          aria-label={buyLabel(r)}
          onClick={(ev) => {
            ev.stopPropagation();
            close();
            onBuy(r);
          }}
        >
          {isSet(r) ? `Buy all ${r.items.length}` : "Buy"}
        </button>
      ) : (
        <div className="tt-foot">{buyHint(r)}</div>
      );
    if (at.item != null) {
      const id = at.item;
      const exclude =
        how === "hold" ? null : how === "tap" ? (
          <button
            className="btn small iv-tip-buy"
            aria-label={`Exclude ${DATA.items[id]?.name} from the ranking`}
            onClick={(ev) => {
              ev.stopPropagation();
              close();
              onExclude(id);
            }}
          >
            Exclude
          </button>
        ) : (
          <div className="tt-foot">Click to leave it out of the ranking</div>
        );
      return tt.show(
        e,
        <>
          <ItemTip id={id} sim={sim} />
          {how === "tap" && !isSet(r) && buy}
          {exclude}
        </>,
      );
    }
    tt.show(
      e,
      <>
        {at.col === "iv-item" && !isSet(r) ? (
          <ItemTip id={r.id} sim={sim} />
        ) : (
          <RowTip row={r} metric={metric} current={current} champion={champion} steps={steps} view="list" />
        )}
        {buy}
      </>,
    );
  };
  // Touch has no hover: a tap opens the card of the column tapped, and it stays until the next tap
  // (on the same spot, on the card, elsewhere in the list or outside it); its Buy button buys. Phones
  // show only icons, so this is how to see an item's name. A finger held on a row shows its card as
  // hover would, moves it from row to row as it slides (useTooltip keeps those moves from scrolling
  // the page) and closes it when it lifts.
  const [tapped, setTapped] = useState<string | null>(null);
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; on: boolean }>({ on: false });
  // What the last press on a row was, as the click that follows a tap opens a card rather than buying.
  const pointer = useRef("");
  const endHold = () => {
    clearTimeout(hold.current.timer);
    if (hold.current.on) tt.hide();
    hold.current.on = false;
  };
  const close = () => {
    setTapped(null);
    tt.hide();
  };
  const tap = (e: PointerEvent<HTMLElement>, r: Entry) => {
    const at = spot(e);
    const key = `${keyOf(r)} ${at.col} ${at.item ?? ""}`;
    if (tapped === key) close();
    else {
      setTapped(key);
      show(e, r, at, "tap");
    }
  };
  useEffect(() => {
    if (dragging) close();
  }, [dragging]);
  useEffect(() => {
    if (tapped == null) return;
    const outside = (e: globalThis.PointerEvent) => !tt.ref.current?.contains(e.target as Node) && close();
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [tapped]);
  // An item's icon clicked: left out of the ranking, and not the row's click, which buys. A tap opens
  // its card instead; a keyboard's click (detail 0) is a click.
  const excludeClick = (e: MouseEvent, id: number) => {
    e.stopPropagation();
    if (e.detail > 0 && pointer.current === "touch") return;
    close();
    onExclude(id);
  };
  const sortBy = (key: By, label: string) => (
    <button className="iv-sort" onClick={() => setBy(key)}>
      {by === key && <Chevron />}
      {label}
    </button>
  );
  const row = (r: Entry) => {
    const mine = isCurrent(r);
    const segs = drawnSegments(r);
    const scale = kept(r) / segs.reduce((sum, s) => sum + s.damage, 0);
    const [from, to] = spans.get(r)!;
    // Rounded at its free ends: not at the zero line.
    const [left, right] = [from < 0 ? 4 : 0, to > 0 ? 4 : 0];
    const ahead = !isSet(r) && lead.has(r.id);
    const bars = (
      <span className="iv-bars" style={{ marginLeft: pct(from - lo), width: pct(to - from), borderRadius: `${left}px ${right}px ${right}px ${left}px` }}>
        {segs.map((s) => (
          <span key={s.key} className={`iv-bar iv-${s.part}`} style={{ flexGrow: s.damage * scale }} />
        ))}
        {loses(r) && <span className="iv-bar iv-lost" style={{ flexGrow: taken(r) }} />}
      </span>
    );
    let item: ReactNode;
    if (isSet(r)) item = <SetItems set={r} onClick={excludeClick} drag={dragOut} />;
    else {
      const icon = (
        <>
          <ItemIcon id={r.id} size="sm" />
          {ahead && <Sparkle className="iv-spark" />}
        </>
      );
      // Its icon is a button that leaves it out of the ranking, as a set's item's is: not the build's
      // own, ranked whatever's left out. The icon and the name are dragged to a slot alike.
      item = mine ? (
        <>
          <span className="iv-icon">{icon}</span>
          <span className="iv-name">{r.item}</span>
          {!expanded && rank > shown && <span className="iv-tag">#{rank}</span>}
        </>
      ) : (
        <>
          <button
            type="button"
            className="iv-icon iv-out"
            data-item={r.id}
            aria-label={`Exclude ${r.item} from the ranking`}
            {...dragOut(r.id)}
            onClick={(e) => excludeClick(e, r.id)}
          >
            {icon}
          </button>
          <span className="iv-name" {...dragOut(r.id)}>
            {r.item}
          </span>
        </>
      );
    }
    return (
      <div
        key={keyOf(r)}
        role="row"
        aria-current={mine || undefined}
        className={`iv-row ${mine ? "current" : ""} ${ahead ? "standout" : ""}`}
        onPointerDown={(e) => {
          pointer.current = e.pointerType;
          if (e.pointerType !== "touch") return;
          const at = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
          const where = spot(e);
          clearTimeout(hold.current.timer);
          hold.current.timer = setTimeout(() => {
            hold.current.on = true;
            setTapped(null);
            show(at, r, where, "hold");
          }, 200);
        }}
        onPointerMove={(e) => {
          // An item dragged out of the row to a slot: no card meanwhile.
          if (dragging) return;
          if (e.pointerType !== "touch") {
            setTapped(null);
            show(e, r, spot(e), "hover");
          } else if (hold.current.on) show(e, r, spot(e), "hold");
        }}
        onPointerLeave={(e) => e.pointerType !== "touch" && tt.hide()}
        onPointerUp={(e) => e.pointerType === "touch" && !hold.current.on && tap(e, r)}
        // A keyboard's click (detail 0) on the item's button buys too.
        onClick={(e) => !mine && (e.detail === 0 || pointer.current !== "touch") && onBuy(r)}
      >
        <span role="cell" className="iv-item">
          {item}
        </span>
        {mine ? (
          <span role="cell" className="iv-track" aria-hidden>
            {bars}
            {zero}
          </span>
        ) : (
          // A row's icons are buttons that leave their items out: its bar is its button for the
          // keyboard, whose click reaches the row, which buys.
          <span role="cell" className="iv-track">
            <button type="button" className="iv-buy" aria-label={`${buyLabel(r)}${ahead ? `, far more ${unit} per gold than the rest` : ""}`}>
              {bars}
            </button>
            {zero}
          </span>
        )}
        <span role="cell" className={`iv-pg num ${by === "perGold" ? "on" : ""}`}>
          {perGold(r.gainPerGold, decimals)}
        </span>
        <span role="cell" className={`iv-dmg num ${by === "total" ? "on" : ""}`}>
          {signed(r.gain)}
        </span>
      </div>
    );
  };
  return (
    <div className="chart-wrap" ref={tt.ref}>
      <div className="iv-list">
        <div
          className="iv-grid"
          role="table"
          aria-label={`${isSet(all[0]) ? "Sets of items" : "Items"} ranked by the ${unit} they add`}
          onPointerCancel={endHold}
          onTouchEnd={endHold}
          onTouchCancel={endHold}
        >
          <div className="iv-row iv-head" role="row">
            <span role="columnheader" className="iv-item" aria-label="Item" />
            <span role="columnheader" className="iv-track">
              {drawn.map((p) => (
                <span key={p}>
                  <Swatch part={p} />
                  {p}
                </span>
              ))}
            </span>
            {/* The numbers' headings sort by them; where only one number fits, its heading switches it */}
            <span role="columnheader" className={`iv-pg ${by === "perGold" ? "on" : ""}`} aria-sort={by === "perGold" ? "descending" : undefined}>
              {sortBy("perGold", "per 1000g")}
            </span>
            <span role="columnheader" className={`iv-dmg ${by === "total" ? "on" : ""}`} aria-sort={by === "total" ? "descending" : undefined}>
              {sortBy("total", unit)}
            </span>
            <span role="columnheader" className="iv-swap on" aria-sort="descending">
              <button
                className="iv-sort"
                aria-label={`Ranked ${by === "perGold" ? "per 1000 gold" : `by ${unit}`}; rank ${by === "perGold" ? `by ${unit}` : "per 1000 gold"}`}
                onClick={() => setBy(by === "perGold" ? "total" : "perGold")}
              >
                <SwapIcon />
                {by === "perGold" ? "per 1000g" : unit}
              </button>
            </span>
          </div>
          {isSet(all[0]) ? setSizer(all[0].items.length) : SIZER}
          {top.map(row)}
          {hidden > 0 && (
            <div role="row" className="iv-more-row">
              <div role="cell">
                <button className="iv-more" aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
                  <span>
                    <Chevron />
                    {expanded ? "Show less" : "Show more"}
                  </span>
                </button>
              </div>
            </div>
          )}
          {rest.map(row)}
        </div>
      </div>
      {/* A tapped card takes taps itself, so a tap on it closes it instead of reaching the row under
          it; on click, as closing it earlier would let the click land on the row. */}
      <div className={tapped ? "iv-tapped" : undefined} onClick={tapped ? close : undefined}>
        {tt.node}
      </div>
    </div>
  );
}

const keyOf = (r: Entry) => (isSet(r) ? setKey(r) : String(r.id));

/** Where on a row the pointer is: the column, and on an icon that leaves its item out (a set's items, a row's own), the item. */
type Spot = { col: string; item?: number };

function spot(e: PointerEvent<HTMLElement>): Spot {
  const col = nearestColumn(e);
  if (col !== "iv-item") return { col };
  // Over the item's button: what a click there does is that item's.
  const over = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-item]")).find((el) => {
    const b = el.getBoundingClientRect();
    return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
  });
  return { col, item: over ? Number(over.dataset.item) : undefined };
}

/** The column of a row the pointer is over or nearest to. Nearest, so the row's padding and the gaps
 *  between columns don't switch between the cards. */
function nearestColumn(e: PointerEvent<HTMLElement>): string {
  let best = "";
  let bestDist = Infinity;
  for (const cell of Array.from(e.currentTarget.children)) {
    const r = cell.getBoundingClientRect();
    if (!r.width) continue;
    const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
    const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
    if (dx * dx + dy * dy < bestDist) [best, bestDist] = [cell.classList[0], dx * dx + dy * dy];
  }
  return best;
}

/** A row's card shows what its view doesn't: in the list, which already has the numbers, how the bar
 *  splits between base, effect and procs damage, the parts it has, the hits by name; on the map,
 *  whose dots only have positions, the numbers. Both name what the item procs and what it takes away,
 *  and say when it turns your adaptive force, which is often why; in DPS, both say how much sooner
 *  the damage is dealt, or how much longer it lasts, and what that's worth: what DPS has that damage
 *  hasn't; and name the actives the row is ranked with that the combo hasn't, and where they're cast:
 *  half of what a Hextech Gunblade adds. A set's card names its items, and its items' hits by their item. */
function RowTip({
  row: r,
  metric,
  current,
  champion,
  steps,
  view,
  action,
}: {
  row: Entry;
  metric: GainMetric;
  current: number | null;
  champion: string;
  /** How many steps the combo has. */
  steps: number;
  view: "list" | "map";
  action?: ReactNode;
}) {
  // The time saved, after what the item procs, or the time more, after what it takes away: one of
  // them, where it shows as any DPS.
  const time = (part: "faster" | "lost", dps: number) =>
    dps >= 0.5 && (
      <div className="tt-row">
        <span>
          <Swatch part={part} gap />
          {stretch(r.time!.seconds)} {part === "faster" ? "faster" : "longer"}
        </span>
        <strong>{signed(part === "faster" ? dps : -dps)}</strong>
      </div>
    );
  const procs = (
    <>
      {r.procs.map((p) => (
        <SourceRow key={`${p.source}|${p.name}`} part="procs" {...p} champion={champion} />
      ))}
      {time("faster", faster(r))}
    </>
  );
  const lost = (
    <>
      {r.lost.map((l) => (
        <SourceRow key={`lost|${l.source}|${l.name}`} part="lost" {...l} champion={champion} />
      ))}
      {time("lost", slower(r))}
    </>
  );
  return (
    <>
      <div className="tt-title">
        {isSet(r) ? setName(r) : r.item} · {fmt(r.gold)}g{r.replaces ? `, from ${r.replaces.map((x) => x.item).join(" and ")}` : ""}
        {!isSet(r) && r.id === current ? " (current)" : ""}
      </div>
      {view === "list" ? (
        <>
          {r.baseDamage >= 0.5 && (
            <div className="tt-row">
              <span>
                <Swatch part="base" gap />
                Base
              </span>
              <strong>{signed(r.baseDamage)}</strong>
            </div>
          )}
          {hitsOf(r).map((h) => (
            <SourceRow key={`${h.source}|${h.name}`} part="effect" {...h} champion={champion} />
          ))}
          {procs}
          {lost}
        </>
      ) : (
        <>
          <div className="tt-row">
            <span>{METRICS[metric].label} gained</span>
            <strong>{signed(r.gain)}</strong>
          </div>
          <div className="tt-row">
            <span>Per 1000 gold</span>
            <strong>{perGold(r.gainPerGold, 1)}</strong>
          </div>
          {procs}
          {lost}
        </>
      )}
      {r.adaptive && <div className="tt-foot">Turns your adaptive force to {r.adaptive === "physical" ? "AD" : "AP"}</div>}
      {usesOf(r).map((u) => (
        <div key={u.id} className="tt-foot">
          With {cast(u, steps)}
        </div>
      ))}
      {action && <div className="tt-foot">{action}</div>}
    </>
  );
}

/** Damage of one of an item's hits (Squall) or of one of its procs (Electrocute, Smolder's execute),
 *  by its part's swatch and its source's icon. */
function SourceRow({ part, source, name, damage, champion }: { part: Part; source: string; name: string; damage: number; champion: string }) {
  return (
    <div className="tt-row">
      <span className="source-name">
        <Swatch part={part} />
        <Icon src={sourceMark(source, name, champion).icon} label={name} size="xs" />
        {name}
      </span>
      <strong>{signed(damage)}</strong>
    </div>
  );
}

/** A four-pointed star: an item that stands out. */
export function Sparkle({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
      <path d="M12 0C12.9 6.6 17.4 11.1 24 12C17.4 12.9 12.9 17.4 12 24C11.1 17.4 6.6 12.9 0 12C6.6 11.1 11.1 6.6 12 0Z" fill="currentColor" />
    </svg>
  );
}

const SwapIcon = () => (
  <svg className="chevron" viewBox="0 0 10 10" aria-hidden>
    <path
      d="M3 1.5v7M1.2 3.3 3 1.5l1.8 1.8M7 8.5v-7M5.2 6.7 7 8.5l1.8-1.8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
