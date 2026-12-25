import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

test('cli: choices lists the defaults the watcher took since --since, newest first, skips a line a crash cut off, and a refused --since exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const merge = { at: ago(2), task: 'o/a#10', reason: 'sensitive paths a.txt', ask: 'full', asks: 'high', choice: 'merge', url: 'https://github.com/o/a/pull/10#issuecomment-1', risk: 'critical' };
  const retry = { at: ago(5), task: 'o/a#7', reason: 'its worker stalled without a pull request', ask: 'medium', asks: 'none', choice: 'one more build worker', url: 'https://github.com/o/a/issues/7#issuecomment-2', risk: 'medium' };
  const old = { at: ago(30), task: 'o/b#3', reason: 'a question of its worker', ask: 'high', asks: 'medium', choice: 'Port 8080.', url: 'https://github.com/o/b/pull/3#issuecomment-3', risk: 'high' };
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

test('cli: choices --as lists what another level would have done, counts what it cannot replay and leaves the state folder as it was', () => {
  const { home, cli } = setup(JSON.stringify({ autonomy: { level: 'medium' }, watch: { repos: { 'o/own': { autonomy: { level: 'low' } } } } }));
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const line = (hours: number, repo: string, n: number, pull: number | null, action: string, risk: string, answer: string) => ({ at: ago(hours), task: `${repo}#${n}`, reason: 'why', pull, row: { action, risk, answer } });
  const lines = [
    line(1, 'o/a', 1, 1, 'merge', 'high', 'ask'),
    line(2, 'o/a', 2, null, 'questions', 'medium', 'notify'),
    line(3, 'o/own', 3, 3, 'merge', 'high', 'ask'),
    // Its committed config holds the level at medium; that of o/unread is not known.
    line(4, 'o/strict', 4, 4, 'merge', 'high', 'ask'),
    line(5, 'o/unread', 5, 5, 'merge', 'high', 'ask'),
    // Written before a line named its action.
    { at: ago(6), task: 'o/a#6', reason: 'why', ask: 'medium', asks: 'none', choice: 'merge', url: null, risk: 'medium' },
    // Out of the 30 days.
    line(24 * 31, 'o/a', 7, 7, 'merge', 'high', 'ask'),
  ];
  writeFileSync(join(watcher, 'choices.jsonl'), lines.map((l) => `\n${JSON.stringify(l)}`).join(''));
  const kept = (repo: string, text: string | null) => [repo, { answers: { [`repository defaultBranch ["${repo}",["cedarloom.json"]]`]: { at: ago(1), value: { files: [text] } } } }];
  writeFileSync(join(watcher, 'pulls.json'), JSON.stringify({ repos: Object.fromEntries([kept('o/a', null), kept('o/own', null), kept('o/strict', '{"autonomy": {"level": "medium"}}')]) }));
  const state = () => readdirSync(join(home, 'state'), { recursive: true, withFileTypes: true }).map((e) => [e.name, e.isFile() ? readFileSync(join(e.parentPath, e.name), 'utf8') : null]);
  const before = state();
  const replayed = (...args: string[]) => {
    const out = cli('choices', '--json', '--as', ...args);
    assert.equal(out.status, 0, out.stderr);
    const { changed, same, notReplayable } = JSON.parse(out.stdout) as { changed: { task: string; answer: string; would: string; url: string }[]; same: number; notReplayable: number };
    return [changed.map((c) => [c.task, c.answer, c.would, c.url]), same, notReplayable];
  };
  assert.deepEqual(replayed('high'), [[['o/a#1', 'ask', 'notify', 'https://github.com/o/a/pull/1']], 3, 2]);
  assert.deepEqual(replayed('none'), [[['o/a#2', 'notify', 'ask', 'https://github.com/o/a/issues/2']], 4, 1]);
  assert.deepEqual(replayed('high', '--repo', 'o/own'), [[['o/own#3', 'ask', 'notify', 'https://github.com/o/own/pull/3']], 0, 0]);
  const text = cli('choices', '--as', 'high');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^At high, 1 of 4 replayed decisions .*\n.*\n.*o\/a#1 .* asked +told .*\n2 could not be replayed: /);
  assert.deepEqual(state(), before);
  const refused = cli('choices', '--as', 'loose');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^choices: --as: must be one of none, low, medium, high, full$/m);
  assert.equal(cli('choices', '--repo', 'o/a').status, 2);
});
