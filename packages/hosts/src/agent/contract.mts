// The agent providers (docs/decisions/0009-providers-by-capability.md): one file per agent CLI beside this one, with its notes as
// <agent>-notes.md. A worker runs on any of them, on OpenCode and Copilot CLI experimentally. Every session provider checks its --agent,
// --permission-mode, --model and --effort here (docs/providers/session.md#command). run.mts runs the model lists.
import type { Host } from '../host.mts';
import type { Agent, Worker } from '../registry.mts';
import { antigravity } from './antigravity.mts';
import { claude } from './claude.mts';
import { codex } from './codex.mts';
import { copilot } from './copilot.mts';
import { opencode } from './opencode.mts';

// The hosts' names and rules (packages/hosts).

export type Window = { pct: number; resetsAt: number | null };
// five and seven: the 5-hour and the 7-day window; others: each window of another length, in minutes, as a 30-day one of a free plan.
export type Windows = { five: Window | null; seven: Window | null; others?: TimedWindow[] };
export type TimedWindow = Window & { minutes: number };
// The used percent at which an account stops taking starts: fiveHour for its windows shorter than a day, weekly for the longer ones, the model
// windows' included.
export type Lines = { fiveHour: number; weekly: number };
// active: the account a start runs on; disabled: held out of rotation by the switcher; status: ok, or why the reading does not count;
// age: seconds since the reading; name: the account's name in its provider, never an email address; models: the windows of one model,
// by its lower-case name as a candidate names it, with group, the quota its windows share with the group's other models, where the
// reader names one; kind: 'api-key' for an account that pays per use and has no usage windows, else a subscription's; held: the signed-in account at its usage limit, which a start that picks its account passes over; lines: the account's own lines where the accounts provider gives them, else the agent's lines of the user config apply.
export type Account = Windows & { agent: Agent; id: string; name?: string; active: boolean; disabled: boolean; status: string; age: number; models: Record<string, Windows & { group?: string }>; lines?: Lines; held?: true; kind?: 'api-key' };
// hold: the reader's lines are unreadable, so the agent's starts wait. skipped: the session profile folders the accounts provider named
// that the usage scan does not read, each with why.
export type AgentUsage = { agent: Agent; reader: string; skipped?: string[] } & ({ state: 'read'; accounts: Account[] } | { state: 'unknown'; why: string; hold?: true });

// program: the CLI the agent runs. models: the model names it lists from its program file, where it has a list. reviewRun: the
// read-only command line of a reviewer on it, where it runs one: it runs in the folder of review.txt, which is its stdin, may read
// checkout, the repository under review, where the agent needs it named, and prints JSON, from which reviewAnswer reads the review
// (null when it holds none), unoffered whether the run ended because the agent offered no such model at that moment, and limitOf its
// usage-limit end.
type Common = { program: string; models?: (file: string) => Promise<string[]>; reviewRun?: (model: string, effort: string | undefined, checkout?: string) => string[]; reviewAnswer?: (output: string) => string | null; unoffered?: (output: string) => boolean };
// flags: the CLI's own options for the worker's mode, model and effort. args: the arguments after its program for a worker that
// starts on text: print runs one turn, writes JSON lines with its usage to stdout as it works and ends; session stays open for a person to watch and
// answer; extra holds further Claude Code options (--settings, --resume). prompt: the worker's first prompt from text. limitOf: a run's
// end at the agent's usage limit, read from its own JSON output, with the reset time it names (ms, null when it names none); null for
// any other end; at: when the output was last written. limitInText: the same patterns matched against plain terminal output (for session
// providers reading terminal output), where the agent prints a text limit message. readUsage: the agent's usage reading, which never throws. refuseBranchHooks
// and refuseUntrustedHooks throw where a worker on the agent would run hooks of the branch or the main checkout (branch: its worktree,
// or its commit and a git ls-tree -z lister; main: the main checkout), or would run without the CedarLoom hooks. hookFiles: the paths from
// a project's root, folded, that hold the agent's hooks or the servers it starts, or a link in place of their folder: the watcher starts no
// worker where the branch changed one, until the owner says so (packages/watcher/src/starts/branch-hooks.mts). refuseHooksOff
// throws where a worker started with the agent's flags would run without the CedarLoom hooks; boxed: it runs in a sandbox. session: how
// to open the worker's own session on this machine: its id in the worker's output (null when it names none) and the program's arguments;
// container: whether a container worker's session opens here too. turns: the runs in a worker's output, each with its session id (null
// when it names none of the CLI's form) and whether the run ended its turn while a subagent still ran, which stopped the subagent.
// resume: the arguments of a print run that goes on with such a session on text. modeCheck: a command that shows whether the signed-in
// account has the worker's mode, without a model turn, and why not from its stderr (null: it has it); null for a mode that needs no
// check. unset: the variables of other tools that the CLI would sign in with, which its worker starts without. token: the user config key under workers of a sandboxed worker's token and the variable its CLI reads it from (experimental: true when untested live); an agent without one runs in no sandbox but none.
// said: what one event of a print run's JSON output, which each agent writes as it works, tells a reader: a text for each message and
// tool call, and for the error it ended with; none for any other event. message: for an agent that prints a message in parts, the one
// that starts at events[at] (null: a line that is no event) with the indexes of its parts; null while it goes on, undefined where none starts.
export type WorkerProvider = Common & {
  flags: (w: Worker) => string[];
  args: (w: Worker, how: 'print' | 'session', text: string, extra?: string[]) => string[];
  prompt: (text: string) => string;
  limitOf: (output: string, at: number) => { resetsAt: number | null } | null;
  said: (event: Record<string, unknown>) => string[];
  message?: (events: (Record<string, unknown> | null)[], at: number) => { text: string; parts: number[] } | null | undefined;
  limitInText?: (output: string, at: number) => { resetsAt: number | null } | null;
  readUsage: (now: number) => Promise<AgentUsage>;
  refuseBranchHooks: (branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) => void;
  hookFiles?: RegExp;
  refuseUntrustedHooks?: () => void;
  refuseHooksOff?: (boxed?: boolean) => void;
  session?: { id: (output: string) => string | null; open: (id: string) => string[]; container: boolean };
  turns?: (output: string) => { session: string | null; stopped: boolean }[];
  resume?: (w: Worker, session: string, text: string, extra?: string[]) => string[];
  modeCheck?: (w: Worker) => { args: string[]; problem: (stderr: string) => string | null } | null;
  unset?: string[];
  token?: NonNullable<Host['token']>;
};

const PROVIDERS: Record<Agent, WorkerProvider> = { claude, codex, antigravity, opencode, copilot };
export const agent = (name: Agent): WorkerProvider => PROVIDERS[name];
