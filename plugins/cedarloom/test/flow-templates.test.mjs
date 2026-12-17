import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLOW, nextStep, resolveStepModel, validateFlowTemplate } from '../core/flow.mts';
import { compileFlow, loadBuiltinFlow } from '../core/flow-plan.mts';

test('flow templates: builtin/shape and builtin/deliver pass validation and every agent step names a model role', () => {
  const shape = loadBuiltinFlow('builtin/shape');
  const deliver = loadBuiltinFlow('builtin/deliver');

  assert.equal(shape.id, 'builtin/shape');
  assert.equal(shape.entry, 'plan');
  assert.equal(deliver.id, 'builtin/deliver');
  assert.equal(deliver.entry, 'ready-check');

  // builtin/shape: plan -> refine -> ready-check -> owner approval -> file -> done.
  assert.equal(nextStep(shape, 'plan', 'ok').id, 'refine');
  assert.equal(nextStep(shape, 'refine', 'ok').id, 'ready-check');
  assert.equal(nextStep(shape, 'ready-check', 'ok').id, 'approve');
  assert.equal(nextStep(shape, 'ready-check', 'rejected').id, 'needs-refinement');
  const approve = nextStep(shape, 'ready-check', 'ok');
  assert.equal(approve.kind, 'gate');
  assert.equal(approve.gateKind, 'owner');
  assert.equal(nextStep(shape, 'approve', 'approved').id, 'file');
  assert.equal(nextStep(shape, 'approve', 'rejected').id, 'stopped');
  const fileStep = nextStep(shape, 'approve', 'approved');
  assert.equal(fileStep.kind, 'agent');
  assert.equal(fileStep.skill, 'assistant');
  const doneStep = nextStep(shape, 'file', 'ok');
  assert.equal(doneStep.id, 'done');
  assert.equal(doneStep.kind, 'terminal');
  assert.equal(doneStep.outcome, 'done');

  // Every agent step in both starter templates names a modelRole.
  const shapeAgents = shape.steps.filter((s) => s.kind === 'agent');
  const deliverAgents = deliver.steps.filter((s) => s.kind === 'agent');
  assert.deepEqual(
    shapeAgents.map((s) => [s.id, s.modelRole]),
    [['plan', 'shape'], ['refine', 'shape'], ['file', 'shape']],
  );
  assert.deepEqual(
    deliverAgents.map((s) => [s.id, s.modelRole]),
    [
      ['spec', 'shape'],
      ['build', 'build'],
      ['review', 'review'],
      ['security', 'review'],
      ['security-findings', 'review'],
      ['fix', 'build'],
      ['recheck', 'verify'],
    ],
  );

  // Both starter templates compile cleanly across every risk class.
  for (const risk of ['routine', 'elevated', 'critical']) {
    const shapePlan = compileFlow(shape, FLOW, risk);
    assert.equal(shapePlan.entry, 'plan');
    assert.ok(shapePlan.steps.some((s) => s.id === 'approve'), `shape keeps owner gate at ${risk}`);
    const deliverPlan = compileFlow(deliver, FLOW, risk);
    assert.equal(deliverPlan.entry, 'ready-check');
  }
});

test('flow templates: shape steps default to the frontier grade and step model and effort override the role', () => {
  const shape = loadBuiltinFlow('builtin/shape');
  const plan = shape.steps.find((s) => s.id === 'plan');
  assert.ok(plan && plan.kind === 'agent');

  // Default grade for shape role is frontier on every agent.
  assert.deepEqual(resolveStepModel(plan), {
    modelRole: 'shape',
    grade: 'frontier',
    agent: 'claude',
    model: 'opus',
    effort: 'high',
  });
  assert.deepEqual(resolveStepModel(plan, { agent: 'codex' }), {
    modelRole: 'shape',
    grade: 'frontier',
    agent: 'codex',
    model: 'gpt-6.2-sol',
    effort: 'high',
  });
  assert.deepEqual(resolveStepModel(plan, { agent: 'antigravity' }), {
    modelRole: 'shape',
    grade: 'frontier',
    agent: 'antigravity',
    model: 'gemini-4-neon-high',
  });
  // OpenCode grade resolution selects the first model with an available route, and skips route lookups when already matched.
  assert.deepEqual(
    resolveStepModel(plan, {
      agent: 'opencode',
      routes: (models) => Object.fromEntries(models.map((m, i) => [m, i === 1 ? `openrouter/${m}` : null])),
    }),
    {
      modelRole: 'shape',
      grade: 'frontier',
      agent: 'opencode',
      model: 'openrouter/deepseek-ai/DeepSeek-V4-Pro-0813',
    },
  );
  assert.deepEqual(
    resolveStepModel(plan, {
      roleCandidates: { shape: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }] },
      routes: () => { throw new Error('routes must not run when candidate is already matched'); },
    }),
    {
      modelRole: 'shape',
      grade: null,
      agent: 'codex',
      model: 'gpt-6.2-sol',
      effort: 'high',
    },
  );

  // A step's own model and effort override its role's defaults.
  const custom = validateFlowTemplate({
    schemaVersion: 1,
    id: 'shape-custom',
    name: 'Custom shape overrides',
    description: 'Shape flow with per-step model and effort overrides.',
    entry: 'plan',
    steps: [
      { id: 'plan', kind: 'agent', writeAccess: 'read-only', role: 'analyze', modelRole: 'shape', model: 'sonnet', effort: 'xhigh', transitions: { ok: 'refine', fail: 'failed' } },
      { id: 'refine', kind: 'agent', writeAccess: 'read-only', role: 'triage', modelRole: 'light', effort: 'max', transitions: { ok: 'judge', fail: 'failed' } },
      { id: 'judge', kind: 'agent', writeAccess: 'read-only', role: 'judge', modelRole: 'judge', agent: 'codex', model: 'gpt-6.1-terra', effort: 'xhigh', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  }, { layer: 'user' });

  const [stepPlan, stepRefine, stepJudge] = custom.steps;
  assert.deepEqual(resolveStepModel(stepPlan), {
    modelRole: 'shape',
    grade: 'frontier',
    agent: 'claude',
    model: 'sonnet',
    effort: 'xhigh',
  });
  // Explicit model/effort without step.agent stays pinned to claude even when opts.agent names another agent.
  assert.deepEqual(resolveStepModel(stepPlan, { agent: 'antigravity' }), {
    modelRole: 'shape',
    grade: 'frontier',
    agent: 'claude',
    model: 'sonnet',
    effort: 'xhigh',
  });
  assert.deepEqual(resolveStepModel(stepRefine), {
    modelRole: 'light',
    grade: 'standard',
    agent: 'claude',
    model: 'sonnet',
    effort: 'max',
  });
  assert.deepEqual(resolveStepModel(stepJudge), {
    modelRole: 'judge',
    grade: 'fast',
    agent: 'codex',
    model: 'gpt-6.1-terra',
    effort: 'xhigh',
  });
});
