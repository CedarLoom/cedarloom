// The pipeline runner: `node run.mts <job folder>` runs each step after the job's last finished one, in order (docs/pipeline.md).
// It prints the run's outcome as JSON and exits 0 when every step is done.
import { spawnSync } from 'node:child_process';
import { appendFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escaped } from '../watcher/policy.mjs';
import { jobFile, readJob, STEPS, writeJson } from './job.mts';
import { outcomeOf, type Outcome } from './outcome.mts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TAIL = 60;
// shortcut: one limit for every step, enough for the issue and worktree steps with their retries; a step that runs a session needs its own.
const TIMEOUT = 600_000;

// steps and dir name the step scripts, <dir>/<step>.mts; the tests pass their own.
export function runJob(folder: string, steps: readonly string[] = STEPS, dir = HERE): Outcome {
  const job = readJob(folder);
  for (const step of steps.slice(steps.indexOf(job.step ?? '') + 1)) {
    const started = Date.now();
    const r = spawnSync(process.execPath, [join(dir, `${step}.mts`), folder], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: TIMEOUT, killSignal: 'SIGKILL', windowsHide: true });
    // The step's log is its stderr; output that is no outcome joins it, so the tail shows what the step printed.
    const outcome = !r.error && r.status === 0 ? outcomeOf(r.stdout) : null;
    const log = [r.stderr, r.error?.message, r.signal ? `ended by ${r.signal}` : '', outcome ? '' : r.stdout].filter(Boolean).map((part) => String(part).trimEnd()).join('\n');
    writeFileSync(jobFile(folder, `${step}.log`), `${log.split('\n').slice(-TAIL).join('\n')}\n`);
    const result: Outcome = outcome ?? { kind: 'needs-owner', reason: `the ${step} step ${!r.error && r.status === 0 ? 'printed no outcome' : 'failed'}; its last ${TAIL} log lines are in ${step}.log` };
    appendFileSync(jobFile(folder, 'steps.jsonl'), `${JSON.stringify({ step, ...result, at: new Date(started).toISOString(), seconds: Math.round((Date.now() - started) / 1000) })}\n`);
    switch (result.kind) {
      case 'done':
        writeJson(folder, 'job.json', { ...job, step });
        break;
      case 'refused':
      case 'needs-owner':
        return result;
      default: {
        const unknown: never = result;
        throw new Error(`unhandled outcome ${JSON.stringify(unknown)}`);
      }
    }
  }
  return { kind: 'done' };
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    const [folder, ...rest] = process.argv.slice(2);
    if (folder === undefined || rest.length) throw new Error('usage: node run.mts <job folder>');
    const outcome = runJob(resolve(folder));
    console.log(JSON.stringify(outcome));
    if (outcome.kind !== 'done') process.exitCode = 1;
  } catch (e) {
    console.error(escaped(String((e as Error).message)));
    process.exitCode = 1;
  }
}
