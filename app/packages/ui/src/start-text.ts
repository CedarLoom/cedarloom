import type { WatcherRuns } from '@cedarloom/core';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { QueueRow } from './queue-table.ts';
import { stoppedWord, useWatcherLight, watcherWord } from './use-watcher.ts';
import { modeIn, type WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';

/** Whether a start begins, or why not, in words, with the status its badge shows. */
export interface StartText {
  status: string;
  words: string;
}

const stateText = (state: string): string => text('ui.queue.state', { state: state.replaceAll('-', '_') });

/**
 * What each start of the start order says: "Starts now" only while the watcher polls and may start work, and never in a
 * project that takes no new work. It reads the watcher's runs another part of the page asked for.
 */
export const useStartText = (watched: WatchedRepos): ((row: QueueRow) => StartText) => {
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const light = useWatcherLight(watched, useNow());
  return (row) => {
    if (runs?.running === false) return { status: 'off', words: stoppedWord(runs) };
    const mode = modeIn(watched, row.repo);
    if (row.ticket && mode !== null && mode !== 'active') return { status: 'off', words: stateText('off') };
    if (row.state !== 'started' || mode !== 'active') return { status: row.state, words: stateText(row.state) };
    if (light === null) return { status: 'waiting', words: text('ui.loading') };
    return light === 'running'
      ? { status: 'started', words: text('ui.free.now') }
      : { status: 'waiting', words: watcherWord(light, runs) };
  };
};
