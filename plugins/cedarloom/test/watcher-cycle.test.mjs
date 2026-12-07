import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('watcher: a job whose job folder is gone leaves jobs.json, holds no slot and ends as failed', async () => {
  const state = mkdtempSync(join(tmpdir(), 'watcher-cycle-'));
  process.env.XDG_STATE_HOME = state;
  const dir = join(state, 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // A coordinator's worker without a pull request, its job folder in plain-adapter/ removed by a clean-up.
  const job = { job: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', runtime: 'plain', repo: 'o/r', branch: 'fix/1-x', issue: 1, started: '2026-12-07T10:00:00Z' };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job]));
  const { cycle } = await import('../watcher/cedarloom.mts');
  const lines = [];
  const print = console.log;
  console.log = (line) => lines.push(line);
  try {
    cycle({ seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), redIssued: new Map() });
  } finally { console.log = print; }
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
  assert.deepEqual(lines.filter((l) => l.includes(job.job)).map((l) => l.replace(/^\S+ /, '')), [`o/r: worker ${job.job}: job folder gone, dropped`]);
  assert.deepEqual(readFileSync(join(dir, 'outcomes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).outcome), ['failed']);
});
