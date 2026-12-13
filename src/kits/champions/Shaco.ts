import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";
import { forceCrit } from "../../engine/effects.ts";

// Shaco — patch 16.20.
// Backstab: which way the target faces isn't simulated, so striking from behind is the step's to say,
// hit by hit: an attack's variant (AA:behind) and Two-Shiv Poison's (E:behind). The attack's bonus
// adds to its damage instance and crits with it (wiki), which a hook does: it reads the variant.
// Boxes and the clone are pets, on the target for the step's seconds.

const CLONE_TIME = 4; // the kit's own: seconds the clone attacks the target, by default
const VANISH = 0.5; // wiki: Shaco vanishes for 0.5s as the clone is made
const CLONE = "shacoClone"; // the buff he has while a clone of the combo's is out

const shiv: ComponentSpec = {
  id: "shiv",
  label: "Two-Shiv Poison",
  type: "magic",
  amount: "target.hpPct < dv.ExecuteHealthThreshold ? calc.TotalExecuteDamage : calc.TotalDamage",
  travel: true,
};

/** A box's shots, the first `delay` after the cast: every 0.5s for 5s once sprung (wiki). */
const box = (delay: ComponentSpec["delay"]): ComponentSpec => ({
  id: "box",
  label: "Jack In The Box",
  type: "magic",
  amount: "calc.STDamage",
  hits: 6,
  maxHits: 10,
  interval: 0.5,
  delay,
  pet: true,
});

// The clone attacks as Shaco does, for R.dv.CloneAADamagePercent of his damage, from its first windup
// after he reappears: basic damage (wiki), so no ability's for items (Liandry's, Voltaic Cyclosword's
// Galvanize). It has copies of his items, whose on-hit effects its attacks apply for the same share,
// with a state of their own (`clone`): as measured in the practice tool. From behind it has the same
// share of Backstab's bonus, in the attack's damage as Shaco's is.
const clone = (behind = false): ComponentSpec => ({
  id: "clone",
  label: "Clone attack",
  type: "physical",
  amount: `(ad${behind ? " + P.calc.BasicAttackDamage" : ""}) * dv.CloneAADamagePercent`,
  hits: `floor(${CLONE_TIME} * as)`,
  maxHits: "floor(dv.CloneLifetime * as)",
  interval: "1 / as",
  delay: `${VANISH} + windup`,
  canCrit: true,
  noProc: true,
  onHit: true,
  onHitEffectiveness: "dv.CloneAADamagePercent",
  clone: true,
  // Each attack of its own, for what counts separate hits.
  sameCast: false,
});

const kit: ChampionKit = {
  id: "Shaco",
  status: "curated",
  notes: [
    "Striking from behind is the step's to say: AA:behind for an attack (Backstab's bonus damage, which crits with the attack; out of Deceive the attack critically strikes) and E:behind for Two-Shiv Poison (its Backstab bonus). A plain AA or E strikes from the front.",
    "Two-Shiv Poison passive (attacks slow while E is off cooldown) is not modeled.",
  ],
  attack: {
    variants: {
      behind: { label: "behind", note: "Backstab: bonus damage that crits with the attack. Out of Deceive, the attack critically strikes." },
    },
  },
  hooks: {
    preAttack(sim, atk) {
      if (atk.variant !== "behind") return;
      // Backstab's bonus adds to the attack's damage instance and takes its crit (wiki): basic damage.
      atk.extra.push({
        source: "P",
        sourceLabel: sim.champ.passive.name,
        label: "Backstab",
        type: "physical",
        amount: sim.evalExpr("P.calc.BasicAttackDamage", { slot: "P" }),
        castId: atk.castId,
        critMultiplier: atk.critMultiplier,
        flags: { kind: "ability", slot: "P", ability: false, onHit: true, basic: true, empowered: true },
      });
      // Deceive's attack from behind crits for Q.calc.QCritDamageMod, or full crit damage if a crit
      // was rolled (wiki).
      if (atk.extra.some((x) => x.source === "Q" && x.label === "Deceive"))
        forceCrit(atk, sim.evalExpr("Q.calc.QCritDamageMod", { slot: "Q" }) / atk.critMultiplier, 1);
    },
    onCast(sim, cast) {
      if (cast.slot !== "R") return;
      // A clone dies once, and a clone made is on the target for the step's seconds: R:dies, cast
      // while it's out, is its death as they end.
      if (cast.variant === "dies") sim.removeBuff(CLONE);
      else sim.setCounter("shacoCloneUntil", sim.time + (cast.castTime ?? 0) + (cast.seconds ?? 0));
    },
  },
  abilities: {
    Q: {
      dash: true,
      noTarget: true,
      // Wiki: he blinks after a 0.125s delay (PseudoCastTime).
      lockout: "dv.PseudoCastTime",
      // Wiki: invisible from the cast; an attack (as its windup ends) or Two-Shiv Poison breaks it,
      // Jack in the Box and Hallucinate don't.
      stealth: { duration: "dv.StealthDuration", keeps: ["W", "R"], untilLaunch: true },
      notes: [
        'Next attack while invisible deals bonus damage, which crits with it. From behind ("Q AA:behind") it critically strikes for 1 + 60% × (crit damage − 1), or full crit damage if a crit was rolled (expected value).',
      ],
      buff: {
        id: "deceive",
        label: "Deceive",
        duration: "dv.StealthDuration",
        // Wiki: Deceive's bonus adds to the attack's damage instance and is affected by crit modifiers.
        empowerAttacks: { count: 1, components: [{ id: "deceive", label: "Deceive", type: "physical", amount: "Q.calc.TotalDamage", canCrit: true }] },
      },
    },
    W: {
      notes: [
        "Springs once armed (2s), fears, then fires every 0.5s for 5s (wiki); single-target damage per shot. Default 6 shots (~3s of the target staying in range); up to 10, by the step's seconds, from the cast (W{7s} for all of them).",
        "W:placed is a box placed before the combo, armed and hidden: the target springs it at once, and nothing is cast (no cast time, cooldown or Spellblade). A step for each box there: W:placed W:placed W:placed is three firing together.",
      ],
      // How long the target is within the box's range.
      variableDuration: "target",
      cc: [{ kind: "immobilize", duration: "dv.FearDuration" }],
      // Sprung by the target once armed: it arms over 2s (wiki, ArmTime).
      components: [box("dv.ArmTime")],
      variants: {
        placed: {
          label: "placed",
          placed: true,
          note: "A box placed before the combo, armed and hidden: sprung at once, with nothing cast. A step for each box.",
          components: [box(0)],
        },
      },
    },
    E: {
      notes: ["E:behind when it's thrown from behind: Backstab's bonus magic damage, which the low-health increase raises too."],
      cc: [{ kind: "slow", duration: "dv.SlowDurationActive" }],
      components: [shiv],
      variants: {
        behind: {
          label: "behind",
          note: "Backstab: the shiv deals bonus magic damage.",
          components: [
            shiv,
            {
              id: "backstab",
              label: "Two-Shiv Poison (backstab)",
              type: "magic",
              amount: "target.hpPct < dv.ExecuteHealthThreshold ? P.calc.ShivDamageExecute : P.calc.ShivDamage",
              travel: true,
            },
          ],
        },
      },
    },
    R: {
      notes: [
        "The clone attacks the target at Shaco's attack speed for 60% of his attack damage, for 4s by default or the step's seconds (R{10s}, up to its 18), and lives: no explosion. R:behind when it attacks from behind: 60% of Backstab's bonus with each attack.",
        "R:dies is the clone's death beside the target: its explosion and three mini boxes (fear), which fire at it for the step's seconds (R:dies{3s}; 6 single-target shots ≈ 3 boxes × 1s by default, 5s at most). After an R in the combo it's that clone's, as its seconds on the target end, and no cast (R AA AA R:dies; at once if they're over); with no clone out it casts Hallucinate and the clone dies at once.",
        "The clone has copies of Shaco's items: its attacks apply their on-hit effects for the same 60% (no on-attack effects, none of his runes'), each with a state of its own from the cast on: stacks from none, its own Spellblade where his was ready, his Energize. Shaco's stay his. Its attacks count toward Electrocute once a hit of his own has begun it. As measured in the practice tool, like its Backstab.",
        "Not modeled: the clone's Spellblade readied again by the Two-Shiv Poison it feigns when it isn't attacking.",
      ],
      // How long the clone is on the target; for R:dies, how long its boxes fire at it.
      variableDuration: "target",
      // His while a clone is out: for up to its lifetime, or until R:dies.
      buff: { id: CLONE, label: "Hallucinate", duration: "dv.CloneLifetime" },
      components: [clone()],
      variants: {
        behind: { label: "behind", note: "The clone attacks from behind: 60% of Backstab's bonus with each attack.", components: [clone(true)] },
        dies: {
          label: "dies",
          note: "The clone's death beside the target: its explosion and mini boxes, which fire for the step's seconds. The death of the clone an R before it made, as its time on the target ends; else Hallucinate cast, the clone dying at once.",
          // No cast while a clone is out, and then as its seconds on the target end.
          placed: `buff.${CLONE}`,
          wait: "max(0, stacks.shacoCloneUntil - time)",
          buff: [],
          // The boxes fear as they're dropped.
          cc: [{ kind: "immobilize", duration: "dv.BoxFearDuration" }],
          components: [
            { id: "explosion", label: "Clone explosion", type: "magic", amount: "calc.ExplosionTotalDamage", aoe: true, pet: true },
            // Three of them, each firing every 0.5s for 5s as a Jack in the Box does (wiki), from a moment after.
            {
              id: "boxes",
              label: "Mini Jack in the Box",
              type: "magic",
              amount: "calc.STDamage",
              hits: 6,
              maxHits: 30,
              interval: 0.5 / 3,
              delay: 0.1,
              pet: true,
            },
          ],
        },
      },
    },
  },
};
export default kit;
