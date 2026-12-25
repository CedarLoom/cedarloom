import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { advanceFlowRun, appendEvent, configWith, drop, end, gh, jobs, poll, root, skillStep, start, startFlowRun, stateOf, stopFlowRun, template, watcher } from './flow-runner-env.mts';
const { advanceFlowRuns } = await import('../src/flow-runner.mts');
const { notes, remember } = await import('../src/common.mts');
const { closingOf } = await import('../src/runs/facts.mts');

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
  poll();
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
