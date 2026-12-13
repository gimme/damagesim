// The ranking worker in the page (src/web/ranking.ts): Item value's simulations, off the page's thread.
// A search for sets of items answers with its progress and then its result while the page keeps
// drawing frames; a lane's next job stops the one before, which never answers.

import type { Page } from "@playwright/test";
import { test, expect, addressOf } from "./ui.ts";

const base = { champion: "Ahri", level: 11, items: [6655, 3020], combo: "E Q W R AA R", target: { preset: "squishy" } };

test("the ranking worker", async ({ ui }) => {
  const { page, step } = ui;
  await step("load", () => ui.open());

  await step("a search for 3 items: progress, then the best sets, the page drawing all the while", async () => {
    const run = await page.evaluate(async (base) => {
      const { openLane } = await import(/* @vite-ignore */ `${"/ranking.ts"}`);
      const lane = openLane();
      const frames: number[] = [];
      let drawing = true;
      const draw = (t: number) => {
        frames.push(t);
        if (drawing) requestAnimationFrame(draw);
      };
      requestAnimationFrame(draw);
      const start = performance.now();
      let progress = 0;
      const result: any = await new Promise((resolve, reject) =>
        lane.run({ kind: "sets", base, size: 3, slots: 6 }, { progress: () => progress++, result: resolve, error: reject }),
      );
      drawing = false;
      lane.close();
      const gaps = frames.slice(1).map((t, i) => t - frames[i]);
      return { ms: performance.now() - start, progress, sets: result.sets.length, evaluated: result.evaluated, longestFrame: Math.max(...gaps) };
    }, base);
    console.info(`[ranking] 3 items: ${run.evaluated} simulations in ${Math.round(run.ms)} ms; longest frame ${Math.round(run.longestFrame)} ms`);
    expect(run.sets).toBeGreaterThan(0);
    expect(run.progress).toBeGreaterThan(1);
    // A frame every 100ms at worst, though the search takes far longer.
    expect(run.longestFrame).toBeLessThan(100);
  });

  await step("a lane's next job in place of the one under way, which never answers", async () => {
    const { started, answers } = await page.evaluate(async (base) => {
      const { openLane } = await import(/* @vite-ignore */ `${"/ranking.ts"}`);
      const lane = openLane();
      let started = false;
      const answers: string[] = [];
      // Pairs: a search of some 700 simulations, under way once it has told how far it is.
      await new Promise<void>((resolve) =>
        lane.run(
          { kind: "sets", base, size: 2, slots: 6 },
          {
            progress: () => {
              started = true;
              resolve();
            },
            result: () => answers.push("first"),
            error: () => answers.push("first failed"),
          },
        ),
      );
      await new Promise((resolve) =>
        lane.run({ kind: "items", base }, { result: () => resolve(answers.push("second")), error: () => resolve(answers.push("second failed")) }),
      );
      // Time enough for the first to have answered, had it gone on.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      lane.close();
      return { started, answers };
    }, base);
    expect(started).toBe(true);
    expect(answers).toEqual(["second"]);
  });
});

// A worker whose script doesn't load. A site built anew names the script anew, and no longer has the
// one a page of the build before asks for: a page the browser brought back from its cache, which
// asks the site for nothing else. Here the dev server's script is answered for it: with a 404, or
// not at all.
test.describe("the worker's script not loaded", () => {
  // The browser's own word on each request that fails.
  test.use({ consoleHas: [/^Failed to load resource/] });

  /** Answers for the worker's script, each time it's asked for; counts the times the page is loaded. */
  async function site(page: Page, answer: (loads: number) => "gone" | "unreached" | "there") {
    const seen = { loads: 0 };
    page.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) seen.loads++;
    });
    // The script itself, as the dev server has it: not the module that names it for the page.
    await page.route(
      (url) => url.pathname.endsWith("/ranking.worker.ts") && url.searchParams.has("worker_file"),
      (route) => {
        const now = answer(seen.loads);
        return now === "there" ? route.continue() : now === "gone" ? route.fulfill({ status: 404, body: "" }) : route.abort();
      },
    );
    return seen;
  }

  test("gone from the site: the page reloads as the site has it now, its builds with it", async ({ ui }) => {
    const { page } = ui;
    const card = ui.card("Item value");
    // Gone as the page first loads, there again for the page reloaded: the new build's.
    const seen = await site(page, (loads) => (loads < 2 ? "gone" : "there"));
    await page.goto(addressOf(base));
    await expect(card.getByRole("table", { name: "Items ranked by the damage they add" })).toBeVisible();
    expect(seen.loads).toBe(2);
    await expect(card.locator(".notice")).toHaveCount(0);
    expect(await ui.state()).toMatchObject({ champion: "Ahri", level: 11, items: [6655, 3020, null, null, null, null] });
  });

  test("gone still after the reload: no other, and Item value says it couldn't load", async ({ ui }) => {
    const { page } = ui;
    const card = ui.card("Item value");
    const seen = await site(page, () => "gone");
    await page.goto(addressOf(base));
    await expect(card.locator(".notice")).toHaveText("Item value couldn't load. Reload the page.");
    expect(seen.loads).toBe(2);
    // Time enough for another reload, were there one.
    await page.waitForTimeout(1000);
    expect(seen.loads).toBe(2);
  });

  test("the site not reached: no reload, and Item value says so; reached again, the next change is ranked", async ({ ui }) => {
    const { page } = ui;
    const card = ui.card("Item value");
    let reached = false;
    const seen = await site(page, () => (reached ? "there" : "unreached"));
    await page.goto(addressOf(base));
    await expect(card.locator(".notice")).toHaveText("Item value couldn't load. Check your connection, then reload the page.");
    expect(seen.loads).toBe(1);
    reached = true;
    await ui.card("Champion").getByRole("slider", { name: "Champion level" }).press("End");
    await expect(card.getByRole("table", { name: "Items ranked by the damage they add" })).toBeVisible();
    await expect(card.locator(".notice")).toHaveCount(0);
    expect(seen.loads).toBe(1);
  });
});
