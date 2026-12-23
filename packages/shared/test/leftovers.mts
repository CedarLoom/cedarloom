// Stops the processes a test starts from a sandbox folder that detach out of its reach (the watcher's supervisor, a session runner):
// in t.after, which runs on failure and timeout too. The test env (.github/scripts/plugin-test-env.mjs) fails a test file that leaves one.
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { reap } from '../src/leftovers.mts';
import { signalGroup } from '../src/process-group.mts';

export const stopAfter = (t: TestContext, folder: string) => t.after(() => { reap(folder); });

// Ends the process group a job's recorded worker leads: a session runner and what it started. No pid, or one that is gone, is no group
// (group 0 would be the test runner's own).
export const killGroup = (pid: number | undefined) => { if (pid) signalGroup(pid, 'SIGKILL'); };

// Whether process pid is gone within 5 seconds: a killed process stays in the process table until its parent reaps it.
export async function gone(pid: number): Promise<boolean> {
  for (const end = Date.now() + 5000; ; await sleep(50)) {
    try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return true; }
    if (Date.now() >= end) return false;
  }
}
