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
          title="DPS is the damage over the duration, or over a second where that's shorter. All the damage is counted either way: unchecked, the duration counts to the last of it landing (a burn's last tick, a hit on its way)."
        >
          “Duration” counts to the last cast
          <input type="checkbox" checked={st.castDuration} onChange={(e) => upd({ castDuration: e.target.checked })} />
        </label>
        {/* Burns and bleeds finish unless it's checked: the setting, finishDots, is that they do */}
        <label className="row small" style={{ justifyContent: "space-between" }}>
          Stop burns and bleeds when the combo ends
          <input type="checkbox" checked={!st.finishDots} onChange={(e) => upd({ finishDots: !e.target.checked })} />
        </label>
        <label className="row small" style={{ justifyContent: "space-between" }}>
          Executes kill below their health line
          <input type="checkbox" checked={st.executes} onChange={(e) => upd({ executes: e.target.checked })} />
        </label>
        <label className="row small" style={{ justifyContent: "space-between" }}>
          Tier 3 boots (mid lane quest)
          <input type="checkbox" checked={st.questBoots} onChange={(e) => setQuestBoots(e.target.checked)} />
        </label>
        <label className="row small" style={{ justifyContent: "space-between" }}>
          Components in Item value
          <input type="checkbox" checked={st.components} onChange={(e) => upd({ components: e.target.checked })} />
        </label>
        {/* Checked, an item ranked is ranked with its active cast, in the combo or not: unchecked, as it starts, only by the combo's own step for it */}
        <label
          className="row small"
          style={{ justifyContent: "space-between" }}
          title="Checked, an item is ranked with its active cast (Hextech Gunblade's Lightning Bolt), before the step of the combo where it adds the most, and bought from Item value its step goes there. Unchecked, an active counts only where the combo has its step."
        >
          Actives cast in Item value
          <input type="checkbox" checked={st.actives} onChange={(e) => upd({ actives: e.target.checked })} />
        </label>
      </div>
    </Card>
  );
}
