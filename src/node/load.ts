// Load generated game data from disk (Node).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { GameData } from "../engine/gamedata.ts";

const DIR = new URL("../../data/generated", import.meta.url).pathname;

let cached: GameData | null = null;

export function loadGameData(): GameData {
  if (cached) return cached;
  const read = (f: string) => JSON.parse(readFileSync(join(DIR, f), "utf8"));
  const champions: GameData["champions"] = {};
  for (const f of readdirSync(join(DIR, "champions"))) {
    const c = read(join("champions", f));
    champions[c.id] = c;
  }
  cached = {
    meta: read("meta.json"),
    championIndex: read("champions.json"),
    champions,
    items: read("items.json"),
    runes: read("runes.json"),
    runePage: read("rune-page.json"),
    summoners: read("summoners.json"),
  };
  return cached;
}
