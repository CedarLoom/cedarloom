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
const followUp = { step: 'follow-up', status: 'running', startedAt: '2026-12-11T10:15:00.000Z', endedAt: null };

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

it('task run steps: lists the steps of the task runs in order', async () => {
  const html = await shown([run([build, followUp])]);
  expect(html.indexOf('>build<')).toBeGreaterThan(-1);
  expect(html.indexOf('>build<')).toBeLessThan(html.indexOf('>follow-up<'));
});

it('task run steps: a skipped step says why', async () => {
  const refine = { ...build, step: 'refine', status: 'skipped', reason: 'the ticket lacks the label cl:refine' };
  expect(await shown([run([refine, build])])).toContain('the ticket lacks the label cl:refine');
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
