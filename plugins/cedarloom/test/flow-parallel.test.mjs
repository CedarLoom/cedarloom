import assert from 'node:assert/strict';
import test from 'node:test';
import { executeFlow, WorkerLimiter } from '../core/flow-exec.mts';

function parallelReadOnlyTemplate(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'parallel-audit',
    name: 'Parallel audit',
    description: 'Runs two independent read-only audit branches in parallel and waits before summarizing.',
    entry: 'audit',
    steps: [
      {
        id: 'audit',
        kind: 'parallel',
        writeAccess: 'read-only',
        branches: [
          {
            id: 'alpha',
            entry: 'alpha-run',
            steps: [
              { id: 'alpha-run', kind: 'agent', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'alpha-done', fail: 'alpha-fail' } },
              { id: 'alpha-done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
              { id: 'alpha-fail', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'beta',
            entry: 'beta-run',
            steps: [
              { id: 'beta-run', kind: 'agent', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'beta-done', fail: 'beta-fail' } },
              { id: 'beta-done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
              { id: 'beta-fail', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
        ],
        transitions: { ok: 'summary', fail: 'failed' },
      },
      { id: 'summary', kind: 'agent', writeAccess: 'read-only', role: 'triage', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
    ...overrides,
  };
}

test('flow-parallel: runs branches concurrently and waits for all branches before starting the next step', async () => {
  const started = [];
  const finished = [];
  let releaseBoth;
  const bothStarted = new Promise((resolve) => {
    releaseBoth = resolve;
  });

  const result = await executeFlow(parallelReadOnlyTemplate(), {
    maxWorkers: 4,
    async runStep({ step, branchId }) {
      if (step.id === 'summary') {
        // Next step must only run after EVERY branch has finished.
        assert.deepEqual([...finished].sort(), ['alpha', 'beta']);
        return { outcome: 'ok', output: 'summarized' };
      }
      started.push(branchId);
      if (started.length === 2) releaseBoth();
      // Both branches must reach this barrier simultaneously; sequential execution would hang.
      await Promise.race([
        bothStarted,
        new Promise((_, reject) => setTimeout(() => reject(new Error('branches did not run concurrently')), 2000)),
      ]);
      finished.push(branchId);
      return { outcome: 'ok', output: `${branchId}-ok` };
    },
  });

  assert.equal(result.terminalOutcome, 'proposals-only');
  assert.deepEqual(result.stepsExecuted, ['audit', 'summary', 'done']);
  assert.equal(result.limiter.peakActive, 2);
  assert.equal(result.limiter.inFlight, 0);
  const auditTrace = result.trace.find((t) => t.stepId === 'audit');
  assert.equal(auditTrace.outcome, 'ok');
  assert.deepEqual(
    auditTrace.branches.map((b) => ({ id: b.branchId, status: b.status, terminal: b.terminalOutcome })),
    [
      { id: 'alpha', status: 'ok', terminal: 'done' },
      { id: 'beta', status: 'ok', terminal: 'done' },
    ],
  );
});

test('flow-parallel: waits for sibling branches to settle and fails the group when any branch fails or throws', async () => {
  // Case 1: branch returns fail -> terminal failed outcome.
  let betaSettled = false;
  let summaryRan = false;
  const res1 = await executeFlow(parallelReadOnlyTemplate(), {
    maxWorkers: 4,
    async runStep({ step, branchId }) {
      if (step.id === 'summary') {
        summaryRan = true;
        return { outcome: 'ok' };
      }
      if (branchId === 'alpha') return { outcome: 'fail' };
      await new Promise((r) => setTimeout(r, 30));
      betaSettled = true;
      return { outcome: 'ok' };
    },
  });

  assert.equal(betaSettled, true);
  assert.equal(summaryRan, false);
  assert.equal(res1.terminalOutcome, 'failed');
  assert.deepEqual(res1.stepsExecuted, ['audit', 'failed']);
  const branches1 = res1.trace[0].branches;
  assert.deepEqual(
    branches1.map((b) => ({ id: b.branchId, status: b.status })),
    [
      { id: 'alpha', status: 'fail' },
      { id: 'beta', status: 'ok' },
    ],
  );

  // Case 2: branch throws an exception.
  let betaSettled2 = false;
  const res2 = await executeFlow(parallelReadOnlyTemplate(), {
    maxWorkers: 4,
    async runStep({ step, branchId }) {
      if (step.id === 'summary') throw new Error('summary must not run after branch throw');
      if (branchId === 'alpha') throw new Error('alpha crashed');
      await new Promise((r) => setTimeout(r, 20));
      betaSettled2 = true;
      return { outcome: 'ok' };
    },
  });

  assert.equal(betaSettled2, true);
  assert.equal(res2.terminalOutcome, 'failed');
  assert.equal(res2.trace[0].branches[0].status, 'fail');
  assert.equal(res2.trace[0].branches[0].error, 'alpha crashed');
  assert.equal(res2.trace[0].branches[1].status, 'ok');
});

test('flow-parallel: counts every branch against WorkerLimiter and avoids deadlock on nested parallel at maxWorkers=1', async () => {
  const nested = {
    schemaVersion: 1,
    id: 'nested-parallel',
    name: 'Nested parallel',
    description: 'Three leaf branches across nested parallel groups.',
    entry: 'outer',
    steps: [
      {
        id: 'outer',
        kind: 'parallel',
        writeAccess: 'read-only',
        branches: [
          {
            id: 'left',
            entry: 'inner-left',
            steps: [
              {
                id: 'inner-left',
                kind: 'parallel',
                writeAccess: 'read-only',
                branches: [
                  {
                    id: 'l1',
                    entry: 'l1-work',
                    steps: [
                      { id: 'l1-work', kind: 'agent', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'l1-done' } },
                      { id: 'l1-done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
                    ],
                  },
                  {
                    id: 'l2',
                    entry: 'l2-work',
                    steps: [
                      { id: 'l2-work', kind: 'agent', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'l2-done' } },
                      { id: 'l2-done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
                    ],
                  },
                ],
                transitions: { ok: 'left-done', fail: 'left-fail' },
              },
              { id: 'left-done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
              { id: 'left-fail', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'right',
            entry: 'r1-work',
            steps: [
              { id: 'r1-work', kind: 'agent', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'r1-done' } },
              { id: 'r1-done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
            ],
          },
        ],
        transitions: { ok: 'done', fail: 'failed' },
      },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };

  // Cap at 1 worker: nested parallel must serialize cleanly without deadlocking and never exceed peakActive=1.
  const limiter1 = new WorkerLimiter(1);
  const res1 = await executeFlow(nested, {
    limiter: limiter1,
    async runStep() {
      await new Promise((r) => setTimeout(r, 10));
      return { outcome: 'ok' };
    },
  });
  assert.equal(res1.terminalOutcome, 'proposals-only');
  assert.equal(limiter1.peakActive, 1);
  assert.equal(limiter1.inFlight, 0);

  // Cap at 2 workers: at most 2 concurrent branches run at once across the 3 leaf branches.
  const limiter2 = new WorkerLimiter(2);
  let observedMax = 0;
  const res2 = await executeFlow(nested, {
    limiter: limiter2,
    async runStep() {
      if (limiter2.inFlight > observedMax) observedMax = limiter2.inFlight;
      await new Promise((r) => setTimeout(r, 20));
      return { outcome: 'ok' };
    },
  });
  assert.equal(res2.terminalOutcome, 'proposals-only');
  assert.equal(observedMax, 2);
  assert.equal(limiter2.peakActive, 2);
  assert.equal(limiter2.inFlight, 0);
});
