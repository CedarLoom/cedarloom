import { createContext, use } from 'react';
import type { Api } from './api.ts';

/** The session's API client, null before the session opens. */
export const ClientContext = createContext<Api | null>(null);

/** Whether the app refuses every change, as one an agent's session started does; outside an open session it does too. */
export const ReadOnlyContext = createContext(true);
export const useReadOnly = (): boolean => use(ReadOnlyContext);

/** The open session's API client; throws outside an open session. */
export const useClient = (): Api => {
  const client = use(ClientContext);
  if (client === null) throw new Error('A view renders only in an open session.');
  return client;
};

/** The session's API client when open, else null. */
export const useOptionalClient = (): Api | null => use(ClientContext);
