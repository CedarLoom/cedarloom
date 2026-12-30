import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
  assert.equal(terminal('config', 'set', 'notify.chat', '[{"service": "slack", "command": ["/usr/bin/printf", "hook-1"]}]').status, 0);
  assert.equal(terminal('config', 'set', 'daysKept', '9999').status, 1);
  // An agent that a command of the app started inherits the app's variable.
  assert.equal(cli.env({ ...marks, CEDARLOOM_ACTOR: 'app', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 's1' })('config', 'set', 'daysKept', '8').status, 0);
  const out = cli('history', '--json', '--since', '1h');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((e: { kind: unknown; actor: unknown; command: unknown; target: unknown; outcome: unknown; config: unknown }) => [e.kind, e.actor, e.command, e.target, e.outcome, e.config]), [
    ['action', 'agent', 'config set', 'user daysKept', 'ok', { scope: 'user', key: 'daysKept', before: 7, after: 8, redacted: false }],
    ['action', 'cli', 'config set', 'user daysKept', 'refused', null],
    ['action', 'cli', 'config set', 'user notify.chat', 'ok', { scope: 'user', key: 'notify.chat', before: null, after: null, redacted: true }],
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

test('cli: history shows the account and computer of a take, a hand back and a command, and works where the account cannot be read', () => {
  const { home, cli: plain } = setup('{"daysKept": 5}');
  const state = join(home, 'state', 'cedarloom', 'watcher'), bin = join(home, 'bin'), user = join(home, 'user.json');
  mkdirSync(state, { recursive: true });
  mkdirSync(bin);
  // gh names the account while user.json is there, and fails as one signed out after.
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in "api user "*) cat '${user}' ;; *) exit 1 ;; esac\n`, { mode: 0o755 });
  writeFileSync(user, '{"id":583231,"login":"octocat"}');
  const job = '00000000-0000-4000-8000-000000000001';
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([{ job, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started: '2026-12-01T00:00:00Z' }]));
  // The approval and the answer of an older version: the first names nobody, the second the login alone.
  const old = join(state, 'runs', 'flow-7');
  mkdirSync(old, { recursive: true, mode: 0o700 });
  writeFileSync(join(old, 'journal.jsonl'), [
    { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', issue: 7 },
    { event: 'gate.opened', gateId: 'g', kind: 'owner', headSha: 'a'.repeat(40) },
    { event: 'gate.resolved', gateId: 'g', decision: 'approved', actor: 'owner', authenticated: true, headSha: 'a'.repeat(40) },
    { event: 'question.asked', questionId: 'q', prompt: 'Ship?' },
    { event: 'question.answered', questionId: 'q', answer: 'A', actor: 'hubot' },
  ].map((e, i) => `${JSON.stringify({ seq: i + 1, at: `2026-12-01T1${i}:00:00.000Z`, ...e })}\n`).join(''), { mode: 0o600 });
  const marks = Object.fromEntries(SESSION_MARKS.map((name) => [name, '']));
  const env = { ...marks, PATH: `${bin}:${process.env['PATH']}` };
  const cli = plain.env(env), agent = plain.env({ ...env, CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 's1' });
  assert.equal(cli('take', 'o/r#5').status, 0);
  assert.equal(agent('config', 'set', 'daysKept', '7').status, 0);
  rmSync(user);
  assert.equal(cli('handback', 'o/r#5').status, 0);
  const computer = readFileSync(join(state, 'computer-id'), 'utf8').trim();
  assert.match(computer, /^[0-9a-f-]{36}$/);
  const out = cli('history', '--json');
  assert.equal(out.status, 0, out.stderr);
  const octocat = { host: 'github.com', id: '583231', login: 'octocat' };
  const found = JSON.parse(out.stdout).map((e: Record<string, unknown>) => [e['actor'], e['command'], e['account'], e['computer']]);
  const sorted = (entries: unknown[]) => entries.map((e) => JSON.stringify(e)).sort();
  assert.deepEqual(sorted(found), sorted([
    ['owner', 'take', octocat, computer],
    ['cli', 'take', octocat, computer],
    ['agent', 'config set', octocat, computer],
    ['owner', 'hand back', null, computer],
    ['cli', 'handback', null, computer],
    ['owner', 'answer', { host: null, id: null, login: 'hubot' }, null],
    ['watcher', 'question', null, null],
    ['owner', 'approved', null, null],
  ]));
  const lines = cli('history').stdout;
  assert.ok(lines.includes(`owner    take  o/r#5  as octocat at github.com  on ${computer.slice(0, 8)}\n`), lines);
  assert.ok(lines.includes(`owner    hand back  o/r#5  on ${computer.slice(0, 8)}\n`), lines);
  assert.ok(lines.includes('owner    answer  o/r#7  as hubot\n'), lines);
});
