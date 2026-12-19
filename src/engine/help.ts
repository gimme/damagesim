// Scenario format documentation (shown by `damagesim scenario`).

export const SCENARIO_HELP = `Scenario JSON (all fields except champion and combo are optional):
{
  "champion": "Ahri",                 // name or id (case/punctuation-insensitive; "wukong", "kaisa" ok)
  "level": 11,                        // 1-20 (20 needs the Top lane role quest)
  "ranks": { "Q": 5, "W": 2, "E": 1, "R": 2 },   // default: R at 6/11/16, maxed in skillOrder
  "skillOrder": "QWE",
  "items": ["Luden's Echo", "Sorcerer's Shoes", 3089],   // names, aliases (dcap, botrk, ie…) or ids
  "runes": ["Electrocute", "Cheap Shot", 5008, 5008, 5001],  // ids or names; a rune page (warnings name what isn't):
                                      // a keystone and a rune per row of its tree, two runes from different rows
                                      // of another tree, and a shard per shard row (damagesim runes)
  "options": { "darkHarvest.souls": 10, "self.hpPercent": 50 },  // champion/item/rune parameters
  "combo": "E Q W R AA ignite",       // or an array of steps (below)
  "target": {                         // either a preset…
    "preset": "tank", "levelDiff": 0, "hpPercent": 100
    // squishy | fighter | tank: class-average base stats + what it has bought of its build by the
    // target's level (its boots from lvl 7, then an item more from 9, 11, 14, 16 and 18) + health
    // shards. The squishy's typical build has no health or resists: its defensive items are those you
    // give it. levelDiff: target level minus yours. Only the items' stats count, not their passives.
    // "items" is a build in place of the typical one, in the order bought: its boots, then five items
    // (null: one without health or resists). It follows the level as the typical one does: of
    // [null, null, "Zhonya's Hourglass"] the target has the Hourglass from level 11. A champion's
    // "items" are all its own at the scenario's level; the order to buy an item set in
    // (rank-items --size) has as many of them as it has bought by each level.
    // …or a champion: "champion": "Jinx", "levelDiff": -1, "items": ["Infinity Edge"]  ("level" = absolute)
    // …or raw stats: "maxHp": 2000, "armor": 80, "bonusArmor": 30, "mr": 50, "bonusMr": 10, "bonusHp": 600,
    //   "damageReduction": 0. Totals (maxHp, armor, mr) include the bonus parts; raw numbers are all base
    //   unless a bonus is given. On a preset or champion, a total keeps its base and puts the rest in
    //   bonus, and a bonus is added to its base.
  },
  "settings": {
    "finishDots": true,               // burns/bleeds go on after the last step (else they stop with it: a wait as the last step puts that later)
    "executes": true,                 // executes kill below their health line (else they deal nothing)
    "waitForCooldowns": true,         // repeated abilities wait for their cooldown
    "castDuration": true              // the duration, which dps is over (a second at least), ends with the last action (else with the last damage)
  }
}

Combo steps (array form):
  { "type": "ability", "slot": "Q", "variant": "empowered", "hits": { "componentId": 2 }, "miss": false, "crit": true }
  { "type": "ability", "slot": "E", "duration": 0.5 }   // seconds, or "count": 3: see E{0.5s} below
  { "type": "attack", "count": 3, "crit": true }       // "variant": "4th", "number": 2: see AA:4th and AA{2} below
  { "type": "summoner", "spell": "ignite" }
  { "type": "energize" }                                // you're Energized: the next attack fires your Energized items
  { "type": "unseen" }                                  // you've been out of sight: the next attack has Umbral Glaive's bonus damage
  { "type": "item", "item": "Hextech Rocketbelt" }
  { "type": "wait", "seconds": 1.5 }

Combo shorthand: "Q W E R P AA AA*3 3AA AA! AA? Q! Q? Q:variant AA:variant Q{out:1,back:0} E{0.5s} R{3} AA{2} ignite energize unseen item:rocketbelt wait wait{1.5s}"
  (crits deal their expected value; ! crits every hit of the step that can crit, ? none, follow-up attacks included)
  E{0.5s}: how long a cast lasts where the player chooses it: a channel ended early (Smolder E,
  Katarina R), a toggle left on (Karthus E), or a charge held (Sion Q{1s}, Varus Q{0s}); or how long
  the target stays in what it leaves, a zone on the ground or an aura around you (Miss Fortune
  E{2s}, Morgana W{1s}, Nasus R{15s}), by default what a target usually takes of it. R{3}: how
  many of Yuumi R's waves hit; or how many a cast counts of what
  it doesn't fire by itself: the target's projectiles Mel W destroys (1 by default), the attacks
  Jax E dodges or Rammus W takes (0), the axes Draven catches after Q (2), the stones Taliyah W
  knocks the target through (2). Q{id:N} sets one component's hits. wait = 1 second.
  AA:variant, AA{2}: an attack's variant or number, where the champion's attacks have one. Jhin's 4th
  shot is AA:4th (a crit, missing-health damage, then the reload), and each R step one shot of
  Curtain Call, the 4th R:4th ("R R R R:4th"): nothing counts his shots. Xerath's R is a missile a
  step too ("R R R"), each that hits raising the next ones' damage. Graves's AA{2} hits with 2 of
  its 4 pellets. Shaco's AA:behind and E:behind strike from behind (Backstab).
  W:placed, Q:placed: what was placed before the combo, a step for each and nothing cast (Shaco's
  boxes, Heimerdinger's turrets, their beams charged). An ability that upgrades the next one is a
  step of its own: "R Q" for Heimerdinger's Apex Turret, as for Karma's Mantra.
  energize: makes you Energized, so the next attack (or Voltaic's Galvanize) fires your Energized
  items; the game's Energize charges, mostly from moving, aren't simulated.
  unseen: you've been out of the enemies' sight, so the next attack has Umbral Glaive's bonus true
  damage (start.unseen, 0/1, default 0: unseen as the combo starts; Fiddlesticks' passive fear reads
  it too). Your abilities' stealth counts by itself: a second of invisibility or camouflage readies
  it, until 4s after the stealth ends, an attack or a cast ending it as in the game ("R wait{1s} AA"
  for Kha'Zix). A camouflage cast before the fight has begun (no attack yet, no cast at the target,
  no active) is taken as cast ahead of it, faded in and lasting already ("Q AA" for Twitch, "R AA"
  for Rengar); cast in a fight, it takes its time. Leaving a stealth arms Sudden Impact too. Whether
  the enemies see you otherwise (brush, fog of war) isn't simulated: that's the step's to say.
  A number past what the cast allows runs as the nearest it does, with a warning.

Common options: self.hpPercent (your HP in %, for Last Stand etc.), gameTime (minutes; Gathering Storm,
Conditioning), distance (to the target; Arcane Comet, Hexoptics C44, Horizon Focus, and whether what's
around you reaches it: Sunfire Aegis, Unending Despair, Zeke's Convergence, Abyssal Mask, Aftershock),
legend.stacks, darkHarvest.souls, aery.cycle, grasp.charged, firstStrike.active, suddenImpact.armed, energized.ready
(0/1, default 1: Energized as the combo starts), heartsteel.ready, heartsteel.stacks, glory.stacks, rodofages.stacks, yuntal.crit,
deadmans.stacks, luden.targets (enemies the Echoes hit, 0-6, default 1; 0: none), blackfire.targets
(enemies burning with the target, itself included, 1-5), stormsurge.ready (0/1, default 1; 0: on
cooldown as the combo starts), ultimateHunter.stacks (0-5, default 5),
combat.seconds (seconds already in combat when the combo starts, 0-4;
Liandry's, Riftmaker and Haunting Guise ramp, Grasp's charge), stacks from hits just before the
combo (default 0; 2 Kraken stacks proc on the first attack): kraken.stacks (0-2), guinsoo.stacks
(0-6: 4 is full, 6 makes the first attack a Phantom Hit), hullbreaker.stacks (0-4), terminus.stacks
(0-3), shojin.stacks (0-4), blackCleaver.stacks (0-5), bloodletter.stacks (0-4), conqueror.stacks
(0-12), lethalTempo.stacks (0-6), pressTheAttack.stacks (0-3: 2 procs on the first attack, 3 procced
just before), plus champion-specific options listed by "damagesim champion <name>" (e.g. stack counts).`;
