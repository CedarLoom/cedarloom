import { neverRan, type WatcherRuns, watcherSilent, type WorkMode } from '@cedarloom/core';
import { type Answered, dataOf } from './load.tsx';
import type { Tone } from './top-chip.tsx';

/** The watcher's state as the top bar names it. */
export type WatcherLight =
  | 'running'
  | 'starting'
  | 'watching'
  | 'failing'
  | 'stale'
  | 'unstarted'
  | 'stopped'
  | 'crashed'
  | 'missing'
  | 'unread'
  | 'offline';

/** The tone each light's chip repeats it in: unstarted, stopped and starting are neutral, only a fault is red. */
export const TONE: Record<WatcherLight, Tone> = {
  running: 'ok',
  starting: 'neutral',
  watching: 'warn',
  failing: 'warn',
  stale: 'warn',
  unstarted: 'neutral',
  stopped: 'neutral',
  crashed: 'bad',
  missing: 'bad',
  unread: 'bad',
  offline: 'bad',
};

/** The state the chip names in plain words. */
export type ChipState = 'working' | 'waiting' | 'paused' | 'unstarted' | 'stopped' | 'look';

const CHIP: Record<WatcherLight, ChipState> = {
  running: 'waiting',
  starting: 'waiting',
  watching: 'paused',
  failing: 'look',
  stale: 'look',
  unstarted: 'unstarted',
  stopped: 'stopped',
  crashed: 'look',
  missing: 'look',
  unread: 'look',
  offline: 'look',
};

/** The chip's state for a light while `workers` run: a running watcher works while one does, else it waits. */
export const chipState = (light: WatcherLight, workers: number): ChipState =>
  CHIP[light] === 'waiting' && workers > 0 ? 'working' : CHIP[light];

/** What the light reads beside the runs: the watched repositories, how many checks that stop work fail, and the stale-poll limit. */
export interface LightReads {
  repos: readonly { workMode: WorkMode }[];
  failing: number;
  staleMinutes: number | null;
  now: number;
}

/** Whether no poll ended since the watcher started, so its first round runs and `polled` is none or of the watcher before it. */
const firstRound = ({ started, polled }: WatcherRuns): boolean =>
  polled === null || (started !== null && Date.parse(polled) < Date.parse(started));

// Starting until the first poll after the start, stale once the watcher gave no sign of life within the poll limit, else running.
const pollLight = (runs: WatcherRuns, { staleMinutes, now }: LightReads): WatcherLight => {
  if (firstRound(runs)) return 'starting';
  return staleMinutes !== null && watcherSilent(runs, staleMinutes, now) ? 'stale' : 'running';
};

// Watching while every repository's work mode starts nothing, failing while a check that stops work fails, else by its polls.
const liveLight = (runs: WatcherRuns, reads: LightReads): WatcherLight => {
  if (reads.repos.length > 0 && reads.repos.every(({ workMode }) => workMode === 'off' || workMode === 'watch'))
    return 'watching';
  return reads.failing > 0 ? 'failing' : pollLight(runs, reads);
};

// Unstarted before any run, stopped after a planned end, crashed after any other end.
const endLight = ({ polled, runs }: WatcherRuns): WatcherLight => {
  if (neverRan(polled, runs)) return 'unstarted';
  const last = runs.at(-1);
  return last === undefined || last.planned === true ? 'stopped' : 'crashed';
};

/**
 * Offline when the app does not answer, missing or unread when the command does not, else the light of the running or
 * stopped watcher. None before the first answer.
 */
export const watcherLightOf = (answered: Answered<WatcherRuns>, reads: LightReads): WatcherLight | null => {
  if (answered === 'unreachable') return 'offline';
  if (answered === null) return null;
  const runs = dataOf(answered);
  if (runs === null) return answered.answer.error?.code === 'command.missing' ? 'missing' : 'unread';
  return runs.running ? liveLight(runs, reads) : endLight(runs);
};
