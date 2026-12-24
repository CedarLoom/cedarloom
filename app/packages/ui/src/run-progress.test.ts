import { expect, it } from 'vitest';
import type { components } from './openapi.d.ts';
import { elapsedText, progressOf } from './run-progress.ts';

type Run = components['schemas']['TaskRuns']['runs'][number];

const at = (time: string) => `2026-12-11T${time}.000Z`;
const step = (name: string, from: string, to: string | null) => ({
  step: name,
  status: to === null ? 'running' : 'ok',
  startedAt: at(from),
  endedAt: to === null ? null : at(to),
});
const runOf = (steps: Run['steps']): Run => ({
  runId: 'r',
  repo: null,
  outcome: null,
  reason: null,
  startedAt: null,
  endedAt: null,
  trigger: null,
  agent: null,
  headSha: null,
  models: null,
  steps,
  verdicts: [],
  artifacts: [],
});

it('measures a running step against the mean of the ended steps of its name, and not at all without one', () => {
  const ended = [runOf([step('build', '09:00:00', '09:10:00'), step('review', '09:10:00', '09:12:00')])];
  const now = Date.parse(at('10:05:00'));
  expect(progressOf(step('build', '10:00:00', null), ended, now)).toBe(0.5);
  expect(progressOf(step('build', '09:00:00', null), ended, now)).toBe(1);
  expect(progressOf(step('fix', '10:00:00', null), ended, now)).toBeNull();
});

it('writes an elapsed time as minutes and seconds, with hours from an hour', () => {
  expect(elapsedText(65_000)).toBe('1:05');
  expect(elapsedText(3_725_000)).toBe('1:02:05');
});
