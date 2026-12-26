import type { Api } from './api.ts';
import { dataOf, useAnswer } from './load.tsx';

/** `app.stuckMinutes`, the minutes without output after which a running task is stuck; null until it is read. */
export const useStuckMinutes = (client: Api): number | null =>
  dataOf(useAnswer(['thresholds'], () => client.GET('/api/thresholds')).answered)?.stuckMinutes ?? null;
