import type { BuffSpec, CCSpec, ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";

// Udyr — patch 16.20.
// Each stance empowers the next two attacks; switching stance replaces those empowered attacks (one
// shared buff id), while timed effects (Claw attack speed / on-hit, the storm) keep running.
// Awakened casts (Q:awakened …) recast a stance that is on cooldown. Monk Training (+AS for the next
// two attacks) follows every cast.
// He has no ultimate (R: notUltimate), but the Awakened casts of Wilding Claw and Wingborne Storm
// trigger Malignance's Hatefog from their damage, and Axiom Arcanist amps Awakened casts: of Wilding
// Claw's only the lightning, not the on-hit damage (wiki, Bridge Between). So the lightning and the
// unleashed storm are ultimate damage (`ultimate`), and nothing else of his is.
// An Awakened cast, of any stance, is the ultimate's cast for the items that casting it sets off
// (`ultimateCast`): Experimental Hexplate, Fiendhunter Bolts, Zeke's Convergence (wiki). R's own isn't.
const awakened = { label: "awakened", ultimateCast: true };
const stanceAttacks = (label: string, duration: string, components: ComponentSpec[], cc?: CCSpec[]): BuffSpec => ({
  id: "stanceAttacks",
  label,
  duration,
  empowerAttacks: { count: 2, components, ...(cc ? { cc } : {}) }, // "next two Attacks" (tooltip)
});

const clawAttacks = stanceAttacks("Wilding Claw", "Q.dv.AttackSpeedDurationBase", [
  { id: "claw", label: "Wilding Claw (max HP)", type: "physical", amount: "Q.calc.MaxHPOnHit1 * target.maxHp" },
]);
const clawAttacksAwakened = stanceAttacks("Wilding Claw (awakened)", "Q.dv.AttackSpeedDurationEmpowered", [
  { id: "claw", label: "Wilding Claw (max HP)", type: "physical", amount: "Q.calc.Q2TotalOnHitHPDamage * target.maxHp" },
]);
// Awakened Claw: the next two attacks (in any stance) each call 6 lightning strikes on an isolated
// target, the first at once and the rest every 0.2s (wiki).
const lightning: BuffSpec = {
  id: "udyrLightning",
  label: "Awakened Wilding Claw",
  duration: "Q.dv.AttackSpeedDurationEmpowered",
  empowerAttacks: {
    count: 2,
    components: [
      {
        id: "lightning",
        label: "Awakened Wilding Claw (lightning)",
        type: "magic",
        amount: "Q.calc.EmpoweredLightningBonus * target.maxHp",
        hits: "Q.dv.Bounces",
        interval: 0.2,
        // Wiki: the lightning strikes are area damage.
        aoe: true,
        ultimate: true,
      },
    ],
  },
};
// Wiki: the empowered attacks apply spell effects.
const mantle = stanceAttacks("Iron Mantle", "W.dv.ShieldDuration", []);
const mantleAttacks: BuffSpec = { ...mantle, empowerAttacks: { ...mantle.empowerAttacks!, spell: true } };
// Stampede: the empowered attack dashes and stuns (per-target cooldown ≥ 4.4s, so one stun per cast).
const stampedeAttacks: BuffSpec = {
  id: "stanceAttacks",
  label: "Blazing Stampede",
  duration: "E.dv.MoveSpeedDuration",
  empowerAttacks: { count: 1, components: [], cc: [{ kind: "immobilize", duration: "E.dv.StunDuration" }] },
};
// The pulse is a damage instance of its own beside the attack (wiki, a bug in the game: effects that
// count separate attacks and abilities, as Electrocute and Eclipse do, count the attack twice).
const stormAttacks = stanceAttacks("Wingborne Storm", "R.dv.BuffDuration", [
  { id: "pulse", label: "Wingborne Storm (pulse)", type: "magic", amount: "R.calc.PulseDamage", aoe: true, sameCast: false },
]);
const monkTraining: BuffSpec = {
  id: "monkTraining",
  label: "Monk Training",
  duration: "P.dv.AttackSpeedDuration",
  stats: { attackSpeed: "P.calc.AttackSpeed" },
  empowerAttacks: { count: 2, components: [] },
};

const clawBuff = (awakened: boolean): BuffSpec => ({
  id: "clawStance",
  label: "Claw Stance",
  duration: awakened ? "dv.AttackSpeedDurationEmpowered" : "dv.AttackSpeedDurationBase",
  stats: { attackSpeed: awakened ? "calc.EmpoweredTotalAS" : "dv.AttackSpeedBase" },
  onHit: [{ id: "clawOnHit", label: "Wilding Claw", type: "physical", amount: "Q.calc.OnHitDamage" }],
});

// Wiki: a Stance can be recast to Awaken it 0.25s after it's entered (the stances are instant casts).
const AWAKEN_AFTER = 0.25;

// Storm: ticks every 0.5s for dv.BuffDuration (wiki); the target is assumed to stay in it.
const STORM_TICKS = "dv.BuffDuration * 2";
const storm: ComponentSpec = {
  id: "storm",
  label: "Wingborne Storm",
  type: "magic",
  amount: "calc.StormDamage / 2",
  hits: STORM_TICKS,
  maxHits: STORM_TICKS,
  interval: 0.5,
  delay: 0.5,
  dot: true,
  aoe: true,
};

const kit: ChampionKit = {
  id: "Udyr",
  status: "curated",
  notes: [
    "Stances empower the next two attacks; casting another stance replaces them (timed effects like Claw attack speed/on-hit and the storm continue). Monk Training: +30% attack speed for the next two attacks after every cast.",
    'Awakened casts: X:awakened (e.g. "Q Q:awakened"). Each stance allows one immediate recast so the awakened cast is not blocked by the stance cooldown; the Awaken cooldown itself is not enforced.',
    "Awakened Claw: the next two attacks each call 6 lightning strikes (0.2s apart) on an isolated target.",
    "Blazing Stampede: the next attack dashes and stuns. Iron Mantle shields/heals only; its two attacks are spell damage as well as basic damage.",
    "Wingborne Storm ticks every 0.5s for 4s; the target is assumed to stay inside for all of it: the step's seconds are how long it does (R{2s}). R is a basic ability (no ultimate haste).",
    "A Wingborne Storm attack's pulse counts as a hit of its own for what counts separate attacks and abilities (Electrocute, Eclipse): a bug in the game the wiki documents.",
    "Ultimate damage, for Malignance's Hatefog and Axiom Arcanist, is Awakened Wilding Claw's lightning and the Awakened storm (wiki); the stances' own damage isn't, Wingborne Storm's included, nor the attacks' on-hit damage and pulse.",
    "What casting the ultimate sets off (Experimental Hexplate, Fiendhunter Bolts, Zeke's Convergence) an Awakened cast does, of any stance (wiki); casting R doesn't.",
  ],
  abilities: {
    Q: {
      noTarget: true,
      recasts: 2,
      recastDelay: AWAKEN_AFTER,
      buff: [clawBuff(false), clawAttacks, monkTraining],
      components: [],
      variants: { awakened: { ...awakened, buff: [clawBuff(true), clawAttacksAwakened, lightning, monkTraining], components: [] } },
    },
    W: {
      noTarget: true,
      recasts: 2,
      recastDelay: AWAKEN_AFTER,
      buff: [mantleAttacks, monkTraining],
      notes: ["Iron Mantle: shield and life steal only."],
      components: [],
      variants: { awakened: { ...awakened, components: [] } },
    },
    E: {
      noTarget: true,
      dash: true,
      recasts: 2,
      recastDelay: AWAKEN_AFTER,
      buff: [stampedeAttacks, monkTraining],
      components: [],
      variants: { awakened: { ...awakened, components: [] } },
    },
    R: {
      notUltimate: true,
      recasts: 2,
      recastDelay: AWAKEN_AFTER,
      // How long the target is within the storm.
      variableDuration: "target",
      buff: [stormAttacks, monkTraining],
      cc: [{ kind: "slow", duration: "seconds" }],
      components: [storm],
      variants: {
        awakened: {
          ...awakened,
          note: "Unleashed storm follows the last attacked enemy and adds % max health damage over its duration.",
          components: [
            { ...storm, ultimate: true },
            {
              id: "blast",
              label: "Wingborne Storm (awakened)",
              type: "magic",
              amount: `calc.PercentHPBlast * target.maxHp / (${STORM_TICKS})`,
              hits: STORM_TICKS,
              maxHits: STORM_TICKS,
              interval: 0.5,
              delay: 0.5,
              dot: true,
              aoe: true,
              ultimate: true,
            },
          ],
        },
      },
    },
  },
};
export default kit;
