// The hosts by the name of their agent, and the worker a host's rules take.
import { antigravity } from './antigravity.mts';
import { claude } from './claude.mts';
import { codex } from './codex.mts';
import type { Host } from './host.mts';
import { opencode } from './opencode.mts';

// The agents a candidate names, one per host: the watcher starts workers on each, and each has a usage reader.
export const AGENTS = ['claude', 'codex', 'antigravity', 'opencode'] as const;
export type Agent = (typeof AGENTS)[number];
// The agent where nothing names another: a session's, the plugin's install, and always among the agents of a config.
export const DEFAULT_AGENT = 'claude' satisfies Agent;
export const HOSTS: Record<Agent, Host> = { claude, codex, antigravity, opencode };
const isAgent = (name: string | undefined): name is Agent => (AGENTS as readonly (string | undefined)[]).includes(name);

// Whether the agent name can run a worker in workerPermissionMode mode.
export const runs = (name: string, mode: string) => isAgent(name) && HOSTS[name].modes.includes(mode);

export type Worker = { agent: Agent; mode?: string; model?: string; effort?: string };

// The worker a session provider's start options name; throws a usage error for a value its agent does not take.
export function workerOf(values: { agent?: string | undefined; 'permission-mode'?: string | undefined; model?: string | undefined; effort?: string | undefined }): Worker {
  const { agent, 'permission-mode': mode, model } = values;
  if (!isAgent(agent)) throw new Error(`usage: --agent must be one of ${AGENTS.join(', ')}`);
  const host = HOSTS[agent];
  if (mode !== undefined && !host.modes.includes(mode)) throw new Error(`usage: --permission-mode must be one of ${host.modes.join(', ')} for ${agent}`);
  // A flow step, bench configuration or start command may name a model and no effort.
  const effort = values.effort ?? (model === undefined ? undefined : host.defaultEffort ?? undefined);
  const problem = (model === undefined ? null : host.modelProblem(model)) ?? (effort === undefined ? null : host.effortProblem(effort));
  if (problem !== null) throw new Error(`usage: ${problem}`);
  return { agent, ...(mode === undefined ? {} : { mode }), ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}
