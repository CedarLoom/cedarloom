import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionNotices } from '../core/action-log.mts';
import { retain } from '../watcher/cleanup.mts';
import { guardCommand } from './guard-helper.mjs';

const TOKEN = `ghp_${'a'.repeat(36)}`;
const stateHome = () => mkdtempSync(join(tmpdir(), 'action-log-'));
const watcherDir = (home) => join(home, 'cedarloom', 'watcher');
const lines = (home) => readdirSync(watcherDir(home)).filter((n) => n.startsWith('actions-')).flatMap((n) => readFileSync(join(watcherDir(home), n), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));

test('action log: the guard records each outward call with its action, kind and refusal, masked, and skips reads', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('git status', env);
  assert.deepEqual(readdirSync(home), []);
  await guardCommand(`gh issue comment 1 --body "${TOKEN}"`, env);
  await guardCommand('npm install left-pad', env);
  await guardCommand('gh pr merge 3 --squash', env);
  await guardCommand(`curl -H "Authorization: Bearer ${TOKEN}" -X POST https://example.com`, env);
  assert.deepEqual(lines(home).map(({ action, kind, refused, command }) => ({ action, kind, refused, command })), [
    { action: 'unclassified', kind: 'gh issue comment', refused: false, command: 'gh issue comment 1 --body [redacted]' },
    { action: 'dependencies', kind: 'npm install', refused: false, command: 'npm install left-pad' },
    { action: 'merge', kind: 'gh pr merge', refused: true, command: 'gh pr merge 3 --squash' },
    { action: 'unclassified', kind: 'curl', refused: false, command: 'curl -H [redacted] -X POST https://example.com' },
  ]);
});

test('action log: a new unclassified kind is noticed once, with its examples', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('gh issue comment 1 --body one', env);
  await guardCommand('gh issue comment 2 --body two', env);
  await guardCommand('npm install left-pad', env);
  const [notice, ...more] = actionNotices(env);
  assert.deepEqual(more, []);
  for (const part of ['gh issue comment', 'gh issue comment 1 --body one', 'gh issue comment 2 --body two']) assert.ok(notice.includes(part), notice);
  assert.deepEqual(actionNotices(env), []);
  await guardCommand('gh issue comment 3 --body three', env);
  assert.deepEqual(actionNotices(env), []);
});

test('action log: the watcher deletes the files of days before watch.logDays and keeps the others', () => {
  const dir = watcherDir(stateHome());
  mkdirSync(dir, { recursive: true });
  for (const day of ['2026-05-31', '2026-06-01']) writeFileSync(join(dir, `actions-${day}.jsonl`), '');
  assert.deepEqual(retain(dir, join(dir, '..'), '2026-06-01T12:00:00.000Z'), ['1 action logs']);
  assert.deepEqual(readdirSync(dir), ['actions-2026-06-01.jsonl']);
});
