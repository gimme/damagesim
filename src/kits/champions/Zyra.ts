import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";

// Zyra — patch 16.20.
// Plants (pets): Deadly Spines grows a Thorn Spitter and Grasping Roots a Vine Lasher when cast near
// a Seed. Each plant attacks every 1.25s (wiki: 0.8 attack speed) for up to PlantDuration seconds.
// A plant that is not the first to attack the target deals 50% damage (wiki): the plant grown while
// the other kind is already alive uses the halved component (hit counts are evaluated on cast).
// Stranglethorns enrages plants: +PlantDamageBonus% damage while its buff lasts.
const PLANT_DAMAGE = "P.calc.PlantDamage * (1 + (buff.zyraR ? R.dv.PlantDamageBonus / 100 : 0))";

function plant(id: string, label: string, otherBuff: string): ComponentSpec[] {
  const common = { type: "magic" as const, interval: 1.25, delay: 0.75, aoe: true, pet: true, condition: "cast near a Seed" };
  // 4 attacks by default, of the 7 a plant has time for.
  const attacks = (first: boolean) => ({
    hits: `buff.${otherBuff} ? ${first ? 0 : 4} : ${first ? 4 : 0}`,
    maxHits: `buff.${otherBuff} ? ${first ? 0 : 7} : ${first ? 7 : 0}`,
  });
  return [
    { id, label, amount: PLANT_DAMAGE, ...attacks(true), ...common },
    { id: `${id}Half`, label: `${label} (second plant)`, amount: `${PLANT_DAMAGE} * 0.5`, ...attacks(false), ...common },
  ];
}

const kit: ChampionKit = {
  id: "Zyra",
  status: "curated",
  notes: [
    "Q and E are assumed to be cast near a Seed (passive seeds or W), each growing one plant that attacks 4 times by default, or for the step's seconds, how long the target stays in its range (Q{8.25s} for all 7; Q{0.63s} or E{0s}, before its first attack, for a cast away from any Seed).",
    "When both plant kinds are alive, the later one deals 50% damage. Stranglethorns enrages plants (+50% damage) for 10s (wiki); plant duration reset is not modeled.",
  ],
  abilities: {
    Q: {
      // How long the target is in the plant's range.
      variableDuration: "target",
      buff: { id: "zyraSpitter", label: "Thorn Spitter", duration: "P.dv.PlantDuration" },
      // Wiki: the spines appear after a 0.625s delay.
      components: [
        { id: "spines", label: "Deadly Spines", type: "magic", amount: "calc.InitialDamage", aoe: true, delay: 0.625 },
        ...plant("spitter", "Thorn Spitter", "zyraLasher"),
      ],
    },
    W: { noTarget: true, notes: ["Plants a Seed; no damage."], components: [] },
    E: {
      // Wiki: locked out of actions for 0.15s after the 0.25s cast time.
      lockout: 0.4,
      // How long the target is in the plant's range.
      variableDuration: "target",
      cc: [{ kind: "immobilize", duration: "dv.RootDuration" }],
      buff: { id: "zyraLasher", label: "Vine Lasher", duration: "P.dv.PlantDuration" },
      components: [
        { id: "roots", label: "Grasping Roots", type: "magic", amount: "calc.TotalDamage", aoe: true, travel: true },
        ...plant("lasher", "Vine Lasher", "zyraSpitter"),
      ],
    },
    R: {
      // "After 2 seconds, the vines snap upwards" (tooltip text).
      cc: [{ kind: "immobilize", duration: "dv.KnockupDuration", delay: 2 }],
      buff: { id: "zyraR", label: "Stranglethorns (enraged plants)", duration: 10 },
      // Damage as the thicket expands; how long that takes isn't documented: ~0.5s.
      components: [{ id: "thicket", label: "Stranglethorns", type: "magic", amount: "calc.TotalDamage", aoe: true, delay: 0.5 }],
    },
  },
};
export default kit;
