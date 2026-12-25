import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionNotices, actionOf } from '../src/action-log.mts';
import { retain } from '@cedarloom/watcher/cleanup';
import { guardCommand } from './guard-helper.mts';

const TOKEN = `ghp_${'a'.repeat(36)}`;
const stateHome = () => mkdtempSync(join(tmpdir(), 'action-log-'));
const watcherDir = (home: string) => join(home, 'cedarloom', 'watcher');
const lines = (home: string) => readdirSync(watcherDir(home)).filter((n) => n.startsWith('actions-')).flatMap((n) => readFileSync(join(watcherDir(home), n), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));

test('action log: the guard records each outward call with its action, kind and refusal, masked, and skips reads', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('git status', env);
  assert.deepEqual(readdirSync(home), []);
  await guardCommand(`gh issue comment 1 --body "${TOKEN}"`, env);
  await guardCommand('npm install left-pad', env);
  await guardCommand('gh pr merge 3 --squash', env);
  await guardCommand(`curl -H "Authorization: Bearer ${TOKEN}" -X POST https://example.com`, env);
  assert.deepEqual(lines(home).map(({ at: _at, ...line }) => line), [
    { action: 'unclassified', kind: 'gh issue comment', refused: false, command: 'gh issue comment 1 --body [redacted]' },
    { action: 'dependencies', kind: 'npm install', refused: false, command: 'npm install left-pad' },
    { action: 'merge', kind: 'gh pr merge', refused: true, rule: 'github-merge', answer: 'refuse', layer: 'default', command: 'gh pr merge 3 --squash' },
    { action: 'unclassified', kind: 'curl', refused: false, command: 'curl -H [redacted] -X POST https://example.com' },
  ]);
});

test('action log: a new unclassified kind is noticed once, with its examples', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('gh issue comment 1 --body one', env);
  await guardCommand('gh issue comment 2 --body two', env);
  await guardCommand('npm install left-pad', env);
  const [notice, ...more] = actionNotices(env) as [string, ...string[]];
  assert.deepEqual(more, []);
  assert.ok(notice.includes('`gh issue comment … --body …`'), notice);
  assert.ok(!/one|two/.test(notice), notice);
  assert.deepEqual(actionNotices(env), []);
  await guardCommand('gh issue comment 3 --body three', env);
  assert.deepEqual(actionNotices(env), []);
});

test('action log: a secret-setting call leaves only its shape in the log and the notice, in files private to the user', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  assert.notEqual(await guardCommand('gh secret set FOO --body hunter2hunter2', env), null);
  assert.deepEqual(lines(home).map(({ action, kind, refused, command }) => ({ action, kind, refused, command })), [
    { action: 'unclassified', kind: 'gh secret set', refused: true, command: 'gh secret set … --body …' },
  ]);
  const [notice] = actionNotices(env) as [string];
  assert.ok(!notice.includes('hunter2'), notice);
  const file = readdirSync(watcherDir(home)).find((n) => n.startsWith('actions-'))!;
  assert.equal(statSync(join(watcherDir(home), file)).mode & 0o777, 0o600);
  assert.equal(statSync(join(watcherDir(home), 'action-kinds.json')).mode & 0o777, 0o600);
  assert.equal(statSync(watcherDir(home)).mode & 0o777, 0o700);
});

test('action log: a repository option before the noun keeps the secret mask', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('gh -R o/r secret set FOO --body hunter2hunter2', env);
  await guardCommand('glab -R o/r variable set FOO hunter2hunter2', env);
  assert.deepEqual(lines(home).map(({ kind }) => kind), ['gh secret set', 'glab variable set']);
  assert.ok(lines(home).every(({ command }) => !command.includes('hunter2')));
});

test('action log: pipeline runs are dispatches, and a kind skips the options before and between its subcommand words', () => {
  const cases = ['glab ci run', 'az pipelines run --name x', 'docker compose -f prod.yml down -v', 'git -C repo-a push origin main', 'kubectl -n prod apply -f x.yml'];
  assert.deepEqual(cases.map((c) => actionOf(c.split(' '))), [
    { kind: 'glab ci run', action: 'dispatch' },
    { kind: 'az pipelines run', action: 'dispatch' },
    { kind: 'docker compose down', action: 'unclassified' },
    { kind: 'git push', action: 'unclassified' },
    { kind: 'kubectl apply', action: 'unclassified' },
  ]);
  // A push the guard cannot tell from a tag's is covered by actions.release.
  assert.equal(actionOf(['git', 'push', 'origin', 'x'], 'git-push-unread')?.action, 'release');
});

test('action log: the watcher deletes the files of days before watch.logDays and keeps the others', () => {
  const dir = watcherDir(stateHome());
  mkdirSync(dir, { recursive: true });
  for (const day of ['2026-05-31', '2026-06-01']) writeFileSync(join(dir, `actions-${day}.jsonl`), '');
  retain(dir, join(dir, '..'), '2026-06-01T12:00:00.000Z');
  assert.deepEqual(readdirSync(dir), ['actions-2026-06-01.jsonl']);
});

test('history: the watcher deletes the recorded actions before watch.logDays and keeps the others', () => {
  const dir = watcherDir(stateHome());
  mkdirSync(dir, { recursive: true });
  const line = (at: string) => `${JSON.stringify({ at, actor: 'cli', command: 'cap', target: 'o/r#1', outcome: 'ok' })}\n`;
  writeFileSync(join(dir, 'actions.jsonl'), `${line('2026-05-31T09:00:00.000Z')}${line('2026-06-02T09:00:00.000Z')}`);
  assert.deepEqual(retain(dir, join(dir, '..'), '2026-06-01T12:00:00.000Z'), ['1 recorded actions']);
  assert.equal(readFileSync(join(dir, 'actions.jsonl'), 'utf8'), line('2026-06-02T09:00:00.000Z'));
});
