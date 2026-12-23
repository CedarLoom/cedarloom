import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FLOW, validateFlowTemplate, type Flow, type FlowStep, type Gate, type StaticScriptId, type TransitionOutcome } from '@cedarloom/config/flow';
import type { Risk } from '@cedarloom/shared/ranks';
import { compileFlow, type FlowPlan } from '../src/flow-plan.mts';
import { executeFlow } from '../src/flow-exec.mts';
import { resolveConfig } from '@cedarloom/config/config';

type Transitions = Exclude<FlowStep, { kind: 'end' }>['transitions'];
const FLOWS = new URL('../../../plugins/cedarloom/skills/workflow/assets/flows/', import.meta.url);
const builtin = (name: string) => validateFlowTemplate(JSON.parse(readFileSync(new URL(`${name}.flow.json`, FLOWS), 'utf8')), { layer: 'builtin' });
const IMPLEMENT_REVIEW = builtin('implement-review');

// The plan's graph as step id -> its transitions, a terminal as its outcome.
const graph = (plan: FlowPlan) => Object.fromEntries(plan.steps.map((s) => [s.id, s.kind === 'end' ? s.outcome : s.transitions]));
const flowWith = (gates: Partial<Record<Risk, Partial<Gate>>> = {}, rest: Partial<Flow> = {}): Flow => ({
  ...FLOW, ...rest,
  gates: { routine: { ...FLOW.gates.routine, ...gates.routine }, elevated: { ...FLOW.gates.elevated, ...gates.elevated }, critical: { ...FLOW.gates.critical, ...gates.critical } },
});
// The transitions of the plan's step id, undefined for a step it leaves out.
const movesOf = (plan: FlowPlan, id: string): Transitions | undefined => {
  const step = plan.steps.find((s) => s.id === id);
  return step === undefined || step.kind === 'end' ? undefined : step.transitions;
};
const ends = { merged: 'merged', stopped: 'stopped', failed: 'failed', escalated: 'escalated', 'already-done': 'stopped', 'not-ready': 'not-ready' };

// Today's spine, as skills/workflow/SKILL.md, docs/review-loop.md and docs/workflow.md describe it per risk class: the ready check first,
// which ends an issue that fails it as not ready, and the stale check before the review and again before the gate, where a task done
// elsewhere stops. At recheck blocking a fix round that fixed no Blocking
// finding (approved) goes on without a recheck.
const STALE = { rejected: 'already-done', fail: 'failed' };
const SPINE = {
  ready: { ok: 'classify', rejected: 'not-ready', fail: 'failed' },
  classify: { ok: 'build', fail: 'failed' },
  build: { ok: 'stale', fail: 'failed' },
  stale: { ok: 'review', ...STALE },
  review: { approved: 'stale-again', findings: 'fix', fail: 'escalated' },
  fix: { ok: 'recheck', approved: 'stale-again', fail: 'failed' },
  recheck: { approved: 'stale-again', findings: 'fix', escalated: 'stale-again', fail: 'escalated' },
  'stale-again': { ok: 'gate', ...STALE },
  gate: { approved: 'merge', findings: 'recheck', retry: 'review', rejected: 'failed' },
  merge: { approved: 'merged', findings: 'recheck', retry: 'review', rejected: 'stopped' },
  ...ends,
};
// A routine change the behavior-free script passes (approved) goes from the stale check to the gate without its review.
const ROUTINE = { ...SPINE, stale: { ok: 'behavior', ...STALE }, behavior: { approved: 'gate', ok: 'review', fail: 'review' } };
// Review 0 runs no review, security review, fix or recheck, so nothing escalates.
// The gates' re-review edges land on the stale check, as the review and recheck they lead to drop.
const { review: _r, fix: _f, recheck: _c, escalated: _e, ...NO_REVIEW } = { ...SPINE, stale: { ok: 'stale-again', ...STALE }, gate: { ...SPINE.gate, findings: 'stale-again', retry: 'stale-again' }, merge: { ...SPINE.merge, findings: 'stale-again', retry: 'stale-again' } };

test('default flow: builtin/implement-review compiles under the default gates into the spine of each risk class', () => {
  for (const [risk, spine] of [['routine', ROUTINE], ['elevated', SPINE]] as const) {
    const plan = compileFlow(IMPLEMENT_REVIEW, FLOW, risk);
    assert.equal(plan.entry, 'ready');
    assert.deepEqual(graph(plan), spine, risk);
    assert.deepEqual([plan.gate, plan.followUps, plan.conflictFollowUps, plan.points], [FLOW.gates[risk], 2, 3, FLOW.points], risk);
  }
  const critical = compileFlow(IMPLEMENT_REVIEW, FLOW, 'critical');
  assert.deepEqual(graph(critical), {
    ...SPINE,
    classify: { ok: 'spec', fail: 'failed' },
    spec: { ok: 'build', fail: 'failed' },
    review: { approved: 'security', findings: 'security-findings', fail: 'escalated' },
    security: { approved: 'stale-again', findings: 'fix', fail: 'escalated' },
    'security-findings': { approved: 'fix', findings: 'fix', fail: 'escalated' },
    // recheck always: every fix round is rechecked.
    fix: { ok: 'recheck', approved: 'recheck', fail: 'failed' },
  });
  assert.equal(critical.planHash.length, 64);
});

test('default flow: flow.gates, flow.followUps and flow.points shape the plan', () => {
  assert.deepEqual(graph(compileFlow(IMPLEMENT_REVIEW, flowWith({ routine: { review: 0 } }), 'routine')), NO_REVIEW);
  // Review 0 at critical also drops the security review and its fix rounds, as review.mts refuses them.
  const bare = compileFlow(IMPLEMENT_REVIEW, flowWith({ critical: { review: 0 } }), 'critical');
  assert.deepEqual(graph(bare), { ...NO_REVIEW, classify: { ok: 'spec', fail: 'failed' }, spec: { ok: 'build', fail: 'failed' } });
  assert.deepEqual([bare.gate.securityReview, bare.gate.fixRounds, bare.gate.recheck], [false, 0, 'never']);
  // No recheck: a fix round goes on to the gate.
  const { recheck: _n, ...noRecheck } = SPINE;
  assert.deepEqual(graph(compileFlow(IMPLEMENT_REVIEW, flowWith({ elevated: { recheck: 'never' } }), 'elevated')), { ...noRecheck, fix: { ok: 'stale-again', approved: 'stale-again', fail: 'failed' }, gate: { ...SPINE.gate, findings: 'stale-again' }, merge: { ...SPINE.merge, findings: 'stale-again' } });
  // No fix rounds: findings go on to the gate, for the owner.
  const { fix: _x, recheck: _y, ...noFix } = ROUTINE;
  assert.deepEqual(graph(compileFlow(IMPLEMENT_REVIEW, flowWith({ routine: { fixRounds: 0 } }), 'routine')), { ...noFix, review: { approved: 'stale-again', findings: 'stale-again', fail: 'escalated' }, gate: { ...ROUTINE.gate, findings: 'stale-again' }, merge: { ...ROUTINE.merge, findings: 'stale-again' } });
  // Critical without spec and security review, as a user config may set it.
  assert.deepEqual(graph(compileFlow(IMPLEMENT_REVIEW, flowWith({ critical: { spec: false, securityReview: false } }), 'critical')), { ...SPINE, fix: { ok: 'recheck', approved: 'recheck', fail: 'failed' } });
  // A spec and a security review at routine, as a project config may tighten it: no review skip then.
  const tight = compileFlow(IMPLEMENT_REVIEW, flowWith({ routine: { spec: true, securityReview: true } }), 'routine');
  assert.deepEqual([movesOf(tight, 'classify')?.ok, movesOf(tight, 'stale')?.ok, movesOf(tight, 'behavior'), movesOf(tight, 'review'), movesOf(tight, 'security')?.approved], ['spec', 'review', undefined, { approved: 'security', findings: 'security-findings', fail: 'escalated' }, 'stale-again']);

  const before = [{ run: ['oxlint'], layer: 'user' as const }];
  const plan = compileFlow(IMPLEMENT_REVIEW, flowWith({}, { followUps: 0, points: { ...FLOW.points, gate: { before } } }), 'routine');
  assert.deepEqual([plan.followUps, plan.points.gate.before], [0, before]);
});

test('default flow: a template only tightens the config and must keep its plan under the dominance rule', () => {
  const tighter = { ...IMPLEMENT_REVIEW, id: 'mine', gates: { critical: { fixRounds: 3 }, routine: { securityReview: true } }, followUps: 5 };
  const plan = compileFlow(tighter, FLOW, 'critical');
  assert.deepEqual([plan.gate.securityReview, plan.gate.fixRounds, plan.followUps, plan.template], [true, 3, 2, 'mine']);
  assert.ok(compileFlow(tighter, FLOW, 'routine').steps.some((s) => s.id === 'security'));
  // A looser gate is refused, and so are routine and elevated fix rounds other than the config's, both ways.
  assert.throws(() => compileFlow({ ...IMPLEMENT_REVIEW, id: 'mine', gates: { critical: { securityReview: false } } }, FLOW, 'critical'), /gates\.critical\.securityReview: false is looser than true/);
  for (const fixRounds of [0, 5]) {
    for (const risk of ['routine', 'elevated'] as const) assert.throws(() => compileFlow({ ...IMPLEMENT_REVIEW, gates: { [risk]: { fixRounds } } }, FLOW, risk), /the fix rounds of routine and elevated work are the user's to set/, `${risk} fixRounds ${fixRounds}`);
  }

  // A step left out needs an approved or ok transition to pass the run on.
  const stuck = { ...IMPLEMENT_REVIEW, steps: IMPLEMENT_REVIEW.steps.map((s) => (s.id === 'spec' ? { ...s, transitions: { fail: 'failed' } } : s)) };
  assert.throws(() => compileFlow(stuck, FLOW, 'routine'), /step spec cannot be left out at routine/);
  // A step whose way to an end ran through a step left out cannot be kept.
  const loop = { ...IMPLEMENT_REVIEW, steps: IMPLEMENT_REVIEW.steps.map((s) => (s.kind === 'end' ? s : s.id === 'stale-again' ? { ...s, transitions: { ok: 'security' } } : s.id === 'security' ? { ...s, transitions: { ...s.transitions, approved: 'stale-again' } } : s)) };
  assert.throws(() => compileFlow(loop, FLOW, 'routine'), /steps stale-again cannot reach an end at routine/);
  // Only a fix round that fixed no Blocking finding skips the recheck, and only at recheck blocking.
  const withFix = (transitions: Transitions) => ({ ...IMPLEMENT_REVIEW, steps: IMPLEMENT_REVIEW.steps.map((s) => (s.id === 'fix' ? { ...s, transitions } : s)) });
  assert.throws(() => compileFlow(withFix({ ok: 'stale-again', approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /dominance \(routine\): fix step fix can reach a shipping end step without a read-only recheck step/);
  assert.throws(() => compileFlow(withFix({ approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /without a read-only recheck step/);
  // A round that fixed a Blocking finding may not reach the skip through another round either.
  assert.throws(() => compileFlow(withFix({ ok: 'fix', approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /without a read-only recheck step/);
  assert.deepEqual(movesOf(compileFlow(IMPLEMENT_REVIEW, flowWith({ routine: { recheck: 'always' } }), 'routine'), 'fix'), { ok: 'recheck', approved: 'recheck', fail: 'failed' });
  // The behavior-free verdict stands in for the review only on its approved outcome, only from the behavior-free script, and never as a
  // recheck.
  const withBehavior = (transitions: Transitions, script: StaticScriptId = 'behavior-free') => ({ ...IMPLEMENT_REVIEW, steps: IMPLEMENT_REVIEW.steps.map((s) => (s.id === 'behavior' && s.kind === 'script' && s.script !== undefined ? { ...s, script, transitions } : s)) });
  assert.throws(() => compileFlow(withBehavior({ approved: 'gate', ok: 'gate', fail: 'review' }), FLOW, 'routine'), /workspace step build can reach a shipping end step without a passing fresh read-only review step/);
  assert.throws(() => compileFlow(withBehavior({ approved: 'gate', ok: 'review', fail: 'gate' }), FLOW, 'routine'), /without a passing fresh read-only review step/);
  assert.throws(() => compileFlow(withBehavior({ approved: 'gate', ok: 'review', fail: 'review' }, 'wait-checks'), FLOW, 'routine'), /without a passing fresh read-only review step/);
  // Without an ok outcome beside it, a change the script does not pass would have no way on.
  assert.throws(() => compileFlow(withBehavior({ approved: 'gate', fail: 'review' }), FLOW, 'routine'), /without a passing fresh read-only review step/);
  assert.throws(() => compileFlow(withFix({ ok: 'behavior', approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /fix step fix can reach a shipping end step without a read-only recheck step/);
  // Elsewhere the verdict skips nothing: its approved outcome leads to the review, so the step drops.
  for (const [risk, flow] of [['elevated', FLOW], ['critical', FLOW], ['routine', flowWith({ routine: { securityReview: true } })]] as const) {
    assert.ok(!compileFlow(IMPLEMENT_REVIEW, flow, risk).steps.some((s) => s.id === 'behavior'), risk);
  }
  // A plan whose fix rounds skip the gate breaks the dominance rule.
  const ungated = { ...IMPLEMENT_REVIEW, steps: IMPLEMENT_REVIEW.steps.map((s) => (s.id === 'recheck' && s.kind !== 'end' ? { ...s, transitions: { ...s.transitions, approved: 'merged' } } : s)) };
  assert.throws(() => compileFlow(ungated, FLOW, 'routine'), /dominance \(routine\)/);
});

test('default flow: builtin/implement runs no reviews at any class, whatever the gates ask, and no template without noReviews, or in a project, does', () => {
  const IMPLEMENT = builtin('implement');
  const strict = flowWith({ elevated: { securityReview: true }, critical: { review: 2, securityReview: true } });
  for (const risk of ['routine', 'elevated', 'critical'] as const) {
    for (const flow of [FLOW, strict]) assert.deepEqual(compileFlow(IMPLEMENT, flow, risk).steps.map((s) => s.id), ['triage', 'refine', 'write', 'build', 'rebuild', 'checks', 'merge', 'merged', 'stopped', 'failed', 'waits'], risk);
  }
  const { noReviews: _w, ...bare } = IMPLEMENT;
  assert.throws(() => compileFlow(bare, FLOW, 'routine'), /dominance \(routine\): workspace step build can reach a shipping end step without a passing fresh read-only review step/);
  assert.throws(() => validateFlowTemplate({ ...IMPLEMENT, id: 'mine' }, { layer: 'project' }), /a project template cannot run no reviews/);
  assert.throws(() => validateFlowTemplate({ ...IMPLEMENT, noReviews: false }, { layer: 'builtin' }), /flow\.noReviews: must be true/);
});

test('default flow: a run follows the steps of its risk class, so the verdict skips a review only at routine', async () => {
  const raw = JSON.parse(readFileSync(new URL('implement-review.flow.json', FLOWS), 'utf8'));
  const OUTCOME: Partial<Record<string, TransitionOutcome>> = { classify: 'ok', build: 'ok', stale: 'ok', behavior: 'approved', 'stale-again': 'ok', review: 'approved', security: 'approved', gate: 'approved', merge: 'approved' };
  const path = async (risk: Risk) => {
    const ran: string[] = [];
    const result = await executeFlow(raw, { validate: { risk }, maxWorkers: 1, async runStep({ step }) { ran.push(step.id); return { outcome: OUTCOME[step.id] ?? 'ok' }; } });
    assert.equal(result.terminalStepId, 'merged', risk);
    return ran;
  };
  assert.deepEqual(await path('routine'), ['ready', 'classify', 'spec', 'build', 'stale', 'behavior', 'gate', 'merge']);
  for (const risk of ['elevated', 'critical'] as const) assert.ok((await path(risk)).includes('review'), risk);
});

test('default flow: a run ends escalated once its fix rounds are spent, however often the recheck finds more', async () => {
  const raw = JSON.parse(readFileSync(new URL('implement-review.flow.json', FLOWS), 'utf8'));
  const OUTCOME: Partial<Record<string, TransitionOutcome>> = { review: 'approved', security: 'findings', recheck: 'findings' };
  for (const [risk, rounds] of [['elevated', 1], ['critical', 2]] as const) {
    const ran: string[] = [];
    const result = await executeFlow(raw, { validate: { risk }, maxWorkers: 1, async runStep({ step }) { if (ran.push(step.id) > 40) throw new Error('the fix rounds never end'); return { outcome: OUTCOME[step.id] ?? 'ok' }; } });
    assert.equal(result.terminalOutcome, 'escalated', risk);
    assert.equal(ran.filter((id) => id === 'fix').length, rounds, risk);
  }
});

test('default flow: the verdict stands in for no review inside a parallel branch', () => {
  const branch = (behaviorApproved: string) => ({
    schemaVersion: 1,
    id: 'branch-verdict',
    name: 'Branch verdict',
    description: 'A writing branch that would skip its review on the behavior-free verdict.',
    entry: 'work',
    steps: [
      {
        id: 'work',
        kind: 'parallel',
        writeAccess: 'workspace',
        branches: [
          {
            id: 'a',
            entry: 'a-build',
            steps: [
              { id: 'a-build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'a-behavior', fail: 'a-fail' } },
              { id: 'a-behavior', kind: 'script', writeAccess: 'read-only', script: 'behavior-free', transitions: { approved: behaviorApproved, ok: 'a-review', fail: 'a-review' } },
              { id: 'a-review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { approved: 'a-done', findings: 'a-fail', fail: 'a-fail' } },
              { id: 'a-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'a-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'b',
            entry: 'b-run',
            steps: [
              { id: 'b-run', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'b-done', fail: 'b-fail' } },
              { id: 'b-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'b-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
        ],
        transitions: { ok: 'gate', fail: 'failed' },
      },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { approved: 'merged', rejected: 'failed' } },
      { id: 'merged', kind: 'end', writeAccess: 'read-only', outcome: 'merged' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  validateFlowTemplate(branch('a-review'), { risk: 'routine' });
  assert.throws(() => validateFlowTemplate(branch('a-done'), { risk: 'routine' }), /writing branch work\/a: workspace step a-build can reach a branch-success end step without a passing fresh read-only review step/);
});

test('default flow: a compiled plan follows the steps of its risk class inside parallel branches too', () => {
  const branchy = validateFlowTemplate({
    schemaVersion: 1,
    id: 'branchy',
    name: 'Branchy',
    description: 'A read-only branch that would skip its analysis on the behavior-free verdict.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'checks', fail: 'failed' } },
      {
        id: 'checks',
        kind: 'parallel',
        writeAccess: 'read-only',
        branches: [
          {
            id: 'a',
            entry: 'bf',
            steps: [
              { id: 'bf', kind: 'script', writeAccess: 'read-only', script: 'behavior-free', transitions: { approved: 'a-done', ok: 'a-rev', fail: 'a-fail' } },
              { id: 'a-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'a-done', fail: 'a-fail' } },
              { id: 'a-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'a-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'b',
            entry: 'b-run',
            steps: [
              { id: 'b-run', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'b-done', fail: 'b-fail' } },
              { id: 'b-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'b-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
        ],
        transitions: { ok: 'review', fail: 'failed' },
      },
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'security', findings: 'failed' } },
      { id: 'security', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate', findings: 'failed' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  const plan = compileFlow(branchy, FLOW, 'critical');
  const checks = plan.steps.find((s) => s.id === 'checks');
  assert.ok(checks?.kind === 'parallel');
  const first = checks.branches[0]?.steps[0];
  assert.ok(first?.kind === 'script');
  assert.equal(first.transitions.approved, 'a-rev');
});

test('default flow: builtin/shape and builtin/implement-review name a model role on each skill step; shape runs on the standard grade until the owner approves the ticket', () => {
  const shape = builtin('shape');
  for (const t of [shape, IMPLEMENT_REVIEW]) for (const s of t.steps.filter((s) => s.kind === 'skill')) assert.ok(s.modelRole, `${t.id} ${s.id}`);
  const home = mkdtempSync(join(tmpdir(), 'cedarloom-shape-'));
  try {
    const { models } = resolveConfig({ project: home, skipProject: true, env: { HOME: home, XDG_CONFIG_HOME: join(home, 'config') } });
    const gradeOf = (role: keyof typeof models.levels | keyof typeof models) => {
      const run = models.levels[role as keyof typeof models.levels]?.elevated ?? models[role as keyof typeof models];
      return 'grade' in run ? run.grade : undefined;
    };
    assert.deepEqual(shape.steps.filter((s) => s.kind === 'skill').map((s) => [s.id, gradeOf(s.modelRole!)]), [['plan', 'standard'], ['refine', 'standard'], ['split', 'standard'], ['file', 'standard']]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  // A draft that fails the ready check ends not ready; only the owner's approval files it.
  const plan = graph(compileFlow(shape, FLOW, 'routine'));
  assert.deepEqual([plan['ready'], plan['unready'], plan['approve']], [{ ok: 'approve', rejected: 'unready', fail: 'failed' }, 'not-ready', { approved: 'file', rejected: 'stopped' }]);
});

