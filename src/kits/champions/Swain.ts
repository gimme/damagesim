import type { ChampionKit, ComponentSpec } from "../../engine/kit-types.ts";

// Swain — patch 16.20.
const drain: ComponentSpec = {
  id: "drain",
  label: "Demonic Ascension",
  type: "magic",
  amount: "calc.DamageCalc * dv.TimeBetweenTicks",
  // 6s by default; as long as he drains a champion, the form goes on.
  hits: "6 / dv.TimeBetweenTicks",
  maxHits: "30 / dv.TimeBetweenTicks",
  interval: "dv.TimeBetweenTicks",
  delay: "dv.TimeBetweenTicks",
  dot: true,
  aoe: true,
};

const kit: ChampionKit = {
  id: "Swain",
  status: "curated",
  notes: [
    'Soul Fragments (option "souls") only add max health; their healing is not modeled.',
    "Demonic Ascension lasts as long as Swain drains a champion: 6s by default, or the step's seconds, how long the target stays within it (R{10s}).",
  ],
  options: [{ key: "souls", icon: "P", label: "Soul Fragments collected", default: 10, min: 0, max: 200, step: 1 }],
  buffStacks: { "{0dc6979e}": "opt.souls" },
  stats: ({ opt, evalExpr }) => ({ hp: opt.souls * evalExpr("P.dv.HealthIncrement") }),
  abilities: {
    Q: {
      notes: [
        "All 5 bolts hit by default (point blank); total = first-bolt damage + 25% per extra bolt (max 200%), split evenly among the bolts that hit. Override the hit count for fewer bolts.",
      ],
      components: [
        {
          id: "bolts",
          label: "Death's Hand",
          type: "magic",
          amount: "min(calc.MaxDamage, calc.InitialDamage + calc.ExtraBoltDamage * (hits - 1)) / hits",
          hits: 5,
          maxHits: 5,
          // 5 bolts over 0.264s (wiki): four gaps.
          interval: "0.264 / 4",
          aoe: true,
        },
      ],
    },
    W: {
      cc: [{ kind: "slow", duration: "dv.SlowDuration" }],
      // Explodes 1.5s after it is summoned (wiki).
      components: [{ id: "eye", label: "Vision of Empire", type: "magic", amount: "calc.TotalDamage", aoe: true, delay: 1.5 }],
    },
    E: {
      notes: ["Damage only on the returning wave. The recast pull (no damage) is not modeled."],
      cc: [{ kind: "immobilize", duration: "dv.RootDuration" }],
      // Fired as the cast time starts (wiki: {{Effect at cast time start}}), the wave flies out over its
      // 850 range in 0.585s (1125 accelerating to 1800) and turns there; the returning wave (2800
      // slowing by 2000/s²) hits the target on its way back.
      components: [
        {
          id: "nevermove",
          label: "Nevermove",
          type: "magic",
          amount: "calc.SecondaryDamage",
          aoe: true,
          travel: "0.585 + (2800 - sqrt(2800 * 2800 - 4000 * (castRange - reach))) / 2000 - castTime",
        },
      ],
    },
    R: {
      recasts: 2,
      recastDelay: "dv.DemonflareCastDelay",
      notes: [
        'Drains every TimeBetweenTicks (0.5s) for the step\'s seconds (6 by default). Recast "R:demonflare" (available after 2s) for Demonflare; one Demonflare per cast is modeled.',
        "Demonflare also auto-casts when the form ends if it is off cooldown: R:endflare when it was not recast.",
      ],
      // How long the target is within the drain, which keeps the form going.
      variableDuration: "target",
      components: [drain],
      variants: {
        endflare: {
          label: "endflare",
          note: "Not recast: the form ends in Demonflare by itself.",
          components: [
            drain,
            {
              id: "endFlare",
              label: "Demonflare (end of form)",
              type: "magic",
              amount: "calc.DemonflareDamageTotal",
              aoe: true,
              delay: "seconds",
              travel: "spell['SwainRSoulFlare'].reach / spell['SwainRSoulFlare'].missileSpeed",
            },
          ],
        },
        demonflare: {
          label: "Demonflare",
          castTime: "spell['SwainRSoulFlare'].castTime",
          cc: [{ kind: "slow", duration: "dv.DemonflareSlowDuration" }],
          // The shockwave reaches the target at its speed.
          components: [
            {
              id: "flare",
              label: "Demonflare",
              type: "magic",
              amount: "calc.DemonflareDamageTotal",
              aoe: true,
              travel: "spell['SwainRSoulFlare'].reach / spell['SwainRSoulFlare'].missileSpeed",
            },
          ],
        },
      },
    },
  },
};
export default kit;
