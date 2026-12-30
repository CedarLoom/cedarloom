// A notify value of the user config, the URL one of them names, and one request to it: the ntfy, chat and command providers' and the
// watcher's heartbeat.
import { readFileSync } from 'node:fs';
import { escaped } from '@cedarloom/shared/child';
import type { Log } from '@cedarloom/contracts/notify';
import { notifyAddress } from '../session/credentials.mts';

// The first line of an error, its stderr first, with no control character.
export const failure = (e: unknown) => escaped(String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '');

type Doc = { notify?: Record<string, unknown> } & Record<string, unknown>;
// The user config, read here at each notice, as the file may have changed since the loader read it at the poll's start; an unreadable file
// sends nothing and is logged as `<what> not sent`.
export function userDoc(userFile: string | undefined, what: string, log: Log): Doc | undefined {
  if (userFile === undefined) return undefined;
  try {
    return JSON.parse(readFileSync(userFile, 'utf8')) as Doc;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    // Not the error's text: a JSON error quotes the file.
    log(`${what} not sent: the user config was not read`, 'warn');
    return undefined;
  }
}
// Its notify value of key.
export const userNotify = (userFile: string | undefined, key: 'command' | 'providers', what: string, log: Log): unknown => userDoc(userFile, what, log)?.notify?.[key];

// An https URL with a path and nothing else: the path is the secret, as an ntfy topic name (https://docs.ntfy.sh/publish/) or a
// healthchecks.io ping URL is, so it travels encrypted. A bare `?` or `#`, which URL drops, and white space, which it trims, are refused too.
// query: it may have one, where Teams and Google Chat put the secret.
function secretUrl(value: string, query: boolean): boolean {
  if ((query ? /[#\s\p{Cc}]/u : /[?#\s\p{Cc}]/u).test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && /[^/]/.test(url.pathname);
}

// The URL that source, at the key path at of the user config doc, names; throws why there is none, without the URL.
export function urlOf(at: string, source: unknown, doc: Doc, query = false): string {
  const url = notifyAddress(at, source, doc);
  if (!secretUrl(url, query)) throw new Error(`${at} gives no https URL with a path and no user${query ? '' : ', query'} or fragment`);
  return url;
}

// The URL that the user config's notify names by key, a secret: read here alone and never logged. undefined where none is set; null where
// one is set and cannot be read or is no such URL, which sends nothing and is logged.
export function notifyUrl(userFile: string | undefined, key: 'ntfy' | 'heartbeat', what: string, log: Log): string | null | undefined {
  const doc = userDoc(userFile, what, log), source = doc?.notify?.[key];
  if (doc === undefined || source === undefined) return undefined;
  try { return urlOf(`notify.${key}`, source, doc); } catch (e) { log(`${what} not sent: ${failure(e)}`, 'warn'); }
  return null;
}

// One request to a notify URL. No redirect: one could send the secret elsewhere or in clear text. A failure is logged as `<what> not sent`
// and returned without the URL; null when it was sent.
export async function send(url: string, init: RequestInit, what: string, log: Log): Promise<string | null> {
  let why: string | null = null;
  try {
    const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    await r.body?.cancel();
    if (!r.ok) why = `HTTP ${r.status}`;
  } catch (e) {
    // fetch names what failed, as ENOTFOUND, in its cause alone.
    const { code } = ((e as Error).cause ?? {}) as { code?: string };
    why = code ? `${failure(e)}: ${code}` : failure(e);
  }
  if (why !== null) log(`${what} not sent: ${why}`, 'warn');
  return why;
}
