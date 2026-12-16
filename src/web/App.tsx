import { useEffect, useMemo, useRef, useState } from "react";
import { DATA } from "./data.ts";
import { DEMO_STATE, decodePage, encodePage, encodeState, pageTitle, pickChampion, scenarioKey, toScenario, type UIState } from "./state.ts";
import { single, type Page } from "./tabs.ts";
import { simulate, Sim, type SimResult } from "../engine/sim.ts";
import { clampCombo, fitCrit, formatCombo, parseCombo } from "../engine/combo.ts";
import { AttackerPanel } from "./components/attacker.tsx";
import { ItemsPanel } from "./components/items.tsx";
import { RunesPanel } from "./components/runes.tsx";
import { TargetPanel } from "./components/target.tsx";
import { SettingsPanel } from "./components/settings.tsx";
import { ComboBuilder } from "./components/combo.tsx";
import { Details, Summary } from "./components/results.tsx";
import { ItemValueCard } from "./components/item-value.tsx";
import { BuildTabs, useTabs } from "./components/tabs.tsx";

function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark" | null>(() => {
    try {
      return (localStorage.getItem("theme") as "light" | "dark" | null) ?? null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (theme) document.documentElement.setAttribute("data-theme", theme);
    else document.documentElement.removeAttribute("data-theme");
    try {
      if (theme) localStorage.setItem("theme", theme);
      else localStorage.removeItem("theme");
    } catch {
      // storage unavailable
    }
  }, [theme]);
  const dark = theme ? theme === "dark" : typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
  return { dark, toggle: () => setTheme(dark ? "light" : "dark") };
}

// The page's address is its builds' (the champion on screen in the path, the rest in the hash): the
// server serves the app at any path under its own (the dev server, GitHub Pages by its 404.html).
const BASE = import.meta.env.BASE_URL;

/** The page at the page's address: the demo at the app's root, else the one the address holds, or null where it holds none. */
function atAddress(): { state: UIState; page: Page } | null {
  if (!location.pathname.startsWith(BASE)) return null;
  const at = location.pathname.slice(BASE.length) + location.hash;
  return at === "" ? { state: DEMO_STATE, page: single(DEMO_STATE) } : decodePage(DATA, at);
}

/**
 * The combo with its numbers within what `sim`'s build allows (see clampCombo), and crit marks only
 * on steps that can crit (see fitCrit); unchanged, as typed, when it's so already.
 */
function clampShorthand(combo: string, sim: Sim): string {
  try {
    const steps = parseCombo(combo);
    const clamped = clampCombo(steps, (st) => sim.stepSetting(st)).map((st) => fitCrit(st, sim.kit));
    return clamped.some((st, i) => st !== steps[i]) ? formatCombo(clamped) : combo;
  } catch {
    return combo;
  }
}

export function App() {
  const theme = useTheme();
  const [initial, setInitial] = useState(atAddress);
  // On a link that can't be read, one entered in its place with only its hash different reloads
  // nothing: it opens here, if it's a page's.
  useEffect(() => {
    if (initial) return;
    const follow = () => setInitial(atAddress());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [initial]);
  return initial ? <Main initial={initial} theme={theme} /> : <BadLink />;
}

/** The title, a link to the app's first page, and the patch: its number alone where the top bar is short of room. */
const Title = () => (
  <>
    <h1>
      <a href={BASE}>damagesim</a>
    </h1>
    <span className="badge">
      <span className="word">patch </span>
      {DATA.meta.patch}
    </span>
  </>
);

/** The repository: the source, and where an issue with it is reported. */
const REPO = "https://github.com/gimme/damagesim";

/** The top bar's last, at its end: GitHub's mark, a link to the repository. */
const RepoLink = () => (
  <a className="repo-link" href={REPO} aria-label="damagesim on GitHub" title="damagesim on GitHub">
    <svg viewBox="0 0 16 16" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  </a>
);

/** For an address that isn't a page's: it stays in the address bar, to be looked at; the title leads home. */
function BadLink() {
  return (
    <div className="app">
      <header className="topbar">
        <Title />
        <span className="topbar-end">
          <RepoLink />
        </span>
      </header>
      <div className="notice warn bad-link" role="alert">
        <span className="ico">!</span>
        <span>
          This link couldn't be read. It may be cut short, or from another version of damagesim. <a href={BASE}>Start afresh</a>.
        </span>
      </div>
    </div>
  );
}

function Main({ initial, theme }: { initial: { state: UIState; page: Page }; theme: ReturnType<typeof useTheme> }) {
  const [state, setState] = useState(initial.state);
  const tabs = useTabs(state, setState, initial.page);
  const build = tabs.page.builds[tabs.page.active];
  const buildName = tabs.many ? build.name : undefined;

  // The browser tab's title, and a bookmark's: the champion, and the build on screen where it's named.
  const title = pageTitle(DATA, tabs.page);
  useEffect(() => {
    document.title = title;
  }, [title]);

  // The address is a link to the builds, written over as they change (no history entry for each
  // change), with replaceState, which fires no hashchange; a change Back should undo (Reset, a tab
  // closed, another champion) gets an entry of its own.
  const address = useMemo(() => BASE + encodePage(DATA, state, tabs.page), [state, tabs.page]);
  const shown = useRef(address);
  useEffect(() => {
    shown.current = address;
    const push = tabs.push.current;
    tabs.push.current = false;
    if (location.href !== new URL(address, location.href).href) history[push ? "pushState" : "replaceState"](null, "", address);
  });
  // A link entered in the address bar on the page with only its hash different reloads nothing, nor
  // do Back and Forward between two such: its builds load here. An address that isn't a page's
  // goes back to this one's.
  const { load } = tabs;
  useEffect(() => {
    const follow = () => {
      const next = atAddress();
      if (next && BASE + encodePage(DATA, next.state, next.page) !== shown.current) {
        setState(next.state);
        return load(next.page);
      }
      history.replaceState(null, "", shown.current);
    };
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, [load]);

  // The scenario stays as it was, with what's worked out from it, while what it simulates does
  // (scenarioKey): items moved between slots, a space typed in the combo.
  const next = toScenario(DATA, state);
  const scenario = useMemo(() => next, [scenarioKey(next)]);
  const { result, sim, combo, error } = useMemo(() => {
    try {
      const sim = new Sim(DATA, { ...scenario, combo: [] });
      const combo = clampShorthand(scenario.combo as string, sim);
      return { result: simulate(DATA, { ...scenario, combo }) as SimResult, sim, combo, error: null as string | null };
    } catch (e) {
      return { result: null, sim: null, combo: scenario.combo as string, error: (e as Error).message };
    }
  }, [scenario]);
  // A number set in the combo that the build no longer allows (5 shots after Xerath's R rank drops)
  // becomes what is simulated, and a crit mark on a step that can't crit goes. A combo typed since
  // with the same steps is left as typed.
  useEffect(() => {
    if (combo !== scenario.combo) setState((s) => ({ ...s, combo }));
  }, [combo, scenario.combo]);

  // Each champion's page from the picker: a fresh build of theirs with what this page shares (see
  // pickChampion), a link to it for the browser, and opened here on a click. A link is made as the
  // picker shows it, once for the state.
  const championPage = (id: string) => pickChampion(DATA, state, id);
  const links = useMemo(() => new Map<string, string>(), [state]);
  const linkTo = (id: string) => {
    let link = links.get(id);
    if (link === undefined) links.set(id, (link = BASE + encodeState(DATA, championPage(id))));
    return link;
  };

  return (
    <div className="app">
      <header className="topbar">
        <Title />
        <BuildTabs tabs={tabs} />
        <span className="topbar-end">
          <button
            className="btn small"
            title={`Reset ${DATA.champions[state.champion].name}: a fresh page, one build with no items, runes or combo (Back undoes it)`}
            onClick={tabs.reset}
          >
            Reset
          </button>
          <button className="btn small" onClick={theme.toggle} aria-label="Toggle dark mode">
            {theme.dark ? "☀" : "☾"}
          </button>
          <RepoLink />
        </span>
      </header>
      <div className="layout">
        <div>
          <AttackerPanel state={state} set={setState} sim={sim} pick={(id) => tabs.pick(championPage(id))} linkTo={linkTo} />
          {/* A build's items and runes come and go with it: Items' undo and the order of the runes picked start afresh with each */}
          <ItemsPanel key={`items ${state.champion}#${build.id}`} state={state} set={setState} gold={result?.gold ?? 0} sim={sim} buildName={buildName} />
          <RunesPanel key={`runes ${state.champion}#${build.id}`} state={state} set={setState} sim={sim} buildName={buildName} />
          <TargetPanel state={state} set={setState} resolved={result?.target} />
          <SettingsPanel state={state} set={setState} setQuestBoots={tabs.setQuestBoots} />
        </div>
        <div style={{ minWidth: 0 }}>
          <ComboBuilder
            state={state}
            set={setState}
            sim={sim}
            result={result}
            builds={tabs.many ? { name: build.name, own: tabs.page.ownCombos, setOwn: tabs.setOwnCombos } : undefined}
          />
          {error && <div className="notice warn">{error}</div>}
          {result && (
            <>
              <Summary r={result} tabs={tabs} state={state} />
              <ItemValueCard state={state} set={setState} scenario={scenario} sim={sim} />
              <Details r={result} scenario={scenario} sim={sim} />
            </>
          )}
          <p className="muted small">Numbers come from the patch {DATA.meta.patch} game files.</p>
          <p className="muted small">
            damagesim isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or
            managing League of Legends. League of Legends and Riot Games are trademarks or registered trademarks of Riot Games, Inc.
          </p>
        </div>
      </div>
    </div>
  );
}
