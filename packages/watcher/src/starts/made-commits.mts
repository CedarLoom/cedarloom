// The commits a follow-up's worker made, which its pull request's flow run takes where the worker pushed one (runs/checks-gate.mts followUpOf).
import { hookFreeGit } from '@cedarloom/shared/git';
import { type Job, log, message } from '../common.mts';

// The commits the worker of follow-up job made in its worktree, by the reflog of its HEAD, which a commit it only fetched or checked out is
// none of: another's push it found on the branch stays another's. None for a review, which pushes nothing, or where they cannot be read.
const MADE = /^(?:(?:commit|cherry-pick|revert)\b|(?:merge|pull)\b.*: Merge made by )/;
export function madeIn(job: Job): string[] {
  if (job.review || !(job.followUp || job.regenerate) || !job.worktree) return [];
  try {
    const moves = hookFreeGit(job.worktree)('log', '--walk-reflogs', '--no-show-signature', '--format=%H %gs', 'HEAD').split('\n');
    return [...new Set(moves.flatMap((move) => (MADE.test(move.slice(move.indexOf(' ') + 1)) ? [move.slice(0, move.indexOf(' '))] : [])))];
  } catch (e) { log(`${job.repo}: worker ${job.job} commits not read: ${message(e)}`, 'warn'); return []; }
}
