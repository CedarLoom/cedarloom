import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Tests are added with the code they cover, so a package may have none yet.
    passWithNoTests: true,
    // Tests that commit to the store flush the disk, which takes several seconds per test on Windows runners.
    testTimeout: 20_000,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'packages/*/src/**/*.test.ts',
            'packages/*/scripts/**/*.test.ts',
            'scripts/**/*.test.ts',
            'site/scripts/**/*.test.mts',
          ],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // ui is measured by its e2e tests, not by coverage.
      include: ['packages/{core,use-cases,app}/src/**/*.{ts,js}'],
      exclude: ['**/*.test.ts', '**/*.d.ts', 'packages/*/src/messages/catalog.ts'],
      reporter: ['text-summary', 'lcovonly'],
      // Floors per package in percent of lines, fixed at 80 by the handbook's Testing rules (Windows skips tests).
      thresholds: {
        'packages/core/src/**': { lines: 80 },
        'packages/use-cases/src/**': { lines: 80 },
        'packages/app/src/**': { lines: 80 },
      },
    },
  },
});
