import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { steers } from '../skills/workflow/scripts/behavior-free.mts';
import { initRepo } from './git-repo.mjs';

const script = fileURLToPath(new URL('../skills/workflow/scripts/behavior-free.mts', import.meta.url));
const run = (repo, ...args) => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' });

test('behavior-free: only prose nothing follows, runs or reads is behavior-free', () => {
  const none = () => false;
  for (const path of ['docs/guide.md', 'README.md', 'notes.txt', 'docs/a/b.rst', 'site/page.mdx', 'Guide.ADOC']) assert.equal(steers(path, [], none), null, path);
  const refused = [
    ['src/app.mjs', /not a prose file/],
    ['docs/config.json', /not a prose file/],
    ['plugins/p/skills/workflow/SKILL.md', /folder agents or tools follow/],
    ['docs/references/x.md', /folder agents or tools follow/],
    ['.github/pull_request_template.md', /folder agents or tools follow/],
    ['Agents/notes.md', /folder agents or tools follow/],
    ['commands/run.md', /folder agents or tools follow/],
    ['AGENTS.md', /instructions, a changelog or release notes/],
    ['sub/CLAUDE.md', /instructions/],
    ['CHANGELOG.md', /changelog/],
    ['RELEASE_NOTES.md', /release notes/],
    ['docs/release-notes.txt', /release notes/],
    ['docs/private/a.md', /under sensitivePaths/],
  ];
  for (const [path, why] of refused) assert.match(steers(path, ['docs/private/'], none) ?? '', why, path);
  assert.equal(steers('docs/privateer.md', ['docs/private'], none), null);
  assert.match(steers('docs/guide.md', [], (name) => name === 'guide.md') ?? '', /named by another file/);
});

test('behavior-free: the script passes a branch that changes only such prose, committed, uncommitted or untracked', () => {
  const repo = mkdtempSync(join(tmpdir(), 'behavior-free-'));
  const git = initRepo(repo);
  mkdirSync(join(repo, 'docs'));
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'docs', 'guide.md'), '# Guide\n');
  writeFileSync(join(repo, 'src', 'app.mjs'), 'export const x = 1;\n');
  writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify({ sensitivePaths: ['docs/secret'] }));
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');

  const none = run(repo, '--changed', 'main');
  assert.deepEqual([none.status, none.stdout], [1, 'no change\n']);
  writeFileSync(join(repo, 'docs', 'guide.md'), '# Guide\n\nMore words.\n');
  git('commit', '-qam', 'docs');
  writeFileSync(join(repo, 'notes.txt'), 'n\n');
  const prose = run(repo, '--changed', 'main');
  assert.deepEqual([prose.status, prose.stdout], [0, 'behavior-free: 2 prose files\n']);

  // A code change, even uncommitted, an untracked code file, a sensitive path, and prose code names each keep the review.
  writeFileSync(join(repo, 'src', 'app.mjs'), '// a comment\nexport const x = 1;\n');
  assert.deepEqual([run(repo, '--changed', 'main').status, run(repo, '--changed', 'main').stdout], [1, 'src/app.mjs: not a prose file\n']);
  git('checkout', '-q', '--', 'src/app.mjs');
  writeFileSync(join(repo, 'src', 'new.mjs'), 'export {};\n');
  assert.match(run(repo, '--changed', 'main').stdout, /^src\/new\.mjs: not a prose file$/m);
  rmSync(join(repo, 'src', 'new.mjs'));
  mkdirSync(join(repo, 'docs', 'secret'));
  writeFileSync(join(repo, 'docs', 'secret', 'keys.md'), 'k\n');
  assert.match(run(repo, '--changed', 'main').stdout, /^docs\/secret\/keys\.md: under sensitivePaths$/m);
  rmSync(join(repo, 'docs', 'secret'), { recursive: true });
  writeFileSync(join(repo, 'src', 'load.mjs'), "import { readFileSync } from 'node:fs';\nreadFileSync('docs/GUIDE.md');\n");
  git('add', 'src/load.mjs');
  git('commit', '-qm', 'load', '--', 'src/load.mjs');
  const named = run(repo, '--changed', 'main');
  assert.deepEqual([named.status, named.stdout], [1, 'docs/guide.md: named by another file of the repository, which may read it\n']);

  assert.equal(run(repo, '--changed').status, 2);
  assert.equal(run(repo, 'main').status, 2);
});
