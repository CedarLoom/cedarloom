import { expect, it } from 'vitest';
import { lastRestart, uptimeOf } from './watcher-runs.ts';

const ms = (time: string): number => Date.parse(`2026-12-16T${time}:00.000Z`);
const iso = (time: string): string => `2026-12-16T${time}:00.000Z`;
const NOW = ms('12:00');
const SINCE = Date.parse('2026-12-09T12:00:00.000Z');

it('excludes planned stops from down time and restarts while recording them as planned stretches with their reason', () => {
  const status = {
    running: true,
    started: iso('10:02'),
    runs: [
      { start: iso('08:00'), end: iso('09:00'), cause: 'update', planned: true },
      { start: iso('09:01'), end: iso('10:00'), cause: 'stop', planned: true },
      { start: iso('10:02'), end: null, cause: null, planned: null },
    ],
  };
  const week = uptimeOf(status, NOW);
  expect(week.since).toBe(SINCE);
  expect(week.down).toBe(0);
  expect(week.restarts).toEqual([]);
  expect(week.stretches).toEqual([
    { state: 'running', from: ms('08:00'), to: ms('09:00') },
    { state: 'planned', from: ms('09:00'), to: ms('09:01'), reason: 'update' },
    { state: 'running', from: ms('09:01'), to: ms('10:00') },
    { state: 'planned', from: ms('10:00'), to: ms('10:02'), reason: 'stop' },
    { state: 'running', from: ms('10:02'), to: NOW },
  ]);
  expect(lastRestart(status, NOW)).toBeNull();
});

it('keeps an ongoing planned stop out of down time when the watcher is stopped', () => {
  const status = {
    running: false,
    started: null,
    runs: [{ start: iso('08:00'), end: iso('10:00'), cause: 'stop', planned: true }],
  };
  expect(uptimeOf(status, NOW)).toEqual({
    since: SINCE,
    stretches: [
      { state: 'running', from: ms('08:00'), to: ms('10:00') },
      { state: 'planned', from: ms('10:00'), to: NOW, reason: 'stop' },
    ],
    restarts: [],
    down: 0,
  });
});

it('counts unplanned and missing-end runs as down and restarts while excluding planned stops', () => {
  const status = {
    running: true,
    started: iso('11:01'),
    runs: [
      { start: iso('07:00'), end: iso('08:00'), cause: 'signal SIGTERM', planned: false },
      { start: iso('08:05'), end: iso('09:00'), cause: 'signal SIGKILL', planned: false },
      { start: iso('09:10'), end: null, cause: null, planned: false },
      { start: iso('10:00'), end: iso('11:00'), cause: 'update', planned: true },
      { start: iso('11:01'), end: null, cause: null, planned: null },
    ],
  };
  expect(uptimeOf(status, NOW)).toEqual({
    since: SINCE,
    stretches: [
      { state: 'running', from: ms('07:00'), to: ms('08:00') },
      { state: 'down', from: ms('08:00'), to: ms('08:05') },
      { state: 'running', from: ms('08:05'), to: ms('09:00') },
      { state: 'down', from: ms('09:00'), to: ms('09:10') },
      { state: 'running', from: ms('09:10'), to: ms('10:00') },
      { state: 'running', from: ms('10:00'), to: ms('11:00') },
      { state: 'planned', from: ms('11:00'), to: ms('11:01'), reason: 'update' },
      { state: 'running', from: ms('11:01'), to: NOW },
    ],
    restarts: [ms('08:05'), ms('09:10'), ms('10:00')],
    down: 900_000,
  });
  expect(lastRestart(status, NOW)).toEqual({ count: 3, cause: null });
});
