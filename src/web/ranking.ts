// The page's side of the ranking worker (ranking.worker.ts): Item value's rankings, simulated off the
// page's thread so typing and dragging stay smooth while they run. One worker, started with the first
// job; each user of it has a lane of its own, whose next job stops the one before. A job's result is
// remembered (useRanking): asked for again, it's there at once.

import { useEffect, useMemo, useRef, useState } from "react";
import type { SearchProgress } from "../engine/analysis.ts";
import { DATA } from "./data.ts";
import type { FromWorker, RankJob, RankResult, ToWorker } from "./ranking-runner.ts";
// The worker's script: a file of its own, which each build of the site names anew.
import workerUrl from "./ranking.worker.ts?worker&url";

export type { ItemRanking, RankJob, RankResult, SetRanking } from "./ranking-runner.ts";

/** How far a run is, when it began and when that was heard (performance.now()), and how far it was
 *  when first heard, and when: its speed is judged from then, the worker's start aside. */
export type RunProgress = SearchProgress & { start: number; at: number; first: { done: number; at: number } };

let worker: Worker | null = null;
/** Each open lane: the job it's waiting on, and what to do with the worker's answers. */
const lanes = new Map<number, { id: () => number; receive: (m: FromWorker) => void }>();
let opened = 0;

function connect(): Worker {
  if (worker) return worker;
  const started = (worker = new Worker(workerUrl, { type: "module" }));
  // The game data first: the worker has none of its own.
  started.postMessage(DATA);
  started.onmessage = (e: MessageEvent<FromWorker>) => lanes.get(e.data.lane)?.receive(e.data);
  // A worker that fails, with an error of its own or its script not loaded (an error without a
  // message), fails every lane's job, those sent since too; the next job starts another.
  started.onerror = async (e) => {
    e.preventDefault();
    started.terminate();
    const error = e.message || (await unloaded());
    worker = null;
    for (const [lane, l] of lanes) l.receive({ lane, id: l.id(), error });
  };
  return started;
}

/**
 * What to say of a worker whose script didn't load. Where the site no longer has the script, the
 * site has been built since the page was: a page the browser brings back from its cache (its tabs
 * restored as it starts, a closed tab reopened, Back) is the old build's, its script with it, and
 * asks the site for the worker's script alone, which the new build has under another name. The page
 * then reloads, as the site has it now and with the builds in its address, and nothing is said.
 */
async function unloaded(): Promise<string> {
  let status: number | null = null;
  try {
    status = (await fetch(workerUrl, { method: "HEAD", cache: "no-store" })).status;
  } catch {
    // The site isn't reached.
  }
  if (status === 404 && firstReload()) {
    location.reload();
    return new Promise(() => {});
  }
  return `Item value couldn't load. ${status == null ? "Check your connection, then reload" : "Reload"} the page.`;
}

/** Whether the page hasn't reloaded for this worker's script before, in this tab: a reload that brings the same page back isn't followed by another. */
function firstReload(): boolean {
  try {
    if (sessionStorage.getItem("damagesim.reloaded") === workerUrl) return false;
    sessionStorage.setItem("damagesim.reloaded", workerUrl);
    return true;
  } catch {
    // Nowhere to remember it: no reload, which could be one of many.
    return false;
  }
}

export interface RankHandlers<J extends RankJob> {
  progress?: (p: SearchProgress) => void;
  result: (r: RankResult<J>) => void;
  error: (message: string) => void;
}

export interface Lane {
  /** Runs a job in place of the lane's last one; `on` hears how far it is, then its result or error. */
  run<J extends RankJob>(job: J, on: RankHandlers<J>): void;
  /** Stops the lane's job, which then never answers. */
  stop(): void;
  /** Stops it, for good. */
  close(): void;
}

export function openLane(): Lane {
  const lane = ++opened;
  let id = 0;
  let on: RankHandlers<any> | null = null;
  lanes.set(lane, {
    id: () => id,
    receive: (m) => {
      // An answer to a job since stopped or replaced.
      if (m.id !== id || !on) return;
      if ("progress" in m) return on.progress?.(m.progress);
      const done = on;
      on = null;
      if ("result" in m) done.result(m.result);
      else done.error(m.error);
    },
  });
  const send = (job: RankJob | null) => connect().postMessage({ lane, id, job } satisfies ToWorker);
  return {
    run(job, handlers) {
      id++;
      on = handlers;
      send(job);
    },
    stop() {
      if (!on) return;
      id++;
      on = null;
      send(null);
    },
    close() {
      this.stop();
      lanes.delete(lane);
    },
  };
}

/** How many results are remembered: the last ones asked for. */
const REMEMBERED = 60;
/** The results had, by their job (its JSON), the last asked for last: a job is its whole scenario and what it ranks, so one asked again has the same. */
const results = new Map<string, RankResult>();

function remember(key: string, result: RankResult) {
  results.delete(key);
  results.set(key, result);
  if (results.size > REMEMBERED) results.delete(results.keys().next().value!);
}

/** A job's answer, a result or an error, with the job it's of. */
type Answer<J extends RankJob> = { key: string; job: J; result?: RankResult<J>; error?: string };

/**
 * A job's result from the worker. A change to the job stops the run under way; the last result stays
 * meanwhile, stale, where it's of a job like the new one (`alike`: any, unless told; not sets for 4
 * items while sets for 2 are searched for), and the new one runs `delay` ms after the job last changed, so
 * a run doesn't start on every keystroke. With no result to stand in there's none meanwhile, and the
 * job runs at once. `since` is when the wait for a result began (performance.now(), null when
 * there's none): the first run since the last result, so a job changed under way doesn't start it
 * again. `progress` is how far the run under way is (searchItemSets' jobs), when it began and how far
 * it was when first heard, kept current without rendering, for a bar drawn each frame.
 *
 * Results are remembered, by any user of this: a job that has run before (Item value back at a count
 * of items, a slot, a build's tab) has its result at once, in the render that asks for it, and isn't
 * run again. Nor are the other jobs a result answers (`also`: a search for sets of 7 items that finds
 * none of more than 6 is the search for 6's too).
 */
export function useRanking<J extends RankJob>(
  job: J | null,
  delay: number,
  { alike = () => true, also }: { alike?: (was: J, now: J) => boolean; also?: (job: J, result: RankResult<J>) => J[] } = {},
) {
  const key = useMemo(() => (job ? JSON.stringify(job) : null), [job]);
  const lane = useRef<Lane | null>(null);
  const [last, setLast] = useState<Answer<J> | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const progress = useRef<RunProgress | null>(null);
  useEffect(() => {
    lane.current = openLane();
    return () => lane.current?.close();
  }, []);
  const had = key != null ? (results.get(key) as RankResult<J> | undefined) : undefined;
  const standIn = last && job && alike(last.job, job) ? last : null;
  const now: Answer<J> | null = job && key != null && had ? { key, job, result: had } : standIn;
  useEffect(() => {
    const l = lane.current!;
    l.stop();
    progress.current = null;
    if (!job || key == null) return setSince(null);
    // One had: the last shown from here on, to stand in for the next.
    if (had) {
      remember(key, had);
      setLast((a) => (a?.key === key && a.result === had ? a : { key, job, result: had }));
      return setSince(null);
    }
    // The last one, shown still: its result, or the error it failed with, which isn't tried again until the job changes.
    if (last?.key === key) return setSince(null);
    const done = (a: Answer<J>) => {
      setSince(null);
      setLast(a);
    };
    const t = setTimeout(
      () => {
        const start = performance.now();
        setSince((s) => s ?? start);
        l.run(job, {
          progress: (p) => {
            const at = performance.now();
            const first = progress.current?.start === start ? progress.current.first : { done: p.done, at };
            progress.current = { ...p, start, at, first };
          },
          result: (result) => {
            for (const same of also?.(job, result) ?? []) remember(JSON.stringify(same), result);
            remember(key, result);
            done({ key, job, result });
          },
          error: (error) => done({ key, job, error }),
        });
      },
      standIn ? delay : 0,
    );
    return () => clearTimeout(t);
  }, [key]);
  return { result: now?.result ?? null, error: now?.error, stale: now?.key !== key, since, progress };
}
