// The session contract (docs/decisions/0009-providers-by-capability.md, docs/providers/session.md#command): a session provider is a
// command with start, status, stop, continue, cleanup and capabilities subcommands. This file names the built-in providers, the
// capability flags `capabilities` prints and the JSON `status` prints; run.mts runs a configured provider.
import type { Question } from '../../core/question.mts';
import type { Agent } from '../agent/contract.mts';

// The providers that ship in this folder, each as <name>.mts.
export const PROVIDERS = ['plain', 'terminal', 'orca'];

// The capability flags a session provider's `capabilities --agent <agent>` prints, each true or false; an optional one it leaves out is
// false.
const CAPABILITY_KEYS = ['permissionMode', 'plugins', 'worktreesBesideClone', 'terminalCommand', 'needsYou', 'limit', 'link', 'account'] as const;
// read: start takes --read <folder>, each a folder of earlier flow steps' outputs the worker may read and never write.
const OPTIONAL_CAPABILITY_KEYS = ['worktree', 'read'] as const;
export type Capabilities = Record<(typeof CAPABILITY_KEYS)[number], boolean> & Partial<Record<(typeof OPTIONAL_CAPABILITY_KEYS)[number], boolean>>;

// A worker's own session link in a provider's status: the tool's session id and a shell command that shows it.
export type SessionLink = { id: string; open: string };

// Parses a provider's capabilities JSON object; throws if a key is missing, but an optional one, or not a boolean.
export function parseCapabilities(raw: unknown): Capabilities {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('capabilities printed no JSON object');
  const obj = raw as Record<string, unknown>;
  for (const key of [...CAPABILITY_KEYS, ...OPTIONAL_CAPABILITY_KEYS]) {
    if (typeof obj[key] !== 'boolean' && !(obj[key] === undefined && (OPTIONAL_CAPABILITY_KEYS as readonly string[]).includes(key))) throw new Error(`capabilities: ${key} must be true or false`);
  }
  return Object.fromEntries([...CAPABILITY_KEYS, ...OPTIONAL_CAPABILITY_KEYS].map((key) => [key, obj[key] === true])) as Capabilities;
}

// limit: the run stopped at its agent's usage limit, with the reset its output named; refused: the agent refused the worker's work, a
// failed status that ends as a refused start (docs/providers/session.md#command).
export type Limit = { agent: Agent; resetsAt: string | null };
export type Status = { job?: string; status: 'running' | 'needs-you' | 'done' | 'failed' | 'stopped'; worktree?: string; branch?: string; sandbox?: string; repo?: string; temp?: string; session?: SessionLink | null; result: { question: Question | null; default?: unknown; done?: unknown; reason: string | null; rerun?: string | null; summary?: string | null; drafts?: unknown[]; selectedIndex?: number; filed?: unknown } | null; reason?: string; limit?: Limit; refused?: true; nudge?: true };
