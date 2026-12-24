// What every host's session of a bench run shares: the session's outcome, what it runs on, and what the bench knows of a host beyond
// packages/hosts.
import type { Worker } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import type { Tokens } from '@cedarloom/watcher/bench-lines';

export type Env = Record<string, string | undefined>;
export type Doc = Record<string, unknown>;

// The most of a transcript a retained trial keeps, its end.
export const TRANSCRIPT_MAX = 8 << 20;

// How one session of a run ended: its tokens, account, cap, timeout and error, whether the suite stops (halt), and its tool calls and
// transcript. unmeasured: its error is no fault of the worker, as tokens the scan could not read. refused: its tool calls a hook or the
// permission rules refused, and asked: its question tool's calls, both null where the host's output is not read for them.
export type Session = { tokens: Tokens; account: string | null; capped: boolean; timedOut: boolean; error: string | null; halt: boolean; calls: string; transcript: string; models: string[]; unmeasured?: true; refused: number | null; asked: number | null };

// What a session runs on: its working folder, the run's own folder (dir) and variables, its token cap and time limit, the pinned plugin's
// folder, the extension agent plugin folders, whether its transcript is kept, and who takes its stop function and its log lines.
export type SessionRun = { cwd: string; dir: string; env: Env; cap: number; timeoutMs: number; plugin: string | undefined; plugins: string[]; keep: boolean; onStop: (stop: () => void) => void; log: (line: string) => void };

// session: runs one session of worker w on prompt and counts its tokens. pluginFolders: its workers load a plugin folder a run names, so a
// configuration may pin a CedarLoom version and switch extension agent plugins off. scanned: its tokens come from the usage scan.
// namesAccount: its session names the signed-in account. needsEffort: a candidate on it names an effort.
// unread: why the bench refuses a suite that launches it. installedVersion: the version of the installed CedarLoom its workers load.
export type BenchHost = { session: (w: Worker, prompt: string, run: SessionRun) => Promise<Session>; pluginFolders?: true; scanned?: true; namesAccount?: true; needsEffort?: true; unread?: string; installedVersion?: (env: Env, dir: string) => string | null };
export const usageOf = (u: Doc): Tokens => ({ input_tokens: Number(u['input_tokens']) || 0, output_tokens: Number(u['output_tokens']) || 0, cache_creation_input_tokens: Number(u['cache_creation_input_tokens']) || 0, cache_read_input_tokens: Number(u['cache_read_input_tokens']) || 0 });

export const sumOf = (s: Tokens, t: Tokens): Tokens => ({ input_tokens: s.input_tokens + t.input_tokens, output_tokens: s.output_tokens + t.output_tokens, cache_creation_input_tokens: s.cache_creation_input_tokens + t.cache_creation_input_tokens, cache_read_input_tokens: s.cache_read_input_tokens + t.cache_read_input_tokens });

// What a failed child process wrote to stderr, escaped for the terminal: the message line of an uncaught Node.js error, else its last
// line, else the error's own message.
export const said = (e: unknown) => {
  const lines = String((e as { stderr?: unknown }).stderr ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  return escaped(lines.find((l) => /^\w*Error(?: \[\w+\])?: /.test(l)) ?? lines.at(-1) ?? (e as Error).message);
};
