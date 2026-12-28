import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { githubPages } from './fixtures/pages.ts';
import { LinksContext, linksOf } from './github-page.ts';
import { api } from './api.ts';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import type { FullTask } from './task-measures.ts';
import { TaskRuns, taskRunsKey } from './task-runs.tsx';

type Run = components['schemas']['TaskRuns']['runs'][number];

const STARTED = '2026-12-11T10:58:00.000Z';
const NOW = Date.parse('2026-12-11T11:00:00.000Z');

const task: FullTask = {
  repo: 'acme/site',
  issue: null,
  pr: 71,
  outcome: null,
  start: '2026-12-11T09:00:00.000Z',
  end: null,
  phases: { queued: null, claimed: null, build: null, push: null, ci: [], review: [], fix: [], owner: [], merge: null },
  counts: { ...QUIET_COUNTS, followUps: 1 },
  jobs: [],
  score: null,
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
};

const build = {
  step: 'build',
  status: 'ok',
  startedAt: '2026-12-11T09:02:00.000Z',
  endedAt: '2026-12-11T09:48:00.000Z',
};

const run = (steps: Run['steps'], verdicts: Run['verdicts'] = []): Run => ({
  runId: 'r1',
  startedAt: '2026-12-11T09:02:00.000Z',
  repo: 'acme/app',
  outcome: null,
  reason: null,
  endedAt: null,
  trigger: null,
  agent: null,
  headSha: null,
  models: null,
  steps,
  verdicts,
  artifacts: [],
});

const read = { queryKey: ['tasks', 'opened'], request: () => Promise.reject(new Error('not asked')) };

const shown = (runs: Run[]): Promise<string> =>
  renderView(
    '/',
    () =>
      createElement(
        LinksContext,
        { value: linksOf(githubPages('acme/app')) },
        createElement(TaskRuns, { task, read, client: api() }),
      ),
    [[taskRunsKey(task), okAnswer({ runs, findings: [] })]],
    NOW,
  );

it('verdict freshness: a current verdict shows the tree it holds at, a stale one says so', async () => {
  const html = await shown([
    run(
      [build],
      [
        {
          step: 'build',
          reviewer: 'claude opus',
          verdict: 'pass',
          treeSha: '1b78fdb7de17eeba002b8215c1096f96bbfb4dc8',
          current: true,
          recordedAt: '2026-12-11T09:40:00.000Z',
        },
        {
          step: 'build',
          reviewer: 'gemini',
          verdict: 'fail',
          treeSha: 'ebfb02380aca6b67eb7cf9b95aa6afbdd17babba',
          current: false,
          recordedAt: '2026-12-11T09:40:00.000Z',
        },
      ],
    ),
  ]);
  expect(html).toContain('1b78fdb');
  expect(html).not.toContain('ebfb023');
  expect(html).toContain('Stale');
});

const running = (step: string, kind: string) => ({
  step,
  kind,
  status: 'running',
  startedAt: STARTED,
  endedAt: null,
});

it('running steps: each running branch of a parallel step has its bar, the parallel step itself none', async () => {
  const html = await shown([
    run([build, running('checks', 'parallel'), running('lint', 'script'), running('review', 'skill')]),
  ]);
  expect(html).toContain('Running: lint');
  expect(html).toContain('Running: review');
  expect(html).not.toContain('Running: checks');
});
