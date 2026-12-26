import assert from 'node:assert/strict';
import test from 'node:test';
import { FlowValidationError } from '@cedarloom/config/flow';
import { executeFlow } from '../src/flow-exec.mts';
import { WorkerLimiter } from '../src/worker-limiter.mts';

const deferred = () => Promise.withResolvers<void>();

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
              { id: 'alpha-run', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'alpha-done', fail: 'alpha-fail' } },
              { id: 'alpha-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'alpha-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'beta',
            entry: 'beta-run',
            steps: [
              { id: 'beta-run', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'beta-done', fail: 'beta-fail' } },
              { id: 'beta-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'beta-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
        ],
        transitions: { ok: 'summary', fail: 'failed' },
      },
      { id: 'summary', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'triage', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
    ...overrides,
  };
}

test('flow-parallel: runs branches concurrently and waits for all branches before starting the next step', async () => {
  const started = [];
  const finished: string[] = [];
  const bothStarted = deferred();

  const result = await executeFlow(parallelReadOnlyTemplate(), {
    maxWorkers: 4,
    async runStep({ step, branchId }) {
      if (step.id === 'summary') {
        assert.deepEqual([...finished].sort(), ['alpha', 'beta']);
        return { outcome: 'ok', output: 'summarized' };
      }
      started.push(branchId);
      if (started.length === 2) bothStarted.resolve();
      // Both branches must reach this barrier simultaneously; sequential execution would never resolve it.
      await bothStarted.promise;
      finished.push(branchId!);
      return { outcome: 'ok', output: `${branchId}-ok` };
    },
  });

  assert.equal(result.terminalOutcome, 'proposals-only');
  assert.deepEqual(result.stepsExecuted, ['audit', 'summary', 'done']);
  assert.equal(result.limiter.peakActive, 2);
  assert.equal(result.limiter.inFlight, 0);
  const auditTrace = result.trace.find((t) => t.stepId === 'audit');
  assert.equal(auditTrace?.outcome, 'ok');
  assert.deepEqual(
    auditTrace.branches?.map((b) => ({ id: b.branchId, status: b.status, terminal: b.terminalOutcome })),
    [
      { id: 'alpha', status: 'ok', terminal: 'done' },
      { id: 'beta', status: 'ok', terminal: 'done' },
    ],
  );
});

test('flow-parallel: waits for sibling branches to settle and fails the group when any branch fails or throws', async () => {
  // Case 1: branch returns fail -> terminal failed outcome; sibling finishes deterministically via gate.
  const alphaDone = deferred();
  const betaStarted = deferred();
  let betaSettled = false;
  let summaryRan = false;
  const run1 = executeFlow(parallelReadOnlyTemplate(), {
    maxWorkers: 4,
    async runStep({ step, branchId }) {
      if (step.id === 'summary') {
        summaryRan = true;
        return { outcome: 'ok' };
      }
      if (branchId === 'alpha') {
        await betaStarted.promise;
        alphaDone.resolve();
        return { outcome: 'fail' };
      }
      betaStarted.resolve();
      await alphaDone.promise;
      await Promise.resolve();
      betaSettled = true;
      return { outcome: 'ok' };
    },
  });
  const res1 = await run1;

  assert.equal(betaSettled, true);
  assert.equal(summaryRan, false);
  assert.equal(res1.terminalOutcome, 'failed');
  assert.deepEqual(res1.stepsExecuted, ['audit', 'failed']);
  assert.deepEqual(
    res1.trace[0]?.branches?.map((b) => ({ id: b.branchId, status: b.status })),
    [
      { id: 'alpha', status: 'fail' },
      { id: 'beta', status: 'ok' },
    ],
  );

  // Case 2: branch throws a runtime exception; sibling settles before group fails.
  const betaStarted2 = deferred();
  const releaseBeta2 = deferred();
  let betaSettled2 = false;
  const res2 = await executeFlow(parallelReadOnlyTemplate(), {
    maxWorkers: 4,
    async runStep({ step, branchId }) {
      if (step.id === 'summary') throw new Error('summary must not run after branch throw');
      if (branchId === 'alpha') {
        await betaStarted2.promise;
        releaseBeta2.resolve();
        throw new Error('alpha crashed');
      }
      betaStarted2.resolve();
      await releaseBeta2.promise;
      betaSettled2 = true;
      return { outcome: 'ok' };
    },
  });

  assert.equal(betaSettled2, true);
  assert.equal(res2.terminalOutcome, 'failed');
  assert.equal(res2.trace[0]?.branches?.[0]?.status, 'fail');
  assert.equal(res2.trace[0]?.branches?.[0]?.error, 'alpha crashed');
  assert.equal(res2.trace[0]?.branches?.[1]?.status, 'ok');

  // Case 3: FlowValidationError inside a branch (e.g. invalid handler return) fails closed instead of soft branch fail.
  await assert.rejects(
    () => executeFlow(parallelReadOnlyTemplate(), {
      maxWorkers: 4,
      async runStep({ branchId }) {
        if (branchId === 'alpha') return null as never;
        return { outcome: 'ok' };
      },
    }),
    FlowValidationError,
  );
});

test('flow-parallel: counts every branch against WorkerLimiter, avoids deadlock at maxWorkers=1, and rejects conflicting limiter/maxWorkers', async () => {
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
                      { id: 'l1-work', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'l1-done' } },
                      { id: 'l1-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
                    ],
                  },
                  {
                    id: 'l2',
                    entry: 'l2-work',
                    steps: [
                      { id: 'l2-work', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'l2-done' } },
                      { id: 'l2-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
                    ],
                  },
                ],
                transitions: { ok: 'left-done', fail: 'left-fail' },
              },
              { id: 'left-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
              { id: 'left-fail', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
            ],
          },
          {
            id: 'right',
            entry: 'r1-work',
            steps: [
              { id: 'r1-work', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'analyze', transitions: { ok: 'r1-done' } },
              { id: 'r1-done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
            ],
          },
        ],
        transitions: { ok: 'done', fail: 'failed' },
      },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  };

  // Conflicting limiter + maxWorkers options fail closed.
  await assert.rejects(
    () => executeFlow(nested, {
      limiter: new WorkerLimiter(2),
      maxWorkers: 1,
      async runStep() {
        return { outcome: 'ok' };
      },
    }),
    FlowValidationError,
  );

  // Cap at 1 worker: nested parallel serializes cleanly without deadlocking and never exceeds peakActive=1.
  const limiter1 = new WorkerLimiter(1);
  const res1 = await executeFlow(nested, {
    limiter: limiter1,
    async runStep() {
      await Promise.resolve();
      return { outcome: 'ok' };
    },
  });
  assert.equal(res1.terminalOutcome, 'proposals-only');
  assert.equal(limiter1.peakActive, 1);
  assert.equal(limiter1.inFlight, 0);

  // Cap at 2 workers: deterministic barrier verifies two distinct handlers actually overlap while the third waits for a slot.
  const limiter2 = new WorkerLimiter(2);
  const twoRunning = deferred();
  const activeHandlers = new Set();
  const completedSteps: string[] = [];
  let observedMax = 0;
  const res2 = await executeFlow(nested, {
    limiter: limiter2,
    async runStep({ step }) {
      activeHandlers.add(step.id);
      if (activeHandlers.size > observedMax) observedMax = activeHandlers.size;
      if (activeHandlers.size === 2) twoRunning.resolve();
      if (step.id === 'l1-work' || step.id === 'r1-work') {
        await twoRunning.promise;
      }
      activeHandlers.delete(step.id);
      completedSteps.push(step.id);
      return { outcome: 'ok' };
    },
  });
  assert.equal(res2.terminalOutcome, 'proposals-only');
  assert.deepEqual([...completedSteps].sort(), ['l1-work', 'l2-work', 'r1-work']);
  assert.equal(observedMax, 2);
  assert.equal(limiter2.peakActive, 2);
  assert.equal(limiter2.inFlight, 0);
});
