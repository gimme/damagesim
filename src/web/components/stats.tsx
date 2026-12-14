// The Stats tab: the champion's stats as the combo starts, a tile each under the game's icon for it,
// and beside them the target's: its health, and what it takes of physical and of magic damage after
// the champion's penetration.

import type { ReactNode } from "react";
import { statIcon } from "../data.ts";
import { ChampIcon } from "./icons.tsx";
import { TYPE_COLOR, TYPE_LABEL } from "./charts.tsx";
import { resistMultiplier } from "../../engine/damage.ts";
import type { SimResult } from "../../engine/sim.ts";

/** A number with up to `d` decimals, none where they'd be zeros: 79.3, 137, 1,613. */
const num = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : "–");
const pct = (v: number, d = 1) => `${num(v * 100, d)}%`;
/** A change: +8.8%, −2%. */
const signed = (v: number) => `${v < 0 ? "−" : "+"}${pct(Math.abs(v))}`;
/** A part of a stat shown to a decimal, itself to one while it's short: 79.3, 252. */
const part = (v: number) => num(v, Math.abs(v) < 100 ? 1 : 0);

/** The game's icon for a stat: a light mark, drawn on a dark chip so it shows in both themes. */
const StatIcon = ({ name }: { name: string }) => (
  <span className="stat-icon" aria-hidden>
    <img src={statIcon(name)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
  </span>
);

/** A stat's parts, the champion's own and what the build adds to it: "1,503 + 110 bonus". */
const split = (base: string, bonus: string) => (
  <span title="Base + bonus">
    {base} + <span className={bonus === "0" || bonus === "0%" ? undefined : "bonus"}>{bonus} bonus</span>
  </span>
);

/** Two numbers of one stat side by side, as the game's own panel shows penetration: 18 | 30%. One run of
 *  text, spaces about the bar, so the pointer is over text all across it and a copy of it reads so. */
const pair = (a: string, b: string) => (
  <span>
    {a} <span className="sep">|</span> {b}
  </span>
);

interface Tile {
  icon: string;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  /** What the value and its detail show on hover. */
  title?: string;
  /** Whether the champion has any of it: a stat it has none of is dimmed. */
  has: boolean;
}

/** The champion's stats, twelve whatever the champion: full rows of 2, 3 and 4 tiles, those of a row of 4 or 2 belonging together. */
function tiles(s: SimResult["stats"]): Tile[] {
  const flatArmorPen = s.lethality + s.armorPenFlat;
  // The haste of the basic abilities and of the ultimate: one number, or the two where haste of their own sets them apart.
  const [basic, ult] = [s.abilityHaste + s.basicAbilityHaste, s.abilityHaste + s.ultimateHaste];
  const cdr = (haste: number) => `${pct(1 - 100 / (100 + haste), 0)} CDR`;
  const ofBonus = (v: number, resist: string) => (v ? ` · ${pct(v)} of bonus ${resist}` : "");
  return [
    { icon: "scalead", label: "Attack damage", value: num(s.ad), detail: split(part(s.baseAd), part(s.bonusAd)), has: true },
    { icon: "scaleap", label: "Ability power", value: num(s.ap), has: s.ap > 0 },
    {
      icon: "scaleas",
      label: "Attack speed",
      value: s.attackSpeed.toFixed(3),
      detail: <span className={s.bonusAttackSpeed ? "bonus" : undefined}>{pct(s.bonusAttackSpeed)} bonus</span>,
      has: true,
    },
    { icon: "scalecrit", label: "Crit chance", value: pct(s.critChance), detail: `${pct(s.critDamage)} crit damage`, has: s.critChance > 0 },
    {
      icon: "scaleapen",
      label: "Armor pen",
      value: pair(num(flatArmorPen), pct(s.armorPenPercent)),
      detail: `lethality | percent${ofBonus(s.bonusArmorPenPercent, "armor")}`,
      has: flatArmorPen > 0 || s.armorPenPercent > 0 || s.bonusArmorPenPercent > 0,
    },
    {
      icon: "scalempen",
      label: "Magic pen",
      value: pair(num(s.magicPenFlat), pct(s.magicPenPercent)),
      detail: `flat | percent${ofBonus(s.bonusMagicPenPercent, "MR")}`,
      has: s.magicPenFlat > 0 || s.magicPenPercent > 0 || s.bonusMagicPenPercent > 0,
    },
    {
      icon: "scaleah",
      label: "Ability haste",
      value: basic === ult ? num(basic) : pair(num(basic), num(ult)),
      detail: basic !== ult ? "basic | ultimate" : basic ? cdr(basic) : undefined,
      title: basic !== ult ? `${cdr(basic)} | ${cdr(ult)}` : undefined,
      has: basic > 0 || ult > 0,
    },
    {
      icon: "scalerange",
      label: "Attack range",
      value: num(s.range, 0),
      detail: s.bonusRange ? split(num(s.range - s.bonusRange, 0), num(s.bonusRange, 0)) : s.ranged ? "ranged" : "melee",
      has: true,
    },
    { icon: "scalehealth", label: "Health", value: num(s.maxHp, 0), detail: split(num(s.baseHp, 0), num(s.bonusHp, 0)), has: true },
    { icon: "scalearmor", label: "Armor", value: num(s.armor, 0), detail: split(num(s.baseArmor, 0), num(s.bonusArmor, 0)), has: true },
    { icon: "scalemr", label: "Magic resist", value: num(s.mr, 0), detail: split(num(s.baseMr, 0), num(s.bonusMr, 0)), has: true },
    {
      icon: "scalems",
      label: "Move speed",
      value: num(s.moveSpeed, 0),
      detail: split(num(s.moveSpeed - s.bonusMoveSpeed, 0), num(s.bonusMoveSpeed, 0)),
      has: true,
    },
  ];
}

/**
 * What the target takes of a damage type: the share that gets through its resist, a bar beside it, and
 * the resist before and after the champion's penetration. What the penetration adds is the bar's
 * striped end, and under it, by a key of those stripes, how much more damage that is: of 69.7% made 76.1%, +9.1%.
 */
function Taken({
  type,
  icon,
  resist,
  value,
  effective,
  taken,
}: {
  type: "physical" | "magic";
  icon: string;
  resist: string;
  value: number;
  effective: number;
  taken: number;
}) {
  const label = TYPE_LABEL[type].toLowerCase();
  const penetrated = Math.abs(effective - value) >= 0.05;
  // What it would take with no penetration, and how much more damage the penetration makes of it.
  const without = resistMultiplier(value);
  const more = signed(taken / without - 1);
  const share = (v: number) => Math.min(1, Math.max(0, v)) * 100;
  const solid = share(Math.min(without, taken));
  return (
    <div className="stat">
      <dt>
        <StatIcon name={icon} />
        {TYPE_LABEL[type]} damage taken
      </dt>
      <dd>
        <div className="stat-value num">
          {pct(taken)}
          <span className="taken-bar" style={{ color: TYPE_COLOR[type] }} aria-hidden>
            <span style={{ width: `${solid}%` }} />
            {penetrated && <span className="gain" style={{ width: `${share(taken) - solid}%` }} />}
          </span>
        </div>
        <div className="stat-detail num">
          {resist} {num(value, 0)}
          {penetrated && (
            <span title={`With no penetration it would take ${pct(without)} of ${label} damage: yours makes that ${pct(taken)}, ${more} ${label} damage.`}>
              {" → "}
              {part(effective)}{" "}
              <span className="bonus">
                <span className="gain-key" style={{ color: TYPE_COLOR[type] }} aria-hidden />
                {more} damage
              </span>
            </span>
          )}
        </div>
      </dd>
    </div>
  );
}

export function Stats({ r }: { r: SimResult }) {
  const t = r.target;
  return (
    <div className="stats">
      <section className="stats-own" aria-label="Your stats">
        <h3>
          <ChampIcon id={r.champion.id} size="sm" />
          {r.champion.name} <span className="muted">level {r.champion.level}</span>
        </h3>
        <dl className="stat-tiles">
          {tiles(r.stats).map((tile) => (
            <div key={tile.label} className={`stat${tile.has ? "" : " none"}`}>
              <dt>
                <StatIcon name={tile.icon} />
                {tile.label}
              </dt>
              <dd title={tile.title}>
                <div className="stat-value num">{tile.value}</div>
                {tile.detail && <div className="stat-detail num">{tile.detail}</div>}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="stats-target" aria-label="The target's stats">
        <h3>
          Target{" "}
          <span className="muted clip" title={t.label}>
            {t.label}
          </span>
        </h3>
        <dl className="target-tiles">
          <div className="stat">
            <dt>
              <StatIcon name="scalehealth" />
              Health
            </dt>
            <dd>
              <div className="stat-value num">{num(t.maxHp, 0)}</div>
              <div className="stat-detail num">
                {t.startHp < t.maxHp - 0.5 ? (
                  <>
                    starts at <span className="bonus">{num(t.startHp, 0)}</span> ({pct(t.startHp / t.maxHp, 0)})
                  </>
                ) : (
                  split(num(t.maxHp - t.bonusHp, 0), num(t.bonusHp, 0))
                )}
              </div>
            </dd>
          </div>
          <Taken type="physical" icon="scalearmor" resist="Armor" value={t.armor} effective={t.effectiveArmor} taken={t.physicalMultiplier} />
          <Taken type="magic" icon="scalemr" resist="MR" value={t.mr} effective={t.effectiveMr} taken={t.magicMultiplier} />
        </dl>
      </section>
    </div>
  );
}
