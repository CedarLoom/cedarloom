// An agent step's start record and its end: its verdict, pull request text and next step.
import { execFileSync } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnv, modelFloors, resolveConfig } from '@cedarloom/config/config';
import { FlowAccessError, type FlowStep, FlowValidationError, isAgentStep, type TransitionOutcome } from '@cedarloom/config/flow';
import { REVIEWS } from '@cedarloom/config/model-override';
import { parseVerdict, REVIEW_ANSWER, type Verdict, VERDICTS } from '@cedarloom/config/verdict';
import { blockedPaths } from '@cedarloom/contracts/owner-paths';
import type { Status } from '@cedarloom/contracts/session';
import { FlowNotFoundError } from '@cedarloom/flow/flows';
import { appendEvent, atPlace, MAX_SUMMARY, readArtifact, readJournal, recordArtifact, reduceRun, type RunState, type WorkerFailure } from '@cedarloom/flow/journal';
import { workerTools } from '@cedarloom/providers/session/registry';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { belowHigh, type Risk } from '@cedarloom/shared/ranks';
import { checkFiled } from '@cedarloom/shared/run-files';
import { type Job, log, message } from '../common.mts';
import type { Finding } from '../review-record.mts';
import { cachedThreshold, FOOTPRINT_REASON, footprintBetween } from '../footprint.mts';
import { sensitiveFiles } from '../merge/hold.mts';
import { MAX_DRAFTS } from '../schedules.mts';
import { workerFailure } from '../starts.mts';
import { passing } from '../starts/lost-runner.mts';
import { filesOffHead, gitFolderState, snapshotWorktree, verifyWriteAccess, type WorktreeSnapshot } from '../write-access.mts';
import { acceptedVerdicts, ownChanges, reviewStanding } from './changes.mts';
import { checkDecisionChange, ensureDecisionRecord } from './decisions.mts';
import { parseDraft, readDraftFile, RUN_DRAFT, runDraft, seedDraft, writesDraft } from './draft.mts';
import { endFlowRun, stopFlowRun } from './end.mts';
import { checkBodyOf, DRAFT_FLOWS, DRAFTS, type FlowHooks, flowWorktree, ISSUE_BODY, recordJson, RERUN_ASKED, rethrowGit, runSandbox, runStart, TEXT, TEXT_MS, unbuilt, Unread } from './facts.mts';
import { covers } from './briefs.mts';
import { type AgentStep, agentStepsOf, type MergeTarget, mergeTargetsOf, type Place, placeFields, placeName, placeOf, placeSide, planStep, recordTargetHead, refusedBefore, samePlace, stepRuns } from './places.mts';
import { authors, looserThan, pickable, pickTemplate, planOf, runPlan } from './plan.mts';
import { type Pictures, takePictures } from './pictures.mts';
import { fetched, handedFiles, landHandOff, PR_TEXT } from './push.mts';
import { answersIn, loopReviewEnd, recordFound, roundOf } from './review-loop.mts';
const { pullRequestFields: PR_FIELDS, flowDraft: FLOW_DRAFT } = workerTools;

// The most bytes of the fields file text.mts fills a template from, whose check takes time by the square of its sentences, and the most
// characters of the body it fills, below the 65536 GitHub takes, as the closing line and the agent marker come on top.
const FIELDS_MAX = 64 * 1024;
const BODY_MAX = 60_000;

// Before a workspace step's end is recorded, the run's second pick: the files the run changed (ownChanges) raise its risk
// to critical where one is sensitive (sensitiveFiles: the owner-only paths, sensitivePaths of every layer, which a project layer only
// adds to, and unquotable paths), and the owner's rules pick its template again for those paths and that risk (pickTemplate). The
// worktree's project config is the run's worker's, so its rules and gates take no part in the pick. A risk is never lowered, and only a
// rule's pick that runs no looser than the run's template (looserThan) is taken. A rise or another template is recorded (run.escalated),
// once: a second call finds nothing to raise. The run's next advance compiles the plan for it and replays the steps that ended, so the
// review, fix, recheck and gate steps the new plan requires run; a new template whose walk does not reach a step that ended ends the run
// failed there (advanceFlowRun), so the issue goes to the owner. Gives the escalation's reason, or null.
function escalate(runId: string): string | null {
  const state = reduceRun(runId, readJournal(runId).events);
  const tree = flowWorktree(runId), repo = state.repo ?? '', risk = state.risk ?? 'critical', template = state.template ?? '';
  const head = hookFreeGit(tree)('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const { files, links, from } = ownChanges(tree, state, head);
  const resolved = resolveConfig({ project: tree, repo });
  const sensitive = sensitiveFiles(files, [...resolved.sensitivePaths, ...blockedPaths(resolved.ownerPaths)], links);
  // A diff over the footprint threshold raises the class below high to high and high to critical, once per run: its reason starts as FOOTPRINT_REASON.
  const lines = sensitive.length || risk === 'critical' || state.escalations.some((e) => e.reason.startsWith(FOOTPRINT_REASON)) ? 0 : footprintBetween(tree, from!, head);
  const threshold = lines ? cachedThreshold() : null;
  const over = threshold !== null && lines > threshold;
  const toRisk: Risk = sensitive.length ? 'critical' : over ? belowHigh(risk) ? 'high' : 'critical' : risk;
  const { flow, models } = resolveConfig({ project: tree, repo, skipProject: true });
  // A pick of no rule, flow.default, leaves the run's own: the run started on its first pick.
  const at = { git: hookFreeGit(tree), ref: `refs/remotes/origin/${runStart(state).baseBranch ?? ''}`, modelFloor: modelFloors(models) };
  const picked = pickTemplate(flow, { risk: toRisk, repo, paths: files, labels: runStart(state).labels }, at);
  // A template the base branch no longer holds is as good as a looser one: the run keeps its own.
  const looserPick = (id: string) => { try { return looserThan(id, template, flow, at); } catch (e) { if (e instanceof FlowValidationError) return true; throw e; } };
  // A template the run's own plan refuses, or one the worktree holds otherwise than the base branch, as a project template of a worker's may, is not taken.
  const fits = (id: string) => { try { return planOf(id, tree, repo, toRisk, undefined, runSandbox(state)).planHash === pickable(id, flow, at).planHash; } catch (e) { if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) return false; throw e; } };
  const next = picked.layer !== 'default' && picked.template !== template && !looserPick(picked.template) && fits(picked.template) ? picked.template : template;
  if (toRisk === risk && next === template) return null;
  const reason = toRisk !== risk ? (sensitive.length ? `it changed ${sensitive.slice(0, 5).map((f) => escaped(f)).join(', ')}${sensitive.length > 5 ? ' and more' : ''}, which are sensitive` : `${FOOTPRINT_REASON} ${lines === Infinity ? 'unreadable' : `${lines} changed lines`}, over the ${threshold} above which merged changes needed a later fix twice as often`) : `flow.select picks ${next} for the files it changed`;
  appendEvent(runId, { event: 'run.escalated', fromRisk: risk, toRisk, reason, changedPaths: files, ...(next === template ? {} : { template: next, planHash: pickable(next, flow, at).planHash }) });
  return reason;
}
// Whether job's worker, which ended with status s, may end its run by reporting its issue done: its step still runs, would not fail by
// its own checks (transitionOf: the git folder, a read-only step's worktree, a review's verdict), and the run built nothing.
export function mayEndDone(job: Job & { flow: NonNullable<Job['flow']> }, s: Pick<Status, 'status' | 'result' | 'reason'>): boolean {
  if (!stepRuns(job)) return false;
  const state = reduceRun(job.flow.run, readJournal(job.flow.run).events);
  const step = agentStepsOf(state).find((p) => samePlace(job, p));
  if (!step || !unbuilt(state, step.tree)) return false;
  const handed = job.flow.handOff;
  // A hand-off step's worker built nothing where its branch still holds the head it was handed.
  if (handed) {
    try { if (fetched(state, step.tree, handed.branch) !== handed.head) return false; } catch { return false; }
  }
  const files = handed ? handedFiles(job) : undefined;
  if (files === null) return false;
  const judged = transitionOf(state, step, s, job.flow.reviewCommand, files);
  return !judged.broken && judged.transition !== 'fail';
}

// The worktree before the worker of an agent step's occurrence first started: a read-only step's snapshot, the git folder of a run's own
// repository (gitFolderState), the bytes its verdicts file held, and the SHA-256 of the seeded FLOW_DRAFT (null when none).
type StartState = { worktree: WorktreeSnapshot | null; git: string | null; verdicts: number; draftHash?: string | null };
const startName = (step: string, place: Place, occurrence: number) => `start-${placeName(step, place)}-${occurrence}.json`;

// Fills the text of the run's pull request from the fields step's worker wrote (PR_FIELDS), copied as an artifact, which reads no link,
// FIFO or file past 5 MiB, and removed once the step's end is recorded (dropFields): the workflow skill's text.mts fills the repository's
// pull request template in the watcher's clone, which no worker of the run writes, and checks it with the run's issue body, its Done when
// items. The pictures it names are copied from the same worktree (takePictures). A text other than the run's last is recorded (PR_TEXT). A build step whose worker wrote none, or fields past FIELDS_MAX, that do
// not parse, that the template check refuses or that fill a body past BODY_MAX, give why it fails, as refused: the step is asked for the
// text once more (flowStepEnded), where a missing file is refused too (asked), and fails otherwise; an outage while the owner's templates are read throws Unread, and the next poll judges the end again; a fix step's worker that wrote none
// leaves the last text.
function pullRequestText(state: RunState, step: FlowStep, place: Place, occurrence: number, tree: string, asked: boolean): { why: string; refused?: true } | null {
  const refused = (why: string) => ({ why, refused: true as const }), broke = (why: string) => ({ why });
  const folder = lstatSync(join(tree, '.cedarloom'), { throwIfNoEntry: false });
  const file = folder?.isDirectory() ? lstatSync(join(tree, PR_FIELDS), { throwIfNoEntry: false }) : undefined;
  if (!file) return step.role === 'build' || asked ? refused(`its worker wrote no ${PR_FIELDS}, the text of the run's pull request`) : null;
  if (!file.isFile()) return broke(`its ${PR_FIELDS} is no regular file`);
  const { clone } = runStart(state), name = `${placeName(step.id, place)}-${occurrence}`;
  if (clone === null) return broke("the run recorded no clone to fill its pull request's template in");
  let fields: unknown, title: unknown;
  try {
    const { event } = recordArtifact(state.runId, { sourcePath: join(tree, PR_FIELDS), name: `pull-request-fields-${name}.json`, kind: 'pull-request-fields', step: step.id });
    const bytes = readArtifact(state.runId, event.id);
    if (bytes.length > FIELDS_MAX) return refused(`its ${PR_FIELDS} holds more than ${FIELDS_MAX} bytes`);
    ({ title, fields } = JSON.parse(bytes.toString('utf8')) as { title?: unknown; fields?: unknown });
  } catch (e) { return (e instanceof SyntaxError ? refused : broke)(`its ${PR_FIELDS} was not read: ${message(e)}`); }
  if (typeof title !== 'string' || !/^[^\p{Cc}]{1,256}$/u.test(title.trim())) return refused(`its ${PR_FIELDS} names no title of one line up to 256 characters without control characters`);
  // text.mts checks each field by the template or the pr kind, whose fields take lists too.
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return refused(`its ${PR_FIELDS} has no fields object`);
  // An alert fix's task is no issue: its pull request closes none.
  const issue = state.issue === null ? undefined : state.artifacts.findLast((a) => a.kind === ISSUE_BODY);
  const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-pr-'));
  try {
    writeFileSync(join(tmp, 'fields.json'), JSON.stringify(fields));
    if (issue) writeFileSync(join(tmp, 'issue.md'), checkBodyOf(state, readArtifact(state.runId, issue.id).toString('utf8')));
    try {
      execFileSync(process.execPath, [TEXT, 'pr', join(tmp, 'fields.json'), join(tmp, 'body.md'), ...(issue ? ['--issue', join(tmp, 'issue.md')] : [])], { cwd: clone, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: TEXT_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 20, windowsHide: true });
    } catch (e) {
      const { status, stderr } = e as { status?: number; stderr?: unknown };
      const said = String(stderr ?? '').trim().split('\n').filter(Boolean);
      // Exit 2 alone: a problem line, exit 1, quotes the worker's fields, which could hold the run open.
      const unread = status === 2 ? said.find((l) => l.startsWith('could not read the templates of ')) : undefined;
      if (unread !== undefined && passing(new Error(unread))) throw new Unread(unread);
      // Templates that cannot be read are no fault of the text. The worker asked once more has one try, so its brief gets every line.
      return (unread === undefined ? refused : broke)(`its pull request fields fail the template check: ${said.slice(0, asked ? 5 : 100).join('; ') || message(e)}`);
    }
    const last = state.artifacts.findLast((a) => a.kind === PR_TEXT), lastText = last && readArtifact(state.runId, last.id).toString('utf8');
    const { body, pictures } = takePictures(state.runId, step.id, tree, readFileSync(join(tmp, 'body.md'), 'utf8'), lastText === undefined ? {} : (JSON.parse(lastText) as { pictures?: Pictures }).pictures ?? {});
    if (body.length > BODY_MAX) return refused(`its pull request fields fill a body of more than ${BODY_MAX} characters`);
    const text = JSON.stringify({ title: title.trim(), body, ...(Object.keys(pictures).length ? { pictures } : {}) });
    if (lastText === text) return null;
    writeFileSync(join(tmp, 'text.json'), text);
    recordArtifact(state.runId, { sourcePath: join(tmp, 'text.json'), name: `pull-request-text-${name}.json`, kind: PR_TEXT, step: step.id });
    return null;
  } catch (e) {
    if (e instanceof Unread) throw e;
    return broke(`the text of the run's pull request was not recorded: ${message(e)}`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// Removes the fields file a step's worker wrote (PR_FIELDS) once the step's end is recorded, so a judgement again before it finds the
// file and a later step's worker writes its own; a `.cedarloom` that is no real folder is left alone, and a failed removal is logged.
function dropFields(tree: string) {
  try {
    if (lstatSync(join(tree, '.cedarloom'), { throwIfNoEntry: false })?.isDirectory()) rmSync(join(tree, PR_FIELDS), { force: true });
  } catch (e) { log(`${tree}: ${PR_FIELDS} not removed: ${message(e)}`, 'warn'); }
}

// The bytes of the worktree's verdicts file, 0 where there is none; a link or anything but a regular file in its place throws.
function verdictBytes(tree: string): number {
  const folder = lstatSync(join(tree, '.cedarloom'), { throwIfNoEntry: false });
  if (!folder) return 0;
  if (!folder.isDirectory()) throw new Error('its .cedarloom is no folder');
  const file = lstatSync(join(tree, VERDICTS), { throwIfNoEntry: false });
  if (file && !file.isFile()) throw new Error(`its ${VERDICTS} is no regular file`);
  return file?.size ?? 0;
}

// Makes the last line of each reviewer in tree's verdicts file, where a fix and a recheck read the findings, the verdict the run took
// (acceptedVerdicts): a branch in a side worktree wrote its lines there, and a worker's file can go on past the line the run took.
function gatherVerdicts(state: RunState, place: Place, tree: string) {
  const held = verdictBytes(tree) > 0 ? readFileSync(join(tree, VERDICTS), 'utf8') : '';
  const last = new Map(held.split('\n').map(parseVerdict).flatMap((v) => (typeof v === 'string' ? [] : [[v.reviewer, v] as const])));
  const is = (v: Verdict | undefined) => JSON.stringify([v?.verdict, v?.headSha, v?.baseSha, v?.ruleHash, v?.items]);
  const lines = acceptedVerdicts(state, place).filter((v) => is(last.get(v.reviewer)) !== is(v)).map((v) => JSON.stringify(v));
  if (!lines.length) return;
  mkdirSync(join(tree, '.cedarloom'), { recursive: true });
  appendFileSync(join(tree, VERDICTS), `${held === '' || held.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`);
}

// Records the StartState of p's occurrence once, before its worker's first start: a start tried again keeps the first. A read-only
// branch's side worktree is first put at the run worktree's head; a target's was put there at its fanOut (createWorkspace). A review's worktree must hold the head's files (filesOffHead), else it throws.
export function recordStart({ state, step, place, occurrence, tree }: AgentStep) {
  const name = startName(step.id, place, occurrence);
  if (reduceRun(state.runId, readJournal(state.runId).events).artifacts.some((a) => a.name === name)) return;
  if (place.target === undefined && tree !== flowWorktree(state.runId)) placeSide(state, tree);
  // A review reads the files of the worktree: they must be the head's, which the push carries.
  const off = REVIEWS.has(step.role ?? '') ? filesOffHead(tree) : [];
  if (off.length) throw new Error(`the worktree's files differ from its head: ${off.slice(0, 10).map((f) => escaped(f)).join(', ')}${off.length > 10 ? `, and ${off.length - 10} more` : ''}`);
  if ((step.role === 'fix' || step.role === 'recheck') && place.target === undefined) gatherVerdicts(state, place, tree);
  // An earlier step's answer is none of this review's; verdictBytes refuses a .cedarloom that is no folder.
  const verdicts = REVIEWS.has(step.role ?? '') ? verdictBytes(tree) : 0;
  if (REVIEWS.has(step.role ?? '')) rmSync(join(tree, REVIEW_ANSWER), { force: true });
  const draftHash = seedDraft(tree, runDraft(state));
  const start: StartState = { worktree: step.writeAccess === 'read-only' ? snapshotWorktree(tree) : null, git: gitFolderState(tree, runSandbox(state)), verdicts, draftHash };
  recordJson(state.runId, name, 'step-start', step.id, start);
}

// The transition of an agent step whose worker ended with status s, against its StartState, and why it fails. broken: its worker changed
// the git folder of the run's own repository, or the state to compare is gone, so the watcher's own git there could run what the worker
// set: the run ends. Else fail where a read-only step changed the worktree, where the worker did not end done with a clean result, or
// where a review's worker recorded no verdict on the worktree's head after the step started, or a void one, or, given its agent's review command (command), left no answer of it; else a review's by the
// standing of the run's verdicts with its worker's (reviewStanding), whose new ones it gives for the step's end to record (REVIEWS), of a
// review loop's by its own verdict alone (loopReviewEnd), whose findings (found) it gives too, and ok for any other role. What the worker left that cannot be read fails the step, so a worker cannot hold its run open. handed: the
// worktree of a hand-off step's worker (handOff), where its pull request fields and verdicts are read, its verdicts all its own, as it
// started on a head that tracks no such file (tracksNoWorkerFile).
function transitionOf(state: RunState, { step, place, occurrence, tree }: AgentStep, s: Pick<Status, 'status' | 'result' | 'reason'>, command: { against: string | null } | undefined, handed?: string): { transition: TransitionOutcome; reason?: string; broken?: true; verdicts?: Verdict[]; found?: Finding[]; textRefused?: string } {
  const fail = (reason: string) => ({ transition: 'fail' as const, reason });
  const art = state.artifacts.find((a) => a.name === startName(step.id, place, occurrence));
  let start: StartState;
  try {
    if (!art) throw new Error('none was recorded');
    start = JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as StartState;
  } catch (e) { return { ...fail(`the worktree's state before its worker started was not read: ${message(e)}`), broken: true }; }
  let git: string | null;
  try { git = gitFolderState(tree, runSandbox(state)); } catch (e) { git = `unreadable: ${message(e)}`; }
  if (git !== start.git) return { ...fail("its worker changed the git folder of the run's repository: its config, hooks or info files"), broken: true };
  if (start.worktree) {
    try { verifyWriteAccess(tree, 'read-only', start.worktree); } catch (e) {
      return fail(e instanceof FlowAccessError ? e.message : `read-only step: the worktree's state was not compared: ${message(e)}`);
    }
  }
  const r = s.result;
  if (s.status === 'done' && r && !r.question && !r.reason && r.rerun && 'writeAccess' in step && step.writeAccess === 'workspace') return fail(`${RERUN_ASKED}${r.rerun}`);
  if (s.status !== 'done' || !r || r.question || r.reason || r.rerun) {
    const why = r?.reason || (r?.question ? `its worker asked: ${r.question.text}` : s.reason) || `its worker ended ${s.status}${r ? '' : ' without a result'}`;
    return fail(why.startsWith(RERUN_ASKED) ? `its worker gave up: ${why}` : why);
  }
  // A worker that reports its issue done in a run that built nothing writes no pull request text: no pull request opens.
  const files = handed ?? tree;
  if (authors(state, step, tree) && !(typeof r.done === 'string' && unbuilt(state, tree))) {
    const asked = refusedBefore(state, step.id, place) !== undefined;
    const text = pullRequestText(state, step, place, occurrence, files, asked);
    // A step that writes the text is no review: the first refusal leaves it ok, for flowStepEnded to ask once more.
    if (text?.refused && !asked) return { transition: 'ok', textRefused: text.why };
    if (text) return fail(text.why);
  }
  if (!REVIEWS.has(step.role ?? '')) return { transition: 'ok' };
  // The agent's own review command left no answer: its worker's verdict rests on no review, so it does not count, a pass least of all.
  if (command) {
    try {
      const { event } = recordArtifact(state.runId, { sourcePath: join(files, REVIEW_ANSWER), name: `review-command-${placeName(step.id, place)}-${occurrence}.md`, kind: 'review-command', step: step.id });
      if (!readArtifact(state.runId, event.id).toString('utf8').trim()) return fail(`its review command gave no answer: ${REVIEW_ANSWER} is blank`);
    } catch (e) { return fail(`its review command gave no answer: ${message(e)}`); }
    if (command.against !== null && !covers(files, command.against, runStart(state).base ?? '')) return fail(`its review command compared with ${command.against}, which is not the change's base`);
  }
  // The verdicts file is the worker's: copied as an artifact, which reads no link, FIFO or file past 5 MiB. Only what it gained since the
  // step started counts, so no earlier worker of the run gives the step its verdict.
  let lines: string[] = [], head: string;
  try {
    head = hookFreeGit(tree)('rev-parse', '--verify', 'HEAD').trim();
    if (verdictBytes(files) > 0) {
      const { event } = recordArtifact(state.runId, { sourcePath: join(files, VERDICTS), name: `verdicts-${placeName(step.id, place)}-${occurrence}.jsonl`, kind: 'verdicts', step: step.id });
      const bytes = readArtifact(state.runId, event.id), from = handed === undefined ? start.verdicts : 0;
      if (bytes.length < from) throw new Error(`${VERDICTS} lost lines it held when the step started`);
      lines = bytes.subarray(from).toString('utf8').split('\n');
    }
  } catch (e) { return fail(`its verdicts were not read: ${message(e)}`); }
  const parsed = lines.filter(Boolean).map(parseVerdict);
  const verdict = parsed.findLast((v) => typeof v !== 'string' && v.headSha === head);
  if (verdict === undefined || typeof verdict === 'string') return fail(`its worker recorded no verdict on ${head} in ${VERDICTS}`);
  // Each reviewer by its last verdict: another one's pass does not stand for a review that gave no result, nor for the command's own.
  const last = new Map(parsed.flatMap((v) => (typeof v !== 'string' && v.headSha === head ? [[v.reviewer, v] as const] : [])));
  if ([...last.values()].some((v) => v.verdict === 'void')) return fail('its review reported void');
  const round = roundOf(state, step.id);
  // A loop's review goes by the loop's own name, which loopReviewEnd checks.
  if (command && round === undefined && !last.has(placeName(step.id, place))) return fail(`its worker recorded no verdict of its own, as ${placeName(step.id, place)}`);
  let judged: ReturnType<typeof reviewStanding>;
  try { judged = reviewStanding(state, tree, head, parsed); } catch (e) { rethrowGit(e); return fail(`its verdicts were not judged: ${message(e)}`); }
  const { found, fresh, unheld, failing } = judged;
  // Each reviewer's last verdict must count: a fail recorded under other gates or on another base would otherwise leave the standing to
  // another reviewer's pass, or to earlier steps'.
  const uncounted = [...last.values()].find((v) => !fresh.includes(v));
  if (uncounted) return { ...fail(`its verdict on ${head} does not count: ${unheld.get(uncounted) ?? 'it was not read'}`), verdicts: fresh };
  if (round !== undefined && verdict.verdict !== 'needs-human') {
    try { return { ...loopReviewEnd(state, round, step.role, verdict, files), verdicts: [verdict] }; } catch (e) { return fail(message(e)); }
  }
  if (found.valid) return { transition: 'approved', verdicts: fresh };
  if (found.reason) return { ...fail(found.reason), verdicts: fresh };
  return failing ? { transition: 'findings', verdicts: fresh } : { ...fail(`no verdict of the run passes ${head} under the gates of its risk class`), verdicts: fresh };
}

// The target a pick merge's worker picked: the selectedIndex of its result, naming a target its start fetched (mergeTargetsOf); else why
// not.
function pickOf(state: RunState, { step, place, occurrence }: AgentStep, picked: unknown): MergeTarget | string {
  let targets: MergeTarget[];
  try { targets = mergeTargetsOf(state, step.id, place, occurrence); } catch (e) { return `its targets were not read: ${message(e)}`; }
  return targets.find((t) => t.index === picked) ?? `its worker picked ${JSON.stringify(picked) ?? 'nothing'}, which names no target that ended well (${targets.map((t) => t.index).join(', ') || 'none did'})`;
}

// Records the end of job, the worker of a flow run's agent step, which ended with status s: step.ended with the step's transition
// (transitionOf), which the run's next advance goes on from, unless that start of the step ended already or the run did; a broken one
// ends the run failed. A cancelled job (`cedarloom cancel`) ends its run stopped. Gives the line to log; an end it cannot record throws,
// and the next poll records it.
// A worker's summary as a step's end keeps it (journal checkSummary): its control characters but newline and tab dropped, cut at
// MAX_SUMMARY characters; null for none.
function summaryOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').slice(0, MAX_SUMMARY);
  return text.trim() ? text : null;
}
// The issues a worker's result names as filed, where checkFiled takes them; else none.
const filedOf = (value: unknown): number[] | undefined => {
  try { checkFiled(value); return value as number[]; } catch { return undefined; }
};

export function flowStepEnded(job: Job & { flow: NonNullable<Job['flow']> }, s: Pick<Status, 'status' | 'result' | 'reason'>, hooks: FlowHooks): string {
  const { run: runId, occurrence } = job.flow, at = placeOf(job.flow), id = placeName(job.flow.step, at);
  const state = reduceRun(runId, readJournal(runId).events);
  if (state.status === 'ended') return `its flow run ${runId} ended ${state.outcome ?? ''}`.trimEnd();
  if (job.cancelled) {
    stopFlowRun(runId, hooks);
    return `its flow run ${runId} stopped`;
  }
  const starts = state.steps.filter((x) => x.step === job.flow.step && atPlace(x, at));
  if (starts.length !== occurrence || starts.at(-1)?.status !== 'running') return `step ${id} of flow run ${runId} ended already`;
  const step = agentStepsOf(state).find((p) => samePlace(job, p));
  if (!step) return `step ${id} of flow run ${runId} is left to the run's advance, which ends the run`;
  // The worker's summary goes with its end, untrusted: a later step's text takes it as data ({{steps.<id>.summary}}).
  // A step that wrote the text alone keeps the summary of the work it did before.
  const asked = refusedBefore(state, job.flow.step, at);
  const summary = asked?.summary ?? summaryOf(s.result?.summary);
  // The issues it says it filed go with its end where they are a list checkFiled takes: a chain's next run checks each issue before it
  // starts on it.
  const filed = filedOf(s.result?.filed);
  const ended = (fields: { outcome: 'ok' | 'failed'; textRefused?: true; transition?: TransitionOutcome; reason?: string; selectedIndex?: number; failure?: WorkerFailure }) => appendEvent(runId, { event: 'step.ended', step: job.flow.step, ...fields, ...(summary === null ? {} : { summary }), ...(filed === undefined ? {} : { filed }), ...placeFields(at) });
  // Read before anything is recorded: a plan that cannot be read now leaves the whole end to the next poll.
  const wrote = !job.flow.handOff && authors(state, step.step, step.tree);
  // A hand-off step's work comes into the run's worktree before it is judged; work that cannot come fails the step.
  const handed = job.flow.handOff;
  let judged: ReturnType<typeof transitionOf>;
  if (handed) {
    const files = handedFiles(job);
    try {
      if (files === null) throw new Error('its session provider named no worktree its worker ran in');
      landHandOff(state, step, handed);
      judged = transitionOf(state, step, s, job.flow.reviewCommand, files);
    } catch (e) { if (e instanceof Unread) throw e; rethrowGit(e); judged = { transition: 'fail', reason: `its work on ${handed.branch} was not taken: ${message(e).split('\n')[0] ?? ''}` }; }
  } else judged = transitionOf(state, step, s, job.flow.reviewCommand);
  const { broken } = judged;
  // The worker's verdicts that hold for its head, recorded before its step's end, so the run's next review judges them too.
  for (const v of judged.verdicts ?? []) appendEvent(runId, { event: 'verdict.recorded', step: job.flow.step, ...placeFields({ branchPath: step.place.branchPath }), reviewer: v.reviewer, verdict: v.verdict, ...(v.reason ? { reason: v.reason } : {}), treeSha: v.treeSha, baseSha: v.baseSha, headSha: v.headSha, ruleHash: v.ruleHash, ...(v.findings ? { findings: v.findings } : {}), ...(v.raised ? { raised: v.raised } : {}), ...(v.items ? { items: v.items } : {}), ...(v.cut ? { cut: v.cut } : {}), ...(v.surface ? { surface: v.surface } : {}) });
  let { transition, reason } = judged, selectedIndex: number | undefined;
  // A pick names a target its start fetched; a workspace pick then moves the worktree's head to that target's commit, a fast-forward
  // that must end at that commit, so a commit the merge's worker made fails it. Done again where its end was not recorded, it finds the
  // head moved already. A target that ended well records the commit its worktree holds, which its merge takes it at; one whose worktree
  // cannot be read fails.
  if (!broken && transition !== 'fail' && step.step.kind === 'merge' && step.step.strategy === 'pick') {
    const picked = pickOf(state, step, s.result?.selectedIndex);
    if (typeof picked === 'string') [transition, reason] = ['fail', picked];
    else {
      try {
        if (step.step.writeAccess === 'workspace') {
          const git = hookFreeGit(step.tree);
          git('merge', '--quiet', '--ff-only', picked.head);
          const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
          if (head !== picked.head) throw new Error(`its head is ${head}, which its worker committed on it`);
        }
        selectedIndex = picked.index;
      } catch (e) { [transition, reason] = ['fail', `the worktree's head did not move to target ${picked.index}'s commit: ${message(e).split('\n')[0] ?? ''}`]; }
    }
  } else if (!broken && transition !== 'fail' && step.step.kind === 'fanOut') {
    try { recordTargetHead(state, step); } catch (e) { [transition, reason] = ['fail', `the commit its worktree holds was not read: ${message(e).split('\n')[0] ?? ''}`]; }
  }
  // A workspace step's changes are judged before its end is recorded, so a watcher stopped between the two judges them again; a run whose
  // changes cannot be read, or whose second pick fails, ends failed, as it would go on under gates its changes may not allow. Its commits
  // stay in the worktree whatever its transition, so every end is judged.
  let escalated: string | null = null;
  // A build made below the critical model whose files raised the run to critical goes on by escalated where its template has a step for
  // it, which builds once more and writes the run's decision record: that step runs in a critical run, so its own end never does.
  let again = false;
  if (!broken && step.step.writeAccess === 'workspace' && step.tree === flowWorktree(runId)) {
    try { escalated = escalate(runId); } catch (e) {
      if (e instanceof Unread) throw e;
      rethrowGit(e);
      const why = `the run's changes were not judged: ${message(e).split('\n')[0] ?? ''}`;
      // Without a transition, a replay throws, so the run's advance ends it failed should the end below not be recorded.
      ended({ outcome: 'failed', reason: why });
      endFlowRun(runId, 'failed', `step ${id}: ${why}`, hooks);
      return `step ${id} of flow run ${runId} ended fail and the run failed: ${why}`;
    }
    const latest = reduceRun(runId, readJournal(runId).events);
    if (transition === 'ok' && latest.risk === 'critical' && job.flow.critical && !job.flow.critical.includes(`${job.agent} ${job.model}`)) {
      const now = planStep(runPlan(latest).steps, job.flow.step);
      again = now !== undefined && isAgentStep(now) && now.transitions.escalated !== undefined;
    }
    if (transition !== 'fail' && !again && !unbuilt(state, step.tree)) {
      try { ensureDecisionRecord(runId, latest, step.tree, job.flow.step, summary); } catch (e) { rethrowGit(e); [transition, reason] = ['fail', `its decision record was not written: ${message(e).split('\n')[0] ?? ''}`]; }
    }
  }
  if (!broken && transition !== 'fail' && step.tree === flowWorktree(runId)) {
    const latest = reduceRun(runId, readJournal(runId).events);
    try { checkDecisionChange(runId, latest, step.tree, job.flow.step, hooks, typeof s.result?.decisionChange === 'string' ? s.result.decisionChange : undefined); } catch (e) { if (e instanceof Unread) throw e; [transition, reason] = ['fail', message(e).split('\n')[0] ?? 'decision change check failed']; }
  }
  if (again && transition === 'ok') transition = 'escalated';
  // A step's drafts are kept for the end of a run that files them, one of a DRAFT_FLOWS flow or one that can end with proposals only; drafts
  // that cannot be kept fail the step.
  if (!broken && transition !== 'fail' && (DRAFT_FLOWS.includes(state.template) || (s.result?.drafts !== undefined && runPlan(state).steps.some((x) => x.kind === 'end' && x.outcome === 'proposals-only')))) {
    if (!Array.isArray(s.result?.drafts)) [transition, reason] = ['fail', 'its result has no drafts list'];
    else try { recordJson(runId, `drafts-${id}-${occurrence}.json`, DRAFTS, job.flow.step, s.result.drafts.slice(0, MAX_DRAFTS)); } catch (e) { [transition, reason] = ['fail', `its drafts were not kept: ${message(e).split('\n')[0] ?? ''}`]; }
  }
  // The answers of a fix of the review loop, before anything of it is kept: one that is missing fails the step.
  const round = roundOf(state, job.flow.step);
  let answers: ReturnType<typeof answersIn> = [], headSha = '';
  if (round !== undefined && step.step.role === 'fix' && !asked && !broken && transition !== 'fail') {
    try {
      headSha = hookFreeGit(step.tree)('rev-parse', '--verify', 'HEAD^{commit}').trim();
      answers = answersIn(state, round, (handed && handedFiles(job)) || step.tree, headSha);
    } catch (e) { [transition, reason] = ['fail', message(e)]; }
  }
  // Commit an updated shared draft only when a top-level sequential step succeeded; an invalid draft leaves the prior draft intact. It fails
  // a step that leaves nothing else, as the draft is its work; one that writes the worktree or reviews keeps its end, which names the file.
  const draftDir = handed ? handedFiles(job) : step.tree;
  let unread = false;
  if (!broken && transition !== 'fail' && writesDraft(at) && draftDir !== null) {
    try {
      const startArt = state.artifacts.find((a) => a.name === startName(step.step.id, at, occurrence));
      const beforeHash = startArt ? ((JSON.parse(readArtifact(runId, startArt.id).toString('utf8')) as StartState).draftHash ?? null) : null;
      const read = readDraftFile(draftDir);
      if (read.present && read.sha256 !== beforeHash) {
        const parsed = parseDraft(JSON.parse(read.bytes.toString('utf8')));
        recordJson(runId, `draft-${id}-${occurrence}.json`, RUN_DRAFT, job.flow.step, parsed);
      }
    } catch (e) {
      const why = `its ${FLOW_DRAFT} is invalid: ${message(e).split('\n')[0] ?? ''}`;
      unread = step.step.writeAccess === 'workspace' || REVIEWS.has(step.step.role ?? '');
      if (unread) reason = [reason, `${why}, so the run keeps the draft it had`].filter(Boolean).join('; ');
      else [transition, reason] = ['fail', why];
    }
  }
  // A failed step (whose worktree is not broken), and one whose draft was not taken, restores the shared draft as it was before that step without touching .git/info/exclude.
  if (!broken && (transition === 'fail' || unread)) {
    try { seedDraft(step.tree, runDraft(state), false); } catch (e) { log(`${state.repo} flow run ${runId} step ${id}: ${FLOW_DRAFT} not restored: ${message(e)}`, 'warn'); }
  }
  // What a round of the review loop found or answered is recorded before the step's end, so an end recorded twice records it again.
  if (round !== undefined && judged.found) recordFound(runId, round, job.flow.step, judged.found);
  if (round !== undefined && transition !== 'fail') for (const x of answers) appendEvent(runId, { event: 'finding.answered', round, ...x, headSha });
  // A worker that failed outside its work earns the run's issue its one retry (ended.mts flowEnded).
  const failure = transition === 'fail' && !broken && !job.stopped && !job.refused ? workerFailure(job, s) : null;
  // A build raised to the critical model writes the text anew there; any other keeps its refused fields for the worker asked again.
  const textRefused = transition === 'ok' ? judged.textRefused : undefined;
  if (textRefused !== undefined) ended({ outcome: 'failed', textRefused: true, reason: textRefused });
  else {
    ended({ outcome: transition === 'fail' ? 'failed' : 'ok', transition, ...(reason ? { reason } : {}), ...(selectedIndex === undefined ? {} : { selectedIndex }), ...(failure ? { failure } : {}) });
    if (wrote) dropFields(step.tree);
  }
  if (broken) {
    endFlowRun(runId, 'failed', `step ${id}: ${reason}`, hooks);
    return `step ${id} of flow run ${runId} ended fail and the run failed: ${reason}`;
  }
  if (textRefused !== undefined) return `step ${id} of flow run ${runId} is asked once more for the text of its pull request: ${textRefused}`;
  return `step ${id} of flow run ${runId} ended ${transition}${reason ? `: ${reason}` : ''}${escalated ? `; the run escalated: ${escalated}` : ''}`;
}
