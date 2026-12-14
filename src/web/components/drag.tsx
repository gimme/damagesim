// Drag and drop: a box's children reordered with a pointer or the keyboard, or dragged out of it, and a
// build's item slots built on it.

import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { DATA } from "../data.ts";
import { mergeProps } from "./common.tsx";
import { ItemIcon } from "./icons.tsx";
import { buyAt, buyItem, slotFits } from "../slots.ts";

/** Where a box's child is laid out in it. */
export type Place = { x: number; y: number; w: number; h: number };

/** A press on a child (or on a key that brings a new one in, with `bring`), then a drag once the
 *  pointer moves: what was pressed, where the pointer went down (x, y) and is (px, py), where it holds
 *  the child (fx, fy, fractions of its size: where it was pressed, a brought child's middle), the
 *  child's transform, the index it would drop at (null until it moves), and whether it's away, where
 *  it lands nowhere: a brought child off the box, one of the box's own where it's taken out. */
type Grab = {
  el: HTMLElement;
  from: number;
  x: number;
  y: number;
  px: number;
  py: number;
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  to: number | null;
  bring?: (on: boolean) => void;
  away?: boolean;
};

/** Whether a press on `el` is a field's own, not a drag's: in a list, a select, or a field with text
 *  to mark. An empty field has none, and is pressed like the rest of what it's in. */
const inField = (el: Element) => {
  const f = el.closest("input, select, textarea, [role=listbox]");
  const empty =
    (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement) && f.value === "" && !(f instanceof HTMLInputElement && f.validity.badInput);
  return !!f && !empty;
};

/**
 * The first `count` children of a box, dragged to new places with a mouse or a finger: a pointer that
 * moves a few pixels from where it went down on one (anywhere but in a list or a field with text)
 * picks it up, and only then captures the pointer, so a press that doesn't move is a click on what's
 * under it (a button in the child, a field to type in). It follows the pointer by its transform, set on each move without rendering; with
 * `makeWay`, the others slide to where they'd be if it landed there. On release it glides into its
 * place, and the others it moved glide into theirs. While dragging, the children are laid out by flex
 * or grid `order` rather than moved in the DOM, so the dragged one keeps the pointer captured: a
 * finger's drag doesn't scroll the page (with touch-action: none) and it follows the pointer outside
 * the box. Escape, whatever has the focus, a cancelled touch or a lost pointer capture puts it back.
 * Arrow keys move a focused child, and focus follows it.
 *
 * A key outside the box (`source`) drags a new child in the same way: picked up, it's rendered last in
 * the box, out of the flow while the pointer is away from the box; over it, it lands among the others.
 *
 * - `arrange(from, to)`: the children's indices in their new order, with `from` moved to `to`.
 * - `landAt(x, y, cells, at, from)`: where the dragged child lands with its middle (or, `byPointer`,
 *   the pointer) at (x, y) in the box, from the places of the children in their order as laid out;
 *   it is at `at` among them. Null: nowhere, away from them all.
 * - `move(from, to)`: makes the move; for a child brought in, `from` is its index as the last one.
 * - `takeOut(from, at)`: takes child `from` out of the box, let go at `at` on screen. With it, a child
 *   dragged to where it lands nowhere is away: let go there, it's taken out rather than put back.
 * - `makeWay`: "shift" where `order` doesn't lay the children out (a table's cells), and they're as
 *   large each: the others make way by their transforms.
 * - `along`: the one axis the dragged child moves along, between the first's place and the last's: a
 *   column's "x", for a row as wide as the box "y".
 * - `scrollIn()`: what scrolls the box along that axis, and the edges on screen its children show
 *   between: while the dragged child is held past one, it scrolls, faster the farther past.
 * - `withIt(i)`: what moves with child i: a table column's cells, with its header. One of them with
 *   child i's props picks the child up as the child does.
 * - `markable`: the children have text to mark (no user-select: none): a drag on one moves it and
 *   marks none, a double-click marks a word as anywhere, and its second press, dragged on, more:
 *   that one isn't a drag's.
 * - `movable(i)`: whether child i is dragged and glides; one that isn't (an empty slot) just moves.
 * - `canMove(from, to)`: whether child `from` may go to `to`; dragged over a place it may not, it
 *   lands back where it was, and the keyboard doesn't move it there.
 * - `onPick(i)`: when child i is picked up.
 * - `drag`, returned: the child being dragged, where it would land, and whether it's away.
 */
export function useDragOrder<Box extends HTMLElement = HTMLDivElement>({
  count,
  arrange,
  landAt,
  move,
  takeOut,
  makeWay = true,
  along,
  scrollIn,
  withIt,
  markable = false,
  byPointer = false,
  movable = () => true,
  canMove = () => true,
  onPick,
}: {
  count: number;
  arrange: (from: number, to: number) => number[];
  landAt: (x: number, y: number, cells: Place[], at: number, from: number) => number | null;
  move: (from: number, to: number) => void;
  takeOut?: (from: number, at: DOMRect) => void;
  makeWay?: boolean | "shift";
  along?: "x" | "y";
  scrollIn?: () => { el: HTMLElement; from: number; to: number };
  withIt?: (i: number) => Iterable<HTMLElement>;
  markable?: boolean;
  byPointer?: boolean;
  movable?: (i: number) => boolean;
  canMove?: (from: number, to: number) => boolean;
  onPick?: (i: number) => void;
}) {
  const box = useRef<Box>(null);
  const child = (k: number) => box.current?.children[k] as HTMLElement | undefined;
  /** Child k and what moves with it. */
  const group = (k: number) => {
    const el = child(k);
    return el ? [el, ...(withIt?.(k) ?? [])] : [];
  };
  const grab = useRef<Grab | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; away?: boolean } | null>(null);
  /** Whether the last press picked its child up: its click isn't one. */
  const moved = useRef(false);
  /** The child to focus after the next render. */
  const refocus = useRef<number | null>(null);
  /** The children's places in the box as laid out (not as they slide), measured whenever they change. */
  const homes = useRef<Place[]>([]);
  /** Where each child is on screen before a change that moves them, by its index after it; the
   *  change's render slides them from there. `settle`: a dropped child, which also loses its lift,
   *  and what moved with it theirs, each its own (a column's cells aren't edged as its header is). */
  const glide = useRef<{ from: (DOMRect | undefined)[]; settle?: { at: number; lifts: Keyframe[] } } | null>(null);
  const onScreen = (order: number[], skip?: number) => order.map((j) => (j === skip || !movable(j) ? undefined : child(j)?.getBoundingClientRect()));
  const indices = () => Array.from({ length: count }, (_, j) => j);
  /** How far each child is shifted from its home to make way ("shift"), and the drag they're shifted for. */
  const shifts = useRef<[number, number][]>([]);
  const shiftedFor = useRef<typeof drag>(null);
  /** Shifts the children to where they'd be in `order`, each to the home of the one whose place it
   *  takes; the dragged one follows the pointer instead. */
  const shiftTo = (order: number[], dragged?: number) =>
    order.forEach((j, k) => {
      const h = homes.current;
      const [x, y] = (shifts.current[j] = j === k ? [0, 0] : [h[k].x - h[j].x, h[k].y - h[j].y]);
      if (j !== dragged) for (const el of group(j)) el.style.transform = x || y ? `translate(${x}px, ${y}px)` : "";
    });
  /** The children's places, in their order as laid out while child `from` is dragged to `to`. */
  const places = (from: number, to: number): Place[] => {
    const h = homes.current;
    if (makeWay === "shift") return arrange(from, to).map((j, k) => ({ ...h[j], x: h[k].x, y: h[k].y }));
    return (makeWay ? arrange(from, to) : indices()).map((j) => h[j]);
  };
  /** How a dragged child looks, to fade from as it lands; over the others meanwhile. */
  const lift = (el: Element): Keyframe => {
    const c = getComputedStyle(el);
    return { boxShadow: c.boxShadow, borderColor: c.borderColor, opacity: c.opacity, zIndex: 2 };
  };
  /** Moves the dragged child under the pointer, then the others to where it would land. */
  const track = () => {
    const g = grab.current;
    const [el, home] = [g && child(g.from), g && homes.current[g.from]];
    if (!g || g.to == null || !el || !home) return;
    const b = box.current!.getBoundingClientRect();
    // Held where it was pressed; along its one axis, no farther than the first's place or the last's.
    const held = { x: g.px - g.fx * home.w - b.left, y: g.py - g.fy * home.h - b.top };
    const within = (at: "x" | "y", size: "w" | "h") => {
      const all = homes.current.filter((_, k) => k < count && movable(k));
      return Math.max(Math.min(...all.map((h) => h[at])), Math.min(held[at], Math.max(...all.map((h) => h[at] + h[size])) - home[size]));
    };
    const [x, y] = along === "x" ? [within("x", "w"), home.y] : along === "y" ? [home.x, within("y", "h")] : [held.x, held.y];
    [g.tx, g.ty] = [x - home.x, y - home.y];
    for (const e of group(g.from)) e.style.transform = `translate(${g.tx}px, ${g.ty}px)`;
    // A brought child lands only over the box. Coming over it, it first joins the others, last, to
    // land from where it's laid out among them.
    const off = !!g.bring && !(g.px >= b.left && g.px < b.right && g.py >= b.top && g.py < b.bottom);
    const [lx, ly] = byPointer ? [g.px - b.left, g.py - b.top] : [x + home.w / 2, y + home.h / 2];
    const at = off || (g.bring && g.away) ? g.from : landAt(lx, ly, places(g.from, g.to), makeWay ? g.to : g.from, g.from);
    // One of the box's own that lands nowhere is taken out, where it can be.
    const away = off || (at == null && !g.bring && !!takeOut);
    const to = at == null || at === g.from || !canMove(g.from, at) ? g.from : at;
    if (to !== g.to || away !== !!g.away) reorder(to, away);
  };
  const reorder = (to: number, away = false) => {
    const g = grab.current!;
    [g.to, g.away] = [to, away];
    glide.current = { from: onScreen(indices(), g.from) };
    setDrag({ from: g.from, to, away });
  };
  /** Picks up what was pressed, which captures the pointer: a child, or the new one a key brings in. */
  const pickUp = (e: PointerEvent<HTMLElement>) => {
    const g = grab.current!;
    e.currentTarget.setPointerCapture(e.pointerId);
    moved.current = true;
    if (g.bring) {
      g.from = count;
      g.bring(true);
      return reorder(count, true);
    }
    // Picked up mid-glide: from where it is on screen. Where the children were at the last drag isn't
    // where they are: nothing moves until they're measured again.
    for (const el of group(g.from)) el.getAnimations().forEach((a) => a.cancel());
    homes.current = [];
    onPick?.(g.from);
    reorder(g.from);
  };
  /** Ends a drag: the child glides from where it was let go to its new place, or back on a cancel. A
   *  child brought in goes away instead, unless it's let go over the box; one of the box's own let go
   *  away from it is taken out. */
  const drop = (keep: boolean) => {
    const g = grab.current;
    grab.current = null;
    if (g?.to == null) return;
    setDrag(null);
    const el = child(g.from);
    if (g.bring && (!keep || g.away || !el)) return g.bring(false);
    if (!el) return;
    const out = keep && g.away;
    const to = keep ? g.to : g.from;
    const at = el.getBoundingClientRect();
    if (!out) glide.current = { from: onScreen(arrange(g.from, to)), settle: { at: to, lifts: group(g.from).map(lift) } };
    for (const e of group(g.from)) e.style.transform = "";
    if (out) return takeOut!(g.from, at);
    if (to === g.from && !g.bring) return;
    if (el.contains(document.activeElement)) refocus.current = to;
    move(g.from, to);
  };
  /** Moves child `from` to `to` at once (the keyboard's way), focus following it. */
  const shift = (from: number, to: number) => {
    refocus.current = to;
    glide.current = { from: onScreen(arrange(from, to)) };
    move(from, to);
  };
  // After a render that moves children: measure where they are now, and slide each from where it was.
  useLayoutEffect(() => {
    const g = glide.current;
    glide.current = null;
    if (!box.current) return;
    // "shift": the others are where they make way only now, in the frame they start to slide there
    // from where they were; shifted when the drag said so, they'd show there first, a frame early.
    if (makeWay === "shift" && shiftedFor.current !== drag) {
      shiftedFor.current = drag;
      shiftTo(drag ? arrange(drag.from, drag.to) : indices(), drag?.from);
    }
    if (!g) return;
    const b = box.current.getBoundingClientRect();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (let k = 0; k < count; k++) {
      const el = child(k);
      if (!el) continue;
      const all = group(k);
      const f = g.from[k];
      if (f) for (const e of all) e.getAnimations().forEach((a) => a.cancel());
      const r = el.getBoundingClientRect();
      // Where its own transform has it, from its home: under the pointer, or shifted to make way.
      const [tx, ty] = k === drag?.from ? [grab.current?.tx ?? 0, grab.current?.ty ?? 0] : (shifts.current[k] ?? [0, 0]);
      homes.current[k] = { x: r.left - tx - b.left, y: r.top - ty - b.top, w: r.width, h: r.height };
      const [dx, dy] = f ? [f.left - r.left, f.top - r.top] : [0, 0];
      const settle = g.settle?.at === k;
      if (still || !f || (!settle && Math.abs(dx) + Math.abs(dy) < 0.5)) continue;
      all.forEach((e, i) => {
        const [a, z] = settle ? [g.settle!.lifts[i] ?? g.settle!.lifts[0], lift(e)] : [{}, {}];
        e.animate(
          [
            { transform: `translate(${tx + dx}px, ${ty + dy}px)`, ...a },
            { transform: tx || ty ? `translate(${tx}px, ${ty}px)` : "none", ...z },
          ],
          { duration: settle ? 180 : 160, easing: "cubic-bezier(0.2, 0, 0, 1)" },
        );
      });
    }
    track();
  });
  useEffect(() => {
    if (refocus.current != null) child(refocus.current)?.focus();
    refocus.current = null;
  });
  // Escape puts a dragged child back, whatever has the focus: a press on a child that takes none
  // leaves it where it was. The key does nothing else then. Rendered at once, as a pointer's end
  // is: the child starts back in the frame it's let go in.
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || grab.current?.to == null) return;
      e.stopPropagation();
      flushSync(() => drop(false));
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });
  // `markable`: no text is marked while a child is pressed, which is its drag's to move; what was
  // marked no longer is, as after a press anywhere.
  useEffect(() => {
    if (!markable) return;
    const onStart = (e: Event) => {
      if (!grab.current) return;
      e.preventDefault();
      getSelection()?.removeAllRanges();
    };
    document.addEventListener("selectstart", onStart);
    return () => document.removeEventListener("selectstart", onStart);
  }, [markable]);
  // While the dragged child is held past an edge of what the box scrolls in (`scrollIn`), that
  // scrolls, a quarter of how far past each frame, 24px at most; the child stays under the pointer.
  useEffect(() => {
    if (!drag || !scrollIn || !along) return;
    const [start, end, at] = along === "x" ? (["left", "right", "scrollLeft"] as const) : (["top", "bottom", "scrollTop"] as const);
    let frame = requestAnimationFrame(function step() {
      frame = requestAnimationFrame(step);
      const g = grab.current;
      const r = g?.to != null && child(g.from)?.getBoundingClientRect();
      if (!r) return;
      const s = scrollIn();
      const past = Math.min(0, r[start] - s.from) || Math.max(0, r[end] - s.to);
      const was = s.el[at];
      s.el[at] += Math.sign(past) * Math.min(24, Math.ceil(Math.abs(past) / 4));
      if (s.el[at] !== was) track();
    });
    return () => cancelAnimationFrame(frame);
  });

  /** A press's handlers, on child `from` or on a key that brings a new child in. */
  const press = (from: number, bring?: (on: boolean) => void) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      moved.current = false;
      if (e.button !== 0 || !box.current || (!bring && !movable(from)) || inField(e.target as Element)) return;
      const r = e.currentTarget.getBoundingClientRect();
      const [x, y] = [e.clientX, e.clientY];
      // A child is held where it was pressed; one a key brings in, which isn't the key, by its middle.
      const [fx, fy] = bring ? [0.5, 0.5] : [(x - r.left) / r.width, (y - r.top) / r.height];
      grab.current = { el: e.currentTarget, from, x, y, px: x, py: y, fx, fy, tx: 0, ty: 0, to: null, bring };
    },
    // A double-click's second press marks a word (`markable`), and isn't a drag's.
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      if (markable && e.detail > 1 && grab.current?.el === e.currentTarget && grab.current.to == null) grab.current = null;
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const g = grab.current;
      if (g?.el !== e.currentTarget) return;
      [g.px, g.py] = [e.clientX, e.clientY];
      if (g.to != null) return track();
      if ((g.px - g.x) ** 2 + (g.py - g.y) ** 2 >= 16) pickUp(e);
    },
    // Off what it pressed before it moved far: picked up all the same (a fast flick), or let go unseen.
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      const g = grab.current;
      if (g?.el !== e.currentTarget || g.to != null) return;
      if (e.buttons & 1) pickUp(e);
      else grab.current = null;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => grab.current?.el === e.currentTarget && drop(true),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => grab.current?.el === e.currentTarget && drop(false),
    // Its own capture's (a touch's implicit capture by what it touched moves to it when picked up).
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => e.target === e.currentTarget && grab.current?.el === e.currentTarget && drop(false),
    // An icon is an image, which the browser would drag itself (and cancel the pointer).
    onDragStart: (e: DragEvent<HTMLElement>) => e.preventDefault(),
    // A mouse's click after a drag isn't one (a keyboard's, detail 0, is).
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!moved.current || e.detail === 0) return;
      moved.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  });
  const placed = drag && makeWay === true ? arrange(drag.from, drag.to) : null;
  /** Props for child i. */
  const item = (i: number) => ({
    style: placed ? { order: placed.indexOf(i) } : undefined,
    ...press(i),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (!movable(i) || e.target !== e.currentTarget) return;
      const to = e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowRight" ? i + 1 : null;
      if (to == null || to < 0 || to >= count || !canMove(i, to)) return;
      e.preventDefault();
      shift(i, to);
    },
  });
  /**
   * Props for a key outside the box whose drag brings a new child into it: when it's picked up,
   * `bring(true)` must render that child last in the box (`count` counting it); let go over the box,
   * it's placed by `move`, and otherwise (or cancelled) `bring(false)` takes it out.
   */
  const source = (bring: (on: boolean) => void) => press(-1, bring);
  /** Focuses child k after the next render. */
  const focusLater = (k: number) => {
    refocus.current = k;
  };
  return { box, drag, item, source, focusLater };
}

/**
 * Where a child dragged among children laid out in lines (a row that wraps: a combo's steps, the
 * tabs) lands, for useDragOrder's landAt: on the line nearest its middle, however the pointer drifts
 * up or down, after the children there whose middle its left edge is past, or its right edge for one
 * after the gap it leaves on its own line. So one it's dragged over makes way once half covered,
 * either way.
 */
export function landInLines(x: number, y: number, cells: Place[], at: number): number {
  const d = cells[at];
  // The cells by line, as laid out: one left of the one before it starts a new line.
  const lines: number[][] = [];
  cells.forEach((c, k) => (k && c.x >= cells[k - 1].x ? lines[lines.length - 1].push(k) : lines.push([k])));
  const top = (l: number[]) => Math.min(...l.map((k) => cells[k].y));
  const bottom = (l: number[]) => Math.max(...l.map((k) => cells[k].y + cells[k].h));
  let n = 0;
  while (n < lines.length - 1 && y > (bottom(lines[n]) + top(lines[n + 1])) / 2) n++;
  const own = lines[n].includes(at);
  const above = lines
    .slice(0, n)
    .flat()
    .filter((k) => k !== at).length;
  return above + lines[n].filter((k) => k !== at && (own && k > at ? x + d.w / 2 : x - d.w / 2) > cells[k].x + cells[k].w / 2).length;
}

/**
 * Where a child dragged among children laid out one under another (the compared builds' bars) lands,
 * for useDragOrder's landAt: after those whose middle its top edge is past, or its bottom edge for
 * one after the gap it leaves. So one it's dragged over makes way once half covered, either way.
 */
export function landInColumn(_x: number, y: number, cells: Place[], at: number): number {
  const d = cells[at];
  return cells.filter((c, k) => k !== at && (k > at ? y + d.h / 2 : y - d.h / 2) > c.y + c.h / 2).length;
}

/** The indices of `n` children with child `from` moved to `to`, for useDragOrder's arrange. */
export function movedTo(n: number, from: number, to: number): number[] {
  const at = Array.from({ length: n }, (_, j) => j);
  at.splice(to, 0, ...at.splice(from, 1));
  return at;
}

/** A press's handlers (a child's, a source's) for a mouse or a pen alone: a finger there scrolls what it's in, or taps it. */
export const notByFinger = <P extends { onPointerDown: (e: PointerEvent<HTMLElement>) => void }>(own: P): P => ({
  ...own,
  onPointerDown: (e: PointerEvent<HTMLElement>) => e.pointerType !== "touch" && own.onPointerDown(e),
});

type Slots = (number | null)[];

/**
 * A build's item slots, as in the client's inventory (the Items card, Item value's slots): an item is
 * dragged to another slot, whose outline shows where it will land; nothing else moves meanwhile.
 * Dropped on an item, the two swap; on an empty slot, it moves there. Dragged out of the slots, more
 * than half a slot from them all, it's marked as sold, and let go there it is, fading away; back over
 * them, or with Escape, it isn't. Arrow keys swap a focused item with its neighbour; its ✕ in the
 * corner, or Delete, sells it. The ✕ shows while its slot is hovered or focused, and a click on it is
 * its own only if it showed as the press began: a finger sets hover as it touches, so the ✕ comes up
 * under it, and the tap is then the slot's. With the boots slot, the boots stay in it and the other
 * items out of it (slotFits). An item dragged in from outside (Item value's rankings) is bought in
 * the slot it's dropped on, in place of what's there, where the shop would put it: boots in the boots
 * slot or in place of the build's, an upgrade in place of what it's built from.
 *
 * - `slot(i, own)`: props for slot i, the box's child i, with the panel's own merged in.
 * - `remove(i)`: slot i's ✕, when it has an item.
 * - `corner(i, label, act)`: a ✕ for slot i that does something else (the Items card's empty boots
 *   slot's, removing it).
 * - `more`: what else the box has, to render after the slots: the item dragged in to buy, the empty
 *   slot a dragged item left, and an item sold by its drag, as it fades.
 * - `source(id)`: props for what, dragged, brings item `id` in to buy; `bringing`, whether one is.
 * - `onMove(from, to)`, `onSell(i)`: after a move, before a sale, for what goes with the slots.
 * - `focusLater(i)`: focuses slot i after the next render.
 */
export function useItemSlots(
  items: Slots,
  change: (fn: (items: Slots) => Slots) => void,
  { onPick, onMove, onSell }: { onPick?: () => void; onMove?: (from: number, to: number) => void; onSell?: (i: number) => void } = {},
) {
  // The item dragged in, the box's child after the slots meanwhile.
  const [incoming, setIncoming] = useState<number | null>(null);
  // An item sold by its drag, and where in the box it was let go: it fades away there.
  const [sold, setSold] = useState<{ id: number; at: { left: number; top: number; width: number; height: number } } | null>(null);
  const fading = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const fade = fading.current?.animate({ opacity: 0, transform: "scale(0.5)" }, { duration: 160, easing: "ease-in" });
    // Gone before the next frame, not a render later.
    if (fade) fade.onfinish = () => flushSync(() => setSold(null));
    return () => fade?.cancel();
  }, [sold]);
  const n = items.length;
  const swap = (from: number, to: number) => {
    const next = items.map((_, j) => j);
    // Brought in: it takes the slot's place, and glides there from where it's let go.
    if (from === n) return next.map((j) => (j === to ? n : j));
    [next[from], next[to]] = [next[to], next[from]];
    return next;
  };
  const order = useDragOrder({
    count: n + (incoming != null ? 1 : 0),
    arrange: swap,
    // The slot the pointer is nearest, within a slot's size; farther away, none: an item of the build
    // is sold there, one dragged in isn't bought. By the pointer, not the item's middle, as the item
    // is held wherever it was grabbed.
    landAt: (x, y, cells) => {
      const d = cells.map((c, k) => (k === n ? Infinity : Math.hypot((x - c.x) / c.w - 0.5, (y - c.y) / c.h - 0.5)));
      const k = d.indexOf(Math.min(...d));
      return d[k] < 1 ? k : null;
    },
    move: (from, to) => {
      if (from === n) {
        setIncoming(null);
        if (incoming != null && to < n) change((xs) => buyItem(xs, to, incoming));
        return;
      }
      change((xs) => swap(from, to).map((j) => xs[j]));
      onMove?.(from, to);
    },
    takeOut: (from, at) => {
      const [id, b] = [items[from], order.box.current!.getBoundingClientRect()];
      if (id != null && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        setSold({ id, at: { left: at.left - b.left, top: at.top - b.top, width: at.width, height: at.height } });
      sell(from);
    },
    makeWay: false,
    byPointer: true,
    movable: (i) => i === n || items[i] != null,
    canMove: (from, to) =>
      from === n
        ? to < n && incoming != null && slotFits(items, to, incoming) && buyAt(items, to, incoming) === to
        : slotFits(items, to, items[from]) && slotFits(items, from, items[to]),
    onPick,
  });
  const landing = order.drag && order.drag.to !== order.drag.from ? order.drag.to : null;
  // The slot whose ✕ showed as the last press on a slot began.
  const shown = useRef<number | null>(null);
  const sell = (i: number) => {
    onSell?.(i);
    change((xs) => xs.map((x, j) => (j === i ? null : x)));
  };
  const slot = (i: number, { className = "", ...own }: { className?: string } & Record<string, unknown> = {}) => ({
    ...mergeProps(
      order.item(i),
      {
        onKeyDown: (e: KeyboardEvent) => {
          if (e.target !== e.currentTarget || items[i] == null || (e.key !== "Delete" && e.key !== "Backspace")) return;
          e.preventDefault();
          sell(i);
        },
        onPointerDown: (e: PointerEvent<HTMLElement>) => {
          shown.current = e.currentTarget.querySelector(":scope > .remove")?.checkVisibility() ? i : null;
        },
      },
      own,
    ),
    className: `slot ${items[i] != null ? "filled" : ""} ${order.drag?.from === i ? `dragging ${order.drag.away ? "selling" : ""}` : ""} ${landing === i ? "landing" : ""} ${className}`,
    role: "button",
    tabIndex: 0,
  });
  const corner = (i: number, label: string, act: () => void, title = label) => (
    <button
      className="remove"
      aria-label={label}
      title={title}
      onClick={(e) => {
        // One that came up under the press goes on to the slot; a keyboard's (detail 0) is its own.
        if (e.detail > 0 && shown.current !== i) return;
        shown.current = null;
        e.stopPropagation();
        act();
      }}
    >
      <svg viewBox="0 0 10 10" aria-hidden>
        <path d="M3 3 7 7M7 3 3 7" />
      </svg>
    </button>
  );
  const remove = (i: number) => {
    const id = items[i];
    return id == null ? null : corner(i, `Sell ${DATA.items[id]?.name}`, () => sell(i), "Sell");
  };
  const vacated = order.drag && order.drag.from < n && (
    <div className="slot vacated" aria-hidden style={{ gridColumn: `${order.drag.from + 1} / span 1` }}>
      +
    </div>
  );
  const source = (id: number) => order.source((on) => setIncoming(on ? id : null));
  // The item dragged in first, the box's child after the slots.
  const more = (
    <>
      {incoming != null && (
        <div className="slot filled dragging incoming" aria-hidden>
          <ItemIcon id={incoming} />
        </div>
      )}
      {vacated}
      {sold && (
        <div ref={fading} className="slot filled dragging selling sold" aria-hidden style={sold.at}>
          <ItemIcon id={sold.id} />
        </div>
      )}
    </>
  );
  return { box: order.box, drag: order.drag, slot, remove, corner, more, source, bringing: incoming != null, focusLater: order.focusLater };
}
