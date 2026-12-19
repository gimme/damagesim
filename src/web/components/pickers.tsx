// The champion search and the item shop.

import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { DATA } from "../data.ts";
import { ChampIcon, ItemIcon } from "./icons.tsx";
import { ItemTip, useHoverCard } from "./hover.tsx";
import type { ItemData } from "../../engine/data-types.ts";
import type { Sim } from "../../engine/sim.ts";
import { builtFrom } from "../../engine/analysis.ts";
import { isUpgraded } from "../../engine/gamedata.ts";
import { stackedStats } from "../../engine/items.ts";
import { search } from "../search.ts";

/** With `href`, each option is a link to the champion's page: a plain click picks it here, as Enter does; any other click is the browser's. */
export function ChampionPicker({
  value,
  onChange,
  label = "Champion",
  href,
}: {
  value: string;
  onChange: (id: string) => void;
  label?: string;
  href?: (id: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    return search(DATA.championIndex, (c) => c.name, q);
  }, [q]);
  useEffect(() => {
    const close = (e: globalThis.MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQ("");
  };
  // As a combobox: the focus stays in the field after a pick, which then shows the champion with the
  // list closed, as after Escape; a click, an arrow key or typing opens the list again, and what's
  // typed starts a new search.
  const startSearch = (text: string) => {
    setOpen(true);
    setQ(text);
    setActive(0);
  };
  const champ = DATA.champions[value];
  return (
    <div className="picker" ref={ref}>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <ChampIcon id={value} size="lg" />
        <input
          type="search"
          style={{ flex: 1 }}
          aria-label={label}
          placeholder={champ?.name ?? "Search champion"}
          value={open ? q : (champ?.name ?? value)}
          onFocus={() => startSearch("")}
          onClick={() => !open && startSearch("")}
          // Closed, the field held the champion's name: only what was typed counts (nothing, for a deletion).
          onChange={(e) => startSearch(open ? e.target.value : ((e.nativeEvent as InputEvent).data ?? ""))}
          onKeyDown={(e) => {
            // A search field's Escape also empties it, which would open the list again.
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
            } else if (!open) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") startSearch("");
            } else if (e.key === "ArrowDown") setActive((a) => Math.min(list.length - 1, a + 1));
            else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
            else if (e.key === "Enter" && list[active]) pick(list[active].id);
          }}
        />
      </div>
      {open && (
        <div className="picker-list" role="listbox">
          {list.map((c, i) => {
            const option = { role: "option", "aria-selected": i === active, className: "picker-option", onMouseEnter: () => setActive(i) };
            const body = (
              <>
                <ChampIcon id={c.id} size="sm" />
                <span style={{ flex: 1 }}>{c.name}</span>
              </>
            );
            // Without taking the focus from the field.
            return href ? (
              <a
                key={c.id}
                {...option}
                href={href(c.id)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  pick(c.id);
                }}
              >
                {body}
              </a>
            ) : (
              <div
                key={c.id}
                {...option}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(c.id);
                }}
              >
                {body}
              </div>
            );
          })}
          {!list.length && (
            <div className="muted small" style={{ padding: 8 }}>
              No champion matches “{q}”.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const isBoots = (i: ItemData) => i.tags.includes("Boots");

/** The shop's categories, toggles: each one on narrows the list to the items with its stat, so AP and Haste list those with both. */
const ITEM_FILTERS: { label: string; test: (i: ItemData) => boolean }[] = [
  { label: "AP", test: (i) => !!i.stats.ap },
  { label: "AD", test: (i) => !!i.stats.ad },
  // Yun Tal Wildarrows' is its passive's.
  { label: "Crit", test: (i) => !!i.stats.critChance || !!stackedStats(i).critChance },
  { label: "Attack speed", test: (i) => !!i.stats.attackSpeed },
  { label: "Haste", test: (i) => !!i.stats.abilityHaste },
  { label: "Lethality", test: (i) => !!i.stats.lethality || !!i.stats.armorPenPercent },
  { label: "Magic pen", test: (i) => !!i.stats.magicPenFlat || !!i.stats.magicPenPercent },
  { label: "Health", test: (i) => !!i.stats.hp },
  { label: "Boots", test: isBoots },
];

/** What the shop sells. */
const SHOP_ITEMS: ItemData[] = Object.values(DATA.items).filter(
  (i) => (i.inStore || isUpgraded(i.id)) && !i.requiredChampion && i.gold.total > 0 && !i.tags.includes("Consumable") && !i.tags.includes("Trinket"),
);

/**
 * The shop: every item, the dearest first at the price it shows, then by name. `bootsOnly`: for the
 * boots slot, which lists boots alone, without categories; `offers`: which of the items it sells, as
 * the tier 3 boots setting has it; `build`: the items an item's price leaves out, those it's built
 * from; `searchRef`: its search field, which has the focus as it opens, for what gives it the focus
 * again.
 */
export function ItemPicker({
  onPick,
  onClose,
  sim,
  bootsOnly,
  offers,
  build,
  searchRef,
}: {
  onPick: (id: number) => void;
  onClose: () => void;
  sim?: Sim | null;
  bootsOnly?: boolean;
  offers: (id: number) => boolean;
  build?: (number | null)[];
  searchRef?: Ref<HTMLInputElement>;
}) {
  const hover = useHoverCard();
  const [q, setQ] = useState("");
  const [on, setOn] = useState<readonly number[]>([]);
  const toggle = (k: number) => setOn((was) => (was.includes(k) ? was.filter((x) => x !== k) : [...was, k]));
  const price = (i: ItemData) => i.gold.total - (build ? builtFrom(DATA, build, i.id).reduce((sum, k) => sum + DATA.items[build[k]!].gold.total, 0) : 0);
  // A search keeps this order among its equally good matches.
  const list = search(
    SHOP_ITEMS.filter((i) => (!bootsOnly || isBoots(i)) && offers(i.id) && on.every((k) => ITEM_FILTERS[k].test(i)))
      .map((item) => ({ item, price: price(item) }))
      .sort((a, b) => b.price - a.price || a.item.name.localeCompare(b.item.name)),
    (o) => o.item.name,
    q,
  );
  // Enter buys the top match, marked while there's a search.
  const top = q.trim() ? list[0]?.item.id : undefined;
  // It drops down over what's below its parent, which holds what opens it (a build's slots). A press
  // anywhere else closes it, right above it too, between the slots or beside them: only one in the
  // shop, or on a key of its parent's (a slot, whose own it is to open the shop for itself, or to
  // close it), leaves it open. Escape closes it too.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: globalThis.MouseEvent) => {
      const [shop, at] = [ref.current, e.target];
      if (!shop || !(at instanceof Element)) return onClose();
      const key = at.closest("button, [role=button]");
      if (!shop.contains(at) && !(key && shop.parentElement?.contains(key))) onClose();
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);
  return (
    <div className="item-picker" ref={ref} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="row">
        <input
          ref={searchRef}
          type="search"
          autoFocus
          placeholder="Search items"
          aria-label="Search items"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ flex: "1 1 140px" }}
          onKeyDown={(e) => e.key === "Enter" && top !== undefined && onPick(top)}
        />
        <button className="btn ghost small" onClick={onClose} aria-label="Close item picker">
          ✕
        </button>
      </div>
      {!bootsOnly && (
        <div className="row" role="group" aria-label="Categories" style={{ marginTop: 6, gap: 4 }}>
          {ITEM_FILTERS.map((f, k) => (
            <button key={f.label} className="btn small" aria-pressed={on.includes(k)} onClick={() => toggle(k)}>
              {f.label}
            </button>
          ))}
        </div>
      )}
      {list.length ? (
        <div className="item-grid">
          {list.map(({ item: i, price }) => (
            <button
              key={i.id}
              className={`item-option${i.id === top ? " top" : ""}`}
              onClick={() => onPick(i.id)}
              {...hover.bind(<ItemTip id={i.id} sim={sim} />)}
            >
              <ItemIcon id={i.id} size="sm" />
              <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                <span className="name">{i.name}</span>
                <span className="muted small">{price}g</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="muted small" style={{ marginTop: 8 }}>
          No item matches.
        </div>
      )}
      {hover.node}
    </div>
  );
}
