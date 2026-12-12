// Item value's sets: how many items to rank together, the best sets of them, a set's item clicked to
// leave it out of the ranking (in the setup, so in the page's address), the items left out at the top
// of the card, put back one by one or all at once, a set bought into the empty slots, and the count
// down by as many items as are bought, by any route (a set, a set's item dragged onto a slot, Items'
// shop), to one at least; a sale leaves it. The count is the build's, in its address, and undo and
// redo in Items carry it with the items. A set can be of more items than the empty slots, as many as
// it buys in place of the build's components.

import { test, expect, attrs, num, texts, type UI } from "./ui.ts";
import type { Locator } from "@playwright/test";

// Every step checks the ranking as the build then is.
test.use({ itemValue: true });

const parts = (ui: UI) => {
  const card = ui.card("Item value");
  // The rows: not the heading's, nor Show more's.
  const rows = card
    .getByRole("table")
    .getByRole("row")
    .filter({ has: ui.page.getByRole("cell") })
    .filter({ hasNot: ui.page.getByRole("button", { name: /^Show (more|less)$/ }) });
  /** A set's items, each a button that leaves it out of the ranking. */
  const items = (row: Locator) => row.getByRole("button", { name: /^Exclude / });
  return {
    card,
    rows,
    items,
    /** The names of a set's items. */
    names: async (row: Locator) => (await attrs(items(row), "aria-label")).map((l) => /^Exclude (.*) from the ranking$/.exec(l!)![1]),
    picker: card.getByRole("group", { name: "Items" }),
    caption: card.locator(".iv-caption"),
    excluded: card.getByRole("group", { name: "Items left out of the ranking" }),
    perGold: async () => (await texts(rows.locator(".iv-pg"))).map(num),
    /** The names of the build's items, by slot, as Items shows them. */
    build: async () =>
      (await attrs(ui.card("Items").locator(".slots > .slot:not(.vacated)"), "aria-label")).map(
        (l) => /^Item slot \d: (.*)\. Arrow keys/.exec(l!)?.[1] ?? null,
      ),
  };
};

const descending = (xs: number[]) => xs.every((x, i) => i === 0 || xs[i - 1] >= x);

test("sets of items, and items left out of the ranking", async ({ ui }) => {
  const { page, step } = ui;
  const { card, rows, items, names, picker, caption, excluded, perGold, build } = parts(ui);
  const count = (n: number) => picker.getByRole("button", { name: String(n), exact: true });
  const excludedIds = async () => (await ui.state()).excluded;

  await step(
    "load: one item ranked; as many together as there are empty slots, four",
    () => ui.open(),
    async () => {
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      for (const n of [2, 3, 4]) await expect(count(n)).toBeEnabled();
      for (const n of [5, 6]) await expect(count(n)).toBeDisabled();
      await expect(excluded).toHaveCount(0);
    },
  );
  await step(
    "3 items: the best sets of 3, per gold",
    () => count(3).click(),
    async () => {
      await expect(caption).toHaveText("Next 3 items");
      await expect(card.getByRole("table", { name: "Sets of items ranked by the damage they add" })).toBeVisible();
      const shown = await rows.count();
      expect(shown).toBeGreaterThan(0);
      expect(shown).toBeLessThanOrEqual(8);
      for (let i = 0; i < shown; i++) await expect(items(rows.nth(i))).toHaveCount(3);
      expect(descending(await perGold())).toBe(true);
      // No slot is ranked: a set fills the empty ones.
      await expect(card.locator(".slots > .slot[aria-pressed=true]")).toHaveCount(0);
      // Its progress, shown only for a search that takes a while, is gone once it's done.
      await expect(card.getByRole("progressbar")).toHaveCount(0);
    },
  );
  let set: string[] = [];
  await step(
    "hover a set's bar: its items and where its damage comes from, a click buys all 3",
    async () => {
      set = await names(rows.first());
      await rows.first().locator(".iv-track").hover();
    },
    async () => {
      await expect(ui.tooltip).toContainText(`${set.join(" + ")} · `);
      await expect(ui.tooltip).toContainText("Click to buy all 3");
    },
  );
  await step(
    "hover its first item: its card, a click leaves it out",
    () => items(rows.first()).first().hover(),
    async () => {
      await expect(ui.tooltip).toContainText(set[0]);
      await expect(ui.tooltip).toContainText("Click to leave it out of the ranking");
    },
  );
  let first = 0;
  await step(
    "click it: left out of the ranking, in the page's address, listed at the top, and in no set",
    async () => {
      first = Number(await items(rows.first()).first().getAttribute("data-item"));
      await items(rows.first()).first().click();
    },
    async () => {
      expect(await excludedIds()).toEqual([first]);
      await expect(excluded.getByRole("button", { name: `Put ${set[0]} back in the ranking` })).toBeVisible();
      await expect(card.getByRole("button", { name: `Exclude ${set[0]} from the ranking` })).toHaveCount(0);
      expect(await rows.count()).toBeGreaterThan(0);
    },
  );
  await ui.unhover();
  let second = 0;
  let other = "";
  await step(
    "Enter on another set's item leaves it out too",
    async () => {
      const button = items(rows.first()).first();
      second = Number(await button.getAttribute("data-item"));
      other = (await names(rows.first()))[0];
      await button.focus();
      await page.keyboard.press("Enter");
    },
    async () => {
      expect(await excludedIds()).toEqual([first, second]);
      await expect(excluded.getByRole("button", { name: /back in the ranking$/ })).toHaveCount(2);
      await expect(card.getByRole("button", { name: `Exclude ${other} from the ranking` })).toHaveCount(0);
    },
  );
  await step(
    "reload: still left out, and still 3 items, both from the address; of the next item's ranking too",
    async () => {
      await page.reload();
      await expect(card).toBeVisible();
    },
    async () => {
      expect(await excludedIds()).toEqual([first, second]);
      await expect(count(3)).toHaveAttribute("aria-pressed", "true");
      await expect(caption).toHaveText("Next 3 items");
      await count(1).click();
      await ui.settle();
      await card.getByRole("button", { name: "Show more" }).click();
      const listed = await texts(rows.locator(".iv-name"));
      expect(listed.length).toBeGreaterThan(8);
      expect(listed).not.toContain(set[0]);
      expect(listed).not.toContain(other);
    },
  );
  await step(
    "click the first at the top: back in the ranking",
    () => excluded.getByRole("button", { name: `Put ${set[0]} back in the ranking` }).click(),
    async () => {
      expect(await excludedIds()).toEqual([second]);
      expect(await texts(rows.locator(".iv-name"))).toContain(set[0]);
    },
  );
  await step(
    "Clear: all back",
    () => excluded.getByRole("button", { name: "Clear" }).click(),
    async () => {
      expect(await excludedIds()).toEqual([]);
      await expect(excluded).toHaveCount(0);
    },
  );
  const slot1 = (await build())[0]!;
  await step(
    "2 items, then a slot clicked: one item ranked for it",
    async () => {
      await count(2).click();
      await ui.settle();
      await card.locator(".slots > .slot:not(.vacated)").first().click();
    },
    async () => {
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      await expect(caption).toHaveText(`In place of ${slot1}`);
    },
  );
  let was: (string | null)[] = [];
  await step(
    "2 items, then a click on the top set: both bought, in the empty slots; back to one item, the next, though 2 still fit",
    async () => {
      await count(2).click();
      await ui.settle();
      was = await build();
      set = await names(rows.first());
      await rows.first().locator(".iv-track").click();
    },
    async () => {
      const now = await build();
      expect(now.slice(0, 2)).toEqual(was.slice(0, 2));
      expect(now.filter((x) => x != null).sort()).toEqual([...was.slice(0, 2), ...set].sort() as string[]);
      await expect(caption).toHaveText("Next item");
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      await expect(count(2)).toBeEnabled();
      for (const n of [3, 4, 5, 6]) await expect(count(n)).toBeDisabled();
    },
  );
  const slots = card.locator(".slots > .slot:not(.vacated)");
  await step(
    "2 items again, then a set's item dragged onto an empty slot: one slot left, one item ranked",
    async () => {
      await count(2).click();
      await ui.settle();
      await ui.drag(items(rows.first()).first(), slots.nth((await build()).indexOf(null)));
    },
    async () => {
      expect((await build()).filter((x) => x == null)).toHaveLength(1);
      await expect(caption).toHaveText("Next item");
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      await expect(count(2)).toBeDisabled();
    },
  );
  await step(
    "an item sold: 2 slots empty, and the count, down to one by the item bought, still one",
    async () => {
      await slots.nth((await build()).findIndex((x, i) => i >= 2 && x != null)).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      await expect(caption).toHaveText("Next item");
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      await expect(count(2)).toBeEnabled();
    },
  );
});

test("sets with the build's components: more items than empty slots, one in place of each needed; as many, with or without", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, names, picker, build } = parts(ui);
  const count = (n: number) => picker.getByRole("button", { name: String(n), exact: true });
  const labels = () => attrs(rows.locator(".iv-track .iv-buy"), "aria-label");
  // A set's label ends with what it's bought in place of, then the actives it's ranked with (a Hydra's).
  const forDirk = /, in place of Serrated Dirk(, with [^,]+ in the combo)*$/;
  const talon = { champion: "Talon", level: 13, combo: "W E Q AA R AA" };

  // Ionian Boots of Lucidity, Voltaic Cyclosword, Hubris and Serrated Dirk.
  await step(
    "load 3 items and a Serrated Dirk: sets of 3 in 2 empty slots, upgrading the Dirk; not of 4",
    () => ui.open({ ...talon, items: [3158, 6699, 6697, 3134, null, null] }),
    async () => {
      await expect(count(3)).toBeEnabled();
      await expect(count(3)).not.toHaveAttribute("title");
      await expect(count(4)).toBeDisabled();
      await expect(count(4)).toHaveAttribute("title", "Only 3 items fit");
    },
  );
  await step(
    "3 items: every set buys one in place of the Dirk",
    () => count(3).click(),
    async () => {
      const all = await labels();
      expect(all.length).toBeGreaterThan(0);
      for (const l of all) expect(l).toMatch(forDirk);
    },
  );
  let set: string[] = [];
  await step(
    "click the top set: its 3 bought, one in the Dirk's slot; back to one item",
    async () => {
      set = await names(rows.first());
      await rows.first().locator(".iv-track").click();
    },
    async () => {
      const now = await build();
      expect(now.slice(0, 3)).toEqual(["Ionian Boots of Lucidity", "Voltaic Cyclosword", "Hubris"]);
      expect(now.slice(3).sort()).toEqual([...set].sort());
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
    },
  );
  // Ionian Boots of Lucidity, Voltaic Cyclosword and Serrated Dirk.
  await step(
    "2 items and the Dirk, 3 items, every set shown: some upgrading the Dirk, some beside it",
    async () => {
      await ui.open({ ...talon, items: [3158, 6699, 3134, null, null, null], next: 3 });
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      await expect(count(4)).toBeEnabled();
      const all = await labels();
      expect(all.some((l) => forDirk.test(l!))).toBe(true);
      expect(all.some((l) => !l!.includes("in place of"))).toBe(true);
    },
  );
  // Ionian Boots of Lucidity, Voltaic Cyclosword, Hubris and two Long Swords; then two Sheens.
  await step(
    "3 items and two Long Swords: sets of 3, one in place of each",
    () => ui.open({ ...talon, items: [3158, 6699, 6697, 1036, 1036, null] }),
    async () => {
      await expect(count(3)).toBeEnabled();
      await expect(count(4)).toHaveAttribute("title", "Only 3 items fit");
    },
  );
  await step(
    "two Sheens: one item, as a Spellblade item in place of one leaves the other",
    () => ui.open({ ...talon, items: [3158, 6699, 6697, 3057, 3057, null] }),
    async () => {
      await expect(count(1)).toBeEnabled();
      await expect(count(2)).toBeDisabled();
      await expect(count(2)).toHaveAttribute("title", "Only 1 item fits");
    },
  );
});

test("a set's item dragged onto a slot is bought there alone, and one bought by hand", async ({ ui }) => {
  const { step } = ui;
  const { card, rows, items, names, picker, caption, build } = parts(ui);
  const count = (n: number) => picker.getByRole("button", { name: String(n), exact: true });
  const slots = card.locator(".slots > .slot:not(.vacated)");
  let was: (string | null)[] = [];
  let item = "";
  await step("load, 2 items", async () => {
    await ui.open();
    await count(2).click();
  });
  await step(
    "drag a set's second item onto slot 6: outlined while over it, bought there alone, nothing left out",
    async () => {
      was = await build();
      item = (await names(rows.first()))[1];
      await ui.drag(items(rows.first()).nth(1), slots.nth(5), () => expect(slots.nth(5)).toHaveClass(/landing/));
    },
    async () => {
      expect(await build()).toEqual([...was.slice(0, 5), item]);
      expect((await ui.state()).excluded).toEqual([]);
      // One bought: the count down to one, though 2 still fit the 3 empty slots.
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      await expect(count(3)).toBeEnabled();
    },
  );
  await step(
    "2 items, then Rabadon's Deathcap bought by hand, in Items' shop: one, though 2 still fit",
    async () => {
      await count(2).click();
      await ui.settle();
      const own = ui.card("Items");
      const at = (await build()).indexOf(null);
      await own.locator(".slots > .slot:not(.vacated)").nth(at).click();
      const shop = own.locator(".item-picker");
      await shop.getByRole("searchbox", { name: "Search items" }).fill("Rabadon");
      await shop.locator(".item-option").first().click();
    },
    async () => {
      expect(await build()).toContain("Rabadon's Deathcap");
      expect((await build()).filter((x) => x == null)).toHaveLength(2);
      await expect(caption).toHaveText("Next item");
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      await expect(count(2)).toBeEnabled();
    },
  );
});

test("the count is the build's, in its address, and undo and redo carry it; a sale leaves it", async ({ ui }) => {
  const { page, step } = ui;
  const { card, rows, picker, caption, build } = parts(ui);
  const count = (n: number) => picker.getByRole("button", { name: String(n), exact: true });
  const own = ui.card("Items");
  const undo = own.getByRole("button", { name: "Undo" });
  const redo = own.getByRole("button", { name: "Redo" });
  const slots = card.locator(".slots > .slot:not(.vacated)");
  const tabs = page.getByRole("group", { name: "Builds" });
  const next = async () => (await ui.state()).next;
  let was: (string | null)[] = [];
  await step(
    "open at 3 items: sets of 3, nothing to undo",
    () => ui.open({ next: 3 }),
    async () => {
      await expect(caption).toHaveText("Next 3 items");
      await expect(count(3)).toHaveAttribute("aria-pressed", "true");
      await expect(undo).toBeDisabled();
    },
  );
  await step(
    "2 items: in the address, and not a change to undo",
    () => count(2).click(),
    async () => {
      expect(await next()).toBe(2);
      await expect(undo).toBeDisabled();
    },
  );
  await step(
    "the top set bought: 2 slots left, one item ranked",
    async () => {
      was = await build();
      await rows.first().locator(".iv-track").click();
    },
    async () => {
      expect((await build()).filter((x) => x == null)).toHaveLength(2);
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
      expect(await next()).toBe(1);
    },
  );
  await step(
    "Undo: the set back out, and sets of 2 again",
    () => undo.click(),
    async () => {
      expect(await build()).toEqual(was);
      await expect(caption).toHaveText("Next 2 items");
      await expect(count(2)).toHaveAttribute("aria-pressed", "true");
      expect(await next()).toBe(2);
    },
  );
  await step(
    "Redo: bought again, one item",
    () => redo.click(),
    async () => {
      expect((await build()).filter((x) => x == null)).toHaveLength(2);
      await expect(count(1)).toHaveAttribute("aria-pressed", "true");
    },
  );
  await step(
    "Undo, then Luden's Echo sold: 5 slots empty, still 2",
    async () => {
      await undo.click();
      await ui.settle();
      await slots.nth(0).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect(await build()).toEqual([null, ...was.slice(1)]);
      await expect(count(2)).toHaveAttribute("aria-pressed", "true");
    },
  );
  await step(
    "Undo the sale: the item back, and still 2, not down by one as if bought",
    () => undo.click(),
    async () => {
      expect(await build()).toEqual(was);
      await expect(count(2)).toHaveAttribute("aria-pressed", "true");
    },
  );
  await step(
    "+ Build, 3 in the copy, then Build 1: its own 2; Build 2 its 3",
    async () => {
      await page.getByRole("button", { name: "New build" }).click();
      await ui.settle();
      await count(3).click();
      await ui.settle();
      await tabs.getByRole("button", { name: "Build 1", exact: true }).click();
    },
    async () => {
      await expect(count(2)).toHaveAttribute("aria-pressed", "true");
      expect(await next()).toBe(2);
      await tabs.getByRole("button", { name: "Build 2", exact: true }).click();
      await ui.settle();
      await expect(count(3)).toHaveAttribute("aria-pressed", "true");
      expect(await next()).toBe(3);
    },
  );
});
