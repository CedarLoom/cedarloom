import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initRepo } from '../../shared/test/git-repo.mts';
import type { Memory, Poll, Queuing } from '../src/common.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'dequeue-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');

// The issues of o/a as gh gives them: #1 closed by the merged #91, #2 closed as not planned, #3 open without cl:ready-for-agent, #4 open and
// ready, in the listing, #5 open and ready, past the listing's end, #6 unreadable, #7 closed by a pull request of another repository, whose
// number #97 is another change here, #8 by one whose number no pull request has here, #9 open without a label; each from 100 on closed by hand.
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
const issue = (state: string, labels: string[] = [], prs: [number, string][] = []) => `echo '${JSON.stringify({ data: { repository: { issue: { state, labels: { nodes: labels.map((name) => ({ name })) }, closedByPullRequestsReferences: { nodes: prs.map(([number, headRefOid]) => ({ number, state: 'MERGED', headRefName: 'x', headRefOid, isCrossRepository: false })) } } } } })}'`;
const event = (e: object) => `echo '${JSON.stringify({ label: null, actor: 'me', ...e })}'`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  *name=gone*|"repo view o/gone "*) echo "GraphQL: Could not resolve to a Repository with the name 'o/gone'. (repository)" >&2; exit 1 ;;
  *name=down*|"repo view o/down "*) echo 'HTTP 502' >&2; exit 1 ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:ready-for-agent "*) echo '[{"number":4,"title":"t","state":"OPEN","body":"","url":"","labels":[{"name":"cl:ready-for-agent"}],"assignees":[],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-11-01T00:00:00Z","closedAt":null}]' ;;
  *includeClosedPrs*n=1) ${issue('CLOSED', [], [[91, 'a1']])} ;;
  *includeClosedPrs*n=2) ${issue('CLOSED')} ;;
  *includeClosedPrs*n=3) ${issue('OPEN', ['bug'])} ;;
  *includeClosedPrs*n=[45]) ${issue('OPEN', ['cl:ready-for-agent'])} ;;
  *includeClosedPrs*n=6) echo 'HTTP 502' >&2; exit 1 ;;
  *includeClosedPrs*n=7) ${issue('CLOSED', [], [[97, 'b7']])} ;;
  *includeClosedPrs*n=8) ${issue('CLOSED', [], [[500, 'd8']])} ;;
  *includeClosedPrs*n=9) ${issue('OPEN')} ;;
  *includeClosedPrs*n=1??) ${issue('CLOSED')} ;;
  "pr list "*"--head x "*) echo '[{"number":91,"headRefOid":"a1","headRefName":"x","labels":[],"closedAt":null},{"number":97,"headRefOid":"c9","headRefName":"x","labels":[],"closedAt":null}]' ;;
  *issues/3/events*) ${event({ event: 'unlabeled', label: 'cl:ready-for-agent', at: '2026-12-01T11:00:00Z' })} ;;
  *issues/*/events*) ${event({ event: 'closed', at: '2026-12-01T10:00:00Z' })} ;;
  *) echo '[]' ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ sandbox: 'none', repos: { 'o/a': { path: clone }, 'o/gone': { workMode: 'maintain' }, 'o/down': { workMode: 'maintain' } }, flow: { triggers: { implement: { enabled: false }, shape: { enabled: false } } } }));

const { endUnpolled, pollDequeued } = await import('../src/dequeue.mts');
const { cycle } = await import('../src/poll/cycle.mts');
const { startAll } = await import('../src/starts.mts');
const { resolveConfig } = await import('@cedarloom/config/config');
const memory = (): Memory => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
// A poll of no repository, with the given fields.
const pollOf = (over: Partial<Poll> = {}): Poll => ({ ...memory(), begun: 0, cfg: resolveConfig({ project: null, repo: 'o/a' }), configs: new Map(), logins: new Map(), runFiles: new Map(), jobs: [], caps: {}, takes: { claims: {}, runs: [], partial: false, unreadable: [], allUnreadable: false }, appBot: null, running: new Set(), waiting: new Map(), aside: new Map(), merging: new Set(), redWaits: new Set(), starts: [], hostWaits: new Set(), committed: new Map(), unguarded: new Map(), queued: new Map(), started: {}, handled: [], pulls: new Map(), serverPools: {}, ...over });
const file = join(dir, 'tasks.jsonl');
const queued = (n: number) => ({ event: 'queued', at: '2026-12-01T08:00:00.000Z', repo: 'o/a', issue: n, pr: null });
const write = (events: object[]) => writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n'));
type Row = { event: string; repo: string; issue: number; state?: string; closedBy?: number | null; at: string };
const events = (): Row[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const quiet = async (run: () => unknown) => { const { log } = console; console.log = () => {}; try { await run(); } finally { console.log = log; } };
const left = () => events().filter((e) => e.event === 'dequeued').map((e) => [e.issue, e.state, e.closedBy, e.at]).sort((a, b) => Number(a[0]) - Number(b[0]));

test('queued tasks: a held issue that closed or lost its ready label leaves the queue, one still ready or unread stays, and one made ready again is queued again', async () => {
  write([1, 2, 3, 4, 5, 6, 7, 8].map(queued));
  const kept = memory();
  kept.seen.set('o/a#3', 'held: x');
  await quiet(() => cycle(kept));
  assert.deepEqual(left(), [
    [1, 'closed', 91, '2026-12-01T10:00:00.000Z'],
    [2, 'closed', null, '2026-12-01T10:00:00.000Z'],
    [3, 'stopped', null, '2026-12-01T11:00:00.000Z'],
    [7, 'closed', null, '2026-12-01T10:00:00.000Z'],
    [8, 'closed', null, '2026-12-01T10:00:00.000Z'],
  ]);
  // The start order holds #3 again in the same watcher run.
  const start: Queuing = { repo: 'o/a', work: 'ready', at: 'o/a#3', number: 3, title: 't', priority: 'normal', tier: 2, age: '2026-11-01T00:00:00Z', run: (hold) => hold('held: x') };
  await quiet(() => startAll(pollOf({ ...kept, starts: [start] })));
  assert.deepEqual(events().filter((e) => e.issue === 3).map((e) => e.event), ['queued', 'dequeued', 'queued']);
});

test('queued tasks: one read of a repository reads at most 20 issues, and the next ones go on', async () => {
  write(Array.from({ length: 45 }, (_, i) => queued(100 + i)));
  const counts: number[] = [];
  for (let i = 0; i < 3; i++) { await quiet(() => pollDequeued('o/a', pollOf())); counts.push(left().length); }
  assert.deepEqual(counts, [20, 40, 45]);
});

test("queued tasks: an unlabelled issue the owner's queue holds, as an entry or its blocker, stays until the queue is empty", async () => {
  write([queued(9)]);
  const round = async (queue: string[]) => { writeFileSync(join(dir, 'queue.json'), JSON.stringify(queue)); await quiet(() => pollDequeued('o/a', pollOf())); return left().map(([n, state]) => [n, state]); };
  assert.deepEqual([await round(['o/a#9']), await round(['o/a#10']), await round([])], [[], [], [[9, 'stopped']]]);
});

test('queued tasks: those of a repository that is not watched or that its host no longer finds stop; those of one that did not answer, of an owner not listed yet or with a job stay', async () => {
  const of = (repo: string) => ({ ...queued(1), repo });
  const stopped = () => events().filter((e) => e.event === 'dequeued').map((e) => [e.repo, e.state]).sort((a, b) => String(a).localeCompare(String(b)));
  write(['o/dropped', 'o/gone', 'o/down'].map(of));
  const kept = memory();
  kept.seen.set('o/dropped#1', 'held: x');
  await quiet(() => cycle(kept));
  assert.deepEqual(stopped(), [['o/dropped', 'stopped'], ['o/gone', 'stopped']]);
  // Watched again, the start order holds the issue again.
  const start: Queuing = { repo: 'o/dropped', work: 'ready', at: 'o/dropped#1', number: 1, title: 't', priority: 'normal', tier: 2, age: '2026-11-01T00:00:00Z', run: (hold) => hold('held: x') };
  await quiet(() => startAll(pollOf({ ...kept, starts: [start] })));
  assert.deepEqual(events().filter((e) => e.repo === 'o/dropped').map((e) => e.event), ['queued', 'dequeued', 'queued']);
  write(['p/a', 'q/a', 'r/a'].map(of));
  const job = { job: 'j', sessionProvider: 'claude', repo: 'r/a', issue: 1, branch: 'b', started: '2026-12-01T08:00:00.000Z' };
  const { cfg } = pollOf();
  const poll = pollOf({ jobs: [job], discovered: new Map([['q', { at: 0, listed: [] }]]), cfg: { ...cfg, owners: { p: { workMode: 'maintain' }, q: { workMode: 'maintain' } }, watch: { ...cfg.watch } } });
  await quiet(() => endUnpolled([], [], poll));
  assert.deepEqual(stopped(), [['q/a', 'stopped']]);
});
