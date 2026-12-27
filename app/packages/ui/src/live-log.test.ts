import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { appendLines, followLiveLog, type LiveLogChunk, LiveLogList, openRunOf } from './live-log.tsx';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import { TaskDetail } from './task.tsx';
import type { FullTask } from './task-measures.ts';

type JournalRun = components['schemas']['RunList']['runs'][number];

const runningTask: FullTask = {
  repo: 'acme/app',
  issue: 42,
  pr: null,
  outcome: null,
  start: '2026-12-19T10:00:00.000Z',
  end: null,
  phases: {
    queued: null,
    claimed: null,
    build: { start: '2026-12-19T10:01:00.000Z', end: null },
    push: null,
    ci: [],
    review: [],
    fix: [],
    owner: [],
    merge: null,
  },
  counts: QUIET_COUNTS,
  jobs: [],
  score: null,
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
};

const openRun: JournalRun = {
  runId: 'run-42',
  repo: 'acme/app',
  tracker: null,
  issue: 42,
  pr: null,
  template: 'default',
  risk: 'critical',
  step: 'build',
  endedAt: null,
  gates: {},
};

const renderTaskPage = (task: FullTask, runs: JournalRun[]): Promise<string> =>
  renderView(
    '/',
    () =>
      createElement(TaskDetail, {
        task,
        typical: {},
        read: { queryKey: ['tasks', 'opened'], request: () => Promise.reject(new Error('not asked')) },
        now: Date.parse('2026-12-19T10:05:00.000Z'),
        back: () => undefined,
        client: api(),
      }),
    [
      [['journal'], okAnswer({ runs, findings: [] })],
      [['queue'], okAnswer({ starts: [], queue: [], unreached: [], findings: [] })],
      [['extensions'], okAnswer([])],
    ],
  );

it('live log on task page: shows <div role="log"> for a running step and omits it when no step runs', async () => {
  const runningHtml = await renderTaskPage(runningTask, [openRun]);
  expect(runningHtml).toContain('<div role="log"');

  const idleHtml = await renderTaskPage(runningTask, [{ ...openRun, step: null }]);
  expect(idleHtml).not.toContain('role="log"');

  const finishedHtml = await renderTaskPage({ ...runningTask, outcome: 'merged', end: '2026-12-19T11:00:00.000Z' }, [
    openRun,
  ]);
  expect(finishedHtml).not.toContain('role="log"');
});

it('live log list: renders received log lines inside <div role="log"> without input controls', async () => {
  const { lines } = appendLines([], 'first line\nsecond line\n', 0);
  const html = await renderView('/', () => createElement(LiveLogList, { step: 'build', lines }), []);
  expect(html).toContain('<div role="log"');
  expect(html).toContain('>first line<');
  expect(html).toContain('>second line<');
  expect(html).not.toContain('<input');
  expect(html).not.toContain('<textarea');
});

it('live log stream: follows log events, resets on reconnect, and closes EventSource when the run ends', () => {
  class FakeSource extends EventTarget {
    closed = false;
    close(): void {
      this.closed = true;
    }
  }
  const source = new FakeSource();
  const chunks: LiveLogChunk[] = [];
  let reconnects = 0;
  let failures = 0;
  let ended = false;
  const stop = followLiveLog(source, {
    onChunk: (chunk) => chunks.push(chunk),
    onEnd: () => {
      ended = true;
    },
    onReconnect: () => {
      reconnects += 1;
    },
    onError: () => {
      failures += 1;
    },
  });

  source.dispatchEvent(new Event('open'));
  source.dispatchEvent(
    new MessageEvent('log', { data: JSON.stringify({ step: 'build', text: 'step started\n', next: 13 }) }),
  );
  source.dispatchEvent(new Event('open'));
  source.dispatchEvent(new MessageEvent('log', { data: 'not-json' }));
  source.dispatchEvent(new Event('error'));
  source.dispatchEvent(new MessageEvent('end', { data: JSON.stringify({ outcome: 'done' }) }));

  expect(chunks).toEqual([{ step: 'build', text: 'step started\n', next: 13 }]);
  expect(reconnects).toBe(1);
  expect(failures).toBe(1);
  expect(ended).toBe(true);
  expect(source.closed).toBe(true);
  stop();
});

it('live log buffer: caps buffered lines at 2000 and matches only open runs of the task', () => {
  const big = `${Array.from({ length: 2005 }, (_, i) => `line-${String(i)}`).join('\n')}\n`;
  const { lines } = appendLines([], big, 0);
  expect(lines).toHaveLength(2000);
  expect(lines[0]?.text).toBe('line-5');
  expect(lines.at(-1)?.text).toBe('line-2004');

  expect(openRunOf(runningTask, [openRun])?.runId).toBe('run-42');
  expect(openRunOf(runningTask, [{ ...openRun, tracker: 'jira' }])).toBeNull();
});
