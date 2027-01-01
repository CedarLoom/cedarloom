// A job of jobs.json and the memory of a running watcher, which common.mts exports.
import type { SessionLink } from '@cedarloom/contracts/session';
import type { CheckState, OwnedRepository, StoppedJob } from '@cedarloom/contracts/tracker';
import type { Stage } from '@cedarloom/flow/journal';
import type { Agent } from '@cedarloom/hosts/registry';
import type { Metric, Metrics } from '@cedarloom/shared/metrics';
import type { Limits, Source } from '@cedarloom/shared/order';
import type { Cause, WaitCause } from '@cedarloom/shared/task-record';
import type { Room } from '../capacity.mts';
import type { Role } from '../common.mts';
import type { Incident } from '../machine.mts';
import type { ServerPools } from '../model-servers.mts';
import type { Green } from '../watch.mts';
import type { Pr } from './pull-request.mts';

export type Job = {
  job: string; // its id, as its session provider gave it
  starting?: true; // its session provider starts it now, so it holds its slot under a stand-in id, and jobs.json does not list it yet
  sessionProvider: string; // the session provider it started in, which status, stop and cleanup use
  sandbox?: string; // the sandbox it started in, 'none' without one
  repo: string; // its repository, as owner/name
  queued?: true; // its flow run's issue came from the owner's queue and has no ready label
  tracker?: string; // the outside tracker that holds that issue (providers.issueMap), where it is read, claimed, commented on and closed
  key?: true; // that issue's reference is KEY-number
  pr?: number; // its pull request
  left?: string[]; // the head a follow-up's worktree held at a clean end, else the commits its worker made there (starts/made-commits.mts madeIn), which its pull request's flow run takes (runs/checks-gate.mts followUpOf)
  cut?: string; // when a follow-up ended any other way, so what it pushed may be a part (ISO)
  followUp?: boolean; // a follow-up worker the watcher started on pr
  conflict?: boolean; // its follow-up merges the base in
  review?: true; // its worker reviews its pull request
  begun?: string; // a continued run's own start, its continue (ISO)
  launched?: string; // right before the call that started or continued its run (ISO), which no output of the run precedes
  issue?: number; // the ready issue its flow run builds
  agent?: Agent; // the agent it runs on
  model?: string; // the model it runs on
  effort?: string; // the effort it runs with
  account?: string; // the account it runs on
  outcome?: true; // its ended event in tasks.jsonl was written
  closed?: true; // its pull request's closed event was written
  cleanupKept?: true; // its worktree was kept when its pull request closed, and is left to the daily cleanup
  worktree?: string; // its worktree, as its last status named it, for its tokens
  temp?: string; // its temporary folder, where it runs external reviewers, as its last status named it, for their tokens
  session?: SessionLink; // the link to its session
  outOfTime?: boolean; // the watcher stopped it at its cap (capped), or as stalled (stalled)
  unended?: true; // its stop past a limit could not confirm its processes ended (poll/job-poll.mts withinLimits)
  halted?: string; // when its stop past a limit ended it (ISO), none while that stop failed
  stalled?: true; // the watcher stopped it as stalled
  branch: string; // its branch
  started: string; // when the watcher started it (ISO)
  lifts?: true; // it got the reply to a question whose needs-human label is still to come off (countJob)
  count?: string; // its count comment while not yet posted
  counted?: string; // its count comment once posted
  handled?: boolean; // its end was dealt with
  asked?: boolean; // its needs-you was posted
  waited?: Wait[]; // its waits (Wait), which its active time leaves out
  stopped?: boolean; // `stop` ended it
  moved?: string; // why a follow-up whose branch went on without it was stopped (poll/pull.mts stopMoved; stopped set too)
  cancelled?: true; // ended by `cedarloom cancel` alone (distinct from `cedarloom stop`, and preserved across concurrent poll writes of jobs.json)
  unlisted?: true; // its repository's owner lists it no more and its stop failed (repositories.mts endUnlisted)
  ended?: boolean; // `stop` found it already not running, keeping its result for the next poll
  role?: Role; // what admitted() started it on, which its continuation takes again
  limited?: true; // it stopped at its agent's usage limit (limitEnd) and waits to continue on the next candidate (continueLimited)
  stuck?: true; // its continue failed, so it ends as a worker that failed
  first?: string; // the first run's id of a job that continued, which its ended event names
  refused?: true; // its status read it as a start its agent refused
  quick?: boolean; // a follow-up that crashed within QUICK_MINUTES of its start, decided at the first read of its end
  caps?: Metrics; // its own usage cap per metric (metrics.mts capsOf), which the owner's cap of its task replaces or multiplies (caps.mts)
  used?: Metrics; // its usage per metric switched on, as the last poll that found it running read it
  spent?: { tokens: number; sessions: string[] }; // its tokens as its last usage read weighs them (week.mts)
  capped?: { metric: Metric; cap: number }; // the watcher stopped it as one out of time once its usage of metric passed cap, its cap in force
  overridden?: true; // the owner's cap of its task applied to it, which its ended event marks
  continued?: true; // the next run on its pull request took over its worktree and job folder (startWorker), so nothing of it is left to check
  head?: string; // a follow-up's start head, which its brief names
  requested?: true; // a follow-up that answers trusted text or a reply to a question, or a run that continues such a capped follow-up (cappedRun), whose cap stop never takes a default
  causes?: Cause[]; // what made a follow-up start, which its ended event names (records/cause.mts)
  version?: string; // the CedarLoom version of the watcher that started it, which its ended event names
  waitedOut?: true; // the watcher set it aside past the wait limit (setAside), holding no slot until it continues in its worktree
  paused?: true; // the watcher paused this running follow-up past a hard memory threshold (throttleFollowUps) until readings recover
  pauseSpent?: true; // it was resumed after PAUSE_LIMIT paused, and is not paused again
  stall?: number; // a worker's active minutes without progress after which it stalls (metrics.mts stallOf)
  state?: string; // what the last read of its progress read (progressOf)
  lastProgress?: string; // when a poll last saw progress (ISO)
  lastOutput?: string; // when its agent last put anything out, as its status named it on the last poll (ISO), none where that poll read none
  maxGap?: number; // its longest active minutes without progress up to that poll
  regenerate?: { base?: string; files: string[]; count: string; why?: string }; // a regenerate job's base tip, the generated files it regenerates (neither base nor files where it runs the followUp.redCiFix commands), the count comment its push posts and, once it failed, why (startRegenerate, startRedFix); it runs no agent
  takenAt?: string; // when a person took its task (isTaken)
  released?: string; // when that person released it
  noted?: number; // the generation of its take up to which a worker's brief holds its notes (records/notes.mts)
  slotless?: true; // a taken step job whose work closed, whose take holds no slot (runs/taken-steps.mts stepClosed)
  stage?: Stage; // the stage of its flow run it was handed back at
  flow?: { run: string; step: string; occurrence: number; branchPath?: string[]; target?: number; kind: 'build' | 'review' | 'follow-up'; critical?: string[]; asks?: true; reviewCommand?: { against: string | null }; handOff?: { branch: string; head: string } }; // the flow run, agent step and occurrence of that step the job runs (flow-runner.mts queueFlowSteps), in the run's worktree, with the kind of its ended event; handOff where its provider took no worktree: the origin branch and head it started at, in a worktree of its provider's (runs/push.mts handOff); critical: of a build of a run below critical, the models the class critical builds it on (runs/briefs.mts criticalModels); it records no run of its own and its end opens no pull request
  defaultPosted?: true; // the default it took was posted
  questionPosted?: true; // its question was posted
  doneClosed?: string; // what closing its issue as done answered
};
// A wait of a job, from and to as ISO times, to missing while it lasts: owner, its polls read needs-you; limit, from its usage-limit end
// until its continue; unwatched, the computer slept or no watcher ran (unwatched()). A tool call that waits in its session is no wait.
type Wait = { cause: WaitCause; from: string; to?: string };
export type Memory = {
  reads?: Map<string, RepoRead>; // each repository meant to be read, by its name in lower case (RepoRead)
  archived?: Set<string>; // the repositories the last read found archived
  pollMs?: number; // the poll interval, which a test may shorten (poll/loop.mts run)
  save?: () => void; // writes the round's jobs before a stop ends the watcher
  late?: Set<string>; // the repositories (lower case) whose reads run on beside the loop, as their host has not answered in time (read-ahead.mts)
  came?: [string, string | undefined][]; // the late repositories whose reads came since, for their turn
  metRules?: Map<string, { asked: string; unchecked: string[] }>; // per <repo> <head commit> whose commits break no branch rule, the rules asked and what was not checked (merge/rule-check.mts)
  open?: Map<string, number>; // the open pull requests of each repository at the last read (poll/repositories.mts)
  lists?: Map<string, { prs: Pr[]; asked: number }>; // the pull requests of each repository the last read listed, and how many it asked for
  heads?: Map<string, { oid: string; state: CheckState; at: string }>; // each repository's default branch head at the last read, its state and when
  scoped: Map<string, { repo: string; mine: Pick<Pr, 'number' | 'labels'>[]; heads: string[]; limits: Limits }>; // each watched repository at its last read, by its name in lower case: the open pull requests the watcher's workers opened (mine), which count toward maxOpenPullRequests while they lack needs-human, read as a start checks its room since a follow-up's resume removes the label, the heads of its open pull requests, and its limits
  seen: Map<string, string>; // the last line logged per pull request
  green: Map<string, Green>; // the head each pull request was last seen with and since when, across polls
  labelled: Set<string>; // the repositories whose labels the watcher read
  alerted: Map<string, number>; // when each repository's alerts were last read
  issuesRead: Map<string, number>; // when each repository's ready issues were last read
  asked?: boolean; // a `poll` came since the last poll began
  beat?: () => void; // writes the watcher's sign of life and ends it where a stop is pending (loop.mts)
  discovered: Map<string, { at: number; listed: OwnedRepository[] }>; // each watched owner's repository listing and when it was read
  unanswered: Map<string, { state: string; reason: string }>; // each needs-human pull request that waits, by the state it was last read at (its updatedAt, merge state, review decision and checks, the default branch's head, resumeOnReply, trustedAuthors, the follow-up cap and whether its worker runs or waits) and why it waits, so one nothing changed costs no more calls
  readyLabelled: Set<string>; // each label the watcher knows is there, by repository and name
  labelers: Map<string, { updatedAt: string; login: string | null }>; // who last added each issue's ready label, by issue and label, and the updatedAt it was read at
  retried: Map<string, { updatedAt: string; retry: boolean }>; // whether each issue has the watcher's retry comment, by issue, and the updatedAt it was read at
  red: Map<string, { oid: string; since?: number; checked?: true; unread?: number; fixed?: true; adopted?: number; contains?: Map<string, boolean> }>; // each repository whose default branch was red at its last read, with that commit, checked: its rerun was decided, unread: the polls that could not read its runs, adopted: the open pull request adopted as its fix, contains: which pull request heads contain oid, and fixed: its fix flow run started
  empty: Set<string>; // the repositories logged as having no commits
  reviewsAsked: Map<string, string>; // the head each pull request last had its reviews requested at (requestReviews)
  enqueued?: Map<string, string>; // the head the watcher last enqueued of each pull request whose base requires a merge queue, by <repo>#<n>
  stale?: Map<string, { head: string; since: number }>; // the head of each such pull request that a stale test merge holds, and since when (merge-pull.mts)
  conflicts?: Map<string, { state: string; line: string | undefined }>; // each pull request whose real conflict waits for CARE_TRIGGER, by the state it was read at and the line it left (starts/pull-follow-up.mts)
  left?: Map<string, { head: string; at: number; verdicts: number; texts: number }>; // the head the watcher last took each out of the queue at, when, and when it had read the verdicts and the texts before that (merge-queue.mts)
  fronted?: Map<string, string>; // the head at which the watcher moved each fix of a queue fault from its place in the queue to the front (poll/queue-faults.mts)
  queueless?: Map<string, number>; // when each base, by <repo> <branch>, was last read to require no merge queue
  unobjected?: Map<string, string>; // the updatedAt at which each pull request was last read to have no new objection
  undrafted?: Map<string, string[]>; // the objections for which the host made each no draft (merge/objection.mts)
  stopped?: Map<string, { id: string; at: number; jobs: StoppedJob[] | null; after: string[]; cancelled: boolean }>; // per pull request, by <repo>#<n>, what the host said of the jobs of its red checks, and when (starts/lost-runner.mts)
  prFiles: Map<string, { head: string; files: string[] }>; // the files each open pull request changes, by key(repo, n), and the head they were read at
  openBefore?: Map<string, number[]>; // the pull requests of each repository seen open since a poll last compared them with a list that holds all (pollRepo), by its name in lower case
  trees?: Map<string, { head: string; files: string[] }>; // the files of each repository with areas, by its name in lower case, and the default branch's head they were read at
  readyWaits: Map<string, boolean>; // per repository whose ready issue waits for room, whether for the host's limit (runs.mts)
  refused: Map<Agent, { why: string; at: number | null }>; // the agents that refused a worker's start or work, each with its reason and when: a refused start (exit 3) gets no start for an hour after, refused work (at null) none until the watcher restarts
  sessionSeen: Map<string, number>; // per cl:session pull request whose branch has a worktree on this machine, by key(repo, n), when a process was last seen in it, or since when the worktree is known (staleSession's seen)
  noResult?: Map<Agent, { ends: number; until: number }>; // per agent, its workers in a row that ended without a result (NO_RESULT_ENDS), and until when it gets no start after them
  idle?: Map<string, number>; // per job, since when it waits (capacity.mts idleJobs)
  unread?: number; // the polls in a row whose machine reading failed
  serverPools?: ServerPools; // the slots of each model server (model-servers.mts)
  clock?: number; // when the last poll began
  slept?: number; // how long the computer slept in the waits since then (ms)
  polled?: number; // when the last poll of the watcher before this start ended, from watcher.json (unwatched)
  cleaned?: number; // when the last cleanup started
  logins?: Map<string, string>; // the watcher's login at each repository and issue provider it read (branch-rules.mts loginAt, issueLoginAt)
  appBotCache?: { key: string; login: string; at: number }; // the app bot's login as last read, and for which key
  appBotRetry?: { key: string; at: number }; // the failed read of it that waits before the next try
  lastReady?: Source; // the source of the last ready issue whose worker started (startAll), unset until one starts in this watcher run
  machine: { incident: Incident | null; room?: Room & { at: number } }; // the open machine incident, and the room the last machine reading left
};
// A repository the watcher reads, for poll.json: at: when its poll last succeeded; error: why the newest one failed.
type RepoRead = { repo: string; at?: number; error?: string | undefined };
