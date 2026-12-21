// Stops the processes a test starts from a sandbox folder that detach out of its reach (the watcher's supervisor, a session runner):
// in t.after, which runs on failure and timeout too. The test env (.github/scripts/plugin-test-env.mjs) fails a test file that leaves one.
import { reap } from '../core/leftovers.mts';

export const stopAfter = (t, folder) => t.after(() => { reap(folder); });
