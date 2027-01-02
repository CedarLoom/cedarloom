import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { CLI, fakeHost, hostAnswer, setup } from './fixtures.mts';

// The SHA-256 of ["Add a cache","Keep each answer for a minute."], the title and body of o/r#5.
const HASH = 'd78ef6737f23bd24029cd030aa6659a79fd23e444b75de3be450d43b5ff686ee', ASKED = '2026-12-16T10:00:00.000Z';
// editAtLabel: its text changes just before a label comes on.
type Ticket = { body: string; labels: string[]; comments: string[]; editAtLabel?: true };

// A home whose watcher asked for the yes to the text of o/r#5, a high-risk ready ticket, which the fake gh reads and writes in ticket.json.
function waiting() {
  const { home, cli, env: own } = setup(JSON.stringify({ autonomy: { approvePlans: 'high' }, repos: { 'o/r': { path: '/tmp/o-r' } } }));
  fakeHost(home, hostAnswer, {});
  const state = join(home, 'state', 'cedarloom', 'watcher'), bin = join(home, 'bin'), file = join(home, 'ticket.json');
  mkdirSync(state, { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(state, 'plan-asks.json'), JSON.stringify({ 'o/r#5': { text: HASH, at: ASKED } }));
  writeFileSync(join(state, 'notes.json'), JSON.stringify([{ at: '2026-12-16T12:00:00.000Z', key: 'o/r#5 plan', text: 'waits for you at https://github.com/o/r/issues/5: accept its text with the label `cl:plan-accepted`', hold: 'owner' }]));
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const t = JSON.parse(readFileSync(${JSON.stringify(file)}, 'utf8')), args = process.argv.slice(2), line = args.join(' '), out = (v) => console.log(JSON.stringify(v));
const url = 'https://github.com/o/r/issues/5', labels = t.labels.map((name) => ({ name }));
if (line.includes('defaultBranchRef')) out({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: '${'d'.repeat(40)}', statusCheckRollup: { state: 'SUCCESS' } } }, f0: null, f1: null, f2: null, f3: null } } });
else if (line.startsWith('issue list')) out([{ number: 5, title: 'Add a cache', body: t.body, state: 'OPEN', url, labels, assignees: [], createdAt: '', updatedAt: '', closedAt: null }]);
else if (line.startsWith('pr list')) out([]);
else if (line.startsWith('issue comment 5')) t.comments.push(readFileSync(0, 'utf8'));
else if (line.includes('-X POST') && line.includes('issues/5/labels')) { if (t.editAtLabel) t.body += ' Or two.'; t.labels.push(args.at(-1).replace('labels[]=', '')); }
else if (line.includes('-X DELETE')) t.labels = t.labels.filter((l) => l !== decodeURIComponent(args.at(-1).split('/labels/')[1]));
else if (/issues\\/5( |$)/.test(line)) out({ number: 5, title: 'Add a cache', state: 'OPEN', labels, repo: 'o/r', pullRequest: false, author: 'me', association: 'OWNER', body: t.body, at: '2026-12-01T00:00:00Z', url });
else process.exit(1);
writeFileSync(${JSON.stringify(file)}, JSON.stringify(t));
`, { mode: 0o755 });
  const ticket = (over: Partial<Ticket> = {}) => writeFileSync(file, JSON.stringify({ body: 'Keep each answer for a minute.', labels: ['cl:ready-for-agent', 'cl:risk:high'], comments: [], ...over }));
  ticket();
  const env = { PATH: `${bin}${delimiter}${process.env['PATH']}`, CEDARLOOM_WORKER: '', ORCA_TERMINAL_HANDLE: '' };
  const run = cli.env(env), now = (): Ticket => JSON.parse(readFileSync(file, 'utf8'));
  return {
    run, piped: (input: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: { ...own, ...env }, input, encoding: 'utf8' }),
    worker: (extra: NodeJS.ProcessEnv) => cli.env({ ...env, ...extra }), ticket, now,
    plans: (...flags: string[]) => JSON.parse(run('todo', '--json', ...flags).stdout).steps.filter((s: { target: string }) => s.target.startsWith('o/r#5')),
    // What the ticket got beside its own labels.
    got: () => [now().labels.slice(2), now().comments],
  };
}
const refused = (r: SpawnSyncReturns<string>, text: RegExp) => { assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, text); };

test('gate plan: todo gives the waiting ticket with its text, and approve accepts that text alone', () => {
  const { run, ticket, got, plans } = waiting();
  const page = 'https://github.com/o/r/issues/5';
  assert.deepEqual(plans(), [{
    kind: 'plan', target: 'o/r#5', reason: `its text waits for your yes, risk high: Add a cache; once you read it: cedarloom gate approve o/r#5 --head ${HASH}`, page, createdAt: null,
    at: ASKED, title: 'Add a cache', text: 'Keep each answer for a minute.', textHash: HASH, risk: 'high',
  }]);
  assert.deepEqual(plans('--local'), [{ kind: 'plan', target: 'o/r#5', reason: 'its text waits for your yes', page, createdAt: null }]);
  refused(run('gate', 'approve', 'o/r#5'), /name the text you read with --head/);
  refused(run('gate', 'approve', 'o/r#5', '--head', 'a'.repeat(64)), /its text is not the one with the hash a{64}/);
  refused(run('gate', 'approve', 'o/r#6', '--head', HASH), /no open gate and no plan that waits/);
  assert.deepEqual(got(), [[], []]);
  const approved = run('gate', 'approve', 'o/r#5', '--head', HASH, '--json');
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual([JSON.parse(approved.stdout), got()], [{ task: 'o/r#5', head: HASH, decision: 'approved' }, [['cl:plan-accepted'], []]]);
  assert.deepEqual(plans(), []);
  refused(run('gate', 'approve', 'o/r#5', '--head', HASH), /no plan that waits: it has cl:plan-accepted/);
  // A text changed since the owner was asked, and one changed as the label comes on.
  ticket({ body: 'Keep each answer for an hour.' });
  refused(run('gate', 'approve', 'o/r#5', '--head', HASH), /no plan that waits: its title or body changed/);
  assert.deepEqual([got(), plans()], [[[], []], []]);
  ticket({ editAtLabel: true });
  refused(run('gate', 'approve', 'o/r#5', '--head', HASH), /its text is not the one with the hash/);
  assert.deepEqual(got(), [[], []]);
});

test('gate plan: reject needs a reason, posts it as the owner\'s comment and asks for a refine run', () => {
  const { run, got, plans } = waiting();
  refused(run('gate', 'reject', 'o/r#5'), /say what to change with --reason/);
  assert.deepEqual(got(), [[], []]);
  const rejected = run('gate', 'reject', 'o/r#5', '--reason', 'Keep them for an hour.');
  assert.equal(rejected.status, 0, rejected.stderr);
  assert.match(rejected.stdout, new RegExp(`^o/r#5: plan rejected at ${HASH}\n`));
  assert.deepEqual([got(), plans()], [[['cl:refine'], ['Keep them for an hour.']], []]);
});

test('gate plan: reject takes a reason of several lines from stdin', () => {
  const { piped, got } = waiting();
  const rejected = piped('Keep them for "an hour".\n100 %!', 'gate', 'reject', 'o/r#5', '--reason', '-');
  assert.equal(rejected.status, 0, rejected.stderr);
  assert.deepEqual(got(), [['cl:refine'], ['Keep them for "an hour".\n100 %!']]);
});

test('gate plan: a worker answers no plan', () => {
  const { worker, got } = waiting();
  for (const env of [{ CEDARLOOM_WORKER: '1' }, { ORCA_STRUCTURED_SESSION: '1', ORCA_TERMINAL_HANDLE: 'structworker_abc' }]) {
    refused(worker(env)('gate', 'approve', 'o/r#5', '--head', HASH), /this session is a worker/);
    refused(worker(env)('gate', 'reject', 'o/r#5', '--reason', 'No.'), /this session is a worker/);
  }
  assert.deepEqual(got(), [[], []]);
});

test('gate plan: tickets gives a waiting ticket to the owner, and a hold takes the step away until its release', () => {
  const { run, ticket, plans } = waiting();
  const stands = () => JSON.parse(run('tickets', 'o/r', '--json').stdout).tickets.map((t: { state: string; reasons: string[] }) => [t.state, t.reasons]);
  assert.deepEqual(stands(), [['owner', ['it waits for your yes to its text (cl:plan-accepted)']]]);
  ticket({ labels: ['cl:ready-for-agent', 'cl:risk:high', 'cl:deferred'] });
  assert.deepEqual([stands(), plans()], [[['deferred', ['it is on hold (cl:deferred)']]], []]);
  refused(run('gate', 'approve', 'o/r#5', '--head', HASH), /no plan that waits: it has cl:deferred/);
  ticket();
  assert.equal(plans().length, 1);
  // A queued ticket's blocker: neither ready nor queued itself.
  ticket({ labels: ['cl:risk:high'] });
  assert.deepEqual([plans().length, stands()], [1, [['owner', ['it waits for your yes to its text (cl:plan-accepted)']]]]);
});
