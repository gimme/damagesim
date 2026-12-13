import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";
import type { Sim } from "../../engine/sim.ts";

// Heimerdinger — patch 16.20.
// Turrets are pets (Q), on the target for the step's seconds. UPGRADE!!! (R) is a step of its own:
// it upgrades the next Q, W or E, cast as its `upgraded` variant while the buff lasts ("R Q"), whose
// numbers are R's (R.calc.…). The upgraded abilities' damage is ultimate damage (wiki: Malignance and
// Axiom Arcanist list them); their cooldowns are their basic abilities'.
// Hook: each turret's beam charge. It fills by itself, by rockets and a grenade hitting, and for the
// Apex Turret by its own attacks; at 100% the turret fires its beam, which shows under a name of its
// own, "<the turret's ability> (beam)", so that it can be told from the turret's shots, and takes no
// charge while it does.

const TURRET_AS = 1.75; // wiki: H-28G turret attack speed (not in the data)
const APEX_AS = 1.05; // wiki: H-28Q Apex turret attack speed
const APEX_DURATION = 8; // tooltip: "Place an upgraded Turret for 8 seconds"
const APEX_CHARGE = 0.125; // wiki: the Apex turret's beam generates 12.5% charge per second…
const SHOT_CHARGE = 0.2; // …and 20% per basic attack
const ROCKET_CHARGE = 0.2; // tooltip: "Turrets gain 20% charge per rocket that hits a champion"
const BEAM_WINDUP = 0.25; // wiki: "after a short wind-up" (no number: about a cast time)
// Measured in the practice tool: once full, a turret shows as fully charged for 43 frames (at 60 a
// second) as it fires its beam, and nothing charges it meanwhile. The Apex Turret's are taken to be as many.
const BEAM_PAUSE = 43 / 60;
const TURRET_TIME = 5; // the kit's own: seconds a turret shoots the target by default
const TURRET_MOST = 30; // a bound: the most a step can ask for
const UPGRADE = "heimerR";
const APEX_SHOT = "Apex Turret shot";

/** A turret's shots, the first `delay` after it's placed (a guess for one just placed: it isn't in the data). */
const shots = (delay: number): ComponentSpec => ({
  id: "turret",
  label: "Turret shot",
  type: "magic",
  amount: "calc.Damage",
  hits: `floor(${TURRET_TIME} * ${TURRET_AS})`,
  maxHits: `floor(${TURRET_MOST} * ${TURRET_AS})`,
  interval: 1 / TURRET_AS,
  delay,
  pet: true,
});

interface Turret {
  apex: boolean;
  /** The cast that placed it, whose hits its shots are, and the name its beams show under. */
  castId: number;
  beam: string;
  /** While the target is in its range. */
  from: number;
  until: number;
  /** Its beam's charge (0 to 1) as of `at`, which is ahead while it fires its beam: it charges again from then. */
  charge: number;
  at: number;
  /** The cast whose rockets fired its beam last: the rest of them give it nothing. */
  firedBy?: number;
  /** Its latest timer: an older one does nothing. */
  timer: number;
}
const turretsOf = new WeakMap<Sim, Turret[]>();

/**
 * Charge a turret's beam by `add`, on top of what it has gathered by itself since. At 100% it fires,
 * the target being in its range, and starts over once it has (BEAM_PAUSE), taking no charge until
 * then; else it's full by itself at some point, and fires then. `rockets` is the cast of the rocket
 * charging it: once a cast's rockets have fired the beam, the rest of them give nothing. Those of
 * Rocket Swarm come within the pause in game, as measured (its last wave rarely after it, which
 * isn't modeled), while here they come for longer than it lasts, their times being the kit's own.
 */
function charge(sim: Sim, t: Turret, add: number, rockets?: number) {
  if (sim.time < t.from - 1e-9 || sim.time > t.until + 1e-9 || sim.time < t.at - 1e-9) return;
  if (rockets !== undefined && rockets === t.firedBy) return;
  // By itself: the Apex turret's rate is the wiki's; the turret's is a full charge per Q.calc.BeamCooldown
  // (90s, the wiki's 1.1% a second, and faster with ability haste).
  const rate = t.apex ? APEX_CHARGE : 1 / sim.evalExpr("Q.calc.BeamCooldown", { slot: "Q" });
  t.charge = Math.min(1, t.charge + rate * (sim.time - t.at) + add);
  t.at = sim.time;
  if (t.charge >= 1 - 1e-9) {
    t.charge = 0;
    t.at = sim.time + BEAM_PAUSE;
    if (rockets !== undefined) t.firedBy = rockets;
    sim.schedule(BEAM_WINDUP, () =>
      sim.deal({
        source: "Q",
        sourceLabel: t.beam,
        label: t.beam,
        type: "magic",
        amount: sim.evalExpr(t.apex ? "R.calc.QUltDamageBeam" : "Q.calc.DamageBeam", { slot: "Q" }),
        flags: { kind: "ability", slot: "Q", ability: true, aoe: true, pet: true, ...(t.apex ? { ultimate: true } : {}) },
      }),
    );
  }
  const timer = ++t.timer;
  const full = t.at + (1 - t.charge) / rate;
  if (full <= t.until) sim.scheduleAt(full, () => timer === t.timer && charge(sim, t, 0));
}

const kit: ChampionKit = {
  id: "Heimerdinger",
  status: "curated",
  notes: [
    'Each Q places one turret that shoots the target (1.75 attacks/s) for 5s by default, or the step\'s seconds, how long the target stays in its range (Q{10s}). Up to 3 turrets ("Q Q Q").',
    "Q:placed is a turret placed before the combo: nothing is cast (no cast time, Turret Kit or Spellblade), it shoots at once and its beam is charged, so it fires it first. A step for each turret there: Q:placed Q:placed Q:placed.",
    "Turret beams: a turret fires its beam at 100% charge. A new turret has none; it fills by itself in Q.calc.BeamCooldown s (90, less with ability haste), by 20% per Micro-Rocket that hits (all 5 = one beam) and at once when Electron Storm Grenade hits. The Apex Turret gains 12.5% a second and 20% per attack of its own. A turret firing its beam takes no charge for 0.72s (43 frames, measured in the practice tool), so what lands within that of a beam is lost on it: W and E right after each other are one beam from each turret, and two with a wait between them (E wait{0.7s} W); a placed turret, firing at once, takes nothing from a W or E cast right away (Q:placed wait{0.3s} E). The upgraded abilities charge turrets as the basic ones do (measured): Rocket Swarm 20% a rocket, Lightning Grenade at once, with each bounce that hits. Rocket Swarm is one beam from a turret and not four, the rest of its rockets coming as the turret fires (the last wave rarely after that, which isn't modeled), and Lightning Grenade hits once here (where its first and third bounce both hit, they're two beams). A beam shows under its turret's name with (beam).",
    "Micro-Rockets and Rocket Swarm: every rocket hits by default (point blank); the step's count is how many do (W{3}: the first at full damage, the rest reduced).",
    'UPGRADE!!! is its own step and upgrades the next Q, W or E: "R Q" places the Apex Turret (no Turret Kit needed), "R W" fires Hextech Rocket Swarm (4 waves of 5 rockets: first full, next 4 reduced, the rest halved), "R E" throws the Lightning Grenade (a champion is damaged once). Their damage is ultimate damage; R\'s cooldown starts with the upgraded cast.',
  ],
  abilities: {
    Q: {
      // How long the target is in the turret's range.
      variableDuration: "target",
      // Turret kits are ammo charges in the data (3 charges, recharge from the spell data).
      components: [shots(0.5)],
      variants: {
        placed: {
          label: "placed",
          placed: true,
          note: "A turret placed before the combo: nothing is cast, it shoots at once and fires its charged beam first. A step for each turret.",
          components: [shots(0)],
        },
        upgraded: {
          label: "upgraded",
          name: "H-28Q Apex Turret",
          icon: "HeimerdingerQUlt",
          when: `buff.${UPGRADE}`,
          // It doesn't count towards his turrets (tooltip) nor take a Turret Kit (the wiki's patch
          // history, V3.13: "nor consume a charge").
          noCharge: true,
          note: "H-28Q Apex Turret: shoots the target for 5 of its 8s by default, or the step's seconds (Q{8s} after R); its beam charges by time and by its attacks.",
          components: [
            {
              id: "apex",
              label: APEX_SHOT,
              type: "magic",
              amount: "R.calc.QUltDamage",
              hits: `floor(${TURRET_TIME} * ${APEX_AS})`,
              maxHits: `floor(${APEX_DURATION} * ${APEX_AS})`,
              interval: 1 / APEX_AS,
              delay: 0.5,
              aoe: true,
              pet: true,
              ultimate: true,
            },
          ],
        },
      },
    },
    W: {
      // How many of the rockets hit the target.
      variableCount: "rockets",
      // No rocket speed in the data: ~0.3s of flight.
      components: [
        { id: "rocket", label: "Micro-Rocket", type: "magic", amount: "calc.Damage", delay: 0.3 },
        {
          id: "extra",
          label: "Micro-Rocket (extra)",
          type: "magic",
          amount: "calc.ExtraHitDamage",
          hits: "dv.Rockets - 1",
          maxHits: "dv.Rockets - 1",
          interval: 0.05,
          delay: 0.35,
        },
      ],
      variants: {
        upgraded: {
          label: "upgraded",
          name: "Hextech Rocket Swarm",
          icon: "HeimerdingerWUlt",
          when: `buff.${UPGRADE}`,
          note: "Hextech Rocket Swarm: 4 waves of 5 rockets, the first at full damage, the next 4 reduced, the rest halved.",
          components: [
            { id: "rocket", label: "Rocket Swarm", type: "magic", amount: "R.calc.WUltDamage", delay: 0.3, ultimate: true },
            {
              id: "reduced",
              label: "Rocket Swarm (2nd-5th)",
              type: "magic",
              amount: "R.calc['{a8af07ef}']",
              hits: 4,
              maxHits: 4,
              interval: 0.05,
              delay: 0.35,
              ultimate: true,
            },
            {
              id: "halved",
              label: "Rocket Swarm (6th+)",
              type: "magic",
              amount: "R.calc['{f058914b}']",
              hits: 15,
              maxHits: 15,
              interval: 0.1,
              delay: 0.6,
              ultimate: true,
            },
          ],
        },
      },
    },
    E: {
      notes: ["Assumes a center hit (stun)."],
      cc: [
        { kind: "immobilize", duration: "dv.StunDuration" },
        { kind: "slow", duration: "dv.SlowDuration" },
      ],
      components: [{ id: "grenade", label: "Electron Storm Grenade", type: "magic", amount: "calc.Damage", aoe: true, travel: true }],
      variants: {
        upgraded: {
          label: "upgraded",
          name: "CH-3X Lightning Grenade",
          icon: "HeimerdingerEUlt",
          when: `buff.${UPGRADE}`,
          note: "CH-3X Lightning Grenade: bounces 3 times; a champion is damaged once but stunned.",
          // Same range and speed as Electron Storm Grenade (wiki).
          components: [{ id: "grenade", label: "Lightning Grenade", type: "magic", amount: "R.calc.EUltDamage", aoe: true, travel: true, ultimate: true }],
        },
      },
    },
    R: {
      notes: [
        "Upgrades the next Q, W or E, cast after it (R Q, R W, R E); by itself it deals nothing. Instant, and no cast for Spellblade: the upgraded ability's cast is (wiki).",
      ],
      noTarget: true,
      noSpellblade: true,
      // His until he uses it (or toggles it off).
      buff: { id: UPGRADE, label: "UPGRADE!!!", duration: 3600 },
      components: [],
    },
  },
  hooks: {
    onCast(sim: Sim, cast) {
      if (cast.slot === "R") sim.setCounter("heimerR.at", sim.time);
      if (cast.variant === "upgraded") {
        sim.removeBuff(UPGRADE);
        // UPGRADE!!!'s cooldown starts as the upgraded ability is cast (wiki), not as it's toggled on.
        sim.startCooldown("ability:R", sim.cooldownReadyAt("ability:R") - sim.counter("heimerR.at"));
      }
      if (cast.slot !== "Q") return;
      const apex = cast.variant === "upgraded";
      let all = turretsOf.get(sim);
      if (!all) turretsOf.set(sim, (all = []));
      // A turret past his three takes the oldest's place; the Apex Turret isn't one of them.
      const standing = all.filter((t) => !t.apex);
      if (!apex && standing.length >= sim.evalExpr("Q.dv.MaxTurrets", { slot: "Q" })) all.splice(all.indexOf(standing[0]), 1);
      // On the target for the step's seconds, after the cast time; one placed before has its beam charged.
      const from = sim.time + (cast.castTime ?? 0);
      const turret: Turret = {
        apex,
        castId: cast.castId,
        beam: `${apex ? cast.label : sim.spellFor("Q").name} (beam)`,
        from,
        until: from + (cast.seconds ?? 0),
        charge: cast.variant === "placed" ? 1 : 0,
        at: from,
        timer: 0,
      };
      all.push(turret);
      sim.scheduleAt(from, () => charge(sim, turret, 0));
    },
    afterDamage(sim: Sim, inst) {
      const all = turretsOf.get(sim);
      if (!all?.length || inst.fromMark || inst.flags.kind !== "ability") return;
      if (inst.flags.pet) {
        // The Apex Turret's attacks charge its own beam.
        const turret = inst.label === APEX_SHOT && all.find((t) => t.castId === inst.castId);
        if (turret) charge(sim, turret, SHOT_CHARGE);
        return;
      }
      // A grenade's hit charges them in full, a rocket's by 20%: the upgraded ones' too, as measured in
      // the practice tool, where every five of Rocket Swarm's 20 are a full charge and each bounce of
      // the Lightning Grenade that hits is one. Not modeled: the grenade hits once here, where of three
      // bounces on one target the first and the third charge (the second comes as the turret fires).
      const rockets = inst.flags.slot === "W";
      const add = inst.flags.slot === "E" ? 1 : rockets ? ROCKET_CHARGE : 0;
      if (add) for (const t of all) charge(sim, t, add, rockets ? inst.castId : undefined);
    },
  },
};
export default kit;
