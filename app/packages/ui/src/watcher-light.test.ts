import type { WatcherRuns } from '@cedarloom/core';
import { expect, it } from 'vitest';
import type { Answered } from './load.tsx';
import { type LightReads, watcherLightOf } from './watcher-light.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const STARTED = '2026-12-19T11:00:00.000Z';
const health = (polled: string | null, beat: string | null = null): LightReads['health'] => ({
  running: true,
  pid: 1,
  polled,
  began: beat === null ? null : '2026-12-19T11:40:00.000Z',
  beat,
  ended: null,
  sessionProvider: 'plain',
  maxWorkers: 2,
});
const reads = (over: Partial<LightReads> = {}): LightReads => ({
  repos: [],
  failing: 0,
  health: null,
  read: NOW,
  staleMinutes: 10,
  now: NOW,
  ...over,
});
const runs = (running: boolean, planned: boolean | null = null): Answered<WatcherRuns> => ({
  answer: {
    response: new Response(null, { status: 200 }),
    data: { running, started: running ? STARTED : null, runs: [{ start: STARTED, end: null, cause: null, planned }] },
  },
  kept: null,
});
const refused = (code: 'command.missing' | 'command.failed'): Answered<WatcherRuns> => ({
  answer: { response: new Response(null, { status: 502 }), error: { code, params: { command: 'cedarloom' } } },
  kept: null,
});

it('watcher light: names each state of the watcher, the app and the command', () => {
  expect(watcherLightOf(null, reads())).toBeNull();
  expect(watcherLightOf('unreachable', reads())).toBe('offline');
  expect(watcherLightOf(refused('command.missing'), reads())).toBe('missing');
  expect(watcherLightOf(refused('command.failed'), reads())).toBe('unread');
  expect(watcherLightOf(runs(false, true), reads())).toBe('stopped');
  expect(watcherLightOf(runs(false, false), reads())).toBe('crashed');
  expect(watcherLightOf(runs(false, null), reads())).toBe('crashed');
  expect(watcherLightOf(runs(true), reads({ repos: [{ workMode: 'watch' }] }))).toBe('watching');
  expect(watcherLightOf(runs(true), reads({ failing: 1 }))).toBe('failing');
  expect(watcherLightOf(runs(true), reads())).toBe('running');
  expect(watcherLightOf(runs(true), reads({ health: health(null) }))).toBe('starting');
  expect(watcherLightOf(runs(true), reads({ health: health('2026-12-19T10:59:00.000Z') }))).toBe('starting');
  expect(watcherLightOf(runs(true), reads({ health: health('2026-12-19T11:55:00.000Z') }))).toBe('running');
  expect(watcherLightOf(runs(true), reads({ health: health('2026-12-19T11:49:00.000Z') }))).toBe('stale');
  // A round 20 minutes long: its sign of life decides, not the poll before it.
  const round = (beat: string) =>
    watcherLightOf(runs(true), reads({ health: health('2026-12-19T11:37:00.000Z', beat) }));
  expect(round('2026-12-19T11:59:00.000Z')).toBe('running');
  expect(round('2026-12-19T11:45:00.000Z')).toBe('stale');
  const beforeStart = Date.parse('2026-12-19T10:00:00.000Z');
  expect(watcherLightOf(runs(true), reads({ health: health(null), read: beforeStart }))).toBe('running');
});
