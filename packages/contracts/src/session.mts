// The session contract (docs/decisions/0009-providers-by-capability.md, docs/providers/session.md#command): a session provider is a
// command with start, status, stop, continue, cleanup and capabilities subcommands. This file names the built-in providers, the
// capability flags `capabilities` prints and the JSON `status` prints, and types the worker host and tools the watcher calls in its own
// process (docs/providers/session.md#worker-host) with the containers, cleanup and regenerate records they pass; run.mts runs a
// configured provider, registry.mts holds the hosts.
import type { Question } from '@cedarloom/shared/question';
import type { Agent } from '@cedarloom/hosts/registry';
import type { RepositoryProvider } from './tracker.mts';

// A secret of the user config, named by a file or a command and never held, and the GitHub App whose key one names; approve: the watcher
// opens a flow run's pull request as the App and approves it under the owner's login once it may merge it.
export type Secret = { file: string } | { command: string[] };
export type GithubApp = { client: string; key: Secret; approve?: boolean };

// A GitHub App's bot login and rights, and for each repository asked about the rights of its installation there and whether that covers every repository of
// the account; null where the App is not installed on it.
export type AppRights = { login: string; permissions: Record<string, string>; repos: Record<string, { permissions: Record<string, string>; all: boolean } | null> };

// The built-in providers by name; run.mts finds each one's script.
export const PROVIDERS = ['plain', 'terminal', 'orca'];

// The capability flags a session provider's `capabilities --agent <agent>` prints, each true or false; an optional one it leaves out is
// false.
const CAPABILITY_KEYS = ['permissionMode', 'plugins', 'worktreesBesideClone', 'terminalCommand', 'needsYou', 'limit', 'link', 'account'] as const;
// read: start takes --read <folder>, each a folder of earlier flow steps' outputs and a ticket's pictures the worker may read and never write.
// note: continue takes --note-file <path>, a text the new run's brief ends with.
const OPTIONAL_CAPABILITY_KEYS = ['worktree', 'read', 'note'] as const;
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
// failed status that ends as a refused start (docs/providers/session.md#command); lastOutput: when a running worker's agent last put
// anything out (ISO), null where the provider cannot tell.
export type Limit = { agent: Agent; resetsAt: string | null };
export type Status = { job?: string; status: 'running' | 'needs-you' | 'done' | 'failed' | 'stopped'; worktree?: string; branch?: string; sandbox?: string; repo?: string; temp?: string; session?: SessionLink | null; result: { question: Question | null; default?: unknown; done?: unknown; reason: string | null; rerun?: string | null; summary?: string | null; drafts?: unknown[]; selectedIndex?: number; filed?: unknown; decisionChange?: string | null } | null; reason?: string; limit?: Limit; refused?: true; nudge?: true; lastOutput?: string | null };

// containers: those a cleanup removes, each with its label folder that matched, whether it runs (running, paused or restarting), when
// it was created or last stopped, whichever is later (ms, NaN when unread), and which image repositories were built for it; kept: a
// line for each engine it cannot list and each container a later step keeps.
export type Containers = { containers: { engine: string; id: string; name: string; folder: string; running: boolean; created: number; ended: number; built: (repository: string) => boolean }[]; kept: string[] };

// A cleanup that removes nothing: its reason, or for a dry run whether it would remove the worktree, and whether a salvage would take it.
export type Kept = { job: string; removed: false; reason?: string; dryRun?: true; wouldRemove?: true; salvage?: true | string };

// The job a regenerate job's spec file describes: the conflicting generated files it takes from the base, the commands that regenerate
// them and the gate (the project config's flow.points.followUp.conflict), the base's branch name, the head the watcher checked, the dev container config
// the base holds, and the container engine for --docker-path, null for the dev container CLI's default.
type ContainerSpec = { files: string[]; commands: string[]; gate: string; base: string; head: string; config: string; engine: string | null };
// The job of the owner's own commands (flow.points.followUp.redCiFix and conflictFix), which run on this machine: files as above, none
// for red checks, where nothing is merged; run, each command as a program and its arguments; input, the JSON each reads on stdin;
// message, its commit's; signed: the commit must be signed.
type FixSpec = { files: string[]; run: string[][]; input: Record<string, unknown>; message: string; signed: boolean; head: string };
export type RegenerateSpec = ContainerSpec | FixSpec;

// The worker host of a session provider: what the watcher asks of one provider's workers in its own process (registry.mts
// workerHost). alive: whether a job's worker still runs, null where the provider cannot tell from this machine; it throws where the
// provider's record of the job cannot be read.
export type WorkerHost = { alive: (job: string) => boolean | null };
// The worker tools every session provider's jobs share (registry.mts workerTools): the containers a job's worker started (listing,
// stopping, removal, one call of their engine), what keeps a worktree from cleanup (operations, hiddenFiles), the worker files of a
// worktree and their exclusion from commits (clearRun, writeBrief, writeMeter, excludeIn, result, pullRequestFields, meter, excluded), and the origin a sandboxed
// worker's own repository takes (sandboxOrigin).
type Git = (...args: string[]) => string;
export type WorkerTools = {
  jobContainers: (folders: string[], engines?: string[], jobOf?: (folder: string) => string | undefined) => Containers;
  stopContainers: (found: Containers) => { stopped: string[]; kept: string[] };
  removeContainers: (found: Containers, shared?: { watched: Set<string>; engines: string[] }, only?: Set<string>) => { stopped: string[]; removed: string[]; images: string[]; volumes: string[]; kept: string[] };
  // Removes the job folder id of root as a provider's cleanup does, its unsaved work saved to salvage first; reason: why it stays. dryRun: what it would do. worktree: why the worktree alone stays.
  removeJob: (root: string, id: string, job: { repo: string; worktree: string; gitDir: string; branch: string; sandbox?: string; given?: string }, mode: { dryRun: true } | { salvage: string }) => { removed: boolean; reason?: string; salvaged?: string; worktree?: string; wouldRemove?: true; salvage?: true | string; containers?: { removed: string[]; kept: string[]; stopped?: string[]; images?: string[]; volumes?: string[] } };
  removeFolderImages: (parents: string[], engines: string[], now: number) => { images: string[]; kept: string[] };
  engine: (file: string, args: string[]) => string;
  operations: (worktree: string, git: Git) => string[];
  // Whether the worktree of the job folder id of root lies, by its real path, where a start makes one: in the state folder or beside its clone; null: elsewhere.
  placed: (root: string, id: string, job: { repo: string; worktree: string }) => 'state' | 'clone' | null;
  hiddenFiles: (git: Git) => number;
  clearRun: (worktree: string) => void;
  writeBrief: (worktree: string, brief: string) => void;
  writeMeter: (worktree: string, line: string) => void;
  excludeIn: (worktree: string, excluded: string[]) => void;
  sandboxOrigin: (repo: string, url: string, provider: string) => string;
  result: string;
  pullRequestFields: string;
  screenshots: string;
  flowDraft: string;
  meter: string;
  excluded: string[];
  // The GitHub App of the user config's workers.tokens.github, or null for none or a token, its <slug>[bot] login, and what opens a pull
  // request of repo as the App.
  configuredApp: () => GithubApp | null;
  appBotLogin: (app: GithubApp) => string;
  // The secret source names, the value at key of the config doc.
  configSecret: (key: string, source: unknown, doc: Record<string, unknown>) => string;
  // The token workers.tokens names for a repository or issue provider, null for none.
  providerToken: (provider: string) => string | null;
  asApp: (app: GithubApp, repo: string) => Pick<RepositoryProvider, 'createPullRequest'>;
};
