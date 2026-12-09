import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('watcher: a job whose job folder is gone leaves jobs.json', async () => {
  const state = mkdtempSync(join(tmpdir(), 'watcher-cycle-'));
  process.env.XDG_STATE_HOME = state;
  const dir = join(state, 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // A coordinator's worker, tracked by its branch, whose job folder in plain-adapter/ a clean-up removed.
  const job = { job: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', runtime: 'plain', repo: 'o/r', branch: 'fix/1-x', issue: 1, started: '2026-12-07T10:00:00Z' };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job]));
  // gh finds no pull request on its branch, so it ends without one.
  const bin = join(state, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const { cycle } = await import('../watcher/cedarloom.mts');
  cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map() });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
});
