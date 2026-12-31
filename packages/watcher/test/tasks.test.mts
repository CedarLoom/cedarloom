import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { breakdown } from '../src/breakdown.mts';
import { causesOf } from '../src/records/cause.mts';
import type { FollowUp, Text } from '../src/records/pull-request.mts';
import type { Status } from '@cedarloom/contracts/session';
import type { Job } from '../src/common.mts';
import type { EndedStep, ScorePart } from '../src/tasks.mts';
import type { Calls, Event, Outcome, Reason, Tokens } from '@cedarloom/shared/task-record';
import { reasonOf } from '../src/starts.mts';
import { quick } from '../../shared/test/quick.mts';
import { closing, fixesAfter, fixTitle, fold, medians, modelMismatch, reverts, score, scoreParts, shares, stillOpen, titleOf, tokenParts, tokensOf, waits } from '../src/tasks.mts';

const SCRIPT = fileURLToPath(new URL('../src/tasks.mts', import.meta.url));
const SCAN = fileURLToPath(new URL('../../monitor/src/scan.mts', import.meta.url));
const t = (hhmm: string) => `2026-12-01T${hhmm}:00.000Z`;
type Closed = Extract<Event, { event: 'closed' }>;
// A worker's ended event, and a token row of one, for fold(): what a test leaves out holds nothing.
const endedStep = (e: Pick<EndedStep, 'at' | 'repo' | 'issue' | 'pr' | 'job' | 'kind' | 'start'> & Partial<EndedStep>): EndedStep => ({ event: 'ended', exitAt: null, active: 0, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: null, effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null, ...e });
const tokenRow = (over: Partial<Tokens> = {}): Tokens => ({ agent: 'claude', model: 'opus', account: null, subagent: false, reviewer: false, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...over });
const closedEvent = (pr: number, mergeCommit: string, at: string): Closed & { mergeCommit: string } => ({ event: 'closed', at, repo: 'acme/widget', issue: pr - 10, pr, state: 'merged', mergeCommit, pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [] });

test('tasks: one record per task from its queue to its merge, a pull request\'s events joined to its issue\'s, --since leaving out older ends', () => {
  const tokens = [{ agent: 'claude', model: 'claude-opus-5-5', account: 'ba36a4edd92d', subagent: false, input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 }];
  const run = (sha: string, created: string, updated: string, conclusion: string | null, status = 'completed') => ({ headSha: sha, createdAt: `2026-12-01T${created}:00Z`, updatedAt: `2026-12-01T${updated}:00Z`, status, conclusion });
  const text = (kind: Text['kind'], at: string, body: string, state?: string): Text => ({ url: '', editors: [], kind, author: 'someone', association: 'OWNER', body, at: `2026-12-01T${at}:00Z`, ...(state ? { state } : {}) });
  const label = (event: 'labeled' | 'unlabeled', name: string, at: string) => ({ event, label: name, at: `2026-12-01T${at}:00Z` });
  const closed = closing({ needsHuman: 'cl:needs-human', mergeCommit: null,
    repo: 'o/r', issue: null, pr: 9, state: 'merged', opened: '2026-12-01T10:50:00Z', at: '2026-12-01T14:00:00Z',
    // Head a: one run red, so its round is red; head b green; head c still runs, so it is no round.
    runs: [run('a', '10:45', '10:55', 'success'), run('a', '10:50', '11:05', 'failure'), run('b', '13:00', '13:10', 'success'), run('c', '13:30', '13:40', null, 'in_progress')],
    texts: [
      text('comment', '12:00', 'Review at a.\n\n1. **Blocking: x** y\n2. **Important: z** w\n3. **Minor: m** n'),
      text('review', '13:20', '', 'APPROVED'),
      text('review', '13:21', '', 'COMMENTED'),
      text('comment', '11:30', 'CedarLoom follow-up question:\n\n> why?'),
      // An approval whose time the provider does not know is no round.
      { ...text('review', '00:00', '1. **Blocking: q** r', 'APPROVED'), at: '' },
    ],
    labels: [label('labeled', 'cl:session', '10:00'), label('labeled', 'cl:needs-human', '11:30'), label('unlabeled', 'cl:needs-human', '12:20'), label('labeled', 'cl:needs-human', '13:50')],
  });
  const events = [
    { event: 'queued', at: t('09:00'), repo: 'o/r', issue: 5, pr: null },
    { event: 'claimed', at: t('10:00'), repo: 'o/r', issue: 5, pr: null },
    { event: 'ended', at: t('11:00'), repo: 'o/r', issue: 5, pr: 9, job: 'b1', kind: 'build', start: t('10:00'), outcome: null, tokens },
    { event: 'ended', at: t('13:00'), repo: 'o/r', issue: null, pr: 9, job: 'f1', kind: 'follow-up', start: t('12:30'), outcome: null, sessionProvider: 'plain', agent: 'codex', effort: null, tokens: 'unreadable' },
    closed,
    // Issue 6's pull request closed unmerged, then a new claim's worker failed: that attempt decides.
    { ...closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: 6, pr: 12, state: 'closed', opened: '2026-12-01T08:00:00Z', at: '2026-12-01T09:00:00Z', runs: [], texts: [], labels: [] }) },
    { event: 'claimed', at: t('10:00'), repo: 'o/r', issue: 6, pr: null },
    { event: 'ended', at: t('12:00'), repo: 'o/r', issue: 6, pr: null, job: 'b2', kind: 'build', start: t('10:00'), outcome: 'failed', sessionProvider: 'plain', agent: 'claude', tokens: 'unreadable' },
    // Issue 7's worker failed, then the owner's retry claimed it again: the task is open again.
    { event: 'ended', at: t('11:00'), repo: 'o/r', issue: 7, pr: null, job: 'b3', kind: 'build', start: t('09:30'), outcome: 'failed', sessionProvider: 'plain', agent: 'claude', tokens: 'unreadable' },
    { event: 'claimed', at: t('13:00'), repo: 'o/r', issue: 7, pr: null },
    // A fix worker without an issue or pull request is a task of its own, which ended before --since.
    { event: 'ended', at: '2026-11-01T10:00:00.000Z', repo: 'o/r', issue: null, pr: null, job: 'x1', kind: 'fix', start: '2026-11-01T09:00:00.000Z', outcome: 'failed', sessionProvider: 'plain', agent: 'claude', tokens: 'unreadable' },
  ];
  const state = mkdtempSync(join(tmpdir(), 'tasks-'));
  mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(state, 'cedarloom', 'watcher', 'tasks.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n{"cut off`);
  const r = spawnSync(process.execPath, [SCRIPT, '--json', '--since', '2026-11-15'], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [six, five, seven, ...rest] = JSON.parse(r.stdout);
  assert.deepEqual([six.issue, six.pr, six.outcome, six.end], [6, 12, 'failed', t('12:00')]);
  assert.deepEqual([seven.issue, seven.outcome, seven.end, seven.score], [7, null, null, null]);
  assert.deepEqual(rest, []);
  assert.deepEqual(five, {
    repo: 'o/r', issue: 5, pr: 9, tracker: null, title: null, author: null, authorGroup: null, priority: null, size: null, flow: null, risk: null, outcome: 'merged', start: t('09:00'), end: t('14:00'), reverted: null, fixedAfter: null, bots: [],
    phases: {
      queued: { start: t('09:00'), end: t('10:00') },
      claimed: { start: t('10:00'), end: t('10:45') },
      build: { start: t('10:00'), end: t('11:00') },
      push: { start: t('10:45'), end: t('10:50') },
      ci: [{ start: t('10:45'), end: t('11:05'), result: 'red' }, { start: t('13:00'), end: t('13:10'), result: 'green' }],
      review: [{ start: t('10:45'), end: t('12:00'), findings: { blocking: 1, important: 1, minor: 1 } }, { start: t('13:00'), end: t('13:20'), findings: { blocking: 0, important: 0, minor: 0 } }],
      fix: [{ start: t('12:30'), end: t('13:00'), kind: 'follow-up' }],
      owner: [{ start: t('11:30'), end: t('12:20') }, { start: t('13:50'), end: t('14:00') }],
      merge: { start: t('13:10'), end: t('14:00') },
    },
    counts: { ciRed: 1, ciGreen: 1, findings: { blocking: 1, important: 1, minor: 1 }, followUps: 1, conflicts: 0, questions: 1 },
    jobs: [
      { job: 'b1', kind: 'build', start: t('10:00'), end: t('11:00'), outcome: null, sessionProvider: null, agent: null, model: null, effort: null, version: null, inventory: null, flow: null, step: 'build', risk: null, causes: [], causedBy: null, reviews: [], tokens: [{ ...tokens[0], step: 'build', role: 'main' }], calls: null, reason: null, waits: null, ownerWaits: [], roundGate: null },
      { job: 'f1', kind: 'follow-up', start: t('12:30'), end: t('13:00'), outcome: null, sessionProvider: 'plain', agent: 'codex', model: null, effort: null, version: null, inventory: null, flow: null, step: 'follow-up', risk: null, causes: [], causedBy: null, reviews: [], tokens: null, calls: null, reason: null, waits: null, ownerWaits: [], roundGate: null },
    ],
    // Merged 40, first CI red 0 of 10, one round 6.67 of 10, three owner touches 0 of 10, 2.5 hours to merge 9.38 of 10 (from the
    // claim, less 60 minutes on the owner and 30 in CI); the follow-up's tokens and both jobs' calls unknown, so tokens and efficiency
    // are left out: 56 of 80.
    score: 70,
    scoreParts: [
      { name: 'merged', weight: 40, points: 50, maxPoints: 50, values: { outcome: 'merged' }, reason: null },
      { name: 'firstCi', weight: 10, points: 0, maxPoints: 12.5, values: { result: 'red', rounds: 2 }, reason: 'first CI round was red' },
      { name: 'rounds', weight: 10, points: 8.33, maxPoints: 12.5, values: { rounds: 1, followUps: 1, conflicts: 0 }, reason: '1 follow-up or conflict round' },
      { name: 'ownerTouches', weight: 10, points: 0, maxPoints: 12.5, values: { touches: 3, ownerPhases: 2, questions: 1 }, reason: '3 owner touches' },
      { name: 'time', weight: 10, points: 11.72, maxPoints: 12.5, values: { hours: 2.5 }, reason: '2.5 active hours to merge' },
      { name: 'tokens', weight: 10, points: null, maxPoints: 0, values: { tokens: null, median: null }, reason: 'worker tokens unread or no kind median' },
      { name: 'efficiency', weight: 10, points: null, maxPoints: 0, values: { failed: null, repeated: null }, reason: 'worker tool calls unread' },
    ],
    // Of 300 minutes: queued 60, build 45 (beside the claim), CI 30, review 35, owner 60, fix 30, merge 30, and 10 in no phase.
    shares: { time: { queued: 0.2, build: 0.15, ci: 0.1, review: 0.117, owner: 0.2, wait: 0.033, fix: 0.1, merge: 0.1 }, tokens: null },
    tokens: null,
    waits: { queue: 1, owner: 1, ci: 0.5, limit: 0 },
  });
});

test('tasks: a fix job that stopped at its usage limit before its pull request and the run that continued it are one task', () => {
  const end = (job: string, at: string, pr: number | null, outcome: EndedStep['outcome'], first?: string) => endedStep({ at: t(at), repo: 'o/r', issue: null, pr, job, kind: 'fix', start: t('09:00'), outcome, ...(first ? { first } : {}) });
  const closed = closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: null, pr: 15, state: 'merged', opened: '2026-12-01T11:00:00Z', at: '2026-12-01T12:00:00Z', runs: [], texts: [], labels: [] });
  const tasks = fold([end('a', '10:00', null, 'limit'), end('b', '11:30', 15, null, 'a'), closed]);
  assert.deepEqual(tasks.map((k) => [k.pr, k.outcome, k.jobs.map((j) => j.outcome)]), [[15, 'merged', ['limit', null]]]);
});

test('tasks: the ended event of a scheduled run, or of a kind no worker has, joins no task', () => {
  const end = (job: string, kind: EndedStep['kind'], issue: number | null) => endedStep({ at: t('10:00'), repo: 'o/r', issue, pr: null, job, kind, start: t('09:00'), model: 'opus', effort: 'high' });
  // x1 is of a kind no worker has, which Event's type cannot name.
  const tasks = fold([{ event: 'claimed', at: t('09:00'), repo: 'o/r', issue: 3, pr: null }, end('r1', 'schedule', 3), Object.assign(end('x1', 'build', null), { kind: 'other' })]);
  assert.deepEqual(tasks.map((k) => [k.issue, k.jobs.length]), [[3, 0]]);
});

// Issue n's task: one build worker from 10:00 to 11:00 with its tokens (input only) and calls, its pull request merged at 11:00 with no
// CI round, so merged, rounds, owner touches and time each earn their whole weight.
const merged = (n: number, input: number | null, calls: Calls | null): Event[] => [
  endedStep({ at: t('11:00'), repo: 'o/r', issue: n, pr: 100 + n, job: `b${n}`, kind: 'build', start: t('10:00'), model: 'opus', effort: 'high', sessions: [], calls,
    tokens: input === null ? 'unreadable' : [tokenRow({ input_tokens: input })] }),
  closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: n, pr: 100 + n, state: 'merged', opened: '2026-12-01T10:30:00Z', at: '2026-12-01T11:00:00Z', runs: [], texts: [], labels: [] }),
];

test('tasks: four failed tool calls and one repeated command earn half the efficiency part', () => {
  const [task] = fold(merged(1, null, { failed: 4, repeated: 1 }));
  assert.ok(task);
  // Merged 40, rounds 10, owner 10, time 10, efficiency 1 - 5/10 = 0.5 of 10; CI and tokens left out: 75 of 80.
  assert.equal(score(task, medians([task]), true), 94);
});

test('tasks: tokens against median of the job kind, a job at half of it earning 2/3 of the part and one at twice 1/3', () => {
  const tasks = fold([...merged(1, 1e6, null), ...merged(2, 2e6, null), ...merged(3, 4e6, null)]);
  // The build median 2M: merged, rounds, owner and time 70, tokens 10 × 2/3, 1/2 and 1/3; CI and efficiency left out: of 80.
  assert.deepEqual(tasks.map((k) => score(k, medians(tasks), true)), [96, 94, 92]);
});

test('tasks: a median of zero tokens earns a job with tokens no part, and a job without tokens has the part left out', () => {
  const tasks = fold([...merged(1, 0, null), ...merged(2, 0, null), ...merged(3, 100, null)]);
  // The build median 0: merged, rounds, owner and time 70; tokens 0/0 left out (70 of 70), and 0 of 10 for 100 tokens (70 of 80).
  assert.deepEqual(tasks.map((k) => score(k, medians(tasks), true)), [100, 100, 88]);
});

test('tasks: with the scores switch off, the scan counts no repeated tool calls and a task score has no efficiency part', () => {
  const home = mkdtempSync(join(tmpdir(), 'scores-'));
  const config = (scores: boolean) => {
    mkdirSync(join(home, `config-${scores}`, 'cedarloom'), { recursive: true });
    writeFileSync(join(home, `config-${scores}`, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { scores } }));
    return { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, `config-${scores}`), XDG_STATE_HOME: join(home, 'state'), CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex') };
  };
  // A Claude Code session that runs `ls` twice.
  mkdirSync(join(home, 'claude', 'projects', '-w'), { recursive: true });
  const call = (id: string) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:00:00.000Z', cwd: '/w', message: { id, content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }] } });
  writeFileSync(join(home, 'claude', 'projects', '-w', 's1.jsonl'), `${call('a')}\n${call('b')}\n`);
  const bash = (scores: boolean) => {
    const r = spawnSync(process.execPath, [SCAN, '--since', 'all', '--json'], { env: config(scores), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).usage.map(({ name, count, repeats }: { name: string; count: number; repeats?: number }) => ({ name, count, repeats }));
  };
  assert.deepEqual(bash(true), [{ name: 'Bash', count: 2, repeats: 1 }]);
  assert.deepEqual(bash(false), [{ name: 'Bash', count: 2, repeats: undefined }]);
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), merged(1, null, { failed: 4, repeated: 1 }).map((e) => JSON.stringify(e)).join('\n'));
  const r = spawnSync(process.execPath, [SCRIPT, '--json'], { env: config(false), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  // Merged, rounds, owner and time: 70 of 70.
  assert.equal(JSON.parse(r.stdout)[0].score, 100);
});

test('tasks: ended subagent types: the token rows of a job with review and research subagents, and a Codex one, hold each under its type', () => {
  const home = mkdtempSync(join(tmpdir(), 'types-'));
  const line = (input: number, model = 'claude-opus-5-5') => `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:00:00.000Z', cwd: '/w', message: { id: `m${input}`, model, content: [], usage: { input_tokens: input, output_tokens: 1 } } })}\n`;
  const subagents = join(home, 'claude', 'projects', '-w', 's1', 'subagents');
  mkdirSync(subagents, { recursive: true });
  writeFileSync(join(home, 'claude', 'projects', '-w', 's1.jsonl'), line(100));
  writeFileSync(join(subagents, 'agent-a.jsonl'), line(10));
  writeFileSync(join(subagents, 'agent-a.meta.json'), JSON.stringify({ agentType: 'review' }));
  writeFileSync(join(subagents, 'agent-b.jsonl'), line(20) + line(30, 'claude-haiku-5-5'));
  writeFileSync(join(subagents, 'agent-b.meta.json'), JSON.stringify({ agentType: 'research' }));
  // A subagent transcript with no meta file names no type.
  writeFileSync(join(subagents, 'agent-c.jsonl'), line(40));
  const codex = join(home, 'codex', 'sessions', '2026', '12', '01');
  mkdirSync(codex, { recursive: true });
  const rollout = (id: string, payload: object, input: number) => [{ type: 'session_meta', payload: { id, cwd: '/w', ...payload } }, { type: 'token_usage_record', payload: { model: 'gpt-x', response_id: `r-${id}`, usage: { input_tokens: input, output_tokens: 1 } } }].map((l) => `${JSON.stringify({ timestamp: '2026-12-01T10:00:00.000Z', ...l })}\n`).join('');
  writeFileSync(join(codex, 'rollout-1.jsonl'), rollout('c1', {}, 50));
  writeFileSync(join(codex, 'rollout-2.jsonl'), rollout('c2', { source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'verify' } } } }, 60));
  const r = spawnSync(process.execPath, [SCAN, '--since', 'all', '--json'], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rows = tokensOf(JSON.parse(r.stdout).tokens.map((row: Tokens) => ({ ...row, reviewer: false })));
  assert.deepEqual(rows.map((row) => [row.agent, row.model, row.subagent, row.subagent_type, row.input_tokens] as const).sort((a, b) => a[4] - b[4]), [
    ['claude', 'claude-opus-5-5', true, 'review', 10],
    ['claude', 'claude-opus-5-5', true, 'research', 20],
    ['claude', 'claude-haiku-5-5', true, 'research', 30],
    ['claude', 'claude-opus-5-5', true, undefined, 40],
    ['codex', 'gpt-x', false, undefined, 50],
    ['codex', 'gpt-x', true, 'verify', 60],
    ['claude', 'claude-opus-5-5', false, undefined, 100],
  ]);
});

test('tasks: breakdown: a reviewer subagent inside a build counts as the review step, and a review-caused follow-up as rework of the step that found it', () => {
  const row = (fresh: number, over: Partial<Tokens> = {}) => tokenRow({ model: 'claude-opus-5-5', input_tokens: fresh, cache_read_input_tokens: 1000, ...over });
  const end = (job: string, kind: EndedStep['kind'], from: string, to: string, over: Partial<EndedStep>) => endedStep({ at: t(to), repo: 'o/r', issue: 5, pr: 9, job, kind, start: t(from), model: 'opus', ...over });
  const flow = { flow: 'builtin/implement-review', risk: 'high' as const };
  const [task] = fold([
    end('b', 'build', '09:00', '10:00', { ...flow, step: 'build', tokens: [row(500), row(100, { subagent: true, subagent_type: 'cedarloom:review' }), row(50, { subagent: true, subagent_type: 'Explore' }), row(50, { agent: 'codex', model: 'gpt-6.2-sol', reviewer: true })],
      reviews: [{ reviewer: 'claude opus high', raised: 4, taken: 1 }, { reviewer: 'codex', raised: 2, taken: 0 }] }),
    end('s', 'review', '10:10', '10:20', { ...flow, step: 'security', tokens: [row(100)], reviews: [{ reviewer: 'claude', raised: null, taken: 2 }] }),
    end('f', 'follow-up', '10:30', '10:50', { causes: [{ kind: 'review', names: [] }], tokens: [row(100)] }),
    end('c', 'follow-up', '11:00', '11:20', { causes: [{ kind: 'checks', names: ['unit'] }, { kind: 'conflict', names: [] }], tokens: [row(100)] }),
    closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: 5, pr: 9, state: 'merged', opened: '2026-12-01T10:00:00Z', at: '2026-12-01T12:00:00Z', runs: [], texts: [], labels: [] }),
  ]);
  assert.ok(task);
  assert.deepEqual(task.jobs[0]!.tokens!.map((r) => [r.step, r.role]), [['build', 'main'], ['review', 'reviewer'], ['build', 'Explore'], ['review', 'reviewer']]);
  // The security review found what the follow-up fixes; the red check is of the follow-up's own change.
  assert.deepEqual(task.jobs.slice(2).map((j) => [j.flow, j.causes[0], j.causedBy]), [['builtin/implement-review', { kind: 'review', names: ['claude'] }, 'security'], ['builtin/implement-review', { kind: 'checks', names: ['unit'] }, 'follow-up']]);
  const b = breakdown([task]);
  assert.deepEqual(b.steps.map((s) => [s.step, s.fresh.mean, s.fresh.share, s.all.mean]), [['build', 550, 0.55, 2550], ['follow-up', 200, 0.2, 2200], ['review', 150, 0.15, 2150], ['security', 100, 0.1, 1100]]);
  assert.deepEqual(b.rework.map((r) => [r.by, r.jobs, r.fresh]), [['security', 1, 100], ['follow-up', 1, 100]]);
  // Of claude's 3 taken findings on 200 fresh tokens one verdict names no raised count, which the take rate leaves out.
  assert.deepEqual(b.reviewers.map((r) => [r.reviewer, r.use!.fresh.mean, r.raised, r.taken, r.rejected, r.takeRate, r.takenPer100k]), [['claude claude-opus-5-5', 200, 4, 3, 3, 0.25, 1500], ['codex gpt-6.2-sol', 50, 2, 0, 2, 0, 0]]);
  assert.deepEqual(b.merged, [{ flow: 'builtin/implement-review', model: 'opus', risk: 'high', tasks: 1, reverted: 0, fixedAfter: 0, hours: 3, retries: 0, questions: 0 }]);
});

test('tasks: breakdown: a run whose sessions the run that continued it read again counts once, and a task without a worker is not unread', () => {
  const rows = (fresh: number) => [tokenRow({ model: 'claude-opus-5-5', input_tokens: fresh })];
  const end = (issue: number, job: string, to: string, over: Partial<EndedStep>) => endedStep({ at: t(to), repo: 'o/r', issue, pr: null, job, kind: 'build', start: t('09:00'), ...over });
  const { tasks, unread, steps } = breakdown(fold([
    // One worktree: the second scan holds the first run's 1000 too.
    end(5, 'a', '10:00', { outcome: 'limit', tokens: rows(1000), sessions: ['s1'] }), end(5, 'b', '12:00', { first: 'a', tokens: rows(1500), sessions: ['s1', 's2'] }),
    // Another agent went on: each scan holds its own run's.
    end(6, 'c', '10:00', { outcome: 'limit', tokens: rows(200), sessions: ['s3'] }), end(6, 'd', '12:00', { first: 'c', agent: 'codex', tokens: rows(300), sessions: ['s4'] }),
    { event: 'queued', at: t('09:00'), repo: 'o/r', issue: 7, pr: null },
  ]));
  assert.deepEqual([tasks, unread, steps.map((s) => [s.step, s.count, s.fresh.mean])], [2, 0, [['build', 2, 1000]]]);
});

test('tasks: the causes of a follow-up: a review, red checks before the conflict that rides along, a review bot apart from a person', () => {
  const text = (author: string): Text => ({ kind: 'comment', author, association: 'NONE', body: 'x', at: t('10:00'), url: 'u', editors: [] });
  const f = (over: Partial<Extract<FollowUp, { n: number }>>): FollowUp => ({ n: 1, of: 3, head: 'a', reasons: [], failed: [], texts: [], ...over });
  const kinds = (d: FollowUp) => causesOf(d, ['bugbot[bot]']).map((c) => [c.kind, ...c.names]);
  assert.deepEqual(kinds(f({ review: true, texts: [text('me')] })), [['review']]);
  assert.deepEqual(kinds(f({ reasons: ['a merge conflict with main'], failed: ['unit\u001b[2J', 'lint'] })), [['checks', 'lint', 'unit [2J'], ['conflict']]);
  assert.deepEqual(kinds(f({ texts: [text('app/bugbot'), text('owner')] })), [['review bot', 'bugbot[bot]'], ['owner']]);
  assert.deepEqual(kinds(f({ reasons: ['unsigned commits'] })), [['other']]);
});

test('tasks: modelMismatch: main-session rows on another model than the pin set it; subagent and reviewer rows on their own models do not', () => {
  const row = (model: string, subagent = false, reviewer = false) => tokenRow({ model, subagent, reviewer, input_tokens: 1, output_tokens: 1 });
  assert.equal(modelMismatch('opus', [row('claude-opus-5-5'), row('claude-haiku-5-5', true), row('gpt-x', false, true)]), false);
  assert.equal(modelMismatch('claude-opus-5-5[1m]', [row('claude-opus-5-5')]), false);
  assert.equal(modelMismatch('opus[a][1m]', [row('opus')]), true);
  assert.equal(modelMismatch('opus[a][1m]', [row('opus[a]')]), false);
  assert.equal(quick(() => modelMismatch('['.repeat(200_000), [row('opus')])), true);
  assert.equal(modelMismatch('opus', [row('claude-opus-5-5'), row('claude-sonnet-5-5')]), true);
  assert.equal(modelMismatch('gpt-x', [row('gpt-y')]), true);
  // An Antigravity subagent runs as a session of its own, on its own model.
  assert.equal(modelMismatch('gemini-a', [{ ...row('gemini-a'), agent: 'antigravity' }, { ...row('gemini-b'), agent: 'antigravity' }]), false);
  // An OpenCode pin starts with its provider, which the rows leave out.
  const open = (model: string) => [{ ...row(model), agent: 'opencode' as const }];
  assert.equal(modelMismatch('openrouter/z-ai/glm-5.3', open('z-ai/glm-5.3')), false);
  assert.equal(modelMismatch('zai/glm-5.3', open('glm-5.3')), false);
  assert.equal(modelMismatch('openrouter/z-ai/glm-5.3', open('z-ai/glm-5.3-flash')), true);
  // No pin, or no rows read: nothing to compare.
  assert.equal(modelMismatch(undefined, [row('claude-sonnet-5-5')]), false);
  assert.equal(modelMismatch('opus', 'unreadable'), false);
});

test('tasks: a build span ends at exitAt, when the worker exited, not when the watcher found it', () => {
  const ended = endedStep({ at: t('11:00'), repo: 'o/r', issue: 8, pr: null, job: 'b8', kind: 'build', start: t('10:00'), exitAt: t('10:40'), outcome: 'failed', model: 'opus', effort: 'high' });
  assert.equal(fold([ended])[0]!.phases.build!.end, t('10:40'));
});

test('tasks: a task counts its cache reads apart and sums subagent rows apart from main sessions', () => {
  const row = (subagent: boolean, input: number, output: number, write: number, read: number) => tokenRow({ subagent, input_tokens: input, output_tokens: output, cache_creation_input_tokens: write, cache_read_input_tokens: read });
  const end = (job: string, tokens: Tokens[]) => endedStep({ at: t('11:00'), repo: 'o/r', issue: 4, pr: null, job, kind: 'build', start: t('10:00'), outcome: 'failed', model: 'opus', effort: 'high', tokens, sessions: [] });
  const [task] = fold([end('b1', [row(false, 100, 20, 5, 3000), row(true, 40, 8, 2, 900)]), end('b2', [row(true, 10, 1, 0, 100)])]);
  assert.deepEqual(tokenParts(task!), { main: 125, subagents: 61, cacheReads: 4000 });
});

type ReasonCase = [Partial<Job> & { red?: string }, Outcome | null, Status, Reason | null];

test('tasks: failure reason classes: a failed or refused job takes the class of its exit path', () => {
  const gaveUp = (reason: string, more = {}): Status => ({ status: 'failed', result: { question: null, reason, ...more } });
  const cases: ReasonCase[] = [
    [{}, 'refused', { status: 'failed', result: null, reason: 'the model declined the task', refused: true }, { class: 'refused', text: 'the model declined the task' }],
    [{}, 'refused', { status: 'failed', result: null, refused: true }, { class: 'refused', text: 'its agent refused the work' }],
    [{ red: 'abc1234' }, 'failed', { status: 'done', result: { question: null, reason: null, rerun: 'the macOS runner was never acquired' } }, { class: 'rerun', text: 'asked for a rerun: the macOS runner was never acquired' }],
    [{}, 'failed', gaveUp('gh pr create: HTTP 502 Bad Gateway, the checks were red before'), { class: 'github 5xx', text: 'gh pr create: HTTP 502 Bad Gateway, the checks were red before' }],
    [{ pr: 7, followUp: true, conflict: true }, 'failed', gaveUp('The base rewrote the parser; both sides cannot be kept.'), { class: 'conflict', text: 'The base rewrote the parser; both sides cannot be kept.' }],
    [{ pr: 7, followUp: true }, 'failed', gaveUp('CI did not run: the pull request conflicts with main.'), { class: 'conflict', text: 'CI did not run: the pull request conflicts with main.' }],
    // The branch moved on under the run: a class of its own, also for a conflict worker and where the text names red checks.
    ...['the head moved', 'the branch moved', 'Non-fast-forward push rejected: origin/feat/x moved from 42d2a9c8 to 543991be.', 'Branch feat/x moved from 543991be to cd47adc4 before push; checks on it report a failure on `checks`.', 'The branch advanced with a newer fix for the same failure.', 'The branch has already moved.', '! [rejected] HEAD -> feat/x (fetch first)']
      .map((text): ReasonCase => [{ pr: 7, followUp: true }, 'failed', gaveUp(text), { class: 'branch moved', text }]),
    [{ pr: 7, followUp: true, conflict: true }, 'failed', gaveUp('Push rejected as not a fast-forward.'), { class: 'branch moved', text: 'Push rejected as not a fast-forward.' }],
    ...['The base branch moved on.', 'The branch moved the parser to another file.', 'The repository rules refuse the non-fast-forward push the rewrite needs.', 'Non-fast-forward push rejected by repository rules.']
      .map((text): ReasonCase => [{ pr: 7, followUp: true }, 'failed', gaveUp(text), { class: 'other', text }]),
    [{}, 'failed', gaveUp('The merge queue refused the push.'), { class: 'merge queue', text: 'The merge queue refused the push.' }],
    [{ pr: 7, followUp: true }, 'failed', gaveUp('A merge conflict with the fix in #12.'), { class: 'conflict', text: 'A merge conflict with the fix in #12.' }],
    [{}, 'failed', gaveUp('The acceptance criteria are conflicting.'), { class: 'other', text: 'The acceptance criteria are conflicting.' }],
  ];
  for (const [job, outcome, s, reason] of cases) assert.deepEqual(reasonOf(job, outcome, s), reason, JSON.stringify({ job, outcome, s }));
});

test('tasks: ended reason: a job that failed, stopped or was capped records why, its task record keeps it', () => {
  const noResult: Status = { status: 'failed', result: null, reason: 'the worker ended without .cedarloom/result.json' };
  const gaveUp = (reason: string): Status => ({ status: 'failed', result: { question: null, reason } });
  const stop: Status = { status: 'stopped', result: null };
  const cases: ReasonCase[] = [
    [{}, 'failed', noResult, { class: 'no result', text: 'the worker ended without .cedarloom/result.json' }],
    [{ pr: 7, followUp: true }, 'failed', gaveUp('Checks stay red after three rounds: the e2e job fails on main too.'), { class: 'checks red', text: 'Checks stay red after three rounds: the e2e job fails on main too.' }],
    [{}, 'failed', gaveUp('The spec names a file that does not exist.'), { class: 'other', text: 'The spec names a file that does not exist.' }],
    [{}, 'failed', gaveUp('I could not check the spec, the build failed.'), { class: 'other', text: 'I could not check the spec, the build failed.' }],
    [{}, 'failed', gaveUp('Checks passed; the reviewer found a failing assertion.'), { class: 'other', text: 'Checks passed; the reviewer found a failing assertion.' }],
    [{ outOfTime: true, stalled: true, stall: 30 }, 'stalled', stop, { class: 'out of time', text: 'stopped after 30 active minutes without progress' }],
    [{ outOfTime: true, capped: { metric: 'tokens', cap: 4000 } }, 'capped', stop, { class: 'cap', text: 'stopped after its usage cap of 4000 tokens' }],
    [{ stopped: true }, 'stopped', stop, { class: 'stopped', text: 'stopped by cedarloom stop' }],
    [{ pr: 7 }, null, gaveUp('Done: checks green, handed to the watcher.'), null],
    [{}, 'question', { status: 'done', result: { question: { text: 'Which file?', options: { A: { label: 'Edit index' }, B: { label: 'Edit config' } }, recommended: 'A', why: 'Owns the setting.' }, reason: null } }, null],
  ];
  for (const [job, outcome, s, reason] of cases) assert.deepEqual(reasonOf(job, outcome, s), reason, JSON.stringify({ job, outcome }));
  const ended = endedStep({ at: t('11:00'), repo: 'o/r', issue: 8, pr: null, job: 'b8', kind: 'build', start: t('10:00'), outcome: 'failed', model: 'opus', effort: 'high', reason: { class: 'no result', text: 'the worker ended without .cedarloom/result.json' } });
  assert.deepEqual(fold([ended])[0]!.jobs[0]!.reason, { class: 'no result', text: 'the worker ended without .cedarloom/result.json' });
});

test('tasks: job effort: a task record\'s job lists the effort and the CedarLoom version of its ended event', () => {
  const ended = endedStep({ at: t('11:00'), repo: 'o/r', issue: 8, pr: null, job: 'b8', kind: 'build', start: t('10:00'), outcome: 'failed', model: 'opus', effort: 'high', version: '0.37.0' });
  const [job] = fold([ended])[0]!.jobs;
  assert.deepEqual([job!.effort, job!.version], ['high', '0.37.0']);
});

test('tasks: task waits: tasks --json gives a task\'s hours queued, on the owner, in CI and at a usage limit; a job\'s owner wait counts where no cl:needs-human span covers it at the same time', () => {
  const at = (hhmm: string) => `2026-12-01T${hhmm}:00Z`;
  const closed = closing({ needsHuman: 'cl:needs-human', mergeCommit: null,
    repo: 'o/r', issue: 5, pr: 9, state: 'merged', opened: at('12:00'), at: at('15:00'),
    runs: [{ headSha: 'a', createdAt: at('12:00'), updatedAt: at('12:30'), status: 'completed', conclusion: 'failure' }, { headSha: 'b', createdAt: at('13:00'), updatedAt: at('13:20'), status: 'completed', conclusion: 'success' }],
    texts: [],
    labels: [{ event: 'labeled', label: 'cl:needs-human', at: at('11:00') }, { event: 'unlabeled', label: 'cl:needs-human', at: at('11:30') }, { event: 'labeled', label: 'cl:needs-human', at: at('14:00') }],
  });
  const events = [
    { event: 'queued', at: t('08:00'), repo: 'o/r', issue: 5, pr: null },
    { event: 'claimed', at: t('10:00'), repo: 'o/r', issue: 5, pr: null },
    { event: 'ended', at: t('12:05'), repo: 'o/r', issue: 5, pr: 9, job: 'b1', kind: 'build', start: t('10:00'), exitAt: t('12:00'), active: 20, waits: { owner: 45, limit: 30, unwatched: 15, ci: 10 }, ownerWaits: [{ from: at('10:45'), to: at('11:30') }], outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', tokens: 'unreadable', sessions: 'unreadable', calls: null },
    closed,
  ];
  const state = mkdtempSync(join(tmpdir(), 'tasks-waits-'));
  mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(state, 'cedarloom', 'watcher', 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));
  const r = spawnSync(process.execPath, [SCRIPT, '--json'], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  // Queued 08:00 to 10:00; owner: the spans 11:00 to 11:30 and 14:00 to 15:00, and the job's wait from 10:45 to 11:30, 15 minutes outside
  // them; CI 30 and 20 minutes.
  assert.deepEqual(JSON.parse(r.stdout).map((k: { waits: object }) => k.waits), [{ queue: 2, owner: 1.75, ci: 0.83, limit: 0.5 }]);
});

test('tasks: owner wait overlap: a job\'s owner wait counts in full where a cl:needs-human span in its run does not cover it at the same time', () => {
  // The worker waited for the owner from 10:00 to 11:00 without the label; the owner set cl:needs-human from 12:00 to 13:00.
  const ended = endedStep({ at: t('13:30'), repo: 'o/r', issue: 4, pr: 8, job: 'b4', kind: 'build', start: t('09:00'), exitAt: t('13:30'), active: 150, waits: { owner: 60, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [{ from: t('10:00'), to: t('11:00') }], model: 'opus', effort: 'high' });
  const closed = closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: 4, pr: 8, state: 'merged', opened: t('09:30'), at: t('14:00'), runs: [], texts: [], labels: [{ event: 'labeled', label: 'cl:needs-human', at: t('12:00') }, { event: 'unlabeled', label: 'cl:needs-human', at: t('13:00') }] });
  const [task] = fold([{ event: 'claimed', at: t('09:00'), repo: 'o/r', issue: 4, pr: null }, ended, closed]);
  assert.equal(waits(task!, t('14:00')).owner, 2);
});

test('tasks: score waits once: a job\'s owner wait during a CI round leaves that hour out of the time to merge once', () => {
  // Claimed 09:00, merged 14:00; the worker waited for the owner from 10:00 to 11:00, without the label, while CI ran.
  const ended = endedStep({ at: t('13:30'), repo: 'o/r', issue: 3, pr: 6, job: 'b3', kind: 'build', start: t('09:00'), exitAt: t('13:30'), active: 210, waits: { owner: 60, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [{ from: t('10:00'), to: t('11:00') }], model: 'opus', effort: 'high' });
  const closed = closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: 3, pr: 6, state: 'merged', opened: t('09:50'), at: t('14:00'), runs: [{ headSha: 'a', createdAt: t('10:00'), updatedAt: t('11:00'), status: 'completed', conclusion: 'success' }], texts: [], labels: [] });
  const tasks = fold([{ event: 'claimed', at: t('09:00'), repo: 'o/r', issue: 3, pr: null }, ended, closed]);
  // Merged 40, first CI green 10, rounds 10, owner touches 10, 4 hours to merge 8.75 of 10; tokens and efficiency left out: of 80.
  assert.deepEqual(tasks.map((k) => score(k, medians(tasks), true)), [98]);
});

test('tasks: score leaves out waits: a task that queued a day and whose worker waited a day on the owner scores as one that did neither', () => {
  const day = (d: number, hhmm: string) => `2026-12-0${d}T${hhmm}:00.000Z`;
  const task = (n: number, queued: boolean, end: string, owner: boolean): Event[] => [
    ...(queued ? [{ event: 'queued' as const, at: day(1, '08:00'), repo: 'o/r', issue: n, pr: null }] : []),
    { event: 'claimed', at: day(2, '08:00'), repo: 'o/r', issue: n, pr: null },
    endedStep({ at: end, repo: 'o/r', issue: n, pr: 100 + n, job: `b${n}`, kind: 'build', start: day(2, '08:00'), exitAt: end, active: 60, waits: { owner: owner ? 1440 : 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: owner ? [{ from: day(2, '08:30'), to: day(3, '08:30') }] : [], model: 'opus', effort: 'high' }),
    closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: n, pr: 100 + n, state: 'merged', opened: end, at: new Date(Date.parse(end) + 30 * 60_000).toISOString(), runs: [], texts: [], labels: [] }),
  ];
  const tasks = fold([...task(1, true, day(3, '09:00'), true), ...task(2, false, day(2, '09:00'), false)]);
  // Merged 40, rounds 10, owner touches 10, 1.5 hours to merge 9.79 of 10; CI, tokens and efficiency left out: of 70.
  assert.deepEqual(tasks.map((k) => score(k, medians(tasks), true)), [100, 100]);
});

test('tasks: a held issue that left the queue ends without a score, and one held again waits from then on', () => {
  const queued = (n: number, hhmm: string): Event => ({ event: 'queued', at: t(hhmm), repo: 'o/r', issue: n, pr: null });
  const dequeued = (n: number, hhmm: string, state: 'closed' | 'stopped', closedBy: number | null = null): Event => ({ event: 'dequeued', at: t(hhmm), repo: 'o/r', issue: n, pr: null, state, closedBy });
  const tasks = fold([
    queued(1, '08:00'), queued(1, '09:00'), dequeued(1, '10:00', 'closed', 70),
    queued(2, '08:00'), dequeued(2, '09:00', 'stopped'),
    queued(3, '08:00'), dequeued(3, '09:00', 'stopped'), queued(3, '12:00'),
    // The watcher's own follow-up on #70, which it did not build, stays a task of its own.
    endedStep({ at: t('09:30'), repo: 'o/r', issue: null, pr: 70, job: 'f1', kind: 'follow-up', start: t('09:10') }),
  ]);
  assert.deepEqual(tasks.map((k) => [k.issue, k.pr, k.outcome, k.end, k.phases.queued, k.jobs.length]), [
    [1, 70, 'closed', t('10:00'), { start: t('08:00'), end: t('10:00') }, 0],
    [2, null, 'stopped', t('09:00'), { start: t('08:00'), end: t('09:00') }, 0],
    [3, null, null, null, { start: t('12:00'), end: null }, 0],
    [null, 70, null, null, null, 1],
  ]);
  assert.deepEqual(tasks.map((k) => [score(k, new Map(), true), scoreParts(k, new Map(), true)]), Array.from({ length: 4 }, () => [null, null]));
});

test('tasks: a revert is a commit after the merge that names the merge commit, or whose subject is Revert and the merge subject, squash-merged too; the first one counts', () => {
  const closed = (pr: number, mergeCommit: string) => closedEvent(pr, mergeCommit, '2026-11-01T12:00:00.000Z');
  const commit = (oid: string, at: string, subject: string, body = '') => ({ oid, at, subject, body });
  const found = reverts([
    { closed: closed(11, 'aaa'), subject: 'feat: widgets' },
    { closed: closed(12, 'bbb'), subject: 'fix: parser' },
    { closed: closed(13, 'ccc'), subject: '' },
    { closed: closed(14, 'ddd'), subject: 'docs: readme' },
    { closed: closed(15, 'eee'), subject: 'feat: menu (#15)' },
    { closed: closed(16, 'fff'), subject: 'chore: bump deps' },
  ], [
    commit('r2', '2026-11-03T00:00:00Z', 'Revert "fix: parser"'),
    commit('r1b', '2026-11-04T00:00:00Z', 'Revert "feat: widgets" again', 'This reverts commit aaa.'),
    commit('r1a', '2026-11-02T00:00:00Z', 'Undo widgets', 'This reverts commit aaa.'),
    commit('x', '2026-11-02T00:00:00Z', 'Revert ""'),
    commit('y', '2026-11-02T00:00:00Z', 'docs: readme again'),
    commit('r5', '2026-11-05T00:00:00Z', 'Revert "feat: menu (#15)" (#21)'),
    // An older revert of an earlier change with the same subject.
    commit('z', '2026-10-30T00:00:00Z', 'Revert "chore: bump deps"'),
  ]);
  assert.deepEqual(found.map((e) => [e.pr, e.merge, e.commit, e.at]), [[11, 'aaa', 'r1a', '2026-11-02T00:00:00.000Z'], [12, 'bbb', 'r2', '2026-11-03T00:00:00.000Z'], [15, 'eee', 'r5', '2026-11-05T00:00:00.000Z']]);
});

test('tasks: bot threads of a task: those of each merged pull request of a reopened issue, the last closed event of each', () => {
  const merged = (pr: number, at: string, bots?: Closed['bots']): Event => ({ event: 'closed', at, repo: 'o/r', issue: 7, pr, state: 'merged', pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [], mergeCommit: `m${pr}`, ...(bots ? { bots } : {}) });
  const [task] = fold([
    { event: 'claimed', at: t('09:00'), repo: 'o/r', issue: 7, pr: null },
    merged(21, t('10:00'), [{ bot: 'a[bot]', addressed: true }]),
    // The same pull request's closed event again, as a retried read writes it: its last recorded one counts, and an unread one keeps it.
    merged(21, t('10:30'), [{ bot: 'a[bot]', addressed: false }]),
    merged(21, t('10:45'), undefined),
    merged(22, t('12:00'), [{ bot: 'b[bot]', addressed: true }]),
    // A later closed event with an explicit empty list replaces the earlier sample.
    merged(22, t('12:15'), []),
    merged(23, t('13:00'), [{ bot: 'c[bot]', addressed: true }]),
    // A historical or unread closed event without bots contributes none.
    merged(24, t('14:00'), undefined),
  ]);
  assert.deepEqual(task!.bots, [{ bot: 'a[bot]', addressed: false }, { bot: 'c[bot]', addressed: true }]);
});

test('tasks: fixed after merge: the first fix or revert the log lists after the merge within 3 days that has at least half of the lines it replaced from the merge fixes it; the fold reads it', () => {
  const closed = (pr: number, mergeCommit: string) => closedEvent(pr, mergeCommit, '2026-11-01T12:00:00.000Z');
  // files: the lines the commit replaced in each; by: how many of those in src/ each merge wrote.
  const wrote = new Map<string, Record<string, number>>();
  const commit = (oid: string, at: string, files: Record<string, number>, by: Record<string, number> = {}, title = 'fix: it') => { wrote.set(oid, by); return { oid, at, title, files: new Map(Object.entries(files)) }; };
  // The log, newest first.
  const found = fixesAfter([closed(11, 'aaa'), closed(12, 'bbb'), closed(13, 'ccc'), closed(14, 'ddd')], [
    // The fourth day after its merge: none.
    commit('late', '2026-11-04T12:00:01Z', { 'src/b.ts': 4 }, { bbb: 4 }),
    commit('f2', '2026-11-03T00:00:00Z', { 'src/a.ts': 2 }, { aaa: 2 }),
    // Half of the lines it replaced, over all its files, are the merge's. Listed after the merge, though its committer clock puts it before it (a merge queue).
    commit('f1', '2026-11-01T11:30:00Z', { 'src/x.ts': 3, 'src/a.ts': 5 }, { aaa: 4, old: 1 }),
    // A small share: none, and the later f1 still marks the merge.
    commit('small', '2026-11-01T11:20:00Z', { 'src/x.ts': 4, 'src/a.ts': 5 }, { aaa: 4, old: 1 }),
    // Only added lines: none.
    commit('added', '2026-11-01T14:30:00Z', { 'src/c.ts': 0 }),
    // A new feature on the merge's lines: none.
    commit('feature', '2026-11-01T14:00:00Z', { 'src/a.ts': 1 }, { aaa: 1 }, 'feat: more, and fix the docs'),
    commit('ccc', '2026-11-01T12:00:00Z', { 'src/c.ts': 0 }),
    commit('bbb', '2026-11-01T12:00:00Z', { 'src/b.ts': 0 }),
    commit('aaa', '2026-11-01T12:00:00Z', { 'src/a.ts': 0 }),
    // Listed before the merge, though its clock is later: none.
    commit('early', '2026-11-03T00:00:00Z', { 'src/c.ts': 1 }, { ccc: 1 }),
  ], (oid) => new Map(Object.entries(wrote.get(oid)!)), fixTitle(['feat: a', 'fix: b', 'chore: c']));
  // ddd's merge commit is not among the commits, so it has no files to match.
  assert.deepEqual(found.map((e) => [e.event, e.pr, e.merge, e.commit, e.at, e.share]), [['fixed-after', 11, 'aaa', 'f1', '2026-11-01T11:30:00.000Z', 0.5]]);
  const merged = { ...closed(11, 'aaa'), pushed: '2026-11-01T10:00:00.000Z', opened: '2026-11-01T10:00:00.000Z', ci: [], reviews: [], questions: 0, owner: [] };
  const tasks = fold([{ event: 'claimed', at: '2026-11-01T09:00:00.000Z', repo: 'acme/widget', issue: 1, pr: null }, merged, ...found]);
  assert.deepEqual(tasks.map((k) => k.fixedAfter), ['2026-11-01T11:30:00.000Z']);
});

test('tasks: a fix is known by its type where the project writes conventional titles, else by its words', () => {
  const titles = ['fix: a', 'fix(ui)!: b', 'revert: c', 'Revert "feat: d"', 'feat: fix e', 'docs: f', 'Fix the parser', 'Reverted the menu', 'Add a prefix'];
  assert.deepEqual(titles.filter(fixTitle(['feat: a', 'chore(x): b', 'Merge branch main'])), ['fix: a', 'fix(ui)!: b', 'revert: c', 'Revert "feat: d"']);
  assert.deepEqual(titles.filter(fixTitle(['Add a', 'Change b', 'feat: c'])), ['fix: a', 'fix(ui)!: b', 'revert: c', 'Revert "feat: d"', 'feat: fix e', 'Fix the parser', 'Reverted the menu']);
});

test('tasks: the title of a merge commit is that of its pull request, as each forge writes it', () => {
  assert.deepEqual([
    titleOf('fix: a (#1)', 'why'),
    titleOf('Merge pull request #1 from o/b', 'fix: a\n\nwhy'),
    titleOf("Merge branch 'b' into 'main'", 'fix: a\n\nSee merge request o/r!1'),
    titleOf("Merge pull request 'fix: a' (#1) from b into main", 'Reviewed-on: https://example.com/o/r/pulls/1'),
    titleOf('Merged PR 1: fix: a', 'why'),
    titleOf("Merge branch 'b'", ''),
  ], ['fix: a (#1)', 'fix: a', 'fix: a', 'fix: a', 'fix: a', "Merge branch 'b'"]);
});

test('tasks: task score parts: tasks --json includes each score component with points summing to score and reasons for deductions', () => {
  const at = (hhmm: string) => `2026-12-01T${hhmm}:00Z`;
  const closed = closing({ needsHuman: 'cl:needs-human', mergeCommit: null,
    repo: 'o/r', issue: 12, pr: 22, state: 'merged', opened: at('10:30'), at: at('16:00'),
    runs: [
      { headSha: 'a', createdAt: at('10:30'), updatedAt: at('11:00'), status: 'completed', conclusion: 'failure' },
      { headSha: 'b', createdAt: at('12:00'), updatedAt: at('12:30'), status: 'completed', conclusion: 'success' },
    ],
    texts: [],
    labels: [{ event: 'labeled', label: 'cl:needs-human', at: at('13:00') }, { event: 'unlabeled', label: 'cl:needs-human', at: at('14:00') }],
  });
  const tok = (n: number) => [tokenRow({ input_tokens: n })];
  const events = [
    { event: 'claimed', at: at('10:00'), repo: 'o/r', issue: 12, pr: null },
    { event: 'ended', at: at('10:30'), repo: 'o/r', issue: 12, pr: 22, job: 'b12', kind: 'build', start: at('10:00'), exitAt: at('10:30'), active: 30, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', tokens: tok(1000), sessions: ['s1'], calls: { failed: 1, repeated: 2 } },
    { event: 'ended', at: at('12:00'), repo: 'o/r', issue: 12, pr: 22, job: 'f12', kind: 'follow-up', start: at('11:30'), exitAt: at('12:00'), active: 30, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', tokens: tok(500), sessions: ['s2'], calls: { failed: 0, repeated: 1 } },
    closed,
    // A still-running task gets score null and scoreParts null.
    { event: 'claimed', at: at('15:00'), repo: 'o/r', issue: 13, pr: null },
  ];
  const state = mkdtempSync(join(tmpdir(), 'tasks-parts-'));
  mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(state, 'cedarloom', 'watcher', 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));
  const r = spawnSync(process.execPath, [SCRIPT, '--json'], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [done, open] = JSON.parse(r.stdout);
  assert.equal(open.score, null);
  assert.equal(open.scoreParts, null);
  assert.deepEqual(done.scoreParts.map((p: ScorePart) => p.name), ['merged', 'firstCi', 'rounds', 'ownerTouches', 'time', 'tokens', 'efficiency']);
  assert.deepEqual(done.scoreParts.map((p: ScorePart) => p.weight), [40, 10, 10, 10, 10, 10, 10]);
  const sum = done.scoreParts.reduce((s: number, p: ScorePart) => s + (p.points ?? 0), 0);
  assert.ok(Math.abs(sum - done.score) <= 1, `sum ${sum} did not match score ${done.score}`);
  const byName = Object.fromEntries<ScorePart>(done.scoreParts.map((p: ScorePart) => [p.name, p]));
  assert.equal(byName['merged']!.points, 40);
  assert.equal(byName['merged']!.reason, null);
  assert.equal(byName['firstCi']!.points, 0);
  assert.equal(byName['firstCi']!.reason, 'first CI round was red');
  assert.equal(byName['rounds']!.values['rounds'], 1);
  assert.equal(byName['rounds']!.reason, '1 follow-up or conflict round');
  assert.equal(byName['ownerTouches']!.values['touches'], 1);
  assert.equal(byName['ownerTouches']!.reason, '1 owner touch');
  assert.equal(byName['time']!.values['hours'], 4);
  assert.equal(byName['tokens']!.values['tokens'], 1500);
  assert.equal(byName['tokens']!.values['median'], 1500);
  assert.equal(byName['efficiency']!.values['failed'], 1);
  assert.equal(byName['efficiency']!.values['repeated'], 3);
  assert.equal(byName['efficiency']!.reason, '1 failed and 3 repeated tool calls');
  // Omitted parts when CI/tokens/calls are absent scale remaining maxPoints to 100.
  const sparse = fold([
    { event: 'claimed', at: at('10:00'), repo: 'o/r', issue: 99, pr: null },
    closing({ needsHuman: 'cl:needs-human', mergeCommit: null, repo: 'o/r', issue: 99, pr: 199, state: 'closed', opened: at('10:10'), at: at('10:20'), runs: [], texts: [], labels: [] }),
  ])[0]!;
  const sparseParts = scoreParts(sparse, new Map(), false)!;
  const sparseSum = sparseParts.reduce((s, p) => s + (p.points ?? 0), 0);
  assert.ok(Math.abs(sparseSum - score(sparse, new Map(), false)!) <= 1);
  assert.equal(sparseParts.find((p) => p.name === 'firstCi')!.points, null);
  assert.equal(sparseParts.find((p) => p.name === 'firstCi')!.maxPoints, 0);
  assert.equal(sparseParts.find((p) => p.name === 'efficiency')!.reason, 'features.scores is off');
});

test('tasks: a running task has the CI rounds, reviews and owner spans of its open pull request, and the closed event decides once it is there', () => {
  const run = (sha: string, created: string, updated: string, conclusion: string) => ({ headSha: sha, createdAt: t(created), updatedAt: t(updated), status: 'completed', conclusion });
  const reads = {
    needsHuman: 'cl:needs-human', repo: 'o/r', issue: 5, pr: 9, opened: t('10:50'),
    runs: [run('a', '10:45', '11:05', 'failure')],
    texts: [{ url: '', editors: [], kind: 'comment', author: 'someone', association: 'OWNER', body: 'Review at a.\n\n1. **Important: x** y', at: t('11:20') } satisfies Text],
    labels: [{ event: 'labeled', label: 'cl:needs-human', at: t('11:30') }],
  };
  const claimed: Event = { event: 'claimed', at: t('10:00'), repo: 'o/r', issue: 5, pr: null };
  const built = endedStep({ at: t('11:00'), repo: 'o/r', issue: 5, pr: 9, job: 'b1', kind: 'build', start: t('10:00') });
  const [running] = fold([claimed, built, stillOpen({ ...reads, at: t('11:10') }), stillOpen({ ...reads, at: t('11:40') })]);
  assert.equal(running!.outcome, null);
  assert.equal(running!.end, null);
  assert.deepEqual([running!.phases.push, running!.phases.ci, running!.phases.review, running!.phases.owner, running!.phases.merge], [
    { start: t('10:45'), end: t('10:50') },
    [{ start: t('10:45'), end: t('11:05'), result: 'red' }],
    [{ start: t('10:45'), end: t('11:20'), findings: { blocking: 0, important: 1, minor: 0 } }],
    [{ start: t('11:30'), end: null }],
    null,
  ]);
  const closed = closing({ ...reads, at: t('13:00'), state: 'merged', mergeCommit: null, runs: [...reads.runs, run('b', '12:00', '12:10', 'success')] });
  const [merged] = fold([claimed, built, stillOpen({ ...reads, at: t('11:40') }), closed]);
  assert.deepEqual([merged!.outcome, merged!.phases.ci.length, merged!.phases.owner], ['merged', 2, [{ start: t('11:30'), end: t('13:00') }]]);
});

test("tasks: a review worker's tokens count as review, not as fix", () => {
  const step = (job: string, kind: EndedStep['kind'], output_tokens: number) => endedStep({ at: t('11:00'), repo: 'o/r', issue: 5, pr: 9, job, kind, start: t('10:00'), tokens: [tokenRow({ output_tokens })] });
  const [task] = fold([step('b', 'build', 60), step('r', 'review', 30), step('f', 'follow-up', 10)]);
  assert.deepEqual(shares(task!, t('12:00')).tokens, { build: 0.6, review: 0.3, fix: 0.1 });
});
