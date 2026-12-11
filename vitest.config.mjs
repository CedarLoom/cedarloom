// The Vitest settings of every test file in the repository; .github/scripts/check.mjs adds the coverage flags.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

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
