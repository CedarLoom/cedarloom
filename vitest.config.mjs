// The Vitest settings of every test file in the repository; .github/scripts/check.mjs adds the coverage flags.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Vitest stops each test process with SIGTERM, which skips the exit handler that removes its temp folder: the test processes
// make theirs inside one folder of this run, which this process removes when the run ends.
const run = mkdtempSync(join(tmpdir(), 'cl-test-run-'));
Object.assign(process.env, { TMPDIR: run, TEMP: run, TMP: run });
process.on('exit', () => rmSync(run, { recursive: true, force: true }));

export default defineConfig({
  test: {
    // Each test file runs in its own process, which loads the test environment first.
    execArgv: ['--import', fileURLToPath(new URL('.github/scripts/plugin-test-env.mjs', import.meta.url))],
    // Tests spawn git, hooks and whole watcher cycles: no time limit, as under node:test; a test that needs one sets it.
    testTimeout: 0,
    hookTimeout: 0,
    // Node.js loads the test files and the .mts scripts itself, with its own type stripping, as it runs them for users.
    experimental: { viteModuleRunner: false, nodeLoader: false },
  },
});
