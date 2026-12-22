// Stops the processes a test starts from a sandbox folder that detach out of its reach (the watcher's supervisor, a session runner):
// in t.after, which runs on failure and timeout too. The test env (.github/scripts/plugin-test-env.mjs) fails a test file that leaves one.
import type { TestContext } from 'node:test';
import { reap } from '../src/leftovers.mts';
import { signalGroup } from '../src/process-group.mts';

export const stopAfter = (t: TestContext, folder: string) => t.after(() => { reap(folder); });

// Ends the process group a job's recorded worker leads: a session runner and what it started. No pid, or one that is gone, is no group
// (group 0 would be the test runner's own).
export const killGroup = (pid: number | undefined) => { if (pid) signalGroup(pid, 'SIGKILL'); };
