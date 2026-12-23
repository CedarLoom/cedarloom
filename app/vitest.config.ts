import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Tests are added with the code they cover, so a package may have none yet.
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['packages/*/src/**/*.test.ts', 'packages/*/scripts/**/*.test.ts', 'scripts/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // ui is measured by its e2e tests, not by coverage.
      include: ['packages/{core,use-cases,app}/src/**/*.{ts,js}'],
      // A contract file only lists readers, which the contract step of the app's check loads.
      exclude: [
        '**/*.test.ts',
        '**/*.d.ts',
        'packages/*/src/messages/catalog.ts',
        'packages/{core,use-cases}/src/contract/**',
      ],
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
