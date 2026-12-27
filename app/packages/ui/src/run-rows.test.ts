import { describe, expect, it } from 'vitest';
import { type Run, runTokens } from './run-rows.ts';

const run: Run = {
  runId: 'r-1',
  repo: 'acme/app',
  tracker: null,
  issue: 1,
  pr: null,
  risk: 'medium',
  step: null,
  startedAt: '2026-12-09T10:00:00.000Z',
  endedAt: '2026-12-09T11:00:00.000Z',
  gates: {},
};
const job = (start: string, tokens: number) => ({ start, tokens });
const task = (issue: number, ...jobs: ReturnType<typeof job>[]) => ({ repo: 'acme/app', issue, pr: null, jobs });

describe('the tokens of a run', () => {
  it('are those of the jobs of its task that started while it ran', () => {
    const tasks = [
      task(1, job('2026-12-09T10:10:00.000Z', 100), job('2026-12-09T12:00:00.000Z', 5000)),
      task(2, job('2026-12-09T10:10:00.000Z', 7000)),
    ];
    expect(runTokens(run, tasks)).toBe(100);
    expect(runTokens({ ...run, issue: 3 }, tasks)).toBeNull();
  });
});
