import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

test('cli: choices lists the defaults the watcher took since --since, newest first, skips a line a crash cut off, and a refused --since exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const merge = { at: ago(2), task: 'o/a#10', reason: 'sensitive paths a.txt', ask: 'never', asks: 'critical', choice: 'merge', url: 'https://github.com/o/a/pull/10#issuecomment-1', risk: 'critical' };
  const retry = { at: ago(5), task: 'o/a#7', reason: 'its worker stalled without a pull request', ask: 'elevated', asks: 'always', choice: 'one more build worker', url: 'https://github.com/o/a/issues/7#issuecomment-2', risk: 'medium' };
  const old = { at: ago(30), task: 'o/b#3', reason: 'a question of its worker', ask: 'critical', asks: 'elevated', choice: 'Port 8080.', url: 'https://github.com/o/b/pull/3#issuecomment-3', risk: 'high' };
  // A record written while there were three classes names medium routine.
  writeFileSync(join(watcher, 'choices.jsonl'), `\n${JSON.stringify({ ...retry, risk: 'routine' })}\n${JSON.stringify(old)}\n{"at":"${ago(1)}","task":"o/a#1\n${JSON.stringify(merge)}`);
  const out = cli('choices', '--since', '1d', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [merge, retry]);
  const table = cli('choices');
  assert.equal(table.status, 0, table.stderr);
  assert.deepEqual(table.stdout.split('\n').slice(1, -1).map((l) => l.split(/\s{2,}/)[1]), ['o/a#10', 'o/a#7', 'o/b#3']);
  const refused = cli('choices', '--since', '3w');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^choices: --since takes .* not 3w$/m);
});
