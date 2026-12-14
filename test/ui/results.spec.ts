// The results: the summary and its health bar, the stats, the charts in each tab, the events'
// modifier cards, the abilities and resist sweep.

import type { Locator } from "@playwright/test";
import { test, expect, num, texts, type UI } from "./ui.ts";

/** Moves the pointer over a chart, at fractions of its width and height. */
const over = async (ui: UI, name: string | RegExp, fx: number, fy: number) => {
  const chart = ui.page.getByRole("img", { name });
  await chart.scrollIntoViewIfNeeded();
  const b = (await chart.boundingBox())!;
  await ui.page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
};

test("summary and the health bar", async ({ ui }) => {
  const { step } = ui;
  const result = ui.card("Result");
  const bar = result.getByRole("img", { name: /^Target health bar/ });
  const order = result.getByRole("group", { name: "Order the bar's sources" });
  const notes = result.locator(".notice.small:not(.warn)");

  await step(
    "load: the total, its share of the target's health, the time and DPS",
    () => ui.open(),
    async () => {
      const total = await ui.total();
      expect(total).toBeGreaterThan(0);
      const [, dealt, health] = /: ([\d,]+) damage of ([\d,]+) health/.exec((await bar.getAttribute("aria-label"))!)!.map((x) => num(x ?? "0"));
      expect(dealt).toBe(total);
      const share = num(await result.locator(".stat-tile .value").first().innerText());
      expect(share).toBeCloseTo(Math.min(100, (total / health) * 100), 0);
      // Its duration is its casts', and its DPS the damage over it.
      const [seconds, dps] = (await result.locator(".stat-tile .value").nth(1).innerText()).split("·").map(num);
      expect(seconds).toBeGreaterThan(0);
      expect(Math.abs(dps - total / seconds) / dps).toBeLessThan(0.01);
      await expect(result.locator(".stat-tile .label").nth(1)).toHaveText("Duration · DPS");
    },
  );
  const toLastCast = ui.card("Settings").getByRole("checkbox", { name: "“Duration” counts to the last cast" });
  let casts = 0;
  await step(
    "the Duration setting off: to the last hit's landing, longer, the same damage over it; in the page's address",
    async () => {
      await expect(toLastCast).toBeChecked();
      casts = num(await result.locator(".stat-tile .value").nth(1).innerText());
      await toLastCast.uncheck();
    },
    async () => {
      const total = await ui.total();
      const [seconds, dps] = (await result.locator(".stat-tile .value").nth(1).innerText()).split("·").map(num);
      expect(seconds).toBeGreaterThan(casts);
      expect(Math.abs(dps - total / seconds) / dps).toBeLessThan(0.01);
      expect((await ui.state()).settings.castDuration).toBe(false);
    },
  );
  await step(
    "on again: to the last cast",
    () => toLastCast.check(),
    async () => expect(num(await result.locator(".stat-tile .value").nth(1).innerText())).toBe(casts),
  );
  await step(
    "hover the bar's start: a block of hits, its damage and share",
    () => over(ui, /^Target health bar/, 0.05, 0.3),
    () => expect(ui.tooltip).toContainText("max HP"),
  );
  await step(
    "hover its end: the health left",
    () => over(ui, /^Target health bar/, 0.97, 0.3),
    () => expect(ui.tooltip).toContainText("Health left"),
  );
  await step("the pointer away", () => ui.unhover());
  for (const o of ["By source", "Chronological"])
    await step(
      o,
      () => order.getByRole("button", { name: o }).click(),
      () => expect(order.getByRole("button", { name: o })).toHaveAttribute("aria-pressed", "true"),
    );
  await step(
    "the model notes",
    () => result.getByRole("button", { name: /model note/ }).click(),
    async () => {
      const count = num(await result.getByRole("button", { name: /model note/ }).innerText());
      await expect(notes).toHaveCount(count);
    },
  );
  await step(
    "closed again",
    () => result.getByRole("button", { name: /model note/ }).click(),
    () => expect(notes).toHaveCount(0),
  );
  await step(
    // Well under what the combo deals: at half health it was a kill by a third of a point of health,
    // until a patch moved the preset's health by two.
    "a kill: level 18 against 40% health",
    async () => {
      const level = ui.card("Champion").getByRole("slider", { name: "Champion level" });
      await level.focus();
      for (let i = 0; i < 7; i++) await level.press("ArrowRight");
      await ui
        .card("Target")
        .getByRole("slider", { name: /^Current HP/ })
        .focus();
      for (let i = 0; i < 60; i++) await ui.page.keyboard.press("ArrowLeft");
    },
    () => expect(result.locator(".stat-tile.end")).toContainText(/Kill at.*✓ \d+\.\d\ds/),
  );
  await step(
    "a combo of one cast, under a second: its DPS over a second, what it deals",
    () => ui.open({ combo: "Q" }),
    async () => {
      const [seconds, dps] = (await result.locator(".stat-tile .value").nth(1).innerText()).split(" · ").map(num);
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThan(1);
      expect(dps).toBeGreaterThan(100);
      expect(dps).toBe(await ui.total());
    },
  );
});

test("a passive's block on the health bar", async ({ ui }) => {
  const { step } = ui;
  const result = ui.card("Result");
  const bar = result.getByRole("img", { name: /^Target health bar/ });
  await step("load: Brand, Q W E R", () => ui.open({ champion: "Brand", combo: "Q W E R" }));
  await step(
    "by source: his passive's block names its key beside its icon, as his abilities' do",
    () => result.getByRole("group", { name: "Order the bar's sources" }).getByRole("button", { name: "By source" }).click(),
    async () => expect((await bar.locator("text").allTextContents()).filter((t) => /^[PQWER]$/.test(t)).sort()).toEqual(["E", "P", "Q", "R", "W"]),
  );
});

test("details tabs", async ({ ui }) => {
  const { page, step } = ui;
  const details = ui.details();
  const tab = (t: string) => details.getByRole("tab", { name: t, exact: true });
  const rows = details.locator("table tbody tr");
  const column = async (i: number) => (await texts(rows.locator(`td:nth-child(${i})`))).map((t) => (t === "–" ? 0 : num(t)));

  const own = details.getByRole("region", { name: "Your stats" });
  const target = details.getByRole("region", { name: "The target's stats" });
  const tile = (of: Locator, label: string) => of.locator(".stat").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
  const value = async (of: Locator, label: string) => (await texts(tile(of, label).locator(".stat-value")))[0];
  /** A tile's value as a copy of it has it: two numbers one run of text, spaces about the bar, no gap between them that isn't text. */
  const copied = async (of: Locator, label: string) => (await tile(of, label).locator(".stat-value").textContent())!;

  await step(
    "load: Stats, the first tab: the champion's twelve, those it has none of dimmed, and the target's three",
    () => ui.open(),
    async () => {
      await expect(details.getByRole("tab").first()).toHaveText("Stats");
      await expect(tab("Stats")).toHaveAttribute("aria-selected", "true");
      await expect(own.locator("h3")).toContainText("Ahri level 11");
      await expect(own.locator(".stat")).toHaveCount(12);
      await expect(target.locator(".stat")).toHaveCount(3);
      // Malignance, and an adaptive force shard
      expect(num(await value(own, "Ability power"))).toBeGreaterThan(90);
      // Sorcerer's Shoes
      expect(await copied(own, "Magic pen")).toBe("12 | 0%");
      await expect(tile(own, "Magic pen")).not.toHaveClass(/none/);
      await expect(tile(own, "Armor pen")).toHaveClass(/none/);
      await expect(tile(own, "Crit chance")).toHaveClass(/none/);
      // Ultimate Hunter: the ultimate's haste beside the basic abilities', what each takes off a cooldown on hover
      expect(await copied(own, "Ability haste")).toMatch(/^\d+ \| \d+$/);
      await expect(tile(own, "Ability haste").locator(".stat-detail")).toHaveText("basic | ultimate");
      await expect(tile(own, "Ability haste").locator("dd")).toHaveAttribute("title", /^\d+% CDR \| \d+% CDR$/);
    },
  );
  await step(
    "the target's: its health as its card has it, and what it takes of each type, of magic more by the penetration",
    async () => {},
    async () => {
      await expect(target.locator("h3")).toContainText("Squishy");
      const health = ui.card("Target").locator("table.target-stats tbody tr").first().locator("td").last();
      expect(await value(target, "Health")).toBe((await texts(health))[0]);
      const [physical, magic] = [tile(target, "Physical damage taken"), tile(target, "Magic damage taken")];
      /** A tile's bar: the widths of its parts, in percent of it. */
      const bar = (of: Locator) => of.locator(".taken-bar span").evaluateAll((parts) => parts.map((p) => parseFloat((p as HTMLElement).style.width)));
      // No armor penetration: its armor alone, and the bar the share it takes
      expect((await texts(physical.locator(".stat-detail")))[0]).toMatch(/^Armor \d+$/);
      const [whole, ...rest] = await bar(physical);
      expect(rest).toEqual([]);
      expect(Math.abs(whole - num(await value(target, "Physical damage taken")))).toBeLessThan(0.1);
      // Sorcerer's Shoes: its magic resist before and after them, and the bar's striped end what they add, the damage more by as much
      const [, after, more] = /^MR \d+ → ([\d.]+) \+([\d.]+)% damage$/.exec((await texts(magic.locator(".stat-detail")))[0])!.map(Number);
      const share = num(await value(target, "Magic damage taken"));
      expect(Math.abs(share - 10000 / (100 + after))).toBeLessThan(0.1);
      const [solid, gain] = await bar(magic);
      await expect(magic.locator(".taken-bar .gain")).toHaveCount(1);
      expect(Math.abs(solid + gain - share)).toBeLessThan(0.1);
      expect(Math.abs((gain / solid) * 100 - more)).toBeLessThan(0.1);
    },
  );
  await step(
    "Timeline: the target's health over time",
    () => tab("Timeline").click(),
    () => expect(details.getByRole("img", { name: "Target health over time" })).toBeVisible(),
  );
  await step(
    "hover it: the time and the target's health",
    () => over(ui, "Target health over time", 0.3, 0.5),
    async () => {
      await expect(ui.tooltip).toContainText("t = ");
      await expect(ui.tooltip).toContainText("target HP");
    },
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "Breakdown: a bar chart, a row per source dealing the total between them",
    () => tab("Breakdown").click(),
    async () => {
      await expect(details.getByRole("img", { name: "Damage by source" })).toBeVisible();
      const dealt = await column(4);
      expect(dealt.length).toBeGreaterThan(0);
      expect(Math.abs(dealt.reduce((a, b) => a + b, 0) - (await ui.total()))).toBeLessThanOrEqual(dealt.length);
      expect(Math.abs((await column(5)).reduce((a, b) => a + b, 0) - 100)).toBeLessThanOrEqual(0.1 * dealt.length);
    },
  );
  await step(
    "hover the first bar: the first source",
    () => details.getByRole("img", { name: "Damage by source" }).locator("g").first().hover(),
    async () => expect(ui.tooltip).toContainText((await texts(rows.first().locator("td").first()))[0]),
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "Liandry's Torment bought, Events: hits in time order, the target's health going down, modifiers",
    async () => {
      const items = ui.card("Items");
      await items.locator(".slots > .slot").nth(2).click();
      await items.getByRole("searchbox", { name: "Search items" }).fill("liandry");
      await items.getByRole("searchbox", { name: "Search items" }).press("Enter");
      await page.mouse.move(1, 1);
      await tab("Events").click();
    },
    async () => {
      const times = await column(1);
      expect(times.length).toBeGreaterThan(0);
      expect(times.every((t, i) => i === 0 || times[i - 1] <= t)).toBe(true);
      const hp = await column(8);
      expect(hp.every((h, i) => i === 0 || hp[i - 1] >= h)).toBe(true);
      expect(await details.locator(".amps").count()).toBeGreaterThan(0);
    },
  );
  await step(
    "hover a hit's modifiers: their card names them",
    () => details.locator(".amps").first().hover(),
    () => expect(ui.hovercard).toContainText("Liandry's Torment"),
  );
  await step("the pointer away", () => ui.unhover());
  await step(
    "Tab to a hit's modifiers: their card",
    async () => {
      await details.locator(".amps").nth(1).focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
    },
    () => expect(ui.hovercard).toBeVisible(),
  );
  await step(
    "the focus elsewhere: closed",
    () => page.evaluate(() => (document.activeElement as HTMLElement).blur()),
    () => expect(ui.hovercard).toHaveCount(0),
  );
  await step(
    "Abilities: the passive and the four",
    () => tab("Abilities").click(),
    async () => expect(await texts(details.locator(".ability .kbd"))).toEqual(["P", "Q", "W", "E", "R"]),
  );
  await step(
    "Resist sweep: by magic resist, as the damage is mostly magic",
    () => tab("Resist sweep").click(),
    async () => {
      await expect(details.getByRole("button", { name: "Magic resist" })).toHaveAttribute("aria-pressed", "true");
      await expect(details.getByRole("img", { name: "Damage versus target MR" })).toBeVisible();
    },
  );
  await step(
    "Armor",
    () => details.getByRole("button", { name: "Armor" }).click(),
    () => expect(details.getByRole("img", { name: "Damage versus target armor" })).toBeVisible(),
  );
  await step(
    "hover the sweep: an armor and its total",
    () => over(ui, "Damage versus target armor", 0.4, 0.5),
    async () => {
      await expect(ui.tooltip).toContainText("armor");
      await expect(ui.tooltip).toContainText("Total damage");
    },
  );
  await step("the pointer away", () => ui.unhover());
});
