import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('logs: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['logs'], { name: 'logs', follow: false, lines: 50 }],
    [['logs', '-n', '5', '-f'], { name: 'logs', follow: true, lines: 5 }],
    [['logs', '--level', 'warn', '--since', '24h'], { name: 'logs filtered', args: ['--level', 'warn', '--since', '24h', '-n', '50'] }],
    [['logs', '--json', '--level', 'warn'], { name: 'logs json', args: ['--level', 'warn', '-n', '50'] }],
    [['logs', '--json', '--since', '7d', '--level', 'warn'], { name: 'logs json', args: ['--since', '7d', '--level', 'warn', '-n', '50'] }],
  ], [
    ['logs', '-f', '--json'], ['logs', '--json', '--json'], ['logs', '-f', '--level', 'warn'], ['logs', '-n'], ['logs', '-n', '-5'],
    ['logs', '-x'], ['logs', '-fn', '5']
  ]);
});

test('cli: logs prints the last lines of the watcher log, or that there is none', () => {
  const { home, cli } = setup('{}');
  const none = cli('logs');
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout.trim().split('\n').length, 1);
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'watcher.log'), 'a\nb\nc\n');
  const out = cli('logs', '-n', '2');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, 'b\nc\n');
});

test('cli: logs --level and --since print the matching lines of the watcher log as plain lines', () => {
  const { home, cli } = setup('{}');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const lines = [`${ago(30)} error o/r: old`, `${ago(2)} info o/r: fine`, `${ago(1)} error o/r#1: broke`];
  writeFileSync(join(dir, 'watcher.log'), `${lines.join('\n')}\n`);
  const out = cli('logs', '--level', 'error', '--since', '24h');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, `${lines[2]}\n`);
});
