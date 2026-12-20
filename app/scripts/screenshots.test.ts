import { describe, expect, it } from 'vitest';
import { baselineOf, importsOf } from './screenshots.ts';

describe('baselineOf', () => {
  it('maps a view screenshot to its baseline of project and platform', () => {
    expect(
      baselineOf('packages/ui/test-results/board-the-queue-view-in-both-schemes-firefox/queue-dark-actual.png'),
    ).toBe('packages/ui/e2e/board.spec.ts-snapshots/queue-dark-firefox-linux.png');
  });

  it('maps a showcase screenshot to the docs folder', () => {
    expect(
      baselineOf(
        'packages/ui/test-results/showcase-board-filtered-in-the-light-scheme-showcase/board-filtered-light-actual.png',
      ),
    ).toBe('docs/screenshots/board-filtered-light.png');
  });

  it('refuses a file outside the test results', () => {
    expect(() => baselineOf('packages/ui/e2e/board.spec.ts-snapshots/queue-dark-firefox-linux.png')).toThrow();
  });
});

describe('importsOf', () => {
  const lacking = new Set([
    'packages/ui/e2e/board.spec.ts-snapshots/new-view-firefox-linux.png',
    'docs/screenshots/new.png',
  ]);
  const exists = (baseline: string) => !lacking.has(baseline);

  it('takes each -actual.png and each baseline the checkout lacks, nothing else', () => {
    expect(
      importsOf(
        [
          'e2e-screenshots-firefox/packages/ui/test-results/board-the-queue-view-firefox/queue-dark-actual.png',
          'e2e-screenshots-firefox/packages/ui/test-results/board-the-queue-view-firefox/queue-dark-diff.png',
          'e2e-screenshots-firefox/packages/ui/e2e/board.spec.ts-snapshots/new-view-firefox-linux.png',
          'e2e-screenshots-firefox/packages/ui/e2e/board.spec.ts-snapshots/queue-dark-firefox-linux.png',
          'e2e-screenshots/docs/screenshots/new.png',
          'e2e-screenshots/docs/screenshots/board-light.png',
          'e2e-screenshots/packages/ui/e2e/other/new.png',
        ],
        exists,
      ),
    ).toEqual([
      [
        'e2e-screenshots-firefox/packages/ui/test-results/board-the-queue-view-firefox/queue-dark-actual.png',
        'packages/ui/e2e/board.spec.ts-snapshots/queue-dark-firefox-linux.png',
      ],
      [
        'e2e-screenshots-firefox/packages/ui/e2e/board.spec.ts-snapshots/new-view-firefox-linux.png',
        'packages/ui/e2e/board.spec.ts-snapshots/new-view-firefox-linux.png',
      ],
      ['e2e-screenshots/docs/screenshots/new.png', 'docs/screenshots/new.png'],
    ]);
  });
});
