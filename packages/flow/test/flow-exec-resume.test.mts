import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FLOW, FlowValidationError, validateFlowTemplate, type TransitionOutcome } from '@cedarloom/config/flow';
import { advanceFlow, executeFlow, STEP_PENDING, type AdvanceFlowOptions, type CompletedStep } from '../src/flow-exec.mts';
import { compileFlow } from '../src/flow-plan.mts';

type Answer = { outcome: TransitionOutcome; output?: unknown; selectedIndex?: number } | typeof STEP_PENDING;

const branch = (id: string) => ({
  id,
  entry: `${id}-run`,
  steps: [
    { id: `${id}-run`, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: `${id}-done`, fail: `${id}-fail` } },
    { id: `${id}-done`, kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    { id: `${id}-fail`, kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  ],
});

// build, two parallel read-only checks, a fanOut review of two targets merged by pick, the security review, then fix and recheck in a
// loop, and the gate.
const TEMPLATE = validateFlowTemplate({
  schemaVersion: 1,
  id: 'resumable',
  name: 'Resumable',
  description: 'Builds, checks in parallel, reviews by fanOut, fixes and gates.',
  entry: 'build',
  steps: [
    { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'checks', fail: 'failed' } },
    { id: 'checks', kind: 'parallel', writeAccess: 'read-only', branches: [branch('lint'), branch('owner')], transitions: { ok: 'review', fail: 'failed' } },
    {
      id: 'review',
      kind: 'fanOut',
      writeAccess: 'read-only',
      role: 'review',
      targets: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' }],
      transitions: { ok: 'pick', fail: 'failed' },
    },
    { id: 'pick', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'review', strategy: 'pick', transitions: { ok: 'security', findings: 'security-findings', fail: 'failed' } },
    { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck', fail: 'failed' } },
    { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate', findings: 'fix' } },
    { id: 'security', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate', findings: 'fix' } },
    { id: 'security-findings', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix', findings: 'fix' } },
    { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
    { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  ],
});
// Critical work: two fix rounds.
const PLAN = compileFlow(TEMPLATE, FLOW, 'critical');

// A run across calls: answers maps "<step>#<occurrence>" or "<step>/<target>#<occurrence>" to an outcome, STEP_PENDING, or an Error to
// throw; each call adds the steps it completed to the journal the next one replays.
function run(t: TestContext, plan = PLAN) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-resume-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const journal: CompletedStep[] = [];
  const answers = new Map<string, Answer | Error>();
  const calls: string[] = [];
  const reply = (key: string): Answer => {
    calls.push(key);
    const a = answers.get(key) ?? { outcome: 'ok' };
    if (a instanceof Error) throw a;
    return a;
  };
  const advance = async (over: Partial<AdvanceFlowOptions> = {}) => {
    calls.length = 0;
    const result = await advanceFlow(plan, {
      completed: [...journal],
      onComplete: (step) => { journal.push(JSON.parse(JSON.stringify(step)) as CompletedStep); },
      createWorkspace: (step, _target, index, _branch, occurrence) => { const ws = join(root, `${step.id}-${index}-${occurrence}`); mkdirSync(ws, { recursive: true }); return ws; },
      runStep: ({ step, occurrence }) => reply(`${step.id}#${occurrence}`),
      runFanOutTarget: ({ step, index, occurrence }) => reply(`${step.id}/${index}#${occurrence}`),
      runMerge: ({ step, occurrence }) => reply(`${step.id}#${occurrence}`),
      ...over,
    });
    return { result, calls: [...calls].sort() };
  };
  return { answers, advance };
}

test('flow-exec resume: a waiting step stops its branch, and the next call replays the completed steps, keeping the fix rounds, branches, targets and pick', async (t) => {
  const { answers, advance } = run(t);
  answers.set('owner-run#1', STEP_PENDING);
  let step = await advance();
  assert.deepEqual(step.result, { status: 'waiting', waitingSteps: [{ step: 'owner-run', branchPath: ['checks:owner'] }] });
  assert.deepEqual(step.calls, ['build#1', 'lint-run#1', 'owner-run#1']);

  // The owner answers; one review target still waits. build and lint are replayed, not run.
  answers.set('owner-run#1', { outcome: 'ok' });
  answers.set('review/0#1', { outcome: 'findings', output: 'two findings' });
  answers.set('review/1#1', STEP_PENDING);
  step = await advance();
  assert.deepEqual(step.result, { status: 'waiting', waitingSteps: [{ step: 'review', branchPath: [], target: 1 }] });
  assert.deepEqual(step.calls, ['owner-run#1', 'review/0#1', 'review/1#1']);

  // The pick takes target 0 with findings, which go through the security review to fix; the recheck sends it back once, and the
  // second recheck waits.
  answers.set('review/1#1', { outcome: 'ok' });
  answers.set('pick#1', { outcome: 'findings', selectedIndex: 0, output: 'merged' });
  answers.set('recheck#1', { outcome: 'findings' });
  answers.set('recheck#2', STEP_PENDING);
  step = await advance();
  assert.deepEqual(step.result, { status: 'waiting', waitingSteps: [{ step: 'recheck', branchPath: [] }] });
  assert.deepEqual(step.calls, ['fix#1', 'fix#2', 'pick#1', 'recheck#1', 'recheck#2', 'review/1#1', 'security-findings#1']);

  // The second recheck finds more: the two fix rounds are spent across the calls, so the run ends escalated at the third fix.
  answers.set('recheck#2', { outcome: 'findings' });
  step = await advance();
  assert.deepEqual(step.calls, ['recheck#2']);
  assert.equal(step.result.status, 'done');
  assert.deepEqual([step.result.terminalStepId, step.result.terminalOutcome], ['fix', 'escalated']);
  assert.deepEqual(step.result.stepsExecuted, ['build', 'checks', 'review', 'pick', 'security-findings', 'fix', 'recheck', 'fix', 'recheck']);
  const pick = step.result.trace.find((s) => s.stepId === 'pick');
  assert.deepEqual([pick?.outcome, pick?.selectedIndex, pick?.output], ['findings', 0, 'merged']);
  assert.deepEqual(step.result.trace.find((s) => s.stepId === 'review')?.fanOutResults?.map((r) => [r.index, r.status, r.outcome, r.output]), [[0, 'ok', 'findings', 'two findings'], [1, 'ok', 'ok', undefined]]);
  assert.deepEqual(step.result.trace.find((s) => s.stepId === 'checks')?.branches?.map((b) => [b.branchId, b.status]), [['lint', 'ok'], ['owner', 'ok']]);
});

test('flow-exec resume: a branch step that threw fails its branch again on replay without running, an entry starts the run there, and a journal that does not fit is refused', async (t) => {
  const { answers, advance } = run(t);
  answers.set('lint-run#1', new Error('lint crashed'));
  answers.set('owner-run#1', STEP_PENDING);
  let step = await advance();
  assert.equal(step.result.status, 'waiting');
  answers.set('owner-run#1', { outcome: 'ok' });
  step = await advance();
  assert.deepEqual(step.calls, ['owner-run#1']);
  assert.equal(step.result.status, 'done');
  assert.deepEqual([step.result.terminalOutcome, step.result.trace[1]?.branches?.map((b) => [b.branchId, b.status, b.error ?? null])], ['failed', [['lint', 'fail', 'lint crashed'], ['owner', 'ok', null]]]);

  const gate = await advance({ entry: 'gate', completed: [] });
  assert.equal(gate.result.status, 'done');
  assert.deepEqual([gate.calls, gate.result.terminalOutcome], [['gate#1'], 'done']);
  await assert.rejects(advance({ completed: [{ step: 'nowhere', branchPath: [], outcome: 'ok' }] }), /does not reach/);
  await assert.rejects(advance({ completed: [{ step: 'build', branchPath: [], outcome: 'done' as never }] }), FlowValidationError);
  // A fanOut target needs a workspace that lasts from call to call.
  answers.delete('lint-run#1');
  await assert.rejects(advance({ completed: [], createWorkspace: undefined }), /needs createWorkspace/);
  // executeFlow runs in one call: a step that waits is refused.
  await assert.rejects(executeFlow(TEMPLATE, { runStep: () => STEP_PENDING as never }), /only under advanceFlow/);
});

test('flow-exec resume: a fix fanOut that the recheck sends back runs in workspaces of its second occurrence', async (t) => {
  const plan = compileFlow(validateFlowTemplate({
    schemaVersion: 1,
    id: 'fix-fanout',
    name: 'Fix fanOut',
    description: 'Fixes by fanOut until the recheck passes.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review', fail: 'failed' } },
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'security', findings: 'security' } },
      { id: 'security', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix', findings: 'fix' } },
      { id: 'fix', kind: 'fanOut', writeAccess: 'workspace', role: 'fix', targets: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' }], transitions: { ok: 'pick', fail: 'failed' } },
      { id: 'pick', kind: 'merge', writeAccess: 'read-only', from: 'fix', strategy: 'pick', transitions: { ok: 'recheck', fail: 'failed' } },
      { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate', findings: 'fix' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  }), FLOW, 'critical');
  const { answers, advance } = run(t, plan);
  for (const n of [1, 2]) answers.set(`pick#${n}`, { outcome: 'ok', selectedIndex: 1 });
  answers.set('recheck#1', { outcome: 'findings' });
  answers.set('fix/0#2', STEP_PENDING);
  assert.deepEqual((await advance()).result, { status: 'waiting', waitingSteps: [{ step: 'fix', branchPath: [], target: 0 }] });
  answers.set('fix/0#2', { outcome: 'ok' });
  const step = await advance();
  assert.equal(step.result.status, 'done');
  assert.deepEqual([step.result.terminalOutcome, step.result.trace.filter((s) => s.stepId === 'fix').map((s) => s.fanOutResults?.map((r) => r.workspace.split('/').at(-1)))], ['done', [['fix-0-1', 'fix-1-1'], ['fix-0-2', 'fix-1-2']]]);
});
