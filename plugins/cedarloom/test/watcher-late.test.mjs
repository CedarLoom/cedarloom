import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultBranch, late, outcomeOf, withPr } from '../watcher/cedarloom.mts';

const started = '2026-12-01T10:00:00Z';
const at = (time) => Date.parse(`2026-12-01T${time}Z`);

test('watcher: a follow-up or fix worker is out of time 2 hours after it started or ran again after it waited, a coordinator or scheduled run after coordinatorHours', () => {
  for (const [job, time, out] of [
    [{ followUp: true, pr: 7 }, '11:59:59', false],
    [{ followUp: true, pr: 7 }, '12:00:00', true],
    [{ alerts: ['dependabot-1'] }, '12:00:00', true],
    [{ alerts: ['dependabot-1'], pr: 8 }, '12:00:00', true],
    [{ followUp: true, handled: true }, '12:00:00', false],
    [{ followUp: true, waits: true }, '12:00:00', false],
    [{ followUp: true, resumed: '2026-12-01T11:00:00Z' }, '12:59:59', false],
    [{ followUp: true, resumed: '2026-12-01T11:00:00Z' }, '13:00:00', true],
    [{ issues: [3], waits: true }, '13:00:00', true],
    [{ alerts: ['dependabot-1'], stopped: true }, '12:00:00', false],
    [{ alerts: ['dependabot-1'], ended: true }, '12:00:00', false],
    [{ alerts: ['dependabot-1'], outOfTime: true, ended: true }, '11:00:00', true],
    // A coordinator's worker, joined to the jobs with its coordinator's start, has no limit.
    [{ pr: 9 }, '23:00:00', false],
    [{ issues: [3] }, '12:00:00', false],
    [{ issues: [3] }, '13:00:00', true],
    [{ schedule: 'maintain' }, '13:00:00', true],
  ]) assert.equal(late({ started, ...job }, at(time), 3), out, JSON.stringify({ job, time }));
});

test('watcher: a worker with a pull request on its branch but no readable result file ends done, one without stays failed', () => {
  const job = { pr: 7 };
  for (const reason of ['the worker ended without .cedarloom/result.json', '.cedarloom/result.json: pr is no string']) {
    const s = withPr({ status: 'failed', result: null, reason }, 7);
    assert.equal(s.status, 'done');
    assert.equal(outcomeOf(job, s.status), null);
  }
  // A reason the worker wrote itself stays a failure.
  const own = { status: 'failed', result: { question: null, reason: 'tests red' } };
  assert.equal(outcomeOf(job, withPr(own, 7).status), 'failed');
});

test('watcher: a repository with no default branch ref has no commits, a default branch whose name fails the check is an error', () => {
  assert.equal(defaultBranch(null), null);
  assert.equal(defaultBranch(undefined), null);
  assert.equal(defaultBranch({ name: 'main' }), 'main');
  assert.throws(() => defaultBranch({ name: '-x' }), /the default branch has no plain name/);
});
