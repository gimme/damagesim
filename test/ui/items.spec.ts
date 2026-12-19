// The Items card: the shop and its categories, buying, the slots' drags, selling (an item dragged out
// of the slots too), undo and redo, Clear, the bot lane quest's boots slot, boots that upgrade the
// build's and the mid lane quest's tier 3 boots.

import { test, expect, attrs, num, pageAddressOf, texts, type UI } from "./ui.ts";

const parts = (ui: UI) => {
  const card = ui.card("Items");
  const shop = card.locator(".item-picker");
  return {
    card,
    shop,
    slots: card.locator(".slots > .slot:not(.vacated)"),
    search: shop.getByRole("searchbox", { name: "Search items" }),
    names: () => texts(shop.locator(".item-option .name")),
    prices: async () => (await texts(shop.locator(".item-option .muted"))).map(num),
    filter: (f: string) => shop.locator(":scope > .row").nth(1).getByRole("button", { name: f, exact: true }),
    /** The build's cost, in the card's heading. */
    gold: async () => num(await card.locator("h2 .num").innerText()),
    undo: card.getByRole("button", { name: "Undo" }),
    redo: card.getByRole("button", { name: "Redo" }),
  };
};

test("shop and categories", async ({ ui }) => {
  const { page, step } = ui;
  const { card, shop, slots, search, names, prices, filter, gold } = parts(ui);
  let all: string[] = [];
  let before = { gold: 0, total: 0 };

  await step(
    "load",
    () => ui.open(),
    async () => {
      before = { gold: await gold(), total: await ui.total() };
    },
  );
  await step(
    "click slot 3: the shop, its search focused, the slot marked",
    () => slots.nth(2).click(),
    async () => {
      await expect(shop).toBeVisible();
      await expect(search).toBeFocused();
      expect(await attrs(slots, "aria-expanded")).toEqual(["false", "false", "true", "false", "false", "false"]);
      // Every item, the dearest first, then by name; its categories, none of them on, and no tiers to choose.
      for (const f of ["AP", "Haste", "Boots"]) await expect(filter(f)).toHaveAttribute("aria-pressed", "false");
      await expect(filter("All")).toHaveCount(0);
      await expect(shop.getByRole("button", { name: "Completed" })).toHaveCount(0);
      all = await names();
      expect(all.length).toBeGreaterThan(150);
      const price = await prices();
      expect(price).toEqual([...price].sort((a, b) => b - a));
      expect(all.slice(0, 2)).toEqual(["Infinity Edge", "Rabadon's Deathcap"]);
      expect(all.indexOf("Serrated Dirk")).toBeGreaterThan(all.indexOf("Sorcerer's Shoes"));
      expect(all.indexOf("Serrated Dirk")).toBeLessThan(all.indexOf("Boots"));
      // A price, and nothing about what the simulator models: that's in the item's card.
      await expect(shop.locator(".item-option .muted").first()).toHaveText(/^\d+g$/);
      await expect(shop).not.toContainText("stats only");
    },
  );
  await step(
    "category Crit: Yun Tal Wildarrows among them, whose crit chance is its passive's; its card has it fully stacked",
    async () => {
      await filter("Crit").click();
      await shop.locator(".item-option").filter({ hasText: "Yun Tal Wildarrows" }).hover();
    },
    async () => {
      expect(await names()).toEqual(expect.arrayContaining(["Infinity Edge", "Yun Tal Wildarrows"]));
      await expect(ui.hovercard).toContainText("25% Critical Strike Chance");
      await ui.unhover();
    },
  );
  await step(
    "Crit again: off, every item",
    () => filter("Crit").click(),
    async () => {
      await expect(filter("Crit")).toHaveAttribute("aria-pressed", "false");
      expect(await names()).toEqual(all);
    },
  );
  const of: Record<string, string[]> = {};
  for (const f of ["Boots", "AP", "Haste"])
    await step(
      `category ${f}, alone: some of them`,
      async () => {
        for (const on of await shop.locator(".btn[aria-pressed=true]").all()) await on.click();
        await filter(f).click();
      },
      async () => {
        await expect(filter(f)).toHaveAttribute("aria-pressed", "true");
        await expect(shop.locator(".btn[aria-pressed=true]")).toHaveCount(1);
        of[f] = await names();
        expect(of[f].length).toBeGreaterThan(0);
        expect(of[f].length).toBeLessThan(all.length);
        expect(all.filter((n) => of[f].includes(n))).toEqual(of[f]);
      },
    );
  let both: string[] = [];
  await step(
    "AP with it: both on, the items with ability power and haste, Sunfire Aegis and Rabadon's Deathcap not among them",
    () => filter("AP").click(),
    async () => {
      for (const f of ["AP", "Haste"]) await expect(filter(f)).toHaveAttribute("aria-pressed", "true");
      both = await names();
      expect(of.Haste).toContain("Sunfire Aegis");
      expect(of.AP).toContain("Rabadon's Deathcap");
      expect(both).toEqual(of.AP.filter((n) => of.Haste.includes(n)));
      expect(both).toEqual(expect.arrayContaining(["Lich Bane", "Fiendish Codex"]));
    },
  );
  await step(
    "search lich: within them, Lich Bane first",
    () => search.fill("lich"),
    async () => {
      const found = await names();
      expect(found[0]).toBe("Lich Bane");
      expect(found.filter((n) => !both.includes(n))).toEqual([]);
    },
  );
  await step(
    "search sunfire: no Sunfire Aegis, which has no ability power",
    () => search.fill("sunfire"),
    async () => expect(await names()).not.toContain("Sunfire Aegis"),
  );
  await step(
    "the search emptied and Crit as well: no item has all three, and the shop says so",
    async () => {
      await search.fill("");
      await filter("Crit").click();
    },
    async () => {
      await expect(shop.locator(".item-option")).toHaveCount(0);
      await expect(shop).toContainText("No item matches.");
    },
  );
  await step(
    "the three off: every item again",
    async () => {
      for (const f of ["Crit", "AP", "Haste"]) await filter(f).click();
    },
    async () => {
      await expect(shop.locator(".btn[aria-pressed=true]")).toHaveCount(0);
      expect(await names()).toEqual(all);
    },
  );
  await step(
    "search dirk: Serrated Dirk",
    () => search.fill("dirk"),
    async () => expect((await names())[0]).toBe("Serrated Dirk"),
  );
  let top = { name: "", price: 0 };
  await step(
    "search rab: the top match marked",
    () => search.fill("rab"),
    async () => {
      const first = shop.locator(".item-option").first();
      await expect(first).toHaveClass(/\btop\b/);
      await expect(shop.locator(".item-option.top")).toHaveCount(1);
      top = { name: await first.locator(".name").innerText(), price: num(await first.locator(".muted").innerText()) };
    },
  );
  await step(
    "hover it: its card names it",
    () => shop.locator(".item-option").first().hover(),
    async () => {
      await expect(ui.hovercard).toContainText(top.name);
      await expect(ui.hovercard).toContainText(`${top.price.toLocaleString("en-US")}g`);
    },
  );
  await step(
    "Enter buys it: in slot 3, its price added, the result changes",
    () => search.press("Enter"),
    async () => {
      await expect(shop).toHaveCount(0);
      await expect(slots.nth(2)).toHaveAttribute("aria-label", new RegExp(`^Item slot 3: ${top.name}\\.`));
      expect(await gold()).toBe(before.gold + top.price);
      expect(await ui.total()).not.toBe(before.total);
    },
  );
  let clicked = "";
  await step(
    "slot 4, search ac, click the first: bought",
    async () => {
      await slots.nth(3).click();
      await search.fill("ac");
      clicked = await shop.locator(".item-option .name").first().innerText();
      await shop.locator(".item-option").first().click();
    },
    () => expect(slots.nth(3)).toHaveAttribute("aria-label", new RegExp(`^Item slot 4: ${clicked}\\.`)),
  );
  const items = (await ui.state()).items;
  await step(
    "slot 5, search qqq: nothing listed, Enter buys nothing",
    async () => {
      await slots.nth(4).click();
      await search.fill("qqq");
      await search.press("Enter");
    },
    async () => {
      await expect(shop.locator(".item-option")).toHaveCount(0);
      await expect(shop).toBeVisible();
      expect((await ui.state()).items).toEqual(items);
    },
  );
  await step(
    "click slot 6, the shop open: it's slot 6's, the search as it was and focused",
    () => slots.nth(5).click(),
    async () => {
      await expect(shop).toBeVisible();
      expect(await attrs(slots, "aria-expanded")).toEqual(["false", "false", "false", "false", "false", "true"]);
      await expect(search).toHaveValue("qqq");
      await expect(search).toBeFocused();
    },
  );
  await step(
    "Enter on slot 5: slot 5's again, the search focused",
    () => slots.nth(4).press("Enter"),
    async () => {
      expect(await attrs(slots, "aria-expanded")).toEqual(["false", "false", "false", "false", "true", "false"]);
      await expect(search).toBeFocused();
    },
  );
  await step(
    "Enter on slot 5 once more: still its, the search focused",
    () => slots.nth(4).press("Enter"),
    async () => {
      await expect(shop).toBeVisible();
      await expect(search).toBeFocused();
    },
  );
  await step(
    "Escape closes the shop",
    () => search.press("Escape"),
    () => expect(shop).toHaveCount(0),
  );
  for (const [how, close] of [
    ["a click outside", () => page.locator("header .badge").click()],
    [
      "a click right above it, between two slots,",
      async () => {
        const [a, b] = [(await slots.nth(3).boundingBox())!, (await slots.nth(4).boundingBox())!];
        await page.mouse.click((a.x + a.width + b.x) / 2, a.y + a.height / 2);
      },
    ],
    ["a click on its slot", () => slots.nth(4).click()],
    ["its ✕", () => shop.getByRole("button", { name: "Close item picker" }).click()],
  ] as const)
    await step(
      `${how} closes it`,
      async () => {
        await slots.nth(4).click();
        await expect(shop).toBeVisible();
        await close();
      },
      () => expect(shop).toHaveCount(0),
    );
  await step(
    "boots from slot 5: in place of the build's, not a second pair; a second of an item: a warning",
    async () => {
      for (const [slot, q] of [
        [4, "berserker"],
        [5, top.name],
      ] as const) {
        await slots.nth(slot).click();
        await search.fill(q);
        await search.press("Enter");
      }
    },
    async () => {
      expect((await ui.state()).items.slice(0, 5)).toEqual([items[0], 3006, ...items.slice(2, 5)]);
      await expect(card.locator(".notice.warn")).toHaveCount(1);
      await expect(card.locator(".notice.warn")).toContainText(`${top.name}: only one copy works`);
    },
  );
  const full = (await ui.state()).items;
  await step(
    "Clear: every slot empty",
    () => card.getByRole("button", { name: "Clear" }).click(),
    async () => {
      expect((await ui.state()).items).toEqual([null, null, null, null, null, null]);
      expect(await gold()).toBe(0);
      await expect(card.getByRole("button", { name: "Clear" })).toBeDisabled();
      await expect(card.locator(".notice.warn")).toHaveCount(0);
    },
  );
  await step(
    "Undo brings the build back",
    () => card.getByRole("button", { name: "Undo" }).click(),
    async () => expect((await ui.state()).items).toEqual(full),
  );
});

test("slots: drags, selling, undo and redo", async ({ ui }) => {
  const { page, step } = ui;
  const { card, shop, slots, gold, undo, redo } = parts(ui);
  const items = async () => (await ui.state()).items;
  const name = async (i: number) => /^Item slot \d: (.*)\. Arrow keys/.exec((await slots.nth(i).getAttribute("aria-label"))!)![1];
  const focusedSlot = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("section.card .slots")][0].contains(document.activeElement)
        ? [...document.activeElement!.parentElement!.children].indexOf(document.activeElement!)
        : -1,
    );
  let was: (number | null)[] = [];
  let cost = 0;

  // Luden's Echo, Sorcerer's Shoes, Rabadon's Deathcap and Void Staff.
  await step(
    "load four items",
    () => ui.open({ items: [6655, 3020, 3089, 3135, null, null] }),
    async () => {
      was = await items();
    },
  );
  await step(
    "hover slot 1: its card names its item",
    () => slots.nth(0).hover(),
    async () => expect(ui.hovercard).toContainText(await name(0)),
  );
  await step(
    "hover slot 2: its card at once",
    () => slots.nth(1).hover(),
    async () => expect(ui.hovercard).toContainText(await name(1)),
  );
  await step(
    "hover the empty slot 5: none",
    () => slots.nth(4).hover(),
    () => expect(ui.hovercard).toHaveCount(0),
  );
  await step(
    "drag slot 1 onto slot 2: they swap",
    () => ui.drag(slots.nth(0), slots.nth(1)),
    async () => {
      expect(await items()).toEqual([was[1], was[0], ...was.slice(2)]);
      await expect(undo).toBeEnabled();
    },
  );
  await step(
    "drag slot 2 onto the empty slot 6: it moves",
    async () => {
      was = await items();
      await ui.drag(slots.nth(1), slots.nth(5));
    },
    async () => expect(await items()).toEqual([was[0], null, was[2], was[3], null, was[1]]),
  );
  await step(
    "drag slot 1 out of the slots: marked as sold while held there, no slot outlined; let go, sold, its gold with it",
    async () => {
      was = await items();
      cost = await gold();
      await ui.drag(slots.nth(0), { x: 200, y: 900 }, async () => {
        await expect(card.locator(".slot.dragging.selling")).toHaveCount(1);
        await expect(card.locator(".slot.landing")).toHaveCount(0);
        expect(await items()).toEqual(was);
      });
    },
    async () => {
      expect(await items()).toEqual([null, ...was.slice(1)]);
      expect(await gold()).toBeLessThan(cost);
      // Faded away, and gone.
      await expect(card.locator(".slot.sold, .slot.selling, .slot.dragging")).toHaveCount(0);
    },
  );
  await step(
    "Undo: back in its slot",
    () => undo.click(),
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "dragged out, then back over the slots: no longer marked, and not sold",
    async () => {
      const b = (await slots.nth(0).boundingBox())!;
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 200, { steps: 8 });
      await expect(card.locator(".slot.dragging.selling")).toHaveCount(1);
      await page.mouse.move(x + 4, y + 4, { steps: 8 });
      await expect(card.locator(".slot.dragging")).toHaveCount(1);
      await expect(card.locator(".slot.selling")).toHaveCount(0);
      await page.mouse.up();
    },
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "dragged out, then Escape: back in its slot",
    () => ui.drag(slots.nth(0), { x: 200, y: 900 }, () => page.keyboard.press("Escape")),
    async () => {
      expect(await items()).toEqual(was);
      await expect(card.locator(".slot.dragging")).toHaveCount(0);
    },
  );
  await step(
    "open slot 1's shop and drag slot 1 onto slot 5: the shop follows",
    async () => {
      was = await items();
      await slots.nth(0).click();
      await ui.drag(slots.nth(0), slots.nth(4));
    },
    async () => {
      expect(await items()).toEqual([null, was[1], was[2], was[3], was[0], was[5]]);
      await expect(shop).toBeVisible();
      expect(await attrs(slots, "aria-expanded")).toEqual(["false", "false", "false", "false", "true", "false"]);
      await shop.getByRole("button", { name: "Close item picker" }).click();
    },
  );
  await step(
    "✕ on slot 6 sells it",
    async () => {
      cost = await gold();
      await slots.nth(5).hover();
      await slots
        .nth(5)
        .getByRole("button", { name: /^Sell / })
        .click();
    },
    async () => {
      expect((await items())[5]).toBeNull();
      expect(await gold()).toBeLessThan(cost);
    },
  );
  await step(
    "Delete sells the focused slot 3, the focus stays",
    async () => {
      await slots.nth(2).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect((await items())[2]).toBeNull();
      expect(await focusedSlot()).toBe(2);
    },
  );
  await step(
    "ArrowRight moves the focused slot 4's item, the focus with it",
    async () => {
      was = await items();
      await slots.nth(3).focus();
      await page.keyboard.press("ArrowRight");
    },
    async () => {
      expect(await items()).toEqual([...was.slice(0, 3), was[4], was[3], was[5]]);
      expect(await focusedSlot()).toBe(4);
    },
  );
  const moved = await items();
  await step(
    "Undo puts it back",
    () => undo.click(),
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "Redo moves it again",
    () => redo.click(),
    async () => expect(await items()).toEqual(moved),
  );
  await step(
    "Ctrl+Z on a slot undoes",
    async () => {
      await slots.nth(0).focus();
      await page.keyboard.press("Control+z");
    },
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "Ctrl+Shift+Z redoes",
    () => page.keyboard.press("Control+Shift+Z"),
    async () => expect(await items()).toEqual(moved),
  );
  await step(
    "Ctrl+Z with nothing focused undoes",
    async () => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Control+z");
    },
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "Ctrl+Y redoes",
    () => page.keyboard.press("Control+y"),
    async () => expect(await items()).toEqual(moved),
  );
  await step(
    "Ctrl+Z in the champion search isn't an undo",
    async () => {
      const search = ui.card("Champion").getByRole("searchbox", { name: "Champion" });
      await search.focus();
      await page.keyboard.press("Control+z");
      await search.press("Escape");
    },
    async () => expect(await items()).toEqual(moved),
  );
  await step(
    "a buy in Item value fills a slot",
    () => ui.card("Item value").getByRole("row").nth(1).click(),
    async () => expect((await items()).filter((x) => x != null).length).toBe(moved.filter((x) => x != null).length + 1),
  );
  await step(
    "Undo takes it back",
    () => undo.click(),
    async () => expect(await items()).toEqual(moved),
  );
  // An item dropped on a slot, the pointer resting there, and before its card's delay is up the
  // keyboard moves it on: the slot left empty under the pointer gets no card, then or once the delay is up.
  let [from, at] = [0, 0];
  await step(
    "an item dropped, then moved on by the keyboard: no card for the slot the pointer rests on",
    async () => {
      was = await items();
      from = was.findIndex((x) => x != null);
      at = was.findIndex((x, k) => x === null && was[k + 1] === null);
      await ui.drag(slots.nth(from), slots.nth(at));
      await slots.nth(at).focus();
      await page.keyboard.press("ArrowRight");
      // Past the delay: a timer set after the card's, for longer, fires after it.
      await page.evaluate(() => new Promise((done) => setTimeout(done, 250)));
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    },
    async () => {
      expect(await items()).toEqual(was.map((x, k) => (k === from ? null : k === at + 1 ? was[from] : x)));
      await expect(ui.hovercard).toHaveCount(0);
    },
  );
  await step(
    "the pointer off it: none still",
    () => page.mouse.move(1, 1),
    () => expect(ui.hovercard).toHaveCount(0),
  );
});

test("the bot lane quest's boots slot", async ({ ui }) => {
  const { page, step } = ui;
  const { card, shop, slots, search, names, filter, undo } = parts(ui);
  const items = async () => (await ui.state()).items;
  const add = card.getByRole("button", { name: "Add an extra boots slot" });
  let boots: string[] = [];
  let was: (number | null)[] = [];

  // Luden's Echo, Sorcerer's Shoes, Rabadon's Deathcap, Void Staff, Shadowflame and Zhonya's Hourglass.
  await step(
    "load a full build: six slots, and the key that adds the boots slot",
    () => ui.open({ items: [6655, 3020, 3089, 3135, 4645, 3157] }),
    async () => {
      await expect(slots).toHaveCount(6);
      await expect(add).toBeVisible();
    },
  );
  await step(
    "add it: a seventh slot, the boots moved into it as in game, the slot they left free, no warning",
    () => add.click(),
    async () => {
      expect(await items()).toEqual([6655, null, 3089, 3135, 4645, 3157, 3020]);
      await expect(slots).toHaveCount(7);
      await expect(slots.nth(6)).toHaveAttribute("aria-label", /^Boots slot: Sorcerer's Shoes\./);
      await expect(add).toHaveCount(0);
      await expect(page.locator(".notice.warn")).toHaveCount(0);
    },
  );
  await step(
    "its shop: boots alone, without categories",
    () => slots.nth(6).click(),
    async () => {
      boots = await names();
      expect(boots).toEqual(expect.arrayContaining(["Berserker's Greaves", "Sorcerer's Shoes"]));
      expect(boots.length).toBeLessThan(30);
      await expect(shop.getByRole("group", { name: "Categories" })).toHaveCount(0);
      await expect(filter("Boots")).toHaveCount(0);
    },
  );
  await step(
    "Enter on berserker buys them, in place of the shoes",
    async () => {
      await search.fill("berserker");
      await search.press("Enter");
    },
    async () => expect((await items())[6]).toBe(3006),
  );
  await step(
    "the slot the boots left: its shop lists boots too, with the Boots category",
    () => slots.nth(1).click(),
    async () => {
      await expect(filter("Boots")).toBeVisible();
      const all = await names();
      expect(all.length).toBeGreaterThan(50);
      expect(all).toEqual(expect.arrayContaining(boots));
    },
  );
  await step(
    "Enter on sorcerer: the shoes go to the boots slot, in place of the greaves; slot 2 stays empty",
    async () => {
      await search.fill("sorcerer");
      await search.press("Enter");
    },
    async () => {
      expect(await items()).toEqual([6655, null, 3089, 3135, 4645, 3157, 3020]);
      await expect(shop).toHaveCount(0);
    },
  );
  await step(
    "drag slot 1 onto the boots slot: it goes back",
    async () => {
      was = await items();
      await ui.drag(slots.nth(0), slots.nth(6), () => expect(card.locator(".slot.landing")).toHaveCount(0));
    },
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "drag the boots onto the empty slot 2: they go back",
    () => ui.drag(slots.nth(6), slots.nth(1)),
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "ArrowRight on slot 6, ArrowLeft on the boots slot: nothing moves",
    async () => {
      await slots.nth(5).focus();
      await page.keyboard.press("ArrowRight");
      await slots.nth(6).focus();
      await page.keyboard.press("ArrowLeft");
    },
    async () => expect(await items()).toEqual(was),
  );
  await step(
    "Delete sells the boots: the slot stays, empty, marked for boots",
    () => page.keyboard.press("Delete"),
    async () => {
      expect(await items()).toEqual([...was.slice(0, 6), null]);
      await expect(slots.nth(6)).toHaveAttribute("aria-label", /^Empty boots slot/);
      await expect(slots.nth(6).locator(".boots-glyph")).toHaveCount(1);
    },
  );
  await step(
    "its ✕ removes it: six slots, the key back and focused",
    async () => {
      await slots.nth(6).hover();
      await slots.nth(6).getByRole("button", { name: "Remove the boots slot" }).click();
    },
    async () => {
      expect(await items()).toEqual(was.slice(0, 6));
      await expect(slots).toHaveCount(6);
      await expect(add).toBeFocused();
    },
  );
  await step(
    "Undo brings it back",
    () => undo.click(),
    async () => expect(await items()).toEqual([...was.slice(0, 6), null]),
  );
  await step(
    "Delete on it, empty, removes it too",
    async () => {
      await slots.nth(6).focus();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect(await items()).toEqual(was.slice(0, 6));
      await expect(add).toBeFocused();
    },
  );
  await step(
    "Enter on the key adds it, empty and focused",
    () => page.keyboard.press("Enter"),
    async () => {
      expect(await items()).toEqual([...was.slice(0, 6), null]);
      await expect(slots.nth(6)).toBeFocused();
    },
  );
});

test("the tier 3 boots setting swaps every build's pair of boots for its counterpart", async ({ ui }) => {
  const { step } = ui;
  const items = async () => (await ui.state()).items;
  const setting = ui.card("Settings").getByRole("checkbox", { name: "Tier 3 boots (mid lane quest)" });
  const tab = (name: string) => ui.page.getByRole("group", { name: "Builds" }).getByRole("button", { name, exact: true });

  // Build 1, Luden's Echo and Sorcerer's Shoes; Build 2, on screen, Berserker's Greaves.
  await step("load two builds", () =>
    ui.open(pageAddressOf({}, [{ items: [6655, 3020, null, null, null, null] }, { items: [3006, null, null, null, null, null] }], 1)),
  );
  await step(
    "on: Gunmetal Greaves",
    () => setting.check(),
    async () => expect(await items()).toEqual([3172, null, null, null, null, null]),
  );
  await step(
    "Build 1: Spellslinger's Shoes",
    () => tab("Build 1").click(),
    async () => expect(await items()).toEqual([6655, 3175, null, null, null, null]),
  );
  await step(
    "off: Sorcerer's Shoes",
    () => setting.uncheck(),
    async () => expect(await items()).toEqual([6655, 3020, null, null, null, null]),
  );
  await step(
    "Build 2: Berserker's Greaves",
    () => tab("Build 2").click(),
    async () => expect(await items()).toEqual([3006, null, null, null, null, null]),
  );
});

test("boots bought upgrade the build's, for the difference in gold", async ({ ui }) => {
  const { step } = ui;
  const { shop, slots, search, names, prices, filter, gold } = parts(ui);
  const items = async () => (await ui.state()).items;
  const price = (name: string) => shop.locator(".item-option").filter({ hasText: name }).locator(".muted");
  let before = 0;

  // Luden's Echo and Boots.
  await step(
    "load Luden's Echo and Boots; the shop on slot 4: Sorcerer's Shoes for 800g, less the Boots, and listed at that, after Serrated Dirk's 1000g; Rabadon's Deathcap at its price",
    async () => {
      await ui.open({ items: [6655, 1001, null, null, null, null] });
      before = await gold();
      await slots.nth(3).click();
    },
    async () => {
      await expect(price("Sorcerer's Shoes")).toHaveText("800g");
      await expect(price("Rabadon's Deathcap")).toHaveText("3500g");
      const all = await names();
      expect(all.indexOf("Sorcerer's Shoes")).toBeGreaterThan(all.indexOf("Serrated Dirk"));
      const shown = await prices();
      expect(shown).toEqual([...shown].sort((a, b) => b - a));
    },
  );
  await step(
    "buy them: in place of the Boots, slot 4 still empty, the build 800g dearer",
    async () => {
      await search.fill("sorcerer");
      await search.press("Enter");
    },
    async () => {
      expect(await items()).toEqual([6655, 3020, null, null, null, null]);
      expect(await gold()).toBe(before + 800);
    },
  );
  await step(
    "Berserker's Greaves from slot 5: in place of the shoes, as a second pair isn't bought",
    async () => {
      await slots.nth(4).click();
      await search.fill("berserker");
      await search.press("Enter");
    },
    async () => expect(await items()).toEqual([6655, 3006, null, null, null, null]),
  );
  await step(
    "the shop's boots: no tier 3 ones",
    async () => {
      await slots.nth(2).click();
      await filter("Boots").click();
    },
    async () => {
      const boots = await names();
      expect(boots).toEqual(expect.arrayContaining(["Berserker's Greaves", "Sorcerer's Shoes"]));
      expect(boots).not.toContain("Gunmetal Greaves");
      expect(boots).not.toContain("Spellslinger's Shoes");
    },
  );
  const setting = ui.card("Settings").getByRole("checkbox", { name: "Tier 3 boots (mid lane quest)" });
  await step(
    "the setting for the mid lane quest's tier 3 boots: the greaves are Gunmetal Greaves, and the shop's boots are tier 3, not the pairs they're upgraded from",
    async () => {
      await search.press("Escape");
      await setting.check();
      await slots.nth(2).click();
      await filter("Boots").click();
    },
    async () => {
      expect(await items()).toEqual([6655, 3172, null, null, null, null]);
      const boots = await names();
      expect(boots).toEqual(expect.arrayContaining(["Gunmetal Greaves", "Spellslinger's Shoes"]));
      expect(boots).not.toContain("Berserker's Greaves");
      expect(boots).not.toContain("Sorcerer's Shoes");
      expect((await ui.state()).settings.questBoots).toBe(true);
    },
  );
  await step(
    "off: Berserker's Greaves again",
    async () => {
      await search.press("Escape");
      await setting.uncheck();
    },
    async () => {
      expect(await items()).toEqual([6655, 3006, null, null, null, null]);
      expect((await ui.state()).settings.questBoots).toBe(false);
    },
  );
  await step(
    "on, and Undo in Items: not the swap, which isn't a change to undo, but the greaves bought before it, the shoes back as Spellslinger's Shoes",
    async () => {
      await setting.check();
      await ui.card("Items").getByRole("button", { name: "Undo" }).click();
    },
    async () => {
      expect(await items()).toEqual([6655, 3175, null, null, null, null]);
      expect((await ui.state()).settings.questBoots).toBe(true);
    },
  );
  await step(
    "Redo: Gunmetal Greaves",
    () => ui.card("Items").getByRole("button", { name: "Redo" }).click(),
    async () => expect(await items()).toEqual([6655, 3172, null, null, null, null]),
  );
  await step(
    "buy Spellslinger's Shoes: in place of Gunmetal Greaves",
    async () => {
      await slots.nth(2).click();
      await search.fill("spellslinger");
      await search.press("Enter");
    },
    async () => expect(await items()).toEqual([6655, 3175, null, null, null, null]),
  );
});
