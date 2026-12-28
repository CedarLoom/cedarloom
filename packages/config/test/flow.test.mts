import assert from 'node:assert/strict';
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { loadChainById, loadFlowAtRef, loadFlowById } from '@cedarloom/flow/flows';
import {
  deleteFlowTemplate,
  effectiveGateFor,
  exitsOf,
  FLOW,
  type FlowBranch,
  type FlowFloor,
  FlowPlanHashMismatchError,
  type FlowTemplate,
  FlowValidationError,
  loadFlowTemplate,
  maxConcurrentWorkers,
  nextStep,
  planHashOf,
  runHashOf,
  previewFlowTemplate,
  resolveStaticScript,
  type ScriptFlowStep,
  STATIC_SCRIPT_IDS,
  type TransitionOutcome,
  saveFlowTemplate,
  validateFlowTemplate,
  verifyTightenOnly,
  verifyWriteDominance,
} from '../src/flow.mts';

// FLOW with the gates of some risk classes changed, as a user config may set them.
type Gates = NonNullable<FlowTemplate['gates']>;
const floorWith = (gates: Gates) => ({ ...FLOW, gates: Object.fromEntries(RISKS.map((risk) => [risk, { ...FLOW.gates[risk], ...gates[risk] }])) as FlowFloor['gates'] });
// A template as its author writes it, each step with any keys, and the fields of a validated template's step.
type Draft = { id: string; steps: { id: string; [key: string]: unknown }[]; [key: string]: unknown };
const fieldsOf = (template: FlowTemplate, at: number) => (template.steps.at(at) ?? {}) as Record<string, unknown>;

const SCHEMA_FILE = fileURLToPath(new URL('../src/flow-template.schema.json', import.meta.url));

function makeDir(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Canonical builtin/implement-review delivery spine matching ADR 0013 and critical.md.
function canonicalBuildTemplate(overrides: Partial<Draft> = {}): Draft {
  return {
    schemaVersion: 1,
    id: 'builtin/implement-review',
    name: 'Implement with review',
    description: 'Build, review, security review, fix, recheck, gate and ship.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', writeAccess: 'workspace', role: 'build', skill: 'workflow', transitions: { ok: 'review', fail: 'failed' } },
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'security-review', findings: 'security-findings' } },
      { id: 'security-review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate', findings: 'fix' } },
      { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck', fail: 'failed' } },
      { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate', findings: 'failed' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      { id: 'security-findings', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix', findings: 'fix' } },
    ],
    ...overrides,
  };
}

function readOnlyTriageTemplate(overrides: Partial<Draft> = {}): Draft {
  return {
    schemaVersion: 1,
    id: 'triage-proposals',
    name: 'Read-only triage',
    description: 'Analyze backlog and emit local proposals only.',
    entry: 'list',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', transitions: { ok: 'triage', fail: 'failed' } },
      { id: 'triage', kind: 'skill', writeAccess: 'read-only', role: 'triage', skill: 'backlog', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
    ...overrides,
  };
}

void test('flow: step kinds skill instruction: a skill step names its skill, an instruction step runs its text alone, and the old keys fail naming the key', () => {
  const withStep = (step: object) => readOnlyTriageTemplate({ steps: [...readOnlyTriageTemplate().steps.slice(0, 1), { id: 'triage', writeAccess: 'read-only', transitions: { ok: 'done', fail: 'failed' }, ...step }, ...readOnlyTriageTemplate().steps.slice(2)] });
  const stepOf = (step: object) => validateFlowTemplate(withStep(step), { layer: 'user' }).steps[1];
  assert.deepEqual(stepOf({ kind: 'skill', skill: 'backlog', text: 'Sort the backlog.' }), { id: 'triage', kind: 'skill', writeAccess: 'read-only', skill: 'backlog', text: 'Sort the backlog.', transitions: { ok: 'done', fail: 'failed' } });
  assert.deepEqual(stepOf({ kind: 'instruction', text: 'List the stale issues.' }), { id: 'triage', kind: 'instruction', writeAccess: 'read-only', text: 'List the stale issues.', transitions: { ok: 'done', fail: 'failed' } });
  assert.throws(() => stepOf({ kind: 'skill' }), /\.skill: required for a skill step/);
  assert.throws(() => stepOf({ kind: 'instruction' }), /step triage: an instruction step takes exactly one of file and text/);
  assert.throws(() => stepOf({ kind: 'instruction', text: 'x', skill: 'backlog' }), /unknown key skill/);
  for (const role of ['review', 'recheck', 'securityReview']) assert.throws(() => stepOf({ kind: 'instruction', text: 'x', role }), new RegExp(`role: instruction steps cannot declare role=${role}`));
});

void test('flow: when: a step may be skipped by labels only where it checks no write, has an ok transition and gives no later step a value', () => {
  const [list, triage, ...ends] = readOnlyTriageTemplate().steps;
  const check = (step: object, first: object = {}) => validateFlowTemplate(readOnlyTriageTemplate({ steps: [{ ...list!, ...first }, { ...triage!, ...step }, ...ends] }), { layer: 'user' });
  const when = { labels: { has: ['@refine', 'area: docs'], lacks: ['@risk'] } };
  assert.deepEqual(check({ when }).steps[1], { ...triage, when });
  assert.deepEqual(check({}, { when }).steps[0], { ...list, when });
  for (const role of ['spec', 'review', 'recheck', 'securityReview', 'fix']) assert.throws(() => check({ role, when }), new RegExp(`when: a step with role=${role} always runs`));
  assert.throws(() => check({ when, transitions: { approved: 'done', fail: 'failed' } }), /when: the step needs an ok transition/);
  assert.throws(() => check({ when: { labels: { has: ['@owner'] } } }), /@owner names no label role/);
  assert.throws(() => check({ when: { labels: {} } }), /must name has or lacks/);
  assert.throws(() => check({ when: { risk: ['critical'] } }), /unknown key risk/);
  assert.doesNotThrow(() => check({ text: 'Read {{steps.list.output}}.' }));
  assert.throws(() => check({ text: 'Read {{steps.list.output}}.' }, { when }), /names step list, which does not always run before it/);
  // A gate and an end always run.
  const gated = canonicalBuildTemplate();
  gated.steps = gated.steps.map((s) => (s['kind'] === 'gate' ? { ...s, when } : s));
  assert.throws(() => validateFlowTemplate(gated, { layer: 'user' }), /unknown key when/);
});

void test('flow: flow-template.schema.json targets real plugin scripts and validates its range boundaries', () => {
  const schema = JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'));
  for (const id of STATIC_SCRIPT_IDS) {
    const desc = resolveStaticScript(id);
    const target = desc.scriptPath;
    if (target === null) continue;
    const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      assert.equal(fstatSync(fd).isFile(), true);
    } finally {
      closeSync(fd);
    }
  }

  // Observable range boundaries: review 0..1, fixRounds 0..5, followUps 0..10.
  assert.equal(validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { review: 0 } } }), { layer: 'user', baseFloor: floorWith({ medium: { review: 0 } }) }).gates?.medium?.review, 0);
  assert.equal(validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { review: 1 } } }), { layer: 'user' }).gates?.medium?.review, 1);
  assert.throws(() => validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { review: -1 } } }), { layer: 'user' }), FlowValidationError);
  assert.throws(() => validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { review: 2 } } }), { layer: 'user' }), FlowValidationError);

  assert.equal(validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { fixRounds: 0 } } }), { layer: 'user', baseFloor: floorWith({ medium: { fixRounds: 0 } }) }).gates?.medium?.fixRounds, 0);
  assert.equal(validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { fixRounds: 5 } } }), { layer: 'user', baseFloor: floorWith({ medium: { fixRounds: 5 } }) }).gates?.medium?.fixRounds, 5);
  assert.throws(() => validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { fixRounds: -1 } } }), { layer: 'user' }), FlowValidationError);
  assert.throws(() => validateFlowTemplate(readOnlyTriageTemplate({ gates: { medium: { fixRounds: 6 } } }), { layer: 'user' }), FlowValidationError);

  assert.equal(validateFlowTemplate(readOnlyTriageTemplate({ followUps: 0 }), { layer: 'user' }).followUps, 0);
  assert.equal(validateFlowTemplate(readOnlyTriageTemplate({ followUps: 10 }), { layer: 'user' }).followUps, 10);
  assert.throws(() => validateFlowTemplate(readOnlyTriageTemplate({ followUps: -1 }), { layer: 'user' }), FlowValidationError);
  assert.throws(() => validateFlowTemplate(readOnlyTriageTemplate({ followUps: 11 }), { layer: 'user' }), FlowValidationError);

  // Every schema gateKind and terminal outcome is accepted by validateFlowTemplate, and arbitrary/mutation scripts are refused.
  for (const gateKind of schema.$defs.gateStep.properties.gateKind.enum) {
    const g = canonicalBuildTemplate({ id: `gate-${gateKind}` });
    g.steps[5] = { ...g.steps[5]!, transitions: { ok: 'other-gate', fail: 'failed' } };
    g.steps.push({ id: 'other-gate', kind: 'gate', writeAccess: 'read-only', gateKind, transitions: { ok: 'done', fail: 'failed' } });
    assert.equal(fieldsOf(validateFlowTemplate(g, { layer: 'user' }), -1)['gateKind'], gateKind);
  }
  for (const outcome of schema.$defs.endStep.properties.outcome.enum) {
    const t = readOnlyTriageTemplate({ id: `term-${outcome}` });
    t.steps[2] = { ...t.steps[2]!, outcome };
    assert.equal(fieldsOf(validateFlowTemplate(t, { layer: 'user' }), 2)['outcome'], outcome);
  }
  assert.throws(() => resolveStaticScript('gate'), FlowValidationError);
  assert.throws(() => resolveStaticScript('text-pr'), FlowValidationError);
});

void test('flow: validates canonical templates, enforces static script allowlist, args, writeAccess, per-step roles, deferred-key bans and graph invariants', () => {
  const def = validateFlowTemplate(canonicalBuildTemplate(), { layer: 'builtin' });
  assert.equal(def.id, 'builtin/implement-review');

  const ro = validateFlowTemplate(readOnlyTriageTemplate(), { layer: 'user' });
  assert.equal(ro.entry, 'list');

  // Step transition evaluation, terminal refusal, and prototype-property refusal.
  const reviewStep = nextStep(def, 'build', 'ok');
  assert.equal(reviewStep.id, 'review');
  assert.throws(() => nextStep(def, 'build', 'approved'), FlowValidationError);
  assert.throws(() => nextStep(def, 'build', 'toString' as TransitionOutcome), FlowValidationError);
  assert.throws(() => nextStep(def, 'done', 'ok'), FlowValidationError);

  // Deferred runner/session/sandbox keys rejected on ALL 4 step kinds (agent, script, gate, terminal).
  for (const forbiddenKey of ['runner', 'session', 'sandbox']) {
    const badAgent = canonicalBuildTemplate();
    badAgent.steps[0] = { ...badAgent.steps[0]!, [forbiddenKey]: 'host' };
    assert.throws(() => validateFlowTemplate(badAgent, { layer: 'builtin' }), FlowValidationError);

    const badScript = readOnlyTriageTemplate();
    badScript.steps[0] = { ...badScript.steps[0]!, [forbiddenKey]: 'host' };
    assert.throws(() => validateFlowTemplate(badScript, { layer: 'user' }), FlowValidationError);

    const badGateKey = canonicalBuildTemplate();
    badGateKey.steps[5] = { ...badGateKey.steps[5]!, [forbiddenKey]: 'host' };
    assert.throws(() => validateFlowTemplate(badGateKey, { layer: 'builtin' }), FlowValidationError);

    const badTermKey = canonicalBuildTemplate();
    badTermKey.steps[6] = { ...badTermKey.steps[6]!, [forbiddenKey]: 'host' };
    assert.throws(() => validateFlowTemplate(badTermKey, { layer: 'builtin' }), FlowValidationError);
  }

  // Unknown and removed static script ids rejected.
  for (const badId of ['rm-rf', 'gate', 'text-pr']) {
    const badScriptId = readOnlyTriageTemplate();
    badScriptId.steps[0] = { ...badScriptId.steps[0]!, script: badId };
    assert.throws(() => validateFlowTemplate(badScriptId, { layer: 'user' }), FlowValidationError);
  }

  // Exact requiredWriteAccess enforced for static scripts (cannot escalate read-only OR downgrade workspace).
  const escalatedScript = readOnlyTriageTemplate();
  escalatedScript.steps[0] = { ...escalatedScript.steps[0]!, writeAccess: 'workspace' };
  assert.throws(() => validateFlowTemplate(escalatedScript, { layer: 'user' }), FlowValidationError);

  const downgradedBacklogFetch = readOnlyTriageTemplate({
    steps: [
      { id: 'fetch', kind: 'script', writeAccess: 'read-only', script: 'backlog-fetch', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
    entry: 'fetch',
  });
  assert.throws(() => validateFlowTemplate(downgradedBacklogFetch, { layer: 'user' }), FlowValidationError);

  const validBacklogFetch = readOnlyTriageTemplate({
    steps: [
      { id: 'fetch', kind: 'script', writeAccess: 'workspace', script: 'backlog-fetch', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
    entry: 'fetch',
  });
  assert.equal(validateFlowTemplate(validBacklogFetch, { layer: 'user' }).entry, 'fetch');

  // Per-script args validation.
  const validProposalsArgs = readOnlyTriageTemplate();
  validProposalsArgs.steps[0] = { ...validProposalsArgs.steps[0]!, args: ['--json', '--status', 'open', '--origin', 'backlog'] };
  assert.equal(validateFlowTemplate(validProposalsArgs, { layer: 'user' }).entry, 'list');

  for (const badArgs of [['--status', 'bogus'], ['--unknown'], ['--origin']]) {
    const bad = readOnlyTriageTemplate();
    bad.steps[0] = { ...bad.steps[0]!, args: badArgs };
    assert.throws(() => validateFlowTemplate(bad, { layer: 'user' }), FlowValidationError);
  }
  const disallowedArgsOnNoArgScript = readOnlyTriageTemplate({
    steps: [
      { id: 'risk', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', args: ['--extra'], transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
    entry: 'risk',
  });
  assert.throws(() => validateFlowTemplate(disallowedArgsOnNoArgScript, { layer: 'user' }), FlowValidationError);

  // Per-step role restrictions prevent spoofing review/securityReview/recheck/gate checkpoints.
  for (const fakeRole of ['review', 'securityReview', 'recheck', 'gate', 'build', 'fix', 'spec']) {
    const fakeScript = readOnlyTriageTemplate();
    fakeScript.steps[0] = { ...fakeScript.steps[0]!, role: fakeRole };
    assert.throws(() => validateFlowTemplate(fakeScript, { layer: 'user' }), FlowValidationError);
  }
  const fakeAgentGate = readOnlyTriageTemplate();
  fakeAgentGate.steps[1] = { ...fakeAgentGate.steps[1]!, role: 'gate' };
  assert.throws(() => validateFlowTemplate(fakeAgentGate, { layer: 'user' }), FlowValidationError);

  const fakeGateRole = canonicalBuildTemplate();
  fakeGateRole.steps[5] = { ...fakeGateRole.steps[5]!, role: 'review' };
  assert.throws(() => validateFlowTemplate(fakeGateRole, { layer: 'builtin' }), FlowValidationError);

  const fakeTerminalRole = readOnlyTriageTemplate();
  fakeTerminalRole.steps[2] = { ...fakeTerminalRole.steps[2]!, role: 'review' };
  assert.throws(() => validateFlowTemplate(fakeTerminalRole, { layer: 'user' }), FlowValidationError);

  // Gate or end step with writeAccess=workspace rejected.
  const badGate = canonicalBuildTemplate();
  badGate.steps[5] = { ...badGate.steps[5]!, writeAccess: 'workspace' };
  assert.throws(() => validateFlowTemplate(badGate, { layer: 'builtin' }), FlowValidationError);

  const badTerm = canonicalBuildTemplate();
  badTerm.steps[6] = { ...badTerm.steps[6]!, writeAccess: 'workspace' };
  assert.throws(() => validateFlowTemplate(badTerm, { layer: 'builtin' }), FlowValidationError);

  // Isolated dangling transition (all steps remain reachable via other edges).
  const dangling = readOnlyTriageTemplate();
  dangling.steps[0] = { ...dangling.steps[0]!, transitions: { ok: 'triage', fail: 'failed', retry: 'missing-step' } };
  assert.throws(() => validateFlowTemplate(dangling, { layer: 'user' }), FlowValidationError);

  // Isolated unreachable step.
  const unreachable = readOnlyTriageTemplate();
  unreachable.steps.push({ id: 'orphan', kind: 'end', writeAccess: 'read-only', outcome: 'stopped' });
  assert.throws(() => validateFlowTemplate(unreachable, { layer: 'user' }), FlowValidationError);

  // Isolated dead-end loop (done and failed remain reachable from list, while spin-a <-> spin-b cannot reach any terminal).
  const deadEnd = readOnlyTriageTemplate({
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', transitions: { ok: 'done', fail: 'failed', retry: 'spin-a' } },
      { id: 'spin-a', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'triage', transitions: { ok: 'spin-b' } },
      { id: 'spin-b', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'spin-a' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  assert.throws(() => validateFlowTemplate(deadEnd, { layer: 'user' }), FlowValidationError);
});

void test('flow: 0010 post-write dominance rejects review, securityReview, recheck, gate, merged, entry->fix, empty-diff fix and tighter-floor bypasses', () => {
  // While the gate has fix rounds, findings reach the gate only through a fix: a template without one, or a recheck whose findings go on to
  // the gate, would ship them.
  const unfixed = canonicalBuildTemplate({ id: 'unfixed-findings' });
  unfixed.steps.at(-1)!['transitions'] = { ok: 'gate', findings: 'gate' };
  assert.throws(() => validateFlowTemplate(unfixed, { layer: 'project', risk: 'critical' }), /review step review \(findings path\) can reach a shipping end step without a fix step that writes/);
  const recheckShips = canonicalBuildTemplate({ id: 'recheck-ships' });
  recheckShips.steps[4] = { ...recheckShips.steps[4]!, transitions: { ok: 'gate', findings: 'gate' } };
  assert.throws(() => validateFlowTemplate(recheckShips, { layer: 'project' }), /recheck step recheck \(findings path\)/);
  // 1. Direct build -> done and build -> merged bypass review, securityReview and gate.
  for (const outcome of ['done', 'merged']) {
    assert.throws(() => validateFlowTemplate({
      schemaVersion: 1,
      id: `bypass-${outcome}`,
      name: 'Bypass',
      description: 'Bypasses review and gate',
      entry: 'build',
      steps: [
        { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'end' } },
        { id: 'end', kind: 'end', writeAccess: 'read-only', outcome },
      ],
    }), FlowValidationError);
  }

  // 2. Isolated missing-gate bypass: has real review and securityReview, only omits gate before done.
  assert.throws(() => validateFlowTemplate({
    schemaVersion: 1,
    id: 'missing-gate',
    name: 'Missing gate',
    description: 'Runs review and securityReview but omits gate step.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review' } },
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
      { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  }), FlowValidationError);

  // 3. entry -> fix -> recheck -> gate -> done bypasses initial review.
  assert.throws(() => validateFlowTemplate({
    schemaVersion: 1,
    id: 'entry-fix-bypass',
    name: 'Entry fix bypass',
    description: 'Starts directly on fix',
    entry: 'fix',
    steps: [
      { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck' } },
      { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  }), FlowValidationError);

  // 4. Empty-diff pre-write review bypass: init (read-only) -> review -> security-review -> fix -> recheck -> gate -> done.
  assert.throws(() => validateFlowTemplate({
    schemaVersion: 1,
    id: 'empty-diff-fix',
    name: 'Empty diff fix',
    description: 'Runs review before any write',
    entry: 'init',
    steps: [
      { id: 'init', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: 'review' } },
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
      { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
      { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck' } },
      { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  }), FlowValidationError);

  // 5. fix -> gate -> done skips recheck.
  const skipRecheck = canonicalBuildTemplate({ id: 'skip-recheck' });
  skipRecheck.steps[3] = { ...skipRecheck.steps[3]!, transitions: { ok: 'gate', fail: 'failed' } };
  skipRecheck.steps = skipRecheck.steps.filter((s) => s.id !== 'recheck');
  assert.throws(() => validateFlowTemplate(skipRecheck, { layer: 'user' }), FlowValidationError);

  // 6. Missing securityReview fails at critical but passes at medium with default FLOW.
  const mediumOnly = {
    schemaVersion: 1,
    id: 'medium-flow',
    name: 'Medium flow',
    description: 'Medium review and gate only.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review' } },
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  };
  assert.throws(() => validateFlowTemplate(mediumOnly, { risk: 'critical' }), FlowValidationError);
  const validMedium = validateFlowTemplate(mediumOnly, { risk: 'medium' });
  assert.equal(validMedium.id, 'medium-flow');

  // 7. Every layer holds a template's gates to the config passed in, else the defaults: a user template may set the user's own fix rounds
  // and more follow-ups, a project template neither.
  const userCustom = canonicalBuildTemplate({
    id: 'user-custom',
    followUps: 3,
    gates: { medium: { fixRounds: 2 } },
  });
  assert.equal(validateFlowTemplate(userCustom, { layer: 'user', baseFloor: floorWith({ medium: { fixRounds: 2 } }) }).followUps, 3);
  assert.throws(() => validateFlowTemplate(userCustom, { layer: 'user' }), /gates\.medium\.fixRounds: 2 differs from 1 .* the user's to set/);
  assert.throws(() => validateFlowTemplate(userCustom, { layer: 'user', baseFloor: FLOW }), /gates\.medium\.fixRounds: 2 differs from 1/);
  assert.throws(() => validateFlowTemplate(userCustom, { layer: 'project', baseFloor: floorWith({ medium: { fixRounds: 2 } }) }), /followUps 3 exceeds floor 2/);
  // Checked for one risk class, a template is still held to the config in every class.
  assert.throws(() => validateFlowTemplate(canonicalBuildTemplate({ id: 'mine', gates: { critical: { securityReview: false } } }), { layer: 'user', risk: 'medium' }), /gates\.critical\.securityReview: false is looser than true/);

  // 8. Tighter baseFloor enforces medium.securityReview=true even if template explicitly sets gates.medium.securityReview=false.
  const tighterFloor: FlowFloor = {
    followUps: 2,
    gates: {
      low: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: true },
      medium: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: true },
      high: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
      critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
    },
  };
  const mediumWeakeningSelf = validateFlowTemplate(
    { ...mediumOnly, gates: { medium: { securityReview: false } } },
    { risk: 'medium', layer: 'user' },
  );
  assert.throws(() => verifyWriteDominance(validMedium, { risk: 'medium', baseFloor: tighterFloor }), FlowValidationError);
  assert.throws(() => verifyWriteDominance(mediumWeakeningSelf, { risk: 'medium', baseFloor: tighterFloor }), FlowValidationError);
  assert.throws(() => validateFlowTemplate(mediumOnly, { risk: 'medium', layer: 'project', baseFloor: tighterFloor }), FlowValidationError);

  // Direct verifyWriteDominance call with an unvalidated prototype script id fails closed via resolveStaticScript.
  assert.throws(
    () => verifyWriteDominance({
      schemaVersion: 1,
      id: 'proto-script',
      name: 'Proto script',
      description: 'Tests prototype script lookup',
      entry: 's',
      steps: [
        { id: 's', kind: 'script', writeAccess: 'read-only', script: 'toString' as 'risk-classes', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  // 9. Tighten-only automatically runs on layer: 'project': rejects looser gates, higher followUps, builtin/ prefix, and watcher scripts/args.
  const looseProject = canonicalBuildTemplate({
    id: 'project-loose',
    gates: { critical: { securityReview: false } },
  });
  assert.throws(() => validateFlowTemplate(looseProject, { layer: 'project' }), FlowValidationError);

  const highFollowUps = canonicalBuildTemplate({ id: 'project-followups', followUps: 3 });
  assert.throws(() => validateFlowTemplate(highFollowUps, { layer: 'project' }), FlowValidationError);

  const builtinInProject = canonicalBuildTemplate({ id: 'builtin/override' });
  assert.throws(() => validateFlowTemplate(builtinInProject, { layer: 'project' }), FlowValidationError);

  const unsafeWatcherScript = readOnlyTriageTemplate({
    id: 'project-watcher',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'stale-check', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
  });
  assert.throws(() => verifyTightenOnly(validateFlowTemplate(unsafeWatcherScript, { layer: 'project' }), FLOW, { layer: 'project', watcherContext: true }), FlowValidationError);

  const argsAtWatcher = readOnlyTriageTemplate({
    id: 'project-watcher-args',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', args: ['--status', 'all'], transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
  });
  assert.throws(() => validateFlowTemplate(argsAtWatcher, { layer: 'project', watcherContext: true }), FlowValidationError);
});

void test('flow: effectiveGateFor holds every template to the config\'s gates: it may only tighten them and keeps low, medium and high fix rounds', () => {
  const mine = (gates: Gates | undefined) => ({ id: 'mine', gates } as FlowTemplate);
  assert.deepEqual(effectiveGateFor(mine(undefined), 'critical', FLOW), { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true });
  // A gate the config leaves open, a template may close.
  assert.deepEqual(effectiveGateFor(mine({ medium: { review: 1 } }), 'medium', floorWith({ medium: { review: 0, recheck: 'never' } })), { review: 1, fixRounds: 1, recheck: 'never', spec: false, securityReview: false });
  assert.deepEqual(effectiveGateFor(mine({ medium: { recheck: 'always', spec: true, securityReview: true, fixRounds: 1 } }), 'medium', FLOW), { review: 1, fixRounds: 1, recheck: 'always', spec: true, securityReview: true });
  assert.equal(effectiveGateFor(mine({ critical: { fixRounds: 3 } }), 'critical', FLOW).fixRounds, 3);
  const refused: [Risk, NonNullable<Gates['medium']>, RegExp][] = [
    ['medium', { fixRounds: 0 }, /gates\.medium\.fixRounds: 0 differs from 1 .* the user's to set/],
    ['medium', { fixRounds: 2 }, /gates\.medium\.fixRounds: 2 differs from 1/],
    ['high', { fixRounds: 0 }, /gates\.high\.fixRounds: 0 differs from 1/],
    ['medium', { recheck: 'never' }, /gates\.medium\.recheck: never is looser than blocking .* a flow template may only tighten it/],
    ['high', { review: 0 }, /gates\.high\.review: 0 is looser than 1/],
    ['critical', { fixRounds: 1 }, /gates\.critical\.fixRounds: 1 is looser than 2 .* a flow template may only raise it/],
    ['critical', { securityReview: false }, /gates\.critical\.securityReview: false is looser than true/],
    ['critical', { recheck: 'blocking' }, /gates\.critical\.recheck: blocking is looser than always/],
    ['critical', { spec: false }, /gates\.critical\.spec: false is looser than true/],
  ];
  for (const [risk, gate, message] of refused) assert.throws(() => effectiveGateFor(mine({ [risk]: gate }), risk, FLOW), message, `${risk} ${JSON.stringify(gate)}`);
  // The config passed in is the floor, not the defaults.
  const floor: FlowFloor = { ...FLOW, gates: { ...FLOW.gates, medium: { ...FLOW.gates.medium, fixRounds: 3, recheck: 'always' } } };
  assert.throws(() => effectiveGateFor(mine({ medium: { fixRounds: 1 } }), 'medium', floor), /fixRounds: 1 differs from 3/);
  assert.throws(() => effectiveGateFor(mine({ medium: { recheck: 'blocking' } }), 'medium', floor), /recheck: blocking is looser than always/);
  // Without a config, dominance and validation hold a template to the defaults: gates it sets for itself open nothing.
  const selfLoosened = canonicalBuildTemplate({ id: 'loose', gates: { medium: { review: 0, recheck: 'never', fixRounds: 0 } } });
  assert.throws(() => verifyWriteDominance(selfLoosened as unknown as FlowTemplate, { risk: 'medium' }), /gates\.medium\.review: 0 is looser than 1/);
  assert.throws(() => validateFlowTemplate(selfLoosened), /gates\.medium\.review: 0 is looser than 1/);
  assert.throws(() => validateFlowTemplate(selfLoosened, { layer: 'builtin' }), /gates\.medium\.review: 0 is looser than 1/);
});

void test('flow: a user or project template with its own per-step models validates; an unknown role or model, or another agent in a project template, fails', () => {
  const withSteps = (id: string, steps: Draft['steps']) => readOnlyTriageTemplate({ id, steps: [...readOnlyTriageTemplate().steps.slice(0, 1), ...steps, ...readOnlyTriageTemplate().steps.slice(2)] });
  const triage = (over: object) => ({ id: 'triage', kind: 'skill', writeAccess: 'read-only', role: 'triage', skill: 'backlog', transitions: { ok: 'done', fail: 'failed' }, ...over });
  const own = withSteps('own-models', [triage({ modelRole: 'light', agent: 'claude', model: 'opus', effort: 'max' })]);
  // The owner's model of each role a project template's steps are held to (packages/config/src/config.mts modelFloors).
  const modelFloor = { build: { model: 'opus', effort: 'high' }, review: { model: 'opus', effort: 'high' }, verify: { model: 'opus', effort: 'xhigh' }, light: { model: 'sonnet', effort: 'medium' } };
  for (const layer of ['user', 'project'] as const) {
    assert.deepEqual(['modelRole', 'agent', 'model', 'effort'].map((k) => fieldsOf(validateFlowTemplate(own, { layer, modelFloor }), 1)[k]), ['light', 'claude', 'opus', 'max'], layer);
  }
  // A project template runs no step below the owner's role for it, by its own model or its modelRole, nor on a monitor role.
  const weaker: [over: object, error: RegExp][] = [
    [{ role: 'review', agent: 'claude', model: 'haiku', effort: 'max' }, /step triage: a project template runs a step on claude haiku max, below the owner's review role/],
    [{ role: 'recheck', agent: 'claude', model: 'opus', effort: 'high' }, /runs a step on claude opus high, below the owner's verify role/],
    [{ role: 'securityReview', modelRole: 'light' }, /runs a step on claude sonnet medium, below the owner's review role/],
    [{ modelRole: 'judge' }, /step triage: a project template cannot run a step on the judge role/],
  ];
  for (const [over, error] of weaker) {
    assert.equal(validateFlowTemplate(withSteps('weaker', [triage(over)]), { layer: 'user' }).steps[1]?.id, 'triage');
    assert.throws(() => validateFlowTemplate(withSteps('weaker', [triage(over)]), { layer: 'project', modelFloor }), error, JSON.stringify(over));
  }
  assert.throws(() => validateFlowTemplate(own, { layer: 'project' }), /names a model, and no model floor of the owner's was given/);
  const codex = withSteps('codex-step', [triage({ modelRole: 'review', agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' })]);
  assert.equal(fieldsOf(validateFlowTemplate(codex, { layer: 'user' }), 1)['agent'], 'codex');
  assert.throws(() => validateFlowTemplate(codex, { layer: 'project' }), /step triage: a project template names Claude models only, not codex/);
  const fanOut = withSteps('codex-fanout', [{ id: 'triage', kind: 'fanOut', writeAccess: 'read-only', role: 'triage', targets: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], transitions: { ok: 'done', fail: 'failed' } }]);
  assert.equal((fieldsOf(validateFlowTemplate(fanOut, { layer: 'user' }), 1)['targets'] as unknown[]).length, 2);
  assert.throws(() => validateFlowTemplate(fanOut, { layer: 'project', modelFloor }), /step triage: a project template names Claude models only, not codex/);
  // Where the owner's roles hold no Claude model, no step brings Claude in.
  assert.throws(() => validateFlowTemplate(withSteps('unchosen', [triage({ agent: 'claude', model: 'opus', effort: 'max' })]), { layer: 'project', modelFloor: {} }), /step triage: a project template names a Claude model, and no model role of the owner's runs on Claude/);
  const haikuFanOut = withSteps('haiku-fanout', [{ ...fanOut.steps[1]!, role: 'review', targets: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'claude', model: 'haiku', effort: 'high' }] }]);
  assert.throws(() => validateFlowTemplate(haikuFanOut, { layer: 'project', modelFloor }), /runs a step on claude haiku high, below the owner's review role/);
  const branch = (id: string, over: object) => ({ id, entry: `${id}-run`, steps: [{ id: `${id}-run`, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', ...over, transitions: { ok: `${id}-done`, fail: `${id}-fail` } }, { id: `${id}-done`, kind: 'end', writeAccess: 'read-only', outcome: 'done' }, { id: `${id}-fail`, kind: 'end', writeAccess: 'read-only', outcome: 'failed' }] });
  const nested = withSteps('nested-codex', [{ id: 'triage', kind: 'parallel', writeAccess: 'read-only', branches: [branch('alpha', {}), branch('beta', { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' })], transitions: { ok: 'done', fail: 'failed' } }]);
  assert.equal((fieldsOf(validateFlowTemplate(nested, { layer: 'user' }), 1)['branches'] as unknown[]).length, 2);
  assert.throws(() => validateFlowTemplate(nested, { layer: 'project' }), /triage\/beta: step beta-run: a project template names Claude models only, not codex/);
  const refused: [over: object, error: RegExp][] = [
    [{ modelRole: 'planner' }, /steps\[1\]\.modelRole: must be one of build, review, verify, light, judge, improve, analyze/],
    [{ modelRole: 'fableFallback' }, /modelRole: must be one of/],
    [{ agent: 'claude', model: 'gpt-6.2-sol' }, /steps\[1\]: usage: --model must be one of/],
    [{ agent: 'claude', model: 'opus', effort: 'turbo' }, /steps\[1\]: usage: --effort must be one of/],
    [{ agent: 'antigravity', model: 'gemini-4-neon-high', effort: 'high' }, /steps\[1\]: usage: --effort is for claude, codex and opencode/],
    [{ agent: 'robot', model: 'x' }, /steps\[1\]: usage: --agent must be one of/],
    [{ model: 'opus' }, /steps\[1\]\.agent: must be a string/],
    [{ agent: 'claude', effort: 'high' }, /steps\[1\]\.model: must be a non-empty string/],
  ];
  for (const [over, error] of refused) assert.throws(() => validateFlowTemplate(withSteps('bad', [triage(over)]), { layer: 'user' }), error, JSON.stringify(over));
});

void test('flow: merge step model: a merge step names a modelRole and its own agent, model and effort as a skill step does, and a project template holds them to Claude and the owner\'s floor', () => {
  const withMerge = (over: object) => ({
    schemaVersion: 1,
    id: 'merge-model',
    name: 'Merge model',
    description: 'Two reviews, one merge.',
    entry: 'start',
    steps: [
      { id: 'start', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: 'fan', fail: 'failed' } },
      { id: 'fan', kind: 'fanOut', writeAccess: 'read-only', role: 'review', targets: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'claude', model: 'opus', effort: 'max' }], transitions: { ok: 'm', fail: 'failed' } },
      { id: 'm', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'fan', strategy: 'combine', ...over, transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  const modelFloor = { build: { model: 'opus', effort: 'high' }, review: { model: 'opus', effort: 'high' }, verify: { model: 'opus', effort: 'xhigh' }, light: { model: 'sonnet', effort: 'medium' } };
  const own = withMerge({ modelRole: 'verify', agent: 'claude', model: 'opus', effort: 'max' });
  for (const layer of ['user', 'project'] as const) {
    assert.deepEqual(['modelRole', 'agent', 'model', 'effort'].map((k) => fieldsOf(validateFlowTemplate(own, { layer, modelFloor }), 2)[k]), ['verify', 'claude', 'opus', 'max'], layer);
  }
  const codex = withMerge({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' });
  assert.equal(fieldsOf(validateFlowTemplate(codex, { layer: 'user' }), 2)['agent'], 'codex');
  assert.throws(() => validateFlowTemplate(codex, { layer: 'project', modelFloor }), /step m: a project template names Claude models only, not codex/);
  assert.throws(() => validateFlowTemplate(withMerge({ agent: 'claude', model: 'haiku', effort: 'max' }), { layer: 'project', modelFloor }), /step m: a project template runs a step on claude haiku max, below the owner's review role/);
  assert.throws(() => validateFlowTemplate(withMerge({ modelRole: 'light' }), { layer: 'project', modelFloor }), /step m: a project template runs a step on claude sonnet medium, below the owner's review role/);
  assert.throws(() => validateFlowTemplate(withMerge({ modelRole: 'judge' }), { layer: 'project', modelFloor }), /step m: a project template cannot run a step on the judge role/);
  assert.throws(() => validateFlowTemplate(withMerge({ modelRole: 'planner' }), { layer: 'user' }), /steps\[2\]\.modelRole: must be one of/);
  assert.throws(() => validateFlowTemplate(withMerge({ agent: 'claude', effort: 'high' }), { layer: 'user' }), /steps\[2\]\.model: must be a non-empty string/);
});

void test('flow: the shape template stays valid without its optional split step', (t) => {
  const root = makeDir(t);
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const { template } = loadFlowById('builtin/shape', { project: null, env });
  const bare = { ...template, id: 'shape-without-split', steps: template.steps.filter((s) => s.id !== 'split').map((s) => (s.id === 'refine' && 'transitions' in s ? { ...s, transitions: { ...s.transitions, ok: 'ready' } } : s)) };
  assert.equal(validateFlowTemplate(bare, { layer: 'user' }).id, 'shape-without-split');
});

void test('flow: placeholder validation: an unknown placeholder, a step not always earlier and an untrusted variable outside text each fail naming the step', () => {
  // look runs first; then either fix or check, so neither always runs before done-check.
  const template = (steps: object[]) => ({ schemaVersion: 1, id: 'vars', name: 'Vars', description: 'Placeholders.', entry: 'look', steps: [...steps, { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' }, { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' }] });
  const look = { id: 'look', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'lint', fail: 'check' } };
  const check = { id: 'check', kind: 'instruction', writeAccess: 'read-only', text: 'Check.', transitions: { ok: 'lint', fail: 'failed' } };
  const lint = (run: string[], more = {}) => ({ id: 'lint', kind: 'script', writeAccess: 'read-only', run, transitions: { ok: 'report', fail: 'failed' }, ...more });
  const report = (text: string) => ({ id: 'report', kind: 'instruction', writeAccess: 'read-only', text, transitions: { ok: 'done', fail: 'failed' } });
  const valid = (steps: object[]) => validateFlowTemplate(template(steps), { layer: 'user' });
  // Each variable where it may sit: run variables and earlier steps' outcomes and outputs in arguments, a summary in text.
  valid([look, check, lint(['make', '--branch={{branch}}', '{{steps.look.outcome}}', '{{repo}}#{{issue}}']), report('Report on {{repo}}: {{steps.look.summary}}, then {{steps.lint.outcome}}.')]);
  for (const [steps, why] of [
    [[look, check, lint(['make']), report('Report {{owner}}.')], /step report: \{\{owner\}\} names no variable/],
    [[look, check, lint(['make', '{{ repo }}']), report('Done.')], /step lint: \{\{ repo \}\} names no variable/],
    [[look, check, lint(['make', '{{steps.check.outcome}}']), report('Done.')], /step lint: \{\{steps\.check\.outcome\}\} names step check, which does not always run before it/],
    [[look, check, lint(['make']), report('{{steps.report.summary}}')], /step report: \{\{steps\.report\.summary\}\} names step report, which does not always run before it/],
    [[look, check, lint(['make', '{{steps.look.summary}}']), report('Done.')], /step lint: \{\{steps\.look\.summary\}\} is untrusted/],
    // A field the named step's kind never records.
    [[look, check, lint(['make', '{{steps.look.output}}']), report('Done.')], /step lint: \{\{steps\.look\.output\}\} names step look, a skill step, which records no output/],
    [[look, check, lint(['make']), report('{{steps.lint.summary}}')], /step report: \{\{steps\.lint\.summary\}\} names step lint, a script step, which records no summary/],
  ] as [object[], RegExp][]) assert.throws(() => valid(steps), why);
});

void test('flow: owner command script: a user template\'s run step maps its exit codes to transitions, by default 0 ok, and a project template\'s run step fails validation', () => {
  const steps = readOnlyTriageTemplate().steps;
  const withRun = (step: object) => readOnlyTriageTemplate({ id: 'own-command', steps: [{ id: 'list', kind: 'script', writeAccess: 'read-only', transitions: { ok: 'triage', fail: 'failed' }, ...step }, ...steps.slice(1)] });
  const runOf = (step: object, layer: 'user' | 'project' = 'user') => validateFlowTemplate(withRun(step), { layer }).steps[0] as ScriptFlowStep;
  const mapped = runOf({ run: ['make', 'lint', '--quiet'], exits: { 0: 'ok', 2: 'fail', 3: 'ok' } });
  assert.deepEqual([mapped.run, exitsOf(mapped)], [['make', 'lint', '--quiet'], { 0: 'ok', 2: 'fail', 3: 'ok' }]);
  assert.deepEqual(exitsOf(runOf({ run: ['make'] })), { 0: 'ok' });
  assert.throws(() => runOf({ run: ['make'] }, 'project'), /step list: a project template cannot run a command \(run\)/);
  // Exactly one of script and run; a run step's program is a name on PATH, its exits codes 0 to 255 mapped to transitions.
  for (const [step, why] of [
    [{ run: ['make'], script: 'proposals-list' }, /step list: a script step takes exactly one of script and run/],
    [{}, /step list: a script step takes exactly one of script and run/],
    [{ run: ['/usr/bin/make'] }, /\.run\[0\]: must be a program's name on PATH/],
    [{ run: ['-rf'] }, /\.run\[0\]: must be a program's name on PATH/],
    [{ run: [] }, /\.run: must be a list of 1 to 64 strings/],
    [{ run: ['make'], args: ['x'] }, /\.args: a run step gives its arguments in run/],
    [{ run: ['make'], exits: { 256: 'ok' } }, /\.exits\.256: must be an exit code from 0 to 255/],
    [{ run: ['make'], exits: { 1: 'merged' } }, /\.exits\.1: must be one of/],
    [{ script: 'proposals-list', exits: { 0: 'ok' } }, /\.exits: only a run step maps its exit codes/],
  ] as [object, RegExp][]) assert.throws(() => runOf(step), why, JSON.stringify(step));
});

void test('flow: instruction file confinement: a step reads its file from its template\'s own layer, and a path that leaves it, a link or an oversized file fails naming the step', (t) => {
  const root = makeDir(t);
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const userFlows = join(root, 'config', 'cedarloom', 'flows'), instructions = join(userFlows, 'instructions');
  mkdirSync(join(instructions, 'team'), { recursive: true });
  const steps = readOnlyTriageTemplate().steps;
  const withFile = (id: string, file: string) => readOnlyTriageTemplate({ id, steps: [steps[0]!, { id: 'triage', kind: 'instruction', writeAccess: 'read-only', file, transitions: { ok: 'done', fail: 'failed' } }, ...steps.slice(2)] });
  const save = (id: string, file: string) => writeFileSync(join(userFlows, `${id}.flow.json`), JSON.stringify(withFile(id, file)));
  // A name that leaves the folder fails validation, before any file is read.
  for (const file of ['../x.md', '/etc/x.md', 'team/../x.md', '.hidden.md', 'x.txt']) {
    assert.throws(() => validateFlowTemplate(withFile('names', file), { layer: 'user' }), /flow\.step triage: file must be a relative path/, file);
  }
  writeFileSync(join(instructions, 'team', 'triage.md'), 'Sort the backlog.\n');
  save('good', 'team/triage.md');
  const read = loadFlowById('good', { project: null, env, instructions: true }).instructions;
  assert.deepEqual(read.map((i) => [i.step, i.file, i.text, i.sha256]), [['triage', 'team/triage.md', 'Sort the backlog.\n', '833237b221026293b2a26624ddf3bba33268abe5ff991ae855b9f60f5ef39b8b']]);
  // A link, a linked folder, a file over 64 KiB and a missing one each fail naming the step and the file.
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'x.md'), 'Elsewhere.\n');
  symlinkSync(join(outside, 'x.md'), join(instructions, 'linked.md'));
  symlinkSync(outside, join(instructions, 'dir'));
  writeFileSync(join(instructions, 'big.md'), 'x'.repeat(64 * 1024 + 1));
  writeFileSync(join(instructions, 'blank.md'), ' \n\t\n');
  for (const [file, why] of [['linked.md', 'ELOOP'], ['dir/x.md', 'not a real directory'], ['big.md', 'exceeds 65536 byte limit'], ['blank.md', 'holds no text'], ['missing.md', 'does not exist']] as const) {
    save('bad', file);
    assert.throws(() => loadFlowById('bad', { project: null, env, instructions: true }), new RegExp(`step triage: instruction file ${file}: .*${why}`), file);
  }
  // A user template never reads the repository's file of that name; a project template reads its own.
  const project = join(root, 'repo'), projectFlows = join(project, '.cedarloom', 'flows');
  mkdirSync(join(projectFlows, 'instructions'), { recursive: true });
  writeFileSync(join(projectFlows, 'instructions', 'repo.md'), 'The repository\'s text.\n');
  save('reads-repo', 'repo.md');
  assert.throws(() => loadFlowById('reads-repo', { project, env, owner: true, instructions: true }), /step triage: instruction file repo\.md: does not exist/);
  writeFileSync(join(projectFlows, 'own.flow.json'), JSON.stringify(withFile('own', 'repo.md')));
  assert.deepEqual(loadFlowById('own', { project, env, instructions: true }).instructions.map((i) => i.text), ['The repository\'s text.\n']);
});

void test('flow: a project template read at a commit loads with a model at the owner\'s floor and is refused with one below it', (t) => {
  const root = makeDir(t);
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const read = (model: string) => {
    const [list, triage, ...ends] = readOnlyTriageTemplate().steps;
    const text = JSON.stringify(readOnlyTriageTemplate({ id: 'own', steps: [list!, { ...triage!, role: 'review', agent: 'claude', model, effort: 'high' }, ...ends] }));
    const answers: Record<string, string> = { 'rev-parse': '', 'ls-tree': `100644 blob abc123 ${text.length}\t.cedarloom/flows/own.flow.json\n`, 'cat-file': text };
    const git = (command = '') => answers[command] ?? assert.fail(`git ${command}`);
    return loadFlowAtRef('own', { git, ref: 'main', flow: FLOW, modelFloor: { review: { model: 'opus', effort: 'high' } } }, env);
  };
  assert.equal(fieldsOf(read('opus').template, 1)['model'], 'opus');
  assert.throws(() => read('sonnet'), /step triage: a project template runs a step on claude sonnet high, below the owner's review role/);
});

void test('flow: chain validation: the built-in Full chains Shape and Implement with review, and a chain naming a chain or itself, a missing link or a flow twice fails naming the link', (t) => {
  const root = makeDir(t);
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  assert.deepEqual(loadChainById('builtin/full', { project: null, env })?.chain.chain, ['builtin/shape', 'builtin/implement-review']);
  assert.equal(loadChainById('builtin/implement-review', { project: null, env }), null);
  const userFlows = join(root, 'config', 'cedarloom', 'flows');
  mkdirSync(userFlows, { recursive: true });
  const put = (id: string, chain: string[]) => writeFileSync(join(userFlows, `${id}.chain.json`), JSON.stringify({ schemaVersion: 1, id, name: id, description: `${id} chain`, chain }));
  put('both', ['builtin/shape', 'builtin/implement-review']);
  assert.equal(loadChainById('both', { project: null, env })?.layer, 'user');
  // A repository's template never takes the id of the owner's chain, which a run of that id starts instead.
  const at = { git: () => { throw new Error('read the repository'); }, ref: 'main', flow: FLOW, modelFloor: {} };
  assert.throws(() => loadFlowAtRef('both', at, env), /flow template both: a flow chain has this id/);
  for (const [id, chain, message] of [
    ['nested', ['builtin/shape', 'both'], /flow chain nested: both is a chain, which no chain names/],
    ['self', ['builtin/shape', 'self'], /flow chain self: names itself/],
    ['missing', ['builtin/shape', 'gone'], /flow template gone: not found/],
    ['twice', ['builtin/implement-review', 'builtin/implement-review'], /flow chain twice: names a flow twice/],
    ['long', ['builtin/shape', 'builtin/implement-review', 'builtin/maintain', 'builtin/backlog'], /flow chain long: chain must list 2 or 3 flow ids/],
  ] as [string, string[], RegExp][]) {
    put(id, chain);
    assert.throws(() => loadChainById(id, { project: null, env }), message, id);
  }
});

void test('flow: loadFlowById loads each shipped template and a user or project template for its layer, and refuses a linked project template or one a project may not run', (t) => {
  const root = makeDir(t);
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  for (const id of ['builtin/implement-review', 'builtin/implement', 'builtin/shape', 'builtin/maintain', 'builtin/backlog']) {
    const { template, layer } = loadFlowById(id, { project: null, env });
    assert.deepEqual([template.id, layer], [id, 'builtin']);
  }
  const userFlows = join(root, 'config', 'cedarloom', 'flows');
  mkdirSync(userFlows, { recursive: true });
  writeFileSync(join(userFlows, 'triage-proposals.flow.json'), JSON.stringify(readOnlyTriageTemplate()));
  assert.equal(loadFlowById('triage-proposals', { project: null, env }).layer, 'user');
  assert.throws(() => loadFlowById('missing', { project: null, env }), /not found/);

  const project = join(root, 'repo'), flows = join(project, '.cedarloom', 'flows');
  mkdirSync(flows, { recursive: true });
  const put = (template: Draft) => writeFileSync(join(flows, `${template.id}.flow.json`), JSON.stringify(template));
  put(readOnlyTriageTemplate());
  // The repository's template never replaces the user's of its id, and one the user has none of loads from the repository, not for the owner's pick.
  assert.equal(loadFlowById('triage-proposals', { project, env }).layer, 'user');
  put(readOnlyTriageTemplate({ id: 'repo-triage' }));
  assert.equal(loadFlowById('repo-triage', { project, env }).layer, 'project');
  assert.throws(() => loadFlowById('repo-triage', { project, env, owner: true }), /not found/);
  // A project template runs at the watcher's points: no script that is not watcher-safe, no step below the owner's model of its role.
  const steps = readOnlyTriageTemplate().steps;
  put(readOnlyTriageTemplate({ id: 'stale-first', steps: [{ ...steps[0]!, script: 'stale-check' }, ...steps.slice(1)] }));
  assert.throws(() => loadFlowById('stale-first', { project, env }), FlowValidationError);
  put(readOnlyTriageTemplate({ id: 'weak-model', steps: [steps[0]!, { ...steps[1]!, role: 'review', agent: 'claude', model: 'haiku', effort: 'high' }, ...steps.slice(2)] }));
  assert.throws(() => loadFlowById('weak-model', { project, env }), /below the owner's review role/);
  // A link in place of a project template, or of its folder, is refused: a cloned repository would point it outside itself.
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'linked.flow.json'), JSON.stringify(readOnlyTriageTemplate({ id: 'linked' })));
  symlinkSync(join(outside, 'linked.flow.json'), join(flows, 'linked.flow.json'));
  assert.throws(() => loadFlowById('linked', { project, env }));
  rmSync(flows, { recursive: true });
  symlinkSync(outside, flows);
  assert.throws(() => loadFlowById('linked', { project, env }));
});

void test('flow delete: removes a template only at its planHash, and refuses a missing file, a builtin template and a link', (t) => {
  const projectRoot = join(makeDir(t), 'repo');
  const flowsDir = join(projectRoot, '.cedarloom', 'flows');
  mkdirSync(flowsDir, { recursive: true, mode: 0o700 });
  const target = join(flowsDir, 'triage-proposals.flow.json');
  const { planHash } = saveFlowTemplate(target, readOnlyTriageTemplate(), { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' });
  const opts = (expectedPlanHash: string) => ({ expectedPlanHash, rootDir: projectRoot, layer: 'project' as const });

  assert.throws(() => deleteFlowTemplate(target, opts('0'.repeat(64))), FlowPlanHashMismatchError);
  assert.ok(existsSync(target));
  const link = join(flowsDir, 'link.flow.json');
  symlinkSync(target, link);
  assert.throws(() => deleteFlowTemplate(link, opts(planHash)), /ELOOP/);
  assert.ok(existsSync(target));

  assert.equal(deleteFlowTemplate(target, opts(planHash)).deletedPlanHash, planHash);
  assert.ok(!existsSync(target));
  assert.throws(() => deleteFlowTemplate(target, opts(planHash)), (e) => e instanceof FlowPlanHashMismatchError && e.actualPlanHash === null);
  assert.throws(() => deleteFlowTemplate(join(projectRoot, 'none', 'x.flow.json'), opts(planHash)), FlowPlanHashMismatchError);

  const builtin = join(flowsDir, 'implement-review.flow.json');
  writeFileSync(builtin, JSON.stringify(canonicalBuildTemplate()), { mode: 0o600 });
  assert.throws(() => deleteFlowTemplate(builtin, opts(planHashOf(validateFlowTemplate(canonicalBuildTemplate())))), /ship are read-only/);
  assert.ok(existsSync(builtin));
});

void test('flow: previewFlowTemplate and saveFlowTemplate enforce CAS, policy upgrades, size limits, directory modes, dangling lock symlinks and path containment', (t) => {
  const root = makeDir(t);
  const projectRoot = join(root, 'repo');
  const flowsDir = join(projectRoot, '.cedarloom', 'flows');
  mkdirSync(flowsDir, { recursive: true, mode: 0o775 });
  // Simulate Linux umask 0002 group-writable project checkout directory.
  chmodSync(projectRoot, 0o775);
  chmodSync(flowsDir, 0o775);

  const target = join(flowsDir, 'triage-proposals.flow.json');
  const tplA = readOnlyTriageTemplate();
  // Reversed property order must yield identical planHash.
  const tplAReordered = {
    steps: tplA.steps,
    entry: tplA['entry'],
    description: tplA['description'],
    name: tplA['name'],
    id: tplA.id,
    schemaVersion: tplA['schemaVersion'],
  };
  assert.equal(planHashOf(validateFlowTemplate(tplA)), planHashOf(validateFlowTemplate(tplAReordered)));

  // Preview on absent file writes nothing.
  const prev1 = previewFlowTemplate(tplA, { file: target, rootDir: projectRoot, layer: 'project' });
  assert.equal(prev1.previousPlanHash, null);
  assert.equal(prev1.changed, true);
  assert.deepEqual(prev1.stepsAdded, ['list', 'triage', 'done', 'failed']);
  assert.deepEqual(prev1.stepsRemoved, []);
  assert.deepEqual(prev1.stepsChanged, []);
  assert.throws(() => loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' }), FlowValidationError);

  // Stale non-null expectedPlanHash on new file is rejected.
  assert.throws(
    () => saveFlowTemplate(target, tplA, { expectedPlanHash: '0'.repeat(64), rootDir: projectRoot, layer: 'project' }),
    FlowPlanHashMismatchError,
  );

  // Saving builtin/* template is refused.
  assert.throws(
    () => saveFlowTemplate(join(flowsDir, 'implement-review.flow.json'), canonicalBuildTemplate(), { expectedPlanHash: null, rootDir: projectRoot, layer: 'user' }),
    FlowValidationError,
  );

  // Initial save with expectedPlanHash: null succeeds and round-trips via loadFlowTemplate.
  const saved1 = saveFlowTemplate(target, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' });
  assert.equal(saved1.previousPlanHash, null);
  assert.equal(saved1.planHash, prev1.nextPlanHash);
  const loaded = loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' });
  assert.equal(loaded.planHash, saved1.planHash);

  // Update with stale expectedPlanHash fails closed without modifying target.
  const tplB = readOnlyTriageTemplate({
    description: 'Updated triage description',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', args: ['--json'], transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  assert.throws(
    () => saveFlowTemplate(target, tplB, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }),
    FlowPlanHashMismatchError,
  );
  assert.equal(loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' }).planHash, saved1.planHash);

  // Preview reports stepsRemoved and stepsChanged accurately; matching expectedPlanHash updates atomically.
  const prev2 = previewFlowTemplate(tplB, { file: target, rootDir: projectRoot, layer: 'project' });
  assert.equal(prev2.previousPlanHash, saved1.planHash);
  assert.equal(prev2.changed, true);
  assert.deepEqual(prev2.stepsAdded, []);
  assert.deepEqual(prev2.stepsRemoved, ['triage']);
  assert.deepEqual(prev2.stepsChanged, ['list']);
  const saved2 = saveFlowTemplate(target, tplB, { expectedPlanHash: saved1.planHash, rootDir: projectRoot, layer: 'project' });
  assert.equal(saved2.planHash, prev2.nextPlanHash);
  assert.equal(loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' }).template.description, 'Updated triage description');

  // Policy-tightening upgrade: existing file had followUps: 2, new user floor tightens followUps to 1;
  // previewFlowTemplate and saveFlowTemplate must still upgrade it to a compliant template without deadlock.
  const upgradeFile = join(flowsDir, 'upgrade.flow.json');
  const oldCompliant = readOnlyTriageTemplate({ id: 'upgrade-flow', followUps: 2 });
  const savedOld = saveFlowTemplate(upgradeFile, oldCompliant, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' });
  const stricterFloor = { ...FLOW, followUps: 1 };
  const newCompliant = readOnlyTriageTemplate({ id: 'upgrade-flow', followUps: 1 });
  const upgradePreview = previewFlowTemplate(newCompliant, { file: upgradeFile, rootDir: projectRoot, layer: 'project', baseFloor: stricterFloor });
  assert.equal(upgradePreview.previousPlanHash, savedOld.planHash);
  const upgraded = saveFlowTemplate(upgradeFile, newCompliant, {
    expectedPlanHash: savedOld.planHash,
    rootDir: projectRoot,
    layer: 'project',
    baseFloor: stricterFloor,
  });
  assert.equal(upgraded.template.followUps, 1);

  // Omitting layer while passing an explicit baseFloor enforces project tightening consistently across preview and save.
  const floorViolation = readOnlyTriageTemplate({ id: 'implicit-floor', followUps: 2 });
  const implicitFloorFile = join(flowsDir, 'implicit-floor.flow.json');
  assert.throws(
    () => previewFlowTemplate(floorViolation, { file: implicitFloorFile, rootDir: projectRoot, baseFloor: stricterFloor }),
    FlowValidationError,
  );
  assert.throws(
    () => saveFlowTemplate(implicitFloorFile, floorViolation, { expectedPlanHash: null, rootDir: projectRoot, baseFloor: stricterFloor }),
    FlowValidationError,
  );

  // Oversized serialized template (> 256 KiB) rejected by both preview and save before writing.
  const hugePrompt = 'a'.repeat(260 * 1024);
  const oversized = readOnlyTriageTemplate({
    id: 'oversized-flow',
    steps: [
      { id: 'triage', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'triage', text: hugePrompt, transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
    entry: 'triage',
  });
  const oversizedTarget = join(flowsDir, 'oversized.flow.json');
  assert.throws(() => previewFlowTemplate(oversized, { file: oversizedTarget, rootDir: projectRoot, layer: 'project' }), FlowValidationError);
  assert.throws(() => saveFlowTemplate(oversizedTarget, oversized, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }), FlowValidationError);

  // Broken existing targets (invalid JSON, structurally invalid JSON, invalid UTF-8) hash their raw bytes for CAS:
  // null/wrong expectedPlanHash fails closed with FlowPlanHashMismatchError, while preview + matching hash replaces them.
  const brokenCases = [
    {
      name: 'corrupt.flow.json',
      content: '{not-json',
      expectedRawHash: 'f1dec6e9ee608550bd1c39ff2b90134059bac5d02e4e78f6410aed2fbd870bd0',
    },
    {
      name: 'invalid-struct.flow.json',
      content: JSON.stringify({ schemaVersion: 1, id: 'broken-flow', name: 'Broken', description: 'Broken', entry: 'missing', steps: [] }),
      expectedRawHash: '37f8ca8d89b0926147282f264a299388e2439d36742e789abd7db8db685cf68c',
    },
    {
      name: 'invalid-utf8.flow.json',
      content: Buffer.from([0xff, 0xfe, 0x7b]),
      expectedRawHash: '5f8e3f357eca3664fc07caa7b3d65f601a5941f143c11a3416d5475a805d63d7',
    },
  ];
  for (const bc of brokenCases) {
    const brokenFile = join(flowsDir, bc.name);
    writeFileSync(brokenFile, bc.content);
    assert.throws(
      () => saveFlowTemplate(brokenFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }),
      FlowPlanHashMismatchError,
    );
    assert.throws(
      () => saveFlowTemplate(brokenFile, tplA, { expectedPlanHash: '0'.repeat(64), rootDir: projectRoot, layer: 'project' }),
      FlowPlanHashMismatchError,
    );
    // An invalid replacement template is still refused without touching the broken file.
    assert.throws(
      () => saveFlowTemplate(brokenFile, { schemaVersion: 1, id: 'bad', name: 'Bad', description: 'Bad', entry: 'x', steps: [] }, {
        expectedPlanHash: bc.expectedRawHash,
        rootDir: projectRoot,
        layer: 'project',
      }),
      FlowValidationError,
    );
    const brokenPreview = previewFlowTemplate(tplA, { file: brokenFile, rootDir: projectRoot, layer: 'project' });
    assert.equal(brokenPreview.previousPlanHash, bc.expectedRawHash);
    assert.equal(brokenPreview.changed, true);
    assert.deepEqual(brokenPreview.stepsAdded, ['list', 'triage', 'done', 'failed']);
    assert.deepEqual(brokenPreview.stepsRemoved, []);
    assert.deepEqual(brokenPreview.stepsChanged, []);

    const repaired = saveFlowTemplate(brokenFile, tplA, {
      expectedPlanHash: bc.expectedRawHash,
      rootDir: projectRoot,
      layer: 'project',
    });
    assert.equal(repaired.previousPlanHash, bc.expectedRawHash);
    assert.equal(repaired.planHash, brokenPreview.nextPlanHash);
    assert.equal(loadFlowTemplate(brokenFile, { rootDir: projectRoot, layer: 'project' }).planHash, repaired.planHash);
  }

  // Live symlink target fails closed EVEN when expectedPlanHash matches the target's real planHash; dangling symlink also fails.
  const outside = join(root, 'outside');
  mkdirSync(outside, { recursive: true, mode: 0o700 });
  const outsideFile = join(outside, 'target.flow.json');
  writeFileSync(outsideFile, JSON.stringify(tplA));
  const matchingHash = planHashOf(validateFlowTemplate(tplA));
  const symFile = join(flowsDir, 'sym.flow.json');
  symlinkSync(outsideFile, symFile);
  assert.throws(() => loadFlowTemplate(symFile, { rootDir: projectRoot, layer: 'project' }));
  assert.throws(() => saveFlowTemplate(symFile, tplA, { expectedPlanHash: matchingHash, rootDir: projectRoot, layer: 'project' }));

  const danglingSymFile = join(flowsDir, 'dangling.flow.json');
  symlinkSync(join(outside, 'does-not-exist.flow.json'), danglingSymFile);
  assert.throws(() => saveFlowTemplate(danglingSymFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }));

  // Dangling .lock symlink fails closed without hanging.
  const lockedFile = join(flowsDir, 'dangling-lock.flow.json');
  symlinkSync(join(outside, 'nonexistent.lock'), `${lockedFile}.lock`);
  assert.throws(() => saveFlowTemplate(lockedFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project', lockWaitMs: 500 }));

  // Symlinked parent directory without rootDir fails closed.
  const symDir = join(root, 'sym-flows');
  symlinkSync(outside, symDir);
  assert.throws(() => saveFlowTemplate(join(symDir, 'x.flow.json'), tplA, { expectedPlanHash: null, layer: 'user' }));

  // User-layer group-writable directory (0o775) is refused, unlike project-layer checkout directories.
  const groupWritableUserDir = join(root, 'user-flows');
  mkdirSync(groupWritableUserDir, { recursive: true, mode: 0o775 });
  chmodSync(groupWritableUserDir, 0o775);
  assert.throws(
    () => saveFlowTemplate(join(groupWritableUserDir, 'u.flow.json'), tplA, { expectedPlanHash: null, layer: 'user' }),
    FlowValidationError,
  );

  // Raw parent-segment traversal and path escape outside rootDir are refused.
  const rawTraversalPath = [flowsDir, 'sub', '..', 'escape.flow.json'].join('/');
  assert.throws(() => loadFlowTemplate(rawTraversalPath, { rootDir: projectRoot, layer: 'project' }), FlowValidationError);
  assert.throws(() => saveFlowTemplate(rawTraversalPath, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }), FlowValidationError);
  assert.throws(() => saveFlowTemplate(outsideFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }), FlowValidationError);
});

void test('flow: refuses cycles, merge without fanOut, writing branches skipping review, invalid fanOut targets, and worker-limit overflows', () => {
  // 1. Cycles refused: self-loop, 2-node cycle with a terminal exit, and cycle inside a parallel branch.
  assert.throws(
    () => validateFlowTemplate(readOnlyTriageTemplate({
      id: 'self-loop',
      steps: [
        { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', transitions: { ok: 'done', retry: 'list' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    })),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate(readOnlyTriageTemplate({
      id: 'two-node-cycle',
      steps: [
        { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', transitions: { ok: 'triage', fail: 'done' } },
        { id: 'triage', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'triage', transitions: { ok: 'done', retry: 'list' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    })),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'branch-cycle',
      name: 'Branch cycle',
      description: 'Contains a cycle inside one parallel branch.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'read-only',
          branches: [
            {
              id: 'a',
              entry: 's1',
              steps: [
                { id: 's1', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 's2', fail: 'd1' } },
                { id: 's2', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'd1', retry: 's1' } },
                { id: 'd1', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              ],
            },
            {
              id: 'b',
              entry: 'b1',
              steps: [
                { id: 'b1', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'd2' } },
                { id: 'd2', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              ],
            },
          ],
          transitions: { ok: 'done', fail: 'failed' },
        },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );

  // A cycle behind the recheck -> fix edge, and that edge to a read-only fix, which bounds no fix round.
  const recheckTo = (fix: { writeAccess: string; transitions: object }, more: Draft['steps'] = []) => readOnlyTriageTemplate({
    id: `cycle-behind-${fix.writeAccess}-fix`,
    entry: 'rec',
    steps: [
      { id: 'rec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'done', findings: 'fix' } },
      { id: 'fix', kind: 'skill', skill: 'workflow', role: 'fix', ...fix },
      ...more,
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
  });
  assert.throws(() => validateFlowTemplate(recheckTo({ writeAccess: 'workspace', transitions: { ok: 'loop-a', fail: 'done' } }, [
    { id: 'loop-a', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'loop-b', fail: 'done' } },
    { id: 'loop-b', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'loop-a', fail: 'done' } },
  ])), /cycle detected/);
  assert.throws(() => validateFlowTemplate(recheckTo({ writeAccess: 'read-only', transitions: { ok: 'rec', fail: 'done' } })), /cycle detected/);

  // 2. Merge without a fanOut: unknown `from`, non-fanOut `from`, and bypassable fanOut -> merge.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'merge-no-fanout',
      name: 'Merge without fanOut',
      description: 'Targets a nonexistent fanOut.',
      entry: 'm',
      steps: [
        { id: 'm', kind: 'merge', writeAccess: 'read-only', from: 'missing', strategy: 'combine', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'merge-from-agent',
      name: 'Merge from agent',
      description: 'Targets a skill step rather than a fanOut.',
      entry: 'a',
      steps: [
        { id: 'a', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'm' } },
        { id: 'm', kind: 'merge', writeAccess: 'read-only', from: 'a', strategy: 'combine', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'merge-bypasses-fanout',
      name: 'Merge bypasses fanOut',
      description: 'Has a path from entry to merge that skips the fanOut.',
      entry: 'start',
      steps: [
        { id: 'start', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: 'fan', fail: 'm' } },
        {
          id: 'fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          targets: [
            { agent: 'claude', model: 'opus', effort: 'high' },
            { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          ],
          transitions: { ok: 'm' },
        },
        { id: 'm', kind: 'merge', writeAccess: 'read-only', from: 'fan', strategy: 'combine', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    }),
    FlowValidationError,
  );

  // Merge spoofing role=review over a workspace build fanOut is refused.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'merge-spoof-review',
      name: 'Spoofed review merge',
      description: 'Tries to satisfy review via a merge of a workspace fanOut.',
      entry: 'fan',
      steps: [
        {
          id: 'fan',
          kind: 'fanOut',
          writeAccess: 'workspace',
          role: 'build',
          targets: [
            { agent: 'claude', model: 'opus' },
            { agent: 'codex', model: 'gpt-6.3-astra' },
          ],
          transitions: { ok: 'm' },
        },
        { id: 'm', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'fan', strategy: 'pick', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  // Invalid fanOut target model / effort (e.g. effort on antigravity or below-medium effort) refused.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'bad-fanout-target',
      name: 'Bad fanOut target',
      description: 'Passes --effort on antigravity.',
      entry: 'fan',
      steps: [
        {
          id: 'fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          targets: [
            { agent: 'claude', model: 'opus' },
            { agent: 'antigravity', model: 'gemini-4-neon-high', effort: 'high' },
          ],
          transitions: { ok: 'done' },
        },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    }),
    FlowValidationError,
  );

  // 3. Writing branch skipping review (and parallel writeAccess spoofing or missing gate) refused.
  const reviewedWritingBranch = (prefix: string): FlowBranch => ({
    id: prefix,
    entry: `${prefix}-build`,
    steps: [
      { id: `${prefix}-build`, kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: `${prefix}-review` } },
      { id: `${prefix}-review`, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: `${prefix}-sec` } },
      { id: `${prefix}-sec`, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: `${prefix}-done` } },
      { id: `${prefix}-done`, kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  });
  const lookingBranch = (prefix: string) => ({
    id: prefix,
    entry: `${prefix}-look`,
    steps: [
      { id: `${prefix}-look`, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: `${prefix}-done` } },
      { id: `${prefix}-done`, kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  });
  const unreviewedWritingBranch = {
    id: 'unreviewed',
    entry: 'u-build',
    steps: [
      { id: 'u-build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'u-done' } },
      { id: 'u-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  };

  // Valid parallel writing branches + outer gate passes and demands 2 worker slots.
  const validParallelBuild = validateFlowTemplate({
    schemaVersion: 1,
    id: 'parallel-build',
    name: 'Parallel build',
    description: 'A reviewed writing branch beside a read-only one, followed by a gate.',
    entry: 'par',
    steps: [
      {
        id: 'par',
        kind: 'parallel',
        writeAccess: 'workspace',
        branches: [reviewedWritingBranch('fe'), lookingBranch('be')],
        transitions: { ok: 'gate', fail: 'failed' },
      },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  }, { maxWorkers: 2 });
  assert.equal(maxConcurrentWorkers(validParallelBuild), 2);

  // Two writing branches would write the one workspace at once.
  const twoWriters = structuredClone(validParallelBuild);
  const [parallel] = twoWriters.steps;
  assert.ok(parallel?.kind === 'parallel');
  parallel.branches[1] = reviewedWritingBranch('be');
  assert.throws(() => validateFlowTemplate(twoWriters), /branches: 2 branches write the workspace; at most one may/);

  // Worker limit overflow refused when maxWorkers < branch count.
  assert.throws(
    () => validateFlowTemplate(validParallelBuild, { maxWorkers: 1 }),
    FlowValidationError,
  );

  // Writing branch skipping review is refused even when a sibling branch has review and outer flow has a gate.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'unreviewed-branch',
      name: 'Unreviewed branch',
      description: 'One branch writes without review.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'workspace',
          branches: [lookingBranch('fe'), unreviewedWritingBranch],
          transitions: { ok: 'gate', fail: 'failed' },
        },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );

  // Parallel hiding a writing branch behind writeAccess=read-only is refused.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'hidden-write-branch',
      name: 'Hidden write branch',
      description: 'Claims read-only on parallel while a branch writes.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'read-only',
          branches: [reviewedWritingBranch('fe'), lookingBranch('be')],
          transitions: { ok: 'gate' },
        },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  // Writing parallel without a gate (neither in branches nor after parallel) is refused.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'ungated-parallel',
      name: 'Ungated parallel',
      description: 'No gate inside branches or before done.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'workspace',
          branches: [reviewedWritingBranch('fe'), lookingBranch('be')],
          transitions: { ok: 'done' },
        },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  // Writing fanOut + merge skipping review before done is refused; valid multi-vendor review fanOut + merge passes and counts targets against maxWorkers.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'unreviewed-fanout',
      name: 'Unreviewed fanOut',
      description: 'Fans out builds and ships without review.',
      entry: 'fan',
      steps: [
        {
          id: 'fan',
          kind: 'fanOut',
          writeAccess: 'workspace',
          role: 'build',
          targets: [
            { agent: 'claude', model: 'opus' },
            { agent: 'antigravity', model: 'gemini-4-neon-high' },
          ],
          transitions: { ok: 'pick' },
        },
        { id: 'pick', kind: 'merge', writeAccess: 'workspace', from: 'fan', strategy: 'pick', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  const validFanOutReview = validateFlowTemplate({
    schemaVersion: 1,
    id: 'fanout-review',
    name: 'Fan-out review',
    description: 'Uses 3-vendor fanOut + merge as the review checkpoint.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-fan' } },
      {
        id: 'rev-fan',
        kind: 'fanOut',
        writeAccess: 'read-only',
        role: 'review',
        targets: [
          { agent: 'claude', model: 'opus', effort: 'high' },
          { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          { agent: 'antigravity', model: 'gemini-4-neon-high' },
        ],
        transitions: { ok: 'rev-merge' },
      },
      { id: 'rev-merge', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'rev-fan', strategy: 'combine', transitions: { ok: 'sec' } },
      { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  }, { maxWorkers: 3 });
  assert.equal(maxConcurrentWorkers(validFanOutReview), 3);
  assert.throws(() => validateFlowTemplate(validFanOutReview, { maxWorkers: 2 }), FlowValidationError);

  // Project watcherContext refuses non-watcherSafe script nested inside a parallel branch.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'nested-watcher-unsafe',
      name: 'Nested unsafe watcher script',
      description: 'Hides stale-check inside a parallel branch.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'read-only',
          branches: [
            {
              id: 'a',
              entry: 's1',
              steps: [
                { id: 's1', kind: 'script', writeAccess: 'read-only', script: 'stale-check', transitions: { ok: 'd1' } },
                { id: 'd1', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              ],
            },
            {
              id: 'b',
              entry: 's2',
              steps: [
                { id: 's2', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: 'd2' } },
                { id: 'd2', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              ],
            },
          ],
          transitions: { ok: 'done' },
        },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    }, { layer: 'project', watcherContext: true }),
    FlowValidationError,
  );

  // 4. Failed writing branch cannot ship via parallel.fail -> done or parallel.fail -> gate -> done.
  const failingWriteBranch = {
    id: 'w-fail',
    entry: 'w-build',
    steps: [
      { id: 'w-build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'w-failed' } },
      { id: 'w-failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
  for (const failTarget of ['done', 'gate']) {
    assert.throws(
      () => validateFlowTemplate({
        schemaVersion: 1,
        id: `parallel-fail-bypass-${failTarget}`,
        name: 'Parallel fail bypass',
        description: 'Ships unreviewed writes through parallel.fail.',
        entry: 'par',
        steps: [
          {
            id: 'par',
            kind: 'parallel',
            writeAccess: 'workspace',
            branches: [lookingBranch('fe'), failingWriteBranch],
            transitions: { ok: 'gate', fail: failTarget },
          },
          { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
          { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
          { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
        ],
      }),
      FlowValidationError,
    );
  }

  // 5. Stale pre-write fanOut -> build -> merge(review) and fanOut.fail -> merge(review) are refused.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'stale-fanout-review',
      name: 'Stale fanOut review',
      description: 'Runs review fanOut before build writes, then merges after build.',
      entry: 'rev-fan',
      steps: [
        {
          id: 'rev-fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          role: 'review',
          targets: [
            { agent: 'claude', model: 'opus', effort: 'high' },
            { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          ],
          transitions: { ok: 'build' },
        },
        { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-merge' } },
        { id: 'rev-merge', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'rev-fan', strategy: 'combine', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'failed-fanout-review-merge',
      name: 'All-failed fanOut reaches review merge',
      description: 'Routes fanOut.fail to checkpoint merge.',
      entry: 'build',
      steps: [
        { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-fan' } },
        {
          id: 'rev-fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          role: 'review',
          targets: [
            { agent: 'claude', model: 'opus', effort: 'high' },
            { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          ],
          transitions: { ok: 'rev-merge', fail: 'rev-merge' },
        },
        { id: 'rev-merge', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'rev-fan', strategy: 'combine', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  // 6. Conditional parallel writer does not satisfy fix pre-dominance.
  const conditionalWriteBranch = {
    id: 'cond',
    entry: 'c-check',
    steps: [
      { id: 'c-check', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: 'c-done', fail: 'c-build' } },
      { id: 'c-build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'c-rev' } },
      { id: 'c-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'c-sec' } },
      { id: 'c-sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'c-done' } },
      { id: 'c-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  };
  const readOnlyBranch = {
    id: 'ro',
    entry: 'r-check',
    steps: [
      { id: 'r-check', kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: 'r-done' } },
      { id: 'r-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  };
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'conditional-parallel-fix',
      name: 'Conditional parallel fix bypass',
      description: 'May skip write inside parallel, review empty diff, then write first in fix.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'workspace',
          branches: [conditionalWriteBranch, readOnlyBranch],
          transitions: { ok: 'rev' },
        },
        { id: 'rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
        { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck' } },
        { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    }),
    FlowValidationError,
  );

  // 7. Rejected or failed gates cannot authorize shipping.
  for (const badGateOutcome of ['rejected', 'fail']) {
    assert.throws(
      () => validateFlowTemplate({
        schemaVersion: 1,
        id: `bad-gate-${badGateOutcome}`,
        name: 'Bad gate transition',
        description: 'Ships when gate fails or is rejected.',
        entry: 'build',
        steps: [
          { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev' } },
          { id: 'rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
          { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
          { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { ok: 'done', [badGateOutcome]: 'done' } },
          { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        ],
      }),
      FlowValidationError,
    );
  }

  // An owner, review or spec gate is no changed-files check: a write behind it alone does not ship.
  for (const gateKind of ['owner', 'review', 'spec']) {
    const g = canonicalBuildTemplate({ id: `only-${gateKind}-gate` });
    g.steps[5] = { ...g.steps[5]!, gateKind };
    assert.throws(() => validateFlowTemplate(g, { layer: 'project' }), /without a passing read-only gate step/);
  }
  // A rejecting owner is not overruled by a later checks gate.
  const overruled = canonicalBuildTemplate({ id: 'owner-overruled' });
  overruled.steps[2] = { ...overruled.steps[2]!, transitions: { ok: 'owner', findings: 'fix' } };
  overruled.steps.push({ id: 'owner', kind: 'gate', writeAccess: 'read-only', gateKind: 'owner', transitions: { approved: 'gate', rejected: 'gate' } });
  assert.throws(() => validateFlowTemplate(overruled, { layer: 'project' }), /owner \(rejected path\) can reach a shipping end step without a passing read-only owner gate step/);

  // 8. Aggregate steps (parallel / fanOut) refuse impossible transition keys or missing ok transition.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'bad-fanout-transition',
      name: 'Bad fanOut transition',
      description: 'Declares findings on fanOut instead of ok/fail.',
      entry: 'fan',
      steps: [
        {
          id: 'fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          targets: [
            { agent: 'claude', model: 'opus' },
            { agent: 'codex', model: 'gpt-6.3-astra' },
          ],
          transitions: { findings: 'done' },
        },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      ],
    }),
    FlowValidationError,
  );

  // 9. Failed parallel fix branch cannot ship via parallel.fail -> gate -> done without recheck.
  const failingFixBranch = {
    id: 'fix-fail',
    entry: 'ff-fix',
    steps: [
      { id: 'ff-fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'ff-failed' } },
      { id: 'ff-failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'parallel-fix-fail-skip-recheck',
      name: 'Parallel fix fail skips recheck',
      description: 'Routes failed fix branch to gate without recheck when review=0, recheck=always.',
      entry: 'par',
      gates: { medium: { review: 0, recheck: 'always', securityReview: false } },
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'workspace',
          branches: [failingFixBranch, readOnlyBranch],
          transitions: { ok: 'gate', fail: 'gate' },
        },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }, { risk: 'medium', layer: 'user' }),
    FlowValidationError,
  );

  // 10. Failed review merge (merge.fail -> sec -> gate -> done) does not satisfy review dominance.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'failed-merge-checkpoint',
      name: 'Failed review merge ships',
      description: 'Routes failed review merge to securityReview and done.',
      entry: 'build',
      steps: [
        { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-fan' } },
        {
          id: 'rev-fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          role: 'review',
          targets: [
            { agent: 'claude', model: 'opus', effort: 'high' },
            { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          ],
          transitions: { ok: 'rev-merge', fail: 'failed' },
        },
        {
          id: 'rev-merge',
          kind: 'merge',
          writeAccess: 'read-only',
          role: 'review',
          from: 'rev-fan',
          strategy: 'pick',
          transitions: { ok: 'sec', fail: 'sec' },
        },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );

  // 11. Intervening writes (direct write OR failed writing parallel step) invalidate earlier review fanOut before fix
  // even when post-fix runs full review + securityReview.
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'intervening-write-stale-fanout',
      name: 'Intervening write stale fanOut',
      description: 'Writes again between review fanOut and review merge before fix.',
      entry: 'build1',
      steps: [
        { id: 'build1', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-fan' } },
        {
          id: 'rev-fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          role: 'review',
          targets: [
            { agent: 'claude', model: 'opus', effort: 'high' },
            { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          ],
          transitions: { ok: 'build2', fail: 'failed' },
        },
        { id: 'build2', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-merge' } },
        { id: 'rev-merge', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'rev-fan', strategy: 'combine', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
        { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'post-rev' } },
        { id: 'post-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'post-sec' } },
        { id: 'post-sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'failed-parallel-stale-fanout',
      name: 'Failed parallel invalidates stale fanOut',
      description: 'Routes failed writing parallel between review fanOut and review merge before fix.',
      entry: 'build1',
      steps: [
        { id: 'build1', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev-fan' } },
        {
          id: 'rev-fan',
          kind: 'fanOut',
          writeAccess: 'read-only',
          role: 'review',
          targets: [
            { agent: 'claude', model: 'opus', effort: 'high' },
            { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          ],
          transitions: { ok: 'par', fail: 'failed' },
        },
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'workspace',
          branches: [failingWriteBranch, readOnlyBranch],
          transitions: { ok: 'failed', fail: 'rev-merge' },
        },
        { id: 'rev-merge', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'rev-fan', strategy: 'combine', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
        { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'post-rev' } },
        { id: 'post-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'post-sec' } },
        { id: 'post-sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
        { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );
  // Valid recovery: build1 -> par(fail) -> fresh-rev -> fresh-sec -> fix -> post-rev -> post-sec -> gate -> done passes.
  const validParallelRecovery = validateFlowTemplate({
    schemaVersion: 1,
    id: 'failed-parallel-fresh-review-fix',
    name: 'Failed parallel recovery with fresh review',
    description: 'Preserves build1 write guarantee across par.fail when fresh reviews run before fix.',
    entry: 'build1',
    steps: [
      { id: 'build1', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'par' } },
      {
        id: 'par',
        kind: 'parallel',
        writeAccess: 'workspace',
        branches: [failingWriteBranch, readOnlyBranch],
        transitions: { ok: 'failed', fail: 'fresh-rev' },
      },
      { id: 'fresh-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'fresh-sec' } },
      { id: 'fresh-sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
      { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'post-rev' } },
      { id: 'post-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'post-sec' } },
      { id: 'post-sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  assert.equal(validParallelRecovery.id, 'failed-parallel-fresh-review-fix');

  // 12. Earlier passing gate cannot mask a later rejected owner gate shipping to done (at root OR inside a parallel branch).
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'chained-gate-owner-rejected',
      name: 'Chained gate owner rejected',
      description: 'Checks gate passes into owner gate whose rejected outcome still ships.',
      entry: 'build',
      steps: [
        { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'rev' } },
        { id: 'rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
        { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'checks' } },
        { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'owner', fail: 'failed' } },
        { id: 'owner', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { approved: 'done', rejected: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );
  assert.throws(
    () => validateFlowTemplate({
      schemaVersion: 1,
      id: 'branch-chained-gate-owner-rejected',
      name: 'Branch chained gate owner rejected',
      description: 'Branch checks gate passes into owner gate whose rejected outcome still completes the branch.',
      entry: 'par',
      steps: [
        {
          id: 'par',
          kind: 'parallel',
          writeAccess: 'workspace',
          branches: [
            {
              id: 'b1',
              entry: 'b1-build',
              steps: [
                { id: 'b1-build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'b1-rev' } },
                { id: 'b1-rev', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'b1-sec' } },
                { id: 'b1-sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'b1-checks' } },
                { id: 'b1-checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'b1-owner', fail: 'b1-fail' } },
                { id: 'b1-owner', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { approved: 'b1-done', rejected: 'b1-done' } },
                { id: 'b1-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
                { id: 'b1-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
              ],
            },
            readOnlyBranch,
          ],
          transitions: { ok: 'done', fail: 'failed' },
        },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
      ],
    }),
    FlowValidationError,
  );

  // 13. Polynomial validation on 25 optional review fanOut/merge diamonds (108 steps, no exponential blowup).
  const diamondSteps: Draft['steps'] = [
    { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 's0' } },
  ];
  const diamondCount = 25;
  for (let i = 0; i < diamondCount; i++) {
    const next = i + 1 < diamondCount ? `s${i + 1}` : 'rev-final';
    diamondSteps.push(
      { id: `s${i}`, kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: `f${i}`, fail: next } },
      {
        id: `f${i}`,
        kind: 'fanOut',
        writeAccess: 'read-only',
        role: 'review',
        targets: [
          { agent: 'claude', model: 'opus', effort: 'high' },
          { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
        ],
        transitions: { ok: `d${i}`, fail: 'failed' },
      },
      { id: `d${i}`, kind: 'script', writeAccess: 'read-only', script: 'risk-classes', transitions: { ok: `m${i}`, fail: next } },
      { id: `m${i}`, kind: 'merge', writeAccess: 'read-only', role: 'review', from: `f${i}`, strategy: 'combine', transitions: { ok: next } },
    );
  }
  diamondSteps.push(
    { id: 'rev-final', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
    { id: 'sec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
    { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck' } },
    { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate' } },
    { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
    { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  );
  const validatedDiamonds = validateFlowTemplate({
    schemaVersion: 1,
    id: 'twenty-five-diamonds',
    name: 'Twenty-five optional review diamonds',
    description: 'Verifies polynomial fix pre-dominance validation with 25 optional fanOut/merge diamonds.',
    entry: 'build',
    steps: diamondSteps,
  });
  assert.equal(validatedDiamonds.steps.length, 108);
});

void test('flow: reviewCommand: only a review or security review step takes it, as a boolean', () => {
  const [list, triage, ...ends] = readOnlyTriageTemplate().steps;
  const check = (step: object) => validateFlowTemplate(readOnlyTriageTemplate({ steps: [list!, { ...triage!, ...step }, ...ends] }), { layer: 'user' });
  assert.throws(() => check({ reviewCommand: true }), /reviewCommand: only a review or securityReview step takes it/);
  assert.throws(() => check({ role: 'review', reviewCommand: 'true' }), /reviewCommand: must be true or false/);
});

void test('flow: a stage names one line on a step of the flow itself, and a changed one keeps the hash an open run holds', () => {
  const staged = (stage: unknown, at = 0) => {
    const t = readOnlyTriageTemplate();
    t.steps[at] = { ...t.steps[at]!, stage };
    return t;
  };
  const plain = validateFlowTemplate(readOnlyTriageTemplate(), { layer: 'user' });
  const named = validateFlowTemplate(staged('Prepare'), { layer: 'user' });
  assert.equal(named.steps[0]?.stage, 'Prepare');
  assert.notEqual(planHashOf(named), planHashOf(plain));
  assert.equal(runHashOf(named), planHashOf(plain));
  for (const bad of ['', ' ', 'two\nlines', 'x'.repeat(41), 7]) assert.throws(() => validateFlowTemplate(staged(bad), { layer: 'user' }), /stage: must be one non-empty line/);
  assert.throws(() => validateFlowTemplate(staged('End', 2), { layer: 'user' }), /take no stage/);
});
