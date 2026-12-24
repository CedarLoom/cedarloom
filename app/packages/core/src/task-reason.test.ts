import { describe, expect, it } from 'vitest';
import { failureReason } from './task-reason.ts';

// A task of `outcome` whose build job ended with `reason`.
const taskOf = (outcome: string | null, reason: { class: string; text: string } | null) => ({
  outcome,
  jobs: [
    {
      kind: 'build',
      step: 'build',
      start: '2026-12-08T08:00:00.000Z',
      agent: 'codex',
      outcome: null,
      tokens: null,
      calls: null,
      reason,
      ownerWaits: [],
    },
  ],
});

describe('failure reason', () => {
  it("gives a failed, stopped or capped task its last job's reason, and none where it has none", () => {
    expect(failureReason(taskOf('failed', { class: 'no result', text: 'ended failed without a pull request' }))).toBe(
      'ended failed without a pull request',
    );
    expect(failureReason(taskOf('stopped', { class: 'stopped', text: 'stopped by cedarloom stop' }))).toBe(
      'stopped by cedarloom stop',
    );
    expect(failureReason(taskOf('capped', { class: 'cap', text: 'stopped after 2000000 tokens' }))).toBe(
      'stopped after 2000000 tokens',
    );
    expect(failureReason(taskOf('failed', null))).toBeNull();
  });

  it('gives none to a merged task after a failed follow-up, nor to a task that runs again', () => {
    const failed = { class: 'checks red', text: 'the checks stay red' };
    expect(failureReason(taskOf('merged', failed))).toBeNull();
    expect(failureReason(taskOf(null, failed))).toBeNull();
  });
});
