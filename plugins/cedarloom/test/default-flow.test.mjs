import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FLOW, validateFlowTemplate } from '../core/flow.mts';
import { compileFlow } from '../core/flow-plan.mts';

const DEFAULT = validateFlowTemplate(JSON.parse(readFileSync(new URL('../skills/workflow/assets/flows/default.flow.json', import.meta.url), 'utf8')), { layer: 'builtin' });
const TERMINALS = ['merged', 'stopped', 'failed', 'escalated'];

// The plan's graph as step id -> its transitions, a terminal as its outcome.
const graph = (plan) => Object.fromEntries(plan.steps.map((s) => [s.id, s.kind === 'terminal' ? s.outcome : s.transitions]));
const flowWith = (gates = {}, rest = {}) => ({ ...FLOW, ...rest, gates: Object.fromEntries(Object.entries(FLOW.gates).map(([risk, gate]) => [risk, { ...gate, ...gates[risk] }])) });
const ends = Object.fromEntries(TERMINALS.map((t) => [t, t]));

// Today's spine, as docs/review-loop.md and docs/workflow.md describe it per risk class.
const SPINE = {
  classify: { ok: 'build', fail: 'failed' },
  build: { ok: 'review', fail: 'failed' },
  review: { approved: 'gate', findings: 'fix', fail: 'escalated' },
  fix: { ok: 'recheck', fail: 'failed' },
  recheck: { approved: 'gate', findings: 'fix', escalated: 'gate', fail: 'escalated' },
  gate: { approved: 'merge', rejected: 'failed' },
  merge: { approved: 'merged', rejected: 'stopped' },
  ...ends,
};

test('default flow: builtin/default compiles under the default gates into the spine of each risk class', () => {
  assert.equal(DEFAULT.id, FLOW.defaultTemplate);
  for (const risk of ['routine', 'elevated']) {
    const plan = compileFlow(DEFAULT, FLOW, risk);
    assert.equal(plan.entry, 'classify');
    assert.deepEqual(graph(plan), SPINE, risk);
    assert.deepEqual([plan.gate, plan.followUps, plan.conflictFollowUps, plan.points], [FLOW.gates[risk], 2, 3, FLOW.points], risk);
  }
  const critical = compileFlow(DEFAULT, FLOW, 'critical');
  assert.deepEqual(graph(critical), {
    classify: { ok: 'spec', fail: 'failed' },
    spec: { ok: 'spec-approval', fail: 'failed' },
    'spec-approval': { approved: 'build', rejected: 'stopped' },
    build: { ok: 'review', fail: 'failed' },
    review: { approved: 'security', findings: 'security-findings', fail: 'escalated' },
    security: { approved: 'gate', findings: 'fix', fail: 'escalated' },
    'security-findings': { approved: 'fix', findings: 'fix', fail: 'escalated' },
    fix: { ok: 'recheck', fail: 'failed' },
    recheck: { approved: 'gate', findings: 'fix', escalated: 'gate', fail: 'escalated' },
    gate: { approved: 'merge', rejected: 'failed' },
    merge: { approved: 'merged', rejected: 'stopped' },
    ...ends,
  });
  assert.equal(critical.planHash.length, 64);
});

test('default flow: flow.gates, flow.followUps and flow.points shape the plan', () => {
  // No review: no fix rounds and no recheck either, so nothing escalates.
  const { review: _r, fix: _f, recheck: _c, escalated: _e, ...noReview } = SPINE;
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ routine: { review: 0 } }), 'routine')), { ...noReview, build: { ok: 'gate', fail: 'failed' } });
  // No recheck: a fix round goes to the gate.
  const { recheck: _n, ...noRecheck } = SPINE;
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ elevated: { recheck: 'never' } }), 'elevated')), { ...noRecheck, fix: { ok: 'gate', fail: 'failed' } });
  // No fix rounds: findings go on to the gate, for the owner.
  const { fix: _x, recheck: _y, ...noFix } = SPINE;
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ routine: { fixRounds: 0 } }), 'routine')), { ...noFix, review: { approved: 'gate', findings: 'gate', fail: 'escalated' } });
  // Critical without spec and security review, as a user config may set it.
  assert.deepEqual(graph(compileFlow(DEFAULT, flowWith({ critical: { spec: false, securityReview: false } }), 'critical')), SPINE);
  // A spec and a security review at routine, as a project config may tighten it.
  const tight = graph(compileFlow(DEFAULT, flowWith({ routine: { spec: true, securityReview: true } }), 'routine'));
  assert.deepEqual([tight.classify.ok, tight.review, tight.security.approved], ['spec', { approved: 'security', findings: 'security-findings', fail: 'escalated' }, 'gate']);

  const before = [{ run: ['oxlint'], layer: 'user' }];
  const plan = compileFlow(DEFAULT, flowWith({}, { followUps: 0, points: { gate: { before }, followUp: { conflict: null } } }), 'routine');
  assert.deepEqual([plan.followUps, plan.points.gate.before], [0, before]);
});

test('default flow: a template only tightens the config and must keep its plan under the dominance rule', () => {
  const looser = { ...DEFAULT, id: 'mine', gates: { critical: { securityReview: false, fixRounds: 1 } }, followUps: 5 };
  const plan = compileFlow(looser, FLOW, 'critical');
  assert.deepEqual([plan.gate.securityReview, plan.gate.fixRounds, plan.followUps, plan.template], [true, 2, 2, 'mine']);
  assert.ok(plan.steps.some((s) => s.id === 'security'));

  // A step left out needs an approved or ok transition to pass the run on.
  const stuck = { ...DEFAULT, steps: DEFAULT.steps.map((s) => (s.id === 'spec' ? { ...s, transitions: { fail: 'failed' } } : s)) };
  assert.throws(() => compileFlow(stuck, FLOW, 'routine'), /step spec cannot be left out at routine/);
  // A plan whose fix rounds skip the gate breaks the dominance rule.
  const ungated = { ...DEFAULT, steps: DEFAULT.steps.map((s) => (s.id === 'recheck' ? { ...s, transitions: { ...s.transitions, approved: 'merged' } } : s)) };
  assert.throws(() => compileFlow(ungated, FLOW, 'routine'), /dominance \(routine\)/);
});
