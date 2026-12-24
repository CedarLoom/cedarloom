import assert from 'node:assert/strict';
import test from 'node:test';
import { appendEvent } from '@cedarloom/flow/journal';
import type { Job, Poll } from '../src/common.mts';
import { countOpen, listCut } from '../src/poll/repo.mts';
import type { Pr } from '../src/records/pull-request.mts';
import { scopeHeld } from '../src/starts.mts';

const HEAD = 'a'.repeat(40);
const pull = (number: number, headRefName: string, labels: string[] = []) => ({ number, headRefName, isCrossRepository: false, labels: labels.map((name) => ({ name })) }) as Pr;
// A flow run of o/r on branch whose build step ended, so no job of jobs.json holds it, and which opened pull request pr.
const built = (runId: string, branch: string, pr: number) => {
  appendEvent(runId, { event: 'run.started', repo: 'o/r', template: 'builtin/implement', risk: 'routine', issue: null, pr: null, branch, taskKeys: [] });
  appendEvent(runId, { event: 'pr.pushed', pr, headSha: HEAD });
};

test('limits: a flow run\'s open pull request counts once toward maxOpenPullRequests, or maxNeedsOwner while it waits for the owner, also after the run ended', () => {
  built('flow-waits', 'feat/1-x', 5);
  // A later run continues #5.
  built('flow-again', 'feat/1-x', 5);
  built('flow-failed', 'feat/2-x', 6);
  appendEvent('flow-failed', { event: 'run.ended', outcome: 'failed' });
  // #7 is the owner's own, which a follow-up worked on.
  const followUp: Job = { job: 'f1', sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, branch: 'own', handled: true, started: '2026-12-09T00:00:00Z' };
  const prs = [pull(5, 'feat/1-x'), pull(6, 'feat/2-x', ['cl:needs-human']), pull(7, 'own')];
  const held = (maxOpenPullRequests: number, maxNeedsOwner: number) => {
    const poll = { cfg: { maxOpenPullRequests, maxNeedsOwner, watch: { owners: {}, repos: {} } }, jobs: [followUp], running: new Set<string>(), scoped: new Map(), committed: new Map(), appBot: null } as unknown as Poll;
    const { mine } = countOpen('o/r', prs, poll);
    return [mine.map((pr) => pr.number), scopeHeld(poll, 'o/r', true)];
  };
  assert.deepEqual(held(1, 9), [[5, 6], 'host maxOpenPullRequests 1 (1 open, 0 starting)']);
  assert.deepEqual(held(9, 1), [[5, 6], 'maxNeedsOwner 1 (1 wait for the owner)']);
  assert.deepEqual(held(2, 2), [[5, 6], null]);
});

test('limits: no limit of its own holds the 6 starts of a repository without a number, whatever its priority, its number caps it, and a burst stops at the host\'s maxOpenPullRequests', () => {
  const started = (entry: object, maxOpenPullRequests: number) => {
    const poll = { cfg: { maxOpenPullRequests, maxNeedsOwner: 9, watch: { owners: { o: {} }, repos: { 'o/n': entry } } }, jobs: [], running: new Set<string>(), scoped: new Map(), committed: new Map(), appBot: null } as unknown as Poll;
    for (let n = 1; n <= 6 && scopeHeld(poll, 'o/n', true) === null; n++) poll.running.add(`o/n@issue-${n}`);
    return [poll.running.size, scopeHeld(poll, 'o/n', true)];
  };
  assert.deepEqual(started({ priority: 'normal' }, 20), [6, null]);
  assert.deepEqual(started({ priority: 'low', maxWorkers: 'auto' }, 20), [6, null]);
  assert.deepEqual(started({ priority: 'high', maxWorkers: 2 }, 20), [2, 'repo o/n maxWorkers 2 (2 running)']);
  assert.deepEqual(started({ priority: 'normal' }, 4), [4, 'host maxOpenPullRequests 4 (0 open, 4 starting)']);
});

test('open pull requests: a list of 200 is cut where the count says there are more, or no count came', () => {
  const cut = (listed: number, count?: number) => listCut('o/R', Array.from({ length: listed }, (_, i) => pull(i + 1, 'b')), { open: new Map(count === undefined ? [] : [['o/r', count]]) } as unknown as Poll);
  assert.deepEqual([cut(200, 312), cut(200), cut(200, 200), cut(12, 12), cut(12)], [true, true, false, false, false]);
});
