// The types of the watcher's task records (docs/monitor.md#task-records), which packages/watcher/src/tasks.mts writes and folds: an event of
// tasks.jsonl, and the record of one task. The merge grade and the usage metrics read them too.

import type { Risk, SIZES } from './ranks.mts';

export const OUTCOMES = ['merged', 'closed', 'failed', 'question', 'refused', 'stopped', 'timed out', 'stalled', 'capped', 'limit', 'taken'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type Span = { start: string; end: string | null };
// A wait's time: from its start to its end.
export type Interval = { from: string; to: string };
// Only a worker's ended event joins a task: a scheduled run, or a job of any other kind, opens no pull request of its own.
export const KINDS = ['build', 'follow-up', 'conflict', 'review', 'fix'] as const;
export type Kind = (typeof KINDS)[number];
type Lead = 'schedule';
export type Findings = { blocking: number; important: number; minor: number };
// A job's tokens per agent, model, account, whether a subagent spent them and whether an external reviewer it started did, summed from
// the usage scan's rows of its worktree and its temporary folder.
export type Tokens = { agent: string; model: string; account: string | null; subagent: boolean; subagent_type?: string; reviewer: boolean; input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number };
// A token row of a job's record (packages/watcher/src/tasks.mts): the flow step it was spent in and who spent it: main, reviewer, or the
// name of a subagent's agent file (subagent for one without a type).
export type StepTokens = Tokens & { step: string; role: string };
// What made a rework job start, and by whom: the reviewers with findings, the red checks or the review bots; none for the other kinds.
export type Cause = { kind: 'review' | 'checks' | 'review bot' | 'owner' | 'conflict' | 'other'; names: string[] };
// A reviewer's verdict in a job: the findings it raised, null where the verdict gave none, and those the session took.
export type Reviewed = { reviewer: string; raised: number | null; taken: number };
// A job's failed tool calls and its repeated ones (the same tool and input as an earlier call of its session), from the usage scan.
export type Calls = { failed: number; repeated: number };
// Why a job ended failed, refused, timed out, stalled, stopped or capped: its class and the text the watcher logs for it.
export type Reason = { class: 'no result' | 'job folder gone' | 'refused' | 'rerun' | 'github 5xx' | 'branch moved' | 'gate floor' | 'merge queue' | 'fixed elsewhere' | 'conflict' | 'checks red' | 'out of time' | 'cap' | 'stopped' | 'other'; text: string };
export type Ci = { start: string; end: string; result: 'red' | 'green' };
export type Review = { start: string; end: string; findings: Findings };
// A pull request's times from GitHub's data: its first push, when it opened, its CI rounds and reviews, the watcher's questions on it and its
// needsHuman label's spans (packages/watcher/src/tasks.mts reviewed).
export type PullTimes = { pushed: string; opened: string; ci: Ci[]; reviews: Review[]; questions: number; owner: Span[] };
// What a job waited for: owner, an answer; limit, its continue after a usage limit; unwatched, a watcher; ci, CI in a foreground call
// (docs/watcher/start-order.md#active-time).
export type WaitCause = 'owner' | 'limit' | 'unwatched' | 'ci';
// A review bot thread of a merged pull request, and whether a later change addressed it (packages/watcher/src/tasks.mts botThreads).
export type BotThread = { bot: string; addressed: boolean };
// The round gate's shadow counts of a follow-up (packages/watcher/src/tasks.mts roundGate).
export type RoundGate = { wouldStart: number; wouldSkip: number };
// queued: the start order first held the issue; claimed: a flow run started for it; ended: one of the watcher's jobs ended
// (exitAt: its newest Claude Code transcript write, null without one and when the watcher stopped it out of time; active and waits: its
// run's active time and waits per cause in minutes, up to exitAt, else at; ownerWaits: its run's owner waits up to that end; outcome null: done, a worker's pull request decides; sessions: the ids of its agent's sessions in its worktree; calls: null with
// features.scores off; tokens, sessions and calls: unreadable where the usage scan could not read them; first: the first run of a job that continued after its usage limit; overridden: the owner's cap of its task applied to it, so its usage leaves its kind's caps; waitedOut: the watcher set it aside past the wait limit, so it has no worker outcome and leaves its kind's caps; modelMismatch: its own sessions ran on another model than its pin (modelMismatch); maxGap: a worker's longest active time without progress in minutes, where the watcher read its progress; reason: why it ended failed, refused, timed out, stalled, stopped or capped; version: the CedarLoom version
// of the watcher that started it; inventory: the hash of what was active in its first session (docs/monitor.md#inventory); flow, step and risk: the flow it ran in, its step there and the run's risk class; causes: what made a follow-up or fix start, the one its tokens count against first; reviews: the verdicts its reviewers gave; tracker: the outside tracker whose issue the job built, where repo is the build repository; roundGate: a second or later follow-up's round gate shadow counts, roundGate; references: the skills' reference files its sessions read, as <skill>/<file>.md, absent where the scan could not read them); open: its open pull request with what GitHub holds of it so far, the last one counts until it closes; closed: its pull request merged or closed, with what GitHub holds of it (mergeCommit: the commit a merge
// made; a line before it has none; bots: a merged one's review bot threads, botThreads); reverted: a default-branch commit, at its time,
// reverts the merge commit of a merged task; fixed-after: a later default-branch commit that fixes or reverts, at its time, has
// its main cause in the merge of a merged task (fixesAfter); share: the share of the code lines it replaced that the merge wrote; title: that commit's title; dequeued: the held issue left the queue before the watcher built it, at that time: closed, where closedBy
// is the pull request that closed it, no pr of the task's own, or stopped, open and no longer ready, or its repository unwatched or gone (packages/watcher/src/dequeue.mts).
export type Event = { at: string; repo: string; issue: number | null; pr: number | null } & (
  | { event: 'queued' | 'claimed' }
  | { event: 'ended'; job: string; kind: Kind | Lead; start: string; exitAt: string | null; active: number; waits: Record<WaitCause, number>; ownerWaits: Interval[]; outcome: Exclude<Outcome, 'merged'> | null; sessionProvider: string; agent: string | null; model: string | null; effort: string | null; tokens: Tokens[] | 'unreadable'; sessions: string[] | 'unreadable'; calls: Calls | 'unreadable' | null; first?: string; overridden?: true; waitedOut?: true; modelMismatch?: true; maxGap?: number; reason?: Reason; version?: string; inventory?: string; flow?: string; step?: string; risk?: Risk; causes?: Cause[]; reviews?: Reviewed[]; roundGate?: RoundGate; tracker?: string; references?: string[] }
  | ({ event: 'open' } & PullTimes)
  | ({ event: 'closed'; state: 'merged' | 'closed'; mergeCommit?: string | null; bots?: BotThread[] } & PullTimes)
  | { event: 'reverted'; merge: string; commit: string; title: string }
  | { event: 'fixed-after'; merge: string; commit: string; title: string; share: number }
  | { event: 'dequeued'; state: 'closed' | 'stopped'; closedBy: number | null }
);
// step: the flow's step it ran, else its kind; causedBy: for a job with a cause, the step whose output its tokens count against
// (packages/watcher/src/tasks.mts).
export type Job = { job: string; kind: Kind; start: string; end: string; outcome: Outcome | null; sessionProvider: string | null; agent: string | null; model: string | null; effort: string | null; version: string | null; inventory: string | null; flow: string | null; step: string; risk: Risk | null; causes: Cause[]; causedBy: string | null; reviews: Reviewed[]; tokens: StepTokens[] | null; calls: Calls | null; reason: Reason | null; waits: Record<WaitCause, number> | null; ownerWaits: Interval[]; roundGate: RoundGate | null };
// Who wrote a task's issue, or its pull request where it has no issue: team, an account the trust rule trusts (precheck.mts trusts); bot, an
// app or bot account, trusted or not; outside, anyone else, a deleted account too.
export type AuthorGroup = 'team' | 'outside' | 'bot';
// What the tracker says of a task's issue or pull request (packages/watcher/src/records/origin.mts): author null for a deleted account; risk:
// the class its risk label names; priority: its cl:p label without the cl:, as p1; size: the one its Size line names; each null without one.
export type TaskOrigin = { title: string; author: string | null; authorGroup: AuthorGroup; risk: Risk | null; priority: string | null; size: (typeof SIZES)[number] | null };
// reverted: when a commit reverted the merge, within REVERT_DAYS of it; fixedAfter: when a later fix or revert had its main cause in it (fixesAfter), within
// FIX_DAYS of it; null for none. flow: the last flow its jobs ran in; risk: the highest class they ran at, else its origin's. title, author, authorGroup, priority and size: its origin's (TaskOrigin), null until the
// tracker is read. tracker: the outside tracker that holds its issue, null for the repository's own. bots: its review bot threads, none before they were recorded.
export type Task = {
  repo: string; issue: number | null; pr: number | null; tracker: string | null; title: string | null; author: string | null; authorGroup: AuthorGroup | null; priority: string | null; size: TaskOrigin['size']; flow: string | null; risk: Risk | null; outcome: Outcome | null; start: string; end: string | null; reverted: string | null; fixedAfter: string | null; bots: BotThread[];
  phases: { queued: Span | null; claimed: Span | null; build: Span | null; push: Span | null; ci: Ci[]; review: Review[]; fix: (Span & { kind: Kind })[]; owner: Span[]; merge: Span | null };
  counts: { ciRed: number; ciGreen: number; findings: Findings; followUps: number; conflicts: number; questions: number };
  jobs: Job[];
};
// A run that stopped at its usage limit (limit) or that a take stopped and its handback at build continues (taken) is part of a job,
// not one: the run that continues it is.
export const continued = (outcome: Outcome | null) => outcome === 'limit' || outcome === 'taken';
// Input, output and cache writes.
export const total = (t: Tokens[] | null) => t?.reduce((s, r) => s + r.input_tokens + r.output_tokens + r.cache_creation_input_tokens, 0);
export const median = (n: number[]) => {
  const s = n.toSorted((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
// Whether a task ended in the queue: its issue closed or stopped being ready before a worker of the watcher took it. It has no score, and
// no measure of the workers counts it.
export const endedInQueue = (t: { outcome: string | null; phases: { push: Span | null }; jobs: readonly unknown[] }) => t.outcome !== null && t.jobs.length === 0 && t.phases.push === null;

// All times as toISOString writes them, so they order as text.
