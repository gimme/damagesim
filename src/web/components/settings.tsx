// The Settings card.

import { useId, useRef } from "react";
import { Card, ResetButton } from "./common.tsx";
import { RESET_STATE, type Set, type UIState } from "../state.ts";

/**
 * A setting: what it says, its reset while it's not as the page starts with it (`dflt`), and its
 * checkbox. The whole row but the reset is the checkbox's.
 */
function Setting({
  label,
  title,
  checked,
  dflt,
  onChange,
}: {
  label: string;
  title: string;
  checked: boolean;
  dflt: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  return (
    <div className="row small setting" title={title}>
      <label htmlFor={id}>{label}</label>
      {checked !== dflt && <ResetButton label={label} to={dflt ? "on" : "off"} onReset={() => onChange(dflt)} field={box} />}
      <input ref={box} id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </div>
  );
}

/** `setQuestBoots` turns the tier 3 boots on or off for every build, its boots with it (Tabs). */
export function SettingsPanel({ state, set, setQuestBoots }: { state: UIState; set: Set; setQuestBoots: (on: boolean) => void }) {
  const st = state.settings;
  const dflt = RESET_STATE.settings;
  const upd = (p: Partial<UIState["settings"]>) => set((s) => ({ ...s, settings: { ...s.settings, ...p } }));
  return (
    <Card title="Settings">
      <div className="stack">
        {/* What the Duration shown is, and so what DPS is over, wherever they are: the Result card, the builds compared, Item value */}
        <Setting
          label="“Duration” counts to the last cast"
          title="When checked, the “duration” ends at the combo's last action, and damage that lands after it (e.g., a burn's remaining ticks) is counted without adding time. When unchecked, the “duration” runs until the last damage lands."
          checked={st.castDuration}
          dflt={dflt.castDuration}
          onChange={(on) => upd({ castDuration: on })}
        />
        {/* Burns and bleeds finish unless it's checked: the setting, finishDots, is that they do */}
        <Setting
          label="Stop burns and bleeds when the combo ends"
          title="When checked, damage over time (e.g., Ignite's burn) stops when the combo ends, so ticks after that deal nothing; a wait at the end of the combo lets it run longer."
          checked={!st.finishDots}
          dflt={!dflt.finishDots}
          onChange={(on) => upd({ finishDots: !on })}
        />
        <Setting
          label="Executes kill below their health line"
          title="When checked, executes (e.g., The Collector's) automatically kill the target below the threshold (marked on the health bar), adding to the damage."
          checked={st.executes}
          dflt={dflt.executes}
          onChange={(on) => upd({ executes: on })}
        />
        <Setting
          label="Tier 3 boots (mid lane quest)"
          title="When checked, all boots are upgraded to their tier 3 versions."
          checked={st.questBoots}
          dflt={dflt.questBoots}
          onChange={setQuestBoots}
        />
        <Setting
          label="Components in Item value"
          title="When checked, Item value also ranks components (e.g., Serrated Dirk) alongside finished items."
          checked={st.components}
          dflt={dflt.components}
          onChange={(on) => upd({ components: on })}
        />
        {/* Checked, an item ranked is ranked with its active cast, in the combo or not: unchecked, as it starts, only by the combo's own step for it */}
        <Setting
          label="Actives cast in Item value"
          title="When checked, items are ranked with their actives included (e.g., Hextech Gunblade's Lightning Bolt), automatically placed in the combo where they add the most."
          checked={st.actives}
          dflt={dflt.actives}
          onChange={(on) => upd({ actives: on })}
        />
      </div>
    </Card>
  );
}
