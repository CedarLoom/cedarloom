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
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
  ],
});
