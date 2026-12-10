// Record every champion's standard combo damage (test/snapshots/champions.json). The snapshot test
// fails when engine/kit changes or a patch move these numbers; re-run this script after an intended
// change. It lists what it changes, the largest first, to read before committing: after a patch, a
// champion the patch didn't touch shouldn't be there, and a large change should be the patch's.
// Usage: node scripts/update-snapshots.ts

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadGameData } from "../src/node/load.ts";
import { loadAllKits } from "../src/node/kits.ts";
import { simulate } from "../src/engine/sim.ts";
import { SNAPSHOT_CASES } from "../test/snapshot-cases.ts";

const FILE = new URL("../test/snapshots/champions.json", import.meta.url);
const data = loadGameData();
await loadAllKits();
const was: { patch: string; results: Record<string, Record<string, number>> } = existsSync(FILE)
  ? JSON.parse(readFileSync(FILE, "utf8"))
  : { patch: "", results: {} };
const out: Record<string, Record<string, number>> = {};
for (const c of data.championIndex) {
  out[c.id] = {};
  for (const [name, sc] of Object.entries(SNAPSHOT_CASES)) {
    const r = simulate(data, { ...sc, champion: c.id });
    out[c.id][name] = Math.round(r.totalDamage * 100) / 100;
  }
}
writeFileSync(FILE, JSON.stringify({ patch: data.meta.patch, results: out }, null, 1));

const changes = Object.entries(out)
  .flatMap(([id, cases]) => Object.entries(cases).map(([name, now]) => ({ id, name, now, before: was.results[id]?.[name] })))
  .filter((c) => c.before !== c.now)
  .map((c) => ({ ...c, percent: c.before ? (c.now / c.before - 1) * 100 : Infinity }))
  .sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent));
for (const c of changes)
  console.log(
    `${c.id.padEnd(14)} ${c.name.padEnd(28)} ${String(c.before ?? "new").padStart(9)} → ${String(c.now).padStart(9)}${Number.isFinite(c.percent) ? `  ${c.percent > 0 ? "+" : ""}${c.percent.toFixed(1)}%` : ""}`,
  );
console.log(
  `snapshots written for ${data.championIndex.length} champions × ${Object.keys(SNAPSHOT_CASES).length} cases (patch ${data.meta.patch}): ${changes.length} changed across ${new Set(changes.map((c) => c.id)).size} champions${was.patch && was.patch !== data.meta.patch ? ` since patch ${was.patch}` : ""}`,
);
