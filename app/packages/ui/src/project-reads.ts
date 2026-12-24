import type { Api } from './api.ts';
import { useAnswer } from './load.tsx';

const REFRESH_MS = 60_000;

/** The reads the state of a project comes from, which its row and its page share. */
export const useProjectReads = (client: Api) => ({
  overview: useAnswer(['overview'], () => client.GET('/api/overview'), REFRESH_MS),
  states: useAnswer(['projects'], () => client.GET('/api/projects'), REFRESH_MS),
  steps: useAnswer(['todo'], () => client.GET('/api/todo'), REFRESH_MS),
  queue: useAnswer(['queue'], () => client.GET('/api/queue'), REFRESH_MS),
});
