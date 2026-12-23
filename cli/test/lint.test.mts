import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('lint: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['lint'], { name: 'lint', path: process.cwd(), json: false }],
    [['lint', '--json', 'repo'], { name: 'lint', path: resolve('repo'), json: true }],
  ], [
    ['lint', 'a', 'b'], ['lint', '--yaml'], ['lint', '--json', '--json'], ['lint', '']
  ]);
});

test('cli: lint passes the skills linter\'s findings and exit status through', () => {
  const { home, cli } = setup('{}');
  const repo = join(home, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'CLAUDE.md'), '@docs/missing.md\n');
  const out = cli('lint', repo, '--json');
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).findings.map((f: { rule: unknown; file: unknown; line: unknown }) => [f.rule, f.file, f.line]), [['import', 'CLAUDE.md', 1]]);
  writeFileSync(join(repo, 'CLAUDE.md'), 'Rules.\n');
  const clean = cli('lint', repo, '--json');
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout).findings, []);
  const missing = cli('lint', join(repo, 'missing'), '--json');
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, '{"error":{"code":"failed","params":{}}}\n');
});
