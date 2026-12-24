import { describe, expect, it } from 'vitest';
import { canConfirmScore, nextScoreStep } from './score-confirmation.ts';

const due = {
  task: 'acme/site#7',
  unreadable: [],
  jobs: [
    { job: 'acme-site-7-1', scorers: ['efficiency', 'procedure-compliance'], tokens: 14_200 },
    { job: 'acme-site-7-2', scorers: ['efficiency'], tokens: 6_800 },
  ],
  tokens: 21_000,
};

const empty = { task: 'acme/site#7', jobs: [], unreadable: [], tokens: 0 };

describe('score confirmation', () => {
  it('opens to show the estimate without starting a run, and cancelling closes without running', () => {
    const opened = nextScoreStep('closed', 'open');
    expect(opened).toBe('confirming');
    expect(canConfirmScore(opened, null)).toBe(false);
    expect(nextScoreStep(opened, 'confirm', null)).toBe('confirming');
    expect(nextScoreStep(opened, 'cancel')).toBe('closed');
  });

  it('starts a run only when confirmed with due jobs, never when nothing is due', () => {
    expect(canConfirmScore('confirming', empty)).toBe(false);
    expect(nextScoreStep('confirming', 'confirm', empty)).toBe('confirming');
    expect(canConfirmScore('confirming', due)).toBe(true);
    const running = nextScoreStep('confirming', 'confirm', due);
    expect(running).toBe('running');
    expect(nextScoreStep(running, 'cancel')).toBe('running');
    expect(nextScoreStep(running, 'settled')).toBe('closed');
  });
});
