// The Combo card: the steps as chips, dragged into order, with their variants and numbers; or typed as shorthand.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DATA } from "../data.ts";
import { Icon, sourceMark } from "./icons.tsx";
import { landInLines, useDragOrder } from "./drag.tsx";
import { BuildTitle, Card, mergeProps } from "./common.tsx";
import type { Set, UIState } from "../state.ts";
import type { CastSetting, Sim, SimResult } from "../../engine/sim.ts";
import {
  critMarking,
  fitCrit,
  formatCombo,
  hasPassiveStep,
  markCrit,
  parseCombo,
  settingKey,
  type AbilityStep,
  type AttackStep,
  type ComboStep,
  type CritMode,
} from "../../engine/combo.ts";
import { findItem } from "../../engine/gamedata.ts";
import { ENERGIZED_ITEMS, UNSEEN_ITEMS } from "../../engine/items.ts";
import { getKit } from "../../kits/index.ts";
import type { Slot } from "../../engine/effects.ts";

/** Moves step `from` to index `to` of the steps that remain without it. */
const moveStep = <T,>(steps: T[], from: number, to: number) => {
  const next = steps.filter((_, j) => j !== from);
  next.splice(to, 0, steps[from]);
  return next;
};

/**
 * A number a step sets (seconds a cast lasts or charges, the waves that hit, seconds to wait), typed
 * in its chip. Unset, the field is empty with the default as its placeholder, so a click types a
 * number from scratch; emptying it goes back to the default. A number outside what there can be
 * (the first hit, the most) counts as the nearest, and shows as it once the field is left.
 */
function StepNumber({
  value,
  placeholder,
  min = 0,
  max,
  step,
  unit,
  label,
  title,
  onChange,
}: {
  value?: number;
  placeholder: number;
  min?: number;
  max?: number;
  step: number;
  unit: string;
  label: string;
  title: string;
  onChange: (v?: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  // Room for the most it takes (1500 units).
  const digits = String(Math.round(max ?? 0)).length;
  return (
    <span className="step-number" title={title}>
      <input
        type="number"
        aria-label={label}
        style={digits > 3 ? { width: `${digits + 1.5}ch` } : undefined}
        value={text ?? value ?? ""}
        placeholder={String(Math.round(placeholder * 100) / 100)}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(Math.max(min, Math.min(step === 1 ? Math.round(v) : v, max ?? Infinity)));
        }}
        onBlur={() => {
          if (text?.trim() === "") onChange(undefined);
          setText(null);
        }}
        onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && e.currentTarget.blur()}
      />
      {unit}
    </span>
  );
}

const SETTING_TITLE: Record<Exclude<CastSetting["kind"], "count">, string> = {
  lasts: "How long it lasts, in seconds",
  stays: "How long the target stays in it, in seconds",
  held: "How long it charges, in seconds",
  distance: "How far the target stands, in units",
};

/** A cast's setting in its step (see CastSetting), or the number an attack takes in its. */
function CastSettingField({
  step,
  setting,
  onChange,
}: {
  step: AbilityStep | AttackStep;
  setting: CastSetting;
  onChange: (s: AbilityStep | AttackStep) => void;
}) {
  const num = (x: number) => String(Math.round(x * 100) / 100);
  // An ability step's number goes by what its cast sets; an attack's is its own field.
  let value: number | undefined;
  let withValue: (v?: number) => AbilityStep | AttackStep;
  if (step.type === "attack") {
    const { number, ...rest } = step;
    value = number;
    withValue = (v) => (v === undefined ? rest : { ...rest, number: v });
  } else {
    const key = settingKey(setting.kind);
    const { duration: _d, count: _c, distance: _x, ...rest } = step;
    value = step[key];
    withValue = (v) => (v === undefined ? rest : { ...rest, [key]: v });
  }
  return (
    <StepNumber
      value={value}
      placeholder={setting.value}
      min={setting.min}
      max={setting.max}
      step={setting.kind === "count" ? 1 : setting.kind === "distance" ? 25 : 0.25}
      unit={setting.unit}
      label={`${step.type === "attack" ? "AA" : step.slot} ${setting.unit === "s" ? "seconds" : setting.unit === "u" ? "distance" : setting.unit}`}
      // A count is of what its unit names: the waves that hit, the projectiles it destroys.
      title={`${setting.kind === "count" ? `How many ${setting.unit}` : SETTING_TITLE[setting.kind]}: ${num(setting.min)} to ${num(setting.max)}`}
      onChange={(v) => onChange(withValue(v))}
    />
  );
}

/**
 * A step's variant: the one it casts, tinted and with a chevron, opening the ability's variants to
 * pick from. A press on it that moves drags its step instead, as anywhere on the step.
 */
function VariantMenu({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onPick: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  // A press anywhere but in the list closes it, and on the button doesn't open it again.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const close = (e: globalThis.PointerEvent) => !list.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const at = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const show = () => {
    setActive(at);
    setOpen(true);
  };
  const done = (v?: string) => {
    setOpen(false);
    button.current?.focus();
    if (v != null && v !== value) onPick(v);
  };
  return (
    <span className="step-variant">
      <button
        ref={button}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${options[at].label}`}
        title="Variant"
        onPointerDown={() => (wasOpen.current = open)}
        onClick={() => {
          const was = wasOpen.current;
          wasOpen.current = false;
          if (was) setOpen(false);
          else show();
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          show();
        }}
      >
        {options[at].label}
        <svg viewBox="0 0 10 10" aria-hidden>
          <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div
          ref={list}
          className="step-variant-list"
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={(e) => {
            if (e.key === "Tab") return setOpen(false);
            if (e.key === "ArrowDown") setActive((a) => Math.min(options.length - 1, a + 1));
            else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
            else if (e.key === "Home") setActive(0);
            else if (e.key === "End") setActive(options.length - 1);
            else if (e.key === "Enter" || e.key === " ") done(options[active].value);
            else if (e.key === "Escape") done();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {options.map((o, k) => (
            <div
              key={o.value}
              id={`${id}-${k}`}
              role="option"
              aria-selected={k === at}
              className={k === active ? "active" : undefined}
              onPointerEnter={() => setActive(k)}
              onClick={() => done(o.value)}
            >
              {o.label}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

export function ComboBuilder({
  state,
  set,
  sim,
  result,
  builds,
}: {
  state: UIState;
  set: Set;
  sim: Sim | null;
  result: SimResult | null;
  /** While there are several builds: the one on screen's name, and whether each has its own combo. */
  builds?: { name: string; own: boolean; setOwn: (own: boolean) => void };
}) {
  const [text, setText] = useState(state.combo);
  // The combo shows as steps; the pencil turns it into its shorthand, typed in place, until Enter,
  // Escape or a click elsewhere.
  const [typing, setTyping] = useState(false);
  const startTyping = () => {
    setText(state.combo);
    setTyping(true);
  };
  const parsed = useMemo(() => {
    try {
      return { steps: parseCombo(state.combo), error: null as string | null };
    } catch (e) {
      return { steps: [] as ComboStep[], error: (e as Error).message };
    }
  }, [state.combo]);
  const textError = useMemo(() => {
    try {
      parseCombo(text);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [text]);
  const steps = parsed.steps;
  const commit = (next: ComboStep[]) => {
    const c = formatCombo(next);
    setText(c);
    set((s) => ({ ...s, combo: c }));
  };
  const kit = getKit(DATA.champions[state.champion]);
  const champ = DATA.champions[state.champion];
  const spellName = (slot: Slot) => (slot === "P" ? champ.passive.name : (champ.abilities.find((a) => a.slot === slot)?.spells[0]?.name ?? slot));
  const actives = (sim?.effects ?? []).filter((e) => e.active && e.source === "item");
  // Energize steps show the build's first Energized item, and are offered with one.
  const energizer = sim?.items.find((i) => ENERGIZED_ITEMS.includes(i.id));
  // Unseen steps likewise, with the item whose effect waits on having been unseen (Umbral Glaive).
  const stalker = sim?.items.find((i) => UNSEEN_ITEMS.includes(i.id));
  const hasP = hasPassiveStep(kit);
  // Crits aren't a setting: the buttons mark the steps that can crit (AA!, Q?), and show how they're
  // marked, none pressed when they differ; with no such step there are no buttons. New steps follow.
  const crits = critMarking(steps, kit);
  const setCrits = (mode: CritMode) => commit(steps.map((st) => markCrit(st, kit, mode)));
  const follow = (st: ComboStep) => (crits === "mixed" || crits === null ? fitCrit(st, kit) : markCrit(st, kit, crits));
  const add = (st: ComboStep) => commit([...steps, follow(st)]);
  // An item step's item; none when it isn't found.
  const stepItem = (st: ComboStep) => {
    if (st.type !== "item") return null;
    try {
      return findItem(DATA, st.item);
    } catch {
      return null;
    }
  };
  // A step as its shorthand, or for an item's active as its key names it: the active's name, the
  // item's while it isn't bought.
  const label = (st: ComboStep) => {
    const it = stepItem(st);
    return it ? (actives.find((e) => e.id === `item:${it.id}`)?.active?.label ?? it.name) : formatCombo([st]);
  };
  // A step's label in its chip, without the number its field shows.
  const chipLabel = (st: ComboStep) =>
    st.type === "ability"
      ? label({ ...st, duration: undefined, count: undefined, distance: undefined })
      : st.type === "attack"
        ? label({ ...st, number: undefined })
        : st.type === "wait"
          ? "wait"
          : label(st);
  // A step's label as its variant `key`, without the variant: crit marked as picking it would be.
  const variantLabel = (st: AbilityStep | AttackStep, key?: string) =>
    chipLabel({ ...(follow({ ...st, variant: key }) as AbilityStep | AttackStep), variant: undefined });
  // A step's icon, as its damage shows it in the results; none for a wait or an item not found.
  const icon = (source: string, name: string, size: "xs" | "sm", castPath?: string) => (
    <Icon src={sourceMark(source, name, state.champion, castPath).icon} label={name} size={size} />
  );
  // How each ability step was cast, by its index: in the form or state it was in (W:ruin in
  // Transcendent State), its icon and setting that one's. A key's step being dragged in looks like
  // the key, cast at the end of the combo. Nothing changes until a step is let go: one that changed
  // as it moved (Nidalee's Q gaining its distance field) would move what it's over, and its spot.
  const casts = new Map((result?.timeline ?? []).flatMap((t) => (t.index !== undefined ? [[t.index, t] as const] : [])));
  const castAt = (st: ComboStep, i: number) =>
    st.type !== "ability" ? undefined : i === steps.length ? result?.keyCasts[steps.length]?.[st.slot as Exclude<Slot, "P">] : casts.get(i);
  const asCast = (st: ComboStep, i: number) => {
    const variant = castAt(st, i)?.variant;
    return st.type === "ability" && !st.variant && variant ? { ...st, variant } : st;
  };
  const stepIcon = (st: ComboStep, i: number) => {
    if (st.type === "ability") return icon(st.slot, spellName(st.slot), "xs", castAt(st, i)?.icon ?? sim?.slotIcon(st.slot));
    if (st.type === "attack") return icon("AA", "Basic attack", "xs");
    if (st.type === "summoner") return icon("summoner:ignite", "Ignite", "xs");
    if (st.type === "energize") return energizer && icon(`item:${energizer.id}`, "Energize", "xs");
    if (st.type === "unseen") return stalker && icon(`item:${stalker.id}`, "Unseen", "xs");
    const it = stepItem(st);
    return it && icon(`item:${it.id}`, it.name, "xs");
  };
  // A key adds its step at the end, or dragged into the steps, where it's let go: meanwhile its step
  // is the last one shown, and lands among the others like a step moved there.
  const [incoming, setIncoming] = useState<ComboStep | null>(null);
  const shown = incoming ? [...steps, incoming] : steps;
  // A step is dragged to its new place, the others sliding aside to open the gap it will land in.
  // Arrow keys move a focused step, Delete removes it; focus stays on it, or on the next one.
  const order = useDragOrder({
    count: shown.length,
    arrange: (from, to) =>
      moveStep(
        shown.map((_, j) => j),
        from,
        to,
      ),
    landAt: landInLines,
    move: (from, to) => {
      setIncoming(null);
      commit(moveStep(shown, from, to));
    },
  });
  const drag = order.drag;
  // What the keys cast added at the end (Elise's Q after her R: Venomous Bite).
  const atEnd = result?.keyCasts[steps.length];
  const keys: { key: string; step: ComboStep; title: string; icon?: ReactNode; text: string }[] = [
    ...(["Q", "W", "E", "R"] as Slot[]).map((s) => ({
      key: s,
      step: { type: "ability", slot: s } as ComboStep,
      title: atEnd?.[s]?.name ?? spellName(s),
      icon: icon(s, atEnd?.[s]?.name ?? spellName(s), "sm", atEnd?.[s]?.icon ?? sim?.slotIcon(s)),
      text: s,
    })),
    ...(hasP
      ? [{ key: "P", step: { type: "ability", slot: "P" } as ComboStep, title: champ.passive.name, icon: icon("P", champ.passive.name, "sm"), text: "P" }]
      : []),
    { key: "AA", step: { type: "attack" }, title: "Basic attack", icon: icon("AA", "Basic attack", "sm"), text: "AA" },
    { key: "ignite", step: { type: "summoner", spell: "ignite" }, title: "Ignite", icon: icon("summoner:ignite", "Ignite", "sm"), text: "Ignite" },
    ...(energizer
      ? [
          {
            key: "energize",
            step: { type: "energize" } as ComboStep,
            title: "Energize: the next attack (or Voltaic's Galvanize) fires your Energized items",
            icon: icon(`item:${energizer.id}`, "Energize", "sm"),
            text: "Energize",
          },
        ]
      : []),
    ...(stalker
      ? [
          {
            key: "unseen",
            step: { type: "unseen" } as ComboStep,
            title: `Unseen: you've been out of sight, so the next attack has ${stalker.name}'s bonus damage`,
            icon: icon(`item:${stalker.id}`, "Unseen", "sm"),
            text: "Unseen",
          },
        ]
      : []),
    ...actives.map((e) => ({
      key: e.id,
      step: { type: "item", item: e.label } as ComboStep,
      title: `${e.label} active`,
      icon: icon(e.id, e.label, "sm"),
      text: e.active!.label,
    })),
    { key: "wait", step: { type: "wait" }, title: "Wait, 1 second unless you set it", text: "Wait" },
  ];

  return (
    <Card
      title={
        <>
          <BuildTitle title="Combo" build={builds?.own ? builds.name : undefined} />
          {builds && (
            <label className="combo-shared" title="One combo for every build, or each its own">
              <input type="checkbox" checked={!builds.own} onChange={(e) => builds.setOwn(!e.target.checked)} />
              Same for all builds
            </label>
          )}
        </>
      }
      right={
        <div className="row" style={{ gap: 6 }}>
          {crits !== null && (
            <>
              <span className="small secondary">Crits</span>
              <div
                className="segmented small"
                role="group"
                aria-label="Crits"
                title="Expected: hits that can crit deal their average damage. Always (!) or never (?): marks every step that can crit."
              >
                {(["expected", "always", "never"] as const).map((c) => (
                  <button key={c} aria-pressed={crits === c} onClick={() => setCrits(c)}>
                    {c}
                  </button>
                ))}
              </div>
            </>
          )}
          <button className="btn small" onClick={() => commit([])}>
            Clear
          </button>
        </div>
      }
    >
      {/* While typing, the keys add to the text without taking the focus from it */}
      <div className="combo-palette" onMouseDown={typing ? (e) => e.preventDefault() : undefined}>
        {keys.map((k) => (
          <button
            key={k.key}
            className="combo-key"
            title={k.title}
            {...order.source((on) => setIncoming(on ? follow(k.step) : null))}
            onClick={() => add(k.step)}
          >
            {k.icon}
            {k.text}
          </button>
        ))}
      </div>
      {!typing ? (
        <div
          className={`combo-seq ${incoming ? "receiving" : ""} ${incoming && !drag?.away ? "over" : ""}`}
          ref={order.box}
          style={{ marginTop: 10 }}
          role="list"
          aria-label="Combo sequence"
        >
          {shown.map((st, i) => {
            // Not those cast by themselves in a state (Yunara's W and E in Transcendent State). An
            // attack has its champion's (Jhin's 4th shot).
            const variants: [string, { label: string }][] =
              st.type === "ability"
                ? Object.entries(kit.abilities[st.slot]?.variants ?? {}).filter(([, v]) => v.when === undefined)
                : st.type === "attack"
                  ? Object.entries(kit.attack?.variants ?? {})
                  : [];
            const cast = asCast(st, i);
            const setting = cast.type === "ability" ? sim?.castSetting(cast) : cast.type === "attack" ? sim?.attackSetting() : null;
            const replace = (next: ComboStep) => commit(steps.map((x, j) => (j === i ? next : x)));
            // A step that does nothing now (its item sold, a P the champion hasn't) stays, muted, for when it applies again.
            const skip = sim?.skipReason(st);
            return (
              <span
                key={i}
                className={`chip ${drag?.from === i ? "dragging" : ""} ${drag?.from === i && drag.away ? "away" : ""} ${skip ? "inert" : ""}`}
                title={skip ? `Skipped: ${skip}` : undefined}
                role="listitem"
                tabIndex={0}
                aria-label={`Step ${i + 1} of ${steps.length}: ${label(st)}${skip ? `, skipped: ${skip}` : ""}. Arrow keys move it, Delete removes it.`}
                {...mergeProps(order.item(i), {
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.target !== e.currentTarget || (e.key !== "Delete" && e.key !== "Backspace")) return;
                    e.preventDefault();
                    order.focusLater(Math.min(i, steps.length - 2));
                    commit(steps.filter((_, j) => j !== i));
                  },
                })}
              >
                {stepIcon(st, i)}
                {variants.length > 0 && (st.type === "ability" || st.type === "attack") ? (
                  <VariantMenu
                    label={`${st.type === "ability" ? st.slot : "AA"} variant`}
                    value={st.variant ?? ""}
                    options={[{ value: "", label: variantLabel(st) }, ...variants.map(([k, v]) => ({ value: k, label: `${variantLabel(st, k)}: ${v.label}` }))]}
                    onPick={(v) => replace(follow({ ...st, variant: v || undefined }))}
                  />
                ) : (
                  <span
                    title={
                      skip
                        ? `Skipped: ${skip}`
                        : st.type === "ability"
                          ? spellName(st.slot)
                          : st.type === "item"
                            ? `${stepItem(st)?.name ?? st.item} active`
                            : undefined
                    }
                  >
                    {chipLabel(st)}
                  </span>
                )}
                {(st.type === "ability" || st.type === "attack") && setting && <CastSettingField step={st} setting={setting} onChange={replace} />}
                {st.type === "wait" && (
                  <StepNumber
                    value={st.seconds}
                    placeholder={1}
                    step={0.25}
                    unit="s"
                    label="Seconds to wait"
                    title="Seconds to wait"
                    onChange={(v) => replace(v === undefined ? { type: "wait" } : { ...st, seconds: v })}
                  />
                )}
                <button className="step-remove" aria-label="Remove step" tabIndex={-1} onClick={() => commit(steps.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </span>
            );
          })}
          {!steps.length && !(incoming && !drag?.away) && <span className="muted small">Click or drag abilities here to build a combo.</span>}
          <button
            className="combo-edit"
            style={drag ? { order: shown.length } : undefined}
            aria-label="Edit as text"
            title="Edit as text"
            onClick={startTyping}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M10.5 2.5l3 3L5.5 13.5H2.5v-3z M9 4l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      ) : (
        <input
          type="text"
          className="combo-text"
          aria-label="Combo shorthand"
          autoFocus
          value={text}
          onBlur={() => setTyping(false)}
          onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            try {
              parseCombo(e.target.value);
              set((s) => ({ ...s, combo: e.target.value }));
            } catch {
              // keep editing
            }
          }}
        />
      )}
      {typing && textError && (
        <div className="small" style={{ marginTop: 4, color: "var(--critical)" }}>
          {textError}
        </div>
      )}
      {parsed.error && <div className="notice warn small">{parsed.error}</div>}
    </Card>
  );
}
