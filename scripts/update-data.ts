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
// code says whether one failed.
//
// Usage: node scripts/update-data.ts [patch]     (default: latest live patch)

import { spawnSync } from "node:child_process";
import { fetchData } from "./fetch-data.ts";
import { fetchWiki } from "./fetch-wiki.ts";
import { buildData } from "./build-data.ts";

const step = (title: string) => console.log(`\n== ${title} ==`);
const run = (script: string) => spawnSync(process.execPath, [new URL(script, import.meta.url).pathname], { stdio: "inherit" }).status === 0;

step("Game files");
const patch = await fetchData(process.argv[2]);
step("Wiki pages");
await fetchWiki(patch);
step("Build");
await buildData(patch);

step("What changed");
run("./data-diff.ts");

const checks: [title: string, script: string, command: string][] = [
  ["Kits, items and runes against the data", "./check-kits.ts", "node scripts/check-kits.ts"],
  ["Kits against the wiki", "./audit-wiki.ts", "npm run audit"],
  ["Items and runes against the wiki", "./audit-items.ts", "npm run audit:items"],
  ["Numbers written by hand against the data and the wiki", "./audit-numbers.ts", "npm run audit:numbers"],
];
const failed = checks.filter(([title, script]) => {
  step(title);
  return !run(script);
});

step("Coverage");
run("./gen-coverage.ts");

step(`Patch ${patch}`);
for (const [title, , command] of checks) console.log(`${failed.some((f) => f[0] === title) ? "✗" : "✓"} ${title}  (${command})`);
console.log(
  failed.length
    ? "\nFix what the failed checks list (a wiki finding checked by hand goes in the audit's REVIEWED), and run this again."
    : "\nThe data is in place. Record the numbers it moved (node scripts/update-snapshots.ts lists them; node scripts/update-golden.ts), then npm test and npm run test:ui.",
);
process.exit(failed.length ? 1 : 0);
