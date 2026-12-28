// One open pull request as a poll judges it, which the steps that act on it take.
import type { Thread } from '@cedarloom/contracts/tracker';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import type { CareHeld } from '../care.mts';
import { type Job, key, owned, ownerLabel, ownerLift, type OwnerStep, sameLabel } from '../common.mts';
import type { QueueState } from '../merge/merge-queue.mts';
import type { Drafted } from '../merge/objection.mts';
import type { Release } from '../merge/release.mts';
import type { flowRunsOf } from '../records/flow-runs.mts';
import { type Decision, hasLabel, type Pr, type Text } from '../records/pull-request.mts';
import type { Retry } from '../records/retries.mts';
import type { GateHolder } from '../run-journal.mts';
import type { RepoPoll } from './repo.mts';

// One pull request of a repository as this poll judges it.
export type PullPoll = {
  r: RepoPoll;
  pr: Pr;
  at: string;
  flowRuns: ReturnType<typeof flowRunsOf>;
  // Whether no flow of it reviews, so it needs no verdict: the flows of its runs, or, where none built it, that of CARE_TRIGGER (care.mts).
  noReviews: () => boolean;
  // Why no fix and no review worker starts on it, as CARE_TRIGGER is off, which leaves it to the owner, or outside its hours; else null.
  careHeld: CareHeld | null;
  labelledCritical: boolean;
  riskOf: () => Risk;
  holder: () => (GateHolder & { waits?: boolean }) | null;
  approved: (head: string) => boolean;
  // Whether it is the watcher's own, which its review gate holds (reviewGate).
  ours: boolean;
  reviewAfter: () => Risk | null;
  // The watcher's record of it where it is a draft the watcher made, which holds it as no person's draft does; else null.
  drafted: Drafted | null;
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
  // The owner's retry (records/retries.mts); used: a follow-up started since took it.
  retry: (Retry & { used: boolean }) | undefined;
  unpushed: 'done' | 'cut' | undefined;
  // When the newest follow-up that got trusted text ended without finishing (Job cut).
  cut: string | null;
  openThreads: () => Thread[];
  // What a cached skip holds for, and why the pull request is skipped, else null.
  state: string;
  skipped: string | null;
};
// A decision to act on: the pull request with its hold and texts, its standing to its base's merge queue, read once a poll at the first
// call, and whether a take landed since the poll's read, which fence throws on.
export type PullAct = PullPoll & PullHold & { all: Text[]; queueOf: () => QueueState; takenNow: () => boolean; fence: () => void };
export type On<A extends Decision['action']> = Extract<Decision, { action: A }>;
// The pull request waits for the owner. A label set frees its open slot for this poll's starts (scoped); a failed call keeps it. gate: the
// head whose owner gate asks all of reason (Owned).
export function ownerTakes({ r: { repo, names }, pr }: PullPoll, reason: string, step: OwnerStep = 'needs-human', gate?: string) {
  ownerLabel(repo, pr.number, 'pull request', reason, null, step, gate);
  pr.labels = [...pr.labels, { name: names.needsHuman }];
}
// Takes needs-human off a pull request that waits for the owner gate of its head alone (Owned.gate) once that gate is approved, before the
// poll judges it, where may: true then. A label set for anything else, or set again once a poll saw the pull request without it, stays,
// whatever is approved.
export function liftApproved({ r: { repo, names }, pr, approved }: PullPoll, may: boolean): boolean {
  const at = key(repo, pr.number), on = hasLabel(pr, names.needsHuman);
  let gate: string | undefined;
  owned((all) => {
    gate = all[at]?.gate;
    if (gate === undefined || on) return false;
    delete all[at];
    return true;
  });
  if (!may || !on || gate !== pr.headRefOid || !approved(gate)) return false;
  ownerLift(repo, pr.number, 'pull request');
  pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
  return true;
}
