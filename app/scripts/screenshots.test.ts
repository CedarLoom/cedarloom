import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { baselineOf, codeChangedSince, importsOf } from './screenshots.ts';

describe('baselineOf', () => {
  it('maps a showcase screenshot to the docs folder', () => {
    expect(
      baselineOf(
        'packages/ui/test-results/showcase-board-filtered-in-the-light-scheme-showcase/board-filtered-light-actual.png',
      ),
    ).toBe('docs/screenshots/board-filtered-light.png');
  });

  it('refuses a file outside the test results', () => {
    expect(() => baselineOf('docs/screenshots/board-filtered-light.png')).toThrow();
  });
});

describe('importsOf', () => {
  const lacking = new Set(['docs/screenshots/new.png']);
  const exists = (baseline: string) => !lacking.has(baseline);
  const results = 'e2e-screenshots-1/packages/ui/test-results/showcase-board-in-the-dark-scheme-showcase';

  it('takes each -actual.png and each picture the checkout lacks, nothing else', () => {
    expect(
      importsOf(
        [
          `${results}/board-dark-actual.png`,
          `${results}/board-dark-diff.png`,
          'e2e-screenshots/docs/screenshots/new.png',
          'e2e-screenshots/docs/screenshots/board-light.png',
          'e2e-screenshots/packages/ui/e2e/other/new.png',
        ],
        exists,
      ),
    ).toEqual([
      [`${results}/board-dark-actual.png`, 'docs/screenshots/board-dark.png'],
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
    write('app/docs/screenshots/new-dark.png', 'new');
    expect(codeChangedSince(commit, app)).toEqual([]);

    write('app/a.css', 'after');
    git('commit', '--quiet', '-m', 'later', 'app/a.css');
    write('packages/c.mts', 'after');
    write('cli/new.mts', 'new');
    expect(codeChangedSince(commit, app)).toEqual(['app/a.css', 'packages/c.mts', 'cli/new.mts']);
  });
});
