// Brings the data to a patch and says what's left to do: the one command of a patch update, and safe
// to run again at any point of it.
//
//   1. downloads the patch's game files (fetch-data.ts), then the wiki's pages (fetch-wiki.ts);
//   2. builds data/generated from both (build-data.ts);
//   3. lists what that changes from the data last committed (data-diff.ts);
//   4. checks the kits and the item and rune effects against the data (check-kits.ts) and against
//      the wiki (audit-wiki.ts, audit-items.ts), and the numbers written by hand against both
//      (audit-numbers.ts);
//   5. regenerates docs/COVERAGE.md (gen-coverage.ts).
//
// A step of 1 or 2 that fails stops the run with the data as it was. The checks all run, and the exit
// code says whether one failed. A check that passes says nothing of what the lists of step 3 and of
// the numbers' audit hold to go through by hand (a mechanic the patch notes describe, a number a kit
// wrote that the patch changed): the run ends by saying what there is of those, from the lines its
// steps print with » in front.
//
// The lists compare with the data last committed. Once an update's data is committed (on a branch,
// say), that is the update's own: --since names the commit to compare with instead.
//
// --offline downloads nothing: it builds from what data/raw holds and reports on that, the same at
// every run while the update is worked on.
//
// Usage: node scripts/update-data.ts [patch] [--since <commit>] [--offline]     (default: latest live patch, HEAD)

import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { fetchData, newestRaw } from "./fetch-data.ts";
import { fetchWiki } from "./fetch-wiki.ts";
import { buildData } from "./build-data.ts";

const { values: args, positionals } = parseArgs({
  options: { since: { type: "string", default: "HEAD" }, offline: { type: "boolean", default: false } },
  allowPositionals: true,
});

const step = (title: string) => console.log(`\n== ${title} ==`);
/** What the steps left to go through by hand: their lines that start with ». */
const left: string[] = [];
/** Runs a script, its output passed on as it comes; whether it succeeded. */
const run = (script: string, ...its: string[]) =>
  new Promise<boolean>((resolve) => {
    const child = spawn(process.execPath, [new URL(script, import.meta.url).pathname, ...its], { stdio: ["inherit", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      process.stdout.write(chunk);
    });
    child.on("close", (code) => {
      left.push(...[...out.matchAll(/^» (.+)$/gm)].map((m) => m[1]));
      resolve(code === 0);
    });
  });

let patch = positionals[0] ?? (args.offline ? await newestRaw() : undefined);
if (args.offline) {
  if (!patch) throw new Error("--offline: nothing downloaded in data/raw yet");
} else {
  step("Game files");
  patch = await fetchData(patch);
  step("Wiki pages");
  await fetchWiki(patch);
}
step("Build");
await buildData(patch);

step("What changed");
await run("./data-diff.ts", args.since);

const checks: [title: string, script: string, command: string, ...its: string[]][] = [
  ["Kits, items and runes against the data", "./check-kits.ts", "node scripts/check-kits.ts"],
  ["Kits against the wiki", "./audit-wiki.ts", "npm run audit"],
  ["Items and runes against the wiki", "./audit-items.ts", "npm run audit:items"],
  ["Numbers written by hand against the data and the wiki", "./audit-numbers.ts", "npm run audit:numbers", `--since=${args.since}`],
];
const failed: string[] = [];
for (const [title, script, , ...its] of checks) {
  step(title);
  if (!(await run(script, ...its))) failed.push(title);
}

step("Coverage");
await run("./gen-coverage.ts");

step(`Patch ${patch}`);
for (const [title, , command] of checks) console.log(`${failed.includes(title) ? "✗" : "✓"} ${title}  (${command})`);
if (failed.length) console.log("\nFix what the failed checks list (a wiki finding checked by hand goes in the audit's REVIEWED), and run this again.");
// What a step counted is a list to go through; the rest is a word on the run itself.
const lists = left.filter((l) => /^\d/.test(l));
for (const word of left.filter((l) => !/^\d/.test(l))) console.log(`\n${word}.`);
if (lists.length) console.log(`\nTo go through by hand, line by line, in the lists above; no check covers these:\n${lists.map((l) => `  ${l}`).join("\n")}`);
if (!failed.length)
  console.log(
    `\n${lists.length ? "Then record" : "Record"} the numbers the update moved (node scripts/update-snapshots.ts lists them; node scripts/update-golden.ts), and run npm test and npm run test:ui.`,
  );
process.exit(failed.length ? 1 : 0);
