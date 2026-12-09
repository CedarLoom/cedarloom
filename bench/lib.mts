// Shared parts of the bench scripts: the arms, task and result files, and child processes run without a shell.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { LINE_5H, LINE_7D } from '../plugins/cedarloom/skills/coordinate/account-usage.mts';
import type { Window } from '../plugins/cedarloom/skills/coordinate/host-usage.mts';

export const BENCH = import.meta.dirname;
export const ROOT = resolve(BENCH, '..');
export const ARMS = ['vanilla', 'rules', 'minimal', 'full'] as const;
export type Arm = (typeof ARMS)[number];

export type Task = {
  dir: string;
  id: string;
  type: string;
  pr: number;
  issues: number[];
  start: string;
  merge: string;
  files: string[];
  acceptance: { ref: string; paths: string[]; command: string[] };
};

export type Result = {
  task: string; type: string; arm: Arm; model: string; effort: string; pass: number; date: string;
  claude_code_version: string | null; bench_commit: string; session_id: string | null;
  accepted: boolean | null; regressions: number | null; stopped: boolean; ok: boolean | null; invalid: boolean | null;
  input_tokens: number | null; cache_read_input_tokens: number | null; cache_creation_input_tokens: number | null; output_tokens: number | null;
  total_cost_usd: number | null; wall_ms: number; turns: number | null; tool_calls: number | null;
  diff_lines_outside: number | null; review_calls: number | null; review_findings: number | null;
  timeout_min: number; run_dir: string;
};

// Why a campaign stops before its next run at the active account's reading, or null to go on: the watcher's usage lines.
export function lineStop(id: string, five: Window, seven: Window): string | null {
  if (five.pct >= LINE_5H) return `account ${id} is at ${five.pct}% of its 5-hour window, at or above the line ${LINE_5H}%`;
  if (seven.pct >= LINE_7D) return `account ${id} is at ${seven.pct}% of its 7-day window, at or above the line ${LINE_7D}%`;
  return null;
}

const SHA = /^[0-9a-f]{40}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.length > 0);
// A repository path: relative, no `..` segment, so a copy stays inside the clone.
const repoPath = (p: string) => !isAbsolute(p) && !p.split(/[\\/]/).includes('..');

// A task id under bench/tasks/ or a folder path. Anything task.json does not hold as described throws.
export function readTask(arg: string): Task {
  const dir = /^[\w.-]+$/.test(arg) && existsSync(join(BENCH, 'tasks', arg)) ? join(BENCH, 'tasks', arg) : resolve(arg);
  if (!existsSync(join(dir, 'task.md')) || !statSync(join(dir, 'task.md')).isFile()) throw new Error(`no task.md in ${dir}`);
  const t: unknown = JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8'));
  if (!isObject(t)) throw new Error('task.json is no object');
  const a = t['acceptance'];
  const ok = typeof t['id'] === 'string' && /^[\w.-]+$/.test(t['id']) && typeof t['type'] === 'string'
    && Number.isSafeInteger(t['pr']) && Array.isArray(t['issues']) && t['issues'].every((n) => Number.isSafeInteger(n))
    && typeof t['start'] === 'string' && SHA.test(t['start']) && typeof t['merge'] === 'string' && SHA.test(t['merge'])
    && strings(t['files']) && t['files'].every(repoPath)
    && isObject(a) && typeof a['ref'] === 'string' && SHA.test(a['ref']) && strings(a['paths']) && a['paths'].every(repoPath) && strings(a['command']);
  if (!ok) throw new Error(`task.json in ${dir} needs id, type, pr, issues, start and merge (full commit ids), files and acceptance { ref, paths, command }`);
  return { dir, ...(t as Omit<Task, 'dir'>) };
}

// The results already written; a line that is no JSON object throws, so a broken file is never read as fewer runs.
export function readResults(file: string): Result[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => {
    const r: unknown = JSON.parse(l);
    if (!isObject(r) || typeof r['task'] !== 'string' || typeof r['arm'] !== 'string') throw new Error(`${file} line ${i + 1} is no result`);
    return r as Result;
  });
}

// The child gets only these variables: no CLAUDE_* of a calling session (CLAUDE_CODE_PLUGIN_DIRS would load its plugins) and no GIT_*.
const KEPT = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TMPDIR'];
export const childEnv = (): NodeJS.ProcessEnv => Object.fromEntries(KEPT.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));

// A program by its file in an absolute PATH folder, never by its bare name.
export function program(name: string): string | null {
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, name);
    try { if (statSync(file).isFile()) return file; } catch { /* not in this folder */ }
  }
  return null;
}

type Ran = { code: number | null; stdout: string; stderr: string; timedOut: boolean; ms: number };

// The process groups still running and the temporary folders still kept: each child runs in its own group, which a Ctrl-C of
// the runner does not reach, so on SIGINT or SIGTERM the runner ends the groups and removes the folders itself.
const groups = new Set<number>();
const temps = new Set<string>();
const killGroup = (pid: number) => { try { process.kill(-pid, 'SIGKILL'); } catch { /* the group has ended */ } };
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) process.once(signal, () => {
  for (const pid of groups) killGroup(pid);
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  process.exit(code);
});

// A new temporary folder, removed by removeTemp or on an interrupt.
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.add(dir);
  return dir;
}
export function removeTemp(dir: string) {
  rmSync(dir, { recursive: true, force: true });
  temps.delete(dir);
}

// Runs argv in its own process group without a shell; at the timeout the whole group gets SIGKILL.
export function run(argv: string[], opts: { cwd: string; timeoutMs: number; input?: string; env?: NodeJS.ProcessEnv }): Promise<Ran> {
  const [cmd, ...args] = argv;
  const file = cmd && (isAbsolute(cmd) ? cmd : program(cmd));
  if (!file) return Promise.reject(new Error(`${cmd} is not on PATH`));
  const began = Date.now();
  return new Promise((done, fail) => {
    const child = spawn(file, args, { cwd: opts.cwd, env: opts.env ?? childEnv(), detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const pid = child.pid;
    if (pid !== undefined) groups.add(pid);
    let stdout = '', stderr = '', timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    const timer = setTimeout(() => {
      timedOut = true;
      if (pid !== undefined) killGroup(pid);
    }, opts.timeoutMs);
    const end = () => { clearTimeout(timer); if (pid !== undefined) groups.delete(pid); };
    child.on('error', (e) => { end(); fail(e); });
    child.on('close', (code) => { end(); done({ code, stdout, stderr, timedOut, ms: Date.now() - began }); });
    // A child that exits without reading its input closes the pipe: that is no error of the run.
    child.stdin.on('error', () => {});
    child.stdin.end(opts.input ?? '');
  });
}

// git with hooks and fsmonitor off, so neither the runner's repository nor a clone runs code of its own.
export async function git(cwd: string, args: string[], timeoutMs = 120_000): Promise<string> {
  const r = await run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', ...args], { cwd, timeoutMs, env: { ...childEnv(), GIT_TERMINAL_PROMPT: '0' } });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || (r.timedOut ? 'timed out' : `exit ${r.code}`)}`);
  return r.stdout;
}

// Options of the form --name value; a flag without a value or an unknown option throws.
export function options(argv: string[], known: Record<string, string | undefined>, flags: string[] = []): { values: Record<string, string | undefined>; set: Set<string>; rest: string[] } {
  const values = { ...known }, set = new Set<string>(), rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (!a.startsWith('--')) { rest.push(a); continue; }
    const name = a.slice(2);
    if (flags.includes(name)) { set.add(name); continue; }
    if (!(name in known)) throw new Error(`unknown option ${a}`);
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
    values[name] = v;
  }
  return { values, set, rest };
}

export const whole = (name: string, v: string | undefined, min = 1): number => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min) throw new Error(`--${name} takes a whole number of at least ${min}, not ${v}`);
  return n;
};

export const parseArms = (v: string | undefined): Arm[] => {
  const arms = (v ?? ARMS.join(',')).split(',');
  for (const a of arms) if (!(ARMS as readonly string[]).includes(a)) throw new Error(`--arms takes ${ARMS.join(', ')}, not ${a}`);
  return [...new Set(arms)] as Arm[];
};

// The session's total tokens; null when any part is unread.
export const tokensOf = (r: Result) => (r.input_tokens === null || r.output_tokens === null || r.cache_read_input_tokens === null || r.cache_creation_input_tokens === null ? null : r.input_tokens + r.output_tokens + r.cache_read_input_tokens + r.cache_creation_input_tokens);
