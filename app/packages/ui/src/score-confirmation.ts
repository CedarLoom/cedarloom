import type { ScoreEstimate } from '@cedarloom/core';

/** The Score action's confirmation step: closed, waiting for or showing the estimate, or running the judge. */
export type ScoreStep = 'closed' | 'confirming' | 'running';

/** Whether a Score run may start: only while confirming an estimate that has at least one due job. */
export const canConfirmScore = (step: ScoreStep, estimate: ScoreEstimate | null): boolean =>
  step === 'confirming' && estimate !== null && estimate.jobs.length > 0;

/**
 * Steps the Score action: opening shows the confirmation without starting a run, cancelling closes it, confirming
 * starts a run only when the estimate has due jobs, and settling closes it after a run finishes.
 */
export const nextScoreStep = (
  step: ScoreStep,
  event: 'open' | 'cancel' | 'confirm' | 'settled',
  estimate: ScoreEstimate | null = null,
): ScoreStep => {
  if (event === 'open') return step === 'closed' ? 'confirming' : step;
  if (event === 'cancel') return step === 'confirming' ? 'closed' : step;
  if (event === 'confirm') return canConfirmScore(step, estimate) ? 'running' : step;
  return step === 'running' ? 'closed' : step;
};
