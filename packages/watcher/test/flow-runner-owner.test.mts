import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { withGitlab } from './fake-gitlab.mts';
import { advanceFlowRun, appendEvent, configWith, drop, end, gh, jobs, poll, root, skillStep, start, startFlowRun, stateOf, stopFlowRun, template, watcher } from './flow-runner-env.mts';
const { advanceFlowRuns } = await import('../src/flow-runner.mts');
const { STEP_PENDING } = await import('@cedarloom/flow/flow-exec');
const { notes, remember } = await import('../src/common.mts');
const { closingOf, recordJson } = await import('../src/runs/facts.mts');
const { RUN_DRAFT } = await import('../src/runs/draft.mts');
const { writeTicket } = await import('../src/runs/ticket.mts');

test('flow runner owner gate: a run without a pull request that waits at an owner gate is a step of its owner until it is answered', async () => {
  gh({});
  template('ask', 'approve', [{ id: 'approve', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { approved: 'done', rejected: 'stopped' } }, end('done', 'done'), end('stopped', 'stopped')]);
  const runId = startFlowRun(start('ask'));
  const said: string[] = [], note = () => notes.get('o/r#1 gate');
  await advanceFlowRuns({}, (line) => said.push(line));
  assert.deepEqual([said, note()?.hold, note()?.text.includes('`cedarloom gate approve o/r#1`')], [[], 'owner', true]);
  const gate = Object.values(stateOf(runId).gates)[0]!;
  appendEvent(runId, { event: 'gate.resolved', gateId: gate.gateId, decision: 'approved', actor: 'owner', authenticated: true, headSha: gate.headSha });
  await advanceFlowRuns({}, (line) => said.push(line));
  assert.deepEqual([said, stateOf(runId).outcome, note()?.hold], [[], 'done', null]);
});

test('flow runner stale check: a check whose read fails waits for the next poll, and goes on once the read works', async () => {
  template('stale-look', 'stale', [{ id: 'stale', kind: 'script', script: 'stale-check', writeAccess: 'read-only', transitions: { ok: 'look', rejected: 'stopped', fail: 'failed' } }, skillStep('look', 'read-only', 'done'), end('done', 'done'), end('stopped', 'stopped'), end('failed', 'failed')]);
  gh({ answers: [['closedByPullRequestsReferences', 'no JSON']] });
  const runId = startFlowRun(start('stale-look'));
  assert.deepEqual([(await advanceFlowRun(runId)).status, stateOf(runId).steps.at(-1)!.step], ['open', 'stale']);
  gh({});
  assert.deepEqual([(await advanceFlowRun(runId)).status, stateOf(runId).steps.at(-1)!.step], ['open', 'look']);
  drop(runId);
});

test('flow runner cancel during a start: the worker recorded after its run was cancelled is stopped on the next poll', async () => {
  gh({});
  const stopped = join(root, 'stopped-late');
  const sessionProvider = installSessionProvider(`import { writeFileSync } from 'node:fs';
const [sub, job] = process.argv.slice(2);
if (sub === 'stop') writeFileSync(${JSON.stringify(stopped)}, job);
console.log(JSON.stringify(sub === 'status' ? { job, status: 'running', result: null } : sub === 'stop' ? { job, stopped: true } : { job, removed: true }));
`, { id: 'late-session' });
  template('look-once', 'look', [skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const runId = startFlowRun(start('look-once'));
  await advanceFlowRun(runId);
  stopFlowRun(runId);
  const before = jobs();
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...before, { job: 'late', sessionProvider, repo: 'o/r', issue: 1, branch: 'cedarloom/1-x', started: new Date().toISOString(), flow: { run: runId, step: 'look', occurrence: 1 } }]));
  await poll();
  assert.equal(readFileSync(stopped, 'utf8'), 'late');
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(before));
});

test('flow runner closing line: a pull request names the issue of another host without closing the code host\'s own issue of that number', () => {
  const state = stateOf(startFlowRun(start('look-once'))), config = configWith();
  assert.equal(closingOf(state, 1), 'Closes o/r#1');
  remember('o/r', { ...config, providers: { ...config.providers, issues: 'gitlab' } });
  assert.equal(closingOf(state, 1), 'o/r#1');
  drop(state.runId);
});

test('refined ticket on GitLab: a line that starts with a quick action is escaped, and the next poll finds the text written and sends it no more', async () => {
  const config = configWith(), read = { title: 'Thin', body: 'Fix it.' };
  const runId = startFlowRun(start('look-once'));
  remember('o/r', { ...config, providers: { ...config.providers, issues: 'gitlab' } });
  recordJson(runId, 'ticket-read-look.json', 'ticket-read', 'look', read);
  recordJson(runId, 'draft.json', RUN_DRAFT, 'look', { ticket: { body: 'Fix the title.\n\n/label ~x\n  /close\nsrc/a.js', risk: 'medium' } });
  try {
    // The first poll writes the text, and its comment is refused, so the step runs again.
    await withGitlab({ issues: { 1: { title: read.title, description: read.body } }, refuse: '/issues/1/notes' }, async (writes) => {
      const texts = async () => (await writes()).flatMap(({ body }) => body['description'] ?? []);
      const text = 'Fix the title.\n\n\\/label ~x\n  \\/close\nsrc/a.js';
      assert.equal(writeTicket(stateOf(runId), 'write'), STEP_PENDING);
      assert.deepEqual(await texts(), [text]);
      assert.deepEqual(writeTicket(stateOf(runId), 'write'), { outcome: 'ok' });
      const sent = await writes();
      assert.deepEqual(await texts(), [text]);
      assert.deepEqual(writeTicket(stateOf(runId), 'write'), { outcome: 'ok' });
      assert.deepEqual(await writes(), sent);
    });
  } finally {
    remember('o/r', config);
    drop(runId);
  }
});
