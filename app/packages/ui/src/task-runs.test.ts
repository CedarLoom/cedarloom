import { NO_WAITS, QUIET_COUNTS } from '@cedarloom/core/task-samples';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import type { Task } from './task-measures.ts';
import { TaskRuns, taskRunsKey } from './task-runs.tsx';
import { followEvents } from './watcher-events.tsx';

type Run = components['schemas']['TaskRuns']['runs'][number];

const NOW = Date.parse('2026-12-11T11:00:00.000Z');

const task: Task = {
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
};

const build = {
  step: 'build',
  status: 'ok',
  startedAt: '2026-12-11T09:02:00.000Z',
  endedAt: '2026-12-11T09:48:00.000Z',
};
const followUp = { step: 'follow-up', status: 'running', startedAt: '2026-12-11T10:15:00.000Z', endedAt: null };

const run = (steps: Run['steps'], verdicts: Run['verdicts'] = []): Run => ({
  runId: 'r1',
  startedAt: '2026-12-11T09:02:00.000Z',
  repo: 'acme/app',
  outcome: null,
  endedAt: null,
  trigger: null,
  agent: null,
  headSha: null,
  models: null,
  steps,
  verdicts,
  artifacts: [],
});

const shown = (runs: Run[]): Promise<string> =>
  renderView(
    '/',
    () => createElement(TaskRuns, { task, client: api() }),
    [[taskRunsKey(task), okAnswer({ runs, findings: [] })]],
    NOW,
  );

it('task run steps: lists the steps of the task runs in order, and a run.changed event reads them again', async () => {
  const html = await shown([run([build, followUp])]);
  expect(html.indexOf('>build<')).toBeGreaterThan(-1);
  expect(html.indexOf('>build<')).toBeLessThan(html.indexOf('>follow-up<'));

  const queries = new QueryClient();
  let steps: Run['steps'] = [build];
  const read = async () => okAnswer({ runs: [run(steps)], findings: [] });
  await queries.fetchQuery({ queryKey: taskRunsKey(task), queryFn: read });
  const observer = new QueryObserver(queries, { queryKey: taskRunsKey(task), queryFn: read });
  const moved = Promise.withResolvers<void>();
  const unsubscribe = observer.subscribe(({ data }) => {
    if (data?.answer.data.runs[0]?.steps.length === 2) moved.resolve();
  });
  const events = new EventTarget();
  const unfollow = followEvents(events, queries);
  steps = [build, followUp];
  events.dispatchEvent(new Event('run.changed'));
  await moved.promise;
  unsubscribe();
  unfollow();
});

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
        },
        {
          step: 'build',
          reviewer: 'gemini',
          verdict: 'fail',
          treeSha: 'ebfb02380aca6b67eb7cf9b95aa6afbdd17babba',
          current: false,
        },
      ],
    ),
  ]);
  expect(html).toContain('1b78fdb');
  expect(html).not.toContain('ebfb023');
  expect(html).toContain('Stale');
});

it('run summary: names the trigger, agent and head commit with a link, and shows the running step beside a bar', async () => {
  const html = await shown([
    {
      ...run([build, followUp]),
      trigger: 'ci-red',
      agent: 'claude',
      headSha: '7a3c1d9e5b2f48061c7d0e9a3b5f2c4d6e8a1b0c',
      models: null,
    },
  ]);
  expect(html).toContain('ci-red');
  expect(html).toContain('>claude<');
  expect(html).toContain('href="https://github.com/acme/app/commit/7a3c1d9e5b2f48061c7d0e9a3b5f2c4d6e8a1b0c">7a3c1d9<');
  expect(html).toContain('role="progressbar"');
});
