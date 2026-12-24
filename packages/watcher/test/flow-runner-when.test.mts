import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceFlowRun, end, gh, start, startFlowRun, stateOf, template } from './flow-runner-env.mts';

const labels = (...names: string[]) => ({ issue: { labels: names.map((name) => ({ name })) } });
const gate = { id: 'approve', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { approved: 'done', rejected: 'stopped' } };
// A ready check that only a ticket with cl:refine and no risk label gets, then the owner's gate. The body fails the check, whose
// transition is rejected, so a check that ran shows it.
template('when-labels', 'check', [
  { id: 'check', kind: 'script', writeAccess: 'read-only', script: 'ready-check', when: { labels: { has: ['@refine'], lacks: ['@risk'] } }, transitions: { ok: 'approve', rejected: 'approve', fail: 'failed' } },
  gate, end('done', 'done'), end('stopped', 'stopped'), end('failed', 'failed'),
]);

const firstStep = (runId: string) => {
  const step = stateOf(runId).steps[0]!;
  return [step.step, step.status, step.transition, step.reason];
};

test('flow runner when: a step runs only for a ticket with every label it has and none it lacks, else it is skipped by ok with the reason in the journal', async () => {
  gh(labels('cl:refine'));
  const met = startFlowRun(start('when-labels'));
  await advanceFlowRun(met);
  assert.deepEqual(firstStep(met).slice(0, 3), ['check', 'ok', 'rejected']);

  gh(labels('bug'));
  const lacks = startFlowRun(start('when-labels'));
  await advanceFlowRun(lacks);
  assert.deepEqual(firstStep(lacks), ['check', 'skipped', 'ok', 'the ticket lacks the label cl:refine']);

  gh(labels('CL:Refine', 'cl:risk:routine'));
  const extra = startFlowRun(start('when-labels'));
  await advanceFlowRun(extra);
  assert.deepEqual(firstStep(extra), ['check', 'skipped', 'ok', 'the ticket has the label cl:risk:<class>']);
});

test('flow runner when: labels are read as the step\'s turn comes, and a label changed after a skip does not run the step', async () => {
  gh(labels('cl:refine'));
  const runId = startFlowRun(start('when-labels', { labels: ['cl:refine'] }));
  // The label went between the run's start and the step's turn.
  gh(labels());
  await advanceFlowRun(runId);
  assert.equal(firstStep(runId)[1], 'skipped');
  // It is back on: the replay takes the recorded skip, and the run still waits at its gate.
  gh(labels('cl:refine'));
  const state = await advanceFlowRun(runId);
  assert.deepEqual(state.steps.map((s: { step: string; status: string }) => [s.step, s.status]), [['check', 'skipped'], ['approve', 'running']]);
});

test('flow runner when: a ticket whose labels cannot be read holds the step, neither run nor skipped, until a poll reads them', async () => {
  gh({ answers: [['repos/o/r/issues/1', 'not json']] });
  const runId = startFlowRun(start('when-labels'));
  await advanceFlowRun(runId);
  assert.deepEqual([stateOf(runId).status, stateOf(runId).steps.length], ['open', 0]);
  gh(labels());
  await advanceFlowRun(runId);
  assert.equal(firstStep(runId)[1], 'skipped');
});
