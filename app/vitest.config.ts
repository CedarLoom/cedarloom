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
      // ui has no unit tests: its e2e tests cover it.
      include: ['packages/{core,use-cases,app}/src/**/*.{ts,js}'],
      exclude: ['**/*.test.ts', '**/*.d.ts', 'packages/*/src/messages/catalog.ts'],
      reporter: ['text-summary', 'lcovonly'],
      // Floors per package in percent of lines, the lowest of the CI systems (Windows skips tests); raise one, never lower it.
      thresholds: {
        'packages/core/src/**': { lines: 98 },
        'packages/use-cases/src/**': { lines: 93 },
        'packages/app/src/**': { lines: 94 },
      },
    },
  },
});
