import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { baselineOf, codeChangedSince, importsOf, onlyPictures, redShards } from './screenshots.ts';

describe('baselineOf', () => {
  it('maps a view screenshot to its baseline of project and platform', () => {
    expect(
      baselineOf('packages/ui/test-results/board-the-queue-view-in-both-schemes-chromium/queue-dark-actual.png'),
    ).toBe('packages/ui/e2e/board.spec.ts-snapshots/queue-dark-chromium-linux.png');
  });

  it('maps a showcase screenshot to the docs folder', () => {
    expect(
      baselineOf(
        'packages/ui/test-results/showcase-board-filtered-in-the-light-scheme-showcase/board-filtered-light-actual.png',
      ),
    ).toBe('docs/screenshots/board-filtered-light.png');
  });

  it('refuses a file outside the test results', () => {
    expect(() => baselineOf('packages/ui/e2e/board.spec.ts-snapshots/queue-dark-chromium-linux.png')).toThrow();
  });
});

describe('importsOf', () => {
  const lacking = new Set([
    'packages/ui/e2e/board.spec.ts-snapshots/new-view-chromium-linux.png',
    'docs/screenshots/new.png',
  ]);
  const exists = (baseline: string) => !lacking.has(baseline);

  it('takes each -actual.png and each baseline the checkout lacks, nothing else', () => {
    expect(
      importsOf(
        [
          'e2e-screenshots-1/packages/ui/test-results/board-the-queue-view-chromium/queue-dark-actual.png',
          'e2e-screenshots-1/packages/ui/test-results/board-the-queue-view-chromium/queue-dark-diff.png',
          'e2e-screenshots-1/packages/ui/e2e/board.spec.ts-snapshots/new-view-chromium-linux.png',
          'e2e-screenshots-1/packages/ui/e2e/board.spec.ts-snapshots/queue-dark-chromium-linux.png',
          'e2e-screenshots/docs/screenshots/new.png',
          'e2e-screenshots/docs/screenshots/board-light.png',
          'e2e-screenshots/packages/ui/e2e/other/new.png',
        ],
        exists,
      ),
    ).toEqual([
      [
        'e2e-screenshots-1/packages/ui/test-results/board-the-queue-view-chromium/queue-dark-actual.png',
        'packages/ui/e2e/board.spec.ts-snapshots/queue-dark-chromium-linux.png',
      ],
      [
        'e2e-screenshots-1/packages/ui/e2e/board.spec.ts-snapshots/new-view-chromium-linux.png',
        'packages/ui/e2e/board.spec.ts-snapshots/new-view-chromium-linux.png',
      ],
      ['e2e-screenshots/docs/screenshots/new.png', 'docs/screenshots/new.png'],
    ]);
  });
});

describe('codeChangedSince', () => {
  it('names the code committed, edited or added since the run, and no picture', () => {
    const root = mkdtempSync(join(tmpdir(), 'screenshots-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
        {
          cwd: root,
          encoding: 'utf8',
        },
      );
    const write = (file: string, content: string) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), content);
    };
    const all = ['app/a.css', 'app/b.css', 'packages/c.mts', 'app/docs/screenshots/home-dark.png'];
    git('init', '--quiet');
    for (const file of all) write(file, 'before');
    git('add', '.');
    git('commit', '--quiet', '-m', 'run');
    const commit = git('rev-parse', 'HEAD').trim();
    const app = join(root, 'app');

    write('app/docs/screenshots/home-dark.png', 'after');
    write('app/packages/ui/e2e/board.spec.ts-snapshots/new-chromium-linux.png', 'new');
    expect(codeChangedSince(commit, app)).toEqual([]);

    write('app/a.css', 'after');
    git('commit', '--quiet', '-m', 'later', 'app/a.css');
    write('packages/c.mts', 'after');
    write('cli/new.mts', 'new');
    expect(codeChangedSince(commit, app)).toEqual(['app/a.css', 'packages/c.mts', 'cli/new.mts']);
  });
});

describe('redShards', () => {
  const red = { repo: 'o/a', failed: ['app-e2e (2)', 'check'], runs: [{ id: 7, name: 'ci' }] };

  it('gives the run and its red e2e shards', () => {
    expect(redShards(red)).toEqual({ runId: '7', shards: ['2'] });
  });

  it('refuses any other red check, one left out of the list, and a second failed run', () => {
    expect(() => redShards({ ...red, failed: [...red.failed, 'app'] })).toThrow('other checks failed: app');
    expect(() => redShards({ ...red, failedLeftOut: 1 })).toThrow('other checks failed');
    expect(() => redShards({ ...red, runs: [...red.runs, { id: 8, name: 'site' }] })).toThrow('not one failed run');
  });
});

const context = (...errors: string[]) =>
  `# Test info\n\n- Name: board.spec.ts >> the queue\n\n# Error details\n${errors.map((error) => `\n\`\`\`\n${error}\n\`\`\`\n`).join('')}\n# Page snapshot\n\n\`\`\`yaml\n- main\n\`\`\``;

describe('onlyPictures', () => {
  const picture =
    'Error: expect(page).toHaveScreenshot(expected) failed\n\n  812 pixels (ratio 0.01 of all image pixels) are different.\n\n  Snapshot: queue-dark.png\n\nCall log:\n  - Expect "toHaveScreenshot(queue-dark.png)" with timeout 5000ms\n';

  it('holds for changed pictures alone', () => {
    expect(onlyPictures(context(picture, picture))).toBe(true);
  });

  it('fails for another error beside the picture, a picture that never held still, and no error at all', () => {
    expect(onlyPictures(context(picture, 'Error: expect(locator).toBeVisible() failed'))).toBe(false);
    expect(onlyPictures(context(picture.replace('failed\n', 'failed\n\nTimeout: 5000ms\n')))).toBe(false);
    expect(onlyPictures('# Test info\n')).toBe(false);
  });
});
