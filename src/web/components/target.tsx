// The Target card: a preset, a champion with items, or your own numbers, as base + bonus = total.

import { useRef, useState } from "react";
import { DATA } from "../data.ts";
import { ItemIcon } from "./icons.tsx";
import { ChampionPicker, ItemPicker } from "./pickers.tsx";
import { ItemTip, useHoverCard } from "./hover.tsx";
import { Card, Field, NumberField, ResetButton, fmt, mergeProps } from "./common.tsx";
import { landInLines, movedTo, useDragOrder } from "./drag.tsx";
import { TARGET_MODES, TARGET_PLAIN, isQuestBoots, targetBuy, type Set, type TargetMode, type TargetState, type TargetStats, type UIState } from "../state.ts";
import { ITEMS_BY_LEVEL_RULE, TARGET_PRESETS, itemsAtLevel, levelForItems, presetShardHp, type TargetPreset } from "../../engine/presets.ts";
import type { SimResult } from "../../engine/sim.ts";
import { findItem } from "../../engine/gamedata.ts";

const MODE_LABEL: Record<TargetMode, string> = { squishy: "Squishy", fighter: "Fighter", tank: "Tank", champion: "Champion", custom: "Custom" };
const MODE_TITLE: Record<TargetMode, string> = {
  squishy: TARGET_PRESETS.squishy.description,
  fighter: TARGET_PRESETS.fighter.description,
  tank: TARGET_PRESETS.tank.description,
  champion: "A champion at a level, with the items you pick",
  custom: "Your own numbers, starting from the target you had",
};

const STAT_ROWS: { key: keyof TargetStats; label: string; step: number }[] = [
  { key: "hp", label: "Health", step: 100 },
  { key: "armor", label: "Armor", step: 5 },
  { key: "mr", label: "Magic resist", step: 5 },
];

/** A resolved target's base and bonus stats, whole numbers that add up to its rounded totals. */
function splitStats(t: SimResult["target"]): { base: TargetStats; bonus: TargetStats } {
  const total = { hp: Math.round(t.maxHp), armor: Math.round(t.armor), mr: Math.round(t.mr) };
  const bonus = { hp: Math.round(t.bonusHp), armor: Math.round(t.bonusArmor), mr: Math.round(t.bonusMr) };
  return { base: { hp: total.hp - bonus.hp, armor: total.armor - bonus.armor, mr: total.mr - bonus.mr }, bonus };
}

/**
 * The target in another mode: what the mode takes, the level and health from the one you had where
 * they carry over; Custom starts from the numbers of the target you had, Champion from Jinx with an
 * Infinity Edge. What the mode you leave had of its own goes with it.
 */
function targetIn(t: TargetState, mode: TargetMode, resolved?: SimResult["target"]): TargetState {
  if (mode === t.mode) return t;
  const hp = { hpPercent: t.hpPercent, damageReduction: t.damageReduction };
  const levelDiff = t.mode === "custom" ? 0 : t.levelDiff;
  if (mode === "custom")
    return { mode, ...(resolved ? splitStats(resolved) : { base: { hp: 1600, armor: 60, mr: 40 }, bonus: { hp: 400, armor: 20, mr: 10 } }), ...hp };
  if (mode === "champion") return { mode, levelDiff, champion: "Jinx", items: [3031], ...hp };
  return { mode, levelDiff, ...hp };
}

/** A preset target with `build` in place of its typical one, or with the typical one for undefined. */
function withPresetBuild(t: TargetState, build: (number | null)[] | undefined): TargetState {
  if (t.mode === "champion" || t.mode === "custom") return t;
  const { build: _, ...rest } = t;
  return build ? { ...rest, build } : rest;
}

export function TargetPanel({ state, set, resolved }: { state: UIState; set: Set; resolved?: SimResult["target"] }) {
  const t = state.target;
  const upd = (p: object) => set((s) => ({ ...s, target: { ...s.target, ...p } as TargetState }));
  const asPreset = t.mode !== "champion" && t.mode !== "custom" ? t : null;
  const preset = asPreset?.mode ?? null;
  const targetLevel = Math.max(1, Math.min(20, state.level + (t.mode === "custom" ? 0 : t.levelDiff)));
  const pick = (mode: TargetMode) => set((s) => ({ ...s, target: targetIn(s.target, mode, resolved) }));
  const stats = t.mode === "custom" ? { base: t.base, bonus: t.bonus } : resolved && splitStats(resolved);
  const shardHp = preset ? Math.round(presetShardHp(DATA, preset, targetLevel)) : 0;
  const level = useRef<HTMLInputElement>(null);
  const health = useRef<HTMLInputElement>(null);
  return (
    <Card title="Target">
      <div className="stack" style={{ gap: 10 }}>
        <div className="segmented fill" role="group" aria-label="Target">
          {TARGET_MODES.map((m) => (
            <button key={m} aria-pressed={t.mode === m} title={MODE_TITLE[m]} onClick={() => pick(m)}>
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        {t.mode === "champion" && <ChampionPicker label="Target champion" value={t.champion} onChange={(id) => upd({ champion: id })} />}
        {t.mode !== "custom" && (
          <div className="target-field">
            <span className="small secondary">Level</span>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input
                ref={level}
                type="range"
                min={-5}
                max={5}
                value={t.levelDiff}
                aria-label="Target level relative to yours"
                onChange={(e) => upd({ levelDiff: Number(e.target.value) })}
              />
              {/* As wide as it gets, its reset with it, so the slider is as long at every level */}
              <span className="target-level">
                {t.levelDiff !== TARGET_PLAIN.levelDiff && (
                  <ResetButton label="Target level" to="your level" onReset={() => upd({ levelDiff: TARGET_PLAIN.levelDiff })} field={level} />
                )}
                <strong className="num" title="Target level minus your level">
                  {t.levelDiff === 0 ? "same" : t.levelDiff > 0 ? `+${t.levelDiff}` : `−${-t.levelDiff}`} <span className="muted">(lvl {targetLevel})</span>
                </strong>
              </span>
            </div>
          </div>
        )}
        {asPreset && (
          <PresetItems
            preset={asPreset.mode}
            level={targetLevel}
            build={asPreset.build}
            questBoots={state.settings.questBoots}
            onChange={(b) => set((s) => ({ ...s, target: withPresetBuild(s.target, b) }))}
          />
        )}
        {t.mode === "champion" && (
          <div className="target-field">
            <span className="small secondary">Items</span>
            <TargetItems
              slots={t.items}
              questBoots={state.settings.questBoots}
              onChange={(items) => upd({ items: items.filter((x): x is number => x !== null) })}
            />
          </div>
        )}
        {stats && (
          <TargetStatsTable
            base={stats.base}
            bonus={stats.bonus}
            onChange={t.mode === "custom" ? (base, bonus) => upd({ base, bonus }) : undefined}
            note={
              t.mode === "custom"
                ? "Total = base + bonus. A total you type keeps the base and sets the bonus."
                : `Base: ${t.mode === "champion" ? DATA.champions[t.champion]?.name : `the average ${TARGET_PRESETS[preset!].label.toLowerCase()}`} at lvl ${targetLevel}. Bonus: the items' stats${shardHp ? ` and ${shardHp} health from rune shards` : ""}.`
            }
          />
        )}
        <div className="grid2">
          <Field
            label={`Current HP (${t.hpPercent}%)`}
            reset={
              t.hpPercent !== TARGET_PLAIN.hpPercent && (
                <ResetButton label="Current HP" to={`${TARGET_PLAIN.hpPercent}%`} onReset={() => upd({ hpPercent: TARGET_PLAIN.hpPercent })} field={health} />
              )
            }
          >
            {(id) => (
              <input id={id} ref={health} type="range" min={1} max={100} value={t.hpPercent} onChange={(e) => upd({ hpPercent: Number(e.target.value) })} />
            )}
          </Field>
          <NumberField
            label="Damage reduction %"
            value={Math.round(t.damageReduction * 100)}
            min={0}
            max={90}
            dflt={TARGET_PLAIN.damageReduction * 100}
            onChange={(v) => upd({ damageReduction: v / 100 })}
          />
        </div>
      </div>
    </Card>
  );
}

/**
 * A preset's items: its typical build for the target's level, with the items it buys later shown
 * faded, or the build you made from it. Removing, adding or moving an item makes it yours. Where the
 * typical build has no defensive items (the squishy's), the ones it commonly buys are faded beside
 * it, each added with a click.
 */
function PresetItems({
  preset,
  level,
  build,
  questBoots,
  onChange,
}: {
  preset: TargetPreset;
  level: number;
  build?: (number | null)[];
  questBoots: boolean;
  onChange: (b: (number | null)[] | undefined) => void;
}) {
  const def = TARGET_PRESETS[preset];
  const full = def.build.map((x) => (x === null ? null : findItem(DATA, x).id));
  const typical = full.slice(0, itemsAtLevel(level));
  const slots = build ?? typical;
  // What it buys later, where that has health or resists: an item without says nothing, faded.
  const later = build ? [] : full.flatMap((id, i) => (i >= typical.length && id !== null ? [{ id, level: levelForItems(i + 1)! }] : []));
  const options = (def.options ?? []).map((x) => findItem(DATA, x).id).filter((id) => !slots.includes(id));
  const bare = typical.every((x) => x === null);
  return (
    <div className="target-field">
      <span className="small secondary">Items</span>
      <div className="stack" style={{ gap: 4 }}>
        <TargetItems slots={slots} later={later} options={options} questBoots={questBoots} onChange={onChange} />
        <div className="small muted">
          {build ? (
            <>
              <span title={`${ORDER_TIP} Items by level: ${ITEMS_BY_LEVEL_RULE}.`}>Your build, in the order it's bought.</span>{" "}
              <button className="btn ghost small inline" onClick={() => onChange(undefined)}>
                Use the typical build
              </button>
            </>
          ) : (
            <span title={`Items by level: ${ITEMS_BY_LEVEL_RULE}.`}>
              Typical build for lvl {level}
              {later.length
                ? `. The faded items come at lvl ${listJoin(
                    later
                      .map((x) => x.level)
                      .filter((x, i, a) => a.indexOf(x) === i)
                      .map(String),
                  )}.`
                : bare && options.length
                  ? ": no defensive items. Click a faded one to add it."
                  : typical.length === 6
                    ? ": all six items."
                    : "."}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** "a, b and c". */
const listJoin = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs.join(""));

const NO_DEFENSE_TIP = "Boots or a damage item: no health, armor or magic resist.";
/** What the order of a target's items is for. */
const ORDER_TIP = "Item value orders a set's items against what the target has bought by each level.";

/** An item slot that holds no health or resists. */
const PlainSlot = () => (
  <span className="icon sm plain-slot" aria-hidden>
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 9.5V3.2L8 1.8l1 1.4v6.3M5 10h6M8 10v4" />
    </svg>
  </span>
);

/**
 * A target's items, in the order it buys them: click one to remove it; drag it, or with it focused
 * press an arrow key, to move it among the others. Faded beside them, what a click adds: `later`,
 * items of its typical build it would buy at a higher level, and `options`, defensive items it
 * commonly buys. An item added takes the place of one without health or resists where the build has
 * one, boots that of its boots (targetBuy).
 */
function TargetItems({
  slots,
  later = [],
  options = [],
  questBoots,
  onChange,
}: {
  slots: (number | null)[];
  later?: { id: number; level: number }[];
  options?: number[];
  questBoots: boolean;
  onChange: (s: (number | null)[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const hover = useHoverCard();
  const order = useDragOrder<HTMLDivElement>({
    count: slots.length,
    arrange: (from, to) => movedTo(slots.length, from, to),
    landAt: landInLines,
    move: (from, to) => onChange(movedTo(slots.length, from, to).map((j) => slots[j])),
    onPick: hover.hide,
  });
  const name = (id: number | null) => (id === null ? "item without health or resists" : DATA.items[id]?.name);
  const bought = (id: number) => targetBuy(DATA, slots, id);
  const fits = (id: number) => bought(id).length <= 6;
  const add = (id: number) => {
    hover.hide();
    onChange(bought(id));
  };
  const tip = (id: number | null, action: string) =>
    id === null ? (
      <div className="item-tip">
        <div>{NO_DEFENSE_TIP}</div>
        <div className="it-foot muted">{action}</div>
      </div>
    ) : (
      <ItemTip id={id} foot={`Only its stats count on a target. ${action}`} />
    );
  return (
    <div className="picker-host">
      <div ref={order.box} className="row target-items" style={{ gap: 4 }}>
        {slots.map((id, i) => (
          <button
            key={i}
            className={`btn small target-item${order.drag?.from === i ? " dragging" : ""}`}
            aria-label={`Remove ${name(id)}`}
            aria-keyshortcuts="ArrowLeft ArrowRight"
            {...mergeProps(order.item(i), hover.bind(tip(id, "Click to remove it, drag it to reorder.")), {
              onClick: () => {
                hover.hide();
                onChange(slots.filter((_, j) => j !== i));
              },
            })}
          >
            {id === null ? <PlainSlot /> : <ItemIcon id={id} size="sm" />}
            <span className="muted">✕</span>
          </button>
        ))}
        {later.map((x) => (
          <button
            key={`later-${x.id}`}
            className="btn small target-item offered later"
            aria-label={`Add ${name(x.id)}, bought around level ${x.level}`}
            disabled={!fits(x.id)}
            onClick={() => add(x.id)}
            {...hover.bind(tip(x.id, `Bought around lvl ${x.level}; click to add it now.`))}
          >
            <ItemIcon id={x.id} size="sm" />
          </button>
        ))}
        {/* The options on a line of their own, after what the target has. */}
        {options.length > 0 && slots.length + later.length > 0 && <span className="target-break" aria-hidden />}
        {options.map((id) => (
          <button
            key={`option-${id}`}
            className="btn small target-item offered option"
            aria-label={`Add ${name(id)}`}
            disabled={!fits(id)}
            onClick={() => add(id)}
            {...hover.bind(tip(id, "A common defensive item; click to add it."))}
          >
            <ItemIcon id={id} size="sm" />
          </button>
        ))}
        {(slots.length < 6 || slots.includes(null)) && (
          <button className="btn small target-add" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            + item
          </button>
        )}
      </div>
      {hover.node}
      {open && (
        <ItemPicker
          onPick={(id) => {
            onChange(bought(id));
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
          // Both tiers with the setting: the quest is yours, the enemy may not have done it.
          offers={(id) => questBoots || !isQuestBoots(DATA, id)}
        />
      )}
    </div>
  );
}

/** A number field that changes its value on Enter or when it loses focus, not on every keystroke. */
function CommitNumber({ value, onCommit, ...props }: { value: number; onCommit: (v: number) => void; step?: number; min?: number; "aria-label": string }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null && text.trim() !== "" && Number.isFinite(Number(text))) onCommit(Number(text));
    setText(null);
  };
  return (
    <input
      type="number"
      {...props}
      value={text ?? value}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        else if (e.key === "Escape") setText(null);
      }}
    />
  );
}

/** Health, armor and MR as base + bonus = total; editable for custom numbers. */
function TargetStatsTable({
  base,
  bonus,
  onChange,
  note,
}: {
  base: TargetStats;
  bonus: TargetStats;
  onChange?: (base: TargetStats, bonus: TargetStats) => void;
  note: string;
}) {
  const nonNeg = (v: number) => Math.max(0, Math.round(v) || 0);
  return (
    <div className="stack" style={{ gap: 4 }}>
      <table className={`target-stats${onChange ? " editable" : ""}`}>
        <thead>
          <tr>
            <th />
            <th title="The champion's own stats at its level">Base</th>
            <th title="From items and runes. A few effects only count these, e.g. damage based on the target's bonus health.">Bonus</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {STAT_ROWS.map(({ key, label, step }) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              {onChange ? (
                <>
                  <td>
                    <input
                      type="number"
                      aria-label={`Base ${label.toLowerCase()}`}
                      min={0}
                      step={step}
                      value={base[key]}
                      onChange={(e) => onChange({ ...base, [key]: nonNeg(Number(e.target.value)) }, bonus)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      aria-label={`Bonus ${label.toLowerCase()}`}
                      min={0}
                      step={step}
                      value={bonus[key]}
                      onChange={(e) => onChange(base, { ...bonus, [key]: nonNeg(Number(e.target.value)) })}
                    />
                  </td>
                  <td>
                    <CommitNumber
                      aria-label={`Total ${label.toLowerCase()}`}
                      min={0}
                      step={step}
                      value={base[key] + bonus[key]}
                      onCommit={(v) => {
                        const total = nonNeg(v);
                        const b = Math.min(base[key], total);
                        onChange({ ...base, [key]: b }, { ...bonus, [key]: total - b });
                      }}
                    />
                  </td>
                </>
              ) : (
                <>
                  <td className="num">{fmt(base[key])}</td>
                  <td className="num">+{fmt(bonus[key])}</td>
                  <td className="num">
                    <strong>{fmt(base[key] + bonus[key])}</strong>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">{note}</div>
    </div>
  );
}
