import assert from 'node:assert/strict';
import {
  chmodSync,
  closeSync,
  constants,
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
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertStepWriteAccess,
  FLOW,
  FLOW_RANGES,
  FlowAccessError,
  FlowPlanHashMismatchError,
  FlowValidationError,
  loadFlowTemplate,
  nextStep,
  planHashOf,
  previewFlowTemplate,
  resolveStaticScript,
  saveFlowTemplate,
  STATIC_SCRIPT_IDS,
  STATIC_SCRIPTS,
  validateFlowTemplate,
  verifyTightenOnly,
  verifyWriteDominance,
} from '../core/flow.mts';

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCHEMA_FILE = fileURLToPath(new URL('../core/flow-template.schema.json', import.meta.url));

function makeDir(t) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Canonical builtin/default delivery spine matching ADR 0013 and critical.md.
function canonicalDefaultTemplate(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'builtin/default',
    name: 'Default delivery flow',
    description: 'Build, review, security review, fix, recheck, gate and ship.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', skill: 'workflow', transitions: { ok: 'review', fail: 'failed' } },
      { id: 'review', kind: 'agent', writeAccess: 'read-only', role: 'review', transitions: { ok: 'security-review', findings: 'security-review' } },
      { id: 'security-review', kind: 'agent', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate', findings: 'fix' } },
      { id: 'fix', kind: 'agent', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck', fail: 'failed' } },
      { id: 'recheck', kind: 'agent', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate', findings: 'failed' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
    ...overrides,
  };
}

function readOnlyTriageTemplate(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'triage-proposals',
    name: 'Read-only triage',
    description: 'Analyze backlog and emit local proposals only.',
    entry: 'list',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', scriptId: 'proposals-list', transitions: { ok: 'triage', fail: 'failed' } },
      { id: 'triage', kind: 'agent', writeAccess: 'read-only', role: 'triage', skill: 'backlog', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
    ...overrides,
  };
}

test('flow: flow-template.schema.json aligns with core/flow.mts constants and every STATIC_SCRIPTS target exists', () => {
  const schema = JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'));
  assert.equal(schema.properties.schemaVersion.const, 1);
  assert.deepEqual(schema.$defs.staticScriptId.enum, [...STATIC_SCRIPT_IDS]);
  assert.equal(schema.$defs.partialGate.properties.review.minimum, FLOW_RANGES.review[0]);
  assert.equal(schema.$defs.partialGate.properties.review.maximum, FLOW_RANGES.review[1]);
  assert.equal(schema.$defs.partialGate.properties.fixRounds.minimum, FLOW_RANGES.fixRounds[0]);
  assert.equal(schema.$defs.partialGate.properties.fixRounds.maximum, FLOW_RANGES.fixRounds[1]);
  assert.equal(schema.properties.followUps.minimum, FLOW_RANGES.followUps[0]);
  assert.equal(schema.properties.followUps.maximum, FLOW_RANGES.followUps[1]);
  for (const id of STATIC_SCRIPT_IDS) {
    const desc = resolveStaticScript(id);
    assert.equal(desc, STATIC_SCRIPTS[id]);
    const target = join(PLUGIN_ROOT, desc.scriptPath);
    const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      assert.equal(fstatSync(fd).isFile(), true);
    } finally {
      closeSync(fd);
    }
  }
});

test('flow: validates canonical templates, enforces static script allowlist, writeAccess, deferred-key bans and step transitions', () => {
  const def = validateFlowTemplate(canonicalDefaultTemplate(), { layer: 'builtin' });
  assert.equal(def.id, 'builtin/default');

  const ro = validateFlowTemplate(readOnlyTriageTemplate(), { layer: 'user' });
  assert.equal(ro.entry, 'list');

  // Step transition evaluation and terminal refusal.
  const reviewStep = nextStep(def, 'build', 'ok');
  assert.equal(reviewStep.id, 'review');
  assert.throws(() => nextStep(def, 'build', 'approved'), FlowValidationError);
  assert.throws(() => nextStep(def, 'done', 'ok'), FlowValidationError);

  // Code-enforced writeAccess guard.
  assertStepWriteAccess(def.steps[0], 'workspace');
  assertStepWriteAccess(reviewStep, 'read-only');
  assert.throws(() => assertStepWriteAccess(reviewStep, 'workspace'), FlowAccessError);

  // Deferred runner/session/sandbox keys rejected on every step kind.
  for (const forbiddenKey of ['runner', 'session', 'sandbox']) {
    const badAgent = canonicalDefaultTemplate();
    badAgent.steps[0] = { ...badAgent.steps[0], [forbiddenKey]: 'host' };
    assert.throws(() => validateFlowTemplate(badAgent, { layer: 'builtin' }), FlowValidationError);

    const badScript = readOnlyTriageTemplate();
    badScript.steps[0] = { ...badScript.steps[0], [forbiddenKey]: 'host' };
    assert.throws(() => validateFlowTemplate(badScript, { layer: 'user' }), FlowValidationError);
  }

  // Unknown static scriptId rejected.
  const badScriptId = readOnlyTriageTemplate();
  badScriptId.steps[0] = { ...badScriptId.steps[0], scriptId: 'rm-rf' };
  assert.throws(() => validateFlowTemplate(badScriptId, { layer: 'user' }), FlowValidationError);

  // Static script requesting writeAccess=workspace when maxWriteAccess is read-only rejected.
  const escalatedScript = readOnlyTriageTemplate();
  escalatedScript.steps[0] = { ...escalatedScript.steps[0], writeAccess: 'workspace' };
  assert.throws(() => validateFlowTemplate(escalatedScript, { layer: 'user' }), FlowValidationError);

  // Gate or terminal step with writeAccess=workspace rejected.
  const badGate = canonicalDefaultTemplate();
  badGate.steps[5] = { ...badGate.steps[5], writeAccess: 'workspace' };
  assert.throws(() => validateFlowTemplate(badGate, { layer: 'builtin' }), FlowValidationError);

  const badTerm = canonicalDefaultTemplate();
  badTerm.steps[6] = { ...badTerm.steps[6], writeAccess: 'workspace' };
  assert.throws(() => validateFlowTemplate(badTerm, { layer: 'builtin' }), FlowValidationError);

  // Dangling transition, unreachable step, and dead-end loop rejected.
  const dangling = readOnlyTriageTemplate();
  dangling.steps[0] = { ...dangling.steps[0], transitions: { ok: 'missing-step' } };
  assert.throws(() => validateFlowTemplate(dangling, { layer: 'user' }), FlowValidationError);

  const unreachable = readOnlyTriageTemplate();
  unreachable.steps.push({ id: 'orphan', kind: 'terminal', writeAccess: 'read-only', outcome: 'stopped' });
  assert.throws(() => validateFlowTemplate(unreachable, { layer: 'user' }), FlowValidationError);

  const deadEnd = readOnlyTriageTemplate();
  deadEnd.steps[1] = { ...deadEnd.steps[1], transitions: { ok: 'list', fail: 'list' } };
  assert.throws(() => validateFlowTemplate(deadEnd, { layer: 'user' }), FlowValidationError);
});

test('flow: 0010 post-write dominance rejects review, securityReview, recheck, gate, entry->fix, empty-diff fix and tighter-floor bypasses', () => {
  // 1. Direct build -> done bypasses review, securityReview and gate.
  assert.throws(() => validateFlowTemplate({
    schemaVersion: 1,
    id: 'bypass-all',
    name: 'Bypass',
    description: 'Bypasses review and gate',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
    ],
  }), FlowValidationError);

  // 2. entry -> fix -> recheck -> gate -> done bypasses initial review.
  assert.throws(() => validateFlowTemplate({
    schemaVersion: 1,
    id: 'entry-fix-bypass',
    name: 'Entry fix bypass',
    description: 'Starts directly on fix',
    entry: 'fix',
    steps: [
      { id: 'fix', kind: 'agent', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck' } },
      { id: 'recheck', kind: 'agent', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
    ],
  }), FlowValidationError);

  // 3. Empty-diff pre-write review bypass: init (read-only) -> review -> security-review -> fix -> recheck -> gate -> done.
  assert.throws(() => validateFlowTemplate({
    schemaVersion: 1,
    id: 'empty-diff-fix',
    name: 'Empty diff fix',
    description: 'Runs review before any write',
    entry: 'init',
    steps: [
      { id: 'init', kind: 'script', writeAccess: 'read-only', scriptId: 'risk-classes', transitions: { ok: 'review' } },
      { id: 'review', kind: 'agent', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec' } },
      { id: 'sec', kind: 'agent', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix' } },
      { id: 'fix', kind: 'agent', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck' } },
      { id: 'recheck', kind: 'agent', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
    ],
  }), FlowValidationError);

  // 4. fix -> gate -> done skips recheck.
  const skipRecheck = canonicalDefaultTemplate({ id: 'skip-recheck' });
  skipRecheck.steps[3] = { ...skipRecheck.steps[3], transitions: { ok: 'gate', fail: 'failed' } };
  // Drop now-unreachable recheck step.
  skipRecheck.steps = skipRecheck.steps.filter((s) => s.id !== 'recheck');
  assert.throws(() => validateFlowTemplate(skipRecheck, { layer: 'user' }), FlowValidationError);

  // 5. Missing securityReview fails at critical (and default all-risks check) but passes when validated strictly for routine with default FLOW.
  const routineOnly = {
    schemaVersion: 1,
    id: 'routine-flow',
    name: 'Routine flow',
    description: 'Routine review and gate only.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review' } },
      { id: 'review', kind: 'agent', writeAccess: 'read-only', role: 'review', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
    ],
  };
  assert.throws(() => validateFlowTemplate(routineOnly, { risk: 'critical' }), FlowValidationError);
  const validRoutine = validateFlowTemplate(routineOnly, { risk: 'routine' });
  assert.equal(validRoutine.id, 'routine-flow');

  // 6. Tighter user baseFloor (routine.securityReview = true) rejects routineOnly even when template omits gates.
  const tighterFloor = {
    followUps: FLOW.followUps,
    gates: {
      ...FLOW.gates,
      routine: { ...FLOW.gates.routine, securityReview: true },
    },
  };
  assert.throws(() => verifyWriteDominance(validRoutine, { risk: 'routine', baseFloor: tighterFloor }), FlowValidationError);
  assert.throws(() => validateFlowTemplate(routineOnly, { risk: 'routine', layer: 'project', baseFloor: tighterFloor }), FlowValidationError);

  // 7. Tighten-only automatically runs on layer: 'project': rejects looser gates, higher followUps, builtin/ prefix, and watcher scripts/args.
  const looseProject = canonicalDefaultTemplate({
    id: 'project-loose',
    gates: { critical: { securityReview: false } },
  });
  assert.throws(() => validateFlowTemplate(looseProject, { layer: 'project' }), FlowValidationError);

  const highFollowUps = canonicalDefaultTemplate({ id: 'project-followups', followUps: FLOW.followUps + 1 });
  assert.throws(() => validateFlowTemplate(highFollowUps, { layer: 'project' }), FlowValidationError);

  const builtinInProject = canonicalDefaultTemplate({ id: 'builtin/override' });
  assert.throws(() => validateFlowTemplate(builtinInProject, { layer: 'project' }), FlowValidationError);

  const unsafeWatcherScript = readOnlyTriageTemplate({
    id: 'project-watcher',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', scriptId: 'stale-check', transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
  });
  assert.throws(() => verifyTightenOnly(validateFlowTemplate(unsafeWatcherScript, { layer: 'project' }), FLOW, { layer: 'project', watcherContext: true }), FlowValidationError);

  const argsAtWatcher = readOnlyTriageTemplate({
    id: 'project-watcher-args',
    steps: [
      { id: 'list', kind: 'script', writeAccess: 'read-only', scriptId: 'proposals-list', args: ['--status', 'all'], transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
    ],
  });
  assert.throws(() => validateFlowTemplate(argsAtWatcher, { layer: 'project', watcherContext: true }), FlowValidationError);
});

test('flow: previewFlowTemplate and saveFlowTemplate enforce key-order-invariant planHash, atomic CAS, corrupt-target refusal, umask 0002 project dirs and symlink containment', (t) => {
  const root = makeDir(t);
  const projectRoot = join(root, 'repo');
  const flowsDir = join(projectRoot, '.cedarloom', 'flows');
  mkdirSync(flowsDir, { recursive: true, mode: 0o775 });
  // Simulate Linux umask 0002 group-writable project checkout directory.
  chmodSync(projectRoot, 0o775);
  chmodSync(flowsDir, 0o775);

  const target = join(flowsDir, 'triage-proposals.flow.json');
  const tplA = readOnlyTriageTemplate();
  // Same template with reversed property insertion order must yield identical planHash.
  const tplAReordered = {
    steps: tplA.steps,
    entry: tplA.entry,
    description: tplA.description,
    name: tplA.name,
    id: tplA.id,
    schemaVersion: tplA.schemaVersion,
  };
  assert.equal(planHashOf(validateFlowTemplate(tplA)), planHashOf(validateFlowTemplate(tplAReordered)));

  // Preview on absent file writes nothing.
  const prev1 = previewFlowTemplate(tplA, { file: target, rootDir: projectRoot, layer: 'project' });
  assert.equal(prev1.previousPlanHash, null);
  assert.equal(prev1.changed, true);
  assert.deepEqual(prev1.stepsAdded, ['list', 'triage', 'done', 'failed']);
  assert.throws(() => loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' }), FlowValidationError);

  // Stale non-null expectedPlanHash on new file is rejected.
  assert.throws(
    () => saveFlowTemplate(target, tplA, { expectedPlanHash: '0'.repeat(64), rootDir: projectRoot, layer: 'project' }),
    FlowPlanHashMismatchError,
  );

  // Saving builtin/* template is refused.
  assert.throws(
    () => saveFlowTemplate(join(flowsDir, 'default.flow.json'), canonicalDefaultTemplate(), { expectedPlanHash: null, rootDir: projectRoot, layer: 'user' }),
    FlowValidationError,
  );

  // Initial save with expectedPlanHash: null succeeds and round-trips via loadFlowTemplate.
  const saved1 = saveFlowTemplate(target, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' });
  assert.equal(saved1.previousPlanHash, null);
  assert.equal(saved1.planHash, prev1.nextPlanHash);
  const loaded = loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' });
  assert.equal(loaded.planHash, saved1.planHash);

  // Update with stale expectedPlanHash (null or wrong hash) fails closed without modifying target.
  const tplB = readOnlyTriageTemplate({ description: 'Updated triage description' });
  assert.throws(
    () => saveFlowTemplate(target, tplB, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }),
    FlowPlanHashMismatchError,
  );
  assert.equal(loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' }).planHash, saved1.planHash);

  // Matching expectedPlanHash updates atomically.
  const prev2 = previewFlowTemplate(tplB, { file: target, rootDir: projectRoot, layer: 'project' });
  assert.equal(prev2.previousPlanHash, saved1.planHash);
  assert.equal(prev2.changed, true);
  const saved2 = saveFlowTemplate(target, tplB, { expectedPlanHash: saved1.planHash, rootDir: projectRoot, layer: 'project' });
  assert.equal(saved2.planHash, prev2.nextPlanHash);
  assert.equal(loadFlowTemplate(target, { rootDir: projectRoot, layer: 'project' }).template.description, 'Updated triage description');

  // Corrupt existing target fails closed (never treated as missing/null).
  const corruptFile = join(flowsDir, 'corrupt.flow.json');
  writeFileSync(corruptFile, '{not-json');
  assert.throws(
    () => saveFlowTemplate(corruptFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }),
    FlowValidationError,
  );

  // Symlinked target file and symlinked parent directory (with and without rootDir) are refused.
  const outside = join(root, 'outside');
  mkdirSync(outside, { recursive: true, mode: 0o700 });
  const outsideFile = join(outside, 'target.flow.json');
  writeFileSync(outsideFile, JSON.stringify(tplA));
  const symFile = join(flowsDir, 'sym.flow.json');
  symlinkSync(outsideFile, symFile);
  assert.throws(() => loadFlowTemplate(symFile, { rootDir: projectRoot, layer: 'project' }));
  assert.throws(() => saveFlowTemplate(symFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }));

  const symDir = join(root, 'sym-flows');
  symlinkSync(outside, symDir);
  assert.throws(() => saveFlowTemplate(join(symDir, 'x.flow.json'), tplA, { expectedPlanHash: null, layer: 'user' }));

  // Path escape outside rootDir is refused.
  assert.throws(() => saveFlowTemplate(outsideFile, tplA, { expectedPlanHash: null, rootDir: projectRoot, layer: 'project' }));
});
