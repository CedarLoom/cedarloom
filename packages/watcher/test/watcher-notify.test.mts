import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// One state folder for the file: the watcher module reads it once, at its import.
const root = mkdtempSync(join(tmpdir(), 'watcher-notify-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
process.env['XDG_CONFIG_HOME'] = join(root, 'config');
// The watcher's state folder, which its start makes.
const state = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(state, { recursive: true });
// The address of the ntfy topic, in a file only this user reads.
const topic = join(root, 'ntfy-topic');
writeFileSync(topic, 'https://ntfy.sh/cl-topic\n', { mode: 0o600 });

test('watcher owner step notifies once: one notice per kind and number to the desktop and ntfy, with its kind, repository, number and link; a repeat poll sends nothing', async (t) => {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const notes = join(root, 'notes');
  // The desktop notifiers record the text, their last argument.
  for (const name of ['osascript', 'notify-send']) { writeFileSync(join(bin, name), `#!/bin/sh\nfor a; do last="$a"; done\necho "$last" >> '${notes}'\n`); chmodSync(join(bin, name), 0o755); }
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
  const user = join(root, 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ notify: { ntfy: { file: topic } } }));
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
  writeFileSync(user, JSON.stringify({ notify: { ntfy: { file: topic } } }));
  const posted: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: { body?: string }) => { posted.push(String(init?.body)); return new Response('OK'); });
  t.mock.method(console, 'log', () => {});
  const { sendNotices } = await import('../src/poll/loop.mts');
  await sendNotices(user);
  await sendNotices(user);
  assert.deepEqual(posted, ['CedarLoom owner step, needs-human: acme/widget#9 https://github.com/acme/widget/issues/9']);
});

test('ntfy notice: a command gives the address, also in a config the loader refuses; a file others can read, one in a folder a worker writes and an address in the config send nothing and say why', async (t) => {
  const { ntfy } = await import('../../providers/src/notify/ntfy.mts');
  const user = join(root, 'refused.json'), clone = join(root, 'clone'), open = join(root, 'open-topic');
  mkdirSync(clone);
  writeFileSync(join(clone, 'topic'), 'https://ntfy.sh/cl-topic', { mode: 0o600 });
  writeFileSync(open, 'https://ntfy.sh/cl-topic');
  chmodSync(open, 0o644);
  const posted: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { posted.push(url); return new Response('OK'); });
  const lines: string[] = [];
  const send = (value: unknown) => {
    writeFileSync(user, JSON.stringify({ daysKept: 'refused', sandbox: 'refused', repos: { 'o/w': { path: clone } }, notify: { ntfy: value } }));
    return ntfy.send({ title: 'CedarLoom', body: 'b', kind: 'test' }, user, (line) => lines.push(line));
  };
  assert.deepEqual(await send({ command: ['/bin/cat', topic] }), [{ to: 'ntfy', failed: null }]);
  assert.deepEqual(posted.splice(0), ['https://ntfy.sh/cl-topic']);
  for (const [value, why] of [
    [{ file: open }, /^ntfy notification not sent: notify\.ntfy: .*open-topic has mode 0644, which lets others read it: chmod 600 it$/],
    [{ file: join(clone, 'topic') }, /^ntfy notification not sent: notify\.ntfy: .* lies in .*clone, which a sandboxed worker can read or write/],
    [{ command: ['/bin/echo', 'http://ntfy.sh/cl-topic'] }, /^ntfy notification not sent: notify\.ntfy gives no https URL/],
    ['https://ntfy.sh/cl-topic', /^ntfy notification not sent: notify\.ntfy: must be \{ "file": /],
  ] as const) {
    lines.length = 0;
    const [sent] = await send(value);
    assert.match(sent?.failed ?? '', why);
    assert.deepEqual(lines, [sent?.failed]);
    assert.doesNotMatch(lines.join(), /cl-topic/);
  }
  assert.deepEqual(posted, []);
});

test('watcher polls that fail: the third in a row queues one notice, and a good poll starts the count again', async () => {
  const { failureCount } = await import('../src/poll/loop.mts');
  const { pending } = await import('../src/common.mts');
  const count = failureCount();
  const why = 'no repository was read: gh: Bad credentials (HTTP 401)';
  for (const failed of [why, why, undefined, why, why, why, why]) count(failed);
  assert.deepEqual(pending.splice(0).map((n) => [n.kind, n.body]), [['polls fail', `CedarLoom: the last 3 polls of the watcher failed, so nothing is followed up, merged or started: ${why}`]]);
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
  const asJson = spawnSync(process.execPath, [fileURLToPath(new URL('../src/notify-test.mts', import.meta.url)), '--json'], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, PATH: '' } });
  assert.deepEqual([asJson.status, JSON.parse(asJson.stdout)], [1, { places: [{ to: 'command', failed: 'exit 3' }] }]);
  assert.deepEqual(JSON.parse(readFileSync(got, 'utf8')), { title: 'CedarLoom', body: 'CedarLoom test notice', kind: 'test' });
});

test('notify test: lists every chat by its service and place, and one that fails stops none', () => {
  const config = join(root, 'notify-test-chats');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  const missing = join(root, 'no-such-address');
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ notify: { chat: ['slack', 'discord', 'teams', 'google-chat'].map((service) => ({ service, file: missing })) } }));
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../src/notify-test.mts', import.meta.url))], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, PATH: '' } });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(run.stdout.trim().split('\n').map((l) => /^(.*?): not sent: notify\.chat\[\d\]: ./.exec(l)?.[1]), ['slack (notify.chat[0])', 'discord (notify.chat[1])', 'teams (notify.chat[2])', 'google-chat (notify.chat[3])']);
});

// gh for o/w: the issues open with needs-human and the open pull requests as open.json lists them; issue and pull request comments and
// label calls succeed, and it lists no comment.
const open = join(root, 'open.json');
// Each call of that gh, one line.
const ghCalls = join(root, 'gh-calls');
function fakeGh() {
  const bin = join(root, 'gh-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' ');
appendFileSync(${JSON.stringify(ghCalls)}, line + '\\n');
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
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'o/w': { workMode: 'maintain' } }, autonomy: { level: 'full' } }));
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
  settleSteps({ seen: new Map() }, ['o/w'], new Set());
  assert.deepEqual(again(), []);

  // 11 lost its label, 12 merged, 13 closed.
  writeFileSync(open, JSON.stringify({ issues: [], pulls: [] }));
  settleSteps({ seen: new Map() }, ['o/w'], new Set());
  assert.deepEqual(again(), ['needs-human o/w#11', 'owner merge o/w#12', 'step failed o/w#13']);
});

test('watcher owner step of a repository not watched: its sent steps go without a call, one not sent stays, and a watched repository that cannot be read keeps its own with a warning', async (t) => {
  fakeGh();
  const { loader, logAt, ownerStep, setUserConfig } = await import('../src/common.mts');
  const { settleSteps, unsentSteps, stepSent } = await import('../src/unsent-steps.mts');
  const cfg = loader();
  setUserConfig({ providers: cfg.providers, issueMap: { 'o/tracker': { issues: 'github', repo: 'o/w' } } });
  const warned: string[] = [];
  logAt('warn', (line) => warned.push(line));
  t.after(() => { logAt('info'); setUserConfig(cfg); });
  const file = join(state, 'notices.json');
  writeFileSync(file, '{}');
  ownerStep('needs-human', 'o/w', 31, 'issue');
  ownerStep('needs-human', 'o/tracker', 32, 'issue');
  ownerStep('needs-human', 'gone/x', 33, 'issue');
  ownerStep('step failed', 'gone/x', 34, 'pull request');
  ownerStep('needs-human', 'late/y', 35, 'issue');
  for (const [id] of unsentSteps()) stepSent(id);
  ownerStep('owner merge', 'gone/x', 36, 'pull request');

  // No list is readable, and the repositories of the owner late were not listed yet.
  writeFileSync(open, '');
  writeFileSync(ghCalls, '');
  settleSteps({ seen: new Map() }, ['O/W'], new Set(['late']));

  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['needs-human o/w#31', 'needs-human o/tracker#32', 'needs-human late/y#35', 'owner merge gone/x#36']);
  const called = readFileSync(ghCalls, 'utf8');
  assert.match(called, /o\/w/);
  assert.doesNotMatch(called, /gone\/x|late\/y/);
  assert.deepEqual(warned.map((l) => /(\S+) owner steps: not read, so none is settled/.exec(l)?.[1]), ['o/w', 'o/tracker']);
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
