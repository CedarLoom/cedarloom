// Stops the processes a test starts from a sandbox folder that detach out of its reach (the watcher's supervisor, a session runner):
// in t.after, which runs on failure and timeout too. The test env (.github/scripts/plugin-test-env.mjs) fails a test file that leaves one.
import { reap } from '../core/leftovers.mts';

export const stopAfter = (t, folder) => t.after(() => { reap(folder); });

// Ends the process group a job's recorded worker leads: a session runner and what it started. No pid, or one that is gone, is no group
// (kill(-0) would end the test runner's own).
export const killGroup = (pid) => { if (pid) try { process.kill(-pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; } };
