// The agent provider of OpenCode (contract.mts): its CLI opencode, which runs the open-weight models on the route a pick finds
// (providers/model), its worker's command line, its usage-limit end and its usage reading. Experimental: built from OpenCode's source
// (`opencode run`), untested live. OpenCode's main interface takes no --model, so a session worker runs `opencode run` too: a person
// watches it, and answers nothing.
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opencode as host } from '../opencode.mts';
import type { Account, AgentUsage, WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { servesHost } from './installs.mts';
import { firstSession, isObject, lastJson, reading, text } from './usage.mts';

// The session errors of a usage limit (packages/core/src/session/to-session-error.ts); OpenCode retries a passing rate limit itself,
// so one that ends the run is no passing one.
const LIMITS = ['provider.rate-limit', 'provider.quota', 'provider.free-limit', 'provider.go-limit', 'provider.model-budget-limit'];
// What a checkout may hold that OpenCode loads as project config, its plugins among them (packages/core/src/config/discovery.ts).
const PROJECT_CONFIG = ['.opencode', 'opencode.json', 'opencode.jsonc'];
const PLUGIN = 'cedarloom';

// --auto approves every permission no rule denies; the guard's hook runs before the permission rules.
const flags = ({ mode, model, effort }: Worker) => [...(mode === 'auto' || mode === 'bypassPermissions' ? ['--auto'] : []), ...(model === undefined ? [] : ['--model', `${model}${effort === undefined ? '' : `#${effort}`}`])];

// An API key has no usage windows to read: one account of unknown room, which keeps its candidate's place in the start order.
const readUsage = (): Promise<AgentUsage> => reading('opencode', 'opencode', () => Promise.resolve([{ agent: 'opencode', id: 'api-keys', active: true, disabled: false, kind: 'api-key', status: 'ok', age: 0, five: null, seven: null, models: {} } satisfies Account]));

// OpenCode loads a checkout's .opencode, opencode.json and opencode.jsonc, which can add plugins that run unreviewed or turn the
// CedarLoom plugin off. So an OpenCode worker does not start where the branch or the main checkout holds one; nothing is read. Tree
// names compare case-folded, as OpenCode's own lookup does.
function refuseBranchHooks(branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) {
  const there = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };
  const holds = (checkout: string) => PROJECT_CONFIG.some((name) => there(join(checkout, name)));
  const inTree = ({ commit, lsTree }: { commit: string; lsTree: (tree: string) => string }) =>
    lsTree(commit).split('\0').some((entry) => PROJECT_CONFIG.includes((entry.split('\t')[1] ?? '').toLowerCase()));
  for (const [has, what] of [[typeof branch === 'string' ? holds(branch) : inTree(branch), 'the branch'], [holds(main), 'the main checkout']] as const) {
    if (has) throw new Error(`${what} has ${PROJECT_CONFIG.join(', ')} or one of them, which OpenCode loads as project config that could run plugins unreviewed in an OpenCode worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}

// OpenCode's global config folder.
const configDir = host.stateFolder;

// What keeps an OpenCode worker from the CedarLoom hooks, or null: the global opencode.json must list the plugin's OpenCode folder (this
// one, or the OpenCode bundle beside another host's) in plugins,
// and a later "-<id>" entry or a pattern of it ("-*", "-<prefix>.*") turns it off until a later "<id>" turns it back on, as the
// cedarloom command's check reads it. shortcut: reads opencode.json as plain JSON, never opencode.jsonc, as that check does.
/** @public Imported from the built bundle by a computed path (host-bundles.test.mjs). */
export function hooksOff(env: NodeJS.ProcessEnv): string | null {
  const file = join(configDir(env), 'opencode.json');
  let plugins: unknown;
  try { plugins = (JSON.parse(readFileSync(file, 'utf8')) as { plugins?: unknown }).plugins; } catch { plugins = undefined; }
  const entries = Array.isArray(plugins) ? plugins.map((e) => (isObject(e) ? e['package'] : e)) : [];
  const folder = (e: unknown) => {
    if (typeof e !== 'string' || !/^(\.{0,2}\/|file:\/\/)/.test(e)) return undefined;
    try { return resolve(dirname(file), e.startsWith('file://') ? fileURLToPath(e) : e); } catch { return undefined; }
  };
  const ours = (f: string | undefined) => {
    if (f === undefined || !servesHost(f, 'opencode')) return false;
    try { return (JSON.parse(readFileSync(join(f, 'package.json'), 'utf8')) as { name?: unknown }).name === PLUGIN; } catch { return false; }
  };
  const at = entries.findIndex((e) => ours(folder(e)));
  if (at < 0) return `add the plugin's OpenCode folder to plugins in ${file}: cedarloom setup does`;
  const matches = (p: string) => p === '*' || p === PLUGIN || (p.endsWith('.*') && PLUGIN.startsWith(p.slice(0, -1)));
  let on = true;
  for (const e of entries.slice(at + 1)) if (typeof e === 'string' && folder(e) === undefined && matches(e.replace(/^-/, ''))) on = !e.startsWith('-');
  return on ? null : `add "${PLUGIN}" after the last "-" entry that matches it in plugins in ${file}`;
}

export const opencode = {
  program: host.program,
  flags,
  // --archived keeps a worker's sessions out of the user's session lists.
  streams: true,
  args: (w, how, text) => ['run', ...(how === 'print' ? ['--format', 'json'] : []), '--archived', ...flags(w), text],
  prompt: (text) => text,
  // The error record of its last JSON line, of a usage-limit type, with the wait it names (retryAfterMs) where it names one; only
  // this record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v['type'] === 'error')?.['error'];
    if (!isObject(e) || !LIMITS.includes(text(e['type']))) return null;
    const wait = e['retryAfterMs'];
    return { resetsAt: typeof wait === 'number' && Number.isFinite(wait) && wait >= 0 ? at + wait : null };
  },
  readUsage,
  // The sessionID of its first event, in the form a shell word may hold.
  session: { id: (output) => firstSession(output, (v) => v['sessionID'], /^ses_[A-Za-z0-9]{1,64}$/), open: (id) => ['--session', id], container: true },
  refuseBranchHooks,
  refuseHooksOff: () => {
    const fix = hooksOff(process.env);
    if (fix) throw new Error(`an OpenCode worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  },
} satisfies WorkerProvider;
