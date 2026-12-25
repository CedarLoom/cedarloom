// Whether a person may answer in a session, by what its host sets for a hook and by the hook's input: why nobody may, else null.
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { dispatchedWorker } from '@cedarloom/providers/session/dispatched';
import { awayEnd, machineEnd, windowFile } from './window-file.mts';

// The permission modes a person can answer in. Any other value, a mode added later too, counts as unattended until it is judged.
const ATTENDED = new Set<string | undefined>(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']);

/**
 * Why the host's entrypoint variable shows a session nobody may answer in; null too on a host that sets none. A session start reads only
 * this: its input has no permission mode.
 */
// Claude Code sets it before hooks run and keeps a host's own name. Python Agent SDK: sdk-py over any value. TypeScript SDK: sdk-ts
// only where unset. claude -p: sdk-cli only where unset or cli, so a child of an IDE or orchestrator keeps the parent's value.
export function unattendedStart(agent: Agent, env: NodeJS.ProcessEnv): string | null {
  const { name, process } = HOSTS[agent];
  if (!process) return null;
  const entrypoint = env[process.entrypoint];
  if (!entrypoint) return `${process.entrypoint} is unset, which no ${name} session leaves`;
  if (/^sdk-/i.test(entrypoint)) return `the session runs headless or under an Agent SDK (${process.entrypoint} starts with sdk-)`;
  if (dispatchedWorker(env)) return 'the session is a dispatched worker, which no person answers in';
  return null;
}

// The permission modes in which the host's prompt is the only answer to a hook's question. Any other may answer it, or no call, by itself.
const PROMPTED = new Set<unknown>(['default', 'acceptEdits']);
/**
 * Why a question of the guard reaches nobody from this call, so that it refuses the call, else null. mode: the permission mode of the hook's input;
 * start: the mode setting, and away: whether the feature away is on, as the ask hook reads the two.
 */
export function unasked(agent: unknown, mode: unknown, env: NodeJS.ProcessEnv, { start, away }: { start: string; away: boolean }): string | null {
  const [name, host] = Object.entries(HOSTS).find(([name]) => name === agent) ?? [];
  if (!name || !host?.hooks.asks) return `${host?.name ?? 'this agent'} puts no question of a hook to the user`;
  if (!PROMPTED.has(mode)) return 'the session runs in another permission mode than default and acceptEdits';
  const why = env['CEDARLOOM_WORKER'] ? 'the session is a worker of CedarLoom' : unattendedStart(name as Agent, env);
  if (why) return why;
  const now = Date.now();
  return away && (awayEnd(windowFile(host, env), now, start) !== null || machineEnd(now, env) !== null) ? 'the user is away' : null;
}

/** Why a hook input's permission mode or the session's start shows a session nobody may answer in. */
export function unattended(agent: Agent, mode: string | undefined, env: NodeJS.ProcessEnv): string | null {
  if (mode === 'dontAsk') return 'the session runs in dontAsk mode, which asks nobody';
  if (!ATTENDED.has(mode)) return 'the hook input names no permission mode a person answers in';
  return unattendedStart(agent, env);
}
