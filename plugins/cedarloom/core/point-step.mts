// The runner of a flow point's run and ext steps (core/flow.mts POINTS, docs/decisions/0010-flow-as-code.md): one step gets the point's
// input as JSON, on stdin for a run step and as its last argument for an extension's check (extensions/run.mts), and prints its verdict
// as JSON, { "pass": true | false, "text": "<why, or context>" }, at most MAX_OUTPUT bytes. It runs in the point's timeout with no token:
// only the variables of STEP_ENV, git without the system or global config, and gh with an empty config folder. A step that cannot start,
// crashes, runs out of time, prints more or prints no such verdict ends void: each point decides what void means (a hold point holds).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program } from './git.mts';
import { POINTS, type PointName, type PointStep } from './flow.mts';

export const MAX_OUTPUT = 64 * 1024;
// The variables a step keeps; extensions/run.mts keeps the same for extension code.
const STEP_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ'];
const EXT = fileURLToPath(new URL('../extensions/ext.mts', import.meta.url));
// The time an ext step's runner gets beyond its check's timeout to start and verify the extension: the check's own timeout, which kills
// its process group, ends first.
const EXT_MARGIN_MS = 15_000;
// The most bytes of input an ext step takes: it goes as one argument, which Linux caps at 128 KiB, past the runner's other arguments.
export const MAX_EXT_INPUT = 120_000;

// data: the verdict's whole object, where a point reads more of it (review.findings its raise).
export type StepVerdict = { step: string; verdict: 'pass' | 'fail' | 'void'; text: string; ms: number; data: Record<string, unknown> };
// The folder of a checkout where a session's point steps leave their output, one JSON file each, which the watcher records as artifacts
// of the job's run (watcher/run-journal.mts). It stays out of commits as the verdicts file does.
export const POINT_FILES = '.cedarloom/points';

// A step's name in logs, comments and journal events.
export const stepName = (s: PointStep) => ('ext' in s ? `ext ${s.ext}` : `run ${s.run.join(' ')}`) + ` (${s.layer})`;

// The environment a step runs in: STEP_ENV from env, git with no system or global config and no prompt, gh with the empty folder gh as
// its config, so no token of this machine reaches the step.
export function stepEnv(env: NodeJS.ProcessEnv, gh: string): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(STEP_ENV.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]]])));
  return { ...kept, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: '0', GH_CONFIG_DIR: gh };
}

// The verdict a step printed, or why it is none.
export function verdictOf(out: string): { pass: boolean; text: string; data: Record<string, unknown> } | string {
  let v: unknown;
  try { v = JSON.parse(out); } catch { return 'its output is no JSON'; }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return 'its output is no JSON object';
  const { pass, text } = v as Record<string, unknown>;
  if (typeof pass !== 'boolean') return 'its output has no pass: true or false';
  if (text !== undefined && typeof text !== 'string') return 'its text is no string';
  return { pass, text: text ?? '', data: v as Record<string, unknown> };
}

// Runs step of point in cwd with input. The ext runner, our own code, gets the variables it needs to find the extension store; it runs
// the check itself in a step environment.
export function runStep(point: PointName, step: PointStep, input: unknown, cwd: string, env: NodeJS.ProcessEnv = process.env): StepVerdict {
  const name = stepName(step);
  const started = Date.now();
  const end = (verdict: StepVerdict['verdict'], text: string, data: Record<string, unknown> = {}): StepVerdict => ({ step: name, verdict, text, ms: Date.now() - started, data });
  const gh = mkdtempSync(join(tmpdir(), 'cedarloom-step-'));
  try {
    const json = JSON.stringify(input);
    const own = stepEnv(env, gh);
    let file: string | undefined, args: string[], childEnv: NodeJS.ProcessEnv;
    if ('ext' in step) {
      if (Buffer.byteLength(json) > MAX_EXT_INPUT) return end('void', `its input is over ${MAX_EXT_INPUT} bytes, more than an extension's check takes`);
      const [id = '', check = ''] = step.ext.split('/');
      file = process.execPath;
      args = [EXT, 'run', id, check, '--point', point, '--input', json];
      childEnv = { ...own, ...(env['XDG_STATE_HOME'] ? { XDG_STATE_HOME: env['XDG_STATE_HOME'] } : {}) };
    } else {
      file = program(step.run[0] ?? '', env['PATH']) ?? undefined;
      args = step.run.slice(1);
      childEnv = own;
      if (!file) return end('void', `${step.run[0]} not found on PATH`);
    }
    const r = spawnSync(file, args, { cwd, env: childEnv, input: 'ext' in step ? '' : json, encoding: 'utf8', maxBuffer: MAX_OUTPUT, timeout: POINTS[point].timeout * 1000 + ('ext' in step ? EXT_MARGIN_MS : 0), killSignal: 'SIGKILL', windowsHide: true });
    const err = (r.stderr ?? '').trim().split('\n').at(-1) ?? '';
    if (r.error) return end('void', (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `ran past ${POINTS[point].timeout} seconds` : (r.error as NodeJS.ErrnoException).code === 'ENOBUFS' ? `printed more than ${MAX_OUTPUT} bytes` : r.error.message);
    if (r.status !== 0) return end('void', `${r.signal ? `ended by ${r.signal}` : `exit ${r.status}`}${err ? `: ${err}` : ''}`);
    const v = verdictOf(r.stdout);
    return typeof v === 'string' ? end('void', v) : end(v.pass ? 'pass' : 'fail', v.text, v.data);
  } finally {
    rmSync(gh, { recursive: true, force: true });
  }
}
