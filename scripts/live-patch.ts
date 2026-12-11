// Whether the game has files the data isn't built from: a new patch, or this one's files once more (a
// hotfix). It downloads two small files and says which it is, in one line: what the unattended update
// asks before it starts anything (scripts/auto-update.sh).
//
// The exit code is 0 when the data is of the live files and 3 when it is behind them; 1 is an error:
// a source can't be reached, or CommunityDragon doesn't have the new patch's files yet.
//
// Usage: node scripts/live-patch.ts

import { readFile } from "node:fs/promises";
import { sourceVersions } from "./fetch-data.ts";

const files = (of: { ddragonVersion: string; cdragonVersion: string }) => `ddragon ${of.ddragonVersion}, cdragon ${of.cdragonVersion}`;
try {
  const have = JSON.parse(await readFile(new URL("../data/generated/meta.json", import.meta.url), "utf8"));
  const live = await sourceVersions();
  const behind = live.ddragonVersion !== have.ddragonVersion || live.cdragonVersion !== have.cdragonVersion;
  console.log(
    behind
      ? `the live files are patch ${live.patch} (${files(live)}); the data is of patch ${have.patch} (${files(have)})`
      : `the data is of the live files: patch ${have.patch} (${files(have)})`,
  );
  process.exitCode = behind ? 3 : 0;
} catch (err) {
  console.log((err as Error).message);
  process.exitCode = 1;
}
