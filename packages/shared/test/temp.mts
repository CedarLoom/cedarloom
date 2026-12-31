// One run folder holds the temp folders: importing this moves the temp folder of the process and its children into it, and the process that
// made it removes it on exit, on failure and on a signal too. A killed process leaves it for a later run. check.mjs makes one for all its
// steps; a `node --test` of its own makes one per test file, as the runner's parent process loads no --import.
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Node 26 rounds retryDelay down to seconds, so less than 1000 does not wait.
const remove = (folder: string) => rmSync(folder, { recursive: true, force: true, maxRetries: 2, retryDelay: 1000 });

// Run folders older than a day whose process has ended: another user's, or one that cannot be removed, stays and fails nothing.
function sweep(base: string): void {
  for (const name of readdirSync(base)) {
    const pid = Number(/^cl-run-(\d+)-/.exec(name)?.[1]);
    if (!pid) continue;
    try {
      const folder = join(base, name), { mtimeMs, uid } = statSync(folder);
      if (Date.now() - mtimeMs < 86_400_000 || uid !== (process.getuid?.() ?? uid)) continue;
      try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') remove(folder); }
    } catch { /* gone meanwhile, or not ours to remove */ }
  }
}

// A real-engine test (CEDARLOOM_ENGINE_TEST) keeps the temp folder Podman finds its machine by.
if (!process.env['CEDARLOOM_ENGINE_TEST'] && !(process.env['CL_TEST_RUN'] && existsSync(process.env['CL_TEST_RUN']))) {
  const base = tmpdir();
  sweep(base);
  const run = mkdtempSync(join(base, `cl-run-${process.pid}-`));
  Object.assign(process.env, { CL_TEST_RUN: run, TMPDIR: run, TEMP: run, TMP: run });
  process.on('exit', () => remove(run));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { remove(run); process.kill(process.pid, signal); });
}

/** A new folder of this run, its name starting with prefix. */
export const testFolder = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));
