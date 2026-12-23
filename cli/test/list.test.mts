import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('list: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['list', '--json'], { name: 'list', json: true }],
  ], [
    ['list', '--yaml'], ['list', '--__proto__']
  ]);
});

test('cli: list prints the session link under the worker row and list --json gives session', () => {
  const { home, cli } = setup('{}\n');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const link = { id: '11111111-2222-3333-4444-555555555555', open: "cd '/tmp/w1' && claude --resume 11111111-2222-3333-4444-555555555555" };
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([
    { job: 'j1', sessionProvider: 'plain', repo: 'o/r', issue: 7, branch: 'feat/7-x', started: '2026-12-09T08:00:00.000Z', session: link },
    { job: 'j2', sessionProvider: 'terminal', repo: 'o/r', pr: 3, branch: 'feat/3-y', started: '2026-12-09T08:00:00.000Z' },
  ]));
  const text = cli('list');
  assert.equal(text.status, 0, text.stderr);
  assert.deepEqual(text.stdout.trim().split('\n'), [
    'o/r issue #7\tplain\trunning\tj1\t-',
    `  ${link.open}`,
    'o/r#3\tterminal\trunning\tj2\t-',
  ]);
  const json = cli('list', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).map((j: { job: unknown; session: unknown }) => [j.job, j.session]), [['j1', link], ['j2', null]]);
});
