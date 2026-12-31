// The records of the run journal: each event's type and the state a run's events add up to.
import type { TransitionOutcome } from '@cedarloom/config/flow';
import type { RunModels } from '@cedarloom/config/model-override';
import { type Finding, VERDICT_VALUES as VERDICTS } from '@cedarloom/config/verdict';
import type { Account } from '@cedarloom/contracts/tracker-accounts';
import type { TriggerKind } from '@cedarloom/contracts/trigger-events';
import type { Risk } from '@cedarloom/shared/ranks';

export const STEP_OUTCOMES = ['ok', 'failed', 'skipped', 'stopped'] as const;
export const GATE_DECISIONS = ['approved', 'rejected', 'deferred'] as const;
export const PROPOSAL_ORIGINS = ['backlog', 'kaizen'] as const;
export const TASK_KINDS = ['build', 'follow-up', 'conflict', 'review', 'fix', 'schedule'] as const;
export const TASK_OUTCOMES = ['closed', 'failed', 'question', 'refused', 'stopped', 'timed out', 'stalled', 'capped', 'limit', 'taken'] as const;
export const WAIT_CAUSES = ['owner', 'limit', 'unwatched', 'ci'] as const;

export type StepOutcome = (typeof STEP_OUTCOMES)[number];
export const FINDING_ANSWERS = ['fixed', 'rejected'] as const;
export type FindingAnswer = (typeof FINDING_ANSWERS)[number];
// The most characters of an answer's reason.
export const MAX_ANSWER = 2000;
type VerdictValue = (typeof VERDICTS)[number];
export type GateDecision = (typeof GATE_DECISIONS)[number];
type ProposalOrigin = (typeof PROPOSAL_ORIGINS)[number];
// Why a proposal was dismissed (wontfix where an event has none): wontfix keeps its fingerprint suppressed; fixed and wrong let a later
// proposal.created of the fingerprint open again as a recurrence (recurrenceOf, the dismissed proposal's id).
export const DISMISS_TYPES = ['wontfix', 'fixed', 'wrong'] as const;
export type DismissType = (typeof DISMISS_TYPES)[number];
// Whether a dismissal lets the fingerprint's next proposal open again.
export const dismissalReturns = (type: DismissType | undefined) => type === 'fixed' || type === 'wrong';

type FindingsCount = { blocking: number; important: number; minor: number };
type JudgeCandidate = { agent: string; model: string; effort?: string | undefined };
type ScoreTokens = { input: number; output: number; cacheWrite: number };

// Who decided and where: the account at the code host, none where it was not read, and the random id of the computer that wrote the
// event (packages/watcher/src/byline.mts).
export type Byline = { account?: Account | undefined; computer?: string | undefined };

export type TaskIndexEvent = {
  at: string;
  repo: string;
  issue: number | null;
  pr: number | null;
  event: 'queued' | 'claimed' | 'ended' | 'closed' | 'reverted';
  [key: string]: unknown;
};

export type JournalEventPayload =
  | {
      event: 'run.started';
      repo: string;
      template: string;
      // null: the run's ticket had no risk label at its start, and the run's triage step gives it one (run.classified).
      risk: Risk | null;
      issue?: number | null | undefined;
      pr?: number | null | undefined;
      branch?: string | undefined;
      taskKeys?: string[] | undefined;
      // The outside tracker (providers.issueMap) whose issue the run builds, where issue is not one of repo; key: its issues go by key,
      // as Jira's PROJ-12.
      tracker?: string | undefined;
      key?: true | undefined;
      // The issue came from the owner's queue (`cedarloom queue`), not by its ready label.
      queued?: true | undefined;
      // The issue's start is the watcher's one retry of it (its retry comment), which builds on the first candidate.
      retry?: true | undefined;
      // The run builds a batch: issue leads it and issues lists the others, all of the same tracker, one pull request closing each;
      // hardFiles: the most files the run may change (flow.batch.hardFiles).
      batch?: { issues: number[]; hardFiles: number } | undefined;
      jobId?: string | undefined;
      agent?: string | undefined;
      model?: string | undefined;
      effort?: string | undefined;
      // The models a task's override set per step role, where it set any, and each override it ignored with why (model-override.mts).
      models?: RunModels | undefined;
      sessionProvider?: string | undefined;
      // A run a flow trigger started: the trigger's name and the key of the event it fired on, both or neither, and with
      // them the event, which a trigger edited since no longer tells. chainDepth: from 0 to
      // MAX_CHAIN_DEPTH, 0 by default; from 1, a chained run, with parentRunId the run it follows.
      trigger?: string | undefined;
      dedupKey?: string | undefined;
      triggerEvent?: TriggerKind | undefined;
      parentRunId?: string | undefined;
      chainDepth?: number | undefined;
      // A run of a flow chain (packages/flow/src/flows.mts loadChainById): the chain's id and the flows still to run after this one, in order, each a
      // run of its own on the work this run leaves.
      chainOf?: string | undefined;
      next?: string[] | undefined;
      // The hash of the flow template the run follows (packages/flow/src/flow-plan.mts planHash), so a resumed run follows the plan it started on.
      planHash?: string | undefined;
      // The step a flow run starts at, where it does not start at its template's entry (packages/watcher/src/flow-runner.mts).
      entry?: string | undefined;
    }
  | ({
      event: 'step.started';
      step: string;
      kind: string;
      // The round of the template's review loop a step of the loop runs in, from 1 over the whole run.
      round?: number | undefined;
      agent?: string | undefined;
      model?: string | undefined;
      effort?: string | undefined;
      skill?: string | undefined;
    } & StepPlace)
  | ({
      event: 'step.ended';
      step: string;
      outcome: StepOutcome;
      // The outcome the flow graph moves on by (packages/config/src/flow.mts TRANSITION_OUTCOMES), for a step that ran to an end (ok or failed) or that its when skipped (ok): a
      // resumed run replays it instead of running the step again.
      transition?: TransitionOutcome | undefined;
      // A pick merge's chosen fanOut target, which its replay takes again.
      selectedIndex?: number | undefined;
      // The text of the run's pull request its worker wrote was refused, with why as reason: a failed step without a transition, which
      // the run starts once more for the text alone.
      textRefused?: true | undefined;
      // How a failed step's worker failed outside its work, which earns its run's issue one retry.
      failure?: WorkerFailure | undefined;
      reason?: string | undefined;
      durationMs?: number | undefined;
      // The summary a worker step's worker wrote, as checkSummary takes it: untrusted, a later step's text takes it as data.
      summary?: string | undefined;
      // The issues of the run's repository a worker step's worker says it filed, as checkFiled takes them, as a chain's next run takes them once
      // the watcher checked each (packages/watcher/src/select/chains.mts followChains).
      filed?: number[] | undefined;
    } & StepPlace)
  | ({
      event: 'claim.acquired';
      holder: string;
      generation: number;
      taskKeys?: string[] | undefined;
      reason?: string | undefined;
    } & Byline)
  | {
      event: 'claim.taken';
      generation: number;
    }
  | ({
      event: 'claim.released';
      generation: number;
      holder?: string | undefined;
      reason?: string | undefined;
      summary?: string | undefined;
      stage?: Stage | undefined;
    } & Byline)
  | {
      event: 'artifact.recorded';
      id: string;
      name: string;
      kind: string;
      sha256: string;
      bytes: number;
      path: string;
      step?: string | undefined;
    }
  | {
      event: 'verdict.recorded';
      step: string;
      // The parallel branches the step ran in (StepPlace), as a step id is unique in its graph alone.
      branchPath?: string[] | undefined;
      reviewer: string;
      reason?: string;
      verdict: VerdictValue;
      treeSha: string;
      baseSha: string;
      headSha?: string | undefined;
      ruleHash: string;
      vendor?: string | undefined;
      findings?: FindingsCount | undefined;
      raised?: FindingsCount | undefined;
      // The findings the counts count, and how many were left out; the journal alone holds their texts.
      items?: Finding[] | undefined;
      cut?: number | undefined;
      // The paths the reviewer declared as new public surface, [] for none.
      surface?: string[] | undefined;
      artifactId?: string | undefined;
      // The step's run time, where a flow point step ran in the watcher (merge.before).
      durationMs?: number | undefined;
    }
  | {
      event: 'gate.opened';
      gateId: string;
      kind: string;
      headSha: string;
      summary?: string | undefined;
      step?: string | undefined;
    }
  | ({
      event: 'gate.resolved';
      gateId: string;
      decision: GateDecision;
      actor: string;
      authenticated: true;
      headSha: string;
      reason?: string | undefined;
    } & Byline)
  | {
      event: 'question.asked';
      questionId: string;
      prompt: string;
      options?: string[] | undefined;
      step?: string | undefined;
    }
  | ({
      event: 'question.answered';
      questionId: string;
      answer: string;
      actor?: string | undefined;
      text?: string | undefined;
    } & Byline)
  | {
      event: 'proposal.created';
      id: string;
      fingerprint: string;
      origin: ProposalOrigin;
      repo: string;
      key: string;
      issues?: number[] | undefined;
      title: string;
      why: string;
      impact: string;
      evidence: string;
      removal: boolean;
      body: string;
      recurrenceOf?: string | undefined;
    }
  | {
      event: 'proposal.filed';
      id: string;
      fingerprint: string;
      repo: string;
      issue: number | null;
      url: string;
    }
  | {
      event: 'proposal.dismissed';
      id: string;
      fingerprint: string;
      type?: DismissType | undefined;
      reason?: string | undefined;
    }
  | {
      event: 'proposal.undismissed';
      id: string;
      fingerprint: string;
      reason?: string | undefined;
    }
  | {
      event: 'proposal.linked';
      id: string;
      fingerprint: string;
      repo: string;
      issue: number;
      url?: string | undefined;
    }
  | {
      event: 'score.recorded';
      scorer: string;
      label: string;
      score: number;
      passed: boolean;
      reason: string;
      repo: string | null;
      issue: number | null;
      pr: number | null;
      job: string | null;
      sessions: string[];
      judge: JudgeCandidate;
      tokens: ScoreTokens | null;
    }
  | {
      // The class of a run that started without one, from its ticket's risk label, before the first step every ticket gets.
      event: 'run.classified';
      risk: Risk;
    }
  | {
      // The run did its ticket's triage and refining alone and gives the ticket back to its start: reason says what starts it next.
      event: 'run.returned';
      reason: string;
    }
  | {
      event: 'run.escalated';
      fromRisk: Risk;
      toRisk: Risk;
      reason: string;
      changedPaths?: string[] | undefined;
      // The template the run follows from here and its planHash, when the escalation plans the run anew; a template goes with its hash.
      template?: string | undefined;
      planHash?: string | undefined;
    }
  | {
      // A flow run pushed headSha to its branch, whose pull request pr then held it (packages/watcher/src/flow-runner.mts).
      event: 'pr.pushed';
      pr: number;
      headSha: string;
    }
  | {
      // The findings of a round of the run's review loop were posted as one review of headSha on its pull request, whose link url is, and
      // the review comment that opened the thread of each finding that has one of its own. withheld: the ids of those posted without their
      // details.
      event: 'review.posted';
      round: number;
      headSha: string;
      url: string;
      threads: { finding: string; comment: string }[];
      withheld: string[];
    }
  | {
      // The fix of a round of the run's review loop answered a finding, or a person's open review thread (its finding t<comment id>).
      event: 'finding.answered';
      round: number;
      finding: string;
      answer: FindingAnswer;
      reason?: string | undefined;
      headSha: string;
    }
  | {
      event: 'run.ended';
      outcome: string;
      reason?: string | undefined;
      // One hash of the resolved flow and its gates, the model map and the plugin's skill files the run ran under (packages/flow/src/fingerprint.mts).
      configFingerprint?: string | undefined;
      taskEvent?: TaskIndexEvent | undefined;
    };

export type JournalEvent = { seq: number; at: string } & JournalEventPayload;

// Where a step of a flow run ran, beside its id (packages/flow/src/flow-exec.mts WaitingStep): the parallel branches it ran in, outermost first, each
// "<parallel step>:<branch>", and a fanOut target's index. A step at the run's top level and no target holds neither.
export type StepPlace = { branchPath?: string[] | undefined; target?: number | undefined };
// Whether a step event or state is at place.
export const atPlace = (s: StepPlace, place: StepPlace): boolean => (s.target ?? null) === (place.target ?? null) && (s.branchPath ?? []).join('\0') === (place.branchPath ?? []).join('\0');

export type StepState = StepPlace & {
  step: string;
  kind: string;
  round?: number | undefined;
  status: 'running' | StepOutcome;
  startedAt: string;
  endedAt: string | null;
  reason?: string | undefined;
  durationMs?: number | undefined;
  transition?: TransitionOutcome | undefined;
  selectedIndex?: number | undefined;
  failure?: WorkerFailure | undefined;
  textRefused?: true | undefined;
  summary?: string | undefined;
  filed?: number[] | undefined;
  agent?: string | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  skill?: string | undefined;
};

// state: taking from claim.acquired until claim.taken, which records the confirmed exit of the job's worker.
type ClaimState = {
  active: boolean;
  state: 'taking' | 'taken' | null;
  holder: string | null;
  generation: number;
  acquiredAt: string | null;
  releasedAt: string | null;
  taskKeys: string[];
  // Where the watcher goes on after the release (handback --stage), else null.
  stage: Stage | null;
};

export type ArtifactState = {
  id: string;
  name: string;
  kind: string;
  sha256: string;
  bytes: number;
  path: string;
  recordedAt: string;
  step?: string | undefined;
};

export type VerdictState = {
  step: string;
  branchPath?: string[] | undefined;
  reviewer: string;
  reason?: string;
  verdict: VerdictValue;
  treeSha: string;
  baseSha: string;
  // The commit the review ran on, which a recheck diffs from.
  headSha?: string | undefined;
  ruleHash: string;
  recordedAt: string;
  vendor?: string | undefined;
  findings?: FindingsCount | undefined;
  // What the reviewers raised, of which findings holds what the session took.
  raised?: FindingsCount | undefined;
  items?: Finding[] | undefined;
  cut?: number | undefined;
  surface?: string[] | undefined;
  artifactId?: string | undefined;
  durationMs?: number | undefined;
};

export type GateState = {
  gateId: string;
  kind: string;
  status: 'open' | 'resolved';
  headSha: string;
  openedAt: string;
  resolvedAt: string | null;
  decision?: GateDecision | undefined;
  actor?: string | undefined;
  authenticated?: true | undefined;
  summary?: string | undefined;
  step?: string | undefined;
  reason?: string | undefined;
};

export type QuestionState = {
  questionId: string;
  prompt: string;
  status: 'open' | 'answered';
  askedAt: string;
  answeredAt: string | null;
  options?: string[] | undefined;
  step?: string | undefined;
  answer?: string | undefined;
  actor?: string | undefined;
  text?: string | undefined;
};

export type JournalProposalState = {
  id: string;
  fingerprint: string;
  origin?: ProposalOrigin | undefined;
  repo?: string | undefined;
  key?: string | undefined;
  issues?: number[] | undefined;
  title?: string | undefined;
  why?: string | undefined;
  impact?: string | undefined;
  evidence?: string | undefined;
  removal?: boolean | undefined;
  body?: string | undefined;
  status: 'open' | 'filed' | 'dismissed';
  createdAt: string;
  updatedAt: string;
  filedAt?: string | undefined;
  dismissedAt?: string | undefined;
  dismissType?: DismissType | undefined;
  dismissReason?: string | undefined;
  recurrenceOf?: string | undefined;
  issue?: number | null | undefined;
  url?: string | undefined;
};

export type ScoreState = {
  at: string;
  scorer: string;
  label: string;
  score: number;
  passed: boolean;
  reason: string;
  repo: string | null;
  issue: number | null;
  pr: number | null;
  job: string | null;
  sessions: string[];
  judge: JudgeCandidate;
  tokens: ScoreTokens | null;
};

export type EscalationState = {
  fromRisk: Risk;
  toRisk: Risk;
  reason: string;
  at: string;
  changedPaths?: string[] | undefined;
  template?: string | undefined;
  planHash?: string | undefined;
};

// How a worker failed outside its work: it ended without a result file, stalled, or met a GitHub 5xx.
export const WORKER_FAILURES = ['ended without a result file', 'stalled', 'met a GitHub 5xx'] as const;
export type WorkerFailure = (typeof WORKER_FAILURES)[number];
export type RunState = {
  runId: string;
  status: 'open' | 'ended';
  lastSeq: number;
  startedAt: string | null;
  endedAt: string | null;
  repo: string | null;
  issue: number | null;
  pr: number | null;
  // The head the run last pushed to its pull request (pr.pushed), null before its first push.
  prHead: string | null;
  branch: string | null;
  template: string | null;
  // The planHash of template, null for a run that recorded none.
  planHash: string | null;
  // The step the run started at, null for its template's entry.
  entry: string | null;
  // null until the run's ticket has a class (run.classified).
  risk: Risk | null;
  // Why the run gives its ticket back to its start (run.returned), else null.
  returned: string | null;
  taskKeys: string[];
  // The outside tracker of the run's issue, null for an issue of repo; key: that tracker names its issues by key.
  tracker: string | null;
  key: boolean;
  // The issue came from the owner's queue.
  queued: boolean;
  // The run is the watcher's one retry of its issue.
  retry: boolean;
  // The other issues of the batch the run builds with its issue, and the most files it may change, null for a run of one issue.
  batch: { issues: number[]; hardFiles: number } | null;
  jobId: string | null;
  agent: string | null;
  model: string | null;
  effort: string | null;
  // The run's model override per step role (run.started.models), null for a run whose steps run on their risk class's models.
  models: RunModels | null;
  sessionProvider: string | null;
  trigger: string | null;
  dedupKey: string | null;
  triggerEvent: TriggerKind | null;
  parentRunId: string | null;
  // 0 for a run no other run started.
  chainDepth: number;
  // The chain the run is a link of and the flows it still runs after this one; null and none outside a chain.
  chainOf: string | null;
  next: string[];
  outcome: string | null;
  reason: string | null;
  steps: StepState[];
  claim: ClaimState;
  artifacts: ArtifactState[];
  verdicts: VerdictState[];
  gates: Record<string, GateState>;
  questions: Record<string, QuestionState>;
  proposals: Record<string, JournalProposalState>;
  scores: ScoreState[];
  escalations: EscalationState[];
};

// The stages a handback names (claim.released stage): build continues the worker, review starts a review follow-up on the head, merge
// starts no follow-up and leaves the pull request to the merge checks.
export const STAGES = ['build', 'review', 'merge'] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (value: unknown): value is Stage => (STAGES as readonly unknown[]).includes(value);
