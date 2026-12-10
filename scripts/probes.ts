// The combos an item or rune is run through to see what it does (scripts/audit-items.ts) and that it
// finds its values in the patch's data (scripts/check-kits.ts).

import type { TargetSpec } from "../src/engine/sim.ts";

export interface Probe {
  key: string;
  champion: string;
  combo: string;
  target: TargetSpec;
  options?: Record<string, number>;
}

const tank: TargetSpec = { preset: "tank" };

export const PROBES: Probe[] = [
  { key: "melee-aa", champion: "Garen", combo: "AA*8", target: tank },
  { key: "ranged-aa", champion: "Jinx", combo: "AA*8", target: tank },
  { key: "abilities", champion: "Ahri", combo: "E Q W R wait{2s} R", target: tank },
  { key: "mixed-melee", champion: "Jax", combo: "Q AA W AA E AA R AA AA AA", target: tank },
  { key: "mixed-ranged", champion: "Ezreal", combo: "Q AA W AA E AA R AA Q AA", target: tank },
  { key: "sustained", champion: "Jax", combo: "AA*3 wait{3s} Q AA W AA E AA AA AA", target: tank },
  // Recasts wait for cooldowns (haste, cooldown refunds).
  { key: "cooldowns", champion: "Ezreal", combo: "Q AA Q AA Q AA Q", target: tank },
  // Below-half-health target (Dark Harvest, Coup de Grace, Shadowflame…) and attacker (Last Stand).
  { key: "low-hp", champion: "Ahri", combo: "E Q W R AA AA", target: { preset: "squishy", hpPercent: 45 }, options: { "self.hpPercent": 30 } },
  { key: "execute", champion: "Garen", combo: "AA*12", target: { preset: "squishy", hpPercent: 20 } },
];

/** Items for the rune probes (Jack of All Trades counts their stat types). */
export const RUNE_PROBE_ITEMS = ["Sorcerer's Shoes", "Kindlegem"];
