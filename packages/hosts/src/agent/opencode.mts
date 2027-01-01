// The agent provider of OpenCode (contract.mts): its CLI opencode, which runs the open-weight models on the route a pick finds
// (providers/model), its worker's command line, its usage-limit end and its usage reading. Experimental: run on a
// real OpenCode against fixed answers (.github/scripts/live-agents.mjs), never on a real model. OpenCode's main interface takes no
// --model, so a session worker runs `opencode run` too: a person watches it, and answers nothing.
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { opencode as host } from '../opencode.mts';
import type { Account, AgentUsage, WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { openCodeConfig, openCodeInstall } from './installs.mts';
import { firstSession, lastJson, reading, text, toolCall } from './usage.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The session errors of a usage limit (packages/core/src/session/to-session-error.ts of 2.7.0); OpenCode retries a passing rate limit itself,
// so one that ends the run is no passing one. go-active is the free limit of a workspace that also has OpenCode Go.
const LIMITS = [
  'provider.rate-limit', 'provider.quota', 'provider.free-limit', 'provider.go-active', 'provider.go-limit', 'provider.budget-limit', 'provider.model-budget-limit',
  'provider.chatgpt-limit', 'provider.chatgpt-workspace-limit',
];
// What a checkout may hold that OpenCode loads as project config, its plugins among them (packages/core/src/config/discovery.ts).
const PROJECT_CONFIG = ['.opencode', 'opencode.json', 'opencode.jsonc'];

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

// What keeps an OpenCode worker from the CedarLoom hooks, or null.
/** @public Imported from the built bundle by a computed path (host-bundles.test.mjs). */
export function hooksOff(env: NodeJS.ProcessEnv): string | null {
  const install = openCodeInstall(env);
  if (!install) return `add the plugin's OpenCode folder to plugins in ${openCodeConfig(env)}: cedarloom setup does`;
  return install.enabled ? null : `add "cedarloom" at the end of plugins in ${openCodeConfig(env)}`;
}

export const opencode = {
  program: host.program,
  flags,
  // --standalone starts a server of the run's own: the user's shared one keeps the environment it started with.
  // --archived keeps a worker's sessions out of the user's session lists.
  args: (w, how, text) => ['run', '--standalone', ...(how === 'print' ? ['--format', 'json'] : []), '--archived', ...flags(w), text],
  prompt: (text) => text,
  // The error record of its last JSON line, of a usage-limit type, with the wait it names (retryAfterMs) where it names one; only
  // this record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v['type'] === 'error')?.['error'];
    if (!isObject(e) || !LIMITS.includes(text(e['type']))) return null;
    const wait = e['retryAfterMs'];
    return { resetsAt: typeof wait === 'number' && Number.isFinite(wait) && wait >= 0 ? at + wait : null };
  },
  // It prints a text and a tool call once each ended.
  said: ({ type, part, error }) => {
    if (type === 'error' && isObject(error)) return [text(error['message']) || (isObject(error['data']) ? text(error['data']['message']) : '') || text(error['name'])];
    if (!isObject(part)) return [];
    return type === 'text' ? [text(part['text'])] : type === 'tool_use' ? [toolCall(part['tool'], isObject(part['state']) ? part['state']['input'] : undefined)] : [];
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
