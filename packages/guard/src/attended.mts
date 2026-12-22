// Whether a person may answer in a session, by what its host sets for a hook and by the hook's input: why nobody may, else null.
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { dispatchedWorker } from '@cedarloom/providers/session/dispatched';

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

/** Why a hook input's permission mode or the session's start shows a session nobody may answer in. */
export function unattended(agent: Agent, mode: string | undefined, env: NodeJS.ProcessEnv): string | null {
  if (mode === 'dontAsk') return 'the session runs in dontAsk mode, which asks nobody';
  if (!ATTENDED.has(mode)) return 'the hook input names no permission mode a person answers in';
  return unattendedStart(agent, env);
}
