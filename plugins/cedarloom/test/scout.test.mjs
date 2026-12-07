import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BadInput, Refused, parseSources, prepare } from '../skills/scout/scout.mts';
import { GIT } from '../skills/debloat/token-budget.mjs';

const repo = () => {
  const root = mkdtempSync(join(tmpdir(), 'scout-'));
  execFileSync(GIT, ['init', '-q', root]);
  return root;
};

test('parseSources reads the three source forms and the watch list', () => {
  const parsed = parseSources([
    'Unconfirmed',
    '## Sources',
    '- `cc-changelog`: Claude Code changelog, `anthropics/claude-code` `CHANGELOG.md`',
    '- `orca-releases`: Orca, releases, `stablyai/orca` releases',
    '- `orca-docs`: Orca docs, https://orca.dev/docs',
    '## Watch list',
    '- Code Mode',
  ].join('\n'));
  assert.deepEqual(parsed, {
    unconfirmed: true,
    sources: [
      { id: 'cc-changelog', name: 'Claude Code changelog', repo: 'anthropics/claude-code', file: 'CHANGELOG.md' },
      { id: 'orca-releases', name: 'Orca, releases', releases: 'stablyai/orca' },
      { id: 'orca-docs', name: 'Orca docs', url: 'https://orca.dev/docs' },
    ],
    watch: ['Code Mode'],
  });
});

test('parseSources refuses a source a shell or a fetch could misread', () => {
  for (const where of ['`a/b` `../secret`', '`a/b; rm -rf ~` releases', 'http://example.com', 'https://localhost/x', 'https://localhost./x', 'https://127.0.0.1/x', 'https://[::1]/x', 'file:///etc/passwd']) {
    assert.throws(() => parseSources(`## Sources\n- \`x\`: X, ${where}`), BadInput, where);
  }
});

test('prepare keeps the folder out of git and refuses a link or tracked files', () => {
  const root = repo();
  prepare(root);
  assert.match(readFileSync(join(root, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

  const negated = repo();
  writeFileSync(join(negated, '.gitignore'), '.cedarloom/scout/*\n!.cedarloom/scout/report-2026*.md\n');
  prepare(negated);
  assert.match(readFileSync(join(negated, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

  const linked = repo();
  mkdirSync(join(linked, '.cedarloom'));
  symlinkSync(tmpdir(), join(linked, '.cedarloom/scout'));
  assert.throws(() => prepare(linked), Refused);

  const tracked = repo();
  mkdirSync(join(tracked, '.cedarloom/scout'), { recursive: true });
  writeFileSync(join(tracked, '.cedarloom/scout/sources.md'), '## Sources\n');
  execFileSync(GIT, ['-C', tracked, 'add', '-f', '.cedarloom/scout/sources.md']);
  assert.throws(() => prepare(tracked), Refused);

  const linkExclude = repo();
  const target = join(linkExclude, 'target.txt');
  writeFileSync(target, 'keep\n');
  const exclude = join(linkExclude, '.git/info/exclude');
  rmSync(exclude, { force: true });
  symlinkSync(target, exclude);
  assert.throws(() => prepare(linkExclude), { code: 'ELOOP' });
  assert.equal(readFileSync(target, 'utf8'), 'keep\n');
});
