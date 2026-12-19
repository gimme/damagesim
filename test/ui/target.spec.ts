// The Target card: its five modes, a preset's build, a champion with one, and the editable table of
// custom numbers. A target's build, a preset's or a champion's, is six slots that are always there,
// its boots' and its five items', each over the level it's bought at: the target has the ones its
// level has reached, the rest faded, for a preset's typical build, one of your own and a champion's
// alike. An item is taken out with a click, picked for a slot in the shop, and dragged, or moved with
// the arrow keys, to another level. The squishy's typical build has no defensive items: the ones it
// commonly buys are on a line below, a click each, the latest item it has bought.

import { test, expect, attrs, num, placesIn, type UI } from "./ui.ts";

const parts = (ui: UI) => {
  const card = ui.card("Target");
  const row = (label: string) => card.locator("table.target-stats tbody tr").filter({ has: ui.page.getByRole("rowheader", { name: label }) });
  return {
    card,
    mode: (m: string) => card.getByRole("group", { name: "Target" }).getByRole("button", { name: m }),
    level: card.getByRole("slider", { name: "Target level relative to yours" }),
    levelText: card.locator(".target-field strong.num"),
    /** A build's six slots, its boots' first. */
    slots: card.locator(".target-slot"),
    options: card.locator(".target-item"),
    /** A build by name, slot by slot; null for one without health or resists. */
    names: async () => (await attrs(card.locator(".target-slot"), "aria-label")).map((l) => /^Remove (.*)$/.exec(l!)?.[1] ?? null),
    /** Which of a build's slots it hasn't bought yet at its level, faded. */
    later: async () => (await attrs(card.locator(".target-slot"), "class")).map((c) => /\blater\b/.test(c!)),
    /** The level under each slot. */
    levels: async () => (await card.locator(".target-levels > span").allInnerTexts()).map(num),
    shop: card.locator(".item-picker"),
    /** A stat's base, bonus and total, shown or typed. */
    stat: async (label: string) => {
      const inputs = row(label).locator("input");
      if (await inputs.count()) return Promise.all([0, 1, 2].map(async (i) => Number(await inputs.nth(i).inputValue())));
      return (await row(label).locator("td").allInnerTexts()).map(num);
    },
    field: (label: string) => card.getByRole("spinbutton", { name: label, exact: true }),
  };
};

test("presets and their builds", async ({ ui }) => {
  const { step } = ui;
  const { card, mode, level, levelText, slots, later, levels, options, names, shop, stat } = parts(ui);
  const OPTIONS = ["Plated Steelcaps", "Mercury's Treads", "Zhonya's Hourglass", "Banshee's Veil", "Guardian Angel", "Maw of Malmortius"];
  const offered = async () => (await attrs(options, "aria-label")).map((l) => /^Add (.*)$/.exec(l!)![1]);
  const build = async () => ((await ui.state()).target as { build?: (number | null)[] }).build;
  const places = () => placesIn(card, slots);
  const usual = card.getByRole("button", { name: "Use the typical build" });
  /** Which slots are faded with boots and `n` items bought. */
  const after = (n: number) => [0, 1, 2, 3, 4, 5].map((i) => i > n);
  let squishy = { health: 0, total: 0 };
  let at: number[][] = [];

  await step(
    "load: a squishy, its health as base + bonus",
    () => ui.open(),
    async () => {
      await expect(mode("Squishy")).toHaveAttribute("aria-pressed", "true");
      const [base, bonus, total] = await stat("Health");
      expect(base + bonus).toBe(total);
      squishy = { health: total, total: await ui.total() };
    },
  );
  await step(
    "Fighter",
    () => mode("Fighter").click(),
    async () => {
      await expect(mode("Fighter")).toHaveAttribute("aria-pressed", "true");
      await expect(mode("Squishy")).toHaveAttribute("aria-pressed", "false");
      expect((await ui.state()).target.mode).toBe("fighter");
    },
  );
  await step(
    "Tank: more health, less damage taken",
    () => mode("Tank").click(),
    async () => {
      expect((await stat("Health"))[2]).toBeGreaterThan(squishy.health);
      expect(await ui.total()).toBeLessThan(squishy.total);
    },
  );
  await step(
    "Squishy again",
    () => mode("Squishy").click(),
    async () => expect(await ui.total()).toBe(squishy.total),
  );
  await step(
    "level +2: yours and 2",
    async () => {
      await level.focus();
      await level.press("ArrowRight");
      await level.press("ArrowRight");
    },
    () => expect(levelText).toHaveText("+2 (lvl 13)"),
  );
  await step(
    "Home: −5, level 6: its six slots, none bought yet",
    () => level.press("Home"),
    async () => {
      await expect(levelText).toHaveText("−5 (lvl 6)");
      await expect(slots).toHaveCount(6);
      expect(await later()).toEqual([true, true, true, true, true, true]);
      await expect(card).toContainText("Typical build: no items yet at lvl 6.");
    },
  );
  await step(
    "End: +5, level 16: its boots and four items, the last still to come",
    () => level.press("End"),
    async () => {
      await expect(levelText).toHaveText("+5 (lvl 16)");
      expect(await later()).toEqual(after(4));
      await expect(card).toContainText("Typical build: its boots and 4 items at lvl 16, none defensive.");
    },
  );
  await step(
    "the same level: six slots, each over the level it's bought at; its boots and two items now, three to come, none defensive; below, the defensive items it commonly buys",
    async () => {
      for (let i = 0; i < 5; i++) await level.press("ArrowLeft");
    },
    async () => {
      await expect(levelText).toHaveText("same (lvl 11)");
      expect(await names()).toEqual([null, null, null, null, null, null]);
      expect(await levels()).toEqual([7, 9, 11, 14, 16, 18]);
      expect(await later()).toEqual(after(2));
      expect(await offered()).toEqual(OPTIONS);
      await expect(card).toContainText("Typical build: its boots and 2 items at lvl 11, none defensive.");
      // Each slot over its level, the options on a line of their own, and no key to add a seventh.
      at = await places();
      const under = await placesIn(card, card.locator(".target-levels > span"));
      at.forEach(([x, y, w, h], i) => expect([under[i][0], under[i][2], under[i][1] >= y + h], `slot ${i}`).toEqual([x, w, true]));
      for (const [, y] of await placesIn(card, options)) expect(y).toBeGreaterThan(under[0][1]);
      await expect(card.getByRole("button", { name: "+ item" })).toHaveCount(0);
      expect((await stat("Armor"))[1]).toBe(0);
      expect((await stat("Magic resist"))[1]).toBe(0);
    },
  );
  await step(
    "hover a faded item: its card names it, and where a click adds it",
    () => options.last().hover(),
    async () => {
      await expect(ui.hovercard).toContainText(OPTIONS.at(-1)!);
      await expect(ui.hovercard).toContainText("Click to add it as the latest item it has bought, at lvl 11.");
    },
  );
  await step(
    "click Zhonya's Hourglass: the latest item it has bought, at 11, the build yours and of six still, no slot moved; its armor in the bonus",
    () => options.nth(2).click(),
    async () => {
      expect(await names()).toEqual([null, null, "Zhonya's Hourglass", null, null, null]);
      expect(await offered()).toEqual(OPTIONS.filter((n) => n !== "Zhonya's Hourglass"));
      await expect(usual).toBeVisible();
      await expect(card).toContainText("Your build: its boots and 2 items at lvl 11.");
      expect(await build()).toEqual([null, null, 3157, null, null, null]);
      expect(await places()).toEqual(at);
      expect((await stat("Armor"))[1]).toBe(50);
    },
  );
  await step(
    "Mercury's Treads: its boots; Guardian Angel: the latest it has bought that's without health or resists still, its first item",
    async () => {
      await card.getByRole("button", { name: "Add Mercury's Treads" }).click();
      await card.getByRole("button", { name: "Add Guardian Angel" }).click();
    },
    async () => {
      expect(await names()).toEqual(["Mercury's Treads", "Guardian Angel", "Zhonya's Hourglass", null, null, null]);
      expect(await offered()).toEqual(["Plated Steelcaps", "Banshee's Veil", "Maw of Malmortius"]);
      expect((await stat("Magic resist"))[1]).toBe(20);
    },
  );
  await step(
    "Plated Steelcaps: in place of its boots, which are offered again; Maw of Malmortius: none it has bought is without, so the next it buys, at 14, not yet at 11: faded, its magic resist not in the bonus",
    async () => {
      await card.getByRole("button", { name: "Add Plated Steelcaps" }).click();
      await card.getByRole("button", { name: "Add Maw of Malmortius" }).hover();
      await expect(ui.hovercard).toContainText("Click to add it as the next item it buys, at lvl 14: not yet, at lvl 11.");
      await card.getByRole("button", { name: "Add Maw of Malmortius" }).click();
    },
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Guardian Angel", "Zhonya's Hourglass", "Maw of Malmortius", null, null]);
      expect(await offered()).toEqual(["Mercury's Treads", "Banshee's Veil"]);
      expect(await later()).toEqual(after(2));
      expect((await stat("Magic resist"))[1]).toBe(0);
      expect(await places()).toEqual(at);
    },
  );
  await step(
    "hover it: bought at 14, not yet",
    () => slots.nth(3).hover(),
    async () => {
      await expect(ui.hovercard).toContainText("Maw of Malmortius");
      await expect(ui.hovercard).toContainText("Bought at lvl 14: not yet, at lvl 11.");
    },
  );
  await step(
    "level +3, 14: a build of your own follows the level too, Maw of Malmortius bought, its magic resist in the bonus",
    async () => {
      await level.focus();
      for (let i = 0; i < 3; i++) await level.press("ArrowRight");
    },
    async () => {
      await expect(levelText).toHaveText("+3 (lvl 14)");
      expect(await names()).toEqual(["Plated Steelcaps", "Guardian Angel", "Zhonya's Hourglass", "Maw of Malmortius", null, null]);
      expect(await later()).toEqual(after(3));
      await expect(card).toContainText("Your build: its boots and 3 items at lvl 14.");
      expect((await stat("Magic resist"))[1]).toBe(40);
    },
  );
  await step(
    "level −2, 9: its boots and Guardian Angel alone, Zhonya's Hourglass's armor gone with its level",
    async () => {
      for (let i = 0; i < 5; i++) await level.press("ArrowLeft");
    },
    async () => {
      await expect(levelText).toHaveText("−2 (lvl 9)");
      expect(await later()).toEqual(after(1));
      expect((await stat("Armor"))[1]).toBe(25 + 45);
      await level.press("ArrowRight");
      await level.press("ArrowRight");
    },
  );
  await step(
    "click an item: taken out, its slot there still, one without health or resists; offered again",
    () => slots.nth(1).click(),
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", null, "Zhonya's Hourglass", "Maw of Malmortius", null, null]);
      expect(await offered()).toEqual(["Mercury's Treads", "Banshee's Veil", "Guardian Angel"]);
      expect(await places()).toEqual(at);
      await expect(shop).toHaveCount(0);
    },
  );
  await step(
    "click the slot it left: the shop, for that slot; banshee, Enter: Banshee's Veil there",
    async () => {
      await slots.nth(1).click();
      await expect(slots.nth(1)).toHaveAttribute("aria-expanded", "true");
      await shop.getByRole("searchbox", { name: "Search items" }).fill("banshee");
      await shop.getByRole("searchbox", { name: "Search items" }).press("Enter");
    },
    async () => {
      await expect(shop).toHaveCount(0);
      expect(await names()).toEqual(["Plated Steelcaps", "Banshee's Veil", "Zhonya's Hourglass", "Maw of Malmortius", null, null]);
    },
  );
  await step(
    "the last slot's shop, zhonya, Enter: an item the build has changes places with what the slot held",
    async () => {
      await slots.nth(5).click();
      await shop.getByRole("searchbox", { name: "Search items" }).fill("zhonya");
      await shop.getByRole("searchbox", { name: "Search items" }).press("Enter");
    },
    async () => expect(await names()).toEqual(["Plated Steelcaps", "Banshee's Veil", null, "Maw of Malmortius", null, "Zhonya's Hourglass"]),
  );
  await step(
    "an item slot's shop, mercury, Enter: boots go to the boots' slot, the slot as it was",
    async () => {
      await slots.nth(2).click();
      await shop.getByRole("searchbox", { name: "Search items" }).fill("mercury");
      await shop.getByRole("searchbox", { name: "Search items" }).press("Enter");
    },
    async () => expect(await names()).toEqual(["Mercury's Treads", "Banshee's Veil", null, "Maw of Malmortius", null, "Zhonya's Hourglass"]),
  );
  await step(
    "click the boots: boots without resists; click again: the shop with boots alone, no categories",
    async () => {
      await slots.nth(0).click();
      expect((await names())[0]).toBeNull();
      await slots.nth(0).click();
    },
    async () => {
      await expect(shop).toBeVisible();
      await expect(shop.getByRole("group", { name: "Categories" })).toHaveCount(0);
      await expect(shop.locator(".item-option").filter({ hasText: "Plated Steelcaps" })).toBeVisible();
      await expect(shop.locator(".item-option").filter({ hasText: "Thornmail" })).toHaveCount(0);
    },
  );
  await step(
    "Escape: closed, the build as it was",
    () => shop.getByRole("searchbox", { name: "Search items" }).press("Escape"),
    async () => {
      await expect(shop).toHaveCount(0);
      expect(await build()).toEqual([null, 3102, null, 3156, null, 3157]);
    },
  );
  await step(
    "Use the typical build",
    () => usual.click(),
    async () => {
      expect(await build()).toBeUndefined();
      expect(await names()).toEqual([null, null, null, null, null, null]);
      expect(await offered()).toEqual(OPTIONS);
    },
  );
  await step(
    "level +5, 16, Guardian Angel: its fourth item, the latest it has bought there; the same level again, it's to come",
    async () => {
      await level.focus();
      await level.press("End");
      await card.getByRole("button", { name: "Add Guardian Angel" }).click();
      expect(await names()).toEqual([null, null, null, null, "Guardian Angel", null]);
      expect((await stat("Armor"))[1]).toBe(45);
      for (let i = 0; i < 5; i++) await level.press("ArrowLeft");
    },
    async () => {
      expect(await later()).toEqual(after(2));
      expect((await stat("Armor"))[1]).toBe(0);
      await usual.click();
    },
  );
  await step(
    "an item added and taken out again: the typical build, not one of your own",
    async () => {
      await card.getByRole("button", { name: "Add Banshee's Veil" }).click();
      await expect(usual).toBeVisible();
      await card.getByRole("button", { name: "Remove Banshee's Veil" }).click();
    },
    async () => {
      expect(await build()).toBeUndefined();
      await expect(usual).toHaveCount(0);
    },
  );
  const buy = async (slot: number, search: string) => {
    await slots.nth(slot).click();
    await shop.getByRole("searchbox", { name: "Search items" }).fill(search);
    await shop.getByRole("searchbox", { name: "Search items" }).press("Enter");
  };
  await step(
    "the four items it's offered added, the two it has bought and then the next two it buys, and Thornmail bought for the fifth",
    async () => {
      for (const name of OPTIONS.slice(2)) await card.getByRole("button", { name: `Add ${name}` }).click();
      await buy(5, "thornmail");
    },
    async () => {
      expect(await names()).toEqual([null, "Banshee's Veil", "Zhonya's Hourglass", "Guardian Angel", "Maw of Malmortius", "Thornmail"]);
      expect(await offered()).toEqual(["Plated Steelcaps", "Mercury's Treads"]);
    },
  );
  await step(
    "Zhonya's Hourglass taken out, Frozen Heart bought for its slot: no slot free, so it isn't to add again; boots are",
    async () => {
      await card.getByRole("button", { name: "Remove Zhonya's Hourglass" }).click();
      await buy(2, "frozen heart");
    },
    async () => {
      expect(await names()).toEqual([null, "Banshee's Veil", "Frozen Heart", "Guardian Angel", "Maw of Malmortius", "Thornmail"]);
      expect(await offered()).toEqual(["Plated Steelcaps", "Mercury's Treads", "Zhonya's Hourglass"]);
      await expect(card.getByRole("button", { name: "Add Zhonya's Hourglass" })).toBeDisabled();
      await expect(card.getByRole("button", { name: "Add Plated Steelcaps" })).toBeEnabled();
      await expect(slots).toHaveCount(6);
    },
  );
  await step(
    "the tank's build is its own: its typical six",
    () => mode("Tank").click(),
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Sunfire Aegis", "Kaenic Rookern", "Thornmail", "Jak'Sho, The Protean", "Warmog's Armor"]);
      expect(await later()).toEqual(after(2));
      await expect(options).toHaveCount(0);
      await expect(card).toContainText("Typical build: its boots and 2 items at lvl 11.");
    },
  );
  await step(
    "Squishy again: its typical build, the one you made gone with the switch",
    () => mode("Squishy").click(),
    async () => {
      expect(await build()).toBeUndefined();
      expect(await names()).toEqual([null, null, null, null, null, null]);
    },
  );
  let total = 0;
  const share = async () => num(await ui.card("Result").locator(".stat-tile .value").first().innerText());
  let ofHealth = 0;
  await step(
    "Current HP 50%: the damage's share of the target's health is of its maximum still, not twice as much",
    async () => {
      total = await ui.total();
      ofHealth = await share();
      const hp = card.getByRole("slider", { name: /^Current HP/ });
      await hp.focus();
      for (let i = 0; i < 50; i++) await hp.press("ArrowLeft");
    },
    async () => {
      await expect(card.getByRole("slider", { name: "Current HP (50%)" })).toBeVisible();
      expect((await ui.state()).target.hpPercent).toBe(50);
      expect(ofHealth).toBeGreaterThan(10);
      expect(await share()).toBeCloseTo((ofHealth * (await ui.total())) / total, 0);
    },
  );
  await step(
    "damage reduction 20%: less damage",
    async () => {
      total = await ui.total();
      await card.getByRole("spinbutton", { name: "Damage reduction %" }).fill("20");
    },
    async () => {
      expect((await ui.state()).target.damageReduction).toBe(0.2);
      expect(await ui.total()).toBeLessThan(total);
    },
  );
});

test("a build's items, each at the level it's bought: one dragged, or moved with the arrow keys, to another level, the boots first always", async ({ ui }) => {
  const { page, step } = ui;
  const { card, slots, later, options, names, stat } = parts(ui);
  const build = async () => ((await ui.state()).target as { build?: (number | null)[] }).build;
  const [steelcaps, trinity, sky, sterak, dance, maw] = [3047, 3078, 6610, 3053, 6333, 3156];
  const NAMES = ["Plated Steelcaps", "Trinity Force", "Sundered Sky", "Sterak's Gage", "Death's Dance", "Maw of Malmortius"];
  const soon = [false, false, false, true, true, true];

  await step(
    "load against a fighter: all six of its build, its boots and two items bought at 11, the three it buys later faded; no others offered",
    () => ui.open({ target: { mode: "fighter" } }),
    async () => {
      expect(await names()).toEqual(NAMES);
      expect(await later()).toEqual(soon);
      await expect(options).toHaveCount(0);
      await expect(card).toContainText("Typical build: its boots and 2 items at lvl 11.");
      expect(await build()).toBeUndefined();
      expect((await stat("Magic resist"))[1]).toBe(0);
    },
  );
  await step(
    "Maw of Malmortius, bought at 18, dragged onto its first item's place: held there, the others make way, not removed by the press; let go, it's bought at 9, the build yours, its magic resist in the bonus",
    () =>
      ui.drag(slots.nth(5), slots.nth(1), async () => {
        await expect(slots.nth(5)).toHaveClass(/dragging/);
        // As it would be there: bought.
        await expect(slots.nth(5)).not.toHaveClass(/later/);
        expect(await build()).toBeUndefined();
      }),
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Maw of Malmortius", "Trinity Force", "Sundered Sky", "Sterak's Gage", "Death's Dance"]);
      expect(await build()).toEqual([steelcaps, maw, trinity, sky, sterak, dance]);
      expect(await later()).toEqual(soon);
      await expect(card.locator(".target-slot.dragging")).toHaveCount(0);
      await expect(card).toContainText("Your build: its boots and 2 items at lvl 11.");
      expect((await stat("Magic resist"))[1]).toBe(40);
    },
  );
  await step(
    "Trinity Force dragged onto the boots: no further than the first item's place, the boots first still",
    () => ui.drag(slots.nth(2), slots.nth(0)),
    async () => expect(await build()).toEqual([steelcaps, trinity, maw, sky, sterak, dance]),
  );
  await step(
    "the boots dragged: they stay, and aren't taken off by a press that moved",
    () => ui.drag(slots.nth(0), slots.nth(3)),
    async () => expect(await build()).toEqual([steelcaps, trinity, maw, sky, sterak, dance]),
  );
  await step(
    "Maw of Malmortius dragged a little, Escape: back where it was",
    async () => {
      const b = (await slots.nth(2).boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width * 2.5, b.y + b.height / 2, { steps: 8 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
    },
    async () => expect(await build()).toEqual([steelcaps, trinity, maw, sky, sterak, dance]),
  );
  await step(
    "the first item focused, ArrowRight twice: its third, the focus with it; ArrowLeft: its second",
    async () => {
      await slots.nth(1).focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await expect(slots.nth(3)).toBeFocused();
      await page.keyboard.press("ArrowLeft");
    },
    async () => {
      await expect(slots.nth(2)).toBeFocused();
      expect(await build()).toEqual([steelcaps, maw, trinity, sky, sterak, dance]);
    },
  );
  await step(
    "ArrowLeft on the first item, ArrowRight on the last and on the boots: each stays",
    async () => {
      await slots.nth(1).focus();
      await page.keyboard.press("ArrowLeft");
      await slots.nth(5).focus();
      await page.keyboard.press("ArrowRight");
      await slots.nth(0).focus();
      await page.keyboard.press("ArrowRight");
    },
    async () => expect(await build()).toEqual([steelcaps, maw, trinity, sky, sterak, dance]),
  );
  await step(
    "Trinity Force taken out, the slot it left dragged to the last place: the items after it each a level sooner",
    async () => {
      await card.getByRole("button", { name: "Remove Trinity Force" }).click();
      await ui.drag(slots.nth(2), slots.nth(5));
    },
    async () => {
      expect(await build()).toEqual([steelcaps, maw, sky, sterak, dance, null]);
      expect(await later()).toEqual(soon);
    },
  );
  await step(
    "a reload: the build as it was, from the address",
    () => page.reload(),
    async () => expect(await names()).toEqual(["Plated Steelcaps", "Maw of Malmortius", "Sundered Sky", "Sterak's Gage", "Death's Dance", null]),
  );
  await step(
    "a link with a build of another shape, four items and the boots second: six slots, the boots first",
    () => ui.open({ target: { mode: "fighter", build: [maw, steelcaps, trinity, sky] } }),
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Maw of Malmortius", "Trinity Force", "Sundered Sky", null, null]);
      expect(await later()).toEqual(soon);
    },
  );
  await step(
    "a champion's build too: Jinx's six slots, her boots and two items hers at 11, none to add a seventh with, no typical build to go back to",
    async () => {
      await ui.open({ target: { mode: "champion", champion: "Jinx", build: [3006, 3031, 3094, 3036, null, null] } });
      // Below the champion's picker, past the window's end.
      await slots.nth(1).scrollIntoViewIfNeeded();
    },
    async () => {
      expect(await names()).toEqual(["Berserker's Greaves", "Infinity Edge", "Rapid Firecannon", "Lord Dominik's Regards", null, null]);
      expect(await later()).toEqual(soon);
      await expect(card).toContainText("Your build: its boots and 2 items at lvl 11.");
      await expect(card.getByRole("button", { name: "+ item" })).toHaveCount(0);
      await expect(card.getByRole("button", { name: "Use the typical build" })).toHaveCount(0);
      await expect(options).toHaveCount(0);
    },
  );
  await step(
    "her second item dragged before her first",
    () => ui.drag(slots.nth(2), slots.nth(1)),
    async () => expect(await build()).toEqual([3006, 3094, 3031, 3036, null, null]),
  );
});

test("a slot's shop: right under the build, as far down with defensive items offered as without; a click right above it, beside the slots or between them, closes it", async ({
  ui,
}) => {
  const { page, step } = ui;
  const { card, mode, slots, options, shop } = parts(ui);
  /** How far under the build, its slots and their levels, the shop opens. */
  const under = async () => {
    const [levels, s] = [(await card.locator(".target-levels").boundingBox())!, (await shop.boundingBox())!];
    return Math.round(s.y - (levels.y + levels.height));
  };
  let gap = 0;
  await step(
    "load, a squishy; its first item's slot: the shop right under the build, over the defensive items it's offered",
    async () => {
      await ui.open();
      await slots.nth(1).click();
    },
    async () => {
      await expect(shop).toBeVisible();
      gap = await under();
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(12);
      const [s, o] = [(await shop.boundingBox())!, (await options.first().boundingBox())!];
      // It starts where they do, a few pixels under the build, and reaches past them.
      expect(Math.abs(s.y - o.y)).toBeLessThan(6);
      expect(s.y + s.height).toBeGreaterThan(o.y + o.height);
    },
  );
  await step(
    "a click beside the slots, right above the shop: closed",
    async () => {
      const b = (await slots.nth(5).boundingBox())!;
      await page.mouse.click(b.x + b.width + 40, b.y + b.height / 2);
    },
    () => expect(shop).toHaveCount(0),
  );
  await step(
    "open again, a click between two slots: closed",
    async () => {
      await slots.nth(1).click();
      await expect(shop).toBeVisible();
      const [a, b] = [(await slots.nth(2).boundingBox())!, (await slots.nth(3).boundingBox())!];
      await page.mouse.click((a.x + a.width + b.x) / 2, a.y + a.height / 2);
    },
    () => expect(shop).toHaveCount(0),
  );
  await step(
    "open again, a click on a level under a slot: closed",
    async () => {
      await slots.nth(1).click();
      await expect(shop).toBeVisible();
      await card.locator(".target-levels > span").nth(4).click();
    },
    () => expect(shop).toHaveCount(0),
  );
  await step(
    "open again, a click on another slot: the shop is that slot's; on that slot again: closed",
    async () => {
      await slots.nth(1).click();
      await slots.nth(3).click();
      await expect(shop).toBeVisible();
      expect(await attrs(slots, "aria-expanded")).toEqual(["false", "false", "false", "true", "false", "false"]);
      await slots.nth(3).click();
    },
    () => expect(shop).toHaveCount(0),
  );
  await step(
    "Fighter, its first item taken out and the slot's shop: as far under its build, which has no items offered below",
    async () => {
      await mode("Fighter").click();
      await slots.nth(1).click();
      await slots.nth(1).click();
    },
    async () => {
      await expect(options).toHaveCount(0);
      await expect(shop).toBeVisible();
      expect(await under()).toBe(gap);
    },
  );
  await step(
    "Champion, a slot's shop: a click on the mode closes the one open, and this one is as far under her build",
    async () => {
      await mode("Champion").click();
      await expect(shop).toHaveCount(0);
      await slots.nth(2).click();
    },
    async () => {
      await expect(shop).toBeVisible();
      expect(await under()).toBe(gap);
    },
  );
});

test("champion and custom numbers", async ({ ui }) => {
  const { page, step } = ui;
  const { card, mode, levelText, slots, later, names, shop, stat, field } = parts(ui);
  const search = card.getByRole("searchbox", { name: "Target champion" });
  const options = card.getByRole("option");

  await step("load", () => ui.open());
  await step(
    "Champion: Jinx with an item, her first of the six slots of her build",
    () => mode("Champion").click(),
    async () => {
      await expect(search).toHaveValue("Jinx");
      expect(await names()).toEqual([null, "Infinity Edge", null, null, null, null]);
      expect(await later()).toEqual([false, false, false, true, true, true]);
    },
  );
  await step(
    "malph, click the first",
    async () => {
      await search.click();
      await search.fill("malph");
      await options.first().click();
    },
    async () => {
      await expect(search).toHaveValue("Malphite");
      expect(((await ui.state()).target as { champion?: string }).champion).toBe("Malphite");
    },
  );
  let first = "";
  await step(
    "gar, ArrowDown, ArrowUp, Enter: the first match",
    async () => {
      await search.click();
      await search.fill("gar");
      first = await options.first().locator("span:not(.icon)").first().innerText();
      for (const key of ["ArrowDown", "ArrowUp", "Enter"]) await search.press(key);
    },
    () => expect(search).toHaveValue(first),
  );
  await step(
    "the slot of the item bought at 11, randuin, click it: its second item, its armor in the bonus",
    async () => {
      await slots.nth(2).click();
      await shop.getByRole("searchbox", { name: "Search items" }).fill("randuin");
      await shop.locator(".item-option").first().click();
    },
    async () => {
      expect(await names()).toEqual([null, "Infinity Edge", "Randuin's Omen", null, null, null]);
      await expect(card.getByRole("button", { name: "Remove Randuin's Omen" })).toBeVisible();
      expect((await stat("Armor"))[1]).toBe(75);
    },
  );
  await step(
    "hover it: its card names it, only its stats count",
    () => slots.nth(2).hover(),
    async () => {
      await expect(ui.hovercard).toContainText("Randuin's Omen");
      await expect(ui.hovercard).toContainText("Only its stats count");
    },
  );
  await step(
    "click the first item: taken out, its slot there still",
    () => slots.nth(1).click(),
    async () => {
      expect(await names()).toEqual([null, null, "Randuin's Omen", null, null, null]);
      await expect(ui.hovercard).toHaveCount(0);
    },
  );
  await step(
    "level −1, 10: a champion's build follows its level too, Randuin's Omen not bought yet, its armor not in the bonus",
    async () => {
      await card.getByRole("slider", { name: "Target level relative to yours" }).focus();
      await page.keyboard.press("ArrowLeft");
    },
    async () => {
      await expect(levelText).toHaveText("−1 (lvl 10)");
      expect(await later()).toEqual([false, false, true, true, true, true]);
      expect((await stat("Armor"))[1]).toBe(0);
    },
  );

  const stats = async () => Object.fromEntries(await Promise.all(["Health", "Armor", "Magic resist"].map(async (s) => [s, await stat(s)] as const)));
  let shown: Record<string, number[]> = {};
  await step(
    "Custom: the champion's numbers, to type in",
    async () => {
      shown = await stats();
      await mode("Custom").click();
    },
    async () => {
      await expect(field("Base health")).toBeVisible();
      expect(await stats()).toEqual(shown);
    },
  );
  await step(
    "base health 2000: the total follows",
    () => field("Base health").fill("2000"),
    async () => {
      const [base, bonus, total] = await stat("Health");
      expect(base).toBe(2000);
      expect(total).toBe(base + bonus);
    },
  );
  await step(
    "↑ in base health: 2100, health going in steps of 100; armor and magic resist in fives",
    () => field("Base health").press("ArrowUp"),
    async () => {
      expect((await stat("Health"))[0]).toBe(2100);
      for (const f of ["Base health", "Bonus health", "Total health"]) await expect(field(f)).toHaveAttribute("step", "100");
      for (const f of ["Base armor", "Bonus magic resist"]) await expect(field(f)).toHaveAttribute("step", "5");
    },
  );
  const mr = await stat("Magic resist");
  await step(
    "total magic resist 120 typed: nothing yet",
    () => field("Total magic resist").fill("120"),
    async () => expect(((await ui.state()).target as { bonus: { mr: number } }).bonus.mr).toBe(mr[1]),
  );
  await step(
    "Enter: the base kept, the bonus the rest",
    () => field("Total magic resist").press("Enter"),
    async () => expect(await stat("Magic resist")).toEqual([mr[0], 120 - mr[0], 120]),
  );
  await step(
    "total health 1500, then another field: below the base, the base goes down",
    async () => {
      await field("Total health").fill("1500");
      await field("Base armor").focus();
    },
    async () => expect(await stat("Health")).toEqual([1500, 0, 1500]),
  );
  const armor = await stat("Armor");
  await step(
    "total armor 999, Escape: as it was",
    async () => {
      await field("Total armor").fill("999");
      await field("Total armor").press("Escape");
      await field("Base armor").focus();
    },
    async () => expect(await stat("Armor")).toEqual(armor),
  );
  await step(
    "base armor −5 is 0",
    () => field("Base armor").fill("-5"),
    async () => expect((await stat("Armor"))[0]).toBe(0),
  );
  await step(
    "Champion, then Custom again: from the champion's numbers again",
    async () => {
      await mode("Champion").click();
      await expect(field("Base health")).toHaveCount(0);
      shown = await stats();
      await mode("Custom").click();
    },
    async () => {
      await expect(field("Base health")).toBeVisible();
      expect(await stats()).toEqual(shown);
    },
  );
});

test("the target's level, health and damage reduction off what they start as: each its reset, nothing moved by it", async ({ ui }) => {
  const { page, step } = ui;
  const { card, mode, level, levelText } = parts(ui);
  const resets = card.getByRole("button", { name: /^Reset / });
  const reset = (label: string) => card.getByRole("button", { name: `Reset ${label}`, exact: true });
  const health = card.getByRole("slider", { name: /^Current HP/ });
  const reduction = card.getByRole("spinbutton", { name: "Damage reduction %" });
  /** Where fields are in the card: nothing moves as a reset comes or goes. */
  const box = (...fields: (typeof level)[]) => Promise.all(fields.map(async (f) => (await placesIn(card, f))[0]));
  let at: number[][] = [];

  await step(
    "load: none changed, no reset",
    () => ui.open(),
    async () => {
      await expect(resets).toHaveCount(0);
      await expect(levelText).toHaveText("same (lvl 11)");
      at = await box(level, health, reduction);
    },
  );
  await step(
    "level +1: its reset before the level, the slider as long as it was",
    async () => {
      await level.focus();
      await page.keyboard.press("ArrowRight");
    },
    async () => {
      await expect(levelText).toHaveText("+1 (lvl 12)");
      await expect(resets).toHaveCount(1);
      await expect(reset("Target level")).toHaveAttribute("title", "Changed. Reset to the default: your level");
      expect(await box(level)).toEqual([at[0]]);
      const [button, text] = [await reset("Target level").boundingBox(), await levelText.boundingBox()];
      expect(button!.x + button!.width).toBeLessThan(text!.x);
    },
  );
  await step(
    "its reset, with the keyboard: your level again, the focus back on the slider",
    async () => {
      await page.keyboard.press("Tab");
      await expect(reset("Target level")).toBeFocused();
      await page.keyboard.press("Enter");
    },
    async () => {
      await expect(levelText).toHaveText("same (lvl 11)");
      await expect(level).toBeFocused();
      await expect(resets).toHaveCount(0);
      expect((await ui.state()).target).toMatchObject({ levelDiff: 0 });
      expect(await box(level)).toEqual([at[0]]);
    },
  );
  await step(
    "Current HP 97%: its reset after its label, the fields where they were",
    async () => {
      await health.focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    },
    async () => {
      await expect(card.getByRole("slider", { name: "Current HP (97%)" })).toBeVisible();
      await expect(reset("Current HP")).toHaveAttribute("title", "Changed. Reset to the default: 100%");
      expect(await box(level, health, reduction)).toEqual(at);
    },
  );
  await step(
    "damage reduction 20: a reset of its own",
    () => reduction.fill("20"),
    async () => {
      await expect(resets).toHaveCount(2);
      await expect(reset("Damage reduction %")).toHaveAttribute("title", "Changed. Reset to the default: 0");
      expect(await box(level, health, reduction)).toEqual(at);
    },
  );
  await step(
    "Custom numbers: no level, the two resets still",
    () => mode("Custom").click(),
    () => expect(resets).toHaveCount(2),
  );
  await step(
    "click both: full health, no reduction, no reset",
    async () => {
      await reset("Current HP").click();
      await reset("Damage reduction %").click();
    },
    async () => {
      await expect(resets).toHaveCount(0);
      await expect(reduction).toHaveValue("0");
      await expect(reduction).not.toBeFocused();
      expect((await ui.state()).target).toMatchObject({ hpPercent: 100, damageReduction: 0 });
    },
  );
  await step(
    "a link to a tank three levels down, at half health behind 30%: the three resets as it opens",
    () => ui.open({ target: { mode: "tank", levelDiff: -3, hpPercent: 50, damageReduction: 0.3 } }),
    async () => {
      await expect(resets).toHaveCount(3);
      await expect(levelText).toHaveText("−3 (lvl 8)");
    },
  );
});

test("a setting not as the page starts with it: its reset before its checkbox", async ({ ui }) => {
  const { step } = ui;
  const settings = ui.card("Settings");
  const boxes = settings.getByRole("checkbox");
  const resets = settings.getByRole("button", { name: /^Reset / });
  const reset = (label: string) => settings.getByRole("button", { name: `Reset ${label}`, exact: true });
  const places = () => placesIn(settings, boxes);
  let at: number[][] = [];

  await step(
    "load, Sorcerer's Shoes in the build: no setting changed, no reset",
    () => ui.open(),
    async () => {
      await expect(boxes).toHaveCount(6);
      await expect(resets).toHaveCount(0);
      at = await places();
    },
  );
  await step(
    "each clicked: each its reset, to what it was; the checkboxes where they were",
    async () => {
      for (const b of await boxes.all()) await b.click();
    },
    async () => {
      await expect(resets).toHaveCount(6);
      expect(await attrs(resets, "title")).toEqual(["on", "off", "on", "off", "off", "off"].map((to) => `Changed. Reset to the default: ${to}`));
      expect(await places()).toEqual(at);
      expect((await ui.state()).settings).toEqual({
        castDuration: false,
        finishDots: false,
        executes: false,
        questBoots: true,
        components: true,
        actives: true,
      });
      expect((await ui.state()).items).toContain(3175);
      const [button, checkbox] = [await resets.first().boundingBox(), await boxes.first().boundingBox()];
      expect(button!.x + button!.width).toBeLessThan(checkbox!.x);
    },
  );
  await step(
    "the tier 3 boots' reset: off, the build's boots Sorcerer's Shoes again",
    () => reset("Tier 3 boots (mid lane quest)").click(),
    async () => {
      await expect(resets).toHaveCount(5);
      await expect(settings.getByRole("checkbox", { name: "Tier 3 boots (mid lane quest)" })).not.toBeChecked();
      expect((await ui.state()).settings.questBoots).toBe(false);
      expect((await ui.state()).items).toContain(3020);
    },
  );
  await step(
    "burns and bleeds' reset: they finish again; components unchecked by hand: no reset for it either",
    async () => {
      await reset("Stop burns and bleeds when the combo ends").click();
      await settings.getByRole("checkbox", { name: "Components in Item value" }).click();
    },
    async () => {
      await expect(resets).toHaveCount(3);
      expect((await ui.state()).settings).toMatchObject({ finishDots: true, components: false });
    },
  );
});

test("settings", async ({ ui }) => {
  const { step } = ui;
  const settings = ui.card("Settings");
  const box = settings.getByRole("checkbox", { name: "Stop burns and bleeds when the combo ends" });
  let total = 0;
  await step(
    "load Ignite in the combo: burns and bleeds finish, nothing to switch on; the Duration's setting first",
    () => ui.open({ combo: "E Q W R AA R ignite" }),
    async () => {
      await expect(box).not.toBeChecked();
      expect((await ui.state()).settings.finishDots).toBe(true);
      await expect(settings.getByRole("checkbox").first()).toHaveAccessibleName("“Duration” counts to the last cast");
      total = await ui.total();
    },
  );
  await step(
    "check it: Ignite, cast last, burns for nothing once the combo has ended",
    () => box.click(),
    async () => {
      await expect(box).toBeChecked();
      expect((await ui.state()).settings.finishDots).toBe(false);
      expect(await ui.total()).toBeLessThan(total);
    },
  );
  const combo = ui.card("Combo");
  const seconds = async () => num(await ui.card("Result").locator(".stat-tile .value").nth(1).innerText());
  let stopped = 0;
  let duration = 0;
  await step(
    "a wait as the last step, 2 seconds: the combo ends later, so two of Ignite's ticks land in it, and the Duration counts it",
    async () => {
      stopped = await ui.total();
      duration = await seconds();
      await combo.getByRole("button", { name: "Edit as text" }).click();
      await combo.getByRole("textbox", { name: "Combo shorthand" }).fill("E Q W R AA R ignite wait{2s}");
      await combo.getByRole("textbox", { name: "Combo shorthand" }).press("Enter");
    },
    async () => {
      const waited = await ui.total();
      expect(waited).toBeGreaterThan(stopped);
      expect(waited).toBeLessThan(total);
      expect(await seconds()).toBeCloseTo(duration + 2, 2);
    },
  );
  await step(
    "uncheck it by its label: as before",
    () => settings.getByText("Stop burns and bleeds when the combo ends").click(),
    async () => {
      await expect(box).not.toBeChecked();
      expect(await ui.total()).toBe(total);
    },
  );
});

test("executes: the line on the health bar, and the setting that turns them off", async ({ ui }) => {
  const { step } = ui;
  const box = ui.card("Settings").getByRole("checkbox", { name: "Executes kill below their health line" });
  const bar = ui.card("Result").getByRole("img", { name: /^Target health bar/ });
  let total = 0;
  await step(
    "load Zeri's Burst Fire and an attack on 220 health, 300 units away: the attack takes it below her execute line, marked on the bar",
    () =>
      ui.open({
        champion: "Zeri",
        items: [],
        options: { distance: 300 },
        combo: "Q AA",
        target: { mode: "custom", base: { hp: 220, armor: 30, mr: 30 }, bonus: { hp: 0, armor: 0, mr: 0 } },
      }),
    async () => {
      await expect(box).toBeChecked();
      await expect(bar).toHaveAttribute("aria-label", /; Living Battery \(execute\) below \d+$/);
      await expect(ui.card("Result").locator(".stat-tile.end")).toContainText("Kill at");
      total = await ui.total();
    },
  );
  await step(
    "hover the line: the execute and the health it kills below",
    async () => {
      const line = num(/below ([\d,]+)$/.exec((await bar.getAttribute("aria-label"))!)![1]);
      const b = (await bar.boundingBox())!;
      await ui.page.mouse.move(b.x + b.width * (1 - line / 220), b.y + 10);
    },
    async () => {
      await expect(ui.tooltip).toContainText("Living Battery (execute)");
      await expect(ui.tooltip).toContainText("Kills below");
    },
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "uncheck it: no execute, no line; the address keeps it",
    () => box.click(),
    async () => {
      expect((await ui.state()).settings).toEqual({
        finishDots: true,
        executes: false,
        castDuration: true,
        questBoots: false,
        components: false,
        actives: false,
      });
      await expect(bar).not.toHaveAttribute("aria-label", /execute/);
      await expect(ui.card("Result").locator(".stat-tile.end")).toHaveCount(0);
      expect(await ui.total()).toBeLessThan(total);
    },
  );
  await step(
    "check it again: as before",
    () => box.click(),
    async () => {
      await expect(bar).toHaveAttribute("aria-label", /execute/);
      expect(await ui.total()).toBe(total);
    },
  );
});
