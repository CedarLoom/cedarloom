import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { expect, it } from 'vitest';
import type { components } from './openapi.d.ts';
import { openRunOf } from './live-log.tsx';
import { type FullTask, phaseTokens } from './task-measures.ts';

const START = '2026-12-11T09:00:00.000Z';

const job = (kind: string, output_tokens: number): FullTask['jobs'][number] => ({
  kind,
  step: kind,
  start: START,
  agent: 'claude',
  outcome: null,
  tokens: [{ model: 'opus', account: null, input_tokens: 0, output_tokens, cache_creation_input_tokens: 0 }],
  calls: null,
  reason: null,
  ownerWaits: [],
});

const task: FullTask = {
  ...UNREAD,
  repo: 'acme/site',
  issue: 12,
  pr: null,
  outcome: null,
  start: START,
  end: null,
  phases: { queued: null, claimed: null, build: null, push: null, ci: [], review: [], fix: [], owner: [], merge: null },
  counts: QUIET_COUNTS,
  jobs: [],
  score: null,
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
};

const run = (runId: string, tracker: string | null): components['schemas']['RunList']['runs'][number] => ({
  runId,
  repo: 'acme/site',
  tracker,
  issue: 12,
  pr: null,
  risk: null,
  step: 'build',
  gates: {},
});

it("phase tokens: a review worker's count as review, not as fix", () => {
  const jobs = [job('build', 100), job('fix', 10), job('review', 30), job('follow-up', 5), job('conflict', 2)];
  expect(phaseTokens({ ...task, jobs })).toEqual({ build: 110, review: 30, fix: 7 });
});

it("open run: a task of an outside tracker has its own run, never that of the repository's issue of the same number", () => {
  const runs = [run('own', null), run('jira', 'PROJ')];
  expect(openRunOf({ ...task, tracker: 'PROJ' }, runs)?.runId).toBe('jira');
  expect(openRunOf(task, runs)?.runId).toBe('own');
});
