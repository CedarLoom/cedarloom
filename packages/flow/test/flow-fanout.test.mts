import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FlowValidationError } from '@cedarloom/config/flow';
import { executeFlow } from '../src/flow-exec.mts';
import { WorkerLimiter } from '../src/worker-limiter.mts';

const deferred = () => Promise.withResolvers<void>();

function multiVendorReviewTemplate() {
  return {
    schemaVersion: 1,
    id: 'multi-vendor-review',
    name: 'Multi-vendor review flow',
    description: 'Builds once, fans out review across Claude, Codex and Antigravity, merges findings, fixes and gates.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', transitions: { ok: 'review-fanout', fail: 'failed' } },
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
        transitions: { ok: 'sec-review', findings: 'sec-findings', fail: 'failed' },
      },
      { id: 'sec-review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate', findings: 'fix' } },
      { id: 'sec-findings', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'fix', findings: 'fix' } },
      { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'recheck', fail: 'failed' } },
      { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', transitions: { ok: 'gate', findings: 'failed' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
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
      { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', transitions: { ok: 'sec-review' } },
      { id: 'sec-review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', transitions: { ok: 'gate' } },
      { id: 'gate', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };
}

test('flow-fanout: runs each agent/model target in its own isolated workspace and merge combines every result', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-fanout-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const seenWorkspaces: string[] = [];
  const mergedFindings: string[] = [];
  const allThreeIn = deferred();
  const markers = ['marker-claude-opus', 'marker-codex-astra', 'marker-antigravity-neon'];

  const result = await executeFlow(multiVendorReviewTemplate(), {
    maxWorkers: 3,
    workspaceRoot: root,
    async runStep({ step }) {
      if (step.id === 'sec-review') return { outcome: 'findings', output: ['sec-1'] };
      return { outcome: 'ok', output: step.id };
    },
    async runFanOutTarget({ target, index, workspace }) {
      seenWorkspaces.push(workspace);
      writeFileSync(join(workspace, 'marker.txt'), markers[index]!);
      if (seenWorkspaces.length === 3) allThreeIn.resolve();
      await allThreeIn.promise;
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
      assert.equal(new Set(results.map((r) => r.workspace)).size, 3);
      assert.deepEqual(
        results.map((r) => readFileSync(join(r.workspace, 'marker.txt'), 'utf8')),
        ['marker-claude-opus', 'marker-codex-astra', 'marker-antigravity-neon'],
      );
      for (const r of results) mergedFindings.push(...(r.output as { findings: string[] }).findings);
      return { outcome: mergedFindings.length > 0 ? 'findings' : 'ok', output: { combined: mergedFindings } };
    },
  });

  assert.equal(result.terminalOutcome, 'done');
  assert.deepEqual(result.stepsExecuted, ['build', 'review-fanout', 'review-merge', 'sec-findings', 'fix', 'recheck', 'gate', 'done']);
  assert.deepEqual(mergedFindings, ['I1: race']);
  assert.equal(result.limiter.peakActive, 3);
  assert.equal(result.limiter.inFlight, 0);
  for (const ws of seenWorkspaces) {
    assert.equal(existsSync(ws), false);
  }

  // combine merge rejects a stray selectedIndex.
  await assert.rejects(
    () => executeFlow(multiVendorReviewTemplate(), {
      workspaceRoot: root,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );
});

test('flow-fanout: pick merge requires a valid successful selectedIndex and rejects missing, failed, or out-of-range picks', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-fanout-pick-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const limiter = new WorkerLimiter(2);
  const result = await executeFlow(fanOutPickBuildTemplate(), {
    limiter,
    workspaceRoot: root,
    async runStep() {
      return { outcome: 'ok' };
    },
    async runFanOutTarget({ index, workspace }) {
      writeFileSync(join(workspace, 'patch.txt'), index === 0 ? 'patch-from-claude' : 'patch-from-antigravity');
      return { outcome: 'ok', output: { score: index === 0 ? 7 : 9 } };
    },
    async runMerge({ strategy, results }) {
      assert.equal(strategy, 'pick');
      assert.equal(results.length, 2);
      assert.equal(readFileSync(join(results[1]!.workspace, 'patch.txt'), 'utf8'), 'patch-from-antigravity');
      return { outcome: 'ok', selectedIndex: 1, output: { winner: results[1]!.agent, model: results[1]!.model } };
    },
  });

  assert.equal(result.terminalOutcome, 'done');
  assert.deepEqual(result.outputs.get('pick-winner'), { winner: 'antigravity', model: 'gemini-4-neon-high' });
  assert.equal(result.trace.find((tr) => tr.stepId === 'pick-winner')?.selectedIndex, 1);
  assert.equal(limiter.peakActive, 2);

  // Missing selectedIndex on successful pick fails closed.
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      workspaceRoot: root,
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

  // Out-of-range selectedIndex fails closed.
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      workspaceRoot: root,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 5 };
      },
    }),
    FlowValidationError,
  );

  // Selecting a failed target on successful pick fails closed.
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      workspaceRoot: root,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget({ index }) {
        return { outcome: index === 0 ? 'fail' : 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );

  // pick.retry transitions to fallback cleanly without requiring a selectedIndex.
  const picks = fanOutPickBuildTemplate();
  const retryPick = { ...picks, steps: picks.steps.map((s, i) => (i === 1 ? { ...s, transitions: { ok: 'review', retry: 'failed', fail: 'failed' } } : s)) };
  const retryRes = await executeFlow(retryPick, {
    workspaceRoot: root,
    async runStep() {
      return { outcome: 'ok' };
    },
    async runFanOutTarget() {
      return { outcome: 'ok' };
    },
    async runMerge() {
      return { outcome: 'retry', output: 'no winner yet' };
    },
  });
  assert.equal(retryRes.terminalOutcome, 'failed');
  assert.deepEqual(retryRes.stepsExecuted, ['build-fanout', 'pick-winner', 'failed']);
});

test('flow-fanout: handles partial/total/negative outcomes, fails closed on validation errors, and rejects aliased or overlapping workspaces', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-fanout-err-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // Partial failure with deterministic 2-worker limiter: 1 of 3 targets throws, remaining 2 succeed and merge sees all 3.
  const limiter = new WorkerLimiter(2);
  const twoStarted = deferred();
  let started = 0;
  const partial = await executeFlow(multiVendorReviewTemplate(), {
    limiter,
    workspaceRoot: root,
    async runStep() {
      return { outcome: 'ok' };
    },
    async runFanOutTarget({ target }) {
      started++;
      if (started === 2) twoStarted.resolve();
      if (started <= 2) await twoStarted.promise;
      if (target.agent === 'codex') throw new Error('codex usage limit');
      return { outcome: 'ok', output: `${target.agent}-clean` };
    },
    async runMerge({ results }) {
      assert.equal(results.length, 3);
      assert.equal(results[0]?.status, 'ok');
      assert.equal(results[1]?.status, 'fail');
      assert.equal(results[1]?.error, 'codex usage limit');
      assert.equal(results[2]?.status, 'ok');
      return { outcome: 'ok', output: 'merged-2-of-3' };
    },
  });
  assert.equal(partial.terminalOutcome, 'done');
  assert.equal(limiter.peakActive, 2);

  // All targets returning negative outcomes (rejected / escalated / retry) produce aggregate fail without invoking merge.
  for (const negOutcome of ['rejected', 'escalated', 'retry'] as const) {
    let mergeCalled = false;
    const negRes = await executeFlow(multiVendorReviewTemplate(), {
      workspaceRoot: root,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: negOutcome };
      },
      async runMerge() {
        mergeCalled = true;
        return { outcome: 'ok' };
      },
    });
    assert.equal(mergeCalled, false, negOutcome);
    assert.equal(negRes.terminalOutcome, 'failed', negOutcome);
    assert.deepEqual(negRes.stepsExecuted, ['build', 'review-fanout', 'failed'], negOutcome);
  }

  // Invalid target outcome fails closed with FlowValidationError rather than collapsing into partial failure.
  await assert.rejects(
    () => executeFlow(multiVendorReviewTemplate(), {
      workspaceRoot: root,
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget({ index }) {
        return { outcome: index === 0 ? ('NOT_VALID' as never) : 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok' };
      },
    }),
    FlowValidationError,
  );

  // Symlink-aliased custom workspace is refused and cleanupWorkspace is called at most once for the unique first path.
  const realWs = join(root, 'ws-real');
  const symWs = join(root, 'ws-sym');
  mkdirSync(realWs, { recursive: true });
  symlinkSync(realWs, symWs);
  const cleaned: string[] = [];
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: (_step, _target, index) => (index === 0 ? realWs : symWs),
      cleanupWorkspace: (ws) => { cleaned.push(ws); },
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );
  assert.deepEqual(cleaned, [realWs]);

  // Nested/overlapping custom workspaces (parent and child) are refused.
  const nestedWs = join(realWs, 'child');
  mkdirSync(nestedWs, { recursive: true });
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: (_step, _target, index) => (index === 0 ? realWs : nestedWs),
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );

  // Dangling symlink pointing to another target's not-yet-created workspace is refused.
  const missingTarget = join(root, 'not-created-yet');
  const danglingSym = join(root, 'dangling-ws');
  symlinkSync(missingTarget, danglingSym);
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: (_step, _target, index) => (index === 0 ? missingTarget : danglingSym),
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );

  // Case-variant and Unicode-equivalent aliases on macOS (and case variants on Windows) are refused and cleaned at most once.
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const lowerWs = join(root, 'case-ws');
    const upperWs = join(root, 'CASE-WS');
    mkdirSync(lowerWs, { recursive: true });
    const caseCleaned: string[] = [];
    await assert.rejects(
      () => executeFlow(fanOutPickBuildTemplate(), {
        createWorkspace: (_step, _target, index) => (index === 0 ? lowerWs : upperWs),
        cleanupWorkspace: (ws) => { caseCleaned.push(ws); },
        async runStep() {
          return { outcome: 'ok' };
        },
        async runFanOutTarget() {
          return { outcome: 'ok' };
        },
        async runMerge() {
          return { outcome: 'ok', selectedIndex: 0 };
        },
      }),
      FlowValidationError,
    );
    assert.deepEqual(caseCleaned, [lowerWs]);
  }
  // A composed and a decomposed accent, and an s and a long s.
  if (process.platform === 'darwin') for (const [ws, aliasWs] of ([['caf\u00e9', 'cafe\u0301'], ['tasks', 'ta\u017Fks']] as const).map(([a, b]) => [join(root, a), join(root, b)] as const)) {
    const uniCleaned: string[] = [];
    await assert.rejects(
      () => executeFlow(fanOutPickBuildTemplate(), {
        createWorkspace: (_step, _target, index) => (index === 0 ? ws : aliasWs),
        cleanupWorkspace: (ws) => { uniCleaned.push(ws); },
        async runStep() {
          return { outcome: 'ok' };
        },
        async runFanOutTarget() {
          return { outcome: 'ok' };
        },
        async runMerge() {
          return { outcome: 'ok', selectedIndex: 0 };
        },
      }),
      FlowValidationError,
    );
    assert.deepEqual(uniCleaned, [ws]);
  }

  // Relative dangling symlink inside a symlinked directory resolves against real parent directory.
  const realInner = join(root, 'real', 'inner');
  const aliasParent = join(root, 'alias');
  mkdirSync(realInner, { recursive: true });
  mkdirSync(aliasParent, { recursive: true });
  symlinkSync(realInner, join(aliasParent, 'sub'));
  symlinkSync('../rel-target', join(realInner, 'link'));
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: (_step, _target, index) => (index === 0 ? join(root, 'real', 'rel-target') : join(aliasParent, 'sub', 'link')),
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );

  // Relative symlink target with `..` after a symlink hop (hop -> real/inner, link -> hop/../new) resolves in POSIX order.
  symlinkSync(realInner, join(root, 'hop'));
  symlinkSync('hop/../hop-target', join(root, 'hop-link'));
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: (_step, _target, index) => (index === 0 ? join(root, 'real', 'hop-target') : join(root, 'hop-link')),
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );

  // Ancestor symlink cycle (ELOOP) fails closed with FlowValidationError.
  const loopLink = join(root, 'loop');
  symlinkSync(loopLink, loopLink);
  await assert.rejects(
    () => executeFlow(fanOutPickBuildTemplate(), {
      createWorkspace: (_step, _target, index) => (index === 0 ? join(root, 'distinct-ok') : join(loopLink, 'child')),
      async runStep() {
        return { outcome: 'ok' };
      },
      async runFanOutTarget() {
        return { outcome: 'ok' };
      },
      async runMerge() {
        return { outcome: 'ok', selectedIndex: 0 };
      },
    }),
    FlowValidationError,
  );
});
