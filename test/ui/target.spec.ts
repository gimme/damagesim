// The Target card: its five modes, a preset's build, a champion with items, and the editable table of
// custom numbers. A build's items are in the order bought: one is dragged, or moved with the arrow
// keys, to another place. The squishy's typical build has no defensive items: the ones it commonly
// buys are faded beside it, a click adding one in place of an item without health or resists.

import { test, expect, attrs, num, placesIn, type UI } from "./ui.ts";

const parts = (ui: UI) => {
  const card = ui.card("Target");
  const row = (label: string) => card.locator("table.target-stats tbody tr").filter({ has: ui.page.getByRole("rowheader", { name: label }) });
  return {
    card,
    mode: (m: string) => card.getByRole("group", { name: "Target" }).getByRole("button", { name: m }),
    level: card.getByRole("slider", { name: "Target level relative to yours" }),
    levelText: card.locator(".target-field strong.num"),
    items: card.locator(".target-item:not(.offered)"),
    later: card.locator(".target-item.later"),
    options: card.locator(".target-item.option"),
    /** The build's items by name, in order; null for one without health or resists. */
    names: async () =>
      (await attrs(card.locator(".target-item:not(.offered)"), "aria-label")).map((l) => {
        const name = /^Remove (.*)$/.exec(l!)![1];
        return name === "item without health or resists" ? null : name;
      }),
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
  const { card, mode, level, levelText, items, later, options, names, shop, stat } = parts(ui);
  const OPTIONS = ["Plated Steelcaps", "Mercury's Treads", "Zhonya's Hourglass", "Banshee's Veil", "Guardian Angel", "Maw of Malmortius"];
  const offered = async () => (await attrs(options, "aria-label")).map((l) => /^Add (.*)$/.exec(l!)![1]);
  let squishy = { health: 0, total: 0 };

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
    "Home: −5",
    () => level.press("Home"),
    () => expect(levelText).toHaveText("−5 (lvl 6)"),
  );
  await step(
    "End: +5",
    () => level.press("End"),
    () => expect(levelText).toHaveText("+5 (lvl 16)"),
  );
  await step(
    "the same level: its typical build now, boots and two items without health or resists; faded beside them, the defensive items it commonly buys",
    async () => {
      for (let i = 0; i < 5; i++) await level.press("ArrowLeft");
    },
    async () => {
      await expect(levelText).toHaveText("same (lvl 11)");
      expect(await names()).toEqual([null, null, null]);
      await expect(later).toHaveCount(0);
      expect(await offered()).toEqual(OPTIONS);
      await expect(card).toContainText("Typical build for lvl 11: no defensive items.");
      expect((await stat("Armor"))[1]).toBe(0);
      expect((await stat("Magic resist"))[1]).toBe(0);
    },
  );
  await step(
    "hover a faded item: its card names it",
    () => options.last().hover(),
    async () => expect(ui.hovercard).toContainText(OPTIONS.at(-1)!),
  );
  await step(
    "click Zhonya's Hourglass: its latest item, in place of one without, the build yours; its armor in the bonus",
    () => options.nth(2).click(),
    async () => {
      expect(await names()).toEqual([null, null, "Zhonya's Hourglass"]);
      expect(await offered()).toEqual(OPTIONS.filter((n) => n !== "Zhonya's Hourglass"));
      await expect(card.getByRole("button", { name: "Use the typical build" })).toBeVisible();
      expect(((await ui.state()).target as { build?: unknown[] }).build).toEqual([null, null, 3157]);
      expect((await stat("Armor"))[1]).toBe(50);
    },
  );
  await step(
    "Mercury's Treads: where its boots are, first; Guardian Angel: its latest, after Zhonya's Hourglass",
    async () => {
      await card.getByRole("button", { name: "Add Mercury's Treads" }).click();
      await card.getByRole("button", { name: "Add Guardian Angel" }).click();
    },
    async () => {
      expect(await names()).toEqual(["Mercury's Treads", "Zhonya's Hourglass", "Guardian Angel"]);
      expect(await offered()).toEqual(["Plated Steelcaps", "Banshee's Veil", "Maw of Malmortius"]);
    },
  );
  await step(
    "Plated Steelcaps: in place of its boots; Maw of Malmortius: one more, none without health or resists left",
    async () => {
      await card.getByRole("button", { name: "Add Plated Steelcaps" }).click();
      await card.getByRole("button", { name: "Add Maw of Malmortius" }).click();
    },
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Zhonya's Hourglass", "Guardian Angel", "Maw of Malmortius"]);
      expect(await offered()).toEqual(["Mercury's Treads", "Banshee's Veil"]);
    },
  );
  await step(
    "click an item: removed, and offered again",
    () => items.nth(1).click(),
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Guardian Angel", "Maw of Malmortius"]);
      expect(await offered()).toEqual(["Mercury's Treads", "Zhonya's Hourglass", "Banshee's Veil"]);
    },
  );
  await step(
    "Use the typical build",
    () => card.getByRole("button", { name: "Use the typical build" }).click(),
    async () => {
      expect(((await ui.state()).target as { build?: unknown[] }).build).toBeUndefined();
      expect(await names()).toEqual([null, null, null]);
      expect(await offered()).toEqual(OPTIONS);
    },
  );
  await step(
    "level +5: boots and four items, none defensive at 16 either; a full build of them at 18 offers them all still",
    async () => {
      await level.focus();
      await level.press("End");
    },
    async () => {
      expect(await names()).toEqual([null, null, null, null, null]);
      expect(await offered()).toEqual(OPTIONS);
      for (const o of await options.all()) await expect(o).toBeEnabled();
      for (let i = 0; i < 5; i++) await level.press("ArrowLeft");
    },
  );
  await step(
    "+ item, thornmail, Enter: in its build",
    async () => {
      await card.getByRole("button", { name: "+ item" }).click();
      await shop.getByRole("searchbox", { name: "Search items" }).fill("thornmail");
      await shop.getByRole("searchbox", { name: "Search items" }).press("Enter");
    },
    () => expect(card.getByRole("button", { name: "Remove Thornmail" })).toBeVisible(),
  );
  await step(
    "the tank's build is its own",
    () => mode("Tank").click(),
    () => expect(card.getByRole("button", { name: "Remove Thornmail" })).toHaveCount(0),
  );
  await step(
    "Squishy again: its typical build, the one you made gone with the switch",
    () => mode("Squishy").click(),
    async () => {
      await expect(card.getByRole("button", { name: "Remove Thornmail" })).toHaveCount(0);
      expect(await names()).toEqual([null, null, null]);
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

test("a build's items, in the order bought: the ones it buys later a click each, one dragged to another place or moved with the arrow keys", async ({ ui }) => {
  const { page, step } = ui;
  const { card, items, later, options, names } = parts(ui);
  const build = async () => ((await ui.state()).target as { build?: (number | null)[] }).build;
  const [steelcaps, trinity, sky, maw] = [3047, 3078, 6610, 3156];

  await step(
    "load against a fighter: boots and two items at 11, the three it buys later faded, no others offered",
    () => ui.open({ target: { mode: "fighter" } }),
    async () => {
      expect(await names()).toEqual(["Plated Steelcaps", "Trinity Force", "Sundered Sky"]);
      expect(await attrs(later, "aria-label")).toEqual([
        "Add Sterak's Gage, bought around level 14",
        "Add Death's Dance, bought around level 16",
        "Add Maw of Malmortius, bought around level 18",
      ]);
      await expect(options).toHaveCount(0);
      await expect(card).toContainText("Typical build for lvl 11. The faded items come at lvl 14, 16 and 18.");
      expect(await build()).toBeUndefined();
    },
  );
  await step(
    "click the last faded one: bought now, its latest, the build yours",
    () => later.last().click(),
    async () => {
      expect(await build()).toEqual([steelcaps, trinity, sky, maw]);
      await expect(later).toHaveCount(0);
      await expect(card).toContainText("Your build, in the order it's bought.");
    },
  );
  await step(
    "Maw of Malmortius dragged onto the boots: held there, the others make way; let go, it's first, and not removed by the press",
    () =>
      ui.drag(items.nth(3), items.nth(0), async () => {
        await expect(items.nth(3)).toHaveClass(/dragging/);
        expect(await build()).toEqual([steelcaps, trinity, sky, maw]);
      }),
    async () => {
      expect(await names()).toEqual(["Maw of Malmortius", "Plated Steelcaps", "Trinity Force", "Sundered Sky"]);
      expect(await build()).toEqual([maw, steelcaps, trinity, sky]);
      await expect(card.locator(".target-item.dragging")).toHaveCount(0);
    },
  );
  await step(
    "Trinity Force dragged a little, Escape: back where it was",
    async () => {
      const b = (await items.nth(2).boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x - b.width, b.y + b.height / 2, { steps: 8 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
    },
    async () => expect(await build()).toEqual([maw, steelcaps, trinity, sky]),
  );
  await step(
    "the first focused, ArrowRight twice: third, the focus with it; ArrowLeft: second",
    async () => {
      await items.nth(0).focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await expect(items.nth(2)).toBeFocused();
      await page.keyboard.press("ArrowLeft");
    },
    async () => {
      await expect(items.nth(1)).toBeFocused();
      expect(await build()).toEqual([steelcaps, maw, trinity, sky]);
    },
  );
  await step(
    "ArrowRight on the last: it stays",
    async () => {
      await items.nth(3).focus();
      await page.keyboard.press("ArrowRight");
    },
    async () => expect(await build()).toEqual([steelcaps, maw, trinity, sky]),
  );
  await step(
    "a reload: the order as it was, from the address",
    () => page.reload(),
    async () => expect(await names()).toEqual(["Plated Steelcaps", "Maw of Malmortius", "Trinity Force", "Sundered Sky"]),
  );
  await step(
    "a champion's items too: Jinx's second item dragged before her first",
    async () => {
      await ui.open({ target: { mode: "champion", champion: "Jinx", items: [3031, 3006, 3094] } });
      // Below the champion's picker, past the window's end.
      await items.nth(1).scrollIntoViewIfNeeded();
      await ui.drag(items.nth(1), items.nth(0));
    },
    async () => expect(((await ui.state()).target as { items?: number[] }).items).toEqual([3006, 3031, 3094]),
  );
});

test("champion and custom numbers", async ({ ui }) => {
  const { page, step } = ui;
  const { card, mode, levelText, items, shop, stat, field } = parts(ui);
  const search = card.getByRole("searchbox", { name: "Target champion" });
  const options = card.getByRole("option");

  await step("load", () => ui.open());
  await step(
    "Champion: Jinx with an item",
    () => mode("Champion").click(),
    async () => {
      await expect(search).toHaveValue("Jinx");
      await expect(items).toHaveCount(1);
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
    "+ item, randuin, click it",
    async () => {
      await card.getByRole("button", { name: "+ item" }).click();
      await shop.getByRole("searchbox", { name: "Search items" }).fill("randuin");
      await shop.locator(".item-option").first().click();
    },
    async () => {
      await expect(items).toHaveCount(2);
      await expect(card.getByRole("button", { name: "Remove Randuin's Omen" })).toBeVisible();
    },
  );
  await step(
    "hover it: its card names it, only its stats count",
    () => items.last().hover(),
    async () => {
      await expect(ui.hovercard).toContainText("Randuin's Omen");
      await expect(ui.hovercard).toContainText("Only its stats count");
    },
  );
  await step(
    "click the first item: removed",
    () => items.first().click(),
    async () => {
      await expect(items).toHaveCount(1);
      await expect(ui.hovercard).toHaveCount(0);
    },
  );
  await step(
    "level −1",
    async () => {
      await card.getByRole("slider", { name: "Target level relative to yours" }).focus();
      await page.keyboard.press("ArrowLeft");
    },
    () => expect(levelText).toHaveText("−1 (lvl 10)"),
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
