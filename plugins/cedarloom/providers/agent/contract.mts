// The agent providers (docs/decisions/0009-providers-by-capability.md): one file per agent CLI beside this one, with its notes as
// <agent>-notes.md. A worker runs on any of them, on OpenCode experimentally. Every session provider checks its --agent,
// --permission-mode, --model and --effort here (docs/providers/session.md#command). run.mts runs the model lists.
import type { SECRETS } from '../../core/config.mts';
import { antigravity } from './antigravity.mts';
import { claude } from './claude.mts';
import { codex } from './codex.mts';
import { opencode } from './opencode.mts';

// The agents a candidate names, and the provider of each: the watcher starts workers on each, and each has a usage reader.
export const AGENTS = ['claude', 'codex', 'antigravity', 'opencode'] as const;
export type Agent = (typeof AGENTS)[number];

// Claude Code's models and efforts. Rank for "never lower": the model first, then the effort. An effort below medium is refused on every agent.
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['medium', 'high', 'xhigh', 'max'];
export const rank = (c: { model: string; effort?: string | undefined }) => MODELS.indexOf(c.model) * EFFORTS.length + EFFORTS.indexOf(c.effort ?? '');
// Claude Code's permission modes (https://code.claude.com/docs/en/permission-modes) without plan, which does no work headless; the
// session providers accept the same list.
export const WORKER_MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];

// The efforts Codex takes.
export const CODEX_EFFORTS = ['medium', 'high', 'xhigh'];
// An OpenCode model is provider/model; its variant goes in effort.
export const OPENCODE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export type Window = { pct: number; resetsAt: number | null };
export type Windows = { five: Window | null; seven: Window | null };
// The used percent at which an account stops taking starts: fiveHour for its 5-hour windows, weekly for its 7-day windows, the model
// windows' included.
export type Lines = { fiveHour: number; weekly: number };
// active: the account a start runs on; disabled: held out of rotation by the switcher; status: ok, or why the reading does not count;
// age: seconds since the reading; name: the account's name in its provider, never an email address; models: the windows of one model,
// by its lower-case name as a candidate names it, with group, the quota its windows share with the group's other models, where the
// reader names one; kind: 'api-key' for an account that pays per use and has no usage windows, else a subscription's; held: the signed-in account at its usage limit, which a start that picks its account passes over; lines: the account's own lines where the accounts provider gives them, else the agent's lines of the user config apply.
export type Account = Windows & { agent: Agent; id: string; name?: string; active: boolean; disabled: boolean; status: string; age: number; models: Record<string, Windows & { group?: string }>; lines?: Lines; held?: true; kind?: 'api-key' };
// hold: the reader's lines are unreadable, so the agent's starts wait.
export type AgentUsage = { agent: Agent; reader: string; state: 'read'; accounts: Account[] } | { agent: Agent; reader: string; state: 'unknown'; why: string; hold?: true };
export type Worker = { agent: Agent; mode?: string; model?: string; effort?: string };

// program: the CLI the agent runs. models: the model names it lists from its program file, where it has a list. reviewRun: the
// read-only command line of a reviewer on it, where it runs one: it runs in the folder of review.txt, which is its stdin, and prints
// JSON, from which reviewAnswer reads the review (null when it holds none), unoffered whether the run ended because the agent offered
// no such model at that moment, and limitOf its usage-limit end.
type Common = { program: string; models?: (file: string) => Promise<string[]>; reviewRun?: (model: string, effort: string | undefined) => string[]; reviewAnswer?: (output: string) => string | null; unoffered?: (output: string) => boolean };
// flags: the CLI's own options for the worker's mode, model and effort. args: the arguments after its program for a worker that
// starts on text: print runs one turn, writes JSON with its usage to stdout and ends; session stays open for a person to watch and
// answer; extra holds further Claude Code options (--settings, --resume). prompt: the worker's first prompt from text. limitOf: a run's
// end at the agent's usage limit, read from its own JSON output, with the reset time it names (ms, null when it names none); null for
// any other end; at: when the output was last written. limitInText: the same patterns matched against plain terminal output (for session
// providers reading terminal output), where the agent prints a text limit message. readUsage: the agent's usage reading, which never throws. refuseBranchHooks
// and refuseUntrustedHooks throw where a worker on the agent would run hooks of the branch or the main checkout (branch: its worktree,
// or its commit and a git ls-tree -z lister; main: the main checkout), or would run without the CedarLoom hooks. refuseHooksOff
// throws where a worker started with the agent's flags would run without the CedarLoom hooks. token: the user config key under workers
// of a sandboxed worker's token and the variable its CLI reads it from (experimental: true when untested live); an agent without one runs in no sandbox but none.
export type WorkerProvider = Common & {
  flags: (w: Worker) => string[];
  args: (w: Worker, how: 'print' | 'session', text: string, extra?: string[]) => string[];
  prompt: (text: string) => string;
  limitOf: (output: string, at: number) => { resetsAt: number | null } | null;
  limitInText?: (output: string, at: number) => { resetsAt: number | null } | null;
  readUsage: (now: number) => Promise<AgentUsage>;
  refuseBranchHooks: (branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) => void;
  refuseUntrustedHooks?: () => void;
  refuseHooksOff?: () => void;
  token?: { key: Exclude<typeof SECRETS[number], 'signingKey'>; env: string; experimental?: true };
};

const PROVIDERS: Record<Agent, WorkerProvider> = { claude, codex, antigravity, opencode };
export const agent = (name: Agent): WorkerProvider => PROVIDERS[name];

// An effort below medium in an Antigravity slug's suffix or an OpenCode variant, and a vendor model name.
export const LOW = /(?:^|-)(?:minimal|low)$/i;
export const VENDOR_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// The config loader's workerPermissionMode values, models and efforts check every start. Codex, Antigravity and OpenCode run a worker
// unattended in auto and bypassPermissions only.
const UNATTENDED = ['auto', 'bypassPermissions'];

// Whether the agent name can run a worker in workerPermissionMode mode.
export const runs = (name: string, mode: string) => name === 'claude' || ((AGENTS as readonly string[]).includes(name) && UNATTENDED.includes(mode));

// The worker a session provider's start options name; throws a usage error for a value its agent does not take.
export function workerOf(values: { agent?: string | undefined; 'permission-mode'?: string | undefined; model?: string | undefined; effort?: string | undefined }): Worker {
  const { agent: name, 'permission-mode': mode, model } = values;
  // A flow step, bench configuration or start command may name a model and no effort: Claude's 5.6 models default to medium.
  const effort = values.effort ?? (name === 'claude' && model !== undefined ? 'high' : undefined);
  if (!(AGENTS as readonly string[]).includes(name as string)) throw new Error(`usage: --agent must be one of ${AGENTS.join(', ')}`);
  const a = name as Agent;
  if (mode !== undefined && !(WORKER_MODES.includes(mode) && runs(a, mode))) throw new Error(`usage: --permission-mode must be one of ${(a === 'claude' ? WORKER_MODES : UNATTENDED).join(', ')} for ${a}`);
  const modelOk = a === 'claude' ? MODELS.includes(model ?? '') : (a === 'opencode' ? OPENCODE_MODEL : VENDOR_MODEL).test(model ?? '');
  if (model !== undefined && !modelOk) throw new Error(`usage: --model must be ${a === 'claude' ? `one of ${MODELS.join(', ')}` : a === 'opencode' ? 'provider/model of letters, digits, ., _, :, - and /' : 'a model name of letters, digits, ., _, : and -'} for ${a}`);
  if (model !== undefined && a === 'antigravity' && LOW.test(model)) throw new Error('usage: --model names an effort below medium');
  if (effort !== undefined && a === 'antigravity') throw new Error('usage: --effort is for claude, codex and opencode: an Antigravity model name holds its effort');
  if (effort !== undefined && a === 'opencode' && !(VENDOR_MODEL.test(effort) && !LOW.test(effort))) throw new Error('usage: --effort must be a variant name of letters, digits, ., _, : and -, not below medium, for opencode');
  if (effort !== undefined && (a === 'claude' || a === 'codex') && !(a === 'claude' ? EFFORTS : CODEX_EFFORTS).includes(effort)) throw new Error(`usage: --effort must be one of ${(a === 'claude' ? EFFORTS : CODEX_EFFORTS).join(', ')} for ${a}`);
  return { agent: a, ...(mode === undefined ? {} : { mode }), ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}
