// The Item value card: the item to rank in place of (the build's, in its address, followed as it moves and brought back by undo) and the empty slot to
// rank for (the card's own, for the next change to the build), the ranking sorted two ways, Show more, buying from a row or by dragging its item onto
// a slot, an item left out by its icon, the gold map, the ranking in DPS (the list, its cards, the map and the sets; in the address), every pair of
// boots for the boots slot (those that add nothing, or take damage away, too), what a card calls a hit, the components, ranked with their setting,
// an item's active, which it's ranked with and bought with, its step where it adds the most, unless its setting is off, and what's ranked again
// and what isn't: not for an item left out or put back, the item ranked in place of sold, or another empty slot.

import { test, expect, attrs, num, texts, DATA, jobsSent, watchWorker, type UI } from "./ui.ts";
import { defaultCandidates } from "../../src/engine/analysis.ts";

// Every step checks the ranking as the build then is.
test.use({ itemValue: true });

const parts = (ui: UI) => {
  const card = ui.card("Item value");
  // The items' rows: not the heading's, nor Show more's.
  const rows = card
    .getByRole("table")
    .getByRole("row")
    .filter({ has: ui.page.getByRole("cell") })
    .filter({ hasNot: ui.page.getByRole("button", { name: /^Show (more|less)$/ }) });
  return {
    card,
    slots: card.locator(".slots > .slot:not(.vacated)"),
    rows,
    names: () => texts(rows.locator(".iv-name")),
    perGold: async () => (await texts(rows.locator(".iv-pg"))).map(num),
    damage: async () => (await texts(rows.locator(".iv-dmg"))).map(num),
    caption: card.locator(".iv-caption"),
    /** Where each row's bar starts and ends, from its zero line, in pixels. */
    bars: () =>
      rows.evaluateAll((els) =>
        els.map((e) => {
          const zero = e.querySelector(".iv-zero")!.getBoundingClientRect().x;
          const b = e.querySelector(".iv-bars")!.getBoundingClientRect();
          return [b.left - zero, b.right - zero];
        }),
      ),
    /** The index of the slot ranked for. */
    ranked: async () => (await attrs(card.locator(".slots > .slot:not(.vacated)"), "aria-pressed")).indexOf("true"),
    /** The names of the build's items, by slot, as Items shows them. */
    build: async () =>
      (await attrs(ui.card("Items").locator(".slots > .slot:not(.vacated)"), "aria-label")).map(
        (l) => /^Item slot \d: (.*)\. Arrow keys/.exec(l!)?.[1] ?? null,
      ),
  };
};

const descending = (xs: number[]) => xs.every((x, i) => i === 0 || xs[i - 1] >= x);

/** The gold map, its dots (drawn with a 2px outline; a hovered one's ring is larger, r 9), and the y of its 0 line. */
const goldMap = (ui: UI) => {
  const map = ui.card("Item value").getByRole("img", { name: "Damage gained versus item cost" });
  const dots = map.locator('circle[stroke-width="2"]:not([r="9"])');
  return {
    map,
    dots,
    /** The dots' heights on the map, as drawn. */
    ys: async () => (await attrs(dots, "cy")).map(Number),
    zero: async () => Number(await map.locator("text", { hasText: /^0$/ }).getAttribute("y")) - 4,
    hover: async (i: number) => {
      const b = (await dots.nth(i).boundingBox())!;
      await ui.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    },
  };
};

test("ranking, sorting and buying", async ({ ui }) => {
  const { page, step } = ui;
  const { card, slots, rows, names, perGold, damage, caption, ranked, build } = parts(ui);
  let shown = 0;

  await step(
    "load: the next slot ranked, by damage per gold",
    () => ui.open(),
    async () => {
      await expect(caption).toHaveText("Next item");
      expect(await ranked()).toBe(2);
      // Every item listed adds damage: the bars start at the left, with no zero line.
      await expect(card.locator(".iv-zero")).toHaveCount(0);
      shown = await rows.count();
      expect(shown).toBeGreaterThan(0);
      expect(shown).toBeLessThanOrEqual(8);
      expect(descending(await perGold())).toBe(true);
      await expect(card.getByRole("columnheader", { name: "per 1000g", exact: true })).toHaveAttribute("aria-sort", "descending");
    },
  );
  await step(
    "Show more: more rows",
    () => card.getByRole("button", { name: "Show more" }).click(),
    async () => expect(await rows.count()).toBeGreaterThan(shown),
  );
  await step(
    "Show less: as before",
    () => card.getByRole("button", { name: "Show less" }).click(),
    () => expect(rows).toHaveCount(shown),
  );
  await step(
    "sort by damage",
    () => card.getByRole("button", { name: "damage", exact: true }).click(),
    async () => {
      expect(descending(await damage())).toBe(true);
      await expect(card.getByRole("columnheader", { name: "damage", exact: true })).toHaveAttribute("aria-sort", "descending");
    },
  );
  await step(
    "sort per 1000g",
    () => card.getByRole("button", { name: "per 1000g", exact: true }).click(),
    async () => expect(descending(await perGold())).toBe(true),
  );
  const second = (await names())[1];
  await step(
    "hover a row's item: its card names it, a click buys",
    () => rows.nth(1).locator(".iv-name").hover(),
    async () => {
      await expect(ui.tooltip).toContainText(second);
      await expect(ui.tooltip).toContainText("Click to buy");
    },
  );
  await step(
    "hover its bar: where its damage comes from",
    () => rows.nth(1).locator(".iv-track").hover(),
    () => expect(ui.tooltip).toContainText(`${second} · `),
  );
  await step("the pointer away", () => ui.unhover());
  const first = (await build())[0]!;
  await step(
    "hover slot 1: its card names its item",
    () => slots.nth(0).hover(),
    () => expect(ui.hovercard).toContainText(first),
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "click slot 1: ranked in place of its item, listed as the current one",
    () => slots.nth(0).click(),
    async () => {
      expect(await ranked()).toBe(0);
      await expect(caption).toHaveText(`In place of ${first}`);
      await expect(card.locator("[role=row][aria-current=true]")).toContainText(first);
    },
  );
  await step(
    "Enter on slot 2 ranks it",
    async () => {
      await slots.nth(1).focus();
      await page.keyboard.press("Enter");
    },
    async () => expect(await ranked()).toBe(1),
  );
  let top = "";
  await step(
    "click the top row: bought in its place, the next slot ranked",
    async () => {
      top = (await names())[0];
      await rows.first().click();
    },
    async () => {
      expect((await build())[1]).toBe(top);
      expect(await ranked()).toBe(2);
    },
  );
  await step(
    "Tab from a row's icon to its button: the whole row outlined, as a click anywhere on it buys; Enter buys its item",
    async () => {
      top = (await names())[1];
      await expect(rows.nth(1)).toHaveCSS("outline-style", "none");
      await rows
        .nth(1)
        .getByRole("button", { name: /^Exclude / })
        .focus();
      await page.keyboard.press("Tab");
      await expect(rows.nth(1).getByRole("button", { name: /^Buy / })).toBeFocused();
      await expect(rows.nth(1)).toHaveCSS("outline-style", "solid");
      await page.keyboard.press("Enter");
    },
    async () => expect((await build())[2]).toBe(top),
  );
  await step(
    "Delete on slot 3 sells it; the next item is ranked, for the first empty slot, which it is",
    async () => {
      await slots.nth(2).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect((await build())[2]).toBeNull();
      expect(await ranked()).toBe(2);
    },
  );
});

test("slots and the gold map", async ({ ui }) => {
  const { page, step } = ui;
  const { card, slots, rows, caption, ranked, build } = parts(ui);
  const items = async () => (await ui.state()).items;
  let was: (number | null)[] = [];

  await step(
    "load",
    () => ui.open(),
    async () => {
      was = await items();
    },
  );
  await step(
    "drag slot 2 onto slot 1: they swap, the next slot still ranked",
    () => ui.drag(slots.nth(1), slots.nth(0)),
    async () => {
      expect(await items()).toEqual([was[1], was[0], ...was.slice(2)]);
      expect(await ranked()).toBe(2);
    },
  );
  let item = "";
  await step(
    "rank slot 2, drag it onto slot 5: the ranked slot follows its item",
    async () => {
      item = (await build())[1]!;
      await slots.nth(1).click();
      await ui.drag(slots.nth(1), slots.nth(4));
    },
    async () => {
      expect(await ranked()).toBe(4);
      await expect(caption).toHaveText(`In place of ${item}`);
      expect((await build())[4]).toBe(item);
    },
  );
  await step(
    "ArrowLeft on the focused slot 5 moves its item, ranked still",
    async () => {
      await slots.nth(4).focus();
      await page.keyboard.press("ArrowLeft");
    },
    async () => {
      expect((await build())[3]).toBe(item);
      expect(await ranked()).toBe(3);
      expect((await ui.state()).replace).toBe((await ui.state()).items[3]);
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    },
  );
  await step(
    "Undo in Items: the move back, and slot 5 ranked again",
    () => ui.card("Items").getByRole("button", { name: "Undo" }).click(),
    async () => {
      expect((await build())[4]).toBe(item);
      expect(await ranked()).toBe(4);
    },
  );
  await step(
    "Redo: slot 4 again",
    () => ui.card("Items").getByRole("button", { name: "Redo" }).click(),
    async () => {
      expect((await build())[3]).toBe(item);
      expect(await ranked()).toBe(3);
    },
  );

  const view = card.getByRole("group", { name: "View" });
  const map = card.getByRole("img", { name: "Damage gained versus item cost" });
  // The dots, at their middles on screen: drawn with a 2px outline (a hovered one's ring is larger, r 9).
  const dots = map.locator('circle[stroke-width="2"]:not([r="9"])');
  const at = async (i: number) => {
    const b = (await dots.nth(i).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  let listed = 0;
  await step(
    "Gold map: a dot per item the list has",
    async () => {
      await card.getByRole("button", { name: "Show more" }).click();
      listed = await rows.count();
      await view.getByRole("button", { name: "Gold map" }).click();
    },
    async () => {
      await expect(map).toBeVisible();
      await expect(dots).toHaveCount(listed);
    },
  );
  await step(
    "hover a dot: its numbers, a ring round it",
    async () => {
      const d = await at(0);
      await page.mouse.move(d.x, d.y);
    },
    async () => {
      await expect(ui.tooltip).toContainText("Damage gained");
      await expect(ui.tooltip).toContainText("Per 1000 gold");
      await expect(map.locator('circle[r="9"]')).toHaveCount(1);
    },
  );
  // The current item's dot is the hollow one.
  const current = async () => (await attrs(dots, "fill")).indexOf("var(--surface)");
  await step(
    "click the current item's dot: nothing bought",
    async () => {
      was = await items();
      const d = await at(await current());
      await page.mouse.click(d.x, d.y);
    },
    async () => expect(await items()).toEqual(was),
  );
  let bought = "";
  await step(
    "click another dot: bought in its place",
    async () => {
      const i = (await current()) === 0 ? 1 : 0;
      const d = await at(i);
      await page.mouse.move(d.x, d.y);
      bought = (await ui.tooltip.locator(".tt-title").innerText()).split(" · ")[0];
      await page.mouse.click(d.x, d.y);
    },
    async () => expect((await build())[3]).toBe(bought),
  );
  await step(
    "the pointer away",
    () => ui.unhover(),
    () => expect(map.locator('circle[r="9"]')).toHaveCount(0),
  );
  await step(
    "List",
    () => view.getByRole("button", { name: "List" }).click(),
    async () => {
      await expect(map).toHaveCount(0);
      expect(await rows.count()).toBeGreaterThan(0);
    },
  );
});

// Jinx's attacks: an item's attack speed adds no damage to them, and lands them sooner.
test("in DPS: ranked by what an item adds per second, its attack speed's time saved a part of its bar; the map and the sets too", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, names, perGold, damage } = parts(ui);
  const value = card.getByRole("group", { name: "Value in" });
  const row = (name: string) => rows.filter({ has: ui.page.locator(".iv-name", { hasText: name }) });
  const rankOf = async (name: string) => (await names()).indexOf(name);
  const legend = card.locator(".iv-head .iv-track");
  let byDamage = 0;

  await step(
    "load: in damage, no time saved in any bar",
    async () => {
      await ui.open({ champion: "Jinx", combo: "AA*3 W AA*4", items: [3006, 6672, null, null, null, null] });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      await expect(value.getByRole("button", { name: "Damage" })).toHaveAttribute("aria-pressed", "true");
      await expect(card.locator(".iv-bar.iv-faster")).toHaveCount(0);
      await expect(legend).not.toContainText("faster");
      byDamage = await rankOf("Yun Tal Wildarrows");
      expect(byDamage).toBeGreaterThan(0);
    },
  );
  await step(
    "DPS: ranked by DPS per gold, to a decimal, Yun Tal Wildarrows higher, the time it saves a part of its bar and in the legend",
    () => value.getByRole("button", { name: "DPS" }).click(),
    async () => {
      await expect(card.getByRole("table", { name: "Items ranked by the DPS they add" })).toBeVisible();
      await expect(card.getByRole("columnheader", { name: "per 1000g", exact: true })).toHaveAttribute("aria-sort", "descending");
      await expect(card.getByRole("columnheader", { name: "DPS", exact: true })).toBeVisible();
      await expect(card.getByRole("columnheader", { name: "damage", exact: true })).toHaveCount(0);
      expect(descending(await perGold())).toBe(true);
      expect((await texts(rows.locator(".iv-pg"))).filter((t) => !/^\d+\.\d$/.test(t))).toEqual([]);
      expect(await rankOf("Yun Tal Wildarrows")).toBeLessThan(byDamage);
      await expect(row("Yun Tal Wildarrows").locator(".iv-bar.iv-faster")).toHaveCount(1);
      await expect(row("Infinity Edge").locator(".iv-bar.iv-faster")).toHaveCount(0);
      await expect(legend).toContainText("faster");
    },
  );
  await step(
    "hover its bar: how much sooner, and the DPS that's worth",
    () => row("Yun Tal Wildarrows").locator(".iv-track").hover(),
    async () => {
      await expect(ui.tooltip).toContainText("Yun Tal Wildarrows · ");
      await expect(ui.tooltip.locator(".tt-row", { hasText: /^\d\.\d\ds faster/ }).locator("strong")).toHaveText(/^\+\d+$/);
    },
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "sort by DPS",
    () => card.getByRole("button", { name: "DPS", exact: true }).last().click(),
    async () => {
      expect(descending(await damage())).toBe(true);
      await expect(card.getByRole("columnheader", { name: "DPS", exact: true })).toHaveAttribute("aria-sort", "descending");
    },
  );
  const map = card.getByRole("img", { name: "DPS gained versus item cost" });
  let listed = 0;
  await step(
    "Gold map: DPS gained by cost, a dot per item listed",
    async () => {
      listed = await rows.count();
      await card.getByRole("button", { name: "Gold map" }).click();
    },
    async () => {
      await expect(map).toBeVisible();
      await expect(map.locator('circle[stroke-width="2"]:not([r="9"])')).toHaveCount(listed);
      await expect(map).toContainText("DPS gained");
    },
  );
  await step(
    "hover a dot: its DPS",
    async () => {
      const b = (await map.locator('circle[stroke-width="2"]:not([r="9"])').first().boundingBox())!;
      await ui.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    },
    async () => {
      await expect(ui.tooltip).toContainText("DPS gained");
      await expect(ui.tooltip).toContainText("Per 1000 gold");
    },
  );
  await step("the pointer away", () => ui.unhover());
  const sets = async () => (await attrs(rows.getByRole("button", { name: /^Buy / }), "aria-label")) as string[];
  let byDps: string[] = [];
  await step(
    "List, 2 items: the sets that add the most DPS, searched for",
    async () => {
      await card.getByRole("button", { name: "List" }).click();
      await card.locator(".iv-count").getByRole("button", { name: "2", exact: true }).click();
    },
    async () => {
      await expect(card.getByRole("table", { name: "Sets of items ranked by the DPS they add" })).toBeVisible();
      expect(descending(await damage())).toBe(true);
      byDps = await sets();
      expect(byDps[0]).toContain("Yun Tal Wildarrows");
      await expect(rows.first().locator(".iv-bar.iv-faster")).toHaveCount(1);
    },
  );
  await step(
    "Damage: other sets, those that add the most damage",
    () => value.getByRole("button", { name: "Damage" }).click(),
    async () => {
      await expect(card.getByRole("table", { name: "Sets of items ranked by the damage they add" })).toBeVisible();
      expect(descending(await damage())).toBe(true);
      expect(await sets()).not.toEqual(byDps);
      await expect(card.locator(".iv-bar.iv-faster")).toHaveCount(0);
      expect((await ui.state()).metric).toBe("damage");
    },
  );
  await step(
    "DPS again: in the page's address, and the sets had before, at once",
    () => value.getByRole("button", { name: "DPS" }).click(),
    async () => {
      expect((await ui.state()).metric).toBe("dps");
      expect(await sets()).toEqual(byDps);
    },
  );
  await step(
    "reload: in DPS still, from the address",
    async () => {
      await ui.page.reload();
      await expect(card).toBeVisible();
    },
    async () => {
      await expect(value.getByRole("button", { name: "DPS" })).toHaveAttribute("aria-pressed", "true");
      await expect(card.getByRole("table", { name: "Sets of items ranked by the DPS they add" })).toBeVisible();
      expect((await ui.state()).metric).toBe("dps");
      // The card's own are as a page just opened has them: ranked per gold, the top rows.
      await expect(card.getByRole("columnheader", { name: "per 1000g", exact: true })).toHaveAttribute("aria-sort", "descending");
      expect(byDps).toEqual(expect.arrayContaining(await sets()));
    },
  );
});

// Liandry's Torment burns for seconds after Ahri's combo: more damage, landing long after her last cast.
test("in DPS: a burn adds its damage and no time; with the duration to the last damage it takes DPS away, its bar struck out for it", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, damage, bars, caption } = parts(ui);
  const current = async () => (await attrs(rows, "aria-current")).indexOf("true");

  await step(
    "Ahri, in place of her Liandry's Torment: it adds damage",
    () => ui.open({ items: [6655, 3020, 6653, null, null, null], replace: 6653 }),
    async () => {
      await expect(caption).toHaveText("In place of Liandry's Torment");
      expect((await damage())[await current()]).toBeGreaterThan(0);
    },
  );
  await step(
    "DPS: the duration counts to the last cast, so it adds DPS too, nothing struck out",
    () => card.getByRole("group", { name: "Value in" }).getByRole("button", { name: "DPS" }).click(),
    async () => {
      const i = await current();
      expect((await damage())[i]).toBeGreaterThan(0);
      await expect(rows.nth(i).locator(".iv-lost")).toHaveCount(0);
      await expect(card.locator(".iv-zero")).toHaveCount(0);
    },
  );
  await step(
    "the Duration setting off, to the last damage: it takes DPS away, its bar struck from its number left of the zero line to what its damage adds right of it",
    () => ui.card("Settings").getByRole("checkbox", { name: "“Duration” counts to the last cast" }).uncheck(),
    async () => {
      const i = await current();
      expect((await damage())[i]).toBeLessThan(0);
      const [from, to] = (await bars())[i];
      expect(from).toBeLessThan(-1);
      expect(to).toBeGreaterThan(1);
      // The rest add DPS: an item that adds none isn't listed.
      expect((await damage()).filter((d, k) => k !== i && d <= 0)).toEqual([]);
    },
  );
  await step(
    "hover its bar: how much longer, and the DPS that takes away",
    async () =>
      rows
        .nth(await current())
        .locator(".iv-track")
        .hover(),
    () => expect(ui.tooltip.locator(".tt-row", { hasText: /^\d\.\d\ds longer/ }).locator("strong")).toHaveText(/^−\d+$/),
  );
});

test("the item to rank in place of is the build's, in its address, and undo brings it back; an empty slot clicked is the card's own, for the next change", async ({
  ui,
}) => {
  const { page, step } = ui;
  const { card, slots, caption, ranked, build } = parts(ui);
  const undo = ui.card("Items").getByRole("button", { name: "Undo" });
  const redo = ui.card("Items").getByRole("button", { name: "Redo" });
  const count = (n: number) => card.getByRole("group", { name: "Items" }).getByRole("button", { name: String(n), exact: true });
  const replace = async () => (await ui.state()).replace;
  let boots = "";
  await step(
    "open in place of Sorcerer's Shoes, from the address",
    () => ui.open({ replace: 3020 }),
    async () => {
      boots = (await build())[1]!;
      expect(await ranked()).toBe(1);
      await expect(caption).toHaveText(`In place of ${boots}`);
      await expect(undo).toBeDisabled();
    },
  );
  await step(
    "Delete on slot 1 sells Luden's Echo: still in place of the boots",
    async () => {
      await slots.nth(0).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect((await build())[0]).toBeNull();
      expect(await ranked()).toBe(1);
      expect(await replace()).toBe(3020);
      await expect(caption).toHaveText(`In place of ${boots}`);
    },
  );
  await step(
    "Delete on slot 2 sells the boots: nothing to replace, the next item, for the first empty slot",
    async () => {
      await slots.nth(1).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect(await ranked()).toBe(0);
      expect(await replace()).toBeNull();
      await expect(caption).toHaveText("Next item");
    },
  );
  await step(
    "Undo: the boots back, and picked again",
    () => undo.click(),
    async () => {
      expect(await ranked()).toBe(1);
      expect(await replace()).toBe(3020);
      await expect(caption).toHaveText(`In place of ${boots}`);
    },
  );
  await step(
    "the empty slot 4 clicked: ranked, nothing to replace in the address, and not a change to undo (Redo still there)",
    () => slots.nth(3).click(),
    async () => {
      expect(await ranked()).toBe(3);
      expect(await replace()).toBeNull();
      await expect(caption).toHaveText("Next item");
      await expect(redo).toBeEnabled();
    },
  );
  await step(
    "the boots dragged into it: a change to the build, so the pick is over, not swapped to the gap; the first empty slot is ranked",
    () => ui.drag(slots.nth(1), slots.nth(3)),
    async () => {
      expect((await build())[3]).toBe(boots);
      expect(await ranked()).toBe(0);
      await expect(caption).toHaveText("Next item");
    },
  );
  await step(
    "slot 5 clicked, then the boots sold: a change elsewhere ends the pick too; the first empty slot",
    async () => {
      await slots.nth(4).click();
      await ui.settle();
      expect(await ranked()).toBe(4);
      await slots.nth(3).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect((await build()).filter((x) => x != null)).toHaveLength(0);
      expect(await ranked()).toBe(0);
    },
  );
  await step(
    "Undo: the boots back in slot 4, and still the first empty slot",
    () => undo.click(),
    async () => {
      expect((await build())[3]).toBe(boots);
      expect(await ranked()).toBe(0);
    },
  );
  await step(
    "the boots clicked, then 2 items: nothing to replace; 1 again, the next item",
    async () => {
      await slots.nth(3).click();
      await ui.settle();
      expect(await replace()).toBe(3020);
      await count(2).click();
    },
    async () => {
      expect(await replace()).toBeNull();
      await expect(caption).toHaveText("Next 2 items");
      await count(1).click();
      await ui.settle();
      await expect(caption).toHaveText("Next item");
    },
  );
});

test("the boots slot", async ({ ui }) => {
  const { page, step } = ui;
  const { card, slots, rows, names, perGold, damage, caption, ranked } = parts(ui);
  const { dots, ys, zero, hover } = goldMap(ui);
  // Every pair of boots the shop has, by the patch's data, but the tier 3 ones, which come with their setting.
  const BOOTS = defaultCandidates(DATA)
    .filter((i) => i.tags.includes("Boots") && i.depth < 3)
    .map((i) => i.name)
    .sort();
  let boots: string[] = [];

  // Luden's Echo, Sorcerer's Shoes, Rabadon's Deathcap, Void Staff, Shadowflame and Zhonya's Hourglass.
  await step(
    "load a full build: its last item reconsidered",
    () => ui.open({ items: [6655, 3020, 3089, 3135, 4645, 3157] }),
    async () => {
      expect(await ranked()).toBe(5);
      await expect(caption).toHaveText("In place of Zhonya's Hourglass");
    },
  );
  await step(
    "add the boots slot in Items: seven slots, the one the boots left ranked",
    () => ui.card("Items").getByRole("button", { name: "Add an extra boots slot" }).click(),
    async () => {
      await expect(slots).toHaveCount(7);
      expect(await ranked()).toBe(1);
      await expect(caption).toHaveText("Next item");
    },
  );
  await step(
    "click the boots slot: every pair of boots ranked, those that add nothing too, and none stands out against those",
    () => slots.nth(6).click(),
    async () => {
      expect(await ranked()).toBe(6);
      await expect(caption).toHaveText("In place of Sorcerer's Shoes");
      boots = await names();
      expect([...boots].sort()).toEqual(BOOTS);
      expect(await damage()).toContain(0);
      // A pair stands out only ahead of one that adds damage per gold, never of pairs that add nothing.
      const pg = await perGold();
      const standout = (await attrs(rows, "class")).map((c) => /\bstandout\b/.test(c!));
      expect(standout.filter((s, i) => s && !pg.slice(i + 1).some((v) => v > 0))).toEqual([]);
    },
  );
  await step(
    "Gold map: a dot for each pair, each on its own spot, though pairs of a cost that add nothing would share one",
    () => card.getByRole("group", { name: "View" }).getByRole("button", { name: "Gold map" }).click(),
    async () => {
      await expect(dots).toHaveCount(BOOTS.length);
      const at = await dots.evaluateAll((els) => els.map((e) => `${e.getAttribute("cx")} ${e.getAttribute("cy")}`));
      expect(new Set(at).size).toBe(BOOTS.length);
    },
  );
  await step(
    "hover a dot on the 0 line: its card, nothing gained",
    async () => {
      const at = await zero();
      await hover((await ys()).findIndex((y) => Math.abs(y - at) < 0.5));
    },
    async () => {
      await expect(ui.tooltip.locator(".tt-row", { hasText: "Damage gained" }).locator("strong")).toHaveText("0");
      await expect(ui.tooltip.locator(".tt-row", { hasText: "Per 1000 gold" }).locator("strong")).toHaveText("0.0");
    },
  );
  await step("back to the list", async () => {
    await ui.unhover();
    await card.getByRole("group", { name: "View" }).getByRole("button", { name: "List" }).click();
  });
  await step(
    "slot 2 again, every item shown: none of those boots, as the boots slot has a pair",
    async () => {
      await slots.nth(1).click();
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      const all = await names();
      expect(all.length).toBeGreaterThan(boots.length);
      expect(all.filter((n) => boots.includes(n))).toEqual([]);
    },
  );
  await step(
    "buy the top one there: the build full, its last item reconsidered, not the boots",
    () => rows.first().click(),
    async () => {
      expect((await ui.state()).items.every((x) => x != null)).toBe(true);
      expect(await ranked()).toBe(5);
    },
  );
  await step(
    "Delete on the boots slot sells the shoes: the empty boots slot ranked, every pair of boots again",
    async () => {
      await slots.nth(6).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect(await ranked()).toBe(6);
      await expect(caption).toHaveText("Boots");
      expect((await names()).sort()).toEqual(BOOTS);
    },
  );
});

/** Electrocute, Cheap Shot, Grisly Mementos, Ultimate Hunter; Absolute Focus, Scorch; two adaptive force shards and health
 *  scaling: the runes of the two tests below, whose losses are of their adaptive force and attack speed. */
const FORCE_RUNES = { primary: "Domination", secondary: "Sorcery", picks: [8106, 8112, 8126, 8140, 8233, 8237], shards: [5008, 5008, 5001] };

// Ornn's second attack, sped up by Berserker's Greaves (with no attack speed shard), lands before his R and so not on the Brittle it leaves.
test("a pair of boots that takes damage away, for the boots slot", async ({ ui }) => {
  const { step } = ui;
  const { card, slots, perGold, damage, bars } = parts(ui);
  const { map, dots, ys, zero, hover } = goldMap(ui);
  let losses = 0;

  await step(
    "Ornn without items, his empty boots slot clicked: a pair last, a loss per gold and in all, its bar left of the zero line",
    async () => {
      await ui.open({ champion: "Ornn", combo: "Q W E R AA AA", items: [null, null, null, null, null, null, null], runes: FORCE_RUNES });
      await slots.nth(6).click();
    },
    async () => {
      expect((await perGold()).at(-1)).toBeLessThan(0);
      const d = await damage();
      losses = d.filter((x) => x < 0).length;
      expect(losses).toBeGreaterThan(0);
      // A loss's bar, struck out, from its number left of the zero line to what the pair adds; the others' from the line.
      const at = await bars();
      expect(at.filter(([from, to], i) => (d[i] < 0 ? from > -1 || to < -1 : Math.abs(from) > 1))).toEqual([]);
    },
  );
  await step(
    "Gold map: the losses' dots below the 0 line, on an axis that goes below it",
    () => card.getByRole("group", { name: "View" }).getByRole("button", { name: "Gold map" }).click(),
    async () => {
      const at = await zero();
      expect((await ys()).filter((y) => y > at + 1)).toHaveLength(losses);
      await expect(map.locator("text", { hasText: /^−\d/ }).first()).toBeVisible();
    },
  );
  await step(
    "hover the lowest: its card, a loss",
    async () => {
      const at = await ys();
      await hover(at.indexOf(Math.max(...at)));
    },
    () => expect(ui.tooltip.locator(".tt-row", { hasText: "Damage gained" }).locator("strong")).toHaveText(/^−\d/),
  );
});

// With a Long Sword, Aatrox's adaptive force is AD; Rabadon's Deathcap turns it AP, so his attacks and abilities lose the runes'
// adaptive AD (two shards' and Absolute Focus'), more than Electrocute, magic now, gains.
test("an item that adds some and takes away more: its bar across the zero line", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, damage, bars, caption } = parts(ui);

  await step(
    "Aatrox with a Long Sword, in place of Rabadon's Deathcap: a loss, its bar struck from its number left of the zero line to what it adds right of it",
    () => ui.open({ champion: "Aatrox", combo: "Q W E R AA AA", items: [1036, 3089, null, null, null, null], replace: 3089, runes: FORCE_RUNES }),
    async () => {
      await expect(caption).toHaveText("In place of Rabadon's Deathcap");
      const i = (await attrs(rows, "aria-current")).indexOf("true");
      expect((await damage())[i]).toBeLessThan(0);
      const [from, to] = (await bars())[i];
      expect(from).toBeLessThan(-1);
      expect(to).toBeGreaterThan(1);
    },
  );
  await step(
    "in DPS: what it takes away is still struck out, across the zero line",
    () => card.getByRole("group", { name: "Value in" }).getByRole("button", { name: "DPS" }).click(),
    async () => {
      const i = (await attrs(rows, "aria-current")).indexOf("true");
      expect((await damage())[i]).toBeLessThan(0);
      await expect(rows.nth(i).locator(".iv-lost")).toHaveCount(1);
      const [from, to] = (await bars())[i];
      expect(from).toBeLessThan(-1);
      expect(to).toBeGreaterThan(1);
    },
  );
});

test("an upgrade of the build's Boots", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, names, ranked } = parts(ui);
  const row = (name: string) => rows.filter({ has: ui.page.locator(".iv-name", { hasText: name }) });

  // Luden's Echo and Boots.
  await step(
    "load Luden's Echo and Boots: slot 3 ranked, boots among the items, as upgrades of the Boots",
    async () => {
      await ui.open({ items: [6655, 1001, null, null, null, null] });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      expect(await ranked()).toBe(2);
      expect(await names()).toContain("Sorcerer's Shoes");
      await expect(row("Sorcerer's Shoes").getByRole("button", { name: /^Buy / })).toHaveAttribute("aria-label", /^Buy Sorcerer's Shoes in place of Boots/);
    },
  );
  await step(
    "hover its bar: 800g, from the Boots",
    () => row("Sorcerer's Shoes").locator(".iv-track").hover(),
    () => expect(ui.tooltip).toContainText("Sorcerer's Shoes · 800g, from Boots"),
  );
  await step(
    "buy them: in place of the Boots; slot 3 still ranked, without boots now, as the build has a pair",
    async () => {
      await ui.unhover();
      await row("Sorcerer's Shoes").click();
    },
    async () => {
      expect((await ui.state()).items).toEqual([6655, 3020, null, null, null, null]);
      expect(await ranked()).toBe(2);
      await expect(card.getByRole("button", { name: "Show less" })).toBeVisible();
      expect(await names()).not.toContain("Berserker's Greaves");
    },
  );
});

test("what a Tear item turns into, ranked beside it at its price, for a champion with mana", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, names } = parts(ui);
  const row = (name: string) => rows.filter({ has: ui.page.locator(".iv-name", { hasText: new RegExp(`^${name}$`) }) });
  const ezreal = { champion: "Ezreal", runes: { primary: "Precision", secondary: "Domination", picks: [], shards: [null, null, null] }, combo: "Q AA W Q AA" };

  await step(
    "load Ezreal with a Tear of the Goddess: Manamune and Muramana, Archangel's Staff and Seraph's Embrace",
    async () => {
      await ui.open({ ...ezreal, items: [3070, null, null, null, null, null] });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => expect(await names()).toEqual(expect.arrayContaining(["Manamune", "Muramana", "Archangel's Staff", "Seraph's Embrace"])),
  );
  for (const item of ["Manamune", "Muramana"])
    await step(
      `hover ${item}'s bar: 2,500g, from the Tear`,
      () => row(item).locator(".iv-track").hover(),
      () => expect(ui.tooltip).toContainText(`${item} · 2,500g, from Tear of the Goddess`),
    );
  await step(
    "buy Muramana: in place of the Tear; neither it nor Manamune ranked next, with one owned",
    async () => {
      await ui.unhover();
      await row("Muramana").click();
    },
    async () => {
      expect((await ui.state()).items).toEqual([3042, null, null, null, null, null]);
      const next = await names();
      expect(next).not.toContain("Manamune");
      expect(next).not.toContain("Muramana");
      expect(next).toContain("Seraph's Embrace");
    },
  );
  await step(
    "Garen, who has no mana and never fills a Tear: only the items the shop sells",
    async () => {
      await ui.open({ champion: "Garen", runes: ezreal.runes, items: [3070, null, null, null, null, null], combo: "AA Q AA E" });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      const listed = await names();
      expect(listed).toContain("Manamune");
      expect(listed).not.toContain("Muramana");
      expect(listed).not.toContain("Seraph's Embrace");
    },
  );
});

test("the components, every one with their setting; one bought, what's built from it ranked in its place", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, names, build } = parts(ui);
  const row = (name: string) => rows.filter({ has: ui.page.locator(".iv-name", { hasText: name }) });

  await step(
    "load Talon at 6 without items, every item shown: no component",
    async () => {
      await ui.open({ champion: "Talon", level: 6, items: [null, null, null, null, null, null], combo: "W E Q AA R AA" });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      expect(await names()).not.toContain("Serrated Dirk");
      expect(await names()).not.toContain("Long Sword");
    },
  );
  await step(
    "check their setting: every one ranked, the Dirk and a Long Sword alike; the address keeps it",
    () => ui.card("Settings").getByRole("checkbox", { name: "Components in Item value" }).check(),
    async () => {
      expect(await names()).toContain("Serrated Dirk");
      expect(await names()).toContain("Long Sword");
      expect((await ui.state()).settings.components).toBe(true);
    },
  );
  await step(
    "buy the Dirk: in slot 1; Youmuu's Ghostblade ranked in its place",
    () => row("Serrated Dirk").click(),
    async () => {
      expect(await build()).toEqual(["Serrated Dirk", null, null, null, null, null]);
      await expect(row("Youmuu's Ghostblade").getByRole("button", { name: /^Buy / })).toHaveAttribute(
        "aria-label",
        /^Buy Youmuu's Ghostblade in place of Serrated Dirk/,
      );
    },
  );
  await step(
    "hover its bar: 1,800g, from the Dirk",
    () => row("Youmuu's Ghostblade").locator(".iv-track").hover(),
    () => expect(ui.tooltip).toContainText("Youmuu's Ghostblade · 1,800g, from Serrated Dirk"),
  );
  await step(
    "buy it: in place of the Dirk",
    async () => {
      await ui.unhover();
      await row("Youmuu's Ghostblade").click();
    },
    async () => expect(await build()).toEqual(["Youmuu's Ghostblade", null, null, null, null, null]),
  );
});

test("in place of an item, what's built from another of the build's is ranked too, bought in that one's place as well", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, names, caption, build } = parts(ui);
  const row = (name: string) => rows.filter({ has: ui.page.locator(".iv-name", { hasText: name }) });

  // Talon with a Serrated Dirk and Black Cleaver, ranked in place of the Cleaver.
  await step(
    "load a Serrated Dirk and Black Cleaver, in place of the Cleaver, every item shown: Youmuu's Ghostblade among them, from the Dirk",
    async () => {
      await ui.open({ champion: "Talon", level: 11, items: [3134, 3071, null, null, null, null], replace: 3071, combo: "W E Q AA R AA" });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      await expect(caption).toHaveText("In place of Black Cleaver");
      expect(await names()).toContain("Youmuu's Ghostblade");
      await expect(row("Youmuu's Ghostblade").getByRole("button", { name: /^Buy / })).toHaveAttribute(
        "aria-label",
        /^Buy Youmuu's Ghostblade in place of Black Cleaver and Serrated Dirk/,
      );
      // One not built from the Dirk, in place of the Cleaver alone; the Cleaver itself, as the current one.
      await expect(row("Eclipse").getByRole("button", { name: /^Buy / })).toHaveAttribute("aria-label", /^Buy Eclipse in place of Black Cleaver($|,)/);
      await expect(row("Black Cleaver")).toHaveAttribute("aria-current", "true");
    },
  );
  await step(
    "hover its bar: 1,800g, from the Dirk",
    () => row("Youmuu's Ghostblade").locator(".iv-track").hover(),
    () => expect(ui.tooltip).toContainText("Youmuu's Ghostblade · 1,800g, from Serrated Dirk"),
  );
  await step(
    "buy it: in the Dirk's place, the Cleaver gone; the next item ranked",
    async () => {
      await ui.unhover();
      await row("Youmuu's Ghostblade").click();
    },
    async () => {
      expect(await build()).toEqual(["Youmuu's Ghostblade", null, null, null, null, null]);
      await expect(caption).toHaveText("Next item");
    },
  );
  await step(
    "a Dirk and Youmuu's Ghostblade, in place of the Ghostblade: it's the current one, at its whole price beside the Dirk",
    async () => {
      // Every item still shown.
      await ui.open({ champion: "Talon", level: 11, items: [3134, 3142, null, null, null, null], replace: 3142, combo: "W E Q AA R AA" });
      await row("Youmuu's Ghostblade").locator(".iv-track").hover();
    },
    async () => {
      await expect(row("Youmuu's Ghostblade")).toHaveAttribute("aria-current", "true");
      await expect(ui.tooltip).toContainText("Youmuu's Ghostblade · 2,800g (current)");
    },
  );
});

test("the items left out follow the tier 3 boots setting, the components among them shown with theirs; a component the build has, ranked again", async ({
  ui,
}) => {
  const { step } = ui;
  const { card, names } = parts(ui);
  const left = () => attrs(card.getByRole("group", { name: "Items left out of the ranking" }).getByRole("button", { name: /^Put / }), "aria-label");

  await step(
    "load Luden's Echo and a Long Sword, Sorcerer's Shoes and a Long Sword left out, every item shown: the shoes listed, not the sword",
    async () => {
      await ui.open({ items: [6655, 1036, null, null, null, null], excluded: [3020, 1036] });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => expect(await left()).toEqual(["Put Sorcerer's Shoes back in the ranking"]),
  );
  await step(
    "the tier 3 boots setting: Spellslinger's Shoes left out in their place, so not ranked",
    () => ui.card("Settings").getByRole("checkbox", { name: "Tier 3 boots (mid lane quest)" }).check(),
    async () => {
      expect(await left()).toEqual(["Put Spellslinger's Shoes back in the ranking"]);
      expect(await names()).not.toContain("Spellslinger's Shoes");
      expect((await ui.state()).excluded).toEqual([3175, 1036]);
    },
  );
  await step(
    "the components' setting: the Long Sword listed too, and not ranked",
    () => ui.card("Settings").getByRole("checkbox", { name: "Components in Item value" }).check(),
    async () => {
      expect(await left()).toEqual(["Put Spellslinger's Shoes back in the ranking", "Put Long Sword back in the ranking"]);
      expect(await names()).not.toContain("Long Sword");
    },
  );
  await step(
    "put it back: a second Long Sword ranked, its stats stacking",
    () => card.getByRole("button", { name: "Put Long Sword back in the ranking" }).click(),
    async () => expect(await names()).toContain("Long Sword"),
  );
});

test("the mid lane quest's tier 3 boots, ranked with their setting", async ({ ui }) => {
  const { step } = ui;
  const { card, names } = parts(ui);

  await step(
    "load Luden's Echo alone, every item shown: boots, but no tier 3 ones",
    async () => {
      await ui.open({ items: [6655, null, null, null, null, null] });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      expect(await names()).toContain("Sorcerer's Shoes");
      expect(await names()).not.toContain("Spellslinger's Shoes");
    },
  );
  await step(
    "check their setting: ranked in place of the pairs they're upgraded from",
    () => ui.card("Settings").getByRole("checkbox", { name: "Tier 3 boots (mid lane quest)" }).check(),
    async () => {
      expect(await names()).toContain("Spellslinger's Shoes");
      expect(await names()).not.toContain("Sorcerer's Shoes");
    },
  );
});

test("a card names a hit as the run it comes from calls it", async ({ ui }) => {
  const { step } = ui;
  const { card, rows } = parts(ui);

  await step(
    "Yunara without items, every item shown: Sundered Sky's card has her passive's crit hit as a proc, (crit) and all",
    async () => {
      await ui.open({ champion: "Yunara", items: [null, null, null, null, null, null], combo: "Q W E R AA AA" });
      await card.getByRole("button", { name: "Show more" }).click();
      await rows.filter({ hasText: "Sundered Sky" }).locator(".iv-track").hover();
    },
    () => expect(ui.tooltip).toContainText("Vow of the First Lands (crit)"),
  );
});

test("a row's item dragged onto a slot is bought there alone", async ({ ui }) => {
  const { step } = ui;
  const { slots, rows, names, build } = parts(ui);
  let was: (string | null)[] = [];
  let name = "";
  await step(
    "load",
    () => ui.open(),
    async () => {
      was = await build();
    },
  );
  await step(
    "drag the second row's item onto slot 5: outlined while over it, bought there alone",
    async () => {
      name = (await names())[1];
      await ui.drag(rows.nth(1).locator(".iv-icon"), slots.nth(4), () => expect(slots.nth(4)).toHaveClass(/landing/));
    },
    async () => expect(await build()).toEqual([...was.slice(0, 4), name, null]),
  );
  await step(
    "drag the top row's item onto slot 1: bought in place of Malignance",
    async () => {
      was = await build();
      name = (await names())[0];
      await ui.drag(rows.first().locator(".iv-icon"), slots.nth(0));
    },
    async () => expect(await build()).toEqual([name, ...was.slice(1)]),
  );
  await step(
    "drag one and let it go away from the slots: nothing bought",
    async () => {
      was = await build();
      await ui.drag(rows.first().locator(".iv-icon"), { x: 5, y: 5 });
    },
    async () => expect(await build()).toEqual(was),
  );
  await step(
    "drag slot 2's item out of the card's slots: marked as sold, and let go there, sold, as from Items' slots",
    async () => {
      const b = (await slots.nth(1).boundingBox())!;
      await ui.drag(slots.nth(1), { x: b.x + 70, y: b.y - 50 }, () => expect(slots.nth(1)).toHaveClass(/dragging selling/));
    },
    async () => expect(await build()).toEqual([was[0], null, ...was.slice(2)]),
  );
});

test("an item's icon leaves it out of the ranking; that, putting it back, the item ranked in place of sold and another empty slot rank nothing again", async ({
  ui,
}) => {
  const { page, step } = ui;
  const { card, slots, rows, names, caption, ranked } = parts(ui);
  const left = card.getByRole("group", { name: "Items left out of the ranking" });
  const out = (name: string) => rows.getByRole("button", { name: `Exclude ${name} from the ranking` });
  await page.addInitScript(watchWorker);
  let ran = 0;
  let listed: string[] = [];

  await step(
    "load",
    () => ui.open(),
    async () => {
      ran = await jobsSent(page);
      expect(ran).toBeGreaterThan(0);
      listed = await names();
    },
  );
  await step(
    "hover the second row's icon: the item's card, a click leaves it out",
    () => rows.nth(1).locator(".iv-icon").hover(),
    async () => {
      await expect(ui.tooltip).toContainText(listed[1]);
      await expect(ui.tooltip).toContainText("Click to leave it out of the ranking");
    },
  );
  await step(
    "click it: left out, in the page's address and at the top of the card, its row gone and the others as they were; nothing ranked again",
    () => rows.nth(1).locator(".iv-icon").click(),
    async () => {
      expect((await ui.state()).excluded.map((x) => DATA.items[x].name)).toEqual([listed[1]]);
      await expect(left.getByRole("button", { name: `Put ${listed[1]} back in the ranking` })).toBeVisible();
      const rest = listed.filter((n) => n !== listed[1]);
      expect((await names()).slice(0, rest.length)).toEqual(rest);
      expect(await jobsSent(page)).toBe(ran);
    },
  );
  await ui.unhover();
  await step(
    "Enter on the top row's icon leaves that one out too",
    async () => {
      await out(listed[0]).focus();
      await page.keyboard.press("Enter");
    },
    async () => {
      expect((await ui.state()).excluded.map((x) => DATA.items[x].name)).toEqual([listed[1], listed[0]]);
      expect((await names()).slice(0, listed.length - 2)).toEqual(listed.slice(2));
      expect(await jobsSent(page)).toBe(ran);
    },
  );
  await step(
    "Clear: both ranked as they were; nothing ranked again",
    () => left.getByRole("button", { name: "Clear" }).click(),
    async () => {
      expect(await names()).toEqual(listed);
      expect(await jobsSent(page)).toBe(ran);
    },
  );
  await step(
    "click slot 1: ranked in place of its item, for the build without it, which is ranked; its own row has no button to leave it out",
    () => slots.nth(0).click(),
    async () => {
      await expect(caption).toHaveText("In place of Malignance");
      await expect(card.locator("[role=row][aria-current=true]").getByRole("button")).toHaveCount(0);
      expect(await jobsSent(page)).toBeGreaterThan(ran);
      ran = await jobsSent(page);
      listed = await names();
      expect(listed).toContain("Malignance");
    },
  );
  await step(
    "Delete on it sells it: the next item, for the same build: the same ranking, the item sold one to buy again; nothing ranked again",
    async () => {
      await slots.nth(0).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      await expect(caption).toHaveText("Next item");
      expect(await ranked()).toBe(0);
      expect(await names()).toEqual(listed);
      await expect(card.locator("[role=row][aria-current=true]")).toHaveCount(0);
      await expect(rows.getByRole("button", { name: "Buy Malignance in slot 1" })).toHaveCount(1);
      expect(await jobsSent(page)).toBe(ran);
    },
  );
  await step(
    "click another empty slot: the same ranking for it; nothing ranked again",
    () => slots.nth(3).click(),
    async () => {
      expect(await ranked()).toBe(3);
      expect(await names()).toEqual(listed);
      await expect(rows.getByRole("button", { name: "Buy Malignance in slot 4" })).toHaveCount(1);
      expect(await jobsSent(page)).toBe(ran);
    },
  );
});

test("with the actives' setting on, an item is ranked with its active cast, and bought here its step goes in the combo, where it adds the most; off, as a page starts, without", async ({
  ui,
}) => {
  const { step } = ui;
  const { card, slots, rows, damage, build } = parts(ui);
  const combo = async () => (await ui.state()).combo;
  const chips = ui.card("Combo").getByRole("listitem");
  const row = (name: string) => rows.filter({ hasText: name });
  const gainOf = async (name: string) => (await damage())[(await texts(rows.locator(".iv-name"))).indexOf(name)];
  let total = 0;
  let gain = 0;

  await step(
    "Zed with a Youmuu's Ghostblade, R first, the actives' setting on: Profane Hydra's card has its Heretical Cleave, cast after Death Mark",
    async () => {
      await ui.open({ champion: "Zed", items: [3142, null, null, null, null, null], combo: "R W E Q AA", settings: { actives: true } });
      await card.getByRole("button", { name: "Show more" }).click();
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    async () => {
      await expect(ui.tooltip).toContainText("Heretical Cleave");
      await expect(ui.tooltip).toContainText("With Heretical Cleave cast as step 2 in the combo");
      await expect(row("Profane Hydra").getByRole("button", { name: /^Buy / })).toHaveAccessibleName(
        /^Buy Profane Hydra in slot 2, with Heretical Cleave cast as step 2 in the combo/,
      );
      // An item without an active has no such line.
      await row("Voltaic Cyclosword").locator(".iv-track").hover();
      await expect(ui.tooltip).not.toContainText("in the combo");
      total = await ui.total();
      gain = await gainOf("Profane Hydra");
      expect(gain).toBeGreaterThan(0);
    },
  );
  await step(
    "bought: its step second in the combo, and the damage its row had",
    () => row("Profane Hydra").click(),
    async () => {
      expect((await build())[1]).toBe("Profane Hydra");
      expect(await combo()).toBe("R item:Profane_Hydra W E Q AA");
      await expect(chips.nth(1)).toHaveText(/^Heretical Cleave/);
      await expect(chips.nth(1)).not.toHaveClass(/\binert\b/);
      expect(Math.abs((await ui.total()) - total - gain)).toBeLessThanOrEqual(1);
    },
  );
  await step(
    "undone: the step stays, skipped, and the Hydra is ranked with it where it is, with none to add",
    async () => {
      await ui.card("Items").getByRole("button", { name: "Undo" }).click();
      await ui.settle();
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    async () => {
      expect((await build())[1]).toBeNull();
      expect(await combo()).toBe("R item:Profane_Hydra W E Q AA");
      await expect(chips.nth(1)).toHaveClass(/\binert\b/);
      await expect(ui.tooltip).toContainText("Heretical Cleave");
      await expect(ui.tooltip).not.toContainText("in the combo");
      expect(await gainOf("Profane Hydra")).toBe(gain);
      expect(await ui.total()).toBe(total);
    },
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "bought again, by its row: the combo as it is",
    () => row("Profane Hydra").click(),
    async () => {
      expect(await combo()).toBe("R item:Profane_Hydra W E Q AA");
      expect(Math.abs((await ui.total()) - total - gain)).toBeLessThanOrEqual(1);
    },
  );
  await step(
    "Jax, by damage: a Hydra's Cleave first, where it deals as much as anywhere",
    async () => {
      await ui.open({ champion: "Jax", items: [3078, null, null, null, null, null], combo: "E Q AA W AA AA R AA", settings: { actives: true } });
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    () => expect(ui.tooltip).toContainText("With Heretical Cleave cast first in the combo"),
  );
  await step(
    "by DPS: after his second attack, which it resets, the third sooner",
    async () => {
      await card.getByRole("group", { name: "Value in" }).getByRole("button", { name: "DPS" }).click();
      await ui.settle();
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    () => expect(ui.tooltip).toContainText("With Heretical Cleave cast as step 6 in the combo"),
  );
  await step(
    "dragged onto a slot from its row: bought there, its step sixth",
    () => ui.drag(row("Profane Hydra").locator(".iv-icon"), slots.nth(3)),
    async () => {
      expect((await build())[3]).toBe("Profane Hydra");
      expect(await combo()).toBe("E Q AA W AA item:Profane_Hydra AA R AA");
    },
  );
  const actives = ui.card("Settings").getByRole("checkbox", { name: "Actives cast in Item value" });
  await step(
    "Zed again, as a page starts: the actives' setting off, the Hydra without its Cleave, worth less",
    async () => {
      await ui.open({ champion: "Zed", items: [3142, null, null, null, null, null], combo: "R W E Q AA" });
      await card.getByRole("button", { name: "Show more" }).click();
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    async () => {
      await expect(actives).not.toBeChecked();
      expect((await ui.state()).settings.actives).toBe(false);
      await expect(ui.tooltip).not.toContainText("Heretical Cleave");
      expect(await gainOf("Profane Hydra")).toBeLessThan(gain - 50);
      await expect(row("Profane Hydra").getByRole("button", { name: /^Buy / })).toHaveAccessibleName(/^Buy Profane Hydra in slot 2(?!, with)/);
    },
  );
  await step(
    "checked: with its Cleave, worth what it was; the address keeps it",
    async () => {
      await actives.click();
      await ui.settle();
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    async () => {
      expect((await ui.state()).settings.actives).toBe(true);
      await expect(ui.tooltip).toContainText("With Heretical Cleave cast as step 2 in the combo");
      expect(await gainOf("Profane Hydra")).toBe(gain);
    },
  );
  await step(
    "unchecked again: without it, in DPS too, and bought, no step with it",
    async () => {
      await actives.click();
      await ui.settle();
      await row("Profane Hydra").locator(".iv-track").hover();
    },
    async () => {
      expect((await ui.state()).settings.actives).toBe(false);
      await expect(ui.tooltip).not.toContainText("Heretical Cleave");
      // In DPS too, from the one ranking.
      await card.getByRole("group", { name: "Value in" }).getByRole("button", { name: "DPS" }).click();
      await ui.settle();
      await row("Profane Hydra").locator(".iv-track").hover();
      await expect(ui.tooltip).not.toContainText("Heretical Cleave");
      await row("Profane Hydra").click();
      await ui.settle();
      expect((await build())[1]).toBe("Profane Hydra");
      expect(await combo()).toBe("R W E Q AA");
    },
  );
  await step(
    "Zed again, the setting on, 2 items: a set with the Hydra has its Cleave; bought, the step with it",
    async () => {
      await ui.open({ champion: "Zed", items: [3142, null, null, null, null, null], combo: "R W E Q AA", settings: { actives: true } });
      await card.getByRole("group", { name: "Items" }).getByRole("button", { name: "2", exact: true }).click();
      await ui.settle();
      await rows
        .filter({ has: ui.page.getByRole("button", { name: "Exclude Profane Hydra from the ranking" }) })
        .first()
        .locator(".iv-track")
        .hover();
    },
    async () => {
      await expect(ui.tooltip).toContainText("With Heretical Cleave cast as step 2 in the combo");
      await rows
        .filter({ has: ui.page.getByRole("button", { name: "Exclude Profane Hydra from the ranking" }) })
        .first()
        .locator(".iv-track")
        .click();
      await ui.settle();
      expect(await build()).toContain("Profane Hydra");
      expect(await combo()).toBe("R item:Profane_Hydra W E Q AA");
    },
  );
});
