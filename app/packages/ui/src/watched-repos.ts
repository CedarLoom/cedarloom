import type { WorkMode } from '@cedarloom/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Api } from './api.ts';
import { dataOf, refusalOf, type Renewed, useAnswer } from './load.tsx';
import type { components } from './openapi.d.ts';
import type { Listed } from './repo-scope.tsx';

export type WatchedRepos = Renewed<components['schemas']['WatchedRepos']>;

/** Whether the read after the list failed, as the read anew after a change of mode can: the list may hold the mode before it. */
export const unsureRepos = ({ answered }: WatchedRepos): boolean =>
  answered !== null && answered !== 'unreachable' && answered.kept !== null && answered.kept.failure !== null;

/** How the read of the list went, for the filter: still loading, failed, or read. */
export const listedOf = ({ answered }: WatchedRepos): Listed => {
  if (answered === null) return 'loading';
  return dataOf(answered) === null ? 'failed' : 'read';
};

/** Whether the list is read and holds no project. */
export const watchesNone = ({ answered }: WatchedRepos): boolean => dataOf(answered)?.repos.length === 0;

/** Whether the list was refused because the `cedarloom` command is missing. */
export const commandMissing = ({ answered }: WatchedRepos): boolean => refusalOf(answered)?.code === 'command.missing';

/** The mode of `repo`: undefined where the list lacks it, null until the list is read. */
export const modeIn = ({ answered }: WatchedRepos, repo: string): WorkMode | null | undefined => {
  const list = dataOf(answered);
  return list === null
    ? null
    : list.repos.find((watched) => watched.repo.toLowerCase() === repo.toLowerCase())?.workMode;
};

// How old the list may grow before the window's focus reads it again.
const STALE_MS = 5 * 60_000;
// How often the list is asked again while the command is missing: its install sends the app no event.
const MISSING_MS = 10_000;

/**
 * The repositories the watcher polls, read once `client` opens the session, again on the window's focus once the list
 * is older than STALE_MS, on `refresh`, as after a change of mode, and every MISSING_MS while the command is missing.
 */
export const useWatchedRepos = (client: Api | null): WatchedRepos => {
  const watched = useAnswer(['watcher', 'repos'], client === null ? null : () => client.GET('/api/watcher/repos'));
  const read = useRef(Date.now());
  const { answered, refresh } = watched;
  useEffect(() => {
    // A list from the server's memory is as old as its read, so the next focus asks again for the read it started.
    read.current = answered === null || answered === 'unreachable' ? Date.now() : (answered.kept?.at ?? Date.now());
  }, [answered]);
  useEffect(() => {
    const focused = (): void => {
      if (Date.now() - read.current >= STALE_MS) refresh();
    };
    addEventListener('focus', focused);
    return () => removeEventListener('focus', focused);
  }, [refresh]);
  const missing = commandMissing(watched);
  const listed = dataOf(answered) !== null;
  const queries = useQueryClient();
  const wasMissing = useRef(false);
  useEffect(() => {
    if (missing) wasMissing.current = true;
    else if (listed && wasMissing.current) {
      wasMissing.current = false;
      // What the pages read without the command was refused, and nothing else asks for it again.
      void queries.invalidateQueries();
    }
  }, [missing, listed, queries]);
  useEffect(() => {
    if (!missing) return undefined;
    const timer = setInterval(() => {
      refresh();
    }, MISSING_MS);
    return () => clearInterval(timer);
  }, [missing, refresh]);
  return watched;
};
