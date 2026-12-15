import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

const script = fileURLToPath(new URL('../skills/workflow/scripts/gate.mts', import.meta.url));
const gate = (repo, args) => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' });

test('gate exit code: a gate that fails behind its output exits with its code and prints only its failing lines and the log', () => {
  const repo = mkdtempSync(join(tmpdir(), 'gate-repo-'));
  initRepo(repo);
  const { status, stdout } = gate(repo, ['--', 'node', '-e', "console.log('PASS  lint'); console.error('FAIL  tests'); console.log('done'); process.exit(3)"]);
  assert.equal(status, 3);
  const log = stdout.split('\n').map((line) => line.split(' ').at(-1)).find((word) => word.endsWith('gate.log'));
  assert.equal(readFileSync(log, 'utf8'), 'PASS  lint\nFAIL  tests\ndone\n');
  assert.match(stdout, /^FAIL {2}tests$/m);
  assert.doesNotMatch(stdout, /PASS|done/);
});

test('pre-gate changed files: each preGate command runs before the gate on the changed files its pathspecs match', () => {
  const repo = mkdtempSync(join(tmpdir(), 'gate-repo-'));
  const git = initRepo(repo);
  for (const f of ['a.mts', 'b.mts', 'gone.mts']) writeFileSync(join(repo, f), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'b.mts'), 'y\n');
  git('commit', '-qam', 'change b');
  rmSync(join(repo, 'gone.mts'));
  writeFileSync(join(repo, '-c.mts'), 'z\n');
  writeFileSync(join(repo, 'notes.md'), 'n\n');
  // Each command records its arguments and rewrites b.mts, as a formatter does.
  const record = (name) => ({ run: ['node', '-e', `const fs = require('fs'); fs.writeFileSync('${name}', JSON.stringify(process.argv.slice(1))); fs.writeFileSync('b.mts', 'formatted\\n')`] });
  writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify({ preGate: [{ ...record('mts.json'), files: ['*.mts'] }, { ...record('py.json'), files: ['*.py'] }] }));
  const { status, stdout } = gate(repo, ['--changed', 'main', '--', 'node', '-e', "process.exit(require('fs').existsSync('mts.json') ? 0 : 5)"]);
  assert.equal(status, 0, stdout);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, 'mts.json'), 'utf8')), ['b.mts', './-c.mts']);
  assert.equal(existsSync(join(repo, 'py.json')), false);
  assert.match(stdout, /\bb\.mts\b/);
});
