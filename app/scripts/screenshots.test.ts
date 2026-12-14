import { describe, expect, it } from 'vitest';
import { baselineOf } from './screenshots.ts';

describe('baselineOf', () => {
  it('maps a view screenshot to its baseline of project and platform', () => {
    expect(
      baselineOf('packages/ui/test-results/views-the-queue-view-in-both-schemes-firefox/queue-dark-actual.png'),
    ).toBe('packages/ui/e2e/views.spec.ts-snapshots/queue-dark-firefox-linux.png');
  });

  it('maps a showcase screenshot to the site folder', () => {
    expect(
      baselineOf(
        'packages/ui/test-results/showcase-board-filtered-in-the-light-scheme-showcase/board-filtered-light-actual.png',
      ),
    ).toBe('site/static/img/screenshots/board-filtered-light.png');
  });

  it('refuses a file outside the test results', () => {
    expect(() => baselineOf('packages/ui/e2e/views.spec.ts-snapshots/queue-dark-firefox-linux.png')).toThrow();
  });
});
