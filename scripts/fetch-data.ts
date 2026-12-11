// Downloads raw game data for one patch into data/raw/<patch>/.
//
// Sources:
//   - CommunityDragon (raw.communitydragon.org): the game's own .bin files converted to JSON.
//     These hold the exact per-rank values and tooltip formulas used by the client.
//   - Data Dragon (ddragon.leagueoflegends.com): names, icons, item map availability, rune trees.
//
// Files already there are kept while both sources still serve the versions they were downloaded from
// (meta.json), and downloaded again when either has moved on (a hotfix). Both must be of the patch
// asked for: the download fails when CommunityDragon has no files for it.
//
// Usage: node scripts/fetch-data.ts [patch]     e.g. 16.20  (default: latest live patch)

import { mkdir, readFile, readdir, writeFile, access } from "node:fs/promises";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

/** The newest patch downloaded (data/raw/<patch>); undefined when there's none. */
export async function newestRaw(): Promise<string | undefined> {
  return (await readdir(join(ROOT, "data/raw")).catch(() => []))
    .filter((d) => /^\d+\.\d+$/.test(d))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .pop();
}

async function getJson(url: string): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 4) throw new Error(`GET ${url} failed: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

async function exists(path: string) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function save(path: string, url: string, force = false) {
  if (!force && (await exists(path))) return;
  const json = await getJson(url);
  await writeFile(path, JSON.stringify(json));
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

/** The versions both sources serve of a patch (of the latest live patch when none is asked for). */
export async function sourceVersions(requested?: string) {
  const versions: string[] = await getJson("https://ddragon.leagueoflegends.com/api/versions.json");
  const ddVersion = requested ? versions.find((v) => v.startsWith(requested + ".")) : versions[0];
  if (!ddVersion) throw new Error(`Unknown patch ${requested}`);
  const patch = ddVersion.split(".").slice(0, 2).join(".");

  // CommunityDragon keeps a folder per patch; "latest" is used only when the patch folder is missing,
  // and only while it is that patch.
  let cdBase = `https://raw.communitydragon.org/${patch}`;
  try {
    await getJson(`${cdBase}/content-metadata.json`);
  } catch {
    cdBase = "https://raw.communitydragon.org/latest";
  }
  const meta = await getJson(`${cdBase}/content-metadata.json`);
  if (!String(meta.version).startsWith(`${patch}.`)) throw new Error(`CommunityDragon has no files for patch ${patch}: ${cdBase} is ${meta.version}`);
  return { patch, ddragonVersion: ddVersion, cdragonVersion: String(meta.version), cdragonBase: cdBase };
}

/** Download a patch's files (the latest live patch's when none is asked for); returns the patch. */
export async function fetchData(requested?: string): Promise<string> {
  const { patch, ddragonVersion: ddVersion, cdragonVersion, cdragonBase: cdBase } = await sourceVersions(requested);

  const dir = join(ROOT, "data/raw", patch);
  await mkdir(join(dir, "champions"), { recursive: true });
  const had = await readFile(join(dir, "meta.json"), "utf8").then(JSON.parse, () => null);
  const stale = had?.ddragonVersion !== ddVersion || had?.cdragonVersion !== cdragonVersion;
  console.log(`patch ${patch} (ddragon ${ddVersion}, cdragon ${cdragonVersion}) -> ${dir}${stale ? "" : " (already downloaded)"}`);

  const dd = `https://ddragon.leagueoflegends.com/cdn/${ddVersion}/data/en_US`;
  await save(join(dir, "dd_champion.json"), `${dd}/champion.json`, stale);
  await save(join(dir, "dd_item.json"), `${dd}/item.json`, stale);
  await save(join(dir, "dd_runes.json"), `${dd}/runesReforged.json`, stale);
  await save(join(dir, "items.bin.json"), `${cdBase}/game/items.cdtb.bin.json`, stale);
  await save(join(dir, "perks.bin.json"), `${cdBase}/game/perks.cdtb.bin.json`, stale);
  await save(join(dir, "shared.bin.json"), `${cdBase}/game/shared.cdtb.bin.json`, stale);
  await save(join(dir, "stringtable.json"), `${cdBase}/game/en_us/data/menu/en_us/lol.stringtable.json`, stale);

  const champs = Object.values(JSON.parse(await readFile(join(dir, "dd_champion.json"), "utf8")).data) as any[];
  let done = 0;
  await pool(champs, 12, async (c) => {
    const alias = c.id.toLowerCase();
    await save(join(dir, "champions", `${alias}.bin.json`), `${cdBase}/game/data/characters/${alias}/${alias}.bin.json`, stale);
    if (++done % 25 === 0 && stale) console.log(`  champions ${done}/${champs.length}`);
  });
  // Written last: a download that stopped halfway starts over.
  await writeFile(
    join(dir, "meta.json"),
    JSON.stringify({ patch, ddragonVersion: ddVersion, cdragonVersion, cdragonBase: cdBase, fetchedAt: new Date().toISOString() }, null, 2),
  );
  console.log(`done: ${champs.length} champions`);
  return patch;
}

if (import.meta.main) await fetchData(process.argv[2]);
