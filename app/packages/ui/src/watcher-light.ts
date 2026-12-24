import type { WatcherRuns, WorkMode } from '@cedarloom/core';
import { type Answered, dataOf } from './load.tsx';
import type { components } from './openapi.d.ts';
import type { Tone } from './top-chip.tsx';

/** The watcher's state as the top bar names it. */
export type WatcherLight =
  'running' | 'starting' | 'watching' | 'failing' | 'stale' | 'stopped' | 'crashed' | 'missing' | 'unread' | 'offline';

/** The tone each light's chip repeats it in: stopped and starting are neutral, only a fault is red. */
export const TONE: Record<WatcherLight, Tone> = {
  running: 'ok',
  starting: 'neutral',
  watching: 'warn',
  failing: 'warn',
  stale: 'warn',
  stopped: 'neutral',
  crashed: 'bad',
  missing: 'bad',
  unread: 'bad',
  offline: 'bad',
};

const MINUTE = 60_000;

/** What the light reads beside the runs: the overview's health and when it was read, and the stale-poll limit. */
export interface LightReads {
  repos: readonly { workMode: WorkMode }[];
  failing: number;
  health: components['schemas']['WatcherOverview']['health'] | null;
  read: number;
  staleMinutes: number | null;
  now: number;
}

// Starting until the first poll after the start, stale once neither a poll ended nor the round that runs gave a sign of life
// within the poll limit, else running; a health read before the start says nothing of this run.
const pollLight = (started: string | null, { health, read, staleMinutes, now }: LightReads): WatcherLight => {
  const start = started === null ? 0 : Date.parse(started);
  if (health === null || read < start) return 'running';
  if (health.polled === null || Date.parse(health.polled) < start) return 'starting';
  return staleMinutes !== null && now - Date.parse(health.beat ?? health.polled) > staleMinutes * MINUTE
    ? 'stale'
    : 'running';
};

// Watching while every repository's work mode starts nothing, failing while a check fails or warns, else by its polls.
const liveLight = (started: string | null, reads: LightReads): WatcherLight => {
  if (reads.repos.length > 0 && reads.repos.every(({ workMode }) => workMode === 'off' || workMode === 'watch'))
    return 'watching';
  return reads.failing > 0 ? 'failing' : pollLight(started, reads);
};

// Stopped after a planned end or before any run, crashed after any other end.
const endLight = (runs: WatcherRuns['runs']): WatcherLight => {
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
  return runs.running ? liveLight(runs.started, reads) : endLight(runs.runs);
};
