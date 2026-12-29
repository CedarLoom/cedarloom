import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SESSION_MARKS } from '../../packages/hosts/src/agents.mts';
import { setup } from './fixtures.mts';

test('cli: history lists each write command after it ran, with a config write\'s values before and after, a secret never shown', () => {
  const { home, cli } = setup('{"daysKept": 5, "notify": {"ntfy": {"command": ["/usr/bin/printf", "topic-1"]}}}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'choices.jsonl'), `${JSON.stringify({ at: '2026-12-01T09:00:00.000Z', task: 'o/a#10', reason: 'why', ask: 'full', asks: 'high', choice: 'merge', url: null, risk: 'critical' })}\n`);
  // No session's marks, as in a terminal, whatever runs this test.
  const marks = Object.fromEntries(SESSION_MARKS.map((name) => [name, '']));
  const terminal = cli.env(marks);
  assert.equal(terminal('config', 'set', 'daysKept', '7').status, 0);
  assert.equal(cli.env({ ...marks, CEDARLOOM_ACTOR: 'app' })('config', 'set', 'notify.ntfy', '{"command": ["/usr/bin/printf", "topic-2"]}').status, 0);
  assert.equal(terminal('config', 'set', 'daysKept', '9999').status, 1);
  // An agent that a command of the app started inherits the app's variable.
  assert.equal(cli.env({ ...marks, CEDARLOOM_ACTOR: 'app', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 's1' })('config', 'set', 'daysKept', '8').status, 0);
  const out = cli('history', '--json', '--since', '1h');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((e: { kind: unknown; actor: unknown; command: unknown; target: unknown; outcome: unknown; config: unknown }) => [e.kind, e.actor, e.command, e.target, e.outcome, e.config]), [
    ['action', 'agent', 'config set', 'user daysKept', 'ok', { scope: 'user', key: 'daysKept', before: 7, after: 8, redacted: false }],
    ['action', 'cli', 'config set', 'user daysKept', 'refused', null],
    ['action', 'app', 'config set', 'user notify.ntfy', 'ok', { scope: 'user', key: 'notify.ntfy', before: null, after: null, redacted: true }],
    ['action', 'cli', 'config set', 'user daysKept', 'ok', { scope: 'user', key: 'daysKept', before: 5, after: 7, redacted: false }],
  ]);
  const byAgent = JSON.parse(cli('history', '--json', '--actor', 'agent').stdout);
  assert.deepEqual(byAgent.map((e: { agent: unknown; session: unknown }) => [e.agent, e.session]), [['claude', 's1']]);
  assert.deepEqual(JSON.parse(cli('history', '--json').stdout).at(-1).kind, 'choice');
  assert.equal(JSON.parse(cli('history', '--json', '--repo', 'o/a').stdout).length, 1);
});

test('cli: history gives the guard\'s refusals and the decisions of runs, and keeps those of one task by its issue or pull request', () => {
  const { home, cli } = setup('{}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  const [run, outside] = ['j1.take', 'j2.take'].map((id) => join(state, 'runs', id)) as [string, string];
  for (const dir of [run, outside]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const line = (v: object) => `${JSON.stringify(v)}\n`;
  const refused = { at: '2026-12-01T09:00:00.000Z', action: 'other', kind: 'git push', refused: true, rule: 'git.force-push', answer: 'refuse', layer: 'builtin' };
  writeFileSync(join(state, 'actions-2026-12-01.jsonl'), [
    { command: 'git push -f' }, { refused: false, command: 'git push' },
    // Of a worker at the pull request of issue 5, and of one at the outside tracker's issue 6.
    { at: '2026-12-01T08:30:00.000Z', agent: 'claude', session: 's1', repo: 'o/a', task: 'o/a#9', command: 'git push -f' },
    { at: '2026-12-01T08:30:00.000Z', agent: 'codex', session: 's2', repo: 'o/a', task: 'shop/x#6', command: 'git push -f' },
  ].map((l) => line({ ...refused, ...l })).join(''));
  writeFileSync(join(run, 'journal.jsonl'), [
    { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'medium', issue: 5, pr: 9, taskKeys: ['o/a#5', 'o/a#9'] },
    { event: 'claim.acquired', holder: 'owner', generation: 1 },
    { event: 'claim.released', holder: 'owner', generation: 1, reason: 'handback', summary: 'fixed it' },
  ].map((e, i) => line({ seq: i + 1, at: `2026-12-01T1${i}:00:00.000Z`, ...e })).join(''), { mode: 0o600 });
  // The take of an outside tracker's issue 6, which is no issue of o/a.
  writeFileSync(join(outside, 'journal.jsonl'), [
    { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'medium', issue: 6, taskKeys: ['shop#6'] },
    { event: 'claim.acquired', holder: 'owner', generation: 1 },
  ].map((e, i) => line({ seq: i + 1, at: `2026-12-01T0${i}:00:00.000Z`, ...e })).join(''), { mode: 0o600 });
  const list = (...args: string[]) => {
    const out = cli('history', '--json', ...args);
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout).map((e: Record<string, unknown>) => [e['kind'], e['actor'], e['command'], e['task'], e['target']]);
  };
  const decisions = [['decision', 'owner', 'hand back', 'o/a#5', 'o/a#5'], ['decision', 'owner', 'take', 'o/a#5', 'o/a#5']];
  const refusal = (task: string | null) => ['refusal', 'agent', 'git.force-push', task, 'git push -f'];
  assert.deepEqual(list(), [...decisions, refusal(null), refusal('o/a#5'), refusal(null), ['decision', 'owner', 'take', null, 'j2.take']]);
  assert.deepEqual(list('--task', 'o/a#9'), [...decisions, refusal('o/a#5')]);
  assert.deepEqual(list('--task', 'o/a#6'), []);
});

test('cli: history keeps the task of an entry whatever the window, two callers of one millisecond apart, and warns of a log it cannot read', () => {
  const { home, cli } = setup('{}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  const [run, damaged] = ['j1.take', 'j2.take'].map((id) => join(state, 'runs', id)) as [string, string];
  for (const dir of [run, damaged]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const journal = join(run, 'journal.jsonl');
  writeFileSync(journal, `${JSON.stringify({ seq: 1, at: '2026-11-01T10:00:00.000Z', event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'medium', issue: 5, pr: 9, taskKeys: ['o/a#5', 'o/a#9'] })}\n`, { mode: 0o600 });
  utimesSync(journal, new Date('2026-11-01T10:00:00.000Z'), new Date('2026-11-01T10:00:00.000Z'));
  writeFileSync(join(damaged, 'journal.jsonl'), 'no journal\n{}\n', { mode: 0o600 });
  const refused = { at: '2026-12-01T09:00:00.000Z', action: 'other', kind: 'git push', command: 'git push -f', refused: true, rule: 'git.force-push' };
  writeFileSync(join(state, 'actions-2026-12-01.jsonl'), [{ agent: 'claude', repo: 'o/a', task: 'o/a#9' }, { agent: 'codex', repo: 'o/b', task: 'o/b#1' }].map((l) => `${JSON.stringify({ ...refused, ...l })}\n`).join(''));
  // A folder in a day's place is a file that cannot be read.
  mkdirSync(join(state, 'actions-2026-12-02.jsonl'));
  const out = cli('history', '--json', '--since', '2026-11-20');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((e: Record<string, unknown>) => [e['agent'], e['repo'], e['task'], e['target']]), [
    ['claude', 'o/a', 'o/a#5', 'git push -f'],
    ['codex', 'o/b', 'o/b#1', 'git push -f'],
  ]);
  assert.match(out.stderr, /j2\.take/);
  assert.match(out.stderr, /EISDIR/);
});
