// What the wiki says beside the numbers, for the report of what an update changes (scripts/data-diff.ts):
//
//   * the notes of its ability, item and rune pages: interactions, exceptions and bugs the game files
//     don't hold (an empowered attack that counts as two hits, damage a spell shield doesn't block).
//     The data records a hash of each note it was built beside (data/generated/wiki-notes.json), not
//     their text, so that a later update can list the ones that are new;
//   * the patch notes (its "V26.24" pages): what each patch changed for a champion, item or rune;
//   * the numbers on its ability, item and rune pages, which the numbers a kit writes out are looked
//     up in (scripts/audit-numbers.ts). The data records them too (data/generated/wiki-numbers.json),
//     so that a later update can tell which of them went from a page.

import { createHash } from "node:crypto";

type Pages = Record<string, { group: string; content: string }>;

/** Expand wiki templates and links to their visible text. */
export function plain(s: string): string {
  let prev = "";
  while (prev !== s) {
    prev = s;
    s = s.replace(/\{\{([^{}|]+)((?:\|[^{}]*)?)\}\}/g, (_, name: string, rest: string) => {
      const params = rest
        .split("|")
        .slice(1)
        .filter((p) => !/^\s*[a-z_0-9]+\s*=/i.test(p));
      const n = name.trim().toLowerCase();
      if (!params.length) return n === "sbc" ? "" : name;
      // {{tip|keyword|display}}: the display text is last.
      if (/^(tip|sti|stil|tips)$/.test(n)) return params[params.length - 1];
      // {{ft|short text|long text}} sits between words without spaces.
      if (n === "ft") return ` ${params[0]} `;
      // {{rd|melee|ranged}}
      if (n === "rd") return params.length > 1 ? `${params[0]} (ranged ${params[1]})` : params[0];
      // {{as|text|physical damage}}: the second parameter is the stat the text is colored as.
      if (n === "as" && params[1] && /\b(physical|magic|true) damage\b/.test(params[1]) && !params[0].includes(params[1])) return `${params[0]} (${params[1]})`;
      return params[0];
    });
  }
  return s
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/'''|''/g, "")
    .replace(/<br\s*\/?>|<\/?li>|<\/?ul>/gi, " ")
    .replace(/<[^>]+>/g, "");
}

/** A page's notes as lines of plain text: each bullet, a sub-bullet after what it's under. With
 *  `leaves`, not the bullets that only head others (a patch's "Radiant Blast" over its changes). */
function bullets(wikitext: string, leaves = false): string[] {
  const out: string[] = [];
  const levels: number[] = [];
  const above: string[] = [];
  for (const raw of wikitext.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    // A comment left open runs to the end of its line.
    const m = /^(\*+)\s*(.*)$/.exec(raw.replace(/<!--.*$/, "").trim());
    if (!m) continue;
    const text = plain(m[2].replace(/\{\{bug[^{}]*\}\}/gi, " (bug)"))
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    above.length = m[1].length - 1;
    out.push([...above.filter(Boolean), text].join(" → "));
    levels.push(m[1].length);
    above[m[1].length - 1] = text.length > 60 ? `${text.slice(0, 60)}…` : text;
  }
  return leaves ? out.filter((_, i) => !(levels[i + 1] > levels[i])) : out;
}

/** Every page's notes, by what the page is about ("Udyr: Wingborne Storm", "Eclipse (item)"). */
export function wikiNotes(pages: Pages): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [title, page] of Object.entries(pages).sort(([a], [b]) => a.localeCompare(b))) {
    let name: string;
    let notes: string | undefined;
    if (page.group === "abilities") {
      const m = /^Template:Data ([^/]+)\/(.+)$/.exec(title);
      if (!m) continue;
      name = `${m[1]}: ${m[2]}`;
      notes = /^\|notes\s*=([\s\S]*?)(?=^\|[a-z ]+\d*\s*=|^\}\}|(?![\s\S]))/m.exec(page.content)?.[1];
      // How its damage is tagged is one line of its own: a change there changes what it triggers.
      const tag = /^\|spelleffects\s*=\s*(.*)$/m
        .exec(page.content)?.[1]
        .replace(/<!--[\s\S]*?-->/g, "")
        .trim();
      if (tag) notes = `* Spell effects: ${tag}\n${notes ?? ""}`;
    } else if (page.group === "item articles") {
      name = `${title} (item)`;
      notes = /\|notes\s*=([\s\S]*?)(?=\n\|[a-z]+\s*=|\n\}\})/.exec(page.content)?.[1];
    } else if (page.group === "rune articles") {
      name = `${title} (rune)`;
      const rest = page.content.split(/==\s*Notes\s*==/)[1] ?? "";
      const end = rest.search(/\n==[^=]/);
      notes = end < 0 ? rest : rest.slice(0, end);
    } else continue;
    const lines = bullets(notes ?? "");
    if (lines.length) out.set(name, lines);
  }
  return out;
}

/** A note as the data records it. */
export const noteHash = (line: string) => createHash("sha256").update(line).digest("hex").slice(0, 10);

/** The hashes of every page's notes, as data/generated/wiki-notes.json holds them: a page a line. */
export function notesDigest(pages: Pages): string {
  const lines = [...wikiNotes(pages)].map(([name, notes]) => `${JSON.stringify(name)}: ${JSON.stringify(notes.map(noteHash))}`);
  return `{\n${lines.join(",\n")}\n}\n`;
}

/** A page without its patch history, which has the numbers things used to be. */
const withoutHistory = (content: string) =>
  content
    .replace(/^\|patchhistory\s*=[\s\S]*?(?=^\|[a-z ]+\d*\s*=|^\}\}|(?![\s\S]))/m, "")
    .replace(/^==\s*Patch History\s*==[\s\S]*?(?=^==[^=]|(?![\s\S]))/im, "");

/**
 * A time as the wiki shows it where its page has {{rutngt|0.25}}: rounded up to a game tick of
 * 0.033s (0.264; 0.666 is 0.693, 0.6 is 0.627). The page's readers, and the kits, have that number.
 */
export const gameTicks = (seconds: number) => Math.round(Math.ceil(seconds / 0.033 - 1e-9) * 33) / 1000;

/**
 * The numbers on the wiki's pages, by what a page is about: an ability's template ("Udyr: Wingborne
 * Storm"), an item's entry in the item data and its article ("Eclipse (item)"), a rune's template
 * and its article ("Conqueror (rune)"). Each as often as the page has it: of a 25% effectiveness and
 * a 25% AD ratio, one can go. A time rounded up to a game tick is there as written and as shown.
 */
export function wikiNumbers(pages: Pages, items: string[]): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const add = (name: string, ...texts: (string | undefined)[]) => {
    const numbers = found.get(name) ?? [];
    for (const t of texts) {
      const text = withoutHistory(t ?? "");
      for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) numbers.push(Number(m[0]));
      for (const m of text.matchAll(/\{\{rutngt\|\s*(\d+(?:\.\d+)?)/gi)) numbers.push(gameTicks(Number(m[1])));
    }
    if (numbers.length) found.set(name, numbers);
  };
  for (const [title, page] of Object.entries(pages)) {
    const ability = /^Template:Data ([^/]+)\/(.+)$/.exec(title);
    if (page.group === "abilities" && ability) add(`${ability[1]}: ${ability[2]}`, page.content);
    else if (page.group === "runes") add(`${title.replace(/^Template:Rune data /, "")} (rune)`, page.content);
    else if (page.group === "rune articles") add(`${title} (rune)`, page.content);
  }
  const module = pages["Module:ItemData/data"]?.content ?? "";
  for (const name of new Set(items)) {
    // Its entry in the item data, to the next item's.
    const at = module.indexOf(`["${name}"]`);
    const next = at < 0 ? -1 : module.indexOf('\n    ["', at + 1);
    add(`${name} (item)`, at < 0 ? "" : module.slice(at, next > 0 ? next : at + 6000), pages[name]?.group === "item articles" ? pages[name].content : "");
  }
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b)).map(([name, numbers]) => [name, numbers.sort((a, b) => a - b)]));
}

/** Every page's numbers, as data/generated/wiki-numbers.json holds them: a page a line. */
export function numbersDigest(pages: Pages, items: string[]): string {
  return `{\n${[...wikiNumbers(pages, items)].map(([name, numbers]) => `${JSON.stringify(name)}: ${JSON.stringify(numbers)}`).join(",\n")}\n}\n`;
}

/** The game's patch as the wiki's patch pages name it: 16.24 is "V26.24" (its year). */
export const patchPage = (patch: string) => {
  const [major, minor] = patch.split(".").map(Number);
  return [`V${major + 10}.${minor}`, `V${major + 10}.${String(minor).padStart(2, "0")}`];
};

export interface PatchNote {
  patch: string;
  kind: "Champions" | "Items" | "Runes";
  /** Its heading ("Mel - Gameplay Update"), and whom it names (several items share one). */
  title: string;
  names: string[];
  lines: string[];
}

/** What the patch pages list for the live game's champions, items and runes (not its other modes'). */
export function patchNotes(pages: Pages): PatchNote[] {
  const out: PatchNote[] = [];
  for (const [title, page] of Object.entries(pages)) {
    const v = /^V(\d+)\.(\d+)$/.exec(title);
    if (page.group !== "patch notes" || !v) continue;
    const patch = `${Number(v[1]) - 10}.${Number(v[2])}`;
    // The game's own part: from its heading to the next of that level (a mode's, "See Also").
    const start = page.content.search(/^== League of Legends V/m);
    if (start < 0) continue;
    const rest = page.content.slice(start).split("\n").slice(1).join("\n");
    const end = rest.search(/^==[^=]/m);
    const main = end < 0 ? rest : rest.slice(0, end);
    for (const kind of ["Champions", "Items", "Runes"] as const) {
      const section = new RegExp(`^=== ${kind} ===\\n([\\s\\S]*?)(?=^===? |(?![\\s\\S]))`, "m").exec(main)?.[1] ?? "";
      for (const entry of section.split(/^;/m).slice(1)) {
        const [head, ...body] = entry.split("\n");
        const title = plain(head).trim();
        const names = [...head.matchAll(/\{\{[a-z]+\|([^|{}]+)/g)].map((m) => m[1].trim());
        if (title) out.push({ patch, kind, title, names: names.length ? names : [title], lines: bullets(body.join("\n"), true) });
      }
    }
  }
  return out.sort((a, b) => a.patch.localeCompare(b.patch, undefined, { numeric: true }) || a.title.localeCompare(b.title));
}
