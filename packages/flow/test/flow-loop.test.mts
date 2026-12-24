import assert from 'node:assert/strict';
import test from 'node:test';
import { FLOW, FlowValidationError, validateFlowTemplate } from '@cedarloom/config/flow';
import { advanceFlow, STEP_PENDING } from '../src/flow-exec.mts';
import { compileFlow } from '../src/flow-plan.mts';

const review = (id: string, role: string, approved: string, more: object = {}, findings = 'fix') => ({ id, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role, transitions: { approved, findings, escalated: 'left', fail: 'failed' }, ...more });
const write = (id: string, role: string) => ({ id, kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role, transitions: { ok: 'review', fail: 'failed' } });
const end = (id: string, outcome: string) => ({ id, kind: 'end', writeAccess: 'read-only', outcome });
const looped = (loop: object, first: object = {}, more: object[] = []) => ({
  schemaVersion: 1, id: 'looped', name: 'looped', description: 'looped', entry: 'build',
  steps: [
    write('build', 'build'), review('review', 'review', 'security', { loop, ...first }, 'security-findings'), review('security', 'securityReview', 'gate'), review('security-findings', 'securityReview', 'fix'), write('fix', 'fix'), ...more,
    { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
    end('done', 'done'), end('left', 'escalated'), end('failed', 'failed'),
  ],
});

test('review loop template: 0 or 11 rounds, a second loop, a review step without an escalated way and a recheck beside it are refused', () => {
  const refused = (template: object, why: RegExp) => assert.throws(() => validateFlowTemplate(template), (e) => e instanceof FlowValidationError && why.test(e.message));
  validateFlowTemplate(looped({ rounds: 10 }));
  refused(looped({ rounds: 0 }), /rounds/);
  refused(looped({ rounds: 11 }), /rounds/);
  refused(looped({}, { transitions: { approved: 'security', findings: 'security-findings', fail: 'failed' } }), /escalated/);
  const by = (id: string) => ({ transitions: { approved: 'security', findings: 'security-findings', escalated: 'left', fail: id } });
  refused(looped({}, by('again'), [review('again', 'review', 'gate', { loop: {} })]), /one review loop/);
  refused(looped({}, by('recheck'), [review('recheck', 'recheck', 'gate')]), /no recheck step/);
});

test('review loop rounds: a loop that names none runs 3, one round at critical still the class\'s fix rounds and one more, and a class without reviews none', async () => {
  // The steps a run of the loop takes whose reviews always find something, and how it ends.
  const run = async (loop: object, risk: 'routine' | 'critical', flow = FLOW) => {
    const started: string[] = [];
    const out = await advanceFlow(compileFlow(validateFlowTemplate(looped(loop)), flow, risk), { completed: [], onComplete: () => {}, runStep: ({ step }) => { started.push(step.id); return { outcome: step.id === 'review' ? 'findings' : step.kind === 'gate' || step.role === 'securityReview' ? 'approved' : 'ok' }; } });
    return [started.join(' '), out.status === 'done' && out.terminalOutcome];
  };
  assert.deepEqual(await run({}, 'routine'), ['build review fix review fix review', 'escalated']);
  assert.deepEqual(await run({ rounds: 1 }, 'routine', { ...FLOW, gates: { ...FLOW.gates, routine: { ...FLOW.gates.routine, fixRounds: 0 } } }), ['build review', 'escalated']);
  assert.deepEqual(await run({ rounds: 1 }, 'critical'), ['build review security-findings fix review security-findings fix review security-findings', 'escalated']);
  assert.deepEqual(await run({}, 'routine', { ...FLOW, gates: { ...FLOW.gates, routine: { ...FLOW.gates.routine, review: 0 } } }), ['build gate', 'done']);
});

test('review loop at a raised class: a round whose fix raised the run to critical is replayed without the security review it did not have, and the next round runs it', async () => {
  const plan = compileFlow(validateFlowTemplate(looped({})), FLOW, 'critical'), started: string[] = [];
  const done = (step: string, outcome: 'ok' | 'findings' | 'approved' | 'retry', round?: number) => ({ step, branchPath: [], outcome, round });
  const completed = [done('build', 'ok'), done('review', 'findings', 1), done('fix', 'ok', 1), done('review', 'findings', 2), done('security-findings', 'findings', 2), done('fix', 'ok', 2)];
  const from = (n: number) => advanceFlow(plan, { completed: completed.slice(0, n), onComplete: () => {}, runStep: ({ step, occurrence }) => { started.push(`${step.id} ${occurrence}`); return STEP_PENDING; } });
  for (const n of [3, 4, 5, 6]) await from(n);
  assert.deepEqual(started, ['review 2', 'security-findings 1', 'fix 2', 'review 3']);
  // A round before, which passed and which the checks gate sent back to the review, had no security review either.
  const gated = validateFlowTemplate(looped({}));
  Object.assign(gated.steps.find((s) => s.id === 'gate')!, { transitions: { approved: 'done', rejected: 'failed', retry: 'review' } });
  const again: string[] = [], past = [done('build', 'ok'), done('review', 'approved', 1), done('gate', 'retry'), done('review', 'findings', 2), done('fix', 'ok', 2)];
  for (const n of [3, 5]) await advanceFlow(compileFlow(gated, FLOW, 'critical'), { completed: past.slice(0, n), onComplete: () => {}, runStep: ({ step, occurrence }) => { again.push(`${step.id} ${occurrence}`); return STEP_PENDING; } });
  assert.deepEqual(again, ['review 2', 'review 3']);
  // A spec step in the loop, which only critical runs, goes on by ok, the one good way it has.
  const audited = looped({}, {}, [{ ...write('audit', 'spec'), writeAccess: 'read-only', transitions: { ok: 'fix', fail: 'failed' } }]), asked: string[] = [];
  Object.assign(audited.steps.find((s) => (s as { id: string }).id === 'security-findings')!, { transitions: { approved: 'audit', findings: 'audit', escalated: 'left', fail: 'failed' } });
  await advanceFlow(compileFlow(validateFlowTemplate(audited), FLOW, 'critical'), { completed: completed.slice(0, 3), onComplete: () => {}, runStep: ({ step, occurrence }) => { asked.push(`${step.id} ${occurrence}`); return STEP_PENDING; } });
  assert.deepEqual(asked, ['review 2']);
});
