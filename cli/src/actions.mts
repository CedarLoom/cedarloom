// The actions the cedarloom command records: after each write command, one line for the plugin's packages/watcher/src/history.mts to append to
// actions.jsonl (docs/cli/history.md). A config write holds its key and the values before and after, which a secret key or a URL with a
// path never shows.
import { inSession, sessionOf } from '@cedarloom/hosts/agents';
import { type Action } from './command.mts';
import { type Edit } from './config-edit.mts';
import { installOf, PLUGIN_AGENTS, type PluginAgent, pluginScript } from './plugin.mts';
import { run } from './process.mts';
import { type Doc } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

export type ConfigChange = { scope: string; key: string; before: unknown; after: unknown; redacted: boolean; repo: string | null };

// The shallowest path where after differs from before: where both hold an object, the first key that differs below it.
function changedPath(before: unknown, after: unknown, path: string[] = []): string[] {
  if (!isObject(before) || !isObject(after)) return path;
  const key = [...new Set([...Object.keys(before), ...Object.keys(after)])].find((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return key === undefined ? path : changedPath(before[key], after[key], [...path, key]);
}
const at = (doc: unknown, path: string[]): unknown => path.reduce<unknown>((v, k) => (isObject(v) ? v[k] : undefined), doc);
const SECRET_KEY = /token|secret|key|password|credential|webhook|topic|url|ntfy|chat|heartbeat/i;
// Whether v names a secret by its key or holds a URL with a path, as a webhook's or an ntfy topic's.
const secretive = (v: unknown): boolean => typeof v === 'string' ? /[a-z][a-z\d+.-]*:\/\/[^/\s?]+[/?]\S|\b(?:bearer|basic) \S{8,}|authorization|:\/\/[^/\s]*@/i.test(v)
  : Array.isArray(v) ? v.some(secretive) : isObject(v) && Object.entries(v).some(([k, x]) => SECRET_KEY.test(k) || secretive(x));
// Whether the value v at path in a config is one to keep off every screen and log. A key of owners or repos is a name, not a setting.
export const isSecretAt = (path: string[], v: unknown): boolean => path.some((k, i) => !['owners', 'repos'].includes(path[i - 1] ?? '') && SECRET_KEY.test(k)) || secretive(v);

// What a write changed in the config file of scope. key: the path of a config set as typed; else the first value that differs.
// section: the owner's or repository's section the scope writes inside, left out of the key.
export function changeOf(scope: string, c: Edit | Edit[], before: Doc, after: Doc, section: string[], repo: string | null): ConfigChange | undefined {
  if (Array.isArray(c)) return undefined;
  const path = c.name === 'config set' ? c.key : changedPath(before, after);
  if (!path.length) return undefined;
  const whole = [...(c.name === 'config set' ? section : []), ...path];
  const [was, now] = [at(before, whole) ?? null, at(after, whole) ?? null];
  const redacted = path.some((k) => SECRET_KEY.test(k)) || secretive(was) || secretive(now);
  return { scope, key: path.join('.'), before: redacted ? null : was, after: redacted ? null : now, redacted, repo };
}

const REPO = /^([\w.-]+(?:\/[\w.-]+)+)(?:#\d+)?$/;
// The first line of a refusal that says why, past the loader's header, with the next one where it ends in a colon.
const reasonOf = (error: string) => {
  const lines = error.split('\n').map((l) => l.trim()).filter(Boolean);
  const from = Math.max(0, lines.findIndex((l) => !l.startsWith('not written: the loader refuses')));
  return lines.slice(from, lines[from]?.endsWith(':') ? from + 2 : from + 1).join(' ').slice(0, 200) || null;
};

// Who ran the command: an agent's session, else the app, which says so, else the user. The session first: an agent that a command of the
// app starts inherits CEDARLOOM_ACTOR, and an app that a session starts only reads.
function actorOf(env: NodeJS.ProcessEnv) {
  if (inSession(env)) return { actor: 'agent', ...sessionOf(env) };
  return { actor: env['CEDARLOOM_ACTOR'] === 'app' ? 'app' : 'cli' };
}

// Records the write command c, which refused with error or ended ok, through the plugin's history script. A failed record warns and
// never changes the command's own result.
export function record(what: Action, error: string | undefined, config: ConfigChange | undefined) {
  const { repo: scoped, ...shown } = config ?? { repo: null };
  const row = { ...actorOf(process.env), ...what, repo: /^(?:flow|ext) /.test(what.command) ? scoped : REPO.exec(what.target)?.[1] ?? scoped, outcome: error === undefined ? 'ok' : 'refused', reason: error === undefined ? null : reasonOf(error), config: config ? shown : null };
  // A setup declined before any install has no history to write to and changed nothing.
  if (what.command === 'setup' && (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).every((h) => installOf(h) === undefined)) return;
  try {
    const out = run(process.execPath, [pluginScript('packages/watcher/src/history.mts'), 'record', JSON.stringify(row)]);
    if (out.status !== 0) throw new Error(out.stderr.trim() || `exit status ${out.status}`);
  } catch (e) {
    // What refused the command, such as a missing plugin, refuses its record too: said once.
    if ((e as Error).message !== error) console.error(`warning: the action was not recorded: ${(e as Error).message}`);
  }
}
