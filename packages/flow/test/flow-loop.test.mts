import assert from 'node:assert/strict';
import test from 'node:test';
import { FLOW, FlowValidationError, validateFlowTemplate } from '@cedarloom/config/flow';
import { advanceFlow } from '../src/flow-exec.mts';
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
