import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLOW } from '@cedarloom/config/flow';
import { type BatchIssue, groupBatches, sizeOfAll } from '../src/batch.mts';

const batch = { ...FLOW.batch, enabled: true };
const issue = (number: number, files: string[], extra: Partial<BatchIssue> = {}): BatchIssue => ({ number, labels: [], milestone: null, files, risk: 'medium', blockers: [], ...extra });
const plan = (issues: BatchIssue[], over: Partial<typeof batch> = {}, solo: number[] = []) => groupBatches(issues, { ...batch, ...over }, new Set(solo)).map((b) => b.issues);

test('batch group: a batch label groups first, then a milestone, then the area the named files share', () => {
  const issues = [
    issue(1, ['docs/a.md'], { labels: ['cl:batch:docs'] }),
    issue(2, ['plugins/x/y.mts'], { labels: ['CL:Batch:Docs'] }),
    issue(3, ['app/a.ts'], { milestone: 'v2' }),
    issue(4, ['plugins/z.mts'], { milestone: 'v2' }),
    issue(5, ['site/src/a.ts']),
    issue(6, ['site/src/b.ts']),
    issue(7, ['cli/src/a.mts']),
  ];
  assert.deepEqual(plan(issues), [[1, 2], [3, 4], [5, 6]]);
});

test('batch group: critical issues and solo issues keep their own run; the batch runs at its highest class', () => {
  const issues = [issue(1, ['a/b.ts']), issue(2, ['a/c.ts'], { risk: 'critical' }), issue(3, ['a/d.ts'], { risk: 'high' }), issue(4, ['a/e.ts'])];
  assert.deepEqual(plan(issues, {}, [4]), [[1, 3]]);
  const [planned] = groupBatches(issues, { ...batch, flow: { low: 'builtin/shape', medium: 'builtin/shape', high: 'builtin/implement-review' } }, new Set([4]));
  assert.deepEqual([planned!.risk, planned!.flow], ['high', 'builtin/implement-review']);
});

test('batch group: a batch stops at the most issues and at the soft file limit', () => {
  const many = [1, 2, 3, 4, 5].map((n) => issue(n, [`a/f${n}.ts`]));
  assert.deepEqual(plan(many, { issues: 2 }), [[1, 2], [3, 4]]);
  assert.deepEqual(plan(many, { softFiles: 3 }), [[1, 2, 3], [4, 5]]);
  assert.deepEqual(plan([issue(1, ['a/1', 'a/2', 'a/3']), issue(2, ['a/4'])], { softFiles: 3 }), []);
});

test('batch group: an issue joins only after its blockers are in the batch; one with a blocker outside it keeps its own run', () => {
  const issues = [
    issue(1, ['a/1.ts'], { blockers: ['#2'] }),
    issue(2, ['a/2.ts']),
    issue(3, ['a/3.ts'], { blockers: ['o/other#9'] }),
    issue(4, ['a/4.ts'], { blockers: ['#7'] }),
    issue(5, ['a/5.ts']),
  ];
  assert.deepEqual(plan(issues), [[2, 5, 1]]);
  assert.deepEqual(plan([issue(1, ['a/1.ts'], { blockers: ['#2'] }), issue(2, ['b/2.ts']), issue(3, ['a/3.ts'])]), []);
});

test('batch group: a batch builds at the largest size of its issues', () => {
  assert.equal(sizeOfAll(['S', 'S']), 'S');
  assert.equal(sizeOfAll(['S', 'M']), 'M');
  assert.equal(sizeOfAll(['S', null]), null);
  assert.equal(sizeOfAll(['M', 'L']), 'L');
});
