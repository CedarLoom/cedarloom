// A notify value of the user config, and one request to a notify URL: the ntfy and command providers' and the watcher's heartbeat.
import { readFileSync } from 'node:fs';
import { secretUrl } from '@cedarloom/config/config';
import { escaped } from '@cedarloom/shared/child';
import type { Log } from '@cedarloom/contracts/notify';

// The first line of an error, its stderr first, with no control character.
export const failure = (e: unknown) => escaped(String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '');

// The user config's notify value of key, read here at each notice, as the file may have changed since the loader read it at the poll's
// start; an unreadable file sends nothing and is logged as `<what> not sent`.
export function userNotify(userFile: string | undefined, key: 'ntfy' | 'heartbeat' | 'command' | 'providers', what: string, log: Log): unknown {
  if (userFile === undefined) return undefined;
  try {
    return (JSON.parse(readFileSync(userFile, 'utf8')) as { notify?: Record<string, unknown> }).notify?.[key];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    // Not the error's text: a JSON error quotes the file.
    log(`${what} not sent: the user config was not read`, 'warn');
    return undefined;
  }
}

// The user config's notify URL of key, a secret: read here alone and never logged. A URL no longer valid sends nothing and is logged.
export function notifyUrl(userFile: string | undefined, key: 'ntfy' | 'heartbeat', what: string, log: Log): string | undefined {
  const url = userNotify(userFile, key, what, log);
  if (url === undefined) return undefined;
  if (secretUrl(url)) return url as string;
  log(`${what} not sent: notify.${key} is no https URL as the config needs`, 'warn');
  return undefined;
}

// One request to a notify URL. No redirect: one could send the secret elsewhere or in clear text. A failure is logged as `<what> not sent`
// and returned without the URL; null when it was sent.
export async function send(url: string, init: RequestInit, what: string, log: Log): Promise<string | null> {
  let why: string | null = null;
  try {
    const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    await r.body?.cancel();
    if (!r.ok) why = `HTTP ${r.status}`;
  } catch (e) { why = failure(e); }
  if (why !== null) log(`${what} not sent: ${why}`, 'warn');
  return why;
}
