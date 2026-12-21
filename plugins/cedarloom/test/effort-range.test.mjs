import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { candidatesAt, resolveConfig } from '../core/config.mts';
import { raisedWhy } from '../watcher/flow-runner.mts';

// A lookup whose user config holds models.
function lookup(models) {
  const config = mkdtempSync(join(tmpdir(), 'effort-home-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models }));
  return { project: null, skipProject: true, env: { XDG_CONFIG_HOME: config, HOME: config } };
}

test('effort range: a role names a grade with an effort or a range, resolved through the grade table', () => {
  const { models } = resolveConfig(lookup({
    build: { grade: 'frontier', effort: 'xhigh' },
    review: [{ grade: 'frontier', effort: ['medium', 'high'] }, 'standard'],
    verify: { routine: { grade: 'standard', effort: ['medium', 'high'] }, critical: 'frontier' },
  }));
  assert.deepEqual(models.build.candidates, [{ agent: 'claude', model: 'opus', effort: 'xhigh' }]);
  assert.deepEqual(models.build.effort, { low: 'xhigh', high: 'xhigh' });
  assert.deepEqual(models.review[0].candidates.map((c) => c.effort), ['medium']);
  assert.deepEqual(models.review[0].effort, { low: 'medium', high: 'high' });
  assert.equal(models.review[1].effort, undefined);
  assert.deepEqual(models.levels.verify.routine.candidates, [{ agent: 'claude', model: 'sonnet', effort: 'medium' }]);
});

test('effort range: an unknown effort, an inverted range and a malformed range are refused', () => {
  for (const [value, message] of [
    [{ grade: 'frontier', effort: 'low' }, /models\.build\.effort: must be one of medium, high, xhigh, max/],
    [{ grade: 'frontier', effort: ['high', 'medium'] }, /models\.build\.effort: the range high to medium is inverted/],
    [{ grade: 'frontier', effort: ['medium'] }, /models\.build\.effort: a range is \[low, high\]/],
    [{ grade: 'huge', effort: 'high' }, /models\.build\.grade: must be one of fast, standard, frontier/],
  ]) assert.throws(() => resolveConfig(lookup({ build: value })), message);
});

test('effort range: a step moves one effort up from the low end, to the high end at most', () => {
  const role = { effort: { low: 'medium', high: 'xhigh' }, candidates: [{ agent: 'claude', model: 'opus', effort: 'medium' }] };
  assert.equal(candidatesAt(role, false)[0].effort, 'medium');
  assert.equal(candidatesAt(role, true)[0].effort, 'high');
  const capped = { effort: { low: 'medium', high: 'high' }, candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }] };
  assert.equal(candidatesAt({ ...capped, effort: { low: 'high', high: 'high' } }, true)[0].effort, 'high');
  assert.equal(candidatesAt({ candidates: role.candidates }, true)[0].effort, 'medium');
});

// A run state with no artifacts, so its issue names no size.
const state = (extra) => ({ runId: 'flow-x', retry: false, artifacts: [], steps: [], verdicts: [], ...extra });
const build = { id: 'build', kind: 'skill', role: 'build' };
const place = { branchPath: [] };
const plan = { steps: [build, { id: 'recheck', kind: 'skill', role: 'recheck' }] };

test('effort range: each signal names why a step starts one effort up, and none leaves it at the low end', () => {
  const why = (s) => raisedWhy({ state: state(s), step: build, place }, () => plan);
  assert.equal(why({}), null);
  assert.match(why({ steps: [{ step: 'build', branchPath: [], status: 'failed' }] }), /earlier attempt/);
  assert.match(why({ steps: [{ step: 'build', branchPath: [], status: 'ok', transition: 'retry' }] }), /earlier attempt/);
  assert.match(why({ retry: true }), /issue's retry/);
  assert.match(why({ steps: [{ step: 'recheck', branchPath: [], status: 'ok', transition: 'findings' }] }), /recheck overturned/);
  assert.match(why({ verdicts: [{ step: 'review', reviewer: 'a', findings: { blocking: 1, important: 0, minor: 0 } }] }), /blocking findings open/);
  assert.equal(why({ verdicts: [{ step: 'review', reviewer: 'a', findings: { blocking: 1, important: 0, minor: 0 } }, { step: 'review', reviewer: 'a', findings: { blocking: 0, important: 0, minor: 0 } }] }), null);
});
