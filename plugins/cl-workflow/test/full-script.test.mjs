import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The generated script ends in a top-level return: its body runs as an async function over stubbed workflow globals.
const source = readFileSync(new URL('../workflows/full.js', import.meta.url), 'utf8');
const body = source.replace(/^export const meta = /m, 'const meta = ');
const AsyncFunction = (async () => {}).constructor;

const IMPORTANT = { class: 'Important', text: 'the guard misses empty input', file: 'src/a.js', line: 3, evidence: 'a.js:3' };
const MINOR = { class: 'Minor', text: 'a name', file: 'src/a.js', line: 9, evidence: 'a.js:9' };
const PLAN = { plan: 'guard empty input in src/a.js', questions: [] };
const DONE = { status: 'done', report: 'fixed' };
const STUCK = { status: 'stuck', report: 'no way forward' };
const CLEAN = { findings: [] };
const FOUND = { findings: [IMPORTANT] };
const DEFAULT = {
  'cl-workflow:plan': PLAN,
  'cl-workflow:implement': DONE,
  'cl-workflow:test': { status: 'pass', failures: [], keyLines: [] },
  'cl-workflow:review': CLEAN,
  'cl-workflow:verify': CLEAN,
  'cl-workflow:recheck': CLEAN,
};

// args.models as the resolver prints it for the tasks of the full workflow.
const MAP = {
  plan: { model: 'opus', effort: 'high' },
  verify: { model: 'opus', effort: 'high' },
  implement: { model: 'opus', effort: 'high' },
  fix: { model: 'opus', effort: 'high' },
  test: { model: 'sonnet', effort: 'high' },
  review: { model: 'opus', effort: 'high' },
  audit: { model: 'opus', effort: 'high' },
  recheck: { model: 'opus', effort: 'high' },
};

// Runs one stage, with MAP as args.models unless args names its own; `stubs` maps a call's label, else its agent, to the result, and a stub that is an Error is thrown. Returns each call as [agent, model], with its effort third when that is not high, each call's prompt by its label, and the stage's result without its reason text.
async function run(args, stubs = {}) {
  const calls = [];
  const prompts = {};
  const agent = async (prompt, { agentType, model, effort, label }) => {
    calls.push(effort === 'high' ? [agentType, model] : [agentType, model, effort]);
    prompts[label] = prompt;
    const key = [label, agentType].find((k) => Object.hasOwn(stubs, k));
    const stub = key === undefined ? DEFAULT[agentType] : stubs[key];
    if (stub instanceof Error) throw stub;
    return stub;
  };
  const parallel = (thunks) => Promise.all(thunks.map((thunk) => thunk().catch(() => null)));
  const pipeline = () => assert.fail('pipeline is not used');
  const quiet = () => {};
  const { reason, ...result } = await new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', body)(agent, parallel, pipeline, quiet, quiet, { models: MAP, ...args });
  assert.equal(typeof reason, 'string');
  return { calls, prompts, result };
}

const build = (more) => ({ stage: 'build', task: 'add a guard', planPath: '/plans/guard.md', ...more });
const start = [
  ['cl-workflow:implement', 'opus'],
  ['cl-workflow:test', 'sonnet'],
  ['cl-workflow:review', 'opus'],
  ['cl-workflow:review', 'opus'],
];
const done = (more) => ({ status: 'done', findings: [], minor: [], rounds: 0, phases: ['implement', 'test', 'review', 'audit'], ...more });

const MEDIUM = { model: 'opus', effort: 'medium' };

test('full build: findings after every re-review end the stage after the third remediation, the last one at a higher effort on opus', async () => {
  const { calls, result } = await run(build({ models: { ...MAP, fix: MEDIUM } }), { 'cl-workflow:review': FOUND, 'cl-workflow:recheck': FOUND });
  assert.deepEqual(calls, [
    ...start,
    ['cl-workflow:implement', 'opus', 'medium'],
    ['cl-workflow:recheck', 'opus'],
    ['cl-workflow:implement', 'opus', 'medium'],
    ['cl-workflow:recheck', 'opus'],
    ['cl-workflow:implement', 'opus'],
    ['cl-workflow:recheck', 'opus'],
  ]);
  assert.deepEqual(result, {
    status: 'stopped',
    findings: [IMPORTANT],
    minor: [],
    rounds: 3,
    phases: ['implement', 'test', 'review', 'audit', 'implement round 1', 'review recheck 1', 'implement round 2', 'review recheck 2', 'implement round 3', 'review recheck 3'],
  });
});

test('full build: Minor findings of the review or the audit start no fix and come back in minor', async () => {
  for (const label of ['review', 'audit']) {
    const { calls, result } = await run(build(), { [label]: { findings: [MINOR] } });
    assert.deepEqual(calls, start, label);
    assert.deepEqual(result, done({ minor: [MINOR] }), label);
  }
});

test("full build: the audit's Important finding starts one remediation and one re-review", async () => {
  const { calls, result } = await run(build(), { audit: FOUND });
  assert.deepEqual(calls, [...start, ['cl-workflow:implement', 'opus'], ['cl-workflow:recheck', 'opus']]);
  assert.deepEqual(result, done({ rounds: 1, phases: ['implement', 'test', 'review', 'audit', 'implement round 1', 'review recheck 1'] }));
});

test("full build: a review override reaches the audit, and the recheck model override the re-reviews", async () => {
  const fable = await run(build({ overrides: { review: { model: 'fable' } } }));
  assert.deepEqual(fable.calls, [...start.slice(0, 2), ['cl-workflow:review', 'fable'], ['cl-workflow:review', 'fable']]);
  assert.deepEqual(fable.result, done());

  const rechecked = await run(build({ overrides: { review: { model: 'sonnet', recheckModel: 'opus' } } }), { review: FOUND, 'review recheck 1': FOUND });
  assert.deepEqual(rechecked.calls, [
    ...start.slice(0, 2),
    ['cl-workflow:review', 'sonnet'],
    ['cl-workflow:review', 'sonnet'],
    ['cl-workflow:implement', 'opus'],
    ['cl-workflow:recheck', 'opus'],
    ['cl-workflow:implement', 'opus'],
    ['cl-workflow:recheck', 'opus'],
  ]);
  assert.deepEqual(rechecked.result, done({ rounds: 2, phases: ['implement', 'test', 'review', 'audit', 'implement round 1', 'review recheck 1', 'implement round 2', 'review recheck 2'] }));
});

test('full build: the trial verifies before the first fix, and a disputed finding goes to the re-review unfixed', async () => {
  const trial = ['cl-workflow:verify', 'opus'];
  const confirmed = await run(build({ trial: true }), { review: FOUND, 'review recheck 1': FOUND, trial: { verdicts: [{ finding: 0, verdict: 'confirmed', evidence: 'holds' }] } });
  assert.deepEqual(confirmed.calls, [...start, trial, ['cl-workflow:implement', 'opus'], ['cl-workflow:recheck', 'opus'], ['cl-workflow:implement', 'opus'], ['cl-workflow:recheck', 'opus']]);
  assert.deepEqual(confirmed.result, done({ rounds: 2, phases: ['implement', 'test', 'review', 'audit', 'trial', 'implement round 1', 'review recheck 1', 'implement round 2', 'review recheck 2'] }));

  const disputed = await run(build({ trial: true }), { review: FOUND, trial: { verdicts: [{ finding: 0, verdict: 'disputed', evidence: 'covered' }] } });
  assert.deepEqual(disputed.calls, [...start, trial, ['cl-workflow:recheck', 'opus']]);
  assert.deepEqual(disputed.result, done({ rounds: 1, phases: ['implement', 'test', 'review', 'audit', 'trial', 'review recheck 1'] }));
});

test('full build: a fix on opus at high has no stronger step, so findings after round 2 end the stage', async () => {
  const { calls, result } = await run(build(), { 'cl-workflow:review': FOUND, 'cl-workflow:recheck': FOUND });
  assert.deepEqual(calls, [...start, ['cl-workflow:implement', 'opus'], ['cl-workflow:recheck', 'opus'], ['cl-workflow:implement', 'opus'], ['cl-workflow:recheck', 'opus']]);
  assert.deepEqual(result, {
    status: 'stopped',
    findings: [IMPORTANT],
    minor: [],
    rounds: 2,
    phases: ['implement', 'test', 'review', 'audit', 'implement round 1', 'review recheck 1', 'implement round 2', 'review recheck 2'],
  });
});

test('full build: an implement call stuck twice ends the stage after one rerun at a higher effort on opus, and at high after none', async () => {
  const medium = await run(build({ models: { ...MAP, implement: MEDIUM } }), { 'cl-workflow:implement': STUCK });
  assert.deepEqual(medium.calls, [
    ['cl-workflow:implement', 'opus', 'medium'],
    ['cl-workflow:implement', 'opus'],
  ]);
  assert.deepEqual(medium.result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: ['implement', 'implement rerun'], result: STUCK });
  const high = await run(build(), { 'cl-workflow:implement': STUCK });
  assert.deepEqual(high.calls, [['cl-workflow:implement', 'opus']]);
  assert.deepEqual(high.result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: ['implement'], result: STUCK });
});

test('full build: a stuck remediation reruns once one step up, and the next remediation is back on its own effort', async () => {
  const { calls, result } = await run(build({ models: { ...MAP, fix: MEDIUM } }), { review: FOUND, 'review recheck 1': FOUND, 'implement round 1': STUCK });
  assert.deepEqual(calls, [
    ...start,
    ['cl-workflow:implement', 'opus', 'medium'],
    ['cl-workflow:implement', 'opus'],
    ['cl-workflow:recheck', 'opus'],
    ['cl-workflow:implement', 'opus', 'medium'],
    ['cl-workflow:recheck', 'opus'],
  ]);
  assert.deepEqual(
    result,
    done({ rounds: 2, phases: ['implement', 'test', 'review', 'audit', 'implement round 1', 'implement round 1 rerun', 'review recheck 1', 'implement round 2', 'review recheck 2'] }),
  );
});

test('full build: from restarts at a phase before the loop and refuses the loop phase', async () => {
  const fromTest = await run(build({ from: 'test' }));
  assert.deepEqual(fromTest.calls, start.slice(1));
  assert.deepEqual(fromTest.result, done({ phases: ['test', 'review', 'audit'] }));

  const fromReview = await run(build({ from: 'review' }));
  assert.deepEqual(fromReview.calls, []);
  assert.deepEqual(fromReview.result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: [] });
});

test('full plan: plan check findings end the stage after one revision, or at once on a brought plan', async () => {
  const planned = await run({ stage: 'plan', task: 'add a guard' }, { 'cl-workflow:verify': FOUND });
  assert.deepEqual(planned.calls, [
    ['cl-workflow:plan', 'opus'],
    ['cl-workflow:verify', 'opus'],
    ['cl-workflow:plan', 'opus'],
    ['cl-workflow:verify', 'opus'],
  ]);
  assert.deepEqual(planned.result, { status: 'stopped', plan: PLAN, findings: [IMPORTANT], minor: [], rounds: 1, phases: ['plan', 'plan-check', 'plan round 1', 'plan-check recheck 1'] });

  const brought = await run({ stage: 'plan', task: 'add a guard', planPath: '/plans/guard.md' }, { 'cl-workflow:verify': FOUND });
  assert.deepEqual(brought.calls, [['cl-workflow:verify', 'opus']]);
  assert.deepEqual(brought.result, { status: 'stopped', findings: [IMPORTANT], minor: [], rounds: 0, phases: ['plan-check'] });
});

test('full: a run without a known stage starts no agent', async () => {
  for (const args of [{ task: 'add a guard' }, { stage: 'ship', task: 'add a guard' }]) {
    const { calls, result } = await run(args);
    assert.deepEqual(calls, []);
    assert.deepEqual(result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: [] });
  }
});

test('full build: the map gives each phase its task, the remediation its fix task and the re-review its recheck task', async () => {
  const models = { ...MAP, implement: { model: 'opus', effort: 'medium' }, fix: { model: 'opus', effort: 'low' }, recheck: { model: 'sonnet', effort: 'high' }, audit: { model: 'sonnet', effort: 'high' } };
  const { calls } = await run(build({ models }), { review: FOUND });
  assert.deepEqual(calls, [['cl-workflow:implement', 'opus', 'medium'], ...start.slice(1, 3), ['cl-workflow:review', 'sonnet'], ['cl-workflow:implement', 'opus', 'low'], ['cl-workflow:recheck', 'sonnet']]);
});

test('full build: a call that fails reruns once on opus, and a failure on opus ends the stage', async () => {
  const refused = new Error('model not available');
  const rerun = await run(build({ models: { ...MAP, test: { model: 'haiku', effort: 'low' } } }), { test: refused });
  assert.deepEqual(rerun.calls, [['cl-workflow:implement', 'opus'], ['cl-workflow:test', 'haiku', 'low'], ['cl-workflow:test', 'opus', 'low'], ['cl-workflow:review', 'opus'], ['cl-workflow:review', 'opus']]);
  assert.deepEqual(rerun.result, done({ phases: ['implement', 'test', 'test rerun on opus', 'review', 'audit'] }));

  const stopped = await run(build(), { 'cl-workflow:test': refused });
  assert.deepEqual(stopped.calls, [['cl-workflow:implement', 'opus'], ['cl-workflow:test', 'sonnet'], ['cl-workflow:test', 'opus']]);
  assert.deepEqual(stopped.result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: ['implement', 'test', 'test rerun on opus'] });
});

test('full: a run whose args.models lacks a task of the workflow starts no agent', async () => {
  const { fix, ...models } = MAP;
  const { calls, result } = await run(build({ models }));
  assert.deepEqual(calls, []);
  assert.deepEqual(result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: [] });
});

test('full: a run without a task, or a build without a plan file, starts no agent', async () => {
  const stopped = { status: 'stopped', findings: [], minor: [], rounds: 0, phases: [] };
  for (const args of [{ stage: 'plan' }, { stage: 'plan', task: ' ' }, build({ task: undefined }), build({ planPath: undefined }), build({ planPath: '' })]) {
    const { calls, result } = await run(args);
    assert.deepEqual(calls, [], JSON.stringify(args));
    assert.deepEqual(result, stopped, JSON.stringify(args));
  }
});

test('full build: failed tests end the stage with their result and start no review', async () => {
  const failed = { status: 'fail', failures: ['guard.test.mjs: empty input'], keyLines: ['not ok 1'] };
  const { calls, result } = await run(build(), { test: failed });
  assert.deepEqual(calls, start.slice(0, 2));
  assert.deepEqual(result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: ['implement', 'test'], result: failed });
});

test('full build: an agent call without a result ends the stage', async () => {
  const { calls, result } = await run(build(), { implement: null });
  assert.deepEqual(calls, start.slice(0, 1));
  assert.deepEqual(result, { status: 'stopped', findings: [], minor: [], rounds: 0, phases: ['implement'] });
});

test('full build: every prompt names the task and the plan file, the fix gets the confirmed finding and the re-review the disputed one with its evidence', async () => {
  const OTHER = { class: 'Important', text: 'the error is swallowed', file: 'src/b.js', line: 4, evidence: 'b.js:4' };
  const { prompts } = await run(build({ trial: true }), {
    review: { findings: [IMPORTANT, OTHER] },
    trial: { verdicts: [{ finding: 1, verdict: 'disputed', evidence: 'b.js:6 rethrows it' }] },
    'implement round 1': { status: 'done', report: 'guard added at src/a.js:3' },
  });
  assert.deepEqual(Object.keys(prompts), ['implement', 'test', 'review', 'audit', 'trial', 'implement round 1', 'review recheck 1']);
  for (const [label, prompt] of Object.entries(prompts)) {
    assert.ok(prompt.includes('add a guard'), label);
    assert.ok(prompt.includes('/plans/guard.md'), label);
  }
  const fix = prompts['implement round 1'];
  assert.ok(fix.includes('"text":"the guard misses empty input"'));
  assert.ok(!fix.includes('the error is swallowed'));
  const recheck = prompts['review recheck 1'];
  assert.ok(recheck.includes('"text":"the guard misses empty input"'));
  assert.ok(recheck.includes('"text":"the error is swallowed"'));
  assert.ok(recheck.includes('"dispute":"b.js:6 rethrows it"'));
  assert.ok(recheck.includes('guard added at src/a.js:3'));
});

test('full plan: the plan check reads the plan, and a plan override reaches the plan check', async () => {
  const { calls, prompts, result } = await run({ stage: 'plan', task: 'add a guard', overrides: { plan: { model: 'fable' } } });
  assert.deepEqual(calls, [
    ['cl-workflow:plan', 'fable'],
    ['cl-workflow:verify', 'fable'],
  ]);
  assert.ok(prompts['plan-check'].includes('guard empty input in src/a.js'));
  assert.deepEqual(result, { status: 'done', plan: PLAN, findings: [], minor: [], rounds: 0, phases: ['plan', 'plan-check'] });
});
