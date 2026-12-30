// What a flow run recorded: its start, its issues, its folders, its pushes and the head its reviews judged.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { OwnerPaths } from '@cedarloom/config/config';
import { BRANCH_SUCCESS_OUTCOMES, type Flow, type FlowStep, type Gate, GATE_FIELDS, type TransitionOutcome } from '@cedarloom/config/flow';
import type { RunModels } from '@cedarloom/config/model-override';
import { ANALYZE_FLOW } from '@cedarloom/config/triggers';
import { blockedPaths } from '@cedarloom/contracts/owner-paths';
import type { TerminalOutcome, TriggerKind } from '@cedarloom/contracts/trigger-events';
import { GitFailed } from '@cedarloom/extensions/verify';
import { DECISION_FILE, type DecisionGroup, type DecisionRecord, type DecisionStart } from '@cedarloom/flow/decisions';
import type { LeafFlowStep } from '@cedarloom/flow/flow-exec';
import { loadFlowById } from '@cedarloom/flow/flows';
import { type JournalEvent, listRuns, readArtifact, readJournal, recordArtifact, runsRoot, type RunState } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { doneItems, size } from '@cedarloom/shared/issue-text';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { type Answer, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { stateFolder } from '@cedarloom/shared/state';
import { sizeOfAll } from '../batch.mts';
import { type Config, edited, HOUR, log, message, namesOf, readJson, repositoryOf, writeJson } from '../common.mts';
import type { IssueText } from '../issue-trust.mts';
import { refOf } from '../queue.mts';
import type { CheckText } from '../starts/failed-runs.mts';

export const ISSUE_BODY = 'issue-body';
// A step's drafts, its result's drafts list, which the end of a run files as a plan or as the weekly analysis's issues (ended.mts flowEnded).
export const DRAFTS = 'drafts';
// The flows whose done run files its drafts; one of any other flow files them where it ends with proposals only.
export const DRAFT_FLOWS: readonly (string | null)[] = ['builtin/maintain', 'builtin/backlog', ANALYZE_FLOW];
// The other issues of a batch run, each with its title and body as the start read them.
export const BATCH_ISSUES = 'batch-issues';
// The kind of the record of a head the run's merged gate judged to stand by its verdicts (restand), named after that head.
export const HEAD_JUDGED = 'head-judged';
// The longest text.mts runs on a step's end, which blocks the poll.
export const TEXT_MS = 60_000;
export const TEXT = join(PLUGIN, 'skills', 'workflow', 'scripts', 'text.mts');
// The artifact of a run's start, which no worker of the run writes: the sandbox it started under, which made its worktree a repository
// of its own unless none, the branch its worktree started from, which its pull request goes into, the commit it compares with, which the
// watcher fetched from its own clone (the base branch's tip, or the merge base with the head of the run's branch it continues), that
// head (continued) or null, where its plan compares with the base commit (comparesBase), the commit's tree as the clone's objects
// give it (treeOf), its issue's labels, under a sandbox the origin its worktree got (addWorktree), which its side worktrees get too, the
// review config of the clone (ReviewConfig), and the clone, where the watcher judges what its workers' objects could forge (adoptHead).
export const START = 'start.json';
// What a review step's standing reads of the repository's config (reviewStanding), as its default branch sets it at the run's start, never
// as the worktree's cedarloom.json, which the run's workers write: each risk class's gates, flow.recheckShare and sensitivePaths.
type ReviewConfig = { gates: Record<Risk, Gate>; recheckShare: number; sensitivePaths: string[] };
export const reviewConfigOf = (cfg: { flow: Flow; sensitivePaths: string[]; ownerPaths: OwnerPaths }): ReviewConfig => ({ gates: cfg.flow.gates, recheckShare: cfg.flow.recheckShare, sensitivePaths: [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)] });
const GATE_TYPES: Record<keyof Gate, string> = { review: 'number', fixRounds: 'number', recheck: 'string', spec: 'boolean', securityReview: 'boolean' };
// review read back from START, or null where it is not one.
function reviewOf(review: unknown): ReviewConfig | null {
  const r = review as Partial<Record<keyof ReviewConfig, unknown>> | null;
  if (typeof r !== 'object' || r === null || typeof r.recheckShare !== 'number' || !Array.isArray(r.sensitivePaths) || !r.sensitivePaths.every((p) => typeof p === 'string')) return null;
  const gates = r.gates as Record<string, Record<string, unknown> | null> | null;
  if (typeof gates !== 'object' || gates === null || !RISKS.every((k) => typeof gates[k] === 'object' && gates[k] !== null && GATE_FIELDS.every((f) => typeof gates[k]?.[f] === GATE_TYPES[f]))) return null;
  return { gates: gates as unknown as Record<Risk, Gate>, recheckShare: r.recheckShare, sensitivePaths: r.sensitivePaths };
}
// A start's red field: the red default branch commit a red fix's run fixes, and what its failed checks outside the CI runs say, else null.
type Red = { oid: string; checks: CheckText[] };
const isCheckText = (v: unknown): v is CheckText => {
  const c = v as Partial<Record<keyof CheckText, unknown>> | null;
  return typeof c === 'object' && c !== null && typeof c.name === 'string' && typeof c.url === 'string' && Array.isArray(c.lines) && c.lines.every((l) => typeof l === 'string');
};
const redField = (red: unknown): Red | null => {
  const r = red as { oid?: unknown; checks?: unknown } | null;
  return typeof r === 'object' && r !== null && typeof r.oid === 'string' && /^[0-9a-f]{40,64}$/.test(r.oid) ? { oid: r.oid, checks: Array.isArray(r.checks) ? r.checks.filter(isCheckText) : [] } : null;
};
const isAnswer = (v: unknown): v is Answer => v === 'allow' || v === 'notify' || v === 'ask';
export const decisionRecordField = (v: unknown): DecisionRecord | null => {
  const r = v as { path?: unknown; content?: unknown; issues?: unknown; plan?: unknown } | null;
  if (typeof r !== 'object' || r === null || typeof r.path !== 'string' || !DECISION_FILE.test(r.path) || typeof r.content !== 'string' || !Array.isArray(r.issues)) return null;
  const issues = r.issues.filter((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1);
  const plan = typeof r.plan === 'number' && Number.isSafeInteger(r.plan) && r.plan >= 1 ? r.plan : undefined;
  return { path: r.path, content: r.content, issues, ...(plan === undefined ? {} : { plan }) };
};
const decisionGroupField = (v: unknown): DecisionGroup | null => {
  const g = v as { issues?: unknown; plan?: unknown } | null;
  if (typeof g !== 'object' || g === null || !Array.isArray(g.issues)) return null;
  const issues = g.issues.filter((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1);
  const plan = typeof g.plan === 'number' && Number.isSafeInteger(g.plan) && g.plan >= 1 ? g.plan : undefined;
  return issues.length || plan !== undefined ? { issues, ...(plan === undefined ? {} : { plan }) } : null;
};
const decisionStartField = (v: unknown): DecisionStart | null => {
  const d = v as { target?: unknown; group?: unknown; existing?: unknown; ask?: unknown } | null;
  if (typeof d !== 'object' || d === null || (d.target !== 'off' && d.target !== 'repo')) return null;
  const a = d.ask as Partial<Record<Risk, unknown>> | null;
  if (typeof a !== 'object' || a === null || !RISKS.every((r) => isAnswer(a[r]))) return null;
  return {
    target: d.target,
    group: decisionGroupField(d.group),
    existing: decisionRecordField(d.existing),
    ask: Object.fromEntries(RISKS.map((r) => [r, a[r] as Answer])) as Record<Risk, Answer>,
  };
};
// The run's start (START), each value null where it cannot be read: a null sandbox counts as one other than none.
export function runStart(state: RunState): { sandbox: string | null; baseBranch: string | null; base: string | null; continued: string | null; baseTree: string | null; labels: string[]; origin: string | null; review: ReviewConfig | null; files: string[]; clone: string | null; alerts: string[]; retries: number | null; red: Red | null; decisions: DecisionStart | null; stack: number | null; closed: boolean; title: string | null } {
  const art = state.artifacts.find((a) => a.name === START);
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((l): l is string => typeof l === 'string') : []);
  try {
    const { sandbox, baseBranch, base, continued, baseTree, labels, origin, review, files, clone, alerts, retries, red, decisions, stack, closed, title } = JSON.parse(readArtifact(state.runId, art?.id ?? '').toString('utf8')) as { sandbox?: unknown; baseBranch?: unknown; base?: unknown; continued?: unknown; baseTree?: unknown; labels?: unknown; origin?: unknown; review?: unknown; files?: unknown; clone?: unknown; alerts?: unknown; retries?: unknown; red?: unknown; decisions?: unknown; stack?: unknown; closed?: unknown; title?: unknown };
    const hex = (v: unknown, n: string) => (typeof v === 'string' && new RegExp(`^[0-9a-f]{${n}}$`).test(v) ? v : null);
    return { sandbox: typeof sandbox === 'string' ? sandbox : null, baseBranch: typeof baseBranch === 'string' && baseBranch ? baseBranch : null, base: hex(base, '40,64'), continued: hex(continued, '40,64'), baseTree: hex(baseTree, '64'), labels: strings(labels), origin: typeof origin === 'string' && origin ? origin : null, review: reviewOf(review), files: strings(files), clone: typeof clone === 'string' && isAbsolute(clone) ? clone : null, alerts: strings(alerts), retries: Number.isSafeInteger(retries) ? retries as number : null, red: redField(red), decisions: decisionStartField(decisions), stack: Number.isSafeInteger(stack) ? stack as number : null, closed: closed === true, title: typeof title === 'string' ? title : null };
  } catch { return { sandbox: null, baseBranch: null, base: null, continued: null, baseTree: null, labels: [], origin: null, review: null, files: [], clone: null, alerts: [], retries: null, red: null, decisions: null, stack: null, closed: false, title: null }; }
}
// The pull request a run's pull request stacks on (FlowStart's stack), null for a run that builds on the default branch.
export const stackParent = (state: RunState) => runStart(state).stack;
// Whether a run of a pull request built it: one of your own trigger that continued its branch, or whose start cannot be read, did not.
export function builtPull(r: RunState): boolean {
  if (r.issue !== null || r.trigger === null) return true;
  const { clone, continued } = runStart(r);
  return clone !== null && continued === null;
}
// The red default branch commit a red fix's run fixes (red.mts fixRed), null for another run or one whose start was
// not recorded. A recorded start that cannot be read throws, as alertsOf does, so no caller takes a red fix's run for another.
export function redOf(state: RunState): Red | null {
  const art = state.artifacts.find((a) => a.name === START);
  if (!art) return null;
  return redField((JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as { red?: unknown }).red);
}
// The start of a failed step's reason where its worker, of a step that writes, asked for a rerun of the failed runs, as it found no cause
// in the code (a red fix's build: red.mts redRunEnded). A worker's own text that starts so is headed otherwise (transitionOf).
export const RERUN_ASKED = 'its worker asked for a rerun: ';
// The alert keys an alert fix's run fixes, none for another run or one whose start was not recorded, and the owner issue of a failed fix
// it retries (select/alert-runs.mts pollAlerts). A recorded start that cannot be read throws, so no caller takes the run for one that fixes nothing.
export function alertsOf(state: RunState): { alerts: string[]; retries: number | null } {
  const art = state.artifacts.find((a) => a.name === START);
  if (!art) return { alerts: [], retries: null };
  const { alerts, retries } = JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as { alerts?: unknown; retries?: unknown };
  return { alerts: Array.isArray(alerts) ? alerts.filter((k): k is string => typeof k === 'string') : [], retries: Number.isSafeInteger(retries) ? retries as number : null };
}
// The SHA-256 of commit's whole tree as git lists it in project (each path, quoted, mode and object, every subtree's own entry with its ID
// too): git reads a subtree without checking its hash, so a worker that wrote other content under the base's object IDs in the
// worktree's object store changes it, and the subtree IDs a check of what a run changed takes as the base's (verifyHead) are bound. core.quotePath=true: each byte past ASCII is quoted, so names that are not UTF-8 stay distinct in the decoded text.
// shortcut: the listing is held whole, up to sh's 64 MiB of output (about 700,000 files); stream it for larger trees.
export const treeOf = (project: string, commit: string) => createHash('sha256').update(hookFreeGit(project)('-c', 'core.quotePath=true', 'ls-tree', '-r', '-t', '--full-tree', commit)).digest('hex');
export const runSandbox = (state: RunState) => runStart(state).sandbox;
// The first entry of a run's journal, which no later one changes; undefined without one.
export const startedOf = (runId: string) => readJournal(runId).events.find((e) => e.event === 'run.started');
// The drafts the run's newest step with drafts left; none without one.
export function runDrafts(state: RunState): unknown[] {
  const art = state.artifacts.filter((a) => a.kind === DRAFTS).at(-1);
  if (!art) return [];
  const drafts: unknown = JSON.parse(readArtifact(state.runId, art.id).toString('utf8'));
  return Array.isArray(drafts) ? drafts : [];
}
// The run's issue body as the run last recorded it, at its start or as its build began (class.mts), or an alert fix's task (alertTask);
// empty where it recorded none.
export const bodyOf = (state: RunState) => {
  const art = state.artifacts.findLast((a) => a.kind === ISSUE_BODY);
  return art ? readArtifact(state.runId, art.id).toString('utf8') : '';
};
// The title of the run's issue as it started and the body it last recorded, both of which counted then (issue-trust.mts); null where it recorded no title.
export function startedText(state: RunState): IssueText | null {
  const { title } = runStart(state);
  return title === null ? null : { title, body: bodyOf(state) };
}
// The size the run's issue body names (issue-text.mts size), for a batch the largest of its issues' (batch.mts sizeOfAll), null where it names none.
export const issueSize = (state: RunState) => sizeOfAll([bodyOf(state), ...batchIssuesOf(state).map((i) => i.body)].map(size));
// Where the run's issue lives: its outside tracker, else the run's repository.
export const issueHome = (state: Pick<RunState, 'repo' | 'tracker'>) => state.tracker ?? state.repo ?? '';
// The issues a run builds: its issue first, then the others of its batch; none for a run of no issue.
export const issuesOf = (state: RunState): number[] => (state.issue === null ? [] : [state.issue, ...(state.batch?.issues ?? [])]);
// The other issues of the run's batch with their titles and bodies, as its start recorded them; none for a run of one issue.
export function batchIssuesOf(state: RunState): { number: number; title: string; body: string }[] {
  const art = state.artifacts.find((a) => a.kind === BATCH_ISSUES);
  return art ? JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as { number: number; title: string; body: string }[] : [];
}
// The body the pull request's done rows are checked against: the run's issue body, for a batch its Done when items and those of the other
// issues in one list, one row each.
export const checkBodyOf = (state: RunState, body: string) => (state.batch === null ? body : `**Done when:**\n${[body, ...batchIssuesOf(state).map((i) => i.body)].flatMap((b) => doneItems(b).map((item) => item.replace(/^[ \t]+/, ''))).join('\n')}\n`);
// Whether the issues of repo live on another host than its code, whose own issue of the same number a closing line would close.
export const issuesElsewhere = (repo: string) => { const { repository, issues } = namesOf(repo); return repository !== issues; };
// The line of the run's pull request that names its issue: the repository provider's closing line, or for an issue on another host or
// an outside tracker, which no closing reference reaches, its reference, and the merge closes it (closeOutside).
export const closingOf = (state: RunState, issue: number) => (state.tracker === null && !issuesElsewhere(state.repo ?? '') ? repositoryOf(state.repo ?? '').closingLine(state.repo ?? '', issue) : refOf(state.tracker ?? state.repo ?? '', issue, state.key));
export const run = promisify(execFile);

export const isFlowRun = (runId: string) => runId.startsWith('flow-');
// Whether the run follows a builtin, extension or user template that runs no review at any class (noReviews): the review gate and the review
// follow-up skip its pull request. A template that does not load keeps the gate, and so does an extension's whose commit is another one than
// the run followed: approving a version that skips reviews takes none from an older pull request.
export const runsNoReviews = ({ template, planHash }: Pick<RunState, 'template' | 'planHash'>): boolean => {
  try {
    const now = loadFlowById(template ?? '', { project: null, owner: true });
    return now.template.noReviews === true && (now.layer !== 'extension' || now.planHash === planHash);
  } catch { return false; }
};
// The run's worktree, beside the runs folder, so a worker in it never reaches the run's journal.
export const flowWorktree = (runId: string) => join(dirname(runsRoot()), 'flow-worktrees', runId);
// The folder of a run's side worktrees: one per fanOut target and per read-only parallel branch, beside the run's worktree.
export const sideRoot = (runId: string) => `${flowWorktree(runId)}.w`;
// The folder of the earlier steps' outputs and the ticket's pictures a run's worker steps read, beside the run's worktree: one folder per step's place, under its
// parallel branches' names.
export const outputsRoot = (runId: string) => `${flowWorktree(runId)}.out`;

// Records value as the JSON artifact name of the run's step.
export function recordJson(runId: string, name: string, kind: string, step: string, value: unknown) {
  const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
  try {
    writeFileSync(join(tmp, name), JSON.stringify(value));
    recordArtifact(runId, { sourcePath: join(tmp, name), name, kind, step });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// Hooks of a run's advance: ended gets the state of a run that ended; untrusted says why a gate's decision in the journal may not be the
// owner's alone (a worker that could write the journal ran without a sandbox since the run started), or null (trust.mts). A run with no forge, as a
// bench flow run: pullRequest decides each step that reads the run's pull request in place of its push and checks, and approve each
// owner gate in place of its owner. appBot: the App bot's login, null without one, undefined while unread.
export type FlowHooks = {
  ending?: ((state: RunState) => void) | undefined;
  ended?: ((state: RunState) => void) | undefined;
  untrusted?: ((state: RunState) => string | null) | undefined;
  pullRequest?: ((state: RunState, step: FlowStep) => { outcome: TransitionOutcome }) | undefined;
  approve?: ((state: RunState, step: Extract<LeafFlowStep, { kind: 'gate' }>) => boolean) | undefined;
  appBot?: string | null | undefined;
};

export type FlowStart = {
  repo: string;
  // The repository's clone, which the run's worktree is added to, and the branch the run's pull request goes into, fetched, which the
  // worktree starts at: the default branch, or with stack the head branch of the pull request below, that stack's number.
  clone: string;
  base: string;
  stack?: number;
  branch: string;
  // The issue the run builds, none for an alert fix's run, which fixes the alert keys alerts and retries the owner issue retries of a
  // failed fix, where it does.
  issue: number | null;
  alerts?: string[] | undefined;
  retries?: number | undefined;
  // The red default branch commit a red fix's run fixes (red.mts fixRed) and what its failed checks say, none for another run.
  red?: Red | undefined;
  // The outside tracker (providers.issueMap) whose issue this is, where it is no issue of repo; key: that tracker names its issues by
  // key, as Jira's PROJ-12. queued: the issue came from the owner's queue. retry: the start is the watcher's one retry of the issue.
  tracker?: string | undefined;
  key?: boolean | undefined;
  queued?: boolean | undefined;
  retry?: boolean | undefined;
  // The other issues of the batch this run builds with its issue, as the watcher read them, and the most files it may change.
  batch?: { issues: { number: number; title: string; body: string }[]; hardFiles: number } | undefined;
  // The issue's title, none for a run of no issue.
  title?: string | undefined;
  body: string;
  risk: Risk;
  // The issue's labels, which the template's pick after the run's diff reads again (escalate).
  labels: string[];
  // The task's model override per step role (model-override.mts resolveRunModels), recorded in run.started; none where it sets nothing.
  models?: RunModels | undefined;
  // Whether the issue may be closed as the run starts, as after an issue.closed event: that ends no such run (scripts.mts staleWork).
  closed?: boolean | undefined;
  // Whether branch is on origin: the run then continues it from its head, fetched.
  continues?: boolean | undefined;
  // The run's id (newFlowRunId), where the caller names it before the start; a new one otherwise. trigger: the flow trigger that started
  // it, the event it fired on and that event's key (trigger-runner.mts), which its run.started records.
  runId?: string | undefined;
  trigger?: { name: string; event: TriggerKind; dedupKey: string } | undefined;
  // The run this one follows, where a run.ended trigger chains it (trigger-runner.mts), and its depth in the chain, from 1.
  chain?: { parentRunId: string; depth: number } | undefined;
  // Where the run is a link of a flow chain: the chain's id and the flows still to run after this one. A start that names a chain as its
  // template starts the chain's first flow with the rest (startFlowRun).
  links?: { of: string; next: string[] } | undefined;
  taskKeys: string[];
  // The template's id, picked by the owner's config, and the step to start at instead of its entry.
  template: string;
  step?: string | undefined;
  // The user config's sandbox: under one other than none, the run's worktree is a repository of its own, as a sandboxed worker in it
  // reaches no git folder outside it.
  sandbox: string;
  // The files the issue names, which area limits count while the run has no pull request (holdRunSlots), and the repository's config
  // as its default branch sets it (repoConfig), whose review settings the run records.
  files: string[];
  config: Pick<Config, 'flow' | 'sensitivePaths' | 'ownerPaths'> & Partial<Pick<Config, 'decisions' | 'answers' | 'labels' | 'trustedAuthors'>>;
};

// A new flow run's id, which isFlowRun takes.
export const newFlowRunId = () => `flow-${Date.now()}-${randomBytes(4).toString('hex')}`;

// A read or push of the run's pull request that failed: its step waits, and the next poll tries again.
export class Unread extends Error {}
export type Pushed = Extract<JournalEvent, { event: 'pr.pushed' }>;
export const lastPush = (runId: string) => readJournal(runId).events.findLast((e): e is Pushed => e.event === 'pr.pushed');
// Throws e on where it is a failed git of an extension's store: that says nothing of the run, so no catch takes it for the end of a step.
export const rethrowGit = (e: unknown): void => { if (e instanceof GitFailed) throw e; };
export const read = <T,>(what: string, f: () => T): T => { try { return f(); } catch (e) { throw new Unread(`${what} not read: ${message(e)}`); } };
// run-ends.json: each flow run the watcher ended without success, run id to { outcome, at }, for 90 days: what the run's journal says of
// such an end counts by it (trust.mts endHolds).
// It is found at each call: the bench runs flows in a state folder of their own.
const runEnds = () => join(stateFolder(), 'watcher', 'run-ends.json');
// Records in run-ends.json that the watcher ends run runId with outcome, one without success; a failed write is logged, and the end goes on.
export function recordEnd(runId: string, outcome: string): void {
  try {
    edited(runEnds(), () => {
      const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
      const kept = Object.entries(readJson<Record<string, { outcome: string; at: string }>>(runEnds(), {})).filter(([, end]) => end.at >= since);
      writeJson(runEnds(), { ...Object.fromEntries(kept), [runId]: { outcome, at: new Date().toISOString() } });
    });
  } catch (e) { log(`flow run ${runId}: its end ${outcome} not recorded in run-ends.json: ${message(e)}`, 'error'); }
}
// The outcome recordEnd recorded of run runId, null for none.
export const endedByWatcher = (runId: string): string | null => read('run-ends.json', () => readJson<Record<string, { outcome: string }>>(runEnds(), {})[runId]?.outcome ?? null);
// Whether the run ended in its review loop, before a gate came after it or once one sent it back there: failed, stopped or escalated. The loop opened the pull request before
// its reviews were done, so nothing merges it but its owner.
export function endedInLoop(state: RunState): boolean {
  const last = state.steps.findLastIndex((s) => s.round !== undefined);
  const gate = state.steps.slice(last).findLast((s) => s.kind === 'gate');
  return last !== -1 && state.outcome !== null && !BRANCH_SUCCESS_OUTCOMES.has(state.outcome as TerminalOutcome) && (gate === undefined || gate.transition === 'retry');
}
// The head the run's merged gate last judged to stand (restand), which the poll merges the run's pull request at; null before one did. A head
// the run's pull request holds in its place, as a follow-up left it, the poll leaves to the run, which judges it or reviews it again.
export const mergeHead = (state: Pick<RunState, 'artifacts'>): string | null => state.artifacts.findLast((a) => a.kind === HEAD_JUDGED)?.name.slice(HEAD_JUDGED.length + 1) ?? null;

// Ends an open flow run as stopped, at the owner's cancel; a poll that advances it meanwhile fails to record its step and logs it.
// The reason of a run the owner cancelled (cedarloom cancel), apart from a template's own stopped end.
export const CANCELLED = 'cancelled by the owner';

// The open flow runs, newest first, of runs (default: every run in the journal).
export const openFlowRuns = (runs: RunState[] = listRuns({ only: isFlowRun }).runs): RunState[] => runs.filter((r) => isFlowRun(r.runId) && r.status === 'open').sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
// The files the issue of the run state names, as its start recorded them, which area limits count while it has no pull request.
export const runFilesOf = (state: RunState): string[] => runStart(state).files;
// The commit after which a run's own work starts: its base, so the work holds the commits of the branch it continues too, as those of a
// failed run that opened no pull request. A trigger's run on a pull request (no issue) starts after the head it continues, which that
// pull request holds.
export function ownFrom(state: RunState): string | null {
  const { base, continued } = runStart(state);
  return state.issue === null ? continued ?? base : base;
}
// Whether state's run built nothing in tree, its worktree: no pull request pushed, and its head still the commit its work starts after.
export function unbuilt(state: RunState, tree: string): boolean {
  const from = ownFrom(state);
  if (from === null || lastPush(state.runId)) return false;
  try { return hookFreeGit(tree)('rev-parse', 'HEAD').trim() === from; } catch { return false; }
}
