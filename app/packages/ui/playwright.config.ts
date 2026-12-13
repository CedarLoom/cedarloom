import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: process.env['CI'] !== undefined,
  // The screenshots are those of CI's Linux runner: other systems render fonts differently, so only CI compares them.
  ignoreSnapshots: process.env['CI'] === undefined,
  // A missing baseline is written beside the test; CI's e2e job then fails, and its artifact holds the file.
  updateSnapshots: 'missing',
  reporter: 'list',
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'], testIgnore: 'showcase.spec.ts' },
    { name: 'firefox', use: devices['Desktop Firefox'], testIgnore: 'showcase.spec.ts' },
    // The screenshots of README.md and the site, in the one folder both read.
    {
      name: 'showcase',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        locale: 'en-US',
        timezoneId: 'UTC',
      },
      testMatch: 'showcase.spec.ts',
      snapshotPathTemplate: '{testDir}/../../../site/static/img/screenshots/{arg}{ext}',
    },
  ],
});
