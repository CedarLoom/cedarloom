import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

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
