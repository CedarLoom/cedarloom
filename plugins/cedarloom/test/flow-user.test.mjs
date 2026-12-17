import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FlowValidationError,
  loadFlowTemplate,
  previewFlowTemplate,
  resolveStepModel,
  saveFlowTemplate,
  validateFlowTemplate,
} from '../core/flow.mts';

const FLOWS_CLI = fileURLToPath(new URL('../core/flows.mts', import.meta.url));

function makeDir(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-flow-user-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function baseFlow(stepOverrides = {}, topOverrides = {}) {
  return {
    schemaVersion: 1,
    id: 'custom-shape',
    name: 'Custom shaping flow',
    description: 'User or project flow with explicit per-step model settings.',
    entry: 'plan',
    steps: [
      {
        id: 'plan',
        kind: 'agent',
        writeAccess: 'read-only',
        role: 'analyze',
        modelRole: 'shape',
        skill: 'workflow',
        transitions: { ok: 'done', fail: 'failed' },
        ...stepOverrides,
      },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
    ...topOverrides,
  };
}

test('flow user: user and project flows with valid per-step models save, load and resolve', (t) => {
  const root = makeDir(t);
  const userFlows = join(root, 'user-flows');
  const projectFlows = join(root, 'project', '.cedarloom', 'flows');
  mkdirSync(userFlows, { recursive: true, mode: 0o700 });
  mkdirSync(projectFlows, { recursive: true, mode: 0o700 });

  // User flow may pick models across agents (claude, codex, antigravity, and extra knownModels).
  const userTemplate = {
    schemaVersion: 1,
    id: 'multi-agent-shape',
    name: 'Multi-agent shape',
    description: 'Uses claude, codex and antigravity models per step.',
    entry: 'plan',
    steps: [
      { id: 'plan', kind: 'agent', writeAccess: 'read-only', role: 'analyze', modelRole: 'shape', model: 'fable', effort: 'max', skill: 'workflow', transitions: { ok: 'refine', fail: 'failed' } },
      { id: 'refine', kind: 'agent', writeAccess: 'read-only', role: 'triage', modelRole: 'shape', agent: 'codex', model: 'gpt-6.3-astra', effort: 'high', skill: 'workflow', transitions: { ok: 'check', fail: 'failed' } },
      { id: 'check', kind: 'agent', writeAccess: 'read-only', role: 'judge', modelRole: 'judge', agent: 'antigravity', model: 'gemini-4-neon-high', skill: 'workflow', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
  const knownModels = { codex: ['gpt-6.3-astra'] };
  const userFile = join(userFlows, 'multi-agent-shape.flow.json');
  const savedUser = saveFlowTemplate(userFile, userTemplate, { layer: 'user', expectedPlanHash: null, rootDir: userFlows, knownModels });
  assert.match(savedUser.planHash, /^[0-9a-f]{64}$/);
  const loadedUser = loadFlowTemplate(userFile, { layer: 'user', rootDir: userFlows, knownModels });
  assert.deepEqual(
    loadedUser.template.steps.filter((s) => s.kind === 'agent').map((s) => [s.id, s.modelRole, s.agent ?? 'claude', s.model, s.effort ?? null]),
    [
      ['plan', 'shape', 'claude', 'fable', 'max'],
      ['refine', 'shape', 'codex', 'gpt-6.3-astra', 'high'],
      ['check', 'judge', 'antigravity', 'gemini-4-neon-high', null],
    ],
  );
  assert.deepEqual(
    loadedUser.template.steps.filter((s) => s.kind === 'agent').map((s) => resolveStepModel(s)),
    [
      { modelRole: 'shape', grade: 'frontier', agent: 'claude', model: 'fable', effort: 'max' },
      { modelRole: 'shape', grade: 'frontier', agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
      { modelRole: 'judge', grade: 'fast', agent: 'antigravity', model: 'gemini-4-neon-high' },
    ],
  );
  // Preview reports no change for identical template and detects model changes.
  const unchanged = previewFlowTemplate(userTemplate, { layer: 'user', file: userFile, rootDir: userFlows, knownModels });
  assert.equal(unchanged.changed, false);
  const edited = { ...userTemplate, steps: userTemplate.steps.map((s) => (s.id === 'plan' ? { ...s, model: 'opus' } : s)) };
  const changed = previewFlowTemplate(edited, { layer: 'user', file: userFile, rootDir: userFlows, knownModels });
  assert.equal(changed.changed, true);
  assert.deepEqual(changed.stepsChanged, ['plan']);

  // Project flow with Claude per-step models saves and loads cleanly.
  const projectTemplate = baseFlow({ model: 'opus', effort: 'xhigh' }, { id: 'project-shape' });
  const projectFile = join(projectFlows, 'project-shape.flow.json');
  saveFlowTemplate(projectFile, projectTemplate, { layer: 'project', expectedPlanHash: null, rootDir: join(root, 'project') });
  const loadedProject = loadFlowTemplate(projectFile, { layer: 'project', rootDir: join(root, 'project') });
  assert.deepEqual(resolveStepModel(loadedProject.template.steps[0]), {
    modelRole: 'shape',
    grade: 'frontier',
    agent: 'claude',
    model: 'opus',
    effort: 'xhigh',
  });

  // End-to-end via core/flows.mts CLI: honors configured role grades, custom grade models, and parallel branches.
  const xdg = join(root, 'xdg');
  mkdirSync(join(xdg, 'cedarloom'), { recursive: true, mode: 0o700 });
  writeFileSync(join(xdg, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    agents: ['claude', 'codex'],
    models: { build: 'standard' },
    grades: { codex: { frontier: { model: 'gpt-6.3-astra', effort: 'high' } } },
  }));
  const parallelTemplate = {
    schemaVersion: 1,
    id: 'parallel-models',
    name: 'Parallel model resolution',
    description: 'Resolves role grades and explicit models inside parallel branches.',
    entry: 'group',
    steps: [
      {
        id: 'group',
        kind: 'parallel',
        writeAccess: 'read-only',
        branches: [
          {
            id: 'left',
            entry: 'plan',
            steps: [
              { id: 'plan', kind: 'agent', writeAccess: 'read-only', role: 'analyze', modelRole: 'build', skill: 'workflow', transitions: { ok: 'done', fail: 'failed' } },
              { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
              { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'right',
            entry: 'refine',
            steps: [
              { id: 'refine', kind: 'agent', writeAccess: 'read-only', role: 'triage', modelRole: 'shape', agent: 'codex', model: 'gpt-6.3-astra', effort: 'high', skill: 'workflow', transitions: { ok: 'done', fail: 'failed' } },
              { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
              { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
        ],
        transitions: { ok: 'done', fail: 'failed' },
      },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
  const tmpInput = join(root, 'input.flow.json');
  writeFileSync(tmpInput, JSON.stringify(parallelTemplate));
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: xdg };
  const saveRun = spawnSync(process.execPath, [FLOWS_CLI, 'save', tmpInput, '--scope', 'user', '--expect', 'none', '--json'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(saveRun.status, 0, saveRun.stderr);
  const resolveRun = spawnSync(process.execPath, [FLOWS_CLI, 'resolve', 'parallel-models', '--json'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(resolveRun.status, 0, resolveRun.stderr);
  const resolved = JSON.parse(resolveRun.stdout);
  assert.deepEqual(
    resolved.steps.map((s) => [s.step, s.model.agent, s.model.model, s.model.effort ?? null]),
    [
      ['group/left/plan', 'claude', 'sonnet', 'medium'],
      ['group/right/refine', 'codex', 'gpt-6.3-astra', 'high'],
    ],
  );
});

test('flow user: unknown model roles, unknown models, invalid efforts and non-claude project agents fail validation', () => {
  // Unknown modelRole fails.
  assert.throws(
    () => validateFlowTemplate(baseFlow({ modelRole: 'architect' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown model role architect/.test(err.message),
  );

  // Unknown model fails for default claude agent and explicit agents.
  assert.throws(
    () => validateFlowTemplate(baseFlow({ model: 'gpt-99-unknown' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown model gpt-99-unknown for claude/.test(err.message),
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ model: 'gpt-6.2-sol' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown model gpt-6\.2-sol for claude/.test(err.message),
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ agent: 'codex', model: 'not-a-codex-model' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown model not-a-codex-model for codex/.test(err.message),
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ agent: 'antigravity', model: 'gemini-4-neon-low' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /effort below medium/.test(err.message),
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ agent: 'opencode', model: 'unknown/model-999' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown model unknown\/model-999 for opencode/.test(err.message),
  );

  // Unknown agent and invalid/below-medium efforts fail.
  assert.throws(
    () => validateFlowTemplate(baseFlow({ agent: 'mystery' }), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown agent mystery/.test(err.message),
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ effort: 'low' }), { layer: 'user' }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'max' }), { layer: 'user' }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate(baseFlow({ agent: 'antigravity', model: 'gemini-4-neon-high', effort: 'high' }), { layer: 'user' }),
    FlowValidationError,
  );

  // A project flow cannot target non-claude agents on agent, parallel, or fanOut steps.
  for (const agent of ['codex', 'antigravity', 'opencode']) {
    const model = agent === 'codex' ? 'gpt-6.2-sol' : agent === 'antigravity' ? 'gemini-4-neon-high' : 'moonshotai/Kimi-K3.1-Pro';
    assert.throws(
      () => validateFlowTemplate(baseFlow({ agent, model }), { layer: 'project' }),
      (err) => err instanceof FlowValidationError && /project template may only target claude/.test(err.message),
      agent,
    );
  }
  const nestedProjectParallel = {
    schemaVersion: 1,
    id: 'nested-non-claude',
    name: 'Nested non-claude',
    description: 'Project parallel branch targeting codex must fail.',
    entry: 'group',
    steps: [
      {
        id: 'group',
        kind: 'parallel',
        writeAccess: 'read-only',
        branches: [
          {
            id: 'a',
            entry: 'ok-step',
            steps: [
              { id: 'ok-step', kind: 'agent', writeAccess: 'read-only', role: 'analyze', modelRole: 'shape', transitions: { ok: 'done' } },
              { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
            ],
          },
          {
            id: 'b',
            entry: 'bad-step',
            steps: [
              { id: 'bad-step', kind: 'agent', writeAccess: 'read-only', role: 'analyze', agent: 'codex', model: 'gpt-6.2-sol', transitions: { ok: 'done' } },
              { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
            ],
          },
        ],
        transitions: { ok: 'done', fail: 'failed' },
      },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
  assert.throws(
    () => validateFlowTemplate(nestedProjectParallel, { layer: 'project' }),
    (err) => err instanceof FlowValidationError && /project template may only target claude/.test(err.message),
  );

  // Fan-out enforces known-model membership for user flows and claude-only for project flows.
  const fanOutFlow = (codexModel) => ({
    schemaVersion: 1,
    id: 'fanout-model-check',
    name: 'Fan-out model check',
    description: 'Checks known models on fanOut targets.',
    entry: 'fan',
    steps: [
      {
        id: 'fan',
        kind: 'fanOut',
        writeAccess: 'read-only',
        role: 'analyze',
        targets: [
          { agent: 'claude', model: 'opus', effort: 'high' },
          { agent: 'codex', model: codexModel, effort: 'high' },
        ],
        transitions: { ok: 'merge', fail: 'failed' },
      },
      { id: 'merge', kind: 'merge', writeAccess: 'read-only', from: 'fan', strategy: 'combine', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  assert.throws(
    () => validateFlowTemplate(fanOutFlow('not-a-codex-model'), { layer: 'user' }),
    (err) => err instanceof FlowValidationError && /unknown model not-a-codex-model for codex/.test(err.message),
  );
  assert.throws(
    () => validateFlowTemplate(fanOutFlow('gpt-6.2-sol'), { layer: 'project' }),
    (err) => err instanceof FlowValidationError && /project template may only target claude/.test(err.message),
  );

  // Model assignment keys are refused on non-agent steps.
  const badScript = {
    schemaVersion: 1,
    id: 'bad-script-model',
    name: 'Bad script model',
    description: 'Script step must not accept modelRole.',
    entry: 'check',
    steps: [
      { id: 'check', kind: 'script', writeAccess: 'read-only', scriptId: 'ready-check', modelRole: 'shape', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
  assert.throws(() => validateFlowTemplate(badScript, { layer: 'user' }), FlowValidationError);
});
