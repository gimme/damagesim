// What every card shares: its frame, a field under its label and a field's reset, number formatting,
// prop merging, undo and a chevron. Icons, pickers, hover cards and drag and drop have their own files.

import { useId, useRef, useState, type ReactNode, type RefObject } from "react";

export function Card({ title, right, children }: { title: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <h2>
        {title}
        {right && <span className="right">{right}</span>}
      </h2>
      {children}
    </section>
  );
}

/** A card's title, with the name of the build what's in it is the own of, while there are several. */
export const BuildTitle = ({ title, build }: { title: string; build?: string }) => (
  <>
    {title} {build && <span className="build-of">{build}</span>}
  </>
);

/** A chevron pointing down: Show more's and the comparison's fold's, turned by their CSS as they open, and a sorted column's. */
export const Chevron = () => (
  <svg className="chevron" viewBox="0 0 10 10" aria-hidden>
    <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * A field's reset: there only while the field is off its default, so it says that it is, and a click
 * puts the default back, `to` in its tooltip. It stands where there's room without it (after the
 * field's label, or at the end of the label's room before the field), so nothing moves as it comes
 * and goes. With the keyboard the focus goes on to `field`, as the button goes.
 */
export const ResetButton = ({ label, to, onReset, field }: { label: string; to: string; onReset: () => void; field?: RefObject<HTMLElement | null> }) => (
  <button
    className="reset"
    aria-label={`Reset ${label}`}
    title={`Changed. Reset to the default: ${to}`}
    onClick={(e) => {
      if (e.currentTarget.matches(":focus-visible")) field?.current?.focus();
      onReset();
    }}
  >
    <svg viewBox="0 0 16 16" aria-hidden>
      <path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3 2.4v2.9h2.9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>
);

/** A field under its label, the field given the id the label is for; `reset` after the label (a ResetButton, while the field is off its default). */
export function Field({ label, reset, children }: { label: ReactNode; reset?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <span className="field-head">
        <label htmlFor={id}>{label}</label>
        {reset}
      </span>
      {children(id)}
    </div>
  );
}

/** A number under its label. With `dflt`, what it is unless changed, its reset while it's another. */
export function NumberField({
  label,
  value,
  onChange,
  step = 1,
  min,
  max,
  width,
  dflt,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  width?: number;
  dflt?: number;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <Field
      label={label}
      reset={dflt !== undefined && value !== dflt && <ResetButton label={label} to={String(dflt)} onReset={() => onChange(dflt)} field={field} />}
    >
      {(id) => (
        <input
          id={id}
          ref={field}
          type="number"
          value={Number.isFinite(value) ? value : 0}
          step={step}
          min={min}
          max={max}
          style={width ? { width } : undefined}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      )}
    </Field>
  );
}

export const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }) : "–");

/** One element's props from several sources: the handlers for the same event all run, in order. */
export function mergeProps(...all: Record<string, unknown>[]) {
  const out: Record<string, unknown> = {};
  for (const props of all)
    for (const [k, v] of Object.entries(props)) {
      const was = out[k];
      out[k] = /^on[A-Z]/.test(k) && typeof was === "function" && typeof v === "function" ? (...a: unknown[]) => (was(...a), v(...a)) : v;
    }
  return out;
}

/**
 * Undo and redo for a value, whatever changes it: each change that isn't an undo or redo is a step
 * back, and drops the steps forward. `set` puts a value back. The last 100 steps are kept.
 */
export function useHistory<T>(value: T, set: (v: T) => void, same: (a: T, b: T) => boolean) {
  const [h, setH] = useState({ past: [] as T[], future: [] as T[], at: value });
  if (h.at !== value) setH(same(h.at, value) ? { ...h, at: value } : { past: [...h.past, h.at].slice(-100), future: [], at: value });
  const go = (from: T[], to: T[], back: boolean) => {
    const v = from[from.length - 1];
    const rest = { from: from.slice(0, -1), to: [...to, h.at] };
    setH(back ? { past: rest.from, future: rest.to, at: v } : { past: rest.to, future: rest.from, at: v });
    set(v);
  };
  return {
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
    undo: () => h.past.length && go(h.past, h.future, true),
    redo: () => h.future.length && go(h.future, h.past, false),
  };
}
