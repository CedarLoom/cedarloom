// The release check in git's own push step (docs/plugins/github.md#the-check-in-the-push): a pre-push hook that git reads from the
// environment of each shell command of a session, beside the repository's own hooks. git runs such a hook since 2.54; an older one ignores
// the settings.
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import type { Env } from './values.mts';

const inner = (s: string) => `'${s.replaceAll("'", `'"'"'`)}'`;
// Double quotes, as Claude Code gives a PowerShell command no variable of a file with a \' in it.
const outer = (s: string) => `"${s.replace(/[\\"$`]/g, '\\$&')}"`;
const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };

// What the check runs with, whatever the pushing command sets: the config the guard reads and the folders a temporary repository lies in.
const PINNED = ['HOME', 'PATH', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'CEDARLOOM_STATE_DIR', 'CEDARLOOM_SANDBOX'];
function command(project: string, env: Env): string {
  const temporary = [...new Set([env['TMPDIR'] ?? '', '/tmp'].filter((f) => isAbsolute(f)).map(real).filter((f) => f !== null && f !== '/' && !`${real(env['HOME'] || homedir()) ?? ''}/`.startsWith(`${f}/`)))];
  const pinned = PINNED.flatMap((name) => (env[name] ? [inner(`${name}=${env[name]}`)] : []));
  const refuse = `{ echo 'CedarLoom: the release check refused this push or could not run, so nothing is pushed.' >&2; exit 1; }`;
  // Only a push whose lines name a tag starts Node.js, which reads them.
  return `r=$(cat) || ${refuse}; case "$r" in *' refs/'[Tt][Aa][Gg][Ss]/*) printf '%s\\n' "$r" | /usr/bin/env -i ${pinned.join(' ')} node ${inner(join(PLUGIN, 'hooks/guard/pre-push.mts'))} ${inner(JSON.stringify({ project, temporary }))} "$2" || ${refuse};; esac; :`;
}

// The settings git reads the hook from. enabled goes over a false of the repository's config, for the hook and, in a later git, for the event.
const settings = (value: string): [string, string][] => [['hook.cedarloom.command', value], ['hook.cedarloom.event', 'pre-push'], ['hook.cedarloom.enabled', 'true'], ['hook.pre-push.enabled', 'true']];

/** The lines that put the check into each shell command of a session in project, for the file its host reads before one (Host.envFile),
 * after the settings env gives git already; none on Windows. */
export function pushHookLines(project: string, env: Env): string {
  const from = Number(withoutPushHook(env)['GIT_CONFIG_COUNT'] || 0);
  if (process.platform === 'win32' || !Number.isSafeInteger(from) || from < 0) return '';
  const pairs = settings(command(project, env));
  return [`GIT_CONFIG_COUNT=${from + pairs.length}`, ...pairs.flatMap(([key, value], i) => [`GIT_CONFIG_KEY_${from + i}=${key}`, `GIT_CONFIG_VALUE_${from + i}=${outer(value)}`])].map((line) => `export ${line}\n`).join('');
}

/** env without the check's own settings, which a command of a session passes on: a worker or a session it starts gets its own. */
export function withoutPushHook(env: Env): Env {
  const own = settings('').map(([key]) => key);
  const kept = { ...env };
  const all = Number(env['GIT_CONFIG_COUNT'] || 0);
  let count = all;
  for (; count > 0 && own.includes(kept[`GIT_CONFIG_KEY_${count - 1}`] ?? ''); count--) for (const part of ['KEY', 'VALUE']) delete kept[`GIT_CONFIG_${part}_${count - 1}`];
  if (count < all) kept['GIT_CONFIG_COUNT'] = count ? String(count) : undefined;
  return kept;
}
