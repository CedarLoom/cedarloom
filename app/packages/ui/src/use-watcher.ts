import { type AttentionThresholds, neverRan, type SetupChecks, type WatcherRuns } from '@cedarloom/core';
import { stopping } from './health-measures.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { chipState, type WatcherLight, watcherLightOf } from './watcher-light.ts';

/** The failed setup checks that stop work, of a view's read, without a request of its own. */
export const useStopping = (): SetupChecks['checks'][number][] =>
  stopping(dataOf(useAnswer<SetupChecks>(['setup'], null).answered)?.checks ?? []);

/**
 * The watcher's light from the reads views left, without requests of its own; null before its runs' first read. `now` comes from
 * the caller, as the shell asks outside its own Clock.
 */
export const useWatcherLight = (watched: WatchedRepos, now: number): WatcherLight | null => {
  const { answered } = useAnswer<WatcherRuns>(['runs'], null);
  const staleMinutes = dataOf(useAnswer<AttentionThresholds>(['thresholds'], null).answered)?.stalePollMinutes ?? null;
  const repos = dataOf(watched.answered)?.repos ?? [];
  return watcherLightOf(answered, { repos, failing: useStopping().length, staleMinutes, now });
};

/** The host's workers and room after the watcher's last poll. */
export const hostOf = (runs: WatcherRuns | null) => runs?.scopes.find(({ name }) => name === 'host');

/** The one word for the watcher's state, on its chip and on Home's card. */
export const watcherWord = (light: WatcherLight, runs: WatcherRuns | null): string =>
  text('ui.top.watcher', { state: chipState(light, hostOf(runs)?.workers ?? 0) });

/** What a row says of a watcher that does not run: not started yet, else stopped. */
export const stoppedWord = ({ polled, runs }: WatcherRuns): string =>
  neverRan(polled, runs) ? text('ui.top.watcher', { state: 'unstarted' }) : text('ui.free.stopped');
