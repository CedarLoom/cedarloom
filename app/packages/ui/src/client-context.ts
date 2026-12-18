import { createContext, use } from 'react';
import type { Api } from './api.ts';

/** The session's API client, null before the session opens. */
export const ClientContext = createContext<Api | null>(null);

/** The open session's API client; throws outside an open session. */
export const useClient = (): Api => {
  const client = use(ClientContext);
  if (client === null) throw new Error('A view renders only in an open session.');
  return client;
};

/** The session's API client when open, else null. */
export const useOptionalClient = (): Api | null => use(ClientContext);
