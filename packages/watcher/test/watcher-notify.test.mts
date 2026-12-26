import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

// One state folder for the file: the watcher module reads it once, at its import.
const root = mkdtempSync(join(tmpdir(), 'watcher-notify-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
process.env['XDG_CONFIG_HOME'] = join(root, 'config');
// The watcher's state folder, which its start makes.
const state = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(state, { recursive: true });

test('watcher owner step notifies once: one notice per kind and number to the desktop and ntfy, with its kind, repository, number and link; a repeat poll sends nothing', async (t) => {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const notes = join(root, 'notes');
  // The desktop notifiers record the text, their last argument.
  for (const name of ['osascript', 'notify-send']) { writeFileSync(join(bin, name), `#!/bin/sh\nfor a; do last="$a"; done\necho "$last" >> '${notes}'\n`); chmodSync(join(bin, name), 0o755); }
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
  const user = join(root, 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ notify: { ntfy: 'https://ntfy.sh/cl-topic' } }));
  const posted: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { method?: string; body?: string; headers?: { Click?: string } }) => { posted.push(`${init?.method} ${url} ${init?.body} ${init?.headers?.Click}`); return new Response('OK'); });
  t.mock.method(console, 'log', () => {});
  const { sendNotices } = await import('../src/poll/loop.mts');
  const { ownerStep } = await import('../src/common.mts');

  ownerStep('needs-human', 'acme/widget', 7, 'issue');
  ownerStep('owner merge', 'acme/widget', 8, 'pull request');
  await sendNotices(user);
  // The next poll meets the same steps again.
  ownerStep('needs-human', 'acme/widget', 7, 'issue');
  ownerStep('owner merge', 'acme/widget', 8, 'pull request');
  await sendNotices(user);

  const sent = ['CedarLoom owner step, needs-human: acme/widget#7 https://github.com/acme/widget/issues/7', 'CedarLoom owner step, owner merge: acme/widget#8 https://github.com/acme/widget/pull/8'];
  assert.deepEqual(posted, sent.map((text) => `POST https://ntfy.sh/cl-topic ${text} ${text.split(' ').at(-1)}`));
  assert.deepEqual(readFileSync(notes, 'utf8').trim().split('\n'), sent);
  assert.ok(existsSync(join(state, 'notices.json')));
});

test('watcher owner step of a poll that a stop cut off: its notice goes out once after the next start', async (t) => {
  // The watcher before: it ends between the step and sendNotices.
  const common = new URL('../src/common.mts', import.meta.url).href;
  const before = spawnSync(process.execPath, ['--input-type=module', '-e', `const { ownerStep } = await import(${JSON.stringify(common)}); ownerStep('needs-human', 'acme/widget', 9, 'issue');`], { encoding: 'utf8' });
  assert.equal(before.status, 0, before.stderr);
  const user = join(root, 'after-stop.json');
  writeFileSync(user, JSON.stringify({ notify: { ntfy: 'https://ntfy.sh/cl-topic' } }));
  const posted: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: { body?: string }) => { posted.push(String(init?.body)); return new Response('OK'); });
  t.mock.method(console, 'log', () => {});
  const { sendNotices } = await import('../src/poll/loop.mts');
  await sendNotices(user);
  await sendNotices(user);
  assert.deepEqual(posted, ['CedarLoom owner step, needs-human: acme/widget#9 https://github.com/acme/widget/issues/9']);
});

test('watcher polls that fail: the third in a row queues one notice, and a good poll starts the count again', async () => {
  const { failureCount } = await import('../src/poll/loop.mts');
  const { pending } = await import('../src/common.mts');
  const count = failureCount();
  const why = 'no repository was read: gh: Bad credentials (HTTP 401)';
  for (const failed of [why, why, undefined, why, why, why, why]) count(failed);
  assert.deepEqual(pending.splice(0).map((n) => [n.kind, n.body]), [['polls fail', `CedarLoom: the last 3 polls of the watcher failed, so nothing is followed up, merged or started: ${why}`]]);
});

test('watcher status names the file that fails a poll: a jobs.json cut off in the middle', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'failed-poll-')), dir = join(home, 'state', 'cedarloom', 'watcher'), jobs = join(dir, 'jobs.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(jobs, '[{"job": "a", "repo": "o/r", "se');
  const env = { ...process.env, HOME: home, CLAUDE_CODE_TMPDIR: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), PATH: '/usr/bin:/bin' };
  const watcher = spawn(process.execPath, [WATCHER, 'run', 'off'], { env, stdio: 'ignore' });
  t.after(() => watcher.kill('SIGKILL'));
  const polled = () => { try { return JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8')).polled !== undefined; } catch { return false; } };
  for (const end = Date.now() + 3 * 60_000; !polled() && Date.now() < end;) await sleep(20);
  const { running, failed } = JSON.parse(spawnSync(process.execPath, [WATCHER, 'status'], { env, encoding: 'utf8' }).stdout);
  assert.equal(running, true);
  assert.ok(String(failed).startsWith(`${jobs}: `), failed);
});

test('watcher heartbeat keeps the last ping: its time and whether it was sent in heartbeat.json, without the URL', async (t) => {
  const { heartbeat } = await import('../src/records/pulls.mts');
  const user = join(root, 'heartbeat.json');
  writeFileSync(user, JSON.stringify({ notify: { heartbeat: 'https://hc-ping.com/secret-uuid' } }));
  t.mock.method(console, 'log', () => {});
  let answer = new Response('OK');
  t.mock.method(globalThis, 'fetch', async () => answer);
  const last = () => JSON.parse(readFileSync(join(state, 'heartbeat.json'), 'utf8'));
  await heartbeat(user, false);
  assert.equal(last().sent, true);
  answer = new Response('', { status: 404 });
  await heartbeat(user, false);
  assert.equal(last().sent, false);
  assert.ok(!Number.isNaN(Date.parse(last().at)));
});

test('notify test: every configured place gets the test notice as one object, and a failed one is shown with why', () => {
  const got = join(root, 'command.json');
  const program = join(root, 'relay');
  writeFileSync(program, `#!/bin/sh\n/bin/cat > '${got}'\nexit 3\n`);
  chmodSync(program, 0o755);
  const config = join(root, 'notify-test');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ notify: { command: [program] } }));
  // No desktop notifier: an empty PATH holds none.
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../src/notify-test.mts', import.meta.url))], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, PATH: '' } });
  assert.deepEqual([run.status, run.stdout], [1, 'command: not sent: exit 3\n']);
  assert.deepEqual(JSON.parse(readFileSync(got, 'utf8')), { title: 'CedarLoom', body: 'CedarLoom test notice', kind: 'test' });
});

// gh for o/w: the issues open with needs-human and the open pull requests as open.json lists them; issue and pull request comments and
// label calls succeed, and it lists no comment.
const open = join(root, 'open.json');
function fakeGh() {
  const bin = join(root, 'gh-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' ');
const held = () => JSON.parse(readFileSync(${JSON.stringify(open)}, 'utf8'));
if (line === 'api user --jq .login') console.log('me');
else if (args[0] === 'issue' && args[1] === 'list') console.log(JSON.stringify(held().issues.map((number) => ({ number, title: 't', body: '', url: '', state: 'OPEN', labels: [{ name: 'cl:needs-human' }] }))));
else if (args[0] === 'pr' && args[1] === 'list') console.log(JSON.stringify(held().pulls.map((p) => ({ number: p.number, labels: p.labels.map((name) => ({ name })), statusCheckRollup: [], author: { login: 'me' } }))));
else if (line.includes('defaultBranchRef')) console.log(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: '1'.repeat(40), statusCheckRollup: { state: 'SUCCESS' } } }, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['f' + i, null])) } } }));
else if (args[0] === 'api' && args[1] === 'graphql') console.log(JSON.stringify({ data: { repository: { issue: { state: 'OPEN', labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } }));
else if (args[0] === 'pr' && args[1] === 'view') console.log(JSON.stringify({ number: 8, state: 'OPEN', headRefName: 'b', headRefOid: 'a'.repeat(40), labels: [], statusCheckRollup: [], author: { login: 'me' } }));
else if (line.includes('matching-refs') || line.includes('/comments')) process.stdout.write('');
`, { mode: 0o755 });
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
}

test('watcher run failed without asking: one notice and one warn line for a run of an issue, of a pull request, of a trigger and of a red default branch, a second run of the same issue again, the same run never twice', async (t) => {
  fakeGh();
  writeFileSync(open, JSON.stringify({ issues: [], pulls: [] }));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/w': {} } }, autonomy: { level: 'full' } }));
  const warned: string[] = [];
  const { flowEnded } = await import('../src/issues.mts');
  const { pending, logAt } = await import('../src/common.mts');
  const { unsentSteps, stepSent } = await import('../src/unsent-steps.mts');
  const { appendEvent, readJournal, recordArtifact, reduceRun } = await import('@cedarloom/flow/journal');
  const { START } = await import('../src/runs/facts.mts');
  logAt('warn', (line) => warned.push(line));
  t.after(() => logAt('info'));
  pending.splice(0);
  for (const [id] of unsentSteps()) stepSent(id);
  const end = (runId: string, more: { issue: number | null; trigger?: string; pr?: number; red?: string }) => {
    const { issue, trigger, pr, red } = more;
    appendEvent(runId, { event: 'run.started', repo: 'o/w', template: 'builtin/implement-review', risk: 'medium', issue, pr: null, branch: 'feat/x', taskKeys: issue === null ? [] : [`o/w#${issue}`], ...(trigger ? { trigger, dedupKey: runId } : {}) });
    if (red) {
      const sourcePath = join(root, 'red-start.json');
      writeFileSync(sourcePath, JSON.stringify({ red: { oid: red } }));
      recordArtifact(runId, { sourcePath, name: START, kind: 'run-start' });
    }
    if (pr) appendEvent(runId, { event: 'pr.pushed', pr, headSha: 'a'.repeat(40) });
    appendEvent(runId, { event: 'run.ended', outcome: pr ? 'escalated' : 'failed', reason: 'a step failed' });
    return reduceRun(runId, readJournal(runId).events);
  };
  const sent = () => unsentSteps().map(([id, n]) => { stepSent(id); return [n.kind, n.body]; });

  const first = end('flow-failed-1', { issue: 7 });
  flowEnded(first);
  flowEnded(end('flow-failed-2', { issue: null, trigger: 'nightly', pr: 8 }));
  flowEnded(end('flow-failed-3', { issue: 9, trigger: 'alerted' }));
  flowEnded(end('flow-failed-5', { issue: null, red: 'b'.repeat(40) }));
  assert.deepEqual(sent(), [
    ['run failed', 'CedarLoom run failed: o/w#7 https://github.com/o/w/issues/7'],
    ['run failed', 'CedarLoom run failed: o/w#8 https://github.com/o/w/pull/8'],
    ['run failed', 'CedarLoom run failed: o/w#9 https://github.com/o/w/issues/9'],
    ['run failed', 'CedarLoom run failed: o/w flow run flow-failed-5'],
  ]);
  assert.deepEqual(warned.filter((l) => l.includes('without asking')).map((l) => /(o\/w(?:#\d+)?): flow run (\S+)/.exec(l)?.slice(1)), [['o/w#7', 'flow-failed-1'], ['o/w#8', 'flow-failed-2'], ['o/w#9', 'flow-failed-3'], ['o/w', 'flow-failed-5']]);

  flowEnded(first, true);
  flowEnded(end('flow-failed-4', { issue: 7 }));
  assert.deepEqual(sent(), [['run failed', 'CedarLoom run failed: o/w#7 https://github.com/o/w/issues/7']]);
});

test('watcher owner step settled: told again once the label is gone or the pull request merged or closed, and not while it holds', async () => {
  fakeGh();
  const { ownerStep } = await import('../src/common.mts');
  const { settleSteps, unsentSteps, stepSent } = await import('../src/unsent-steps.mts');
  for (const [id] of unsentSteps()) stepSent(id);
  const again = () => {
    ownerStep('needs-human', 'o/w', 11, 'issue');
    ownerStep('owner merge', 'o/w', 12, 'pull request');
    ownerStep('step failed', 'o/w', 13, 'pull request');
    return unsentSteps().map(([id]) => { stepSent(id); return id; });
  };
  assert.deepEqual(again(), ['needs-human o/w#11', 'owner merge o/w#12', 'step failed o/w#13']);

  writeFileSync(open, JSON.stringify({ issues: [11], pulls: [{ number: 12, labels: ['cl:needs-human'] }, { number: 13, labels: [] }] }));
  settleSteps({ seen: new Map() });
  assert.deepEqual(again(), []);

  // 11 lost its label, 12 merged, 13 closed.
  writeFileSync(open, JSON.stringify({ issues: [], pulls: [] }));
  settleSteps({ seen: new Map() });
  assert.deepEqual(again(), ['needs-human o/w#11', 'owner merge o/w#12', 'step failed o/w#13']);
});

test('watcher ready check: a ticket that fails it is a step for the owner with the first problem, until its text passes', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { readySteps } = await import('../src/select/ready-issues.mts');
  const { notes } = await import('../src/common.mts');
  const poll = { seen: new Map<string, string>() };
  const steps = () => [...notes.values()].filter((n) => n.hold === 'owner' && n.key.startsWith('o/w#')).map((n) => [n.key, n.text]);
  readySteps('o/w', [{ number: 21, problems: ['size: no Size line, not S, M or L', 'done: 0 items, not 1 to 6'] }], () => true, poll);
  assert.deepEqual(steps(), [['o/w#21 ticket', 'waits for you at https://github.com/o/w/issues/21: its body fails the ready check: size: no Size line, not S, M or L']]);
  readySteps('o/w', [], () => true, poll);
  assert.deepEqual(steps(), []);
});
