import { type QueryKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Answer } from './load.tsx';
import { accepted, useRequest } from './request.ts';

// How often a page reads a run that still goes.
const READ_MS = 1000;

/**
 * The run under `queryKey`, `read` every second while it goes, so a page opened again shows it; `request` sends what
 * `send` does, which answers the run, and `ended` runs once it ends.
 */
export const useRunPoll = <State extends { running: boolean }, Sent = void>(
  queryKey: QueryKey,
  read: () => Promise<Answer<State>>,
  send: (sent: Sent) => Promise<Answer<State>>,
  ended: () => void,
) => {
  const queries = useQueryClient();
  const state = useQuery({
    queryKey,
    queryFn: async () => accepted(await read()),
    refetchInterval: ({ state: { data } }) => (data?.running === true ? READ_MS : false),
  }).data;
  const request = useRequest(async (sent: Sent) => {
    try {
      const answer = accepted(await send(sent));
      // A read that started before the request answered the run as it was before it.
      await queries.cancelQueries({ queryKey });
      queries.setQueryData(queryKey, answer);
    } finally {
      // A start refused as another page's run goes shows that run.
      void queries.invalidateQueries({ queryKey });
    }
  });
  const running = state?.running === true;
  const went = useRef(false);
  useEffect(() => {
    if (went.current && !running) ended();
    went.current = running;
  }, [ended, running]);
  return { state, running, request };
};
