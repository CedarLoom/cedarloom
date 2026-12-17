import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BUILTIN_TEMPLATES, FLOW, FlowValidationError, validateFlowTemplate } from '../core/flow.mts';
import { executeFlow } from '../core/flow-exec.mts';
import { compileFlow, routeDeliverIssue } from '../core/flow-plan.mts';

const TERMINALS = ['merged', 'stopped', 'failed', 'escalated'];
const FLOWS = new URL('../skills/workflow/assets/flows/', import.meta.url);
const DEFAULT = validateFlowTemplate(JSON.parse(readFileSync(new URL('default.flow.json', FLOWS), 'utf8')), { layer: 'builtin' });

// The plan's graph as step id -> its transitions, a terminal as its outcome.
const graph = (plan) => Object.fromEntries(plan.steps.map((s) => [s.id, s.kind === 'terminal' ? s.outcome : s.transitions]));
const flowWith = (gates = {}, rest = {}) => ({ ...FLOW, ...rest, gates: Object.fromEntries(Object.entries(FLOW.gates).map(([risk, gate]) => [risk, { ...gate, ...gates[risk] }])) });
const ends = { ...Object.fromEntries(TERMINALS.map((t) => [t, t])), 'already-done': 'stopped' };

// Today's spine, as skills/workflow/SKILL.md, docs/review-loop.md and docs/workflow.md describe it per risk class: the stale check
// before the review and again before the gate, where a task done elsewhere stops. At recheck blocking a fix round that fixed no Blocking
// finding (approved) goes on without a recheck.
const STALE = { rejected: 'already-done', fail: 'failed' };
const SPINE = {
  classify: { ok: 'build', fail: 'failed' },
  build: { ok: 'stale', fail: 'failed' },
  stale: { ok: 'review', ...STALE },
  review: { approved: 'stale-again', findings: 'fix', fail: 'escalated' },
  fix: { ok: 'recheck', approved: 'stale-again', fail: 'failed' },
  recheck: { approved: 'stale-again', findings: 'fix', escalated: 'stale-again', fail: 'escalated' },
  'stale-again': { ok: 'gate', ...STALE },
  gate: { approved: 'merge', rejected: 'failed' },
  merge: { approved: 'merged', rejected: 'stopped' },
  ...ends,
};
// Review 0 runs no review, security review, fix or recheck, so nothing escalates.
const { review: _r, fix: _f, recheck: _c, escalated: _e, ...NO_REVIEW } = { ...SPINE, stale: { ok: 'stale-again', ...STALE } };

test('default flow: the shipped templates are the ones a config may name', () => {
  assert.deepEqual(readdirSync(FLOWS).map((f) => `builtin/${f.replace(/\.flow\.json$/, '')}`).sort(), [...BUILTIN_TEMPLATES].sort());
  assert.equal(DEFAULT.id, FLOW.defaultTemplate);
});

test('default flow: builtin/default compiles under the default gates into the spine of each risk class', () => {
  for (const risk of ['routine', 'elevated']) {
    const plan = compileFlow(DEFAULT, FLOW, risk);
    assert.equal(plan.entry, 'classify');
    assert.deepEqual(graph(plan), SPINE, risk);
    assert.deepEqual([plan.gate, plan.followUps, plan.conflictFollowUps, plan.points], [FLOW.gates[risk], 2, 3, FLOW.points], risk);
  }
  const critical = compileFlow(DEFAULT, FLOW, 'critical');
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
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ routine: { review: 0 } }), 'routine')), NO_REVIEW);
  // Review 0 at critical also drops the security review and its fix rounds, as review.mts refuses them.
  const bare = compileFlow(DEFAULT, flowWith({ critical: { review: 0 } }), 'critical');
  assert.deepEqual(graph(bare), { ...NO_REVIEW, classify: { ok: 'spec', fail: 'failed' }, spec: { ok: 'build', fail: 'failed' } });
  assert.deepEqual([bare.gate.securityReview, bare.gate.fixRounds, bare.gate.recheck], [false, 0, 'never']);
  // No recheck: a fix round goes on to the gate.
  const { recheck: _n, ...noRecheck } = SPINE;
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ elevated: { recheck: 'never' } }), 'elevated')), { ...noRecheck, fix: { ok: 'stale-again', approved: 'stale-again', fail: 'failed' } });
  // No fix rounds: findings go on to the gate, for the owner.
  const { fix: _x, recheck: _y, ...noFix } = SPINE;
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ routine: { fixRounds: 0 } }), 'routine')), { ...noFix, review: { approved: 'stale-again', findings: 'stale-again', fail: 'escalated' } });
  // Critical without spec and security review, as a user config may set it.
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ critical: { spec: false, securityReview: false } }), 'critical')), { ...SPINE, fix: { ok: 'recheck', approved: 'recheck', fail: 'failed' } });
  // A spec and a security review at routine, as a project config may tighten it.
  const tight = graph(compileFlow(DEFAULT, flowWith({ routine: { spec: true, securityReview: true } }), 'routine'));
  assert.deepEqual([tight.classify.ok, tight.review, tight.security.approved], ['spec', { approved: 'security', findings: 'security-findings', fail: 'escalated' }, 'stale-again']);

  const before = [{ run: ['oxlint'], layer: 'user' }];
  const plan = compileFlow(DEFAULT, flowWith({}, { followUps: 0, points: { gate: { before }, followUp: { conflict: null } } }), 'routine');
  assert.deepEqual([plan.followUps, plan.points.gate.before], [0, before]);
});

test('default flow: a template only tightens the config and must keep its plan under the dominance rule', () => {
  const looser = { ...DEFAULT, id: 'mine', gates: { critical: { securityReview: false, fixRounds: 1 } }, followUps: 5 };
  const plan = compileFlow(looser, FLOW, 'critical');
  assert.deepEqual([plan.gate.securityReview, plan.gate.fixRounds, plan.followUps, plan.template], [true, 2, 2, 'mine']);
  assert.ok(plan.steps.some((s) => s.id === 'security'));
  // Routine and elevated fix rounds stay the config's, both ways.
  for (const fixRounds of [0, 5]) {
    const own = compileFlow({ ...DEFAULT, gates: { routine: { fixRounds }, elevated: { fixRounds } } }, FLOW, 'routine');
    assert.deepEqual([own.gate.fixRounds, graph(own)], [1, SPINE], `template fixRounds ${fixRounds}`);
  }

  // A step left out needs an approved or ok transition to pass the run on.
  const stuck = { ...DEFAULT, steps: DEFAULT.steps.map((s) => (s.id === 'spec' ? { ...s, transitions: { fail: 'failed' } } : s)) };
  assert.throws(() => compileFlow(stuck, FLOW, 'routine'), /step spec cannot be left out at routine/);
  // A step whose way to an end ran through a step left out cannot be kept.
  const loop = { ...DEFAULT, steps: DEFAULT.steps.map((s) => (s.id === 'stale-again' ? { ...s, transitions: { ok: 'security' } } : s.id === 'security' ? { ...s, transitions: { ...s.transitions, approved: 'stale-again' } } : s)) };
  assert.throws(() => compileFlow(loop, FLOW, 'routine'), /steps stale-again cannot reach an end at routine/);
  // Only a fix round that fixed no Blocking finding skips the recheck, and only at recheck blocking.
  const withFix = (transitions) => ({ ...DEFAULT, steps: DEFAULT.steps.map((s) => (s.id === 'fix' ? { ...s, transitions } : s)) });
  assert.throws(() => compileFlow(withFix({ ok: 'stale-again', approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /dominance \(routine\): fix step fix can reach a shipping terminal without a read-only recheck step/);
  assert.throws(() => compileFlow(withFix({ approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /without a read-only recheck step/);
  // A round that fixed a Blocking finding may not reach the skip through another round either.
  assert.throws(() => compileFlow(withFix({ ok: 'fix', approved: 'stale-again', fail: 'failed' }), FLOW, 'routine'), /without a read-only recheck step/);
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ routine: { recheck: 'always' } }), 'routine')).fix, { ok: 'recheck', approved: 'recheck', fail: 'failed' });
  // A plan whose fix rounds skip the gate breaks the dominance rule.
  const ungated = { ...DEFAULT, steps: DEFAULT.steps.map((s) => (s.id === 'recheck' ? { ...s, transitions: { ...s.transitions, approved: 'merged' } } : s)) };
  assert.throws(() => compileFlow(ungated, FLOW, 'routine'), /dominance \(routine\)/);
});

test('deliver flow: an issue failing the ready check goes back with the refinement label, and a passing routine issue skips shape', async () => {
  const unreadyBody = [
    '**Goal:** Add a feature.',
    '',
    '**Size:** L',
    '',
    '**Risk:** routine',
  ].join('\n');
  const sentBack = routeDeliverIssue({ body: unreadyBody, risk: 'routine' });
  assert.equal(sentBack.action, 'send-back');
  assert.equal(sentBack.template, 'builtin/deliver');
  assert.equal(sentBack.terminal, 'needs-refinement');
  assert.equal(sentBack.addLabel, 'cl:needs-refinement');
  assert.equal(sentBack.dropLabel, 'cl:ready-for-agent');
  assert.ok(sentBack.problems.length > 0);

  // Custom configured refinement label is respected.
  const customBack = routeDeliverIssue(
    { body: unreadyBody, risk: 'routine' },
    { labels: { ready: 'ready-custom', refinement: 'refine-me' } },
  );
  assert.equal(customBack.action, 'send-back');
  assert.equal(customBack.addLabel, 'refine-me');
  assert.equal(customBack.dropLabel, 'ready-custom');

  // A routine issue that passes the ready check compiles builtin/deliver and skips shape (spec) during execution too.
  const readyBody = [
    '**Goal:** Add per-step model validation for starter flows.',
    '',
    '**Done when:**',
    '- Starter flows validate and resolve models. Check: `node --test plugins/cedarloom/test/flow-templates.test.mjs`',
    '',
    '**Size:** S',
    '',
    '**Risk:** routine',
  ].join('\n');
  const routineDeliver = routeDeliverIssue({ body: readyBody, risk: 'routine' });
  assert.equal(routineDeliver.action, 'deliver');
  assert.equal(routineDeliver.template, 'builtin/deliver');
  assert.equal(routineDeliver.skipsShape, true);
  assert.equal(routineDeliver.plan.entry, 'ready-check');
  assert.equal(routineDeliver.plan.steps.some((s) => s.id === 'spec'), false);
  const routineGraph = graph(routineDeliver.plan);
  assert.deepEqual(routineGraph['ready-check'], { ok: 'classify', rejected: 'needs-refinement', fail: 'failed' });
  assert.equal(routineGraph.classify.ok, 'build');

  const runSteps = async (plan) => {
    const executed = [];
    const res = await executeFlow(plan, {
      runStep: async ({ step }) => {
        executed.push(step.id);
        if (step.kind === 'gate' || step.role === 'review' || step.role === 'securityReview') return { outcome: 'approved' };
        return { outcome: 'ok' };
      },
    });
    return { executed, terminalOutcome: res.terminalOutcome };
  };
  const routineExec = await runSteps(routineDeliver.plan);
  assert.equal(routineExec.terminalOutcome, 'merged');
  assert.deepEqual(routineExec.executed, ['ready-check', 'classify', 'build', 'stale', 'review', 'stale-again', 'gate', 'merge']);

  // A critical issue passing the ready check runs both spec and security during execution.
  const criticalDeliver = routeDeliverIssue({ body: readyBody.replace('**Risk:** routine', '**Risk:** critical'), risk: 'critical' });
  assert.equal(criticalDeliver.action, 'deliver');
  assert.equal(criticalDeliver.skipsShape, false);
  assert.equal(criticalDeliver.plan.steps.some((s) => s.id === 'spec'), true);
  assert.equal(graph(criticalDeliver.plan).classify.ok, 'spec');
  const criticalExec = await runSteps(criticalDeliver.plan);
  assert.equal(criticalExec.terminalOutcome, 'merged');
  assert.deepEqual(criticalExec.executed, ['ready-check', 'classify', 'spec', 'build', 'stale', 'review', 'security', 'stale-again', 'gate', 'merge']);

  // Malformed or loosened FlowPlans cannot bypass 0010 dominance or caller validate floors/risks.
  const passStep = async ({ step }) => ({
    outcome: step.kind === 'gate' || step.role === 'review' || step.role === 'securityReview' ? 'approved' : 'ok',
  });
  const forgedSteps = [
    { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', transitions: { ok: 'gate', fail: 'failed' } },
    { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'merged', rejected: 'failed' } },
    { id: 'merged', kind: 'terminal', writeAccess: 'read-only', outcome: 'merged' },
    { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
  ];
  await assert.rejects(
    executeFlow({ template: 'bypass-flow', planHash: 'a'.repeat(64), risk: 'critical', gate: {}, followUps: 0, entry: 'build', steps: forgedSteps }, { runStep: passStep }),
    (err) => err instanceof FlowValidationError && /plan\.gate\.review/.test(err.message),
  );
  const zeroGate = { review: 0, fixRounds: 0, recheck: 'never', spec: false, securityReview: false };
  const loosenedPlan = { template: 'bypass-flow', planHash: 'a'.repeat(64), risk: 'routine', gate: zeroGate, followUps: 0, entry: 'build', steps: forgedSteps };
  await assert.rejects(
    executeFlow(loosenedPlan, { validate: { layer: 'project', risk: 'critical', baseFloor: FLOW }, runStep: passStep }),
    (err) => err instanceof FlowValidationError && /does not match validate\.risk/.test(err.message),
  );
  await assert.rejects(
    executeFlow({ ...loosenedPlan, risk: 'critical' }, { validate: { layer: 'project', risk: 'critical', baseFloor: FLOW }, runStep: passStep }),
    (err) => err instanceof FlowValidationError && /gates\.critical\.review/.test(err.message),
  );
  await assert.rejects(
    executeFlow({ ...loosenedPlan, risk: 'critical' }, { validate: { baseFloor: FLOW }, runStep: passStep }),
    (err) => err instanceof FlowValidationError && /gates\.critical\.review/.test(err.message),
  );
  // Project layer without explicit baseFloor enforces FLOW floor; review=0 floor only zeroes when plan.gate.review is also 0.
  await assert.rejects(
    executeFlow({ ...loosenedPlan, risk: 'critical', followUps: 10 }, { validate: { layer: 'project' }, runStep: passStep }),
    (err) => err instanceof FlowValidationError && /followUps 10 exceeds floor 2/.test(err.message),
  );
  const reviewedSteps = [
    { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review', fail: 'failed' } },
    { id: 'review', kind: 'agent', writeAccess: 'read-only', role: 'review', transitions: { approved: 'gate', fail: 'failed' } },
    { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'merged', rejected: 'failed' } },
    { id: 'merged', kind: 'terminal', writeAccess: 'read-only', outcome: 'merged' },
    { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
  ];
  const critZeroReviewFloor = flowWith({ critical: { review: 0 } });
  await assert.rejects(
    executeFlow(
      { template: 'bypass-flow', planHash: 'a'.repeat(64), risk: 'critical', gate: { review: 1, fixRounds: 0, recheck: 'never', spec: true, securityReview: false }, followUps: 0, entry: 'build', steps: reviewedSteps },
      { validate: { layer: 'project', baseFloor: critZeroReviewFloor }, runStep: passStep },
    ),
    (err) => err instanceof FlowValidationError && /gates\.critical\.fixRounds/.test(err.message),
  );
  const routineZeroReviewFloor = flowWith({ routine: { review: 0 } });
  const tightenedRoutine = compileFlow({ ...DEFAULT, id: 'tight-routine', gates: { routine: { review: 1 } } }, routineZeroReviewFloor, 'routine');
  const tightenedExec = await executeFlow(tightenedRoutine, { validate: { layer: 'project', baseFloor: routineZeroReviewFloor }, runStep: passStep });
  assert.equal(tightenedExec.terminalOutcome, 'merged');
});
