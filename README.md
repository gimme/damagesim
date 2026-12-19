# damagesim

A League of Legends damage simulator and build optimizer. Pick a champion, items, runes, a combo and a
target, and damagesim plays the combo out on a timeline and reports every hit, using the numbers and
tooltip formulas from Riot's own game files.

**Live:** <https://gimme.github.io/damagesim/>

It comes in two forms:

- a **web UI** for players,
- a **CLI** with `--json` output, for scripts and AI agents.

Both run on the same engine.

All 173 champions have hand-written kits. Every Summoner's Rift item is included (85 with modeled
passives or actives, the rest stats only), as are all live runes and Ignite. See
[docs/COVERAGE.md](docs/COVERAGE.md) for details, and for the patch the data is from.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
  - [Web UI](#web-ui)
  - [CLI](#cli)
  - [Scenario format](#scenario-format)
- [How it works](#how-it-works)
- [Limitations](#limitations)
- [Development](#development)
- [Updating to a new patch](#updating-to-a-new-patch)
  - [Without anyone at it](#without-anyone-at-it)
- [Project structure](#project-structure)
- [Legal](#legal)

## Features

- **Full combo simulation.** Abilities, basic attacks, item actives and Ignite play out in order, with
  cast times, attack windups, missile travel, cooldowns, DoTs and stacking effects.
- **Flexible targets.** Fight a squishy, fighter or tank preset scaled to its level, a real champion
  with a build, or raw health, armor and magic resist. A target's build, a preset's or a champion's,
  is a pair of boots and five items, each bought at a level of its own (the boots at 7, the items at
  9, 11, 14, 16 and 18), and the target has the ones its level has reached. Make a preset's your
  own, an item picked for a slot or dragged to another level, and it follows the level still. The
  squishy's has no defensive items until you add one of those it commonly buys, a click each.
- **Item value ranking.** See which item adds the most damage to your build, or the most DPS, either
  per gold or in total, for your next slot or in place of an item you already own. It can also rank
  sets of several items bought together. A set's items come in the order to buy them, each chosen at
  the level it's typically bought at: your first item at level 9, then at 11, 14, 16 and 18, against
  the target as it is by then, with the items of its build it has bought so far. An item's active,
  such as Hextech Gunblade's or a Hydra's, counts where your combo has a step for it. With the
  *Actives cast in Item value* setting on, the item is ranked with the active cast where in your combo
  it adds the most, and brings that step to the combo when you buy it from the ranking. Click an
  item's icon in the ranking to leave it out.
- **Build comparison.** Keep several builds side by side as tabs and compare their damage, time to kill
  and gold.
- **Shareable links.** The page's address encodes the whole setup, so you can bookmark or share a
  build.
- **Exact numbers.** Ability and item values come from the patch's game files, and the tooltip formulas
  are executed rather than retyped. No values are entered by hand.

## Requirements

- [Node.js](https://nodejs.org/) 22.18 or later. Node runs the TypeScript sources directly, so the CLI
  needs no build step.
- npm

## Installation

```bash
git clone https://github.com/gimme/damagesim.git
cd damagesim
npm install
```

The processed game data for the current patch is committed under `data/generated/`. You don't need
to download anything else to run the simulator.

## Usage

### Web UI

```bash
npm run dev      # http://localhost:5173
make dev         # the same, but reachable from other machines on your network (PORT=5173 by default)
```

The page is made of cards:

| Card           | What it holds                                                                              |
| -------------- | ------------------------------------------------------------------------------------------ |
| **Champion**   | Champion, level, ability ranks, and champion, item and rune options                        |
| **Items**      | Your build, with a shop, undo/redo and tooltips computed for your stats                    |
| **Runes**      | A rune page laid out as in the client, keeping to the game's rules                         |
| **Combo**      | The steps to play, edited by clicking or typed as [shorthand](#combo-shorthand)            |
| **Target**     | A preset, an enemy champion with a build, or raw stats                                     |
| **Result**     | Health bar, timeline, breakdown by source and a resist sweep, for one build or all of them |
| **Item value** | Live ranking of the items, or sets of items, that add the most damage or DPS, as a list or a gold-vs-damage map |
| **Settings** | What the duration counts to, whether DoTs are cut short and executes kill, tier 3 boots, and components and actives in Item value |

What starts at a default says when it's no longer at it: a parameter in the Champion card (stacks,
your health, the distance to the target and the like), the target's level, current health and
damage reduction, and each setting. One you've changed has a round reset button by it, which puts
the default back in one click. The parameters' heading counts those changed, so a setup you were
sent shows what's been altered before you unfold it.

Builds open as tabs in the top bar. Each tab has its own items and runes and shares the level, target
and settings with the others. The combo is shared too, unless you give each build its own.

The address holds the whole page: the champion in the path and the builds in the hash, for example
`/zed/#…`. Copy it to share the setup. The page's title is the champion's name, followed by the
build's once you've named it ("Zeri AP"), so a browser tab or a bookmark says what it holds.

To build for production:

```bash
npm run build    # writes dist/
npm run preview  # serves dist/ locally
```

Set `BASE_PATH` when the site is served below the domain root, for example
`BASE_PATH=/damagesim/ npm run build`.

### CLI

```bash
npm run sim -- <command> [options]
# or, after `npm link`:
damagesim <command> [options]
```

| Command       | Description                                                   |
| ------------- | ------------------------------------------------------------- |
| `simulate`    | Run a combo and print the damage by source                    |
| `compare`     | Compare several item builds on the same scenario              |
| `rank-items`  | Damage each item adds to a build (`--size <n>` for item sets, `--metric dps` for DPS) |
| `optimize`    | Best *n* items from a pool                                    |
| `combo-order` | Best ordering of the combo's steps                            |
| `sweep`       | Damage as the target's armor or magic resist varies           |
| `champion`    | A champion's abilities, formulas and kit notes                |
| `champions`   | List champions and their kit status                           |
| `items`       | List items (`--search` to filter)                             |
| `runes`       | List runes                                                    |
| `scenario`    | Print the scenario JSON format                                |

Example:

```bash
npm run sim -- simulate -c Ahri -l 11 -i "Luden's Echo,Sorcerer's Shoes" -r Electrocute \
  --combo "E Q W R AA" --target squishy
```

```
source                        hits  damage    share
Orb of Deception              2     326       31.3%
Fox-Fire                      3     164       15.8%
Electrocute                   1     133       12.8%
Charm                         1     126       12.1%
Luden's Echo                  6     122       11.7%
Spirit Rush                   1     122       11.7%
Basic attack                  1     48        4.6%

TOTAL 1040 damage (48 physical, 807 magic, 185 true) = 63.6% of target HP over 1.85s  → 595 HP left
```

Add `--json` to any command for machine-readable output, `--events` to list every damage instance, and
`--scenario <file.json>` to load a full scenario. Run `damagesim --help` for every option.

`rank-items` and `optimize` count an item's active only where the combo has its step
(`item:<name>`). With `--actives` they value an item with its active cast even when the combo has no
step for it: they try the step before each of the combo's steps and after the last, keep the one that
adds the most, and name it (`casting Lightning Bolt first`, `active` in the JSON). `simulate` and
`compare` run the combo exactly as given.

### Scenario format

The CLI's `--scenario` option takes a scenario as JSON. Only `champion` and `combo` are required.

```json
{
  "champion": "Zed",
  "level": 11,
  "skillOrder": "QEW",
  "items": ["Youmuu's Ghostblade", "Serrated Dirk", "Ionian Boots of Lucidity"],
  "runes": ["Electrocute", "Sudden Impact", "Absolute Focus", 5008, 5008, 5001],
  "options": { "suddenImpact.armed": 1 },
  "combo": "W E Q AA R AA ignite",
  "target": { "preset": "squishy", "levelDiff": 0 }
}
```

Items and runes accept names, common aliases (`ie`, `botrk`) or ids. Run `damagesim scenario` for
the complete reference, including every option.

#### Targets

| Form       | Example                                                    | Notes                                                                                  |
| ---------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Preset     | `{ "preset": "tank", "levelDiff": 0 }`                     | Class-average base stats plus what it has bought of its typical build by its level; `items` is a build in its place, boots first |
| Champion   | `{ "champion": "Malphite", "levelDiff": -1, "items": ["Plated Steelcaps", "Sunfire Aegis", "Thornmail"] }` | A real champion with what it has bought by its level of the build given, boots first                                        |
| Raw stats  | `{ "maxHp": 2000, "armor": 80, "mr": 50 }`                 | All base stats unless you give `bonusHp`, `bonusArmor` or `bonusMr`                    |

`levelDiff` is the target's level minus yours; `level` sets it directly. `items` is the target's build
in the order bought, its boots and then five items (`null` for one without health or resists): it has
the boots from level 7 and an item more from 9, 11, 14, 16 and 18. Only the stats of the target's
items count, because the target never acts.

#### Combo shorthand

| Step                    | Meaning                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| `Q` `W` `E` `R` `P`     | Cast an ability (`P` for a passive step, where the kit has one)      |
| `AA`, `AA*3`            | One basic attack, or three                                           |
| `AA!`, `Q!`             | Every hit of the step that can crit does                             |
| `AA?`, `Q?`             | No hit of the step crits                                             |
| `Q:variant`             | Cast a named variant of the ability                                  |
| `AA:4th`                | A named variant of the attack, where the champion has one (Jhin's 4th shot; his R's is `R:4th`; Gangplank's attack on a Powder Keg is `AA:barrel`; Shaco's from behind is `AA:behind`) |
| `W:placed`              | What was placed before the combo, a step for each and nothing cast (Shaco's boxes, Heimerdinger's turrets with their beams charged: `Q:placed`) |
| `R Q`                   | An ability that upgrades the next one is a step of its own (Karma's Mantra, Heimerdinger's UPGRADE!!!) |
| `R R R`                 | One shot a step, for an ultimate fired shot by shot (Jhin R, Xerath R) |
| `Q{out:1,back:0}`       | Set how many times each part of the ability hits                     |
| `E{0.5s}`               | How long a channel, toggle or charge lasts, or the target stays in a zone or aura |
| `R{3}`                  | How many of an ability's waves land (Yuumi R), or how many it counts of what the target does to it (the projectiles Mel W destroys, the attacks Jax E dodges) |
| `AA{2}`                 | The number an attack takes, where the champion's do (how many of Graves's 4 pellets hit) |
| `ignite`                | Cast Ignite                                                          |
| `item:rocketbelt`       | Use an item's active                                                 |
| `energize`              | Become Energized, so the next attack fires your Energized items      |
| `unseen`                | You've been out of sight, so the next attack has Umbral Glaive's bonus damage; a second of your abilities' stealth does the same by itself |
| `wait`, `wait{1.5s}`    | Wait one second, or the given time                                   |

Unmarked crits deal their expected value.

## How it works

1. **Game data.** `scripts/fetch-data.ts` downloads the patch's champion, item, rune and summoner
   spell files from [CommunityDragon](https://www.communitydragon.org/) and Data Dragon.
   `scripts/build-data.ts` extracts base stats, per-rank ability values, item and rune values,
   tooltip strings and the tooltip formulas, and writes them to `data/generated/`. Cast times, ranges
   and missile speeds come from the League of Legends Wiki, which `scripts/fetch-wiki.ts` downloads.
2. **Formulas.** `src/engine/calc.ts` evaluates Riot's formula trees (stat ratios, level scaling,
   breakpoints, buff counters) instead of transcribing them. Each number therefore matches the
   client's tooltip at the same rank, level and stats. `damagesim champion <name>` prints both side by
   side.
3. **Champion kits.** A kit in `src/kits/champions/` says which formula is dealt how: hit counts,
   empowered attacks, marks, DoTs, recasts and passives. Each kit lists its assumptions in `notes`,
   and these appear in every result. A champion without a kit, such as one added in a later patch,
   falls back to a kit generated from its tooltips until one is written. See
   [docs/KIT_AUTHORING.md](docs/KIT_AUTHORING.md).
4. **Mechanics.** Damage, penetration, crits, item and rune triggers and stacking were checked against
   the League of Legends Wiki and patch notes for patch 16.20. The research notes, with sources, are
   in [docs/research/](docs/research/). A few examples:
   - crits deal 200%, and the attack speed cap is 3.0;
   - lethality is flat armor penetration;
   - penetration applies as flat reduction, then % reduction, then % penetration, then flat
     penetration;
   - damage-dealt amplifiers add together, while damage-taken modifiers multiply;
   - levels go up to 20 and a seventh slot holds boots, as granted by the role quests.
5. **Wiki audits.** The game files hold the numbers, not behaviour such as whether an ability applies
   on-hit effects or can crit. `npm run audit` and `npm run audit:items` compare the kits, items and
   runes with the wiki's data.

## Limitations

- **One attacker, one target.** There are no minions, monsters or allies, and healing and shields are
  not modeled. The target never moves, fights back or uses its items' passives or actives (such as
  Guardian Angel or Banshee's Veil).
- **Positioning is simplified.** The target stands at your attack range (option `distance`), which
  sets how long missiles and dashes take to reach it, and whether what an item or rune does around
  you reaches it at all (Sunfire Aegis, Unending Despair, Zeke's Convergence, Abyssal Mask,
  Aftershock): a ranged champion's target is by default outside most of those. Movement is otherwise
  ignored.
- **Crits are averaged** unless a step is marked with `!` or `?`.
- **Situational stacks are options.** Dark Harvest souls, Gathering Storm's game time, Heartsteel
  stacks, champion stacks and stacks from hits before the combo have defaults that you can override
  per scenario. Yun Tal Wildarrows starts fully stacked (25% crit chance).
- **Transformed Tear items are items of their own.** Muramana, Seraph's Embrace and Fimbulwinter are
  in the shop and ranked in Item value beside the items that turn into them, at the same price. A
  champion without mana gains no mana from items, so it's never offered them.
- **Item slot order doesn't matter.** Items take effect in the same order wherever they sit.
- **Undocumented behaviour** follows a best guess from the research notes and is listed in each
  result's `notes`.

## Development

### Tests

```bash
npm test                           # typecheck, engine tests, kit check and a formatting check
npx playwright install chromium    # once per machine, for the UI tests
npm run test:ui                    # the web UI's tests in headless Chromium
npm run fmt                        # format the code with Prettier
```

`npm test` covers the core math, item and rune trigger rules, a snapshot of standard combos for every
champion, and a golden test that pins every result of a fixed set of scenarios exactly. It also runs
`scripts/check-kits.ts`, which fails when a kit, item effect or rune effect refers to a formula or
value the data doesn't have. The tests run on the data in `data/generated/`, the same data the CLI
and the web UI use.

After a change that is meant to move the numbers, record them again:

```bash
node scripts/update-snapshots.ts   # test/snapshots/champions.json; lists what it changes, largest first
node scripts/update-golden.ts      # test/snapshots/golden.json (--dump <dir> writes each result to diff)
```

`npm run test:ui` starts a dev server on port 5173 (or `PORT`) unless one is already running. The UI
tests check behaviour, not the engine's numbers.

CI (`.github/workflows/ci.yml`) runs both test suites and a production build on every push to `main`,
and deploys the build to GitHub Pages.

### Useful scripts

| Command                                     | Description                                              |
| ------------------------------------------- | -------------------------------------------------------- |
| `node scripts/check-kits.ts [Champion...]`  | Check that kits, item effects and rune effects find their formulas and values in the data |
| `node scripts/inspect-champion.ts <Champion>` | Print a champion's data, tooltips and formulas for kit writing |
| `node scripts/gen-coverage.ts`              | Regenerate `docs/COVERAGE.md`                            |
| `node scripts/bench.ts`                     | Time the simulator, item ranking and item search         |
| `node scripts/ui-bench.ts`                  | Time the web UI's state changes in a production build    |
| `npm run audit`, `npm run audit:items`      | Compare the kits, and the item and rune effects, with the wiki |
| `npm run audit:numbers`                     | Check that the numbers written by hand in kits and descriptions are still in the data or on the wiki |
| `node scripts/data-diff.ts [commit]`        | List what the data in `data/generated/` changes from the last commit, with the lists to go through by hand |
| `node scripts/live-patch.ts`                | Say whether the game's live files are newer than the data: a new patch, or a hotfix |
| `node scripts/wiki-page.ts <page>`          | Print a downloaded wiki page: `"Azir/Arise!"`, an item or rune, or a patch (`16.24`) |

## Updating to a new patch

```bash
npm run data               # the latest live patch (npm run data -- 16.21 for a given one)
```

`npm run data` downloads the patch's game files and the wiki's pages, rebuilds `data/generated/` from
them, and reports:

- **What changed** from the data last committed: which champions, items and runes changed, which
  formula and value names came or went, and which cast times, ranges and missile speeds changed.
  Three lists to read follow it. The first is each champion's values that changed and that its kit
  doesn't read: a shield or a heal the kit leaves out, or a number the kit wrote by hand that the
  patch has now changed (marked where the kit writes the old number). The second is the patch notes
  for every champion, item and rune, marking those whose data didn't change: the numbers follow by
  themselves, but a mechanic or a bug fix isn't in the game files. The third is the notes that are
  new on the wiki's ability, item and rune pages, such as an interaction or a bug it documents.
- **Kits, items and runes against the data.** A kit, item effect or rune effect that refers to a
  formula or value the patch renamed or removed fails here (`node scripts/check-kits.ts`).
- **Kits, items and runes against the wiki.** Behaviour the wiki now describes differently, such as an
  ability that started applying on-hit effects, is listed here (`npm run audit`,
  `npm run audit:items`).
- **Numbers written by hand.** A kit writes some numbers out: in its notes, and for timings and
  shares the game files don't have, which come from the wiki. Each should still be among the
  champion's data or on its wiki pages; one that isn't has gone stale or is the kit's own
  (`npm run audit:numbers`). The audit also lists the written numbers that one of their wiki pages
  has fewer of than at the last update.

Numbers update automatically from the new game files. Two kinds of work are left, and the run ends by
naming both:

- **What a failed check lists.** Fix the kit or effect, or add a wiki finding you've checked by hand
  to the audit's `REVIEWED` list, with what you found. The command exits with an error until every
  check passes.
- **The lists to go through by hand**, which no check covers: the changed values the kits don't read,
  the patch notes, the wiki's new notes, and the written numbers a wiki page has fewer of. Settle
  every line: the kit reads the value by name and follows, the kit needs a change, or the simulator
  doesn't model it. `node scripts/wiki-page.ts "Azir/Arise!"` prints the wiki page a line is about,
  and `node scripts/inspect-champion.ts Azir` the champion's data and formulas.

Three rules hold for both:

- Numbers come from the game data. A kit that writes a number the data has should read it by name
  instead.
- The wiki can be behind a new patch. When it disagrees with data just downloaded, don't change a
  kit to match it: run the update again when the wiki has caught up. The run says so when the wiki
  has no notes for the patch yet.
- `REVIEWED` holds findings that were checked and are right as they are, each with its reason. It
  isn't a way to make a check pass.

You can run the command again at any point. With `--offline` it downloads nothing and reports on what
`data/raw/` holds, the same at every run. The lists compare with the data last committed, so once an
update's data is committed (on a branch, say), name the commit before it:
`npm run data -- --offline --since main`.

Then record the numbers the update moved, and run the tests:

```bash
node scripts/update-snapshots.ts   # read its list: every change should be the patch's or a fix's
node scripts/update-golden.ts
npm test
npm run test:ui
```

A number that moved without the patch or a fix behind it is a regression. The update's commit says
what the lists held: what was changed for which line, and what was left unmodelled.

The download cache in `data/raw/`, which includes the wiki's pages, isn't committed.

### Without anyone at it

`scripts/auto-update.sh` is the update for a cron job. A run asks whether the game has files the data
isn't built from, a new patch or a hotfix of this one (`node scripts/live-patch.ts`), and on most days
ends there. When it has, the run starts [Claude Code](https://code.claude.com/docs/en/headless), which
does all of the above and pushes the finished update to `main`. CI publishes the page from there, and
the patch next to the page's title is the new one. An update that a run doesn't finish, for one because
the wiki has no notes for the patch yet, stays in the clone, and the next run takes it up.

The update works in a clone of its own, so that it isn't in the way of work in another checkout:

```bash
git clone https://github.com/gimme/damagesim.git ~/damagesim-auto
git -C ~/damagesim-auto config autoupdate.clone true   # the script runs only where this says so
crontab -e
```

```
SHELL=/bin/bash
PATH=/home/you/.local/bin:/usr/local/bin:/usr/bin:/bin
17 4 * * * . ~/.nvm/nvm.sh; ~/damagesim-auto/scripts/auto-update.sh
```

The crontab's lines put `claude` and `node` on the `PATH`, here from `~/.local/bin` and nvm. Claude
Code has to be logged in, and `git push` has to work in the clone without asking for anything. The
script installs the packages itself.

Each run adds to `auto-update.log` in the clone: a line on a day without a patch, and for an update what
Claude said at its end and whether `main` has it. `scripts/auto-update.sh --dry-run` does everything
but start Claude.

## Project structure

```
src/engine/       simulation engine: formulas, stats, damage, timeline, items, runes, analysis
src/kits/         champion kits
src/cli/          command-line interface
src/web/          web UI (React, Vite)
scripts/          data pipeline, kit checks, wiki audits, benchmarks, the unattended patch update
data/generated/   processed game data of the current patch (data/raw/ is the download cache, not committed)
test/             engine, snapshot and golden tests; test/ui/ holds the Playwright UI tests
docs/             coverage, kit authoring guide and mechanics research
```

## Legal

damagesim isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or
anyone officially involved in producing or managing Riot Games properties. Riot Games, and all
associated properties are trademarks or registered trademarks of Riot Games, Inc.
