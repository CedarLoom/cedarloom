import type { WatcherRuns } from '@cedarloom/core';
import { expect, it } from 'vitest';
import type { Answered } from './load.tsx';
import { stopping } from './health-measures.ts';
import { chipState, type LightReads, watcherLightOf } from './watcher-light.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const STARTED = '2026-12-19T11:00:00.000Z';
const reads = (over: Partial<LightReads> = {}): LightReads => ({
  repos: [],
  failing: 0,
  staleMinutes: 10,
  now: NOW,
  ...over,
});
const POLLED = '2026-12-19T11:55:00.000Z';
const runs = (
  running: boolean,
  planned: boolean | null = null,
  polled: string | null = POLLED,
  beat: string | null = null,
): Answered<WatcherRuns> => ({
  answer: {
    response: new Response(null, { status: 200 }),
    data: {
      running,
      started: running ? STARTED : null,
      polled,
      began: beat === null ? null : '2026-12-19T11:40:00.000Z',
      beat,
      waiting: 0,
      scopes: [],
      runs: [{ start: STARTED, end: null, cause: null, planned }],
    },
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
  expect(watcherLightOf(runs(true, null, null), reads())).toBe('starting');
  expect(watcherLightOf(runs(true, null, '2026-12-19T10:59:00.000Z'), reads())).toBe('starting');
  expect(watcherLightOf(runs(true, null, '2026-12-19T11:49:00.000Z'), reads())).toBe('stale');
  // A round 20 minutes long: its sign of life decides, not the poll before it.
  const round = (beat: string) => watcherLightOf(runs(true, null, '2026-12-19T11:37:00.000Z', beat), reads());
  expect(round('2026-12-19T11:59:00.000Z')).toBe('running');
  expect(round('2026-12-19T11:45:00.000Z')).toBe('stale');
});

// One guard check whose earlier failure a later good run cleared, one host rule that is missing and one that failed.
const calm = [
  { id: 'guard', status: 'pass', text: '' },
  { id: 'ruleset:acme/app:tag', status: 'warn', text: '' },
  { id: 'ruleset:acme/app', status: 'fail', text: '' },
];
const chipOf = (checks: { id: string; status: string }[], workers = 0): string => {
  const light = watcherLightOf(runs(true), reads({ failing: stopping(checks).length }));
  return light === null ? '' : chipState(light, workers);
};

it('watcher chip: only a failure that stops work asks for a look; advice and a cleared failure leave it', () => {
  expect(chipOf(calm)).toBe('waiting');
  expect(chipOf(calm, 2)).toBe('working');
  expect(chipOf([...calm, { id: 'disk', status: 'fail' }], 2)).toBe('look');
});
