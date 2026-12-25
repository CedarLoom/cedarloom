import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: process.env['CI'] !== undefined,
  // The screenshots are those of CI's Linux runner: other systems render fonts differently, so only CI compares them.
  ignoreSnapshots: process.env['CI'] === undefined,
  // A missing baseline is written beside the test; CI's e2e job then fails, and its artifact holds the file.
  updateSnapshots: 'missing',
  // --shard splits tests, not files, so the one spec file spreads over the shards; each worker starts its own app server.
  fullyParallel: true,
  // CI's shards write blobs that one job merges into the one report (`playwright merge-reports`), and list their own run.
  reporter: process.env['CI'] === undefined ? 'list' : [['blob'], ['list']],
  // Without motion a dialog or drawer opens at once: axe would measure the contrast of a half faded one.
  use: { contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'], testIgnore: 'showcase.spec.ts' },
    // Chromium holds the one baseline of a view, scans it with axe and measures the user's tasks.
    {
      name: 'firefox',
      use: devices['Desktop Firefox'],
      testIgnore: ['showcase.spec.ts', 'tasks-measured.spec.ts'],
      ignoreSnapshots: true,
    },
    // The screenshots of README.md and the app's docs, in docs/screenshots.
    {
      name: 'showcase',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        locale: 'en-US',
        timezoneId: 'UTC',
      },
      testMatch: 'showcase.spec.ts',
      snapshotPathTemplate: '{testDir}/../../../docs/screenshots/{arg}{ext}',
    },
  ],
});
