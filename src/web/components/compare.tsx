// The builds compared, in the Result card: a health bar each in the tabs' order, the one on screen's
// tinted, a click anywhere on another's row opening it, over each its total, duration, DPS and gold,
// and at the row's end its kill and overkill, their scale once under them all; then a table of their
// items and keystones, totals, time to kill, gold and damage by source, each against the first
// build, its top rows until it's shown all, its columns as wide each and a click on one opening its
// build. A bar's row dragged up or down, or a column to a side, moves its build among the others,
// its tab with it: the others make way, as the tabs do. What the builds share (the champion, the
// target…) is the screen's, so they're all against one target. Folded (the page's, see
// encodePage), the card has the build on screen alone.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DATA } from "../data.ts";
import { ItemIcon, RuneIcon } from "./icons.tsx";
import { Chevron, fmt } from "./common.tsx";
import { HpBar, HpScale, SourceName } from "./charts.tsx";
import { scenarioKey, toScenario, type UIState } from "../state.ts";
import { simulate, type SimResult } from "../../engine/sim.ts";
import type { RunePage } from "../../engine/rune-page.ts";
import { withBuild } from "../tabs.ts";
import type { Tabs } from "./tabs.tsx";
import { landInColumn, landInLines, movedTo, notByFinger, useDragOrder } from "./drag.tsx";

/** The table's rows shown until all are: the top ones, fading. */
const PEEK = 3;

/** A rune page's keystone, its primary tree's pick in the keystone row: nothing where it has none. */
function Keystone({ runes }: { runes: RunePage }) {
  const id = runes.picks.find((x) => {
    const r = DATA.runes.find((r) => r.id === x);
    return r?.tree === runes.primary && r.row === 0;
  });
  return id == null ? null : <RuneIcon id={id} />;
}

/** The difference from the first build: "+212", "−0.35s"; nothing where there's none, or with `room`, its room. */
function Delta({ v, base, digits = 0, unit = "", room }: { v?: number; base?: number; digits?: number; unit?: string; room?: boolean }) {
  const d = v == null || base == null ? 0 : v - base;
  if (Math.abs(d) < 0.5 * 10 ** -digits) return room ? <span className="delta" /> : null;
  return (
    <span className="delta">
      {d > 0 ? "+" : "−"}
      {fmt(Math.abs(d), digits)}
      {unit}
    </span>
  );
}

/** The damage past the target's health, as its bar's axis has it where there's one bar. */
const overkill = (r: SimResult) => Math.max(0, r.totalDamage - r.target.startHp);

interface Column {
  id: number;
  name: string;
  on: boolean;
  state: UIState;
  result: SimResult | null;
  error?: string;
}

export function Compared({
  tabs,
  state,
  result,
  by,
  controls,
}: {
  tabs: Tabs;
  state: UIState;
  result: SimResult;
  by: "time" | "size";
  /** Under the bars: how they're drawn. */
  controls: ReactNode;
}) {
  const { page } = tabs;
  const [all, setAll] = useState(false);
  // The column the mouse is over, to open its build with a click.
  const [hot, setHot] = useState<number | null>(null);
  // Each build simulated once for what it simulates with what's shared (see scenarioKey).
  const cache = useRef(new Map<string, { result: SimResult | null; error?: string }>());
  const columns = useMemo(
    () =>
      page.builds.map((b, i): Column => {
        if (i === page.active) return { id: b.id, name: b.name, on: true, state, result };
        const s = withBuild(state, page, i);
        const scenario = toScenario(DATA, s);
        const key = scenarioKey(scenario);
        let r = cache.current.get(key);
        if (!r) {
          try {
            r = { result: simulate(DATA, scenario) };
          } catch (e) {
            r = { result: null, error: (e as Error).message };
          }
          if (cache.current.size > 100) cache.current.clear();
          cache.current.set(key, r);
        }
        return { id: b.id, name: b.name, on: false, state: s, ...r };
      }),
    [page, state, result],
  );
  const first = columns[0].result;
  // Every source any of them deals, the most damage first.
  const sources = new Map<string, { source: string; label: string; icon?: string; most: number }>();
  for (const c of columns)
    for (const s of c.result?.bySource ?? []) {
      const key = `${s.source}|${s.label}`;
      const was = sources.get(key);
      if (!was) sources.set(key, { source: s.source, label: s.label, icon: s.icon, most: s.damage });
      else was.most = Math.max(was.most, s.damage);
    }
  const dealt = (c: Column, key: string) => c.result?.bySource.find((s) => `${s.source}|${s.label}` === key)?.damage;
  // A build is dragged to another place among them, as its tab is: its bar's row up or down, the
  // others making way, or its column to a side, by any of its cells, all of them with it. With a
  // mouse or a pen: a finger on them scrolls the page or the table, and drags the tabs. Their
  // figures are still text to copy: a double-click marks one, as a drag no longer does.
  const n = columns.length;
  const bars = useDragOrder({
    count: n,
    arrange: (from, to) => movedTo(n, from, to),
    landAt: landInColumn,
    move: tabs.move,
    along: "y",
    markable: true,
  });
  // The header's cells: the corner over the rows' names first, which stays (over the columns scrolled
  // under it, so they land among themselves), then a build's each. A column held past the rows'
  // names or the table's end scrolls the others in from there.
  const table = useRef<HTMLTableElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const heads = useDragOrder<HTMLTableRowElement>({
    count: n + 1,
    arrange: (from, to) => movedTo(n + 1, from, to),
    landAt: (x, y, cells, at) => 1 + landInLines(x, y, cells.slice(1), at - 1),
    move: (from, to) => tabs.move(from - 1, to - 1),
    makeWay: "shift",
    along: "x",
    scrollIn: () => ({
      el: scroller.current!,
      from: table.current!.tHead!.rows[0].cells[0].getBoundingClientRect().right,
      to: scroller.current!.getBoundingClientRect().right,
    }),
    markable: true,
    movable: (i) => i > 0,
    withIt: (i) => table.current!.querySelectorAll<HTMLElement>(`td[data-col="${i - 1}"]`),
  });
  /** A column's cell's props: the one on screen tinted, another's shaded under the mouse and opened by a click (see the table's handlers), a dragged one's lifted, and its drag's; figures right-aligned ("r"), its name and its items to the left as the rows' names are. */
  const col = (c: Column, i: number, className = "") => ({
    ...notByFinger(heads.item(i + 1)),
    "data-col": i,
    className: `${className}${c.on ? " on" : " pick"}${hot === i ? " hot" : ""}${heads.drag?.from === i + 1 ? " dragging" : ""}`.trim(),
  });
  /** The column of what's under the pointer, none on the rows' names. */
  const at = (e: { target: EventTarget }) => {
    const cell = (e.target as Element).closest<HTMLElement>("[data-col]");
    return cell ? Number(cell.dataset.col) : null;
  };
  // Where the columns scroll, a fade at the side there's more to scroll to.
  const [more, setMore] = useState({ left: false, right: false });
  const measure = () => {
    const el = scroller.current;
    if (!el) return;
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 };
    setMore((m) => (m.left === next.left && m.right === next.right ? m : next));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(scroller.current!);
    return () => ro.disconnect();
  }, []);
  const cell = (c: Column, i: number, v: number | undefined, base: number | undefined, digits = 0, unit = "") => (
    <td key={c.id} {...col(c, i, "r")}>
      {v == null ? "–" : `${fmt(v, digits)}${unit}`}
      <Delta v={i ? v : undefined} base={base} digits={digits} unit={unit === "%" ? " pts" : unit} room />
    </td>
  );
  const figures: [string, (r: SimResult) => number | undefined, number, string][] = [
    ["Total damage", (r) => r.totalDamage, 0, ""],
    ["Of target health", (r) => r.percentOfHp * 100, 1, "%"],
    ["Kill at", (r) => (r.killed ? r.killTime : undefined), 2, "s"],
    ["Duration", (r) => r.duration, 2, "s"],
    ["DPS", (r) => r.dps, 0, ""],
    ["Gold", (r) => r.gold, 0, ""],
  ];
  const rows: ReactNode[] = [
    <tr key="build">
      <th scope="row">Build</th>
      {columns.map((c, i) => (
        <td key={c.id} {...col(c, i)}>
          <span className="compare-build">
            {c.state.items.map((id, k) => id != null && <ItemIcon key={k} id={id} size="sm" />)}
            <Keystone runes={c.state.runes} />
          </span>
        </td>
      ))}
    </tr>,
    ...(page.ownCombos
      ? [
          <tr key="combo">
            <th scope="row">Combo</th>
            {columns.map((c, i) => (
              <td key={c.id} {...col(c, i, "r small compare-combo")}>
                {c.result?.combo ?? c.state.combo}
              </td>
            ))}
          </tr>,
        ]
      : []),
    ...figures.map(([label, value, digits, unit]) => (
      <tr key={label} className={label === "Total damage" ? "compare-total" : undefined}>
        <th scope="row">{label}</th>
        {columns.map((c, i) => cell(c, i, c.result ? value(c.result) : undefined, first ? value(first) : undefined, digits, unit))}
      </tr>
    )),
    <tr key="sources" className="compare-section">
      <th scope="row">Damage by source</th>
      {columns.map((c, i) => (
        <td key={c.id} {...col(c, i)} />
      ))}
    </tr>,
    ...[...sources.entries()]
      .sort((a, b) => b[1].most - a[1].most)
      .map(([key, s]) => (
        <tr key={key}>
          <th scope="row">
            <SourceName source={s.source} label={s.label} champion={state.champion} icon={s.icon} />
          </th>
          {columns.map((c, i) => cell(c, i, dealt(c, key), dealt(columns[0], key) ?? 0))}
        </tr>
      )),
  ];
  return (
    <div className="stack" style={{ gap: 10, marginTop: 14 }}>
      {/* The bars' scale is under them all, none's own: a row dragged is as tall wherever it is. */}
      <div>
        <div ref={bars.box} className="compare-bars">
          {columns.map((c, i) => (
            // The whole row opens its build, its name the keys' way to: the button's click is the row's.
            <div
              key={c.id}
              className={`compare-bar${c.on ? " on" : ""}${bars.drag?.from === i ? " dragging" : ""}`}
              role="group"
              aria-label={c.name}
              {...notByFinger(bars.item(i))}
              onClick={c.on ? undefined : () => tabs.select(i)}
            >
              <div className="row compare-head">
                <button className="compare-name" aria-pressed={c.on} title={`${c.on ? "On screen" : `Open ${c.name}`}; drag its row to move it`}>
                  {c.name}
                </button>
                {c.result && (
                  <span className="small secondary num">
                    {fmt(c.result.totalDamage)} · {c.result.duration.toFixed(2)}s · {fmt(c.result.dps)} DPS · {fmt(c.result.gold)}g
                  </span>
                )}
                {c.result?.killed && (
                  <span className="small secondary compare-kill">
                    <span className="kill">kill at {c.result.killTime!.toFixed(2)}s</span>
                    {overkill(c.result) >= 0.5 && ` · overkill ${fmt(overkill(c.result))}`}
                  </span>
                )}
              </div>
              {c.result ? (
                <HpBar
                  sources={c.result.bySource}
                  events={c.result.events}
                  by={by}
                  maxHp={c.result.target.maxHp}
                  startHp={c.result.target.startHp}
                  champion={c.result.champion.id}
                  executes={c.result.executeLines}
                  axis={false}
                />
              ) : (
                <div className="notice warn small">{c.error ?? "Doesn't simulate."}</div>
              )}
            </div>
          ))}
        </div>
        <HpScale maxHp={result.target.maxHp} />
      </div>
      {controls}
      <div className={`compare-scroll${more.left ? " more-left" : ""}${more.right ? " more-right" : ""}`}>
        <div ref={scroller} className="table-scroll compare-table" onScroll={measure}>
          <table
            ref={table}
            className="data"
            aria-label="Compared builds"
            style={{ "--builds": columns.length } as CSSProperties}
            onPointerOver={(e) => setHot(e.pointerType === "mouse" ? at(e) : null)}
            onPointerLeave={() => setHot(null)}
            onClick={(e) => {
              const i = at(e);
              if (i != null && i !== page.active) tabs.select(i);
            }}
          >
            <colgroup>
              <col className="names" />
              {columns.map((c) => (
                <col key={c.id} />
              ))}
            </colgroup>
            <thead>
              <tr ref={heads.box}>
                <th />
                {columns.map((c, i) => (
                  <th key={c.id} {...col(c, i)} title={`${c.on ? "On screen" : `Open ${c.name}`}; drag its column to move it`}>
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{all ? rows : rows.slice(0, PEEK)}</tbody>
          </table>
        </div>
        {!all && <div className="compare-veil" />}
      </div>
      <button className="iv-more" aria-expanded={all} onClick={() => setAll(!all)}>
        <span>
          <Chevron />
          {all ? "Show less" : "Show more"}
        </span>
      </button>
    </div>
  );
}
