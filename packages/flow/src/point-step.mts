// The runner of a flow point's run and ext steps (packages/config/src/flow.mts POINTS, docs/decisions/0010-flow-as-code.md): one step gets the point's
// input as JSON, on stdin for a run step and in a file of its own, named by its last argument, for an extension's check (packages/extensions/src/run.mts),
// so no process's arguments hold it, and prints its verdict as JSON, { "pass": true | false, "text": "<why, or context>" }, at most
// MAX_OUTPUT bytes. It runs in the point's timeout with no token: only the variables of STEP_ENV, git without the system or global config,
// and gh with an empty config folder. A step that cannot start, crashes, runs out of time, prints more or prints no such verdict ends
// void: each point decides what void means (a hold point holds).
import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv, Refused } from '@cedarloom/config/config';
import { program } from '@cedarloom/shared/git';
import { checkNotAt } from '@cedarloom/extensions/run';
import { POINT_NAMES, POINTS, type PointName, type Points, type PointStep } from '@cedarloom/config/flow';
import { POINT_FILES } from '@cedarloom/shared/run-files';

export const MAX_OUTPUT = 64 * 1024;
// The line GROUP_RUN writes last on its stderr: END_MARK, the run's nonce, and how the command ended (exit <status>, timeout, overflow,
// nostart, stopped or a signal's name).
const END_MARK = 'cedarloom-end ';
// Runs its third argument with the rest as arguments in a process group of its own; after its first argument's milliseconds, once the
// command ends, or once the wrapper is told to stop, it kills that group. Its second argument says where the output goes: pass passes it
// on, drop drops it, and a number keeps at most that many bytes of each stream, passed on at the end; more ends the run. Kept output is
// what was printed until the command itself ended, so a process it set apart from its group, which holds the pipes open, holds up
// nothing. The wrapper reads a nonce on its input before the command starts, which the command never sees (its input is what follows
// the nonce's line, else closed), and writes it in its end line, so no line the command prints, or a process it set apart from its
// group, passes for the end (groupEnd).
export const GROUP_RUN = `const { spawn } = require('node:child_process');
const [, nonce, input] = /^([^\\n]*)\\n?([^]*)$/.exec(require('node:fs').readFileSync(0, 'utf8'));
const [ms, out, file, ...args] = process.argv.slice(1);
const max = Number(out);
const io = out === 'pass' ? 'inherit' : max ? 'pipe' : 'ignore';
const c = spawn(file, args, { stdio: [input ? 'pipe' : 'ignore', io, io], detached: true, windowsHide: true });
const kill = () => { try { process.kill(-c.pid, 'SIGKILL'); } catch { c.kill('SIGKILL'); } };
const kept = [[], []], bytes = [0, 0];
let ended = false;
const end = (code, how) => {
  if (ended) return;
  ended = true;
  clearTimeout(t);
  kill();
  process.stdout.write(Buffer.concat(kept[0]), () => process.stderr.write(Buffer.concat([...kept[1], Buffer.from('\\n${END_MARK}' + nonce + ' ' + how + '\\n')]), () => process.exit(code)));
};
const t = setTimeout(() => end(1, 'timeout'), Number(ms));
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => end(1, 'stopped'));
if (max) [c.stdout, c.stderr].forEach((s, i) => s?.on('data', (d) => { if (ended) return; if ((bytes[i] += d.length) > max) end(1, 'overflow'); else kept[i].push(d); }));
// A command may end without reading its input.
c.stdin?.on('error', () => {}).end(input);
c.on('error', () => end(1, 'nostart'));
c.on('exit', (code, signal) => {
  clearTimeout(t);
  kill();
  const done = () => end(code ?? 1, signal ?? 'exit ' + code);
  if (!max) return done();
  // What the command printed may still wait in the pipes: read until one whole turn of the event loop brings nothing.
  const drain = (seen) => setImmediate(() => { const now = bytes[0] + bytes[1]; if (now === seen) done(); else drain(now); });
  drain(-1);
});`;
// A new nonce for GROUP_RUN's input.
export const groupNonce = (): string => randomBytes(16).toString('hex');
// How a GROUP_RUN command ended, from its wrapper's stderr and the nonce it was given: its exit status, or why it has none (empty where
// the wrapper wrote no end line, as when the sandbox around it refused to start); and the stderr before the end line.
export function groupEnd(stderr: string, nonce: string): { status: number | null; why: string; said: string } {
  const mark = `\n${END_MARK}${nonce} `;
  const at = stderr.lastIndexOf(mark);
  if (at < 0) return { status: null, why: '', said: stderr };
  // The line after the mark alone: a process that left the group may print after it.
  const how = (stderr.slice(at + mark.length).split('\n')[0] ?? '').trim();
  const exit = /^exit (\d+)$/.exec(how);
  return { status: exit ? Number(exit[1]) : null, why: exit ? '' : how, said: stderr.slice(0, at) };
}

// The variables a step keeps; packages/extensions/src/run.mts keeps the same for extension code.
const STEP_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ'];
const EXT = fileURLToPath(new URL('../../extensions/src/ext.mts', import.meta.url));
// The time an ext step's runner gets beyond its check's timeout to start and verify the extension: the check's own timeout, which kills
// its process group, ends first.
const EXT_MARGIN_MS = 15_000;
// The time GROUP_RUN gets beyond a run step's timeout to start and to end the step.
const GROUP_MARGIN_MS = 5000;
// The bytes of changed file names a point's input holds at most (fileList), so a point's input, these names with its other fields, stays
// within about 120,000 bytes for every step.
const MAX_FILES_BYTES = 115_904;

// data: the verdict's whole object, where a point reads more of it (review.findings its raise).
export type StepVerdict = { step: string; verdict: 'pass' | 'fail' | 'void'; text: string; ms: number; data: Record<string, unknown> };

// The hash of a point's steps that a verdict binds: a verdict of other steps is not theirs.
export const stepsHash = (steps: PointStep[]) => createHash('sha256').update(JSON.stringify(steps)).digest('hex');

// A step's name in logs, comments and journal events.
export const stepName = (s: PointStep) => ('ext' in s ? `ext ${s.ext}` : `run ${s.run.join(' ')}`) + ` (${s.layer})`;

// Each ext step of points, in POINTS order: its point, extension id, check and layer, whether it is attached (ext run would start its
// check there: packages/extensions/src/run.mts checkNotAt), and why not (null where it is).
export function extensionChecks(points: Points, env: NodeJS.ProcessEnv = process.env) {
  return POINT_NAMES.flatMap((point) => {
    const [step = '', at = ''] = point.split('.');
    const steps = (points as unknown as Record<string, Record<string, unknown>>)[step]?.[at];
    return (Array.isArray(steps) ? (steps as PointStep[]) : []).flatMap((s) => {
      if (!('ext' in s)) return [];
      const [extension = '', check = ''] = s.ext.split('/');
      const why = checkNotAt(s.ext, point, env);
      return [{ point, extension, check, layer: s.layer, attached: why === null, why }];
    });
  });
}

// The environment a step runs in: STEP_ENV from env, git with no system or global config and no prompt, gh with the empty folder gh as
// its config, so no token of this machine reaches the step.
export function stepEnv(env: NodeJS.ProcessEnv, gh: string): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(STEP_ENV.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]]])));
  return { ...kept, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: '0', GH_CONFIG_DIR: gh };
}

// The verdict a step printed, or why it is none.
function verdictOf(out: string): { pass: boolean; text: string; data: Record<string, unknown> } | string {
  let v: unknown;
  try { v = JSON.parse(out); } catch { return 'its output is no JSON'; }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return 'its output is no JSON object';
  const { pass, text } = v as Record<string, unknown>;
  if (typeof pass !== 'boolean') return 'its output has no pass: true or false';
  if (text !== undefined && typeof text !== 'string') return 'its text is no string';
  return { pass, text: text ?? '', data: v as Record<string, unknown> };
}

// Runs step of point in cwd with input. A run step runs through GROUP_RUN: it ends when its own process does, and what it left in its
// process group ends with it. The ext runner, our own code, gets the variables it needs to find the extension store; it runs the check
// itself in a step environment and a process group of its own, which a kill of the runner would leave behind, so GROUP_RUN never runs it.
export function runStep(point: PointName, step: PointStep, input: unknown, cwd: string, env: NodeJS.ProcessEnv = process.env): StepVerdict {
  const name = stepName(step);
  const started = Date.now();
  const end = (verdict: StepVerdict['verdict'], text: string, data: Record<string, unknown> = {}): StepVerdict => ({ step: name, verdict, text, ms: Date.now() - started, data });
  const gh = mkdtempSync(join(tmpdir(), 'cedarloom-step-'));
  try {
    const json = JSON.stringify(input);
    const own = stepEnv(env, gh);
    const ms = POINTS[point].timeout * 1000;
    const late = `ran past ${POINTS[point].timeout} seconds`, long = `printed more than ${MAX_OUTPUT} bytes`;
    const options = { cwd, encoding: 'utf8', windowsHide: true } as const;
    let r: SpawnSyncReturns<string>, ended: ReturnType<typeof groupEnd>;
    if ('ext' in step) {
      const [id = '', check = ''] = step.ext.split('/');
      // Its temporary files, the check's input file among them, go in the step's folder, which the finally below removes even when the
      // runner was killed.
      const childEnv = { ...own, TMPDIR: gh, ...(env['XDG_STATE_HOME'] ? { XDG_STATE_HOME: env['XDG_STATE_HOME'] } : {}), ...(env['CEDARLOOM_STATE_DIR'] ? { CEDARLOOM_STATE_DIR: env['CEDARLOOM_STATE_DIR'] } : {}) };
      r = spawnSync(process.execPath, [EXT, 'run', id, check, '--point', point], { ...options, env: childEnv, input: json, maxBuffer: MAX_OUTPUT, timeout: ms + EXT_MARGIN_MS, killSignal: 'SIGKILL' });
      ended = { status: r.status, why: r.signal ?? '', said: r.stderr ?? '' };
    } else {
      const file = program(step.run[0] ?? '', env['PATH']);
      if (!file) return end('void', `${step.run[0]} not found on PATH`);
      const nonce = groupNonce();
      // GROUP_RUN holds the step to its limits. The outer ones only stop a wrapper that hangs, by a signal on which it kills the group too.
      r = spawnSync(process.execPath, ['-e', GROUP_RUN, String(ms), String(MAX_OUTPUT), file, ...step.run.slice(1)], { ...options, env: own, input: `${nonce}\n${json}`, maxBuffer: 2 * MAX_OUTPUT, timeout: ms + GROUP_MARGIN_MS, killSignal: 'SIGTERM' });
      ended = groupEnd(r.stderr ?? '', nonce);
    }
    const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ETIMEDOUT' || ended.why === 'timeout') return end('void', late);
    if (code === 'ENOBUFS' || ended.why === 'overflow') return end('void', long);
    if (r.error) return end('void', r.error.message);
    if (ended.why === 'nostart') return end('void', 'did not start');
    const err = ended.said.trim().split('\n').at(-1) ?? '';
    if (ended.status !== 0) return end('void', `${ended.why ? `ended by ${ended.why}` : ended.status === null ? 'ended without saying how' : `exit ${ended.status}`}${err ? `: ${err}` : ''}`);
    const v = verdictOf(r.stdout);
    return typeof v === 'string' ? end('void', v) : end(v.pass ? 'pass' : 'fail', v.text, v.data);
  } finally {
    try { rmSync(gh, { recursive: true, force: true }); } catch { /* left to the system's cleanup */ }
  }
}

// The changed files of a point's input: names as far as their JSON fits MAX_FILES_BYTES, and filesLeftOut, the count of the others.
export function fileList(names: string[]): { files: string[]; filesLeftOut?: number } {
  let bytes = 2, listed = 0;
  while (listed < names.length && (bytes += Buffer.byteLength(JSON.stringify(names[listed])) + 1) <= MAX_FILES_BYTES) listed++;
  return { files: names.slice(0, listed), ...(listed < names.length ? { filesLeftOut: names.length - listed } : {}) };
}

// git's output in the checkout, trimmed; a failure is refused with git's own message.
export function gitOut(git: string, args: string[]): string {
  try {
    return execFileSync(git, ['-c', 'core.fsmonitor=false', ...args], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }).trim();
  } catch (e) {
    throw new Refused(`git ${args.join(' ')} failed: ${String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()}`);
  }
}

// Appends text to file, never through a link or into a FIFO.
export function appendTo(file: string, text: string) {
  const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
  try { appendFileSync(fd, text); } finally { closeSync(fd); }
}

// Writes record as one JSON line to name in POINT_FILES of the checkout top, kept out of commits, never through a link.
export const writePoint = (git: string, top: string, name: string, record: Record<string, unknown>) => writeKept(git, top, `${POINT_FILES}/${name}`, `${JSON.stringify(record)}\n`, POINT_FILES);

// Writes text to file, a path of the checkout top, kept out of commits (keptOut by rule), never through a link.
export function writeKept(git: string, top: string, file: string, text: Buffer | string, rule = file) {
  keptOut(git, top, file, rule);
  const fd = openSync(join(top, file), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
  try { writeFileSync(fd, text); } finally { closeSync(fd); }
}

// Keeps file, a path of the checkout top, out of commits: makes its folder and the one above, never through a link, then adds rule, file
// or a folder that holds it, to the repository's info/exclude where git does not ignore file yet. The check runs on file in its made
// folder, so a .gitignore rule that keeps a folder in counts. A session provider excludes rule before the worker starts, also where the
// git folder is read-only.
export function keptOut(git: string, top: string, file: string, rule: string) {
  const folder = join(top, dirname(file));
  for (const f of [dirname(folder), folder]) {
    mkdirSync(f, { recursive: true });
    if (!lstatSync(f).isDirectory()) throw new Refused(`${f} is no folder`);
  }
  const ignored = () => { try { gitOut(git, ['-C', top, 'check-ignore', '-q', '--', file]); return true; } catch { return false; } };
  if (!ignored()) exclude(git, rule);
  if (!ignored()) throw new Refused(`${file} would enter commits: a .gitignore rule keeps it in; fix that first`);
}

// Adds path to the repository's info/exclude.
function exclude(git: string, path: string) {
  const exclude = resolve(gitOut(git, ['rev-parse', '--git-path', 'info/exclude']));
  let listed = '';
  // The workers share this git directory: a FIFO in its place must not make the read wait.
  let fd: number | undefined;
  try { fd = openSync(exclude, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Refused(`${exclude}: ${(e as Error).message}`); }
  if (fd !== undefined) {
    try {
      if (!fstatSync(fd).isFile()) throw new Refused(`${exclude} is no regular file`);
      listed = readFileSync(fd, 'utf8');
    } finally { closeSync(fd); }
  }
  const rule = `/${path}`;
  if (listed.split(/\r?\n/).includes(rule)) return;
  try {
    mkdirSync(dirname(exclude), { recursive: true });
    appendTo(exclude, `${listed && !listed.endsWith('\n') ? '\n' : ''}${rule}\n`);
  } catch (e) { throw new Refused(`${exclude}: ${(e as Error).message}`); }
}
