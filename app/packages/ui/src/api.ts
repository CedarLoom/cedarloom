import { Refusal } from '@cedarloom/core';
import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { paths } from './openapi.d.ts';

/** A client of the app's server, typed by its OpenAPI document. */
export type Api = Client<paths>;

// After the app restarted itself, another tab holds the new cookie but the CSRF value of the app before: the reload reads
// the value for the cookie again.
const staleCsrf: Middleware = {
  onResponse: async ({ response }) => {
    if (response.status !== 403) return undefined;
    const refusal = Refusal.safeParse(
      await response
        .clone()
        .json()
        .catch(() => null),
    );
    if (refusal.success && refusal.data.code === 'session.csrf') window.location.reload();
    return undefined;
  },
};

/** A client that sends `headers` with each request to the server the page came from, and reloads the page when the
 *  server refuses its CSRF value. */
export const api = (headers: Readonly<Record<string, string>> = {}): Api => {
  const client = createClient<paths>({ headers });
  client.use(staleCsrf);
  return client;
};
