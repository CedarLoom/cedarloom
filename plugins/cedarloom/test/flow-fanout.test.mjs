import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FlowValidationError } from '../core/flow.mts';
import { executeFlow, WorkerLimiter } from '../core/flow-exec.mts';

function multiVendorReviewTemplate() {
  return {
    schemaVersion: 1,
    id: 'multi-vendor-review',
    name: 'Multi-vendor review flow',
    description: 'Builds once, fans out review across Claude, Codex and Antigravity, merges findings, fixes and gates.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review-fanout', fail: 'failed' } },
      {
        id: 'review-fanout',
        kind: 'fanOut',
        writeAccess: 'read-only',
        role: 'review',
        targets: [
          { agent: 'claude', model: 'opus', effort: 'high' },
          { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
          { agent: 'antigravity', model: 'gemini-4-neon-high' },
        ],
        transitions: { ok: 'review-merge', fail: 'failed' },
      },
      {
        id: 'review-merge',
        kind: 'merge',
        writeAccess: 'read-only',
        role: 'review',
        from: 'review-fanout',
        strategy: 'combine',
        transitions: { ok: 'sec-review', findings: 'sec-review', fail: 'failed' },
      },
      { id: 'sec-review', kind: 'agent', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate', findings: 'fix' } },
      { id: 'fix', kind: 'agent', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck', fail: 'failed' } },
      { id: 'recheck', kind: 'agent', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate', findings: 'failed' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
}

function fanOutPickBuildTemplate() {
  return {
    schemaVersion: 1,
    id: 'fanout-pick-build',
    name: 'Fan-out pick build',
    description: 'Runs two builders in isolated workspaces, picks the winner, then reviews and gates.',
    entry: 'build-fanout',
    steps: [
      {
        id: 'build-fanout',
        kind: 'fanOut',
        writeAccess: 'workspace',
        role: 'build',
        targets: [
          { agent: 'claude', model: 'opus', effort: 'high' },
          { agent: 'antigravity', model: 'gemini-4-neon-high' },
        ],
        transitions: { ok: 'pick-winner', fail: 'failed' },
      },
      {
        id: 'pick-winner',
        kind: 'merge',
        writeAccess: 'workspace',
        from: 'build-fanout',
        strategy: 'pick',
        transitions: { ok: 'review', fail: 'failed' },
      },
      { id: 'review', kind: 'agent', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec-review' } },
      { id: 'sec-review', kind: 'agent', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
}

test('flow-fanout: runs each agent/model target in its own isolated workspace and merge combines every result', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-fanout-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const seenWorkspaces = [];
  const mergedFindings = [];

  const result = await executeFlow(multiVendorReviewTemplate(), {
    maxWorkers: 3,
    workspaceRoot: root,
    async runStep({ step }) {
      if (step.id === 'sec-review') return { outcome: 'findings', output: ['sec-1'] };
      return { outcome: 'ok', output: step.id };
    },
    async runFanOutTarget({ target, index, workspace }) {
      seenWorkspaces.push(workspace);
      // Write a target-specific marker file inside its workspace to verify true isolation.
      writeFileSync(join(workspace, 'marker.txt'), `${target.agent}:${target.model}:${index}`);
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(readFileSync(join(workspace, 'marker.txt'), 'utf8'), `${target.agent}:${target.model}:${index}`);
      return {
        outcome: index === 1 ? 'findings' : 'ok',
        output: { reviewer: `${target.agent}/${target.model}`, findings: index === 1 ? ['I1: race'] : [] },
      };
    },
    async runMerge({ strategy, results }) {
      assert.equal(strategy, 'combine');
      assert.equal(results.length, 3);
      assert.deepEqual(
        results.map((r) => [r.agent, r.model, r.effort ?? null, r.status]),
        [
          ['claude', 'opus', 'high', 'ok'],
          ['codex', 'gpt-6.3-astra', 'high', 'ok'],
          ['antigravity', 'gemini-4-neon-high', null, 'ok'],
        ],
      );
      // Every target workspace is still readable during merge and distinct.
      assert.equal(new Set(results.map((r) => r.workspace)).size, 3);
      for (const r of results) {
        assert.equal(readFileSync(join(r.workspace, 'marker.txt'), 'utf8'), `${r.agent}:${r.model}:${r.index}`);
        mergedFindings.push(...r.output.findings);
      }
      return { outcome: mergedFindings.length > 0 ? 'findings' : 'ok', output: { combined: mergedFindings } };
    },
  });

  assert.equal(result.terminalOutcome, 'done');
  assert.deepEqual(result.stepsExecuted, ['build', 'review-fanout', 'review-merge', 'sec-review', 'fix', 'recheck', 'gate', 'done']);
  assert.deepEqual(mergedFindings, ['I1: race']);
  assert.equal(result.limiter.peakActive, 3);
  assert.equal(result.limiter.inFlight, 0);
  // Auto-created workspaces are cleaned up once executeFlow completes.
  for (const ws of seenWorkspaces) {
    assert.equal(existsSync(ws), false);
  }
});

test('flow-fanout: merge strategy pick selects one target workspace result and rejects out-of-range selectedIndex', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-fanout-pick-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const limiter = new WorkerLimiter(2);
  const result = await executeFlow(fanOutPickBuildTemplate(), {
    limiter,
    workspaceRoot: root,
    async runStep() {
      return { outcome: 'ok' };
    },
    async runFanOutTarget({ target, index, workspace }) {
      writeFileSync(join(workspace, 'patch.txt'), `patch-from-${target.agent}`);
      return { outcome: 'ok', output: { score: index === 0 ? 7 : 9, agent: target.agent } };
    },
    async runMerge({ strategy, results }) {
      assert.equal(strategy, 'pick');
      assert.equal(results.length, 2);
      const best = results[1];
      assert.equal(readFileSync(join(best.workspace, 'patch.txt'), 'utf8'), 'patch-from-antigravity');
      return { outcome: 'ok', selectedIndex: 1, output: { winner: best.agent, model: best.model } };
    },
  });

  assert.equal(result.terminalOutcome, 'done');
  assert.deepEqual(result.outputs.get('pick-winner'), { winner: 'antigravity', model: 'gemini-4-neon-high' });
  const mergeTrace = result.trace.find((tr) => tr.stepId === 'pick-winner');
  assert.equal(mergeTrace.selectedIndex, 1);
  assert.equal(limiter.peakActive, 2);

  // Out-of-range selectedIndex fails closed.
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      workspaceRoot: root,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok', output: {} };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 5 };
      },
    }),
    FlowValidationError,
  );
});

test('flow-fanout: handles partial failure, fails when all targets fail, enforces worker limits and rejects shared workspaces', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-fanout-err-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // Partial failure: 1 of 3 targets throws (e.g., vendor usage limit), remaining 2 succeed and merge sees all 3 results.
  const limiter = new WorkerLimiter(2);
  const partial = await executeFlow(multiVendorReviewTemplate(), {
    limiter,
    workspaceRoot: root,
    async runStep() {
      return { outcome: 'ok' };
    },
    async runFanOutTarget({ target }) {
      await new Promise((r) => setTimeout(r, 15));
      if (target.agent === 'codex') throw new Error('codex usage limit');
      return { outcome: 'ok', output: `${target.agent}-clean` };
    },
    async runMerge({ results }) {
      assert.equal(results.length, 3);
      assert.equal(results[0].status, 'ok');
      assert.equal(results[1].status, 'fail');
      assert.equal(results[1].error, 'codex usage limit');
      assert.equal(results[2].status, 'ok');
      return { outcome: 'ok', output: 'merged-2-of-3' };
    },
  });
  assert.equal(partial.terminalOutcome, 'done');
  assert.equal(limiter.peakActive, 2);

  // All targets fail: routes to fail without invoking merge.
  let mergeCalled = false;
  const allFailed = await executeFlow(multiVendorReviewTemplate(), {
    workspaceRoot: root,
    async runStep() {
      return { outcome: 'ok' };
    },
    async runFanOutTarget() {
      throw new Error('vendor down');
    },
    async runMerge() {
      mergeCalled = true;
      return { outcome: 'ok' };
    },
  });
  assert.equal(mergeCalled, false);
  assert.equal(allFailed.terminalOutcome, 'failed');
  assert.deepEqual(allFailed.stepsExecuted, ['build', 'review-fanout', 'failed']);

  // Duplicate workspace returned by custom createWorkspace is refused.
  const shared = join(root, 'shared');
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: () => shared,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok' };
      },
    }),
    FlowValidationError,
  );
});
