// The Target card: a preset, a champion with items, or your own numbers, as base + bonus = total.

import { useRef, useState } from "react";
import { DATA } from "../data.ts";
import { BootsGlyph, ItemIcon } from "./icons.tsx";
import { ChampionPicker, ItemPicker } from "./pickers.tsx";
import { ItemTip, useHoverCard } from "./hover.tsx";
import { Card, Field, NumberField, ResetButton, fmt, mergeProps } from "./common.tsx";
import { landInLines, movedTo, useDragOrder } from "./drag.tsx";
import {
  TARGET_MODES,
  TARGET_PLAIN,
  isQuestBoots,
  targetAdd,
  targetBuy,
  targetPlace,
  typicalSlots,
  type Set,
  type TargetMode,
  type TargetState,
  type TargetStats,
  type UIState,
} from "../state.ts";
import { isBoots } from "../slots.ts";
import { BUILD_LEVELS, ITEMS_BY_LEVEL_RULE, TARGET_PRESETS, itemsAtLevel, presetShardHp, type TargetPreset } from "../../engine/presets.ts";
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

/** A preset target with `build` in place of its typical one, or with the typical one: for undefined, and for a build that is it. */
function withPresetBuild(t: TargetState, build: (number | null)[] | undefined): TargetState {
  if (t.mode === "champion" || t.mode === "custom") return t;
  const { build: _, ...rest } = t;
  const typical = typicalSlots(DATA, t.mode);
  return build && !(build.length === typical.length && build.every((x, i) => x === typical[i])) ? { ...rest, build } : rest;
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
            <TargetItems items={t.items} questBoots={state.settings.questBoots} onChange={(items) => upd({ items })} />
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

/** What the order of a target's items is for. */
const ORDER_TIP = "Item value orders a set's items against what the target has bought by each level.";

/** What of its build a target has at a level that buys `n` of its six: "its boots and 2 items". */
const boughtText = (n: number) => (n === 0 ? "no items yet" : n === 1 ? "its boots" : `its boots and ${n === 6 ? "all 5" : n - 1} item${n === 2 ? "" : "s"}`);

/** An item slot that holds no health or resists: a damage item. */
const PlainSlot = () => (
  <svg className="plain-glyph" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M7 9.5V3.2L8 1.8l1 1.4v6.3M5 10h6M8 10v4" />
  </svg>
);

/**
 * A preset's build: six slots that are always there, its boots' and then its five items', each over
 * the level it's bought at (BUILD_LEVELS: 7, then 9, 11, 14, 16 and 18). The target has the ones its
 * level has reached; the rest are faded, and come as its level rises. That's so for the typical
 * build and for one of your own alike: a change to a slot changes what it buys at that level, not
 * how many it has. A slot holds an item, or one without health or resists (a damage item, boots
 * without resists), which is what a click on an item leaves; a click on one of those opens the shop
 * for that slot, the boots' slot's with boots alone, and a pair of boots bought for another goes to
 * the boots' slot (targetPlace). An item is dragged, or with it focused moved by the arrow keys, to
 * another of the five items' levels, the others making way; the boots stay first. Where the preset
 * has defensive items it commonly buys (the squishy's), they're on a line below, each added with a
 * click: boots in the boots' slot, another in the first slot free (targetAdd).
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
  const slots = build ?? typicalSlots(DATA, preset);
  const n = slots.length;
  const has = itemsAtLevel(level);
  const options = (def.options ?? []).map((x) => findItem(DATA, x).id).filter((id) => !slots.includes(id));
  /** The slot the shop is open for. */
  const [picking, setPicking] = useState<number | null>(null);
  const hover = useHoverCard();
  const change = (b: (number | null)[] | null) => {
    hover.hide();
    if (b) onChange(b);
  };
  const order = useDragOrder<HTMLDivElement>({
    count: n,
    arrange: (from, to) => movedTo(n, from, to),
    landAt: landInLines,
    move: (from, to) => {
      setPicking(null);
      change(movedTo(n, from, to).map((j) => slots[j]));
    },
    along: "x",
    // The boots' slot stays first; the five after it change places, one without health or resists too.
    movable: (i) => i > 0,
    canMove: (_, to) => to > 0,
    onPick: hover.hide,
  });
  // Where each slot is while one is dragged: it shows as what it would be there, bought or not yet.
  const placed = order.drag ? movedTo(n, order.drag.from, order.drag.to) : null;
  const when = (at: number) => (at < has ? `Bought at lvl ${BUILD_LEVELS[at]}.` : `Bought at lvl ${BUILD_LEVELS[at]}: not yet, at lvl ${level}.`);
  const tip = (id: number | null, i: number, at: number) =>
    id === null ? (
      <div className="item-tip">
        <div>{i === 0 ? "Boots without armor or magic resist." : "A damage item: no health, armor or magic resist."}</div>
        <div className="it-foot muted">
          {when(at)} Click to pick {i === 0 ? "a pair of boots" : "an item"} for it.
        </div>
      </div>
    ) : (
      <ItemTip id={id} foot={`Only its stats count on a target. ${when(at)} Click to remove it${i === 0 ? "" : ", drag it to another level"}.`} />
    );
  return (
    <div className="target-field">
      <span className="small secondary">Items</span>
      <div className="stack" style={{ gap: 4 }}>
        <div className="stack picker-host" style={{ gap: 4 }}>
          <div className="target-build">
            <div ref={order.box} className="target-slots">
              {slots.map((id, i) => {
                const at = placed ? placed.indexOf(i) : i;
                return (
                  <button
                    key={i}
                    className={`btn target-slot${id === null ? " plain" : ""}${at < has ? "" : " later"}${order.drag?.from === i ? " dragging" : ""}${picking === i ? " picking" : ""}`}
                    aria-label={id === null ? `Pick ${i === 0 ? "boots" : "an item"} for level ${BUILD_LEVELS[i]}` : `Remove ${DATA.items[id]?.name}`}
                    aria-expanded={id === null ? picking === i : undefined}
                    aria-keyshortcuts={i > 0 ? "ArrowLeft ArrowRight" : undefined}
                    {...mergeProps(order.item(i), hover.bind(tip(id, i, at)), {
                      onClick: () => {
                        hover.hide();
                        if (id === null) return setPicking((p) => (p === i ? null : i));
                        setPicking(null);
                        onChange(slots.map((x, j) => (j === i ? null : x)));
                      },
                    })}
                  >
                    {id !== null ? <ItemIcon id={id} size="sm" /> : i === 0 ? <BootsGlyph /> : <PlainSlot />}
                  </button>
                );
              })}
            </div>
            {/* The level each slot is bought at, under it: the slots change places over them. */}
            <div className="target-levels small" aria-hidden>
              {BUILD_LEVELS.map((l, i) => (
                <span key={l} className={i < has ? "" : "muted"}>
                  {i === 0 && <span className="muted">lvl </span>}
                  {l}
                </span>
              ))}
            </div>
          </div>
          {options.length > 0 && (
            <div className="row target-options" style={{ gap: 4 }}>
              <span className="small muted">Defensive options:</span>
              {/* Together on a line: under their label where the card is narrow. */}
              <span className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                {options.map((id) => (
                  <button
                    key={id}
                    className="btn small target-item offered option"
                    aria-label={`Add ${DATA.items[id]?.name}`}
                    disabled={!targetAdd(DATA, slots, id)}
                    onClick={() => {
                      setPicking(null);
                      change(targetAdd(DATA, slots, id));
                    }}
                    {...hover.bind(
                      <ItemTip
                        id={id}
                        foot={`Only its stats count on a target. Click to add it: ${isBoots(id) ? "as its boots" : "in its first slot without health or resists"}.`}
                      />,
                    )}
                  >
                    <ItemIcon id={id} size="sm" />
                  </button>
                ))}
              </span>
            </div>
          )}
          {picking !== null && (
            <ItemPicker
              onPick={(id) => {
                change(targetPlace(DATA, slots, picking, id));
                setPicking(null);
              }}
              onClose={() => setPicking(null)}
              bootsOnly={picking === 0}
              // Both tiers with the setting: the quest is yours, the enemy may not have done it.
              offers={(id) => questBoots || !isQuestBoots(DATA, id)}
            />
          )}
        </div>
        {hover.node}
        <div className="small muted">
          <span title={`Items by level: ${ITEMS_BY_LEVEL_RULE}. ${ORDER_TIP}`}>
            {build ? "Your build" : "Typical build"}: {boughtText(has)} at lvl {level}
            {!build && has > 0 && slots.slice(0, has).every((x) => x === null) ? ", none defensive" : ""}.
          </span>
          {build && (
            <>
              {" "}
              <button className="btn ghost small inline" onClick={() => onChange(undefined)}>
                Use the typical build
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A champion target's items, the ones you pick, in the order it buys them: click one to remove it;
 * drag it, or with it focused press an arrow key, to move it among the others. + item, after them,
 * opens the shop for one more, up to six; a pair of boots takes the place of the pair it has
 * (targetBuy).
 */
function TargetItems({ items, questBoots, onChange }: { items: number[]; questBoots: boolean; onChange: (s: number[]) => void }) {
  const [open, setOpen] = useState(false);
  const hover = useHoverCard();
  const order = useDragOrder<HTMLDivElement>({
    count: items.length,
    arrange: (from, to) => movedTo(items.length, from, to),
    landAt: landInLines,
    move: (from, to) => onChange(movedTo(items.length, from, to).map((j) => items[j])),
    onPick: hover.hide,
  });
  return (
    <div className="picker-host">
      <div ref={order.box} className="row target-items" style={{ gap: 4 }}>
        {items.map((id, i) => (
          <button
            key={i}
            className={`btn small target-item${order.drag?.from === i ? " dragging" : ""}`}
            aria-label={`Remove ${DATA.items[id]?.name}`}
            aria-keyshortcuts="ArrowLeft ArrowRight"
            {...mergeProps(order.item(i), hover.bind(<ItemTip id={id} foot="Only its stats count on a target. Click to remove it, drag it to reorder." />), {
              onClick: () => {
                hover.hide();
                onChange(items.filter((_, j) => j !== i));
              },
            })}
          >
            <ItemIcon id={id} size="sm" />
            <span className="muted">✕</span>
          </button>
        ))}
        {items.length < 6 && (
          <button className="btn small target-add" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            + item
          </button>
        )}
      </div>
      {hover.node}
      {open && (
        <ItemPicker
          onPick={(id) => {
            const next = targetBuy(DATA, items, id);
            if (next.length <= 6) onChange(next);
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
