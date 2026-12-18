// A champion's builds as tabs in the top bar: + opens a copy of the one on screen at the end, a click
// switches, its items and runes its own and the rest shared, the combo too unless each build has its
// own; a tab renamed, dragged to another place, closed by its × (a small key, a press beside it the
// tab's) or Delete, a short name's tab no slimmer than another's, all in the address (each
// build's code in its order, then what they share) through a reload, and Back undoing a close, Reset
// and another champion. The Result card compares them: a bar each, a click on its row opening its
// build, the table under them until it's all shown, against the first build, a click in a column
// opening its build, a fade where the columns scroll; or, the comparison turned off, the one on
// screen alone. A bar's row or a column dragged to another place moves its build as its tab's drag
// does, a column held at an edge of the table scrolling the others in; the drag marks no text, a
// double-click does, a figure or a row's name. A build alone has its tab, to name.

import { test, expect, attrs, num, pageAddressOf, texts, type UI } from "./ui.ts";

const bar = (ui: UI) => ui.page.getByRole("group", { name: "Builds" });
const tab = (ui: UI, name: string) => bar(ui).getByRole("button", { name, exact: true });
/** The tabs' names, the one on screen's with " *". */
const tabs = (ui: UI) =>
  bar(ui)
    .locator("button[aria-pressed]")
    .evaluateAll((els) => els.map((e) => `${e.textContent}${e.getAttribute("aria-pressed") === "true" ? " *" : ""}`));
const bars = (ui: UI) => ui.card("Result").getByRole("img", { name: /^Target health bar/ });
const hash = (ui: UI) => decodeURIComponent(new URL(ui.page.url()).hash);

/** Moves the champion level `n` steps right (left where negative). */
const level = async (ui: UI, n: number) => {
  const slider = ui.card("Champion").getByRole("slider", { name: "Champion level" });
  await slider.focus();
  for (let i = 0; i < Math.abs(n); i++) await slider.press(n > 0 ? "ArrowRight" : "ArrowLeft");
};

test("builds", async ({ ui }) => {
  const { page, step } = ui;
  const combo = ui.card("Combo");
  const same = combo.getByRole("checkbox", { name: "Same for all builds" });
  let at11 = 0;

  await step(
    "load: one build, its tab without a ×, and +",
    () => ui.open(),
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1 *"]);
      await expect(bar(ui).getByRole("button", { name: /^Close/ })).toHaveCount(0);
      await expect(ui.card("Items").locator(".build-of")).toHaveCount(0);
      await expect(same).toHaveCount(0);
      // The page's title, a bookmark's: the champion's name, a build's by default not in it.
      await expect(page).toHaveTitle("Ahri");
      at11 = await ui.total();
    },
  );
  await step(
    "+: a copy in a second tab, on screen, its name on the cards of its own; in the address, the two codes alike, the second marked",
    () => bar(ui).getByRole("button", { name: "New build" }).click(),
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Build 2 *"]);
      expect(await ui.total()).toBe(at11);
      expect(hash(ui)).toMatch(/^#(\w+)~\*\1\+\w+$/);
      await expect(page).toHaveTitle("Ahri");
      await expect(ui.card("Items").locator(".build-of")).toHaveText("Build 2");
      await expect(ui.card("Runes").locator(".build-of")).toHaveText("Build 2");
      await expect(same).toBeChecked();
      await expect(bars(ui)).toHaveCount(2);
    },
  );
  await step(
    "Malignance sold in it: Build 1 as it was",
    async () => {
      const slot = ui.card("Items").locator(".slots > .slot:not(.vacated)").nth(0);
      await slot.hover();
      await slot.getByRole("button", { name: "Sell Malignance" }).click();
      await ui.settle();
      expect(await ui.total()).toBeLessThan(at11);
      await tab(ui, "Build 1").click();
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1 *", "Build 2"]);
      expect((await ui.state()).items[0]).toBe(3118);
      expect(await ui.total()).toBe(at11);
    },
  );
  await step(
    "level 16 and a combo of Q in Build 1: Build 2's too, and still without Malignance",
    async () => {
      await level(ui, 5);
      await combo.getByRole("button", { name: "Clear" }).click();
      await combo.locator(".combo-palette").getByRole("button", { name: "Q", exact: true }).click();
      await ui.settle();
      await tab(ui, "Build 2").click();
    },
    async () => {
      const s = await ui.state();
      expect([s.level, s.combo, s.items[0]]).toEqual([16, "Q", null]);
    },
  );
  await step(
    "each its own combo: Build 2's W, Build 1's still Q",
    async () => {
      await same.uncheck();
      await combo.locator(".combo-palette").getByRole("button", { name: "W", exact: true }).click();
      await ui.settle();
      await tab(ui, "Build 1").click();
    },
    async () => {
      expect((await ui.state()).combo).toBe("Q");
      await expect(combo.locator(".build-of")).toHaveText("Build 1");
      await tab(ui, "Build 2").click();
      await ui.settle();
      expect((await ui.state()).combo).toBe("Q W");
    },
  );
  await step(
    "Build 2 renamed Burst by a double-click: the page's title, Ahri Burst",
    async () => {
      await tab(ui, "Build 2").dblclick();
      await bar(ui).getByRole("textbox", { name: "Build name" }).fill("Burst");
      await bar(ui).getByRole("textbox", { name: "Build name" }).press("Enter");
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Burst *"]);
      expect(hash(ui)).toMatch(/~\*Burst=\w+\+/);
      await expect(page).toHaveTitle("Ahri Burst");
    },
  );
  await step(
    "+: a third, named for its place, Build 3, though Build 2 is free, the title Ahri with it on screen; closed again, Ahri Burst",
    async () => {
      await bar(ui).getByRole("button", { name: "New build" }).click();
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 1", "Burst", "Build 3 *"]);
      await expect(page).toHaveTitle("Ahri");
      await bar(ui).getByRole("button", { name: "Close Build 3" }).click();
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Burst *"]);
      await expect(page).toHaveTitle("Ahri Burst");
    },
  );
  await step(
    "Burst dragged first: still on screen, first in the address too, unmarked, Build 1 named as it's no longer in its place",
    () => ui.drag(bar(ui).locator(".build-tab").nth(1), bar(ui).locator(".build-tab").nth(0)),
    async () => {
      expect(await tabs(ui)).toEqual(["Burst *", "Build 1"]);
      expect(hash(ui)).toMatch(/^#Burst=\w+~Build_1=\w+\+\w+$/);
    },
  );
  await step(
    "a reload: as they were, the title too",
    () => page.reload(),
    async () => {
      expect(await tabs(ui)).toEqual(["Burst *", "Build 1"]);
      expect((await ui.state()).combo).toBe("Q W");
      await expect(page).toHaveTitle("Ahri Burst");
    },
  );
  await step(
    "Burst closed: Build 1 alone, the title Ahri; Back brings Burst back, in the title too",
    async () => {
      await bar(ui).getByRole("button", { name: "Close Burst" }).click();
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 1 *"]);
      expect((await ui.state()).combo).toBe("Q");
      await expect(page).toHaveTitle("Ahri");
      await page.goBack();
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Burst *", "Build 1"]);
      await expect(page).toHaveTitle("Ahri Burst");
    },
  );
  await step(
    "Reset: one build, nothing in it; Back brings them back",
    async () => {
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 1 *"]);
      expect((await ui.state()).items.every((x) => x == null)).toBe(true);
      await page.goBack();
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Burst *", "Build 1"]);
      expect((await ui.state()).level).toBe(16);
    },
  );
});

test("compared", async ({ ui }) => {
  const { page, step } = ui;
  const card = ui.card("Result");
  const table = card.getByRole("table", { name: "Compared builds" });
  const row = (label: string) => table.locator("tr").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
  const cells = async (label: string) => (await texts(row(label).getByRole("cell"))).map(num);
  /** A build's row over the table: its name, its figures and its bar. */
  const group = (name: string) => card.getByRole("group", { name });
  const fold = card.getByRole("button", { name: "3 builds" });
  const more = card.getByRole("button", { name: /^Show (more|less)$/ });
  const search = ui.card("Champion").getByRole("searchbox", { name: "Champion" });
  const pick = async (name: string) => {
    await search.click();
    await search.fill(name);
    await search.press("Enter");
  };
  // The demo's page with Dark Harvest in Electrocute's place.
  const harvest = { primary: "Domination", secondary: "Sorcery", picks: [8106, 8128, 8139, 8140, 8226, 8237], shards: [5005, 5008, 5001] };

  await step(
    "a link to three builds, Build 2 with Rabadon's on screen",
    () =>
      ui.open(
        pageAddressOf(
          {},
          [{}, { items: [6655, 3020, 3089, null, null, null] }, { items: [3020, null, null, null, null, null], runes: harvest, name: "Boots" }],
          1,
        ),
      ),
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Build 2 *", "Boots"]);
      await expect(bars(ui)).toHaveCount(3);
      await expect(group("Build 2").getByRole("button", { name: "Build 2" })).toHaveAttribute("aria-pressed", "true");
      expect(await texts(table.getByRole("columnheader"))).toEqual(["", "Build 1", "Build 2", "Boots"]);
    },
  );
  await step(
    "each build's items and of its runes the keystone alone, Boots' Dark Harvest",
    async () => {},
    async () => {
      const runes = (k: number) => row("Build").getByRole("cell").nth(k).locator("img[src*='perk-images']");
      for (const [k, keystone] of [
        [0, /Electrocute/],
        [1, /Electrocute/],
        [2, /DarkHarvest/],
      ] as const) {
        await expect(runes(k)).toHaveCount(1);
        await expect(runes(k)).toHaveAttribute("src", keystone);
      }
    },
  );
  await step(
    "the totals: in the tabs' order, each a health bar's, against Build 1",
    async () => {},
    async () => {
      const totals = await cells("Total damage");
      expect(totals[1]).toBe(await ui.total());
      expect(totals[1]).toBeGreaterThan(totals[0]);
      expect(totals[2]).toBeLessThan(totals[0]);
      const shown = await bars(ui).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!));
      expect(shown.map((b) => num(/: ([\d,]+) damage/.exec(b)![1]))).toEqual(totals);
      // Each against Build 1's: the difference of the totals as dealt, within 1 of the rounded ones'.
      const against = async (k: number) => {
        const [, sign, n] = /([+−])([\d,]+)$/.exec((await texts(row("Total damage").getByRole("cell").nth(k)))[0])!;
        return (sign === "−" ? -1 : 1) * num(n);
      };
      expect(Math.abs((await against(1)) - (totals[1] - totals[0]))).toBeLessThanOrEqual(1);
      expect(Math.abs((await against(2)) - (totals[2] - totals[0]))).toBeLessThanOrEqual(1);
    },
  );
  await step(
    "the table: its top rows until Show more, then the rest and the sources",
    async () => {
      expect(await texts(table.getByRole("rowheader"))).toEqual(["Build", "Total damage", "Of target health"]);
      await more.click();
    },
    async () => {
      await expect(more).toHaveText("Show less");
      // Each bar's line has its build's DPS, the table's.
      const lines = await texts(card.locator(".compare-head .num"));
      expect(lines.map((l) => num(/· ([\d,]+) DPS ·/.exec(l)![1]))).toEqual(await cells("DPS"));
      await expect(row("Gold").getByRole("cell").nth(1)).toContainText("+");
      await expect(table.getByRole("rowheader", { name: "Orb of Deception" })).toHaveCount(1);
      await expect(table.getByRole("rowheader", { name: "Luden's Echo" })).toHaveCount(1);
    },
  );
  const toLastCast = ui.card("Settings").getByRole("checkbox", { name: "“Duration” counts to the last cast" });
  let casts: number[] = [];
  await step(
    "the Duration setting off: each build's to its last damage, none shorter, and its DPS over it",
    async () => {
      casts = await cells("Duration");
      await toLastCast.uncheck();
    },
    async () => {
      const [totals, times, dps] = [await cells("Total damage"), await cells("Duration"), await cells("DPS")];
      expect(times.filter((t, i) => t < casts[i])).toEqual([]);
      expect(times).not.toEqual(casts);
      expect(dps.filter((d, i) => Math.abs(d - totals[i] / times[i]) / d >= 0.01)).toEqual([]);
      const lines = await texts(card.locator(".compare-head .num"));
      expect(lines.map((l) => num(/· ([\d,]+) DPS ·/.exec(l)![1]))).toEqual(dps);
    },
  );
  await step(
    "on again: their casts'",
    () => toLastCast.check(),
    async () => expect(await cells("Duration")).toEqual(casts),
  );
  await step(
    "a build's name, by the keys: it on screen",
    async () => {
      await group("Build 1").getByRole("button", { name: "Build 1" }).focus();
      await page.keyboard.press("Enter");
    },
    async () => expect(await tabs(ui)).toEqual(["Build 1 *", "Build 2", "Boots"]),
  );
  await step(
    "a click on a build's row, its figures or its bar: it on screen",
    async () => {
      await group("Build 2").locator(".compare-head .num").click();
      expect(await tabs(ui)).toEqual(["Build 1", "Build 2 *", "Boots"]);
      await group("Boots")
        .getByRole("img", { name: /^Target health bar/ })
        .click();
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Build 2", "Boots *"]);
      expect((await ui.state()).items[0]).toBe(3020);
    },
  );
  await step(
    "the mouse over Build 2's column: shaded, and not over the rows' names",
    () => row("Gold").getByRole("cell").nth(1).hover(),
    async () => {
      await expect(table.locator("td.hot")).not.toHaveCount(0);
      await row("Gold").getByRole("rowheader").hover();
      await expect(table.locator(".hot")).toHaveCount(0);
    },
  );
  await step(
    "a click in Build 1's column, by Damage by source too: it on screen",
    () => row("Damage by source").getByRole("cell").nth(0).click(),
    async () => expect(await tabs(ui)).toEqual(["Build 1 *", "Build 2", "Boots"]),
  );
  const scroll = card.locator(".compare-scroll");
  const size = page.viewportSize()!;
  await step(
    "on a phone, the columns scroll: a fade at the side with more",
    () => page.setViewportSize({ width: 390, height: 844 }),
    async () => {
      await expect(scroll).toHaveClass(/more-right/);
      await expect(scroll).not.toHaveClass(/more-left/);
      await scroll.locator(".compare-table").evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await expect(scroll).toHaveClass(/more-left/);
      await expect(scroll).not.toHaveClass(/more-right/);
      await page.setViewportSize(size);
      await expect(scroll).not.toHaveClass(/more-/);
    },
  );
  await step(
    "the comparison turned off: the one on screen alone, in the address through a reload",
    async () => {
      await fold.click();
      await ui.settle();
      await page.reload();
    },
    async () => {
      await expect(fold).toHaveAttribute("aria-expanded", "false");
      await expect(bars(ui)).toHaveCount(1);
      await expect(table).toHaveCount(0);
      await fold.click();
      await expect(bars(ui)).toHaveCount(3);
    },
  );
  await step(
    "Zed picked: a page of his own, one build; Back: Ahri's three",
    async () => {
      await pick("zed");
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 1 *"]);
      await page.goBack();
    },
    async () => expect(await tabs(ui)).toEqual(["Build 1 *", "Build 2", "Boots"]),
  );
});

test("compared: over each bar its build's total, duration, DPS and gold, and at the row's end the kill and overkill of one that kills", async ({ ui }) => {
  const { page, step } = ui;
  const card = ui.card("Result");
  const table = card.getByRole("table", { name: "Compared builds" });
  const row = (label: string) => table.locator("tr").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
  const cells = (label: string) => texts(row(label).getByRole("cell"));
  const group = (name: string) => card.getByRole("group", { name });
  const fmt = (n: number) => n.toLocaleString("en-US");
  const HP = 1300;
  let totals: number[] = [];

  await step(
    "three builds against 1,300 health, the table shown whole: Boots leaves some, the other two kill",
    async () => {
      await ui.open(
        pageAddressOf(
          { target: { mode: "custom", base: { hp: 1000, armor: 40, mr: 30 }, bonus: { hp: 300, armor: 0, mr: 0 } } },
          [{ items: [3020, null, null, null, null, null], name: "Boots" }, {}, { items: [6655, 3020, 3089, null, null, null] }],
          1,
        ),
      );
      await card.getByRole("button", { name: "Show more" }).click();
    },
    async () => {
      totals = (await cells("Total damage")).map(num);
      expect(totals[0]).toBeLessThan(HP);
      expect(totals[1]).toBeGreaterThan(HP);
      expect(totals[2]).toBeGreaterThan(totals[1]);
      expect((await cells("Kill at")).map((t) => /^[\d.]+s/.test(t))).toEqual([false, true, true]);
    },
  );
  await step(
    "each bar's line: the table's figures, and neither a difference, a share of the health nor the health left",
    async () => {},
    async () => {
      const [times, dps, gold] = [await cells("Duration"), await cells("DPS"), await cells("Gold")].map((r) => r.map(num));
      expect(await texts(card.locator(".compare-head .num"))).toEqual(
        totals.map((t, i) => `${fmt(t)} · ${times[i].toFixed(2)}s · ${fmt(dps[i])} DPS · ${fmt(gold[i])}g`),
      );
      for (const head of await texts(card.locator(".compare-head"))) expect(head).not.toMatch(/%|HP left|[+−]/);
    },
  );
  await step(
    "at the row's end, the kill as the table has it and the damage past the target's health: for the two that kill",
    async () => {},
    async () => {
      const kills = (await cells("Kill at")).map((t) => /^[\d.]+s/.exec(t)?.[0]);
      await expect(group("Boots").locator(".compare-kill")).toHaveCount(0);
      for (const [i, name] of [
        [1, "Build 2"],
        [2, "Build 3"],
      ] as const) {
        const end = group(name).locator(".compare-kill");
        await expect(end).toHaveText(new RegExp(`^kill at ${kills[i]!.replace(".", "\\.")} · overkill [\\d,]+$`));
        expect(Math.abs(num(/overkill (.*)/.exec(await end.innerText())![1]) - (totals[i] - HP))).toBeLessThanOrEqual(1);
        // Past the figures, where the bar under it ends.
        const [box, bar] = [
          await end.boundingBox(),
          await group(name)
            .getByRole("img", { name: /^Target health bar/ })
            .boundingBox(),
        ];
        expect(Math.abs(box!.x + box!.width - (bar!.x + bar!.width))).toBeLessThan(2);
      }
    },
  );
  await step(
    "the scale under the last bar: the health alone, each build's overkill being its own; the build on screen alone, its overkill there",
    async () => {
      await expect(card.getByText(/^1,300 HP/)).toHaveText("1,300 HP");
      await card.getByRole("button", { name: "3 builds" }).click();
    },
    async () => {
      await expect(card.locator(".compare-head")).toHaveCount(0);
      await expect(card.getByText(/^1,300 HP/)).toHaveText(/^1,300 HP · overkill [\d,]+$/);
    },
  );
});

test("compared: a bar's row dragged up or down, or a column to a side, moves its build among the others", async ({ ui }) => {
  const { page, step } = ui;
  const card = ui.card("Result");
  const table = card.getByRole("table", { name: "Compared builds" });
  const rows = card.locator(".compare-bar");
  const heads = table.getByRole("columnheader");
  const totals = table.locator("tr").filter({ has: page.getByRole("rowheader", { name: "Total damage", exact: true }) });
  /** The builds in the bars' order and in the columns', which are the tabs'. */
  const orders = async () => [await attrs(rows, "aria-label"), (await texts(heads)).slice(1), (await tabs(ui)).map((t) => t.replace(" *", ""))];
  const all = (order: string[]) => [order, order, order];
  /** The bars' scale, and how tall each row is. */
  const scale = card.locator(".hp-scale");
  const heights = () => rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  /** In the page: where a column's header is at each frame from here on, until they're read. */
  const watch = (name: string) =>
    page.evaluate((name) => {
      const th = [...document.querySelectorAll("table[aria-label='Compared builds'] thead th")].find((e) => e.textContent === name)!;
      const xs: number[] = [];
      let frame = requestAnimationFrame(function tick() {
        xs.push(Math.round(th.getBoundingClientRect().x));
        frame = requestAnimationFrame(tick);
      });
      (window as unknown as { __frames: () => number[] }).__frames = () => (cancelAnimationFrame(frame), xs);
    }, name);
  const frames = () => page.evaluate(() => (window as unknown as { __frames: () => number[] }).__frames());
  /** The text marked on the page. */
  const marked = () => page.evaluate(() => getSelection()!.toString());
  let tall: number[] = [];
  let under = 0;

  await step(
    "three builds, Build 2 on screen: the scale once, under the bars, each row as tall",
    () => ui.open(pageAddressOf({}, [{}, { items: [6655, 3020, 3089, null, null, null] }, { items: [3020, null, null, null, null, null], name: "Boots" }], 1)),
    async () => {
      expect(await orders()).toEqual(all(["Build 1", "Build 2", "Boots"]));
      // The health at its end, and nothing at its start.
      await expect(scale).toHaveText(/^[1-9][\d,]* HP$/);
      tall = await heights();
      expect(new Set(tall).size).toBe(1);
      const [last, s] = [(await rows.nth(2).boundingBox())!, (await scale.boundingBox())!];
      under = s.y;
      expect(under).toBeGreaterThanOrEqual(last.y + last.height);
    },
  );
  await step(
    "Boots' row dragged up over Build 2's: lifted, under the pointer by its middle, Build 2's making way under it, the rows as tall and the scale where it was, and no tooltip; let go, second, its column and its tab too",
    async () => {
      const b = (await rows.nth(1).boundingBox())!;
      const to = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      await ui.drag(rows.nth(2), to, async () => {
        await expect(rows.nth(2)).toHaveClass(/dragging/);
        const [boots, two] = [(await rows.nth(2).boundingBox())!, (await rows.nth(1).boundingBox())!];
        expect(Math.abs(boots.y + boots.height / 2 - to.y)).toBeLessThan(1);
        expect(two.y).toBeGreaterThan(boots.y + boots.height / 2);
        expect(await heights()).toEqual(tall);
        expect((await scale.boundingBox())!.y).toBe(under);
        await expect(ui.tooltip).toHaveCount(0);
        expect(await marked()).toBe("");
        expect(await orders()).toEqual(all(["Build 1", "Build 2", "Boots"]));
      });
    },
    async () => {
      expect(await marked()).toBe("");
      expect(await orders()).toEqual(all(["Build 1", "Boots", "Build 2"]));
      // Build 2 still on screen: the drag's end isn't a click on Boots' row.
      expect(await tabs(ui)).toEqual(["Build 1", "Boots", "Build 2 *"]);
      await expect(card.locator(".dragging")).toHaveCount(0);
    },
  );
  await step(
    "Build 1's column dragged by its total past Boots': its header and cells with it, lifted, no text marked, Boots' sliding to its left, at no frame back the way it came; let go, second, its cells at no frame edged over the top as its header is",
    async () => {
      const [from, to] = [(await heads.nth(1).boundingBox())!, (await heads.nth(2).boundingBox())!];
      const cell = (await totals.getByRole("cell").nth(0).boundingBox())!;
      await watch("Boots");
      await ui.drag(totals.getByRole("cell").nth(0), { x: to.x + to.width * 0.6, y: cell.y + cell.height / 2 }, async () => {
        await expect(table.locator("thead th.dragging")).toHaveCount(1);
        // The three rows shown.
        await expect(table.locator("td.dragging")).toHaveCount(3);
        const [head, total, boots] = [
          (await heads.nth(1).boundingBox())!,
          (await totals.getByRole("cell").nth(0).boundingBox())!,
          (await heads.nth(2).boundingBox())!,
        ];
        // Held by its middle.
        expect(Math.abs(head.x + head.width / 2 - (to.x + to.width * 0.6))).toBeLessThan(1);
        expect(Math.abs(total.x - head.x)).toBeLessThan(1);
        expect(Math.abs(boots.x - from.x)).toBeLessThan(1);
        expect(await marked()).toBe("");
        // From here on, through its glide into place: how its total's cell is edged, at each frame.
        await totals
          .getByRole("cell")
          .nth(0)
          .evaluate((td) => {
            const edges: string[] = ((window as unknown as { __edges: string[] }).__edges = []);
            requestAnimationFrame(function tick() {
              edges.push(getComputedStyle(td).boxShadow);
              if (edges.length < 60) requestAnimationFrame(tick);
            });
          });
      });
      await ui.settle();
      // From its place to Build 1's, never shown there before it slides there.
      const xs = await frames();
      expect([xs[0], xs.at(-1)]).toEqual([Math.round(to.x), Math.round(from.x)]);
      expect(xs.filter((x, i) => i > 0 && x > xs[i - 1])).toEqual([]);
      // A line down each side while it's lifted, fading as it lands; none across its top, the header's.
      const edges = await page.evaluate(() => (window as unknown as { __edges: string[] }).__edges);
      expect(edges[0]).toMatch(/ 1px 0px 0px 0px inset/);
      expect(edges.filter((e) => / 0px 1px 0px 0px inset/.test(e))).toEqual([]);
      expect(await marked()).toBe("");
    },
    async () => {
      expect(await orders()).toEqual(all(["Boots", "Build 1", "Build 2"]));
      // Build 2 still on screen: the drag's end isn't a click in Build 1's column.
      expect(await tabs(ui)).toEqual(["Boots", "Build 1", "Build 2 *"]);
      await expect(card.locator(".dragging")).toHaveCount(0);
      // Against the first build, now Boots: its column has no difference, Build 1's is more.
      await expect(totals.getByRole("cell").nth(0)).not.toContainText(/[+−]/);
      await expect(totals.getByRole("cell").nth(1)).toContainText("+");
    },
  );
  await step(
    "Build 2's column dragged first by its header, then Escape, nothing focused: back where it was, Boots' with it and at no frame past its place",
    async () => {
      const to = (await heads.nth(1).boundingBox())!;
      await watch("Boots");
      await ui.drag(heads.nth(3), { x: to.x + 10, y: to.y + to.height / 2 }, async () => {
        const [two, boots] = [(await heads.nth(3).boundingBox())!, (await heads.nth(1).boundingBox())!];
        expect(boots.x).toBeGreaterThan(two.x + two.width / 2);
        await page.keyboard.press("Escape");
      });
      await ui.settle();
      // There and back: to the right, then to the left.
      const xs = await frames();
      const far = xs.indexOf(Math.max(...xs));
      expect(xs.at(-1)).toBe(xs[0]);
      expect(xs.filter((x, i) => i > 0 && (i <= far ? x < xs[i - 1] : x > xs[i - 1]))).toEqual([]);
    },
    async () => {
      expect(await orders()).toEqual(all(["Boots", "Build 1", "Build 2"]));
      await expect(card.locator(".dragging")).toHaveCount(0);
    },
  );
  await step(
    "Build 2's row, the one on screen's, dragged first: first, still on screen, through a reload",
    async () => {
      const first = (await rows.nth(0).boundingBox())!;
      await ui.drag(rows.nth(2), { x: first.x + first.width / 2, y: first.y + 4 });
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 2 *", "Boots", "Build 1"]);
      await page.reload();
    },
    async () => {
      expect(await orders()).toEqual(all(["Build 2", "Boots", "Build 1"]));
      expect(await tabs(ui)).toEqual(["Build 2 *", "Boots", "Build 1"]);
    },
  );
  /** Where a cell's figure is, and what it says. */
  const figure = (i: number) =>
    totals
      .getByRole("cell")
      .nth(i)
      .evaluate((td) => {
        const r = document.createRange();
        r.selectNodeContents(td.firstChild!);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, text: td.firstChild!.textContent! };
      });
  await step(
    "a double-click on Build 2's total marks it, to copy",
    async () => {
      const f = await figure(0);
      await page.mouse.dblclick(f.x, f.y);
    },
    async () => expect(await marked()).toBe((await figure(0)).text),
  );
  await step(
    "its second press dragged on: more marked, and no column moved",
    async () => {
      const f = await figure(0);
      await page.mouse.click(f.x, f.y);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.move(f.x + 160, f.y, { steps: 8 });
      await ui.settle();
      await expect(card.locator(".dragging")).toHaveCount(0);
      expect((await marked()).length).toBeGreaterThan(f.text.length);
      await page.mouse.up({ clickCount: 2 });
    },
    async () => expect(await orders()).toEqual(all(["Build 2", "Boots", "Build 1"])),
  );
  await step(
    "a press on a figure, a column's drag again: nothing marked any more",
    async () => {
      const f = await figure(1);
      await page.mouse.move(f.x, f.y);
      await page.mouse.down();
      await page.mouse.move(f.x + 20, f.y, { steps: 4 });
      await ui.settle();
      await expect(table.locator("thead th.dragging")).toHaveCount(1);
      expect(await marked()).toBe("");
      await page.keyboard.press("Escape");
      await page.mouse.up();
    },
    async () => expect(await orders()).toEqual(all(["Build 2", "Boots", "Build 1"])),
  );
  const boots = rows.nth(1).getByRole("button", { name: "Boots", exact: true });
  await step(
    "a double-click on a row's name marks it as it does a figure: Boots', which its first click opens; on screen, again",
    () => boots.dblclick(),
    async () => {
      expect(await marked()).toBe("Boots");
      expect(await tabs(ui)).toEqual(["Build 2", "Boots *", "Build 1"]);
      await page.evaluate(() => getSelection()!.removeAllRanges());
      await boots.dblclick();
      expect(await marked()).toBe("Boots");
    },
  );
  await step(
    "a click in Build 1's column still opens it",
    () => totals.getByRole("cell").nth(2).click(),
    async () => expect(await tabs(ui)).toEqual(["Build 2", "Boots", "Build 1 *"]),
  );
});

test("compared: a column held past the rows' names or the table's end scrolls the others in", async ({ ui }) => {
  const { page, step } = ui;
  const card = ui.card("Result");
  const table = card.getByRole("table", { name: "Compared builds" });
  const scroller = card.locator(".compare-table");
  const heads = table.getByRole("columnheader");
  /** How far the columns are scrolled, and how far they can be. */
  const scrolled = () => scroller.evaluate((el) => [Math.round(el.scrollLeft), el.scrollWidth - el.clientWidth]);
  const order = async () => (await texts(heads)).slice(1);
  const middle = async (i: number) => {
    const b = (await heads.nth(i).boundingBox())!;
    return b.y + b.height / 2;
  };

  await step(
    "five builds in a narrow window: the columns scroll",
    async () => {
      await page.setViewportSize({ width: 760, height: 1000 });
      await ui.open(pageAddressOf({}, [{}, {}, {}, {}, {}]));
      await table.scrollIntoViewIfNeeded();
    },
    async () => {
      const [at, most] = await scrolled();
      expect(at).toBe(0);
      expect(most).toBeGreaterThan(100);
    },
  );
  await step(
    "Build 1's column held at the table's right edge: the columns scroll to their end under it; let go, last",
    async () => {
      const box = (await scroller.boundingBox())!;
      await ui.drag(heads.nth(1), { x: box.x + box.width - 5, y: await middle(1) }, async () => {
        // Slower as its place nears: the last pixels after the column is in it.
        await expect.poll(async () => (await scrolled())[1] - (await scrolled())[0]).toBe(0);
        // At the end, under the pointer no more: in the last place.
        const [head, end] = [(await heads.nth(1).boundingBox())!, (await scroller.boundingBox())!];
        expect(Math.abs(head.x + head.width - (end.x + end.width))).toBeLessThan(1);
      });
    },
    async () => expect(await order()).toEqual(["Build 2", "Build 3", "Build 4", "Build 5", "Build 1"]),
  );
  await step(
    "held over the rows' names: back to their start; let go, first",
    async () => {
      const names = (await heads.nth(0).boundingBox())!;
      await ui.drag(heads.nth(5), { x: names.x + names.width + 5, y: await middle(5) }, () => expect.poll(async () => (await scrolled())[0]).toBe(0));
    },
    async () => expect(await order()).toEqual(["Build 1", "Build 2", "Build 3", "Build 4", "Build 5"]),
  );
});

test("+ at the end, and Delete from tab to tab", async ({ ui }) => {
  const { page, step } = ui;
  await step(
    "three builds, Build 2 on screen; +: a copy of it at the end",
    async () => {
      await ui.open(pageAddressOf({}, [{}, { items: [3020, null, null, null, null, null] }, {}], 1));
      await bar(ui).getByRole("button", { name: "New build" }).click();
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Build 2", "Build 3", "Build 4 *"]);
      expect((await ui.state()).items[0]).toBe(3020);
    },
  );
  await step(
    "Build 2 clicked, then Delete: closed, Build 3 on screen and focused",
    async () => {
      await tab(ui, "Build 2").click();
      await page.keyboard.press("Delete");
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1", "Build 3 *", "Build 4"]);
      await expect(tab(ui, "Build 3")).toBeFocused();
    },
  );
  await step(
    "Delete twice more: Build 1 alone, its tab focused, and Delete no longer closes it",
    async () => {
      await page.keyboard.press("Delete");
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 1", "Build 4 *"]);
      await page.keyboard.press("Delete");
    },
    async () => {
      expect(await tabs(ui)).toEqual(["Build 1 *"]);
      await expect(tab(ui, "Build 1")).toBeFocused();
      expect((await ui.state()).items[0]).toBe(3118);
      await page.keyboard.press("Delete");
      await ui.settle();
      expect(await tabs(ui)).toEqual(["Build 1 *"]);
    },
  );
});

test("a tab's ×: a small key at its end, a press beside it opening the build; a short name's tab no slimmer than another's", async ({ ui }) => {
  const { page, step } = ui;
  const close = bar(ui).getByRole("button", { name: "Close A" });
  await step(
    "three builds, the second named A, the third on screen: A's tab as wide as Build 1's, its × a small part of it",
    () => ui.open(pageAddressOf({}, [{}, { name: "A" }, {}], 2)),
    async () => {
      const [one, a, x] = [
        (await bar(ui).locator(".build-tab").nth(0).boundingBox())!,
        (await bar(ui).locator(".build-tab").nth(1).boundingBox())!,
        (await close.boundingBox())!,
      ];
      expect(a.width).toBeGreaterThan(one.width * 0.9);
      expect(x.width * x.height).toBeLessThan((a.width * a.height) / 6);
    },
  );
  await step(
    "a press just left of A's ×, right of it, over it and under it: A opened each time, none closed",
    async () => {
      const x = (await close.boundingBox())!;
      const beside = [
        [-2, x.height / 2],
        [x.width + 2, x.height / 2],
        [x.width / 2, -2],
        [x.width / 2, x.height + 2],
      ];
      for (const [dx, dy] of beside) {
        await page.mouse.click(x.x + dx, x.y + dy);
        await ui.settle();
        expect(await tabs(ui)).toEqual(["Build 1", "A *", "Build 3"]);
        await tab(ui, "Build 3").click();
        await ui.settle();
      }
    },
    async () => expect(await tabs(ui)).toEqual(["Build 1", "A", "Build 3 *"]),
  );
  await step(
    "a press on the ×: A closed",
    () => close.click(),
    async () => expect(await tabs(ui)).toEqual(["Build 1", "Build 3 *"]),
  );
});
