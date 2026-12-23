import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { candidatesAt, resolveConfig } from '../src/config.mts';
import type { AgentFlowStep } from '../src/flow.mts';
import type { FlowPlan } from '@cedarloom/flow/flow-plan';
import { appendEvent, readJournal, recordArtifact, reduceRun } from '@cedarloom/flow/journal';
import { raisedWhy } from '@cedarloom/watcher/flow-runner';

// A lookup whose user config holds models.
function lookup(models: object) {
  const config = mkdtempSync(join(tmpdir(), 'effort-home-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models }));
  return { project: null, skipProject: true, env: { XDG_CONFIG_HOME: config, HOME: config } };
}

void test('effort range: a role names a grade with an effort or a range, resolved through the grade table', () => {
  const { models } = resolveConfig(lookup({
    build: { grade: 'frontier', effort: 'xhigh' },
    review: [{ grade: 'frontier', effort: ['medium', 'high'] }, 'standard'],
    verify: { routine: { grade: 'standard', effort: ['medium', 'high'] }, critical: 'frontier' },
  }));
  assert.deepEqual(models.build.candidates, [{ agent: 'claude', model: 'opus', effort: 'xhigh' }]);
  assert.deepEqual(models.build.effort, { low: 'xhigh', high: 'xhigh' });
  const [ranged, plain] = models.review;
  assert.ok(ranged && 'candidates' in ranged && plain && 'candidates' in plain);
  assert.deepEqual(ranged.candidates.map((c) => c.effort), ['medium']);
  assert.deepEqual(ranged.effort, { low: 'medium', high: 'high' });
  assert.equal(plain.effort, undefined);
  assert.deepEqual(models.levels.verify.routine.candidates, [{ agent: 'claude', model: 'sonnet', effort: 'medium' }]);
});

void test('effort range: an unknown effort, an inverted range and a malformed range are refused', () => {
  for (const [value, message] of [
    [{ grade: 'frontier', effort: 'low' }, /models\.build\.effort: must be one of medium, high, xhigh, max/],
    [{ grade: 'frontier', effort: ['high', 'medium'] }, /models\.build\.effort: the range high to medium is inverted/],
    [{ grade: 'frontier', effort: ['medium'] }, /models\.build\.effort: a range is \[low, high\]/],
    [{ grade: 'huge', effort: 'high' }, /models\.build\.grade: must be one of fast, standard, frontier/],
  ] as const) assert.throws(() => resolveConfig(lookup({ build: value })), message);
});

void test('effort range: a step moves one effort up from the low end, to the high end at most', () => {
  const role: Parameters<typeof candidatesAt>[0] = { effort: { low: 'medium', high: 'xhigh' }, candidates: [{ agent: 'claude', model: 'opus', effort: 'medium' }] };
  assert.equal(candidatesAt(role, false)[0]?.effort, 'medium');
  assert.equal(candidatesAt(role, true)[0]?.effort, 'high');
  const capped: Parameters<typeof candidatesAt>[0] = { effort: { low: 'medium', high: 'high' }, candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }] };
  assert.equal(candidatesAt({ ...capped, effort: { low: 'high', high: 'high' } }, true)[0]?.effort, 'high');
  assert.equal(candidatesAt({ candidates: role.candidates }, true)[0]?.effort, 'medium');
});

// A run state with no artifacts, so its issue names no size.
type State = Parameters<typeof raisedWhy>[0]['state'];
const state = (extra: object) => ({ runId: 'flow-x', retry: false, artifacts: [], steps: [], verdicts: [], ...extra } as unknown as State);
const build = { id: 'build', kind: 'skill', role: 'build' } as AgentFlowStep;
const at = { step: build, place: { branchPath: [] }, occurrence: 1, tree: '' };
const recheck = { ...build, id: 'recheck', role: 'recheck' } as AgentFlowStep;
const plan = { steps: [build, recheck] } as FlowPlan;

void test('effort range: each signal names why a step starts one effort up, and none leaves it at the low end', () => {
  const why = (s: object) => raisedWhy({ state: state(s), ...at }, () => plan);
  assert.equal(why({}), null);
  assert.notEqual(why({ steps: [{ step: 'build', branchPath: [], status: 'failed' }] }), null);
  assert.notEqual(why({ steps: [{ step: 'build', branchPath: [], status: 'ok', transition: 'retry' }] }), null);
  assert.notEqual(why({ retry: true }), null);
  assert.notEqual(why({ steps: [{ step: 'recheck', branchPath: [], status: 'ok', transition: 'findings' }] }), null);
  assert.notEqual(why({ verdicts: [{ step: 'review', reviewer: 'a', findings: { blocking: 1, important: 0, minor: 0 } }] }), null);
  assert.equal(why({ verdicts: [{ step: 'review', reviewer: 'a', findings: { blocking: 1, important: 0, minor: 0 } }, { step: 'review', reviewer: 'a', findings: { blocking: 0, important: 0, minor: 0 } }] }), null);
});

void test('effort range: a step of an issue of size M or L starts one effort up, one of size S at the low end', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'effort-size-')), 'issue.md');
  const raised = (runId: string, body: string) => {
    writeFileSync(file, body);
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement', risk: 'routine', issue: 7, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#7'] });
    recordArtifact(runId, { sourcePath: file, name: 'issue.md', kind: 'issue-body' });
    return raisedWhy({ state: reduceRun(runId, readJournal(runId).events), ...at }, () => plan);
  };
  assert.deepEqual([raised('flow-s', '**Size:** S\n'), raised('flow-m', '**Size:** M\n'), raised('flow-l', '**Size:** L\n')], [null, "the issue's Size is M", "the issue's Size is L"]);
});
