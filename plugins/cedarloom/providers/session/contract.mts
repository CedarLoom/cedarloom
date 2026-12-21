// The session contract (docs/decisions/0009-providers-by-capability.md, docs/providers/session.md#command): a session provider is a
// command with start, status, stop, continue, cleanup and capabilities subcommands. This file names the built-in providers, the
// capability flags `capabilities` prints and the JSON `status` prints; run.mts runs a configured provider.
import type { AppSource } from '../../core/config.mts';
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

// containers: those a cleanup removes, each with its label folder that matched, whether it runs (running, paused or restarting), when
// it was created or last stopped, whichever is later (ms, NaN when unread), and which image repositories were built for it; kept: a
// line for each engine it cannot list and each container a later step keeps.
export type Containers = { containers: { engine: string; id: string; name: string; folder: string; running: boolean; created: number; ended: number; built: (repository: string) => boolean }[]; kept: string[] };

// A cleanup that removes nothing: its reason, or for a dry run whether it would remove the worktree, and whether a salvage would take it.
export type Kept = { job: string; removed: false; reason?: string; dryRun?: true; wouldRemove?: true; salvage?: true | string };

// The job a regenerate job's spec file describes: the conflicting generated files it takes from the base, the commands that regenerate
// them and the gate (the project config's flow.points.followUp.conflict), the base's branch name, the head the watcher checked, the dev container config
// the base holds, and the container engine for --docker-path, null for the dev container CLI's default.
export type RegenerateSpec = { files: string[]; commands: string[]; gate: string; base: string; head: string; config: string; engine: string | null };

// The worker host: what the watcher calls on the workers of a session provider, in its own process (registry.mts holds the
// built-in providers' host). program: a program from an absolute folder of PATH; running: whether a job's worker still runs;
// readJob: a job's job.json under root; jobContainers, stopContainers, removeContainers and engine: the containers a job's worker
// started, and one call of their engine; operations and hiddenFiles: what keeps a worktree from cleanup; clearRun and excludeIn: the
// worker files of a worktree and their exclusion from commits; sandboxOrigin: the origin a sandboxed worker's own repository takes;
// configuredApp and appBotLogin: the GitHub App a sandboxed worker's token comes from, and its bot login; result, pullRequestFields
// and excluded: the worker files a worktree holds.
type Git = (...args: string[]) => string;
export type WorkerHost = {
  program: (name: string) => string;
  running: (job: { pid: number; started: string }) => boolean;
  readJob: <T>(root: string, id: string) => T;
  jobContainers: (folders: string[], engines?: string[], jobOf?: (folder: string) => string | undefined) => Containers;
  stopContainers: (found: Containers) => { stopped: string[]; kept: string[] };
  removeContainers: (found: Containers, shared?: { watched: Set<string>; engines: string[] }, only?: Set<string>) => { stopped: string[]; removed: string[]; images: string[]; volumes: string[]; kept: string[] };
  engine: (file: string, args: string[]) => string;
  operations: (worktree: string, git: Git) => string[];
  hiddenFiles: (git: Git) => number;
  clearRun: (worktree: string) => void;
  excludeIn: (worktree: string, excluded: string[]) => void;
  sandboxOrigin: (repo: string, url: string, provider: string) => string;
  configuredApp: () => AppSource['app'] | null;
  appBotLogin: (app: AppSource['app']) => string;
  result: string;
  pullRequestFields: string;
  excluded: string[];
};
