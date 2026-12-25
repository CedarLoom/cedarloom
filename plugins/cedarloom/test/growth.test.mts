import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitAt, initRepo } from '../../../packages/shared/test/git-repo.mts';

const script = fileURLToPath(new URL('../skills/workflow/scripts/growth.mts', import.meta.url));

test('growth: a fix round stops only past both limits, without generated files, moved files or what the base moved', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'growth-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  initRepo(repo);
  const git = gitAt(repo);
  const write = (file: string, lines: number) => writeFileSync(join(repo, file), Array.from({ length: lines }, (_, i) => `${file} ${i}\n`).join(''));
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'x'); return String(git('rev-parse', 'HEAD')).trim(); };
  const growth = (before: string) => { const r = spawnSync(process.execPath, [script, 'main', before], { cwd: repo, encoding: 'utf8' }); return [r.status, r.stdout.split('\n')[0]]; };
  write('base.txt', 400);
  commit();
  git('branch', '-M', 'main');
  git('checkout', '-qb', 'task');
  write('a.txt', 40);
  const small = commit();
  write('a.txt', 140);
  commit();
  assert.deepEqual(growth(small), [0, 'the change had 40 changed lines before the round and has 140 now (+100)']);
  write('a.txt', 300);
  const first = commit();
  // 150 is half of 300, the limit itself.
  write('b.txt', 150);
  write('pnpm-lock.yaml', 5000);
  write('uv.lock', 5000);
  const second = commit();
  assert.deepEqual(growth(first), [0, 'the change had 300 changed lines before the round and has 450 now (+150)']);
  write('b.txt', 151);
  const third = commit();
  assert.deepEqual(growth(first), [1, 'the change had 300 changed lines before the round and has 451 now (+151)']);
  assert.deepEqual(growth(second), [0, 'the change had 450 changed lines before the round and has 451 now (+1)']);
  // A merge of the base is no growth.
  git('checkout', '-q', 'main');
  write('other.txt', 900);
  commit();
  git('checkout', '-q', 'task');
  git('merge', '-q', '--no-edit', 'main');
  assert.deepEqual(growth(third), [0, 'the change had 451 changed lines before the round and has 451 now (+0)']);
  // A moved file counts the lines the move changed.
  git('mv', 'base.txt', 'moved.txt');
  const moved = commit();
  assert.deepEqual(growth(third), [0, 'the change had 451 changed lines before the round and has 451 now (+0)']);
  // The repository's own config lowers a limit.
  writeFileSync(join(repo, 'cedarloom.json'), '{ "flow": { "growth": { "percent": 0, "lines": 0 } } }\n');
  commit();
  assert.deepEqual(growth(moved), [1, 'the change had 451 changed lines before the round and has 452 now (+1)']);
});
