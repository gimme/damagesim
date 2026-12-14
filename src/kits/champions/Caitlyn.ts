import type { BuffSpec, ChampionKit, ComponentSpec, Expr } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";

// Caitlyn — patch 16.24.
// Headshot: each attack is a stack, two in brush, and at P.dv.AttacksPerHeadshot (5) stacks her next
// attack is a Headshot that uses them all (wiki: "At 5 stacks… her next basic attack consumes all
// stacks"), every 6th attack (practice tool). The step says which (AA:headshot): nothing counts the
// stacks, which brush and what came before the combo would say. Its bonus damage is added after the
// attack's crit roll (wiki): only the attack's part crits, and it's one hit with it.
const headshot: ComponentSpec = { id: "headshot", label: "Headshot", type: "physical", amount: "P.calc.HeadShotBonusDamage" };
const HEADSHOT = "headshot";
// A target springing a trap or netted gives her a Headshot of its own, within 1.8s (wiki), that
// neither uses nor adds stacks, an attack firing one Headshot: with stacks ready, a trap and a net,
// her next three are Headshots, the trap's first (practice tool: 466, 247, 247). The trap's deals
// Yordle Snap Trap's extra damage; the net's doesn't, the target trapped or not (practice tool).
// It's a basic attack's damage, not the ability's (wiki: spell effects "Basic").
const HEADSHOT_WINDOW = 1.8;
const abilityHeadshot = (id: string, label: string, amount: Expr, duration: Expr): BuffSpec => ({
  id,
  label,
  duration,
  empowerAttacks: { count: 1, group: HEADSHOT, components: [{ ...headshot, label, amount, noProc: true }] },
});
// A trapped target can't spring another trap for 3s (wiki).
const TRAP_IMMUNITY = 3;

/**
 * Her target springing a trap or netted while her attack is on cooldown refunds part of it (wiki;
 * practice tool: it comes sooner, not at once). How much is the wiki's estimate, pending a test: half
 * her attack timer, or more where that lets her next attack start 0.5s after her last one's windup.
 */
function refundAttack(sim: Sim) {
  const ready = sim.attackReadyAt;
  if (ready <= sim.time) return;
  const { period, windup } = sim.attackTiming();
  const windupEnd = ready - period + windup;
  sim.attackReadyAt = Math.max(sim.time, Math.min(ready - period / 2, windupEnd + 0.5));
}

const kit: ChampionKit = {
  id: "Caitlyn",
  status: "curated",
  notes: [
    "Headshot: the passive's is the step's, AA:headshot (every 6th attack: at P.dv.AttacksPerHeadshot stacks, two an attack in brush, her next). Nothing counts her stacks: a plain AA is one of the others. The bonus damage does not crit; its crit-chance scaling is in the formula.",
    "W places a trap; W:snap is the target springing one (placed in the combo, where it arms 1s after its cast, or before it): the root, and a Headshot of the trap's. The net (E) hitting gives one too. Each is the next attack's within 1.8s, an attack firing one Headshot, the first given first; AA:headshot, the passive's, takes neither. The trap's deals Yordle Snap Trap's extra damage, the net's doesn't. Either refunds part of her attack timer: the wiki's estimate, half of it, or enough for her next attack to start 0.5s after the last one's windup.",
    "Piltover Peacemaker fires as its cast time ends. A single target is the first one hit and takes the full damage (the reduced secondary damage only hits others). Not modeled: its hit cancelling an attack winding up as it lands (a bug, wiki and practice tool), and the slight delay, not always the same, before her next attack after it.",
  ],
  attack: {
    variants: {
      [HEADSHOT]: {
        label: "headshot",
        note: "The passive's Headshot, every 6th attack (in brush, the 3rd): the attack at 5 stacks, which uses them. Not a trap's or the net's, which the next attack takes.",
        empower: { components: [headshot], group: HEADSHOT },
      },
    },
  },
  hooks: {
    onCast(sim, cast) {
      if (cast.slot !== "W" || cast.variant !== "snap") return;
      const snaps = sim.counter("caitlyn.snaps");
      const last = sim.counter("caitlyn.snappedAt");
      if (snaps > 0 && sim.time - last < TRAP_IMMUNITY - 1e-9)
        sim.warn(`A target that sprang a trap can't spring another for ${TRAP_IMMUNITY}s: W:snap ${(sim.time - last).toFixed(2)}s after the last`);
      sim.setCounter("caitlyn.snaps", snaps + 1);
      sim.setCounter("caitlyn.snappedAt", sim.time);
      refundAttack(sim);
    },
    afterDamage(sim, inst) {
      if (inst.source === "E" && inst.label === "90 Caliber Net") refundAttack(sim);
    },
  },
  abilities: {
    Q: {
      // Fired as the cast time ends (practice tool: she's held in the animation until it fires, then
      // free; the wiki's {{Effect at cast time start}} isn't so).
      components: [{ id: "peacemaker", label: "Piltover Peacemaker", type: "physical", amount: "calc.InitialDamage", aoe: true, travel: true }],
    },
    W: {
      notes: ["W places a trap, and W:snap is the target springing it: the sim doesn't tell when it does."],
      components: [],
      variants: {
        snap: {
          label: "snap",
          placed: true,
          note: "The target springs a trap, placed in the combo (it arms 1s after its cast) or before it: rooted, and a Headshot of the trap's for the next attack within 1.8s. No cast.",
          cc: [{ kind: "immobilize", duration: "dv.RootDuration" }],
          buff: abilityHeadshot("caitTrap", "Headshot (trap)", "P.calc.HeadShotBonusDamage + W.calc.HeadShotBonusDamage", HEADSHOT_WINDOW),
          components: [],
        },
      },
    },
    E: {
      dash: true,
      // Wiki: recoils 390 units at 1000 speed after the cast time; she can cast her abilities during
      // the recoil, and an attack waits for it to end.
      attackLockout: "castTime + 390 / 1000",
      cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
      // From the cast: the net's flight, then the 1.8s.
      buff: abilityHeadshot("caitNet", "Headshot (net)", "P.calc.HeadShotBonusDamage", `castTime + reach / missileSpeed + ${HEADSHOT_WINDOW}`),
      components: [{ id: "net", label: "90 Caliber Net", type: "magic", amount: "calc.NetDamage", travel: true }],
    },
    R: {
      castTime: 1.375, // 0.375s cast + 1s channel (wiki)
      components: [{ id: "ace", label: "Ace in the Hole", type: "physical", amount: "calc.RTotalDamage", travel: true }],
    },
  },
};
export default kit;
