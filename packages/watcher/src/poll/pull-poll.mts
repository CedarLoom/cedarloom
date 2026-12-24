// One open pull request as a poll judges it, which the steps that act on it take.
import { inActiveHours, triggerState } from '@cedarloom/config/triggers';
import type { Thread } from '@cedarloom/contracts/tracker';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Config, type Job, ownerLabel, type OwnerStep } from '../common.mts';
import type { QueueState } from '../merge/merge-queue.mts';
import type { Release } from '../merge/release.mts';
import type { flowRunsOf } from '../records/flow-runs.mts';
import type { Decision, Pr, Text } from '../records/pull-request.mts';
import type { GateHolder } from '../run-journal.mts';
import type { RepoPoll } from './repo.mts';

// The shipped trigger of the care of open pull requests.
export const CARE_TRIGGER = 'pull-requests';
// What CARE_TRIGGER holds of the care of the repository's pull requests: its workers, never a rerun, a merge in code or a merge.
export function careHeldOf(cfg: Pick<Config, 'flow' | 'sources'>): PullPoll['careHeld'] {
  const { on, onLayer } = triggerState(cfg, CARE_TRIGGER);
  if (!on) return { why: `the trigger ${CARE_TRIGGER} is off (${onLayer})`, hold: 'owner' };
  const spec = cfg.flow.triggers[CARE_TRIGGER]!;
  return inActiveHours(spec, new Date()) ? null : { why: `outside activeHours ${spec.activeHours} of the trigger ${CARE_TRIGGER}`, hold: 'start' };
}
// One pull request of a repository as this poll judges it.
export type PullPoll = {
  r: RepoPoll;
  pr: Pr;
  at: string;
  flowRuns: ReturnType<typeof flowRunsOf>;
  // Whether no flow of it reviews, so it needs no verdict: the flows of its runs, or, where none built it, that of CARE_TRIGGER.
  noReviews: () => boolean;
  // Why no fix and no review worker starts on it, as CARE_TRIGGER is off, which leaves it to the owner, or outside its hours; else null.
  careHeld: { why: string; hold: 'owner' | 'start' } | null;
  labelledCritical: boolean;
  riskOf: () => Risk;
  holder: () => (GateHolder & { waits?: boolean }) | null;
  approved: (head: string) => boolean;
  // Whether it is the watcher's own, which its review gate holds (reviewGate).
  ours: boolean;
  reviewAfter: () => Risk | null;
};
export const isJobOf = (repo: string, pr: Pr, j: Job) => sameRepo(j.repo, repo) && j.pr === pr.number;
// Who holds the pull request, and what its newest job left for the decision.
export type PullHold = {
  running: boolean;
  // The worker that waits for an answer on it; waits: that one, or one set aside while it waited.
  waiting: Job | undefined;
  waits: boolean;
  releaseFor: (now: Pick<Pr, 'headRefName' | 'title' | 'labels'>) => Release;
  release: Release;
  newest: Job | undefined;
  stage: Job['stage'];
  capRaised: boolean;
  redo: boolean;
  openThreads: () => Thread[];
  // What a cached skip holds for, and why the pull request is skipped, else null.
  state: string;
  skipped: string | null;
};
// A decision to act on: the pull request with its hold and texts, its standing to its base's merge queue, read once a poll at the first
// call, and whether a take landed since the poll's read, which fence throws on.
export type PullAct = PullPoll & PullHold & { all: Text[]; queueOf: () => QueueState; takenNow: () => boolean; fence: () => void };
export type On<A extends Decision['action']> = Extract<Decision, { action: A }>;
// The pull request waits for the owner. A label set frees its open slot for this poll's starts (scoped); a failed call keeps it.
export function ownerTakes({ r: { repo, names }, pr }: PullPoll, reason: string, step: OwnerStep = 'needs-human') {
  ownerLabel(repo, pr.number, 'pull request', reason, null, step);
  pr.labels = [...pr.labels, { name: names.needsHuman }];
}
