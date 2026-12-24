import type { Api } from './api.ts';
import { type Renewed, useAnswer } from './load.tsx';
import type { components } from './openapi.d.ts';

// cedarloom accounts asks each agent's accounts provider, which starts its command, so not every minute.
const REFRESH_MS = 5 * 60_000;

/** The accounts as `cedarloom accounts` reads them, asked again every five minutes: each answer adds a reading to the last 24 hours. */
export const useAccounts = (client: Api): Renewed<components['schemas']['Accounts']> =>
  useAnswer(['accounts'], () => client.GET('/api/accounts'), REFRESH_MS);
