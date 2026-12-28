import { Refusal } from '@cedarloom/core';
import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { paths } from './openapi.d.ts';
import { keyHeader } from './session-key.ts';

/** A client of the app's server, typed by its OpenAPI document. */
export type Api = Client<paths>;

/** A client that sends `headers` and the session's key with each request to the server the page came from. */
export const api = (headers: Readonly<Record<string, string>> = {}): Api => {
  const client = createClient<paths>({ headers });
  client.use({
    onRequest: ({ request }) => {
      for (const [name, value] of Object.entries(keyHeader())) request.headers.set(name, value);
      return request;
    },
  });
  return client;
};

/** Sends no change while `lost` says that the server does not answer: what the page shows may be old by then. The caller
 *  gets what `fetch` throws where no answer comes. */
export const nothingWhile = (lost: () => boolean): Middleware => ({
  onRequest: ({ request }) => {
    if (request.method !== 'GET' && lost()) throw new TypeError('No connection to the app');
    return undefined;
  },
});

/** Runs `renew` when the server refuses the client's CSRF value: after the app restarted itself, another tab holds the
 *  new cookie but the value of the app before. The caller still gets the refusal. */
export const staleCsrf = (renew: () => void): Middleware => ({
  onResponse: async ({ response }) => {
    if (response.status !== 403) return undefined;
    const refusal = Refusal.safeParse(
      await response
        .clone()
        .json()
        .catch(() => null),
    );
    if (refusal.success && refusal.data.code === 'session.csrf') renew();
    return undefined;
  },
});
