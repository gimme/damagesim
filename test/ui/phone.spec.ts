// A phone: one column that fits the screen, the top bar's end on the title's line, the shards inside
// their column, Item value's phone layout and its tapped cards, a row's item bought or excluded from
// its card and a set's excluded from its own, a finger held on an item for its card, an item dragged
// out of the slots by a finger to sell it, and a step dragged by one; a tap on an item's corner, where
// its ✕ comes up under the finger; the compared builds' rows and columns, which a finger scrolls by.

import type { Locator } from "@playwright/test";
import { test, expect, pageAddressOf, type UI } from "./ui.ts";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, itemValue: true });

/** A finger on the screen, through the browser's touch input. */
async function finger(ui: UI) {
  const cdp = await ui.page.context().newCDPSession(ui.page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x, y }] });
  return {
    down: (x: number, y: number) => touch("touchStart", x, y),
    move: async (x0: number, y0: number, x1: number, y1: number, steps = 16) => {
      for (let i = 1; i <= steps; i++) await touch("touchMove", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    },
    up: () => touch("touchEnd"),
    cancel: () => touch("touchCancel"),
  };
}

/** A locator's middle on screen, scrolled into view. */
const middle = async (loc: Locator) => {
  await loc.scrollIntoViewIfNeeded();
  const b = (await loc.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test("phone width", async ({ ui }) => {
  const { page, step } = ui;
  /** One column, and nothing past the screen's right edge but what scrolls in a box of its own (the tabs, the events). */
  const fits = async () => {
    const layout = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      return {
        scroll: document.documentElement.scrollWidth - width,
        columns: new Set([...document.querySelectorAll("section.card")].map((c) => Math.round(c.getBoundingClientRect().left))).size,
        outside: [...document.querySelectorAll("body *")]
          .filter((e) => e.getBoundingClientRect().right > width + 0.5)
          .filter((e) => {
            for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return false;
            return true;
          })
          .map((e) => `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""}`),
      };
    });
    expect(layout).toEqual({ scroll: 0, columns: 1, outside: [] });
  };
  await step("load: one column, nothing past the screen's edge", () => ui.open(), fits);
  await step(
    "the top bar: Reset, the theme and GitHub's mark on the title's line, at its end, the tabs under them",
    async () => {},
    async () => {
      const box = async (l: Locator) => (await l.boundingBox())!;
      const [bar, title, tabs] = [
        await box(page.locator(".topbar")),
        await box(page.getByRole("heading", { level: 1 })),
        await box(page.getByRole("group", { name: "Builds" })),
      ];
      let right = title.x + title.width;
      for (const l of [
        page.getByRole("button", { name: "Reset", exact: true }),
        page.getByRole("button", { name: "Toggle dark mode" }),
        page.getByRole("link", { name: "damagesim on GitHub" }),
      ]) {
        const b = await box(l);
        expect(Math.abs(b.y + b.height / 2 - (title.y + title.height / 2))).toBeLessThan(4);
        expect(b.y + b.height).toBeLessThanOrEqual(tabs.y);
        expect(b.x).toBeGreaterThan(right);
        right = b.x + b.width;
      }
      expect(Math.abs(right - (bar.x + bar.width))).toBeLessThan(1);
    },
  );
  await step(
    "Runes: the shards inside the secondary tree's column",
    async () => {},
    async () => {
      const column = (await ui.card("Runes").locator(".rune-tree").nth(1).boundingBox())!;
      for (const row of ["Offense", "Flex", "Defense"]) {
        const b = (await ui
          .card("Runes")
          .getByRole("group", { name: `${row} shard`, exact: true })
          .boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(column.x);
        expect(b.x + b.width).toBeLessThanOrEqual(column.x + column.width);
        expect(b.y + b.height).toBeLessThanOrEqual(column.y + column.height);
      }
    },
  );

  const iv = ui.card("Item value");
  const rows = iv
    .getByRole("table")
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });
  const swap = iv.getByRole("button", { name: /^Ranked / });
  await step(
    "Item value: one number a row, its heading switches it",
    () => swap.tap(),
    async () => {
      await expect(swap).toHaveAccessibleName("Ranked by damage; rank per 1000 gold");
      await expect(rows.first().locator(".iv-name")).toBeHidden();
    },
  );
  const value = iv.getByRole("group", { name: "Value in" });
  await step(
    "DPS: the one number is DPS's, and the card's heading fits the screen with its switch",
    () => value.getByRole("button", { name: "DPS" }).tap(),
    async () => {
      await expect(swap).toHaveAccessibleName("Ranked by DPS; rank per 1000 gold");
      await fits();
    },
  );
  await step(
    "Damage again",
    () => value.getByRole("button", { name: "Damage" }).tap(),
    () => expect(swap).toHaveAccessibleName("Ranked by damage; rank per 1000 gold"),
  );
  let name = "";
  await step(
    "tap a row's item: its card, with Buy and with Exclude, the icon being all a phone's row has of it",
    async () => {
      name = (await rows.first().getByRole("button", { name: /^Buy / }).getAttribute("aria-label"))!.replace(/^Buy (.*) in slot \d.*$/, "$1");
      await rows.first().locator(".iv-icon").tap();
    },
    async () => {
      await expect(ui.tooltip).toContainText(name);
      await expect(ui.tooltip.getByRole("button", { name: `Buy ${name} in slot 3` })).toBeVisible();
      await expect(ui.tooltip.getByRole("button", { name: `Exclude ${name} from the ranking` })).toBeVisible();
      expect((await ui.state()).excluded).toEqual([]);
    },
  );
  await step(
    "tap it again: closed",
    () => rows.first().locator(".iv-icon").tap(),
    () => expect(ui.tooltip).toHaveCount(0),
  );
  await step(
    "tap the row's bar: where its damage comes from",
    () => rows.first().locator(".iv-track").tap(),
    () => expect(ui.tooltip).toContainText(`${name} · `),
  );
  await step(
    "Buy: in slot 3",
    () => ui.tooltip.getByRole("button", { name: /^Buy / }).tap(),
    async () => {
      await expect(ui.tooltip).toHaveCount(0);
      await expect(ui.card("Items").locator(".slots > .slot").nth(2)).toHaveAttribute("aria-label", new RegExp(`^Item slot 3: ${name}\\.`));
    },
  );
  // A set's item is a button that leaves it out of the ranking; a tap on it opens its card instead.
  const setItem = () =>
    rows
      .first()
      .getByRole("button", { name: /^Exclude / })
      .first();
  await step(
    "2 items: tap a set's item, its card, with Exclude",
    async () => {
      await iv.getByRole("group", { name: "Items" }).getByRole("button", { name: "2", exact: true }).tap();
      await ui.settle();
      name = (await setItem().getAttribute("aria-label"))!.replace(/^Exclude (.*) from the ranking$/, "$1");
      await setItem().tap();
    },
    async () => {
      await expect(ui.tooltip).toContainText(name);
      await expect(ui.tooltip.getByRole("button", { name: `Exclude ${name} from the ranking` })).toBeVisible();
      expect((await ui.state()).excluded).toEqual([]);
    },
  );
  await step(
    "Exclude: left out, listed at the top",
    () => ui.tooltip.getByRole("button", { name: /^Exclude / }).tap(),
    async () => {
      await expect(ui.tooltip).toHaveCount(0);
      await expect(iv.getByRole("button", { name: `Put ${name} back in the ranking` })).toBeVisible();
      expect((await ui.state()).excluded).toHaveLength(1);
    },
  );
  await step(
    "tap a set's bar: where its damage comes from, with Buy all 2",
    () => rows.first().locator(".iv-track").tap(),
    () => expect(ui.tooltip.getByRole("button", { name: /^Buy / })).toHaveText("Buy all 2"),
  );
  await step(
    "tap it again: closed",
    () => rows.first().locator(".iv-track").tap(),
    () => expect(ui.tooltip).toHaveCount(0),
  );

  const f = await finger(ui);
  const slot = ui.card("Items").locator(".slots > .slot").first();
  await step(
    "a finger held on slot 1: its card",
    async () => {
      const m = await middle(slot);
      await f.down(m.x, m.y);
    },
    () => expect(ui.hovercard).toContainText("Malignance"),
  );
  await step(
    "the touch cancelled: closed, no shop",
    () => f.cancel(),
    async () => {
      await expect(ui.hovercard).toHaveCount(0);
      await expect(ui.card("Items").locator(".item-picker")).toHaveCount(0);
    },
  );

  await step(
    "a finger drags slot 1's item out of the slots: marked as sold; let go there, sold",
    async () => {
      const m = await middle(slot);
      await f.down(m.x, m.y);
      await f.move(m.x, m.y, m.x + 30, m.y + 140);
      await ui.settle();
      await expect(slot).toHaveClass(/dragging selling/);
      expect((await ui.state()).items[0]).not.toBeNull();
      await f.up();
    },
    async () => {
      expect((await ui.state()).items[0]).toBeNull();
      await expect(ui.card("Items").locator(".slot.sold, .slot.dragging")).toHaveCount(0);
    },
  );

  const chips = ui.card("Combo").getByRole("listitem");
  await step(
    "a finger drags step 1 after step 3",
    async () => {
      const a = await middle(chips.nth(0));
      const b = (await chips.nth(2).boundingBox())!;
      await f.down(a.x, a.y);
      await f.move(a.x, a.y, b.x + b.width * 0.9, b.y + b.height / 2);
      await ui.settle();
      await f.up();
    },
    async () => expect((await ui.state()).combo).toBe("Q W E R AA wait{2s} R AA"),
  );
  await step(
    "tap the key for the boots slot: seven slots, and the page still fits",
    () => ui.card("Items").getByRole("button", { name: "Add an extra boots slot" }).tap(),
    async () => {
      await expect(ui.card("Items").locator(".slots > .slot:not(.vacated)")).toHaveCount(7);
      await expect(ui.card("Item value").locator(".slots > .slot:not(.vacated)")).toHaveCount(7);
      await fits();
    },
  );
});

// A finger sets hover as it touches, which brings a slot's ✕ up under it: a tap there, the ✕ not
// showing before, is the item's.
test("a tap on an item's corner, its ✕ not showing, is the item's", async ({ ui }) => {
  const { step } = ui;
  const f = await finger(ui);
  /** A tap on slot i of a card at its ✕'s place, 4px in from its top right corner. */
  const tapCorner = async (card: string, i: number) => {
    const slot = ui.card(card).locator(".slots > .slot").nth(i);
    await slot.scrollIntoViewIfNeeded();
    const b = (await slot.boundingBox())!;
    await f.down(b.x + b.width - 4, b.y + 4);
    await f.up();
  };
  const iv = ui.card("Item value").locator(".slots > .slot").first();
  await step("load", () => ui.open());
  await step(
    "Item value: tap slot 1's item at its corner, its ✕ not showing: ranked in place of, not sold",
    () => tapCorner("Item value", 0),
    async () => {
      const s = await ui.state();
      expect([s.items[0], s.replace]).toEqual([3118, 3118]);
      await expect(iv.getByRole("button", { name: "Sell Malignance" })).toBeVisible();
    },
  );
  await step(
    "its ✕ showing now: tapped, sold",
    () => tapCorner("Item value", 0),
    async () => expect((await ui.state()).items[0]).toBeNull(),
  );
  await step(
    "Items: tap slot 2's item at its corner, its ✕ not showing: the shop for it, not sold",
    () => tapCorner("Items", 1),
    async () => {
      expect((await ui.state()).items[1]).toBe(3020);
      await expect(ui.card("Items").locator(".item-picker")).toBeVisible();
    },
  );
});

test("a finger on the compared builds' rows and columns doesn't drag them", async ({ ui }) => {
  const { page, step } = ui;
  const card = ui.card("Result");
  const names = () =>
    page
      .getByRole("group", { name: "Builds" })
      .locator("button[aria-pressed]")
      .evaluateAll((els) => els.map((e) => e.textContent));
  const f = await finger(ui);
  await step("two builds", () => ui.open(pageAddressOf({}, [{}, { items: [3020, null, null, null, null, null], name: "Boots" }])));
  for (const [what, part, dx, dy] of [
    ["Boots' row, up", card.locator(".compare-bar").nth(1).locator(".compare-head"), 0, -70],
    ["Boots' column's header, to the left", card.getByRole("columnheader", { name: "Boots" }), -90, 0],
  ] as const)
    await step(
      `a finger on ${what}: nothing picked up, the builds as they were`,
      async () => {
        const m = await middle(part);
        await f.down(m.x, m.y);
        await f.move(m.x, m.y, m.x + dx, m.y + dy);
        await ui.settle();
        await expect(card.locator(".dragging")).toHaveCount(0);
        await f.up();
      },
      async () => expect(await names()).toEqual(["Build 1", "Boots"]),
    );
});
