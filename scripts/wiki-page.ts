// Prints a page of the wiki as it was downloaded (data/raw/wiki/pages.json, by npm run data): what the
// audits and the report of an update compared with, to check one of their lines against.
//
//   node scripts/wiki-page.ts "Azir/Arise!"        an ability's page (Template:Data Azir/Arise!)
//   node scripts/wiki-page.ts "Rabadon's Deathcap" an item's or a rune's article
//   node scripts/wiki-page.ts 16.24                a patch's notes (V26.24)
//   node scripts/wiki-page.ts Azir                 no page of that name: the titles that have it
//
// Without the page's patch history, whose numbers are the old ones; --history keeps it.

import { existsSync, readFileSync } from "node:fs";
import { WIKI_CACHE } from "./fetch-wiki.ts";
import { patchPage } from "./wiki-notes.ts";

const name = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!name || !existsSync(WIKI_CACHE)) {
  console.error(name ? "No wiki pages: npm run data downloads them." : "usage: node scripts/wiki-page.ts <page> [--history]");
  process.exit(1);
}
const pages: Record<string, { content: string }> = JSON.parse(readFileSync(WIKI_CACHE, "utf8")).pages;
const title = [name, `Template:Data ${name}`, ...(/^\d+\.\d+$/.test(name) ? patchPage(name) : [])].find((t) => pages[t]);
if (!title) {
  const close = Object.keys(pages).filter((t) => t.toLowerCase().includes(name.toLowerCase()));
  console.error(close.length ? `No page "${name}". Its name is in:\n${close.map((t) => `  ${t}`).join("\n")}` : `No page with "${name}" in its title.`);
  process.exit(1);
}
const content = pages[title].content;
const history = content.search(/^\|patchhistory\s*=|^==\s*Patch History\s*==/im);
console.log(`${title}\n\n${process.argv.includes("--history") || history < 0 ? content : content.slice(0, history).trimEnd()}`);
