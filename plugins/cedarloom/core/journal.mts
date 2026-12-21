// Append-only per-run journal (docs/decisions/0013-flow-templates-and-run-journal.md): schema-checked events in
// $XDG_STATE_HOME/cedarloom/watcher/runs/<runId>/journal.jsonl under journal.jsonl.lock with monotonic seq numbers,
// byte-accurate truncated-tail recovery, one pure state reducer (reduceRun), atomic O_NOFOLLOW regular-file artifact
// copying (<= 5 MiB), generation-fenced claims, and crash-safe idempotent folding into tasks.jsonl, scores.jsonl and proposals.jsonl.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { RISKS, TEMPLATE_ID, TRANSITION_OUTCOMES, type Risk, type TransitionOutcome } from './flow.mts';
import { OVERRIDE_SOURCES, OVERRIDE_STEPS, type RunModels } from './model-override.mts';
import { withLock } from './lock.mts';
import { REPO_NAME, TRACKER_KEY } from './registry.mts';
import { REVIEWER, VERDICT_VALUES as VERDICTS } from './verdict.mts';
import { stateFolder } from './state.mts';

export const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;
export const DEFAULT_LOCK_WAIT_MS = 5_000;

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// A flow trigger's name, and the key of the event a trigger fired on: printable ASCII without a space.
export const TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
export const DEDUP_KEY = /^[\x21-\x7e]{1,256}$/;
// The deepest a chain of runs started by run.ended goes.
export const MAX_CHAIN_DEPTH = 3;
const SAFE_BASENAME = /^[A-Za-z0-9._-]{1,128}$/;
const HASH_HEX = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const isPlanHash = (v: unknown): v is string => typeof v === 'string' && SHA256_HEX.test(v);
const PROPOSAL_ID = /^[a-f0-9]{12}$/;
const TASK_KEY_RE = /^([^#\s]+)#([1-9]\d*)$/;
const ISO_TS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

const STEP_OUTCOMES = ['ok', 'failed', 'skipped', 'stopped'] as const;
const GATE_DECISIONS = ['approved', 'rejected', 'deferred'] as const;
const PROPOSAL_ORIGINS = ['backlog', 'kaizen'] as const;
const TASK_KINDS = ['build', 'follow-up', 'conflict', 'review', 'fix', 'schedule'] as const;
const TASK_OUTCOMES = ['closed', 'failed', 'question', 'refused', 'stopped', 'timed out', 'stalled', 'capped', 'limit', 'taken'] as const;
const WAIT_CAUSES = ['owner', 'limit', 'unwatched', 'ci'] as const;

export type StepOutcome = (typeof STEP_OUTCOMES)[number];
export type VerdictValue = (typeof VERDICTS)[number];
export type GateDecision = (typeof GATE_DECISIONS)[number];
export type ProposalOrigin = (typeof PROPOSAL_ORIGINS)[number];
// Why a proposal was dismissed (wontfix where an event has none): wontfix keeps its fingerprint suppressed; fixed and wrong let a later
// proposal.created of the fingerprint open again as a recurrence (recurrenceOf, the dismissed proposal's id).
export const DISMISS_TYPES = ['wontfix', 'fixed', 'wrong'] as const;
export type DismissType = (typeof DISMISS_TYPES)[number];
// Whether a dismissal lets the fingerprint's next proposal open again.
export const dismissalReturns = (type: DismissType | undefined) => type === 'fixed' || type === 'wrong';

export type FindingsCount = { blocking: number; important: number; minor: number };
export type JudgeCandidate = { agent: string; model: string; effort?: string | undefined };
export type ScoreTokens = { input: number; output: number; cacheWrite: number };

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
      risk: Risk;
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
      // A run a flow trigger started: the trigger's name and the key of the event it fired on, both or neither. chainDepth: from 0 to
      // MAX_CHAIN_DEPTH, 0 by default; from 1, a chained run, with parentRunId the run it follows.
      trigger?: string | undefined;
      dedupKey?: string | undefined;
      parentRunId?: string | undefined;
      chainDepth?: number | undefined;
      // A run of a flow chain (core/flows.mts loadChainById): the chain's id and the flows still to run after this one, in order, each a
      // run of its own on the work this run leaves.
      chainOf?: string | undefined;
      next?: string[] | undefined;
      // The hash of the flow template the run follows (core/flow-plan.mts planHash), so a resumed run follows the plan it started on.
      planHash?: string | undefined;
      // The step a flow run starts at, where it does not start at its template's entry (watcher/flow-runner.mts).
      entry?: string | undefined;
    }
  | ({
      event: 'step.started';
      step: string;
      kind: string;
      agent?: string | undefined;
      model?: string | undefined;
      effort?: string | undefined;
      skill?: string | undefined;
    } & StepPlace)
  | ({
      event: 'step.ended';
      step: string;
      outcome: StepOutcome;
      // The outcome the flow graph moves on by (core/flow.mts TRANSITION_OUTCOMES), for a step that ran to an end (ok or failed): a
      // resumed run replays it instead of running the step again.
      transition?: TransitionOutcome | undefined;
      // A pick merge's chosen fanOut target, which its replay takes again.
      selectedIndex?: number | undefined;
      // How a failed step's worker failed outside its work, which earns its run's issue one retry, as a build worker's.
      failure?: WorkerFailure | undefined;
      reason?: string | undefined;
      durationMs?: number | undefined;
      // The summary a worker step's worker wrote, as checkSummary takes it: untrusted, a later step's text takes it as data.
      summary?: string | undefined;
      // The issues of the run's repository a worker step's worker says it filed, 1 to MAX_FILED, as a chain's next run takes them once
      // the watcher checked each (watcher/issues.mts followChains).
      filed?: number[] | undefined;
    } & StepPlace)
  | {
      event: 'claim.acquired';
      holder: string;
      generation: number;
      taskKeys?: string[] | undefined;
      reason?: string | undefined;
    }
  | {
      event: 'claim.taken';
      generation: number;
    }
  | {
      event: 'claim.released';
      generation: number;
      holder?: string | undefined;
      reason?: string | undefined;
      summary?: string | undefined;
      stage?: Stage | undefined;
    }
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
  | {
      event: 'gate.resolved';
      gateId: string;
      decision: GateDecision;
      actor: string;
      authenticated: true;
      headSha: string;
      reason?: string | undefined;
    }
  | {
      event: 'question.asked';
      questionId: string;
      prompt: string;
      options?: string[] | undefined;
      step?: string | undefined;
    }
  | {
      event: 'question.answered';
      questionId: string;
      answer: string;
      actor?: string | undefined;
      text?: string | undefined;
    }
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
      // A flow run pushed headSha to its branch, whose pull request pr then held it (watcher/flow-runner.mts).
      event: 'pr.pushed';
      pr: number;
      headSha: string;
    }
  | {
      event: 'run.ended';
      outcome: string;
      reason?: string | undefined;
      // One hash of the resolved flow and its gates, the model map and the plugin's skill files the run ran under (core/fingerprint.mts).
      configFingerprint?: string | undefined;
      taskEvent?: TaskIndexEvent | undefined;
    };

export type JournalEvent = { seq: number; at: string } & JournalEventPayload;

// Where a step of a flow run ran, beside its id (core/flow-exec.mts WaitingStep): the parallel branches it ran in, outermost first, each
// "<parallel step>:<branch>", and a fanOut target's index. A step at the run's top level and no target holds neither.
export type StepPlace = { branchPath?: string[] | undefined; target?: number | undefined };
// Whether a step event or state is at place.
export const atPlace = (s: StepPlace, place: StepPlace): boolean => (s.target ?? null) === (place.target ?? null) && (s.branchPath ?? []).join('\0') === (place.branchPath ?? []).join('\0');

export type StepState = StepPlace & {
  step: string;
  kind: string;
  status: 'running' | StepOutcome;
  startedAt: string;
  endedAt: string | null;
  reason?: string | undefined;
  durationMs?: number | undefined;
  transition?: TransitionOutcome | undefined;
  selectedIndex?: number | undefined;
  failure?: WorkerFailure | undefined;
  summary?: string | undefined;
  filed?: number[] | undefined;
  agent?: string | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  skill?: string | undefined;
};

// state: taking from claim.acquired until claim.taken, which records the confirmed exit of the job's worker.
export type ClaimState = {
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
  risk: Risk | null;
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

export type JournalOptions = {
  env?: NodeJS.ProcessEnv | undefined;
  at?: string | undefined;
  lockWaitMs?: number | undefined;
  // appendEvent only: append only while the claim generation of the task (keys) over the runs only names is still generation, and no
  // such run is unreadable that was not in unreadable (taskGeneration).
  fence?: { keys: string[]; generation: number; only: (runId: string) => boolean; unreadable: string[] } | undefined;
};

export type ReadJournalResult = {
  events: JournalEvent[];
  recoveredTail: boolean;
  validBytes: number;
  needsNewline: boolean;
};

export type ActiveClaim = {
  at: string;
  runId: string;
  generation: number;
  holder: string;
};

export type UnreadableRun = {
  runId: string;
  error: string;
};

type FoldedMarkers = {
  tasksSeq: number;
  scoresSeq: number;
  proposalsSeq: number;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isRisk = (v: unknown): v is Risk => typeof v === 'string' && (RISKS as readonly string[]).includes(v);
const riskRank = (r: Risk): number => RISKS.indexOf(r);
const isSafeBasename = (s: unknown): s is string => typeof s === 'string' && SAFE_BASENAME.test(s) && s !== '.' && s !== '..';
// An artifact's id follows a run id's pattern, which the app's artifact query takes (cli/contract/run-show.schema.json).
const isArtifactId = (s: unknown): s is string => typeof s === 'string' && RUN_ID.test(s);

// Strict ISO-8601 timestamp check rejecting calendar rollovers (e.g. 2026-02-30) and 24:00:00 rollover.
export function isValidIsoTimestamp(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = ISO_TS.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (m[8] !== undefined) {
    const tzHour = Number(m[9]);
    const tzMinute = Number(m[10]);
    if (tzHour > 23 || tzMinute > 59) return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return false;
  return Number.isFinite(Date.parse(s));
}

export function validateRunId(runId: string): string {
  if (typeof runId !== 'string' || !RUN_ID.test(runId) || runId === '.' || runId === '..') {
    throw new Error(`invalid runId: ${String(runId)}`);
  }
  return runId;
}

export function normalizeTaskKey(key: string): string {
  if (typeof key !== 'string') throw new Error('taskKey must be a string');
  const trimmed = key.trim();
  const m = TASK_KEY_RE.exec(trimmed);
  // A repository, or an outside tracker's path or key (providers.issueMap), as a tracker's issue is its task.
  if (!m || !TRACKER_KEY.test(m[1] ?? '') || !isPosInt(Number(m[2]))) {
    throw new Error(`invalid taskKey: ${key}`);
  }
  return `${(m[1] ?? '').toLowerCase()}#${Number(m[2])}`;
}

function normalizeTaskKeys(keys: unknown, label: string): string[] {
  if (!Array.isArray(keys)) throw new Error(`${label} must be an array of owner/repo#number`);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keys) {
    const norm = normalizeTaskKey(raw as string);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export const runsRoot = (env: NodeJS.ProcessEnv = process.env): string => join(stateFolder(env), 'watcher', 'runs');
export const runDir = (runId: string, env: NodeJS.ProcessEnv = process.env): string => join(runsRoot(env), validateRunId(runId));
export const journalPath = (runId: string, env: NodeJS.ProcessEnv = process.env): string => join(runDir(runId, env), 'journal.jsonl');
export const artifactsDir = (runId: string, env: NodeJS.ProcessEnv = process.env): string => join(runDir(runId, env), 'artifacts');

// Verifies every directory component from root through segments is a real owner-only directory (no symlink, no group/world
// write bits) and stays contained in root. Assumes the user's XDG state directory hierarchy is owned by the current user (0o700).
function assertTrustedDirStat(path: string, st: Stats): void {
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`${path}: not a real directory`);
  }
  if ((st.mode & 0o022) !== 0) {
    throw new Error(`${path}: directory must not be group- or world-writable`);
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    throw new Error(`${path}: directory is not owned by the current user`);
  }
}

function assertContainedDir(root: string, segments: string[], create: boolean): string | null {
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  let rootStat;
  try {
    rootStat = lstatSync(root);
  } catch (e) {
    if (!create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  assertTrustedDirStat(root, rootStat);
  const realRoot = realpathSync(root);
  let cur = root;
  for (const seg of segments) {
    cur = join(cur, seg);
    if (create) {
      try {
        mkdirSync(cur, { mode: 0o700 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    let st;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if (!create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    assertTrustedDirStat(cur, st);
  }
  const realTarget = realpathSync(cur);
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
    throw new Error(`${cur}: escapes ${root}`);
  }
  return cur;
}

// Reads a regular file safely via O_NOFOLLOW | O_NONBLOCK; returns null on ENOENT.
function readRegularBuffer(file: string): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Reads a regular file up to maxBytes using bounded chunk reads on an O_NOFOLLOW | O_NONBLOCK fd, returning both buffer and stat.
function readBoundedRegularFile(file: string, maxBytes: number): { buf: Buffer; stat: Stats } {
  const fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${file}: not a regular file`);
    if (st.size > maxBytes) throw new Error(`${file}: exceeds ${maxBytes} byte limit`);
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = 65_536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const remaining = maxBytes + 1 - total;
      const toRead = Math.min(chunkSize, remaining);
      const n = readSync(fd, scratch, 0, toRead, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) throw new Error(`${file}: exceeds ${maxBytes} byte limit`);
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    return { buf: Buffer.concat(chunks, total), stat: st };
  } finally {
    closeSync(fd);
  }
}

function appendRegularText(file: string, text: string): void {
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | NOFOLLOW | NONBLOCK, 0o600);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

const REASON_CLASSES = ['no result', 'job folder gone', 'refused', 'rerun', 'github 5xx', 'conflict', 'checks red', 'out of time', 'cap', 'stopped', 'other'] as const;

function validateTaskIndexEvent(v: unknown): TaskIndexEvent {
  if (!isObject(v)) throw new Error('taskEvent must be an object');
  if (!isValidIsoTimestamp(v['at'])) throw new Error('taskEvent.at must be a valid ISO timestamp');
  if (typeof v['repo'] !== 'string' || !REPO_NAME.test(v['repo'])) throw new Error('taskEvent.repo must be owner/repo');
  if (v['issue'] !== null && !isPosInt(v['issue'])) throw new Error('taskEvent.issue must be a positive integer or null');
  if (v['pr'] !== null && !isPosInt(v['pr'])) throw new Error('taskEvent.pr must be a positive integer or null');
  const kind = v['event'];
  if (kind === 'queued' || kind === 'claimed') return v as TaskIndexEvent;
  if (kind === 'ended') {
    if (!isNonEmptyString(v['job'])) throw new Error('taskEvent.job must be non-empty');
    if (typeof v['kind'] !== 'string' || !(TASK_KINDS as readonly string[]).includes(v['kind'])) throw new Error('taskEvent.kind is invalid');
    if (!isValidIsoTimestamp(v['start'])) throw new Error('taskEvent.start must be a valid ISO timestamp');
    if (v['exitAt'] !== null && !isValidIsoTimestamp(v['exitAt'])) throw new Error('taskEvent.exitAt must be a valid ISO timestamp or null');
    if (typeof v['active'] !== 'number' || !Number.isFinite(v['active']) || v['active'] < 0) throw new Error('taskEvent.active must be a non-negative number');
    const waits = v['waits'];
    if (!isObject(waits) || !WAIT_CAUSES.every((c) => typeof waits[c] === 'number' && Number.isFinite(waits[c]) && waits[c] >= 0)) {
      throw new Error('taskEvent.waits must hold non-negative numbers per wait cause');
    }
    if (!Array.isArray(v['ownerWaits']) || !v['ownerWaits'].every((w) => isObject(w) && isValidIsoTimestamp(w['from']) && isValidIsoTimestamp(w['to']))) {
      throw new Error('taskEvent.ownerWaits must be an array of { from, to } ISO intervals');
    }
    if (v['outcome'] !== null && (typeof v['outcome'] !== 'string' || !(TASK_OUTCOMES as readonly string[]).includes(v['outcome']))) {
      throw new Error('taskEvent.outcome is invalid');
    }
    if (!isNonEmptyString(v['sessionProvider'])) throw new Error('taskEvent.sessionProvider must be non-empty');
    if (v['agent'] !== null && typeof v['agent'] !== 'string') throw new Error('taskEvent.agent must be string or null');
    if (v['model'] !== null && typeof v['model'] !== 'string') throw new Error('taskEvent.model must be string or null');
    if (v['effort'] !== null && typeof v['effort'] !== 'string') throw new Error('taskEvent.effort must be string or null');
    if (v['tokens'] !== 'unreadable') {
      if (
        !Array.isArray(v['tokens']) ||
        !v['tokens'].every(
          (t) =>
            isObject(t) &&
            typeof t['agent'] === 'string' &&
            typeof t['model'] === 'string' &&
            (t['account'] === null || typeof t['account'] === 'string') &&
            typeof t['subagent'] === 'boolean' &&
            (t['subagent_type'] === undefined || typeof t['subagent_type'] === 'string') &&
            typeof t['reviewer'] === 'boolean' &&
            isNonNegInt(t['input_tokens']) &&
            isNonNegInt(t['output_tokens']) &&
            isNonNegInt(t['cache_creation_input_tokens']) &&
            isNonNegInt(t['cache_read_input_tokens']),
        )
      ) {
        throw new Error('taskEvent.tokens must be valid Tokens[] or unreadable');
      }
    }
    if (v['sessions'] !== 'unreadable' && (!Array.isArray(v['sessions']) || !v['sessions'].every((s) => typeof s === 'string'))) {
      throw new Error('taskEvent.sessions must be string[] or unreadable');
    }
    if (v['calls'] !== null && v['calls'] !== 'unreadable') {
      const c = v['calls'];
      if (!isObject(c) || !isNonNegInt(c['failed']) || !isNonNegInt(c['repeated'])) {
        throw new Error('taskEvent.calls must be { failed, repeated }, null, or unreadable');
      }
    }
    if (v['first'] !== undefined && !isNonEmptyString(v['first'])) throw new Error('taskEvent.first must be a non-empty string');
    if (v['overridden'] !== undefined && v['overridden'] !== true) throw new Error('taskEvent.overridden must be true');
    if (v['waitedOut'] !== undefined && v['waitedOut'] !== true) throw new Error('taskEvent.waitedOut must be true');
    if (v['modelMismatch'] !== undefined && v['modelMismatch'] !== true) throw new Error('taskEvent.modelMismatch must be true');
    if (v['maxGap'] !== undefined && (typeof v['maxGap'] !== 'number' || !Number.isFinite(v['maxGap']) || v['maxGap'] < 0)) {
      throw new Error('taskEvent.maxGap must be a non-negative number');
    }
    if (v['reason'] !== undefined) {
      const r = v['reason'];
      if (!isObject(r) || typeof r['class'] !== 'string' || !(REASON_CLASSES as readonly string[]).includes(r['class']) || typeof r['text'] !== 'string') {
        throw new Error('taskEvent.reason must be { class, text }');
      }
    }
    if (v['version'] !== undefined && typeof v['version'] !== 'string') throw new Error('taskEvent.version must be a string');
    if (v['tracker'] !== undefined && !isNonEmptyString(v['tracker'])) throw new Error('taskEvent.tracker must be a non-empty string');
    return v as TaskIndexEvent;
  }
  if (kind === 'closed') {
    if (v['state'] !== 'merged' && v['state'] !== 'closed') throw new Error('taskEvent.state must be merged or closed');
    if (!isValidIsoTimestamp(v['pushed']) || !isValidIsoTimestamp(v['opened'])) throw new Error('taskEvent.pushed/opened must be valid ISO timestamps');
    if (
      !Array.isArray(v['ci']) ||
      !v['ci'].every((c) => isObject(c) && isValidIsoTimestamp(c['start']) && isValidIsoTimestamp(c['end']) && (c['result'] === 'red' || c['result'] === 'green'))
    ) {
      throw new Error('taskEvent.ci must be an array of { start, end, result }');
    }
    if (
      !Array.isArray(v['reviews']) ||
      !v['reviews'].every(
        (r) =>
          isObject(r) &&
          isValidIsoTimestamp(r['start']) &&
          isValidIsoTimestamp(r['end']) &&
          isObject(r['findings']) &&
          isNonNegInt(r['findings']['blocking']) &&
          isNonNegInt(r['findings']['important']) &&
          isNonNegInt(r['findings']['minor']),
      )
    ) {
      throw new Error('taskEvent.reviews must be an array of { start, end, findings }');
    }
    if (!isNonNegInt(v['questions'])) throw new Error('taskEvent.questions must be a non-negative integer');
    if (
      !Array.isArray(v['owner']) ||
      !v['owner'].every((s) => isObject(s) && isValidIsoTimestamp(s['start']) && (s['end'] === null || isValidIsoTimestamp(s['end'])))
    ) {
      throw new Error('taskEvent.owner must be an array of { start, end } spans');
    }
    if (v['mergeCommit'] !== undefined && v['mergeCommit'] !== null && !isNonEmptyString(v['mergeCommit'])) {
      throw new Error('taskEvent.mergeCommit must be a non-empty string or null');
    }
    if (v['bots'] !== undefined && (!Array.isArray(v['bots']) || !v['bots'].every((b) => isObject(b) && isNonEmptyString(b['bot']) && typeof b['addressed'] === 'boolean'))) {
      throw new Error('taskEvent.bots must be an array of { bot, addressed }');
    }
    return v as TaskIndexEvent;
  }
  if (kind === 'reverted') {
    if (!isNonEmptyString(v['merge']) || !isNonEmptyString(v['commit'])) throw new Error('taskEvent.merge/commit must be non-empty');
    return v as TaskIndexEvent;
  }
  throw new Error(`unknown taskEvent.event: ${String(kind)}`);
}

// The stages a handback names (claim.released stage): build continues the worker, review starts a review follow-up on the head, merge
// starts no follow-up and leaves the pull request to the merge checks.
export const STAGES = ['build', 'review', 'merge'] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (value: unknown): value is Stage => (STAGES as readonly unknown[]).includes(value);

// The longest handback summary a claim.released event holds.
export const MAX_SUMMARY = 2000;
// The most issues one step's worker may name as filed: a split files three parts at most, with room to spare.
export const MAX_FILED = 10;
// A list of filed issue numbers: 1 to MAX_FILED different positive whole numbers.
export function checkFiled(value: unknown): void {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FILED || !value.every(isPosInt) || new Set(value).size !== value.length) throw new Error(`filed must list 1 to ${MAX_FILED} different issue numbers`);
}

// Throws unless value is a handback summary or a worker step's summary: text of at most MAX_SUMMARY characters with no control character but newline and tab.
export function checkSummary(value: unknown): void {
  if (typeof value !== 'string' || value.length > MAX_SUMMARY || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value)) {
    throw new Error(`summary must be text of at most ${MAX_SUMMARY} characters, without control characters but newline and tab`);
  }
}

// A step event's place (StepPlace): branchPath a non-empty list of non-empty strings, target a non-negative safe integer.
function checkPlace(raw: Record<string, unknown>, name: string): void {
  const path = raw['branchPath'];
  if (path !== undefined && (!Array.isArray(path) || !path.length || !path.every(isNonEmptyString))) throw new Error(`${name}.branchPath must be a non-empty list of non-empty strings`);
  if (raw['target'] !== undefined && !isNonNegInt(raw['target'])) throw new Error(`${name}.target must be a non-negative safe integer`);
}

// A run.started.models value: per step role { candidates (each { agent, model, effort? }), from, by?, asked (texts) }, and ignored
// ({ what, why } each); short strings without a control character, as a brief and the app show them.
const TEXT = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,300}$/u;
function checkModels(models: unknown): void {
  const bad = (why: string) => new Error(`run.started.models${why}`);
  if (typeof models !== 'object' || models === null || Array.isArray(models)) throw bad(' must be an object');
  const m = models as Record<string, unknown>;
  for (const key of Object.keys(m)) if (key !== 'ignored' && !(OVERRIDE_STEPS as readonly string[]).includes(key)) throw bad(` has an unknown key ${key}`);
  const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((t) => typeof t === 'string' && TEXT.test(t));
  for (const step of OVERRIDE_STEPS) {
    const s = m[step] as Record<string, unknown> | undefined;
    if (s === undefined) continue;
    const candidates = s['candidates'];
    if (!Array.isArray(candidates) || !candidates.length || !candidates.every((c) => typeof c === 'object' && c !== null && TEXT.test(String((c as Record<string, unknown>)['agent'] ?? '')) && TEXT.test(String((c as Record<string, unknown>)['model'] ?? '')) && ((c as Record<string, unknown>)['effort'] === undefined || TEXT.test(String((c as Record<string, unknown>)['effort']))))) throw bad(`.${step}.candidates must be a non-empty list of { agent, model, effort? }`);
    if (!(OVERRIDE_SOURCES as readonly string[]).includes(s['from'] as string)) throw bad(`.${step}.from must be one of ${OVERRIDE_SOURCES.join(', ')}`);
    if (s['by'] !== undefined && !(typeof s['by'] === 'string' && TEXT.test(s['by']))) throw bad(`.${step}.by must be a login`);
    if (!texts(s['asked'])) throw bad(`.${step}.asked must be a non-empty list of texts`);
  }
  const ignored = m['ignored'];
  if (ignored !== undefined && !(Array.isArray(ignored) && ignored.every((i) => typeof i === 'object' && i !== null && texts([(i as Record<string, unknown>)['what']]) && texts([(i as Record<string, unknown>)['why']])))) throw bad('.ignored must be a list of { what, why }');
}

function checkOptionalString(obj: Record<string, unknown>, key: string, nonEmpty = false): void {
  const val = obj[key];
  if (val === undefined) return;
  if (typeof val !== 'string' || (nonEmpty && val.trim().length === 0)) {
    throw new Error(`${key} must be a${nonEmpty ? ' non-empty' : ''} string`);
  }
}

// Validates a complete stored JournalEvent (envelope + variant payload) on both append and read.
export function validateJournalEvent(raw: unknown): JournalEvent {
  if (!isObject(raw)) throw new Error('journal event must be a JSON object');
  if (!isPosInt(raw['seq'])) throw new Error('seq must be a positive safe integer');
  if (!isValidIsoTimestamp(raw['at'])) throw new Error('at must be a valid ISO-8601 timestamp');
  const event = raw['event'];
  if (typeof event !== 'string') throw new Error('event must be a string');

  switch (event) {
    case 'run.started': {
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('run.started.repo must be owner/repo');
      if (!isNonEmptyString(raw['template'])) throw new Error('run.started.template must be non-empty');
      if (!isRisk(raw['risk'])) throw new Error('run.started.risk must be routine, elevated, or critical');
      if (raw['issue'] !== undefined && raw['issue'] !== null && !isPosInt(raw['issue'])) throw new Error('run.started.issue must be a positive integer or null');
      if (raw['pr'] !== undefined && raw['pr'] !== null && !isPosInt(raw['pr'])) throw new Error('run.started.pr must be a positive integer or null');
      const taskKeys = raw['taskKeys'] !== undefined ? normalizeTaskKeys(raw['taskKeys'], 'run.started.taskKeys') : undefined;
      for (const k of ['branch', 'jobId', 'agent', 'model', 'effort', 'sessionProvider']) checkOptionalString(raw, k);
      if (raw['tracker'] !== undefined && (typeof raw['tracker'] !== 'string' || !TRACKER_KEY.test(raw['tracker']) || raw['issue'] === undefined || raw['issue'] === null)) throw new Error('run.started.tracker must be a tracker key, with an issue');
      if (raw['key'] !== undefined && (raw['key'] !== true || raw['tracker'] === undefined)) throw new Error('run.started.key must be true, with a tracker');
      if (raw['queued'] !== undefined && (raw['queued'] !== true || raw['issue'] === undefined || raw['issue'] === null)) throw new Error('run.started.queued must be true, with an issue');
      if (raw['retry'] !== undefined && (raw['retry'] !== true || raw['issue'] === undefined || raw['issue'] === null)) throw new Error('run.started.retry must be true, with an issue');
      const group = raw['batch'];
      const others = isObject(group) ? group['issues'] : undefined;
      if (group !== undefined && !(isObject(group) && isPosInt(group['hardFiles']) && isPosInt(raw['issue']) && Array.isArray(others) && others.length >= 1 && others.every(isPosInt) && new Set([...others, raw['issue']]).size === others.length + 1)) throw new Error('run.started.batch must list issues other than the run\'s issue, with a hardFiles of a positive integer');
      if (raw['trigger'] !== undefined && (typeof raw['trigger'] !== 'string' || !TRIGGER_NAME.test(raw['trigger']))) throw new Error('run.started.trigger must be a trigger name');
      if (raw['dedupKey'] !== undefined && (typeof raw['dedupKey'] !== 'string' || !DEDUP_KEY.test(raw['dedupKey']))) throw new Error('run.started.dedupKey must be 1 to 256 printable ASCII characters without a space');
      if ((raw['trigger'] === undefined) !== (raw['dedupKey'] === undefined)) throw new Error('run.started.trigger and run.started.dedupKey go together');
      if (raw['parentRunId'] !== undefined && (typeof raw['parentRunId'] !== 'string' || !RUN_ID.test(raw['parentRunId']))) throw new Error('run.started.parentRunId must be a run id');
      const depth = raw['chainDepth'];
      if (depth !== undefined && !(isNonNegInt(depth) && depth <= MAX_CHAIN_DEPTH)) throw new Error(`run.started.chainDepth must be an integer from 0 to ${MAX_CHAIN_DEPTH}`);
      if ((raw['parentRunId'] !== undefined) !== ((depth ?? 0) > 0)) throw new Error('run.started.parentRunId goes with a chainDepth of 1 or more, and only with one');
      if (raw['chainOf'] !== undefined && (typeof raw['chainOf'] !== 'string' || !TEMPLATE_ID.test(raw['chainOf']))) throw new Error('run.started.chainOf must be a flow id');
      const next = raw['next'];
      if (next !== undefined && !(Array.isArray(next) && next.length >= 1 && next.length <= 2 && next.every((t) => typeof t === 'string' && TEMPLATE_ID.test(t)))) throw new Error('run.started.next must list 1 or 2 flow ids');
      if ((next !== undefined) && raw['chainOf'] === undefined) throw new Error('run.started.next goes with chainOf');
      if (raw['planHash'] !== undefined && !isPlanHash(raw['planHash'])) throw new Error('run.started.planHash must be 64 lowercase hex characters');
      checkOptionalString(raw, 'entry', true);
      if (raw['models'] !== undefined) checkModels(raw['models']);
      return (taskKeys !== undefined ? { ...raw, taskKeys } : raw) as JournalEvent;
    }
    case 'step.started': {
      if (!isNonEmptyString(raw['step'])) throw new Error('step.started.step must be non-empty');
      if (!isNonEmptyString(raw['kind'])) throw new Error('step.started.kind must be non-empty');
      for (const k of ['agent', 'model', 'effort', 'skill']) checkOptionalString(raw, k);
      checkPlace(raw, 'step.started');
      return raw as JournalEvent;
    }
    case 'step.ended': {
      if (!isNonEmptyString(raw['step'])) throw new Error('step.ended.step must be non-empty');
      if (typeof raw['outcome'] !== 'string' || !(STEP_OUTCOMES as readonly string[]).includes(raw['outcome'])) {
        throw new Error('step.ended.outcome is invalid');
      }
      if (raw['transition'] !== undefined) {
        if (typeof raw['transition'] !== 'string' || !(TRANSITION_OUTCOMES as readonly string[]).includes(raw['transition'])) throw new Error('step.ended.transition is invalid');
        // A step stopped or skipped did not run to an end: a resumed run must run it.
        if (raw['outcome'] !== 'ok' && raw['outcome'] !== 'failed') throw new Error('step.ended.transition goes only with the outcome ok or failed');
      }
      checkOptionalString(raw, 'reason');
      if (raw['durationMs'] !== undefined && (typeof raw['durationMs'] !== 'number' || !Number.isFinite(raw['durationMs']) || raw['durationMs'] < 0)) {
        throw new Error('step.ended.durationMs must be a non-negative finite number');
      }
      if (raw['selectedIndex'] !== undefined && (!isNonNegInt(raw['selectedIndex']) || raw['transition'] === undefined)) throw new Error('step.ended.selectedIndex must be a non-negative safe integer, with a transition');
      if (raw['failure'] !== undefined && (!(WORKER_FAILURES as readonly unknown[]).includes(raw['failure']) || raw['transition'] !== 'fail')) throw new Error(`step.ended.failure must be one of ${WORKER_FAILURES.join(', ')}, with transition fail`);
      if (raw['summary'] !== undefined) checkSummary(raw['summary']);
      if (raw['filed'] !== undefined) checkFiled(raw['filed']);
      checkPlace(raw, 'step.ended');
      return raw as JournalEvent;
    }
    case 'claim.acquired': {
      if (!isNonEmptyString(raw['holder'])) throw new Error('claim.acquired.holder must be non-empty');
      if (!isPosInt(raw['generation'])) throw new Error('claim.acquired.generation must be a positive safe integer');
      const taskKeys = raw['taskKeys'] !== undefined ? normalizeTaskKeys(raw['taskKeys'], 'claim.acquired.taskKeys') : undefined;
      checkOptionalString(raw, 'reason');
      return (taskKeys !== undefined ? { ...raw, taskKeys } : raw) as JournalEvent;
    }
    case 'claim.taken': {
      if (!isPosInt(raw['generation'])) throw new Error('claim.taken.generation must be a positive safe integer');
      return raw as JournalEvent;
    }
    case 'claim.released': {
      if (!isPosInt(raw['generation'])) throw new Error('claim.released.generation must be a positive safe integer');
      checkOptionalString(raw, 'holder', true);
      checkOptionalString(raw, 'reason');
      if (raw['summary'] !== undefined) checkSummary(raw['summary']);
      if (raw['stage'] !== undefined && !isStage(raw['stage'])) throw new Error(`claim.released.stage must be one of ${STAGES.join(', ')}`);
      return raw as JournalEvent;
    }
    case 'artifact.recorded': {
      if (!isArtifactId(raw['id'])) throw new Error('artifact.recorded.id must be a letter or digit, then at most 127 letters, digits, ".", "_" or "-"');
      if (!isSafeBasename(raw['name'])) throw new Error('artifact.recorded.name must be a safe basename');
      if (!isNonEmptyString(raw['kind'])) throw new Error('artifact.recorded.kind must be non-empty');
      if (typeof raw['sha256'] !== 'string' || !SHA256_HEX.test(raw['sha256'])) throw new Error('artifact.recorded.sha256 must be 64 lowercase hex');
      if (!isNonNegInt(raw['bytes']) || raw['bytes'] > MAX_ARTIFACT_BYTES) throw new Error(`artifact.recorded.bytes must be 0..${MAX_ARTIFACT_BYTES}`);
      const expectedPath = `artifacts/${raw['sha256']}-${raw['name']}`;
      if (raw['path'] !== expectedPath) throw new Error(`artifact.recorded.path must equal ${expectedPath}`);
      checkOptionalString(raw, 'step', true);
      return raw as JournalEvent;
    }
    case 'verdict.recorded': {
      if (!isNonEmptyString(raw['step'])) throw new Error('verdict.recorded.step must be non-empty');
      if (!isNonEmptyString(raw['reviewer'])) throw new Error('verdict.recorded.reviewer must be non-empty');
      if (typeof raw['verdict'] !== 'string' || !(VERDICTS as readonly string[]).includes(raw['verdict'])) throw new Error('verdict.recorded.verdict is invalid');
      if (raw['verdict'] === 'needs-human' ? typeof raw['reason'] !== 'string' || !REVIEWER.test(raw['reason']) : raw['reason'] !== undefined) throw new Error('verdict.recorded.reason is invalid');
      if (typeof raw['treeSha'] !== 'string' || !HASH_HEX.test(raw['treeSha'])) throw new Error('verdict.recorded.treeSha must be 40 or 64 hex');
      if (typeof raw['baseSha'] !== 'string' || !HASH_HEX.test(raw['baseSha'])) throw new Error('verdict.recorded.baseSha must be 40 or 64 hex');
      if (raw['headSha'] !== undefined && (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha']))) throw new Error('verdict.recorded.headSha must be 40 or 64 hex');
      if (!isNonEmptyString(raw['ruleHash'])) throw new Error('verdict.recorded.ruleHash must be non-empty');
      checkOptionalString(raw, 'vendor', true);
      checkOptionalString(raw, 'artifactId', true);
      if (raw['durationMs'] !== undefined && !isNonNegInt(raw['durationMs'])) throw new Error('verdict.recorded.durationMs must be a non-negative integer');
      for (const key of ['findings', 'raised']) {
        const f = raw[key];
        if (f !== undefined && (!isObject(f) || !isNonNegInt(f['blocking']) || !isNonNegInt(f['important']) || !isNonNegInt(f['minor']))) {
          throw new Error(`verdict.recorded.${key} must hold non-negative integer blocking, important, minor`);
        }
      }
      return raw as JournalEvent;
    }
    case 'gate.opened': {
      if (!isNonEmptyString(raw['gateId'])) throw new Error('gate.opened.gateId must be non-empty');
      if (!isNonEmptyString(raw['kind'])) throw new Error('gate.opened.kind must be non-empty');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('gate.opened.headSha must be 40 or 64 hex');
      checkOptionalString(raw, 'summary');
      checkOptionalString(raw, 'step', true);
      return raw as JournalEvent;
    }
    case 'gate.resolved': {
      if (!isNonEmptyString(raw['gateId'])) throw new Error('gate.resolved.gateId must be non-empty');
      if (typeof raw['decision'] !== 'string' || !(GATE_DECISIONS as readonly string[]).includes(raw['decision'])) throw new Error('gate.resolved.decision is invalid');
      if (!isNonEmptyString(raw['actor'])) throw new Error('gate.resolved.actor must be non-empty');
      if (raw['authenticated'] !== true) throw new Error('gate.resolved.authenticated must be true');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('gate.resolved.headSha must be 40 or 64 hex');
      checkOptionalString(raw, 'reason');
      return raw as JournalEvent;
    }
    case 'question.asked': {
      if (!isNonEmptyString(raw['questionId'])) throw new Error('question.asked.questionId must be non-empty');
      if (!isNonEmptyString(raw['prompt'])) throw new Error('question.asked.prompt must be non-empty');
      if (raw['options'] !== undefined && (!Array.isArray(raw['options']) || !raw['options'].every((o) => typeof o === 'string'))) {
        throw new Error('question.asked.options must be string[]');
      }
      checkOptionalString(raw, 'step', true);
      return raw as JournalEvent;
    }
    case 'question.answered': {
      if (!isNonEmptyString(raw['questionId'])) throw new Error('question.answered.questionId must be non-empty');
      if (!isNonEmptyString(raw['answer'])) throw new Error('question.answered.answer must be non-empty');
      checkOptionalString(raw, 'actor', true);
      checkOptionalString(raw, 'text');
      return raw as JournalEvent;
    }
    case 'proposal.created': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error('proposal.created.id must be 12 lowercase hex');
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error('proposal.created.fingerprint must be 64 lowercase hex');
      if (typeof raw['origin'] !== 'string' || !(PROPOSAL_ORIGINS as readonly string[]).includes(raw['origin'])) throw new Error('proposal.created.origin is invalid');
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('proposal.created.repo must be owner/repo');
      if (!isNonEmptyString(raw['key'])) throw new Error('proposal.created.key must be non-empty');
      for (const k of ['title', 'why', 'impact', 'evidence', 'body']) {
        if (typeof raw[k] !== 'string') throw new Error(`proposal.created.${k} must be a string`);
      }
      if (typeof raw['removal'] !== 'boolean') throw new Error('proposal.created.removal must be boolean');
      if (raw['issues'] !== undefined) {
        const issues = raw['issues'];
        if (!Array.isArray(issues) || !issues.every(isPosInt) || new Set(issues).size !== issues.length) {
          throw new Error('proposal.created.issues must be distinct positive integers');
        }
      }
      if (raw['recurrenceOf'] !== undefined && (typeof raw['recurrenceOf'] !== 'string' || !PROPOSAL_ID.test(raw['recurrenceOf']))) throw new Error('proposal.created.recurrenceOf must be 12 lowercase hex');
      return raw as JournalEvent;
    }
    case 'proposal.filed': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error('proposal.filed.id must be 12 lowercase hex');
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error('proposal.filed.fingerprint must be 64 lowercase hex');
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('proposal.filed.repo must be owner/repo');
      if (raw['issue'] !== null && !isPosInt(raw['issue'])) throw new Error('proposal.filed.issue must be a positive integer or null');
      if (!isNonEmptyString(raw['url'])) throw new Error('proposal.filed.url must be non-empty');
      return raw as JournalEvent;
    }
    case 'proposal.dismissed':
    case 'proposal.undismissed': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error(`${event}.id must be 12 lowercase hex`);
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error(`${event}.fingerprint must be 64 lowercase hex`);
      checkOptionalString(raw, 'reason');
      if (event === 'proposal.dismissed' && raw['type'] !== undefined && !(DISMISS_TYPES as readonly unknown[]).includes(raw['type'])) throw new Error(`proposal.dismissed.type must be one of ${DISMISS_TYPES.join(', ')}`);
      return raw as JournalEvent;
    }
    case 'proposal.linked': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error('proposal.linked.id must be 12 lowercase hex');
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error('proposal.linked.fingerprint must be 64 lowercase hex');
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('proposal.linked.repo must be owner/repo');
      if (!isPosInt(raw['issue'])) throw new Error('proposal.linked.issue must be a positive integer');
      checkOptionalString(raw, 'url', true);
      return raw as JournalEvent;
    }
    case 'score.recorded': {
      if (!isNonEmptyString(raw['scorer'])) throw new Error('score.recorded.scorer must be non-empty');
      if (typeof raw['label'] !== 'string') throw new Error('score.recorded.label must be a string');
      if (typeof raw['score'] !== 'number' || !Number.isFinite(raw['score'])) throw new Error('score.recorded.score must be a finite number');
      if (typeof raw['passed'] !== 'boolean') throw new Error('score.recorded.passed must be boolean');
      if (typeof raw['reason'] !== 'string') throw new Error('score.recorded.reason must be a string');
      if (raw['repo'] !== null && (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo']))) throw new Error('score.recorded.repo must be owner/repo or null');
      if (raw['issue'] !== null && !isPosInt(raw['issue'])) throw new Error('score.recorded.issue must be a positive integer or null');
      if (raw['pr'] !== null && !isPosInt(raw['pr'])) throw new Error('score.recorded.pr must be a positive integer or null');
      if (raw['job'] !== null && !isNonEmptyString(raw['job'])) throw new Error('score.recorded.job must be non-empty string or null');
      if (!Array.isArray(raw['sessions']) || !raw['sessions'].every((s) => typeof s === 'string')) throw new Error('score.recorded.sessions must be string[]');
      if (!isObject(raw['judge']) || !isNonEmptyString(raw['judge']['agent']) || !isNonEmptyString(raw['judge']['model'])) {
        throw new Error('score.recorded.judge must hold agent and model');
      }
      checkOptionalString(raw['judge'], 'effort', true);
      if (raw['tokens'] !== null) {
        const t = raw['tokens'];
        if (!isObject(t) || !isNonNegInt(t['input']) || !isNonNegInt(t['output']) || !isNonNegInt(t['cacheWrite'])) {
          throw new Error('score.recorded.tokens must hold non-negative integer input, output, cacheWrite or be null');
        }
      }
      return raw as JournalEvent;
    }
    case 'run.escalated': {
      if (!isRisk(raw['fromRisk']) || !isRisk(raw['toRisk'])) throw new Error('run.escalated.fromRisk/toRisk must be valid risks');
      // The same risk escalates only to another template, whose gates the runner found tighter.
      if (riskRank(raw['toRisk']) < riskRank(raw['fromRisk']) || (raw['toRisk'] === raw['fromRisk'] && raw['template'] === undefined)) throw new Error('run.escalated cannot downgrade, or keep the same risk without another template');
      if (!isNonEmptyString(raw['reason'])) throw new Error('run.escalated.reason must be non-empty');
      if (raw['changedPaths'] !== undefined && (!Array.isArray(raw['changedPaths']) || !raw['changedPaths'].every((p) => typeof p === 'string'))) {
        throw new Error('run.escalated.changedPaths must be string[]');
      }
      if (raw['template'] !== undefined && !isNonEmptyString(raw['template'])) throw new Error('run.escalated.template must be non-empty');
      if (raw['planHash'] !== undefined && !isPlanHash(raw['planHash'])) throw new Error('run.escalated.planHash must be 64 lowercase hex characters');
      if (raw['template'] !== undefined && raw['planHash'] === undefined) throw new Error('run.escalated.template goes with its planHash');
      return raw as JournalEvent;
    }
    case 'pr.pushed': {
      if (!isPosInt(raw['pr'])) throw new Error('pr.pushed.pr must be a positive integer');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('pr.pushed.headSha must be 40 or 64 hex');
      return raw as JournalEvent;
    }
    case 'run.ended': {
      if (!isNonEmptyString(raw['outcome'])) throw new Error('run.ended.outcome must be non-empty');
      checkOptionalString(raw, 'reason');
      checkOptionalString(raw, 'configFingerprint');
      if (raw['taskEvent'] !== undefined) validateTaskIndexEvent(raw['taskEvent']);
      return raw as JournalEvent;
    }
    default:
      throw new Error(`unknown journal event: ${event}`);
  }
}

export function initialRunState(runId: string): RunState {
  validateRunId(runId);
  return {
    runId,
    status: 'open',
    lastSeq: 0,
    startedAt: null,
    endedAt: null,
    repo: null,
    issue: null,
    pr: null,
    prHead: null,
    branch: null,
    template: null,
    planHash: null,
    entry: null,
    risk: null,
    taskKeys: [],
    tracker: null,
    key: false,
    queued: false,
    retry: false,
    batch: null,
    jobId: null,
    agent: null,
    model: null,
    effort: null,
    models: null,
    sessionProvider: null,
    trigger: null,
    dedupKey: null,
    parentRunId: null,
    chainDepth: 0,
    chainOf: null,
    next: [],
    outcome: null,
    reason: null,
    steps: [],
    claim: { active: false, state: null, holder: null, generation: 0, acquiredAt: null, releasedAt: null, taskKeys: [], stage: null },
    artifacts: [],
    verdicts: [],
    gates: {},
    questions: {},
    proposals: {},
    scores: [],
    escalations: [],
  };
}

// Single pure transition function enforced identically by both reduceRun() and appendEventLocked().
export function applyEvent(state: RunState, event: JournalEvent): RunState {
  if (event.seq !== state.lastSeq + 1) {
    throw new Error(`non-monotonic seq: expected ${state.lastSeq + 1}, got ${event.seq}`);
  }
  if (state.status === 'ended') {
    throw new Error(`run ${state.runId}: already ended; cannot apply ${event.event}`);
  }
  if (event.event === 'run.started') {
    if (state.lastSeq !== 0 || state.startedAt !== null) {
      throw new Error(`run ${state.runId}: run.started must be the first and only start event`);
    }
    const taskKeys = event.taskKeys ? normalizeTaskKeys(event.taskKeys, 'run.started.taskKeys') : [];
    return {
      ...state,
      lastSeq: event.seq,
      startedAt: event.at,
      repo: event.repo,
      issue: event.issue ?? null,
      pr: event.pr ?? null,
      branch: event.branch ?? null,
      template: event.template,
      planHash: event.planHash ?? null,
      entry: event.entry ?? null,
      risk: event.risk,
      taskKeys,
      tracker: event.tracker ?? null,
      key: event.key === true,
      queued: event.queued === true,
      retry: event.retry === true,
      batch: event.batch ?? null,
      jobId: event.jobId ?? null,
      agent: event.agent ?? null,
      model: event.model ?? null,
      effort: event.effort ?? null,
      models: event.models ?? null,
      sessionProvider: event.sessionProvider ?? null,
      trigger: event.trigger ?? null,
      dedupKey: event.dedupKey ?? null,
      parentRunId: event.parentRunId ?? null,
      chainDepth: event.chainDepth ?? 0,
      chainOf: event.chainOf ?? null,
      next: event.next ?? [],
    };
  }
  if (state.startedAt === null) {
    throw new Error(`run ${state.runId}: ${event.event} requires run.started first`);
  }

  switch (event.event) {
    case 'step.started': {
      const nextStep: StepState = {
        step: event.step,
        kind: event.kind,
        status: 'running',
        startedAt: event.at,
        endedAt: null,
        ...(event.agent !== undefined ? { agent: event.agent } : {}),
        ...(event.model !== undefined ? { model: event.model } : {}),
        ...(event.effort !== undefined ? { effort: event.effort } : {}),
        ...(event.skill !== undefined ? { skill: event.skill } : {}),
        ...(event.branchPath !== undefined ? { branchPath: [...event.branchPath] } : {}),
        ...(event.target !== undefined ? { target: event.target } : {}),
      };
      return { ...state, lastSeq: event.seq, steps: [...state.steps, nextStep] };
    }
    case 'step.ended': {
      let idx = -1;
      for (let i = state.steps.length - 1; i >= 0; i--) {
        const s = state.steps[i];
        if (s && s.step === event.step && s.status === 'running' && atPlace(s, event)) {
          idx = i;
          break;
        }
      }
      if (idx === -1) throw new Error(`run ${state.runId}: step.ended for ${event.step} with no running step`);
      const prev = state.steps[idx]!;
      const updated: StepState = {
        ...prev,
        status: event.outcome,
        endedAt: event.at,
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
        ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
        ...(event.transition !== undefined ? { transition: event.transition } : {}),
        ...(event.selectedIndex !== undefined ? { selectedIndex: event.selectedIndex } : {}),
        ...(event.failure !== undefined ? { failure: event.failure } : {}),
        ...(event.summary !== undefined ? { summary: event.summary } : {}),
        ...(event.filed !== undefined ? { filed: event.filed } : {}),
      };
      const steps = [...state.steps.slice(0, idx), updated, ...state.steps.slice(idx + 1)];
      return { ...state, lastSeq: event.seq, steps };
    }
    case 'claim.acquired': {
      if (state.claim.active) throw new Error(`run ${state.runId}: claim already active at generation ${state.claim.generation}`);
      if (event.generation !== state.claim.generation + 1) {
        throw new Error(`run ${state.runId}: claim generation must be ${state.claim.generation + 1}, got ${event.generation}`);
      }
      const claimKeys = event.taskKeys ? normalizeTaskKeys(event.taskKeys, 'claim.acquired.taskKeys') : [];
      const mergedTaskKeys = [...new Set([...state.taskKeys, ...claimKeys])];
      return {
        ...state,
        lastSeq: event.seq,
        taskKeys: mergedTaskKeys,
        claim: {
          active: true,
          state: 'taking',
          holder: event.holder,
          generation: event.generation,
          acquiredAt: event.at,
          releasedAt: null,
          taskKeys: claimKeys,
          stage: null,
        },
      };
    }
    case 'claim.taken': {
      if (!state.claim.active || state.claim.state !== 'taking') throw new Error(`run ${state.runId}: no claim taking to record taken`);
      if (event.generation !== state.claim.generation) {
        throw new Error(`run ${state.runId}: stale claim taken generation ${event.generation}, current is ${state.claim.generation}`);
      }
      return { ...state, lastSeq: event.seq, claim: { ...state.claim, state: 'taken' } };
    }
    case 'claim.released': {
      if (!state.claim.active) throw new Error(`run ${state.runId}: no active claim to release`);
      if (event.generation !== state.claim.generation) {
        throw new Error(`run ${state.runId}: stale claim release generation ${event.generation}, current is ${state.claim.generation}`);
      }
      return {
        ...state,
        lastSeq: event.seq,
        claim: {
          ...state.claim,
          active: false,
          releasedAt: event.at,
          stage: event.stage ?? null,
        },
      };
    }
    case 'artifact.recorded': {
      const artifact: ArtifactState = {
        id: event.id,
        name: event.name,
        kind: event.kind,
        sha256: event.sha256,
        bytes: event.bytes,
        path: event.path,
        recordedAt: event.at,
        ...(event.step !== undefined ? { step: event.step } : {}),
      };
      return { ...state, lastSeq: event.seq, artifacts: [...state.artifacts, artifact] };
    }
    case 'verdict.recorded': {
      const verdict: VerdictState = {
        step: event.step,
        reviewer: event.reviewer,
        verdict: event.verdict,
        ...(event.reason ? { reason: event.reason } : {}),
        treeSha: event.treeSha,
        baseSha: event.baseSha,
        ...(event.headSha !== undefined ? { headSha: event.headSha } : {}),
        ruleHash: event.ruleHash,
        recordedAt: event.at,
        ...(event.vendor !== undefined ? { vendor: event.vendor } : {}),
        ...(event.findings !== undefined ? { findings: { ...event.findings } } : {}),
        ...(event.raised !== undefined ? { raised: { ...event.raised } } : {}),
        ...(event.artifactId !== undefined ? { artifactId: event.artifactId } : {}),
        ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      };
      return { ...state, lastSeq: event.seq, verdicts: [...state.verdicts, verdict] };
    }
    case 'gate.opened': {
      if (Object.hasOwn(state.gates, event.gateId)) {
        throw new Error(`run ${state.runId}: gate ${event.gateId} already exists`);
      }
      const gate: GateState = {
        gateId: event.gateId,
        kind: event.kind,
        status: 'open',
        headSha: event.headSha,
        openedAt: event.at,
        resolvedAt: null,
        ...(event.summary !== undefined ? { summary: event.summary } : {}),
        ...(event.step !== undefined ? { step: event.step } : {}),
      };
      return { ...state, lastSeq: event.seq, gates: { ...state.gates, [event.gateId]: gate } };
    }
    case 'gate.resolved': {
      const existing = Object.hasOwn(state.gates, event.gateId) ? state.gates[event.gateId] : undefined;
      if (!existing) throw new Error(`run ${state.runId}: gate ${event.gateId} not found`);
      if (existing.status !== 'open') throw new Error(`run ${state.runId}: gate ${event.gateId} is already resolved`);
      if (!event.authenticated) throw new Error(`run ${state.runId}: gate ${event.gateId} requires authenticated owner`);
      if (event.headSha !== existing.headSha) {
        throw new Error(`run ${state.runId}: gate ${event.gateId} headSha mismatch (${event.headSha} !== ${existing.headSha})`);
      }
      const resolved: GateState = {
        ...existing,
        status: 'resolved',
        resolvedAt: event.at,
        decision: event.decision,
        actor: event.actor,
        authenticated: true,
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
      };
      return { ...state, lastSeq: event.seq, gates: { ...state.gates, [event.gateId]: resolved } };
    }
    case 'question.asked': {
      if (Object.hasOwn(state.questions, event.questionId)) {
        throw new Error(`run ${state.runId}: question ${event.questionId} already exists`);
      }
      const q: QuestionState = {
        questionId: event.questionId,
        prompt: event.prompt,
        status: 'open',
        askedAt: event.at,
        answeredAt: null,
        ...(event.options !== undefined ? { options: [...event.options] } : {}),
        ...(event.step !== undefined ? { step: event.step } : {}),
      };
      return { ...state, lastSeq: event.seq, questions: { ...state.questions, [event.questionId]: q } };
    }
    case 'question.answered': {
      const existing = Object.hasOwn(state.questions, event.questionId) ? state.questions[event.questionId] : undefined;
      if (!existing) throw new Error(`run ${state.runId}: question ${event.questionId} not found`);
      if (existing.status !== 'open') throw new Error(`run ${state.runId}: question ${event.questionId} is already answered`);
      const answered: QuestionState = {
        ...existing,
        status: 'answered',
        answeredAt: event.at,
        answer: event.answer,
        ...(event.actor !== undefined ? { actor: event.actor } : {}),
        ...(event.text !== undefined ? { text: event.text } : {}),
      };
      return { ...state, lastSeq: event.seq, questions: { ...state.questions, [event.questionId]: answered } };
    }
    case 'proposal.created': {
      // A known fingerprint opens again only as a recurrence of its proposal dismissed as fixed or wrong.
      const before = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      if (before && !(before.status === 'dismissed' && dismissalReturns(before.dismissType) && event.recurrenceOf === before.id)) {
        return { ...state, lastSeq: event.seq };
      }
      const proposal: JournalProposalState = {
        id: event.id,
        fingerprint: event.fingerprint,
        origin: event.origin,
        repo: event.repo,
        key: event.key,
        ...(event.issues !== undefined ? { issues: [...event.issues] } : {}),
        title: event.title,
        why: event.why,
        impact: event.impact,
        evidence: event.evidence,
        removal: event.removal,
        body: event.body,
        ...(event.recurrenceOf !== undefined ? { recurrenceOf: event.recurrenceOf } : {}),
        status: 'open',
        createdAt: event.at,
        updatedAt: event.at,
      };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: proposal } };
    }
    case 'proposal.filed': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      const filed: JournalProposalState = existing
        ? { ...existing, status: 'filed', filedAt: event.at, updatedAt: event.at, issue: event.issue, url: event.url }
        : { id: event.id, fingerprint: event.fingerprint, repo: event.repo, status: 'filed', createdAt: event.at, updatedAt: event.at, filedAt: event.at, issue: event.issue, url: event.url };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: filed } };
    }
    case 'proposal.dismissed': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      const dismissed: JournalProposalState = existing
        ? {
            ...existing,
            status: 'dismissed',
            dismissedAt: event.at,
            updatedAt: event.at,
            dismissType: event.type ?? 'wontfix',
            ...(event.reason !== undefined ? { dismissReason: event.reason } : {}),
          }
        : {
            id: event.id,
            fingerprint: event.fingerprint,
            status: 'dismissed',
            createdAt: event.at,
            updatedAt: event.at,
            dismissedAt: event.at,
            ...(event.type !== undefined ? { dismissType: event.type } : {}),
            ...(event.reason !== undefined ? { dismissReason: event.reason } : {}),
          };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: dismissed } };
    }
    case 'proposal.undismissed': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      if (!existing || existing.status !== 'dismissed') {
        return { ...state, lastSeq: event.seq };
      }
      const reopened: JournalProposalState = { ...existing, status: 'open', updatedAt: event.at };
      delete reopened.dismissedAt;
      delete reopened.dismissType;
      delete reopened.dismissReason;
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: reopened } };
    }
    case 'proposal.linked': {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : undefined;
      const linked: JournalProposalState = existing
        ? {
            ...existing,
            issue: event.issue,
            updatedAt: event.at,
            ...(event.url !== undefined ? { url: event.url } : {}),
          }
        : {
            id: event.id,
            fingerprint: event.fingerprint,
            repo: event.repo,
            status: 'open',
            createdAt: event.at,
            updatedAt: event.at,
            issue: event.issue,
            ...(event.url !== undefined ? { url: event.url } : {}),
          };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: linked } };
    }
    case 'score.recorded': {
      const score: ScoreState = {
        at: event.at,
        scorer: event.scorer,
        label: event.label,
        score: event.score,
        passed: event.passed,
        reason: event.reason,
        repo: event.repo,
        issue: event.issue,
        pr: event.pr,
        job: event.job,
        sessions: [...event.sessions],
        judge: { ...event.judge },
        tokens: event.tokens ? { ...event.tokens } : null,
      };
      return { ...state, lastSeq: event.seq, scores: [...state.scores, score] };
    }
    case 'run.escalated': {
      if (event.fromRisk !== state.risk) {
        throw new Error(`run ${state.runId}: escalation fromRisk ${event.fromRisk} does not match current risk ${String(state.risk)}`);
      }
      if (riskRank(event.toRisk) < riskRank(event.fromRisk) || (event.toRisk === event.fromRisk && (event.template === undefined || event.template === state.template))) {
        throw new Error(`run ${state.runId}: escalation cannot downgrade ${event.fromRisk} -> ${event.toRisk}, or keep both its risk and its template`);
      }
      const esc: EscalationState = {
        fromRisk: event.fromRisk,
        toRisk: event.toRisk,
        reason: event.reason,
        at: event.at,
        ...(event.changedPaths !== undefined ? { changedPaths: [...event.changedPaths] } : {}),
        ...(event.template !== undefined ? { template: event.template } : {}),
        ...(event.planHash !== undefined ? { planHash: event.planHash } : {}),
      };
      return {
        ...state,
        lastSeq: event.seq,
        risk: event.toRisk,
        template: event.template ?? state.template,
        planHash: event.planHash ?? state.planHash,
        escalations: [...state.escalations, esc],
      };
    }
    case 'pr.pushed': {
      if (state.pr !== null && state.pr !== event.pr) throw new Error(`run ${state.runId}: pull request ${event.pr} is not the run's, ${state.pr}`);
      return { ...state, lastSeq: event.seq, pr: event.pr, prHead: event.headSha };
    }
    case 'run.ended': {
      return {
        ...state,
        lastSeq: event.seq,
        status: 'ended',
        endedAt: event.at,
        outcome: event.outcome,
        reason: event.reason ?? null,
      };
    }
  }
}

export function reduceRun(runId: string, events: readonly JournalEvent[]): RunState {
  let state = initialRunState(runId);
  for (const event of events) {
    validateJournalEvent(event);
    state = applyEvent(state, event);
  }
  return state;
}

function isBlankSlice(buf: Buffer, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const b = buf[i];
    if (b !== 0x20 && b !== 0x09 && b !== 0x0d) return false;
  }
  return true;
}

// Byte-accurate reader with crash-truncated tail recovery (SyntaxError on non-newline-terminated trailing line only).
export function readJournal(runId: string, opts: Pick<JournalOptions, 'env'> = {}): ReadJournalResult {
  validateRunId(runId);
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) return { events: [], recoveredTail: false, validBytes: 0, needsNewline: false };
  const file = join(dir, 'journal.jsonl');
  const buf = readRegularBuffer(file);
  if (buf === null || buf.length === 0) return { events: [], recoveredTail: false, validBytes: 0, needsNewline: false };

  const events: JournalEvent[] = [];
  let state = initialRunState(runId);
  let validBytes = 0;
  let recoveredTail = false;
  let needsNewline = false;
  let pos = 0;
  let lineNum = 0;

  while (pos < buf.length) {
    lineNum++;
    const nl = buf.indexOf(0x0a, pos);
    const terminated = nl !== -1;
    const end = terminated ? nl : buf.length;
    if (isBlankSlice(buf, pos, end)) {
      if (terminated) validBytes = end + 1;
      pos = terminated ? end + 1 : buf.length;
      continue;
    }
    const text = buf.subarray(pos, end).toString('utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      if (!terminated && e instanceof SyntaxError) {
        recoveredTail = true;
        break;
      }
      throw new Error(`${file}:${lineNum}: invalid JSON (${(e as Error).message})`);
    }
    const ev = validateJournalEvent(parsed);
    state = applyEvent(state, ev);
    events.push(ev);
    if (terminated) {
      validBytes = end + 1;
      pos = end + 1;
    } else {
      validBytes = buf.length;
      needsNewline = true;
      pos = buf.length;
    }
  }

  return { events, recoveredTail, validBytes, needsNewline };
}

// Internal unlocked append: caller MUST hold journal.jsonl.lock and have verified assertContainedDir(root, [runId], ...).
function appendEventLocked(runId: string, payload: JournalEventPayload, opts: JournalOptions = {}): { event: JournalEvent; state: RunState } {
  const dir = join(runsRoot(opts.env), runId);
  const file = join(dir, 'journal.jsonl');
  const { events, recoveredTail, validBytes, needsNewline } = readJournal(runId, opts);

  const current = reduceRun(runId, events);
  const at = opts.at ?? new Date().toISOString();
  const candidate = validateJournalEvent({ ...payload, seq: current.lastSeq + 1, at });
  const nextState = applyEvent(current, candidate);

  if (recoveredTail) {
    const fd = openSync(file, constants.O_RDWR | NOFOLLOW | NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  }

  const prefix = !recoveredTail && needsNewline ? '\n' : '';
  appendRegularText(file, `${prefix}${JSON.stringify(candidate)}\n`);
  return { event: candidate, state: nextState };
}

export function appendEvent(runId: string, payload: JournalEventPayload, opts: JournalOptions = {}): JournalEvent {
  validateRunId(runId);
  const at = opts.at ?? new Date().toISOString();
  validateJournalEvent({ ...payload, seq: 1, at });
  if (payload.event === 'run.started' && payload.parentRunId === runId) throw new Error(`run ${runId}: run.started.parentRunId names the run itself`);
  const create = payload.event === 'run.started';
  const dir = assertContainedDir(runsRoot(opts.env), [runId], create);
  if (dir === null) throw new Error(`run ${runId}: ${payload.event} requires run.started first`);
  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { fence } = opts;
    if (fence) {
      const now = readTaskGeneration(fence.keys, opts, fence.only);
      const lost = now.unreadable.filter((r) => !fence.unreadable.includes(r));
      if (lost.length) throw new Error(`run ${runId}: ${payload.event} refused: run journal(s) ${lost.join(', ')} unreadable`);
      if (now.generation !== fence.generation) throw new Error(`run ${runId}: ${payload.event} refused: stale claim generation ${fence.generation} of ${fence.keys.join(', ')}, now ${now.generation}`);
    }
    return appendEventLocked(runId, payload, { ...opts, at }).event;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

// Copies a regular file (O_NOFOLLOW | O_NONBLOCK, <= 5 MiB) into runs/<runId>/artifacts/<sha256>-<name> atomically as 0o400
// and appends artifact.recorded under one journal.jsonl.lock acquisition.
export function recordArtifact(
  runId: string,
  input: { sourcePath: string; name: string; kind: string; step?: string | undefined; id?: string | undefined },
  opts: JournalOptions = {},
): { event: Extract<JournalEvent, { event: 'artifact.recorded' }>; artifactPath: string } {
  validateRunId(runId);
  if (!isSafeBasename(input.name)) throw new Error(`invalid artifact name: ${String(input.name)}`);
  if (!isNonEmptyString(input.kind)) throw new Error('artifact kind must be non-empty');
  const id = input.id ?? `art-${randomUUID().slice(0, 12)}`;
  if (!isArtifactId(id)) throw new Error(`invalid artifact id: ${String(id)}`);
  if (input.step !== undefined && !isNonEmptyString(input.step)) throw new Error('artifact step must be non-empty');
  const at = opts.at ?? new Date().toISOString();
  if (!isValidIsoTimestamp(at)) throw new Error('at must be a valid ISO-8601 timestamp');

  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) throw new Error(`run ${runId}: does not exist`);

  const { buf } = readBoundedRegularFile(input.sourcePath, MAX_ARTIFACT_BYTES);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const destName = `${sha256}-${input.name}`;
  const relPath = `artifacts/${destName}`;

  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { events } = readJournal(runId, opts);
    const state = reduceRun(runId, events);
    if (state.startedAt === null) throw new Error(`run ${runId}: run has not started`);
    if (state.status !== 'open') throw new Error(`run ${runId}: run is already ended`);

    const artDir = assertContainedDir(root, [runId, 'artifacts'], true)!;
    const dest = join(artDir, destName);
    const tmp = join(artDir, `.tmp-${process.pid}-${randomUUID()}`);
    let tmpCreated = false;
    try {
      const tmpFd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 0o600);
      tmpCreated = true;
      try {
        if (!fstatSync(tmpFd).isFile()) throw new Error(`${tmp}: not a regular file`);
        writeFileSync(tmpFd, buf);
        fchmodSync(tmpFd, 0o400);
      } finally {
        closeSync(tmpFd);
      }
      try {
        linkSync(tmp, dest);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const { buf: existing, stat: existingStat } = readBoundedRegularFile(dest, MAX_ARTIFACT_BYTES);
        if ((existingStat.mode & 0o777) !== 0o400) {
          throw new Error(`${dest}: existing artifact permissions are not immutable 0400`);
        }
        if (existingStat.nlink !== 1) {
          throw new Error(`${dest}: existing artifact has unexpected hard link count ${existingStat.nlink}`);
        }
        if (typeof process.getuid === 'function' && existingStat.uid !== process.getuid()) {
          throw new Error(`${dest}: existing artifact is not owned by the current user`);
        }
        const existingSha = createHash('sha256').update(existing).digest('hex');
        if (existingSha !== sha256) {
          throw new Error(`${dest}: existing artifact digest mismatch`);
        }
      }
    } finally {
      if (tmpCreated) rmSync(tmp, { force: true });
    }

    const { event } = appendEventLocked(
      runId,
      {
        event: 'artifact.recorded',
        id,
        name: input.name,
        kind: input.kind,
        sha256,
        bytes: buf.length,
        path: relPath,
        ...(input.step !== undefined ? { step: input.step } : {}),
      },
      { ...opts, at },
    );
    return { event: event as Extract<JournalEvent, { event: 'artifact.recorded' }>, artifactPath: dest };
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

// readArtifact's refusal of an artifact: an unknown run or id, a file that is gone, a link or not a regular file, or one whose size or
// digest is not the recorded one.
export class ArtifactRefused extends Error {}
// The bytes of the artifact the run's journal records under id, read from the run's artifacts folder without following a link; throws
// ArtifactRefused, or another error where the journal or folder cannot be read.
export function readArtifact(runId: string, id: string, opts: Pick<JournalOptions, 'env'> = {}): Buffer {
  const { events } = readJournal(runId, opts);
  if (!events.length) throw new ArtifactRefused(`run ${runId}: not found`);
  const artifact = reduceRun(runId, events).artifacts.find((a) => a.id === id);
  if (!artifact) throw new ArtifactRefused(`run ${runId}: no artifact ${id}`);
  const dir = assertContainedDir(runsRoot(opts.env), [runId, 'artifacts'], false);
  const file = dir === null ? null : join(dir, basename(artifact.path));
  if (file === null || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new ArtifactRefused(`run ${runId}: artifact ${id} is gone, a link or not a regular file`);
  const { buf } = readBoundedRegularFile(file, MAX_ARTIFACT_BYTES);
  if (buf.length !== artifact.bytes || createHash('sha256').update(buf).digest('hex') !== artifact.sha256) throw new ArtifactRefused(`run ${runId}: artifact ${id} changed since it was recorded`);
  return buf;
}

// Returns the normalized task keys governed by a run's active claim, falling back to run.taskKeys when claim.taskKeys is empty.
export function effectiveClaimKeys(run: Pick<RunState, 'claim' | 'taskKeys'>): string[] {
  return run.claim.taskKeys.length > 0 ? run.claim.taskKeys : run.taskKeys;
}

// The claim generation of a task, by any of its keys: the sum of the claim generations of the runs whose claims cover one, released
// ones too, so each new claim of the task, in its own run or another, raises it.
export function taskGeneration(runs: readonly Pick<RunState, 'claim' | 'taskKeys'>[], keys: readonly string[]): number {
  return runs.filter((r) => effectiveClaimKeys(r).some((k) => keys.includes(k))).reduce((n, r) => n + r.claim.generation, 0);
}

// taskGeneration over the runs only names, and the runs that could not be read. Each is read without its journal.jsonl.lock, which a
// fence on every action of a poll would otherwise take on every take run: an append is one line, so a read that meets a line still
// being written (a torn tail) reads again under the lock.
export function readTaskGeneration(keys: readonly string[], opts: Pick<JournalOptions, 'env' | 'lockWaitMs'>, only: (runId: string) => boolean): { generation: number; unreadable: string[] } {
  const root = runsRoot(opts.env);
  const checked = assertContainedDir(root, [], false);
  if (checked === null) return { generation: 0, unreadable: [] };
  const runs: RunState[] = [];
  const unreadable: string[] = [];
  for (const entry of readdirSync(checked, { withFileTypes: true })) {
    // As listRuns: a link in a run's place is unreadable, any other entry no run.
    if (!only(entry.name) || (!entry.isSymbolicLink() && !entry.isDirectory())) continue;
    try {
      if (entry.isSymbolicLink()) throw new Error('run directory is a symbolic link');
      const dir = assertContainedDir(root, [validateRunId(entry.name)], false);
      if (dir === null) continue;
      const read = () => readJournal(entry.name, opts);
      let journal = read();
      if (journal.recoveredTail) journal = withLock(join(dir, 'journal.jsonl.lock'), read, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
      runs.push(reduceRun(entry.name, journal.events));
    } catch {
      unreadable.push(entry.name);
    }
  }
  return { generation: taskGeneration(runs, keys), unreadable };
}

export function acquireClaim(
  runId: string,
  input: {
    holder: string;
    taskKeys?: string[] | undefined;
    repo?: string | undefined;
    template?: string | undefined;
    risk?: Risk | undefined;
    issue?: number | null | undefined;
    pr?: number | null | undefined;
    branch?: string | undefined;
    jobId?: string | undefined;
    reason?: string | undefined;
  },
  opts: JournalOptions = {},
): Extract<JournalEvent, { event: 'claim.acquired' }> {
  validateRunId(runId);
  if (!isNonEmptyString(input.holder)) throw new Error('claim holder must be non-empty');
  const taskKeys = input.taskKeys !== undefined ? normalizeTaskKeys(input.taskKeys, 'taskKeys') : [];
  const root = runsRoot(opts.env);
  const existingDir = assertContainedDir(root, [runId], false);
  const derivedRepo = input.repo ?? taskKeys[0]?.split('#')[0];
  if (existingDir === null && (!derivedRepo || !REPO_NAME.test(derivedRepo))) {
    throw new Error('acquireClaim on a new run requires repo or a valid owner/repo#n taskKey');
  }
  const dir = existingDir ?? assertContainedDir(root, [runId], true)!;

  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { events } = readJournal(runId, opts);
    let state = reduceRun(runId, events);
    if (events.length === 0) {
      if (!derivedRepo || !REPO_NAME.test(derivedRepo)) {
        throw new Error('acquireClaim on a new run requires repo or a valid owner/repo#n taskKey');
      }
      state = appendEventLocked(
        runId,
        {
          event: 'run.started',
          repo: derivedRepo,
          template: input.template ?? 'builtin/build',
          risk: input.risk ?? 'routine',
          ...(input.issue !== undefined ? { issue: input.issue } : {}),
          ...(input.pr !== undefined ? { pr: input.pr } : {}),
          ...(input.branch !== undefined ? { branch: input.branch } : {}),
          ...(taskKeys.length > 0 ? { taskKeys } : {}),
          ...(input.jobId !== undefined ? { jobId: input.jobId } : {}),
        },
        opts,
      ).state;
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: 'claim.acquired',
        holder: input.holder,
        generation: state.claim.generation + 1,
        ...(taskKeys.length > 0 ? { taskKeys } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      },
      opts,
    );
    return event as Extract<JournalEvent, { event: 'claim.acquired' }>;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

export function releaseClaim(
  runId: string,
  input: {
    holder?: string | undefined;
    generation?: number | undefined;
    reason?: string | undefined;
    summary?: string | undefined;
    stage?: Stage | undefined;
    endRun?: boolean | undefined;
    outcome?: string | undefined;
  } = {},
  opts: JournalOptions = {},
): Extract<JournalEvent, { event: 'claim.released' }> {
  validateRunId(runId);
  const dir = assertContainedDir(runsRoot(opts.env), [runId], false);
  if (dir === null) throw new Error(`run ${runId}: does not exist`);

  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { events } = readJournal(runId, opts);
    const state = reduceRun(runId, events);
    if (!state.claim.active) throw new Error(`run ${runId}: no active claim`);
    if (input.generation !== undefined && input.generation !== state.claim.generation) {
      throw new Error(`run ${runId}: stale claim release generation ${input.generation}, current is ${state.claim.generation}`);
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: 'claim.released',
        generation: state.claim.generation,
        ...(input.holder !== undefined ? { holder: input.holder } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.stage !== undefined ? { stage: input.stage } : {}),
      },
      opts,
    );
    if (input.endRun === true) {
      appendEventLocked(
        runId,
        {
          event: 'run.ended',
          outcome: input.outcome ?? 'released',
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
        },
        opts,
      );
    }
    return event as Extract<JournalEvent, { event: 'claim.released' }>;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

// only: the run ids to read, by name, so a caller that needs a few runs does not read every journal.
export function listRuns(opts: Pick<JournalOptions, 'env'> & { only?: ((runId: string) => boolean) | undefined } = {}): { runs: RunState[]; unreadable: UnreadableRun[] } {
  const root = runsRoot(opts.env);
  const checked = assertContainedDir(root, [], false);
  if (checked === null) return { runs: [], unreadable: [] };
  const entries = readdirSync(checked, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const runs: RunState[] = [];
  const unreadable: UnreadableRun[] = [];
  for (const entry of entries) {
    if (opts.only && !opts.only(entry.name)) continue;
    if (entry.isSymbolicLink()) {
      unreadable.push({ runId: entry.name, error: 'run directory is a symbolic link' });
      continue;
    }
    if (!entry.isDirectory()) continue;
    try {
      validateRunId(entry.name);
      const { events } = readJournal(entry.name, opts);
      runs.push(reduceRun(entry.name, events));
    } catch (e) {
      unreadable.push({ runId: entry.name, error: (e as Error).message });
    }
  }
  return { runs, unreadable };
}

export function activeClaims(opts: Parameters<typeof listRuns>[0] = {}): {
  claims: Record<string, ActiveClaim>;
  runs: RunState[];
  all: RunState[];
  unreadable: UnreadableRun[];
} {
  const { runs, unreadable } = listRuns(opts);
  const claimedRuns = runs.filter((r) => r.status === 'open' && r.claim.active && r.claim.acquiredAt !== null && r.claim.holder !== null);
  const claims: Record<string, ActiveClaim> = {};
  for (const run of claimedRuns) {
    const candidate: ActiveClaim = {
      at: run.claim.acquiredAt!,
      runId: run.runId,
      generation: run.claim.generation,
      holder: run.claim.holder!,
    };
    for (const k of effectiveClaimKeys(run)) {
      const prev = Object.hasOwn(claims, k) ? claims[k] : undefined;
      if (!prev) {
        claims[k] = candidate;
      } else {
        const candMs = Date.parse(candidate.at);
        const prevMs = Date.parse(prev.at);
        if (candMs > prevMs || (candMs === prevMs && candidate.runId > prev.runId)) {
          claims[k] = candidate;
        }
      }
    }
  }
  return { claims, runs: claimedRuns, all: runs, unreadable };
}

function readFoldedMarkers(file: string): FoldedMarkers {
  const buf = readRegularBuffer(file);
  if (buf === null) return { tasksSeq: 0, scoresSeq: 0, proposalsSeq: 0 };
  const parsed = JSON.parse(buf.toString('utf8')) as unknown;
  if (!isObject(parsed)) throw new Error(`${file}: not a JSON object`);
  const num = (k: keyof FoldedMarkers) => {
    const v = parsed[k];
    return isNonNegInt(v) ? v : 0;
  };
  return { tasksSeq: num('tasksSeq'), scoresSeq: num('scoresSeq'), proposalsSeq: num('proposalsSeq') };
}

function writeFoldedMarkersAtomic(file: string, markers: FoldedMarkers): void {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let tmpCreated = false;
  let renamed = false;
  try {
    const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 0o600);
    tmpCreated = true;
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${tmp}: not a regular file`);
      writeFileSync(fd, `${JSON.stringify(markers, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (tmpCreated && !renamed) rmSync(tmp, { force: true });
  }
}

// Scans a JSONL index file byte-accurately under its lock, healing a crash-truncated partial trailing JSON line (SyntaxError
// without newline) via ftruncateSync and returning the set of existing lines plus whether a valid last line lacked a newline.
function recoverJsonlIndex(file: string): { seen: Set<string>; needsNewline: boolean } {
  const buf = readRegularBuffer(file);
  if (buf === null || buf.length === 0) return { seen: new Set(), needsNewline: false };
  const seen = new Set<string>();
  let validBytes = 0;
  let recoveredTail = false;
  let needsNewline = false;
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(0x0a, pos);
    const terminated = nl !== -1;
    const end = terminated ? nl : buf.length;
    if (isBlankSlice(buf, pos, end)) {
      if (terminated) validBytes = end + 1;
      pos = terminated ? end + 1 : buf.length;
      continue;
    }
    const text = buf.subarray(pos, end).toString('utf8').trim();
    try {
      JSON.parse(text);
    } catch (e) {
      if (!terminated && e instanceof SyntaxError) {
        recoveredTail = true;
        break;
      }
      throw new Error(`${file}: invalid JSON line (${(e as Error).message})`);
    }
    seen.add(text);
    if (terminated) {
      validBytes = end + 1;
      pos = end + 1;
    } else {
      validBytes = buf.length;
      needsNewline = true;
      pos = buf.length;
    }
  }
  if (recoveredTail) {
    const fd = openSync(file, constants.O_RDWR | NOFOLLOW | NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  }
  return { seen, needsNewline: !recoveredTail && needsNewline };
}

function existingLinesSet(file: string): Set<string> {
  const buf = readRegularBuffer(file);
  if (buf === null) return new Set();
  return new Set(buf.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean));
}

function existingScoreKeys(file: string): Set<string> {
  const keys = new Set<string>();
  const buf = readRegularBuffer(file);
  if (buf === null) return keys;
  for (const line of buf.toString('utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as { job?: unknown; sessions?: unknown; scorer?: unknown };
      if (typeof row.scorer !== 'string') continue;
      const runKey = typeof row.job === 'string' ? row.job : Array.isArray(row.sessions) ? row.sessions.join(' ') : '';
      keys.add(`${runKey}\0${row.scorer}`);
    } catch {
      // Ignore a trailing crash-cut line in scores.jsonl, matching monitor/score.mts.
    }
  }
  return keys;
}

// Crash-safe, lock-hierarchy-free idempotent folding of one run's summaries into tasks.jsonl, scores.jsonl and proposals.jsonl.
export function foldRunToIndexes(runId: string, opts: Pick<JournalOptions, 'env' | 'lockWaitMs'> = {}): {
  tasks: number;
  scores: number;
  proposals: number;
} {
  validateRunId(runId);
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) return { tasks: 0, scores: 0, proposals: 0 };

  const waitMs = opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS;
  const { events } = readJournal(runId, opts);
  reduceRun(runId, events);
  const markersFile = join(dir, 'folded.json');
  const prev = readFoldedMarkers(markersFile);

  const taskItems: { seq: number; row: TaskIndexEvent }[] = [];
  const scoreItems: { seq: number; row: ScoreState }[] = [];
  const proposalItems: { seq: number; row: Record<string, unknown> }[] = [];

  for (const ev of events) {
    if (ev.event === 'run.ended' && ev.taskEvent !== undefined && ev.seq > prev.tasksSeq) {
      taskItems.push({ seq: ev.seq, row: ev.taskEvent });
    } else if (ev.event === 'score.recorded' && ev.seq > prev.scoresSeq) {
      const row: ScoreState = {
        at: ev.at,
        scorer: ev.scorer,
        label: ev.label,
        score: ev.score,
        passed: ev.passed,
        reason: ev.reason,
        repo: ev.repo,
        issue: ev.issue,
        pr: ev.pr,
        job: ev.job,
        sessions: [...ev.sessions],
        judge: { ...ev.judge },
        tokens: ev.tokens ? { ...ev.tokens } : null,
      };
      scoreItems.push({ seq: ev.seq, row });
    } else if (
      (ev.event === 'proposal.created' ||
        ev.event === 'proposal.dismissed' ||
        ev.event === 'proposal.undismissed' ||
        ev.event === 'proposal.filed' ||
        ev.event === 'proposal.linked') &&
      ev.seq > prev.proposalsSeq
    ) {
      const { seq: _seq, ...rest } = ev;
      proposalItems.push({ seq: ev.seq, row: rest });
    }
  }

  const baseState = stateFolder(opts.env);
  let tasksAdded = 0;
  let scoresAdded = 0;
  let proposalsAdded = 0;

  let nextTasksSeq = prev.tasksSeq;
  if (taskItems.length > 0) {
    const tasksFile = join(baseState, 'watcher', 'tasks.jsonl');
    mkdirSync(dirname(tasksFile), { recursive: true, mode: 0o700 });
    withLock(`${tasksFile}.lock`, () => {
      const seen = existingLinesSet(tasksFile);
      for (const item of taskItems) {
        const serialized = JSON.stringify(item.row);
        if (!seen.has(serialized)) {
          appendRegularText(tasksFile, `\n${serialized}`);
          seen.add(serialized);
          tasksAdded++;
        }
        nextTasksSeq = Math.max(nextTasksSeq, item.seq);
      }
    }, waitMs);
  }

  let nextScoresSeq = prev.scoresSeq;
  if (scoreItems.length > 0) {
    const scoresFile = join(baseState, 'scores.jsonl');
    mkdirSync(dirname(scoresFile), { recursive: true, mode: 0o700 });
    withLock(`${scoresFile}.lock`, () => {
      const seen = existingScoreKeys(scoresFile);
      for (const item of scoreItems) {
        const key = `${item.row.job ?? item.row.sessions.join(' ')}\0${item.row.scorer}`;
        if (!seen.has(key)) {
          appendRegularText(scoresFile, `\n${JSON.stringify(item.row)}`);
          seen.add(key);
          scoresAdded++;
        }
        nextScoresSeq = Math.max(nextScoresSeq, item.seq);
      }
    }, waitMs);
  }

  let nextProposalsSeq = prev.proposalsSeq;
  if (proposalItems.length > 0) {
    const proposalsFile = join(baseState, 'watcher', 'proposals.jsonl');
    mkdirSync(dirname(proposalsFile), { recursive: true, mode: 0o700 });
    withLock(`${proposalsFile}.lock`, () => {
      const { seen, needsNewline } = recoverJsonlIndex(proposalsFile);
      const batch: string[] = [];
      for (const item of proposalItems) {
        const serialized = JSON.stringify(item.row);
        if (!seen.has(serialized)) {
          batch.push(serialized);
          seen.add(serialized);
          proposalsAdded++;
        }
        nextProposalsSeq = Math.max(nextProposalsSeq, item.seq);
      }
      if (batch.length > 0) {
        const prefix = needsNewline ? '\n' : '';
        appendRegularText(proposalsFile, `${prefix}${batch.join('\n')}\n`);
      }
    }, waitMs);
  }

  if (nextTasksSeq > prev.tasksSeq || nextScoresSeq > prev.scoresSeq || nextProposalsSeq > prev.proposalsSeq) {
    withLock(join(dir, 'journal.jsonl.lock'), () => {
      const latest = readFoldedMarkers(markersFile);
      writeFoldedMarkersAtomic(markersFile, {
        tasksSeq: Math.max(latest.tasksSeq, nextTasksSeq),
        scoresSeq: Math.max(latest.scoresSeq, nextScoresSeq),
        proposalsSeq: Math.max(latest.proposalsSeq, nextProposalsSeq),
      });
    }, waitMs);
  }

  return { tasks: tasksAdded, scores: scoresAdded, proposals: proposalsAdded };
}
