import { expect, it } from 'vitest';
import { changeIn, stepAt } from './flow-branches.ts';
import { type FlowTemplate, updateStep } from './flow-draft.ts';
import type { FlowStep } from './flow-step.ts';
const DONE: FlowStep = { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' };

const PARALLEL_STEPS: FlowStep[] = [
  {
    id: 'par',
    kind: 'parallel',
    writeAccess: 'read-only',
    branches: [
      { id: 'lint', entry: 'l', steps: [{ id: 'l', kind: 'script', writeAccess: 'read-only' }] },
      {
        id: 'test',
        entry: 't1',
        steps: [
          { id: 't1', kind: 'script', writeAccess: 'read-only' },
          { id: 't2', kind: 'script', writeAccess: 'read-only' },
        ],
      },
    ],
    transitions: { ok: 'fan', fail: 'done' },
  },
  {
    id: 'fan',
    kind: 'fanOut',
    writeAccess: 'read-only',
    targets: [
      { agent: 'claude', model: 'opus', effort: 'high' },
      { agent: 'codex', model: 'gpt-5' },
    ],
    transitions: { ok: 'combine' },
  },
  {
    id: 'combine',
    kind: 'merge',
    writeAccess: 'read-only',
    from: 'fan',
    strategy: 'dedupe',
    transitions: { ok: 'done', findings: 'par' },
  },
  DONE,
];

it('flows branches: an edit of a step in a branch changes that branch alone, and the parallel step writes when it does', () => {
  const template: FlowTemplate = {
    schemaVersion: 1,
    id: 'custom',
    name: 'Custom',
    description: '',
    entry: 'par',
    steps: PARALLEL_STEPS,
  };
  const found = stepAt(template, 'par/test/t2');
  expect([found?.step.id, found?.scope, found?.template.entry]).toEqual(['t2', 'par/test/', 't1']);
  expect(stepAt(template, 'par/lint/t2')).toBeUndefined();
  const next = changeIn(template, 'par/test/', (inside) => updateStep(inside, 't2', { writeAccess: 'workspace' }));
  expect(next.steps[0]).toMatchObject({
    writeAccess: 'workspace',
    branches: [{ steps: [{ writeAccess: 'read-only' }] }, { steps: [{ id: 't1' }, { writeAccess: 'workspace' }] }],
  });
  expect(next.steps.slice(1)).toEqual(PARALLEL_STEPS.slice(1));
  expect(changeIn(template, 'par/test/', (inside) => inside)).toBe(template);
});
