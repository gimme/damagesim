// The Settings card.

import { Card } from "./common.tsx";
import type { Set, UIState } from "../state.ts";

/** `setQuestBoots` turns the tier 3 boots on or off for every build, its boots with it (Tabs). */
export function SettingsPanel({ state, set, setQuestBoots }: { state: UIState; set: Set; setQuestBoots: (on: boolean) => void }) {
  const st = state.settings;
  const upd = (p: Partial<UIState["settings"]>) => set((s) => ({ ...s, settings: { ...s.settings, ...p } }));
  return (
    <Card title="Settings">
      <div className="stack">
        {/* What the Duration shown is, and so what DPS is over, wherever they are: the Result card, the builds compared, Item value */}
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="When checked, the duration ends at the combo's last action, and damage that lands after it (e.g., a burn's remaining ticks) is counted without adding time. When unchecked, the duration runs until the last damage lands. DPS is the damage divided by the duration, or by 1 second if the duration is shorter."
        >
          “Duration” counts to the last cast
          <input type="checkbox" checked={st.castDuration} onChange={(e) => upd({ castDuration: e.target.checked })} />
        </label>
        {/* Burns and bleeds finish unless it's checked: the setting, finishDots, is that they do */}
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="When checked, damage over time (e.g., Ignite's burn) stops when the combo ends, so ticks after that deal nothing; a wait at the end of the combo lets it run longer. When unchecked, burns and bleeds run their full duration."
        >
          Stop burns and bleeds when the combo ends
          <input type="checkbox" checked={!st.finishDots} onChange={(e) => upd({ finishDots: !e.target.checked })} />
        </label>
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="When checked, an execute (e.g., The Collector's) kills the target once their health is below its line, which is marked on the health bar. When unchecked, executes do nothing and no lines are marked."
        >
          Executes kill below their health line
          <input type="checkbox" checked={st.executes} onChange={(e) => upd({ executes: e.target.checked })} />
        </label>
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="When checked, every pair of boots is the tier 3 version the mid lane quest upgrades it to (e.g., Spellslinger's Shoes instead of Sorcerer's Shoes): in your builds, in the shop and in Item value."
        >
          Tier 3 boots (mid lane quest)
          <input type="checkbox" checked={st.questBoots} onChange={(e) => setQuestBoots(e.target.checked)} />
        </label>
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="When checked, Item value also ranks components (e.g., Serrated Dirk) next to finished items when it shows the next item to buy. Sets of several items never include components."
        >
          Components in Item value
          <input type="checkbox" checked={st.components} onChange={(e) => upd({ components: e.target.checked })} />
        </label>
        {/* Checked, an item ranked is ranked with its active cast, in the combo or not: unchecked, as it starts, only by the combo's own step for it */}
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="When checked, items are ranked with their actives included (e.g., Hextech Gunblade's Lightning Bolt), automatically placed in the combo where they add the most."
        >
          Actives cast in Item value
          <input type="checkbox" checked={st.actives} onChange={(e) => upd({ actives: e.target.checked })} />
        </label>
      </div>
    </Card>
  );
}
