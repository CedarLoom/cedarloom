// The checks gate of a flow run's pull request, and the heads pushed to it from outside the run.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type GateFlowStep, startsReview, type TransitionOutcome } from '@cedarloom/config/flow';
import { checkStates } from '@cedarloom/config/merge';
import { type LeafFlowStep, STEP_PENDING } from '@cedarloom/flow/flow-exec';
import { appendEvent, listRuns, readJournal, recordArtifact, type RunState } from '@cedarloom/flow/journal';
import { gitSigns, hookFreeGit, hookFreeGitBatch } from '@cedarloom/shared/git';
import type { Check, CiRun } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { authorLogin } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { byAgent } from '@cedarloom/shared/thread';
import { keptBranchRules } from '../branch-rules.mts';
import { headChecks, labelsOf, log, message, readJobs, repoConfig, repositoryOf, sameLabel } from '../common.mts';
import { OPEN, STOPPED } from '../merge/comments.mts';
import { readyAt } from '../merge/objection.mts';
import { restackDue, restackTo } from '../stack.mts';
import { refusal } from '../starts/lost-runner.mts';
import { lastPost, withoutBots } from '../watch.mts';
import { reviewStanding, verifyHead } from './changes.mts';
import { flowWorktree, HEAD_JUDGED, isFlowRun, lastPush, mergeHead, type Pushed, read, rethrowGit, runSandbox, runStart, Unread } from './facts.mts';
import { runPlan } from './plan.mts';
import { openedByApp, runGit } from './push.mts';

// How long a head may lack a check its base branch requires, or report none, after its push and the end of its last check and workflow run (lastEnd).
const FIRST_CHECK_MS = 10 * 60_000;
// When this process first read the checks of each head (ms): its push's time where the run's journal cannot be trusted with it.
const firstRead = new Map<string, number>();

// The run's pull request as the forge has it, the watcher's login, the default branch a stacked run's pull request goes to once the part below
// it merged, where that branch's rules apply to it, and whether the pull request is the run's: by that login or, where the App opens them, by the App's bot, from its branch, into its base.
function pullOf(state: RunState, push: Pushed) {
  const repo = state.repo ?? '', { baseBranch, stack } = runStart(state), provider = repositoryOf(repo);
  const pr = read(`pull request #${push.pr}`, () => provider.pullRequest(repo, push.pr));
  const login = read('the login', () => provider.login());
  const landing = stack !== null ? repoConfig(repo)?.base ?? null : null;
  const ours = (pr.author?.login === login || openedByApp(repo, pr.author?.login)) && pr.headRefName === state.branch && !pr.isCrossRepository && (pr.baseRefName === baseBranch || (landing !== null && pr.baseRefName === landing));
  return { pr, login, landing, ours };
}

// When the last of checks, those of head, and of head's workflow runs ended, by its time: Infinity while one is queued, running or held
// for an approval of its deployment, 0 with none. The host creates a check that waits for others, as a summary job, only once they ended.
// A check a review bot of bots wrote counts for nothing, a run a fork started only where the head is a fork's (fork), and the checks
// alone count where the host refuses the runs, as to a token without access to them.
export function lastEnd(repo: string, head: string, checks: Check[], bots: string[], fork = false): number {
  const judged = checks.filter((c) => c.workflow || !bots.includes(authorLogin(c.by)));
  let runs: CiRun[] = [];
  try { runs = repositoryOf(repo).headRuns(repo, head).filter((r) => fork || sameRepo(r.headRepository, repo)); } catch (e) { if (budget.paused() || !refusal(e)) throw e; }
  if (checkStates(judged).some((c) => c.state === 'pending') || runs.some((r) => r.status !== 'completed')) return Infinity;
  // A commit status has no end but the time it was set. A skipped run or check did nothing, and anyone's comment can start one, so its end does not count.
  return Math.max(0, ...[...judged.filter((c) => c.conclusion !== 'SKIPPED').map((c) => c.completedAt || c.startedAt), ...runs.filter((r) => r.conclusion !== 'skipped').map((r) => r.updatedAt)].map((at) => Date.parse(at) || 0));
}

// What the forge says of the checks of push's head: conflict where the pull request conflicts with its base before each required check, or
// any at all, reported, as GitHub starts no CI on one. After FIRST_CHECK_MS a required check still missing throws, or waits on where the push's
// time is not known (at null), and a head that reports none is green where its base branch requires none.
function checksAt(state: RunState, push: { headSha: string; at: string | null }, { number: pr, isDraft: draft, mergeStateStatus: merge }: { number: number; isDraft: boolean; mergeStateStatus: string }, login: string, landing: string | null): 'green' | 'pending' | 'red' | 'conflict' {
  const repo = state.repo ?? '', { baseBranch } = runStart(state), provider = repositoryOf(repo);
  const head = `${repo.toLowerCase()} ${push.headSha}`, since = firstRead.get(head) ?? Date.now();
  firstRead.set(head, since);
  // A review bot's check holds no run once reported (withoutBots), nor does a check bound to a review bot's own app.
  let botLogins: string[] | undefined;
  const bots = () => (botLogins ??= (repoConfig(repo)?.cfg.reviewBots.logins ?? []).map(authorLogin));
  const { all, checks } = read(`the checks of ${push.headSha}`, () => {
    const all = headChecks(repo, push.headSha, provider.commitChecks(repo, push.headSha));
    return { all, checks: checkStates(withoutBots(all, bots, () => all).checks) };
  });
  const reported = all.map((c) => c.name);
  const ruled = landing ?? baseBranch ?? '';
  const rules = read(`the rules of ${ruled}`, () => keptBranchRules(provider, login, repo, ruled)), bound = rules.bound;
  // A check the base branch binds to an app is met by that app's check run alone, which each binding judges apart from a newer run of the
  // same name from another source; a commit status of its name cannot meet it but, as at GitHub, still blocks while it is red (checks).
  // shortcut: a commit status written by the bound app counts at GitHub and not here (a status holds no app id); read its creator's slug once such an app reports by status.
  const missing = [...rules.requiredChecks.filter((name) => !reported.includes(name) && !bound.some((b) => b.check === name)), ...bound.filter((b) => !all.some((c) => c.name === b.check && c.appId === b.app)).map((b) => `${b.check} from app ${b.app}`)];
  const judged = [...checks, ...bound.flatMap((b) => checkStates(all.filter((c) => c.name === b.check && c.appId === b.app && !bots().includes(authorLogin(c.by)))))];
  if (!reported.length || missing.length) {
    if (merge === 'DIRTY' && push.at !== null) return 'conflict';
    const fresh = (from: number) => Date.now() - from < FIRST_CHECK_MS;
    // A draft's workflows may run only once it is ready again.
    if (draft || fresh(readyAt(repo, pr)) || fresh(push.at === null ? since : Date.parse(push.at)) || fresh(read(`the workflow runs of ${push.headSha}`, () => lastEnd(repo, push.headSha, all, bots())))) return 'pending';
    if (push.at === null) return missing.length ? 'pending' : 'green';
    // The host works out anew whether it conflicts each time its base moves.
    // shortcut: a host that never works it out keeps the run waiting; bound the wait once one does.
    if (merge === 'UNKNOWN') return 'pending';
    if (!missing.length) return 'green';
    throw new Error(`the required checks ${missing.join(', ')} were not reported on ${push.headSha} ${FIRST_CHECK_MS / 60_000} minutes after its push and the end of its last check and workflow run`);
  }
  if (judged.some((c) => c.state === 'pending')) return 'pending';
  return judged.every((c) => c.state === 'green') ? 'green' : 'red';
}

// Why the follow-ups of the run's pull request pr gave up at its head: the poll handed it to the owner, or, where nobody is asked, left it
// open at that head; null while they go on.
function gaveUp(repo: string, pr: { number: number; headRefOid: string; labels: { name: string }[] }, login: string): string | null {
  const { needsHuman } = labelsOf(repo), owner = pr.labels.some((l) => sameLabel(l.name, needsHuman));
  const heading = owner ? STOPPED : `${OPEN} ${pr.headRefOid}:`;
  const said = read(`the comments of #${pr.number}`, () => lastPost(repositoryOf(repo).pullRequestComments(repo, pr.number, true).map((c) => ({ ...c, kind: 'comment' as const })), login, heading));
  if (said) return said.body.slice(heading.length).split(/\. It(?:s safety stop| gets no) /)[0]!.trim();
  return owner ? `it has the label ${needsHuman}` : null;
}

// The newest approval or change request of head on pull request n, submitted after since, by a login with write access to repo; null for none.
// The watcher's own approval (merge/approve.mts), an agent's text under the owner's login, is no decision of a person.
function decidedAt(repo: string, n: number, head: string, since: string): 'approved' | 'rejected' | null {
  const provider = repositoryOf(repo);
  const newest = read(`the reviews of #${n}`, () => {
    const on = new Set(provider.reviewersAt(repo, n, head));
    return provider.reviews(repo, n, true).filter((r) => r.author !== null && on.has(r.author) && !(r.state === 'APPROVED' && byAgent(r.body)) && Date.parse(r.at) > Date.parse(since) && (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED'))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).findLast((r) => ['admin', 'write'].includes(provider.permission(repo, r.author!)));
  });
  return newest ? (newest.state === 'APPROVED' ? 'approved' : 'rejected') : null;
}
// Whether the forge holds an approval of head, a pull request's head now, whatever the run journal says of when it was pushed.
// shortcut: a head pushed back after its reviewer asked for changes there and approved another head counts as approved, since reviews()
// names no commit; read each review's commit once a provider gives it.
export const approvedAt = (repo: string, n: number, head: string) => decidedAt(repo, n, head, new Date(0).toISOString()) === 'approved';

// Whether the forge gives now the pass of gate, a checks, review or merged gate that the run's journal, which a worker outside a sandbox
// could have written, says the run passed (trust.mts forgeHolds): its pull request merged, at the run's head while the run is open, or for a checks gate the
// checks of the head the pull request has now are green and for a review gate that head is approved, whatever head the journal names. It
// moves no head and writes nothing. A pass the forge can give no more, as without a push of the run or once closed unmerged, throws.
export function forgePasses(state: RunState, gate: Pick<GateFlowStep, 'gateKind'>): boolean {
  const repo = state.repo ?? '', push = lastPush(state.runId);
  if (push === undefined) throw new Error('the run pushed nothing');
  const { pr, login, landing, ours } = pullOf(state, push);
  // One of an earlier run of the branch, which a forged push can name, ended before this run started (ended.mts openedOn).
  const over = pr.mergedAt ?? pr.closedAt;
  if (!ours || (over && Date.parse(over) < Date.parse(state.startedAt ?? ''))) throw new Error(`pull request #${push.pr} is not the run's`);
  if (pr.state === 'MERGED') {
    // Once the run ended, no gate takes the head a follow-up or a merge of the base left.
    if (state.status === 'ended' || pr.headRefOid === push.headSha || followUpOf(state, push).includes(pr.headRefOid)) return true;
    throw new Error(`pull request #${push.pr} merged at ${pr.headRefOid}, which the run did not push`);
  }
  if (pr.state !== 'OPEN') throw new Error(`pull request #${push.pr} closed unmerged`);
  if (gate.gateKind === 'review') return approvedAt(repo, push.pr, pr.headRefOid);
  return gate.gateKind === 'checks' && checksAt(state, { headSha: pr.headRefOid, at: null }, pr, login, landing) === 'green';
}

// A checks, review or merged gate, on the run's pull request (pushPullRequest), which must be open, by the watcher's login, from the run's branch
// at the head the run last pushed into its base branch. A checks gate reads that head's checks as the watcher judges a pull request's
// (headChecks, checkStates) and waits until each check its base branch requires reported and every check ended: approved where each
// passed and the head stands by the run's verdicts (restand); where one did not, the pull request follow-ups fix it as a build's (poll.mts), whose head the gate takes, and the gate waits,
// rejected once the poll handed the pull request to the owner (cl:needs-human), which where nobody is asked leaves it open past its
// follow-ups, the gate waiting with it; a head that lacks a required check (one its base branch binds to an app, from that app's check run) 10
// minutes after its push and the end of its last check and workflow run fails the step, and one that reports none then passes where none is required;
// while the pull request conflicts before that, the gate waits for its conflict follow-up, and the step fails once the follow-ups gave up (gaveUp). A
// review gate waits for an approval or change request of that head, given after its push by a reviewer with write access: the newest
// decides. A merged gate waits on the pull request, which the poll merges by its own gates (poll.mts): approved once it merged at the
// run's last push or a head a follow-up of it left, rejected once it closed unmerged; merged at a merge of the base branch into that push,
// it adopts that head first; merged at any other head, the step fails. A head the pull request holds in place of the run's last push is
// adopted (adoptHead) where a follow-up of the watcher left it or it merges the base branch into that push, as the poll's own merge of the
// base does (mergeBase).
export function pullRequestGate(runId: string, state: RunState, step: Extract<LeafFlowStep, { kind: 'gate' }>): { outcome: TransitionOutcome } | typeof STEP_PENDING {
  const repo = state.repo ?? '', { baseBranch, stack } = runStart(state), push = lastPush(runId)!;
  const { pr, login, landing, ours } = pullOf(state, push);
  const into = landing !== null && pr.baseRefName === landing ? landing : null;
  const followed = pr.headRefOid === push.headSha ? [] : followUpOf(state, push);
  if (ours && pr.state === 'OPEN' && pr.headRefOid === push.headSha && followUpOf(state, push) !== 'running' && stack !== null && restackPush(runId, state, push, stack, landing)) return STEP_PENDING;
  if (step.gateKind === 'merged' && pr.state === 'CLOSED') return { outcome: 'rejected' };
  if (step.gateKind === 'merged' && pr.state === 'MERGED') {
    if (!ours || followed === 'running') throw new Error(`pull request #${push.pr} merged at ${pr.headRefOid}, which the run did not push`);
    if (pr.headRefOid !== push.headSha && !followed.includes(pr.headRefOid)) return adoptHead(runId, state, push, pr.headRefOid, 'merged', into);
    return { outcome: 'approved' };
  }
  if (pr.state === 'OPEN' && pr.headRefOid !== push.headSha) {
    if (followed === 'running') return STEP_PENDING;
    if (followed.includes(pr.headRefOid)) return adoptHead(runId, state, push, pr.headRefOid, 'follow-up', into);
    if (ours) return adoptHead(runId, state, push, pr.headRefOid, 'open', into);
  }
  if (pr.state !== 'OPEN' || !ours || pr.headRefOid !== push.headSha) throw new Error(`pull request #${push.pr} is no longer the run's: open, by ${login}, from ${state.branch} at ${push.headSha} into ${baseBranch}`);
  if (step.gateKind === 'checks') {
    const checks = checksAt(state, push, pr, login, landing);
    if (checks === 'conflict' && followUpOf(state, push) !== 'running') {
      const why = gaveUp(repo, pr, login);
      if (why !== null) throw new Error(`pull request #${push.pr} conflicts with ${pr.baseRefName}, and its follow-ups gave up: ${why}`);
    }
    if (checks === 'pending' || checks === 'conflict') return STEP_PENDING;
    if (checks === 'green') return restand(state, step, push.headSha) ?? { outcome: 'approved' };
    // A failed check is the pull request follow-ups' (poll.mts) until the poll hands the pull request to the owner.
    return pr.labels.some((l) => sameLabel(l.name, labelsOf(repo).needsHuman)) ? { outcome: 'rejected' } : STEP_PENDING;
  }
  // A head the checks gate judged keeps its standing until a follow-up moves it, which no verdict of the run names yet.
  if (step.gateKind === 'merged') return restand(state, step, push.headSha) ?? STEP_PENDING;
  const decided = decidedAt(repo, push.pr, push.headSha, push.at);
  return decided === null ? STEP_PENDING : { outcome: decided };
}

// Where the run's pull request at head no longer stands by the run's verdicts (reviewStanding), as after a follow-up changed what they read,
// the run's own review judges it again: by the step's findings transition to a recheck where a recheck of its changed files suffices
// (freshness), else by its retry transition to a review, each a step of the run's plan, once per head. A run that recorded no verdicts or
// no review config (one that took no review, as by the behavior-free pass) or whose plan has no such step goes on, and so does one at a
// head that merged base branch commits past the run's base, which no verdict of the run can name (reviewStanding onBase): the poll's
// review gate judges the head, on its newer base, at the run's merged gate (poll.mts). A head whose standing is not judged fails the step,
// as at a review step (transitionOf), so the run ends: no hold outlasts it, and its pull request goes to the poll's review gate, or to you on a failing verdict
// (ended.mts flowEnded).
// A head judged so at a merged gate is recorded (HEAD_JUDGED), once: the poll merges the run's pull request at that head alone
// (mergeHead), so never while a gate or step before the merged one is still to come.
function restand(state: RunState, step: Extract<LeafFlowStep, { kind: 'gate' }>, head: string): { outcome: 'findings' | 'retry' } | null {
  if (mergeHead(state) === head) return null;
  const { base, baseBranch, review, stack } = runStart(state);
  const judged = <T,>(f: () => T): T => { try { return f(); } catch (e) { rethrowGit(e); throw new Error(`its verdicts were not judged at ${head}: ${message(e)}`); } };
  // A stacked run's head is a rebase onto the part below it, never on the base the run started at: the poll's review gate judges its verdicts.
  const onRunBase = () => stack === null && baseBranch !== null && judged(() => hookFreeGit(flowWorktree(state.runId))('merge-base', `refs/remotes/origin/${baseBranch}`, head).trim()) === base;
  if (state.verdicts.length && review !== null && !state.verdicts.some((v) => v.headSha === head) && onRunBase()) {
    const { found } = judged(() => reviewStanding(state, flowWorktree(state.runId), head, []));
    const plan = runPlan(state), to = (outcome: 'findings' | 'retry') => plan.steps.find((s) => s.id === step.transitions[outcome]);
    if (!found.valid && found.recheck !== null && to('findings')?.role === 'recheck') return { outcome: 'findings' };
    const again = to('retry');
    if (!found.valid && again !== undefined && startsReview(again)) return { outcome: 'retry' };
  }
  if (step.gateKind !== 'merged') return null;
  const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-judged-'));
  try {
    writeFileSync(join(tmp, 'head'), head);
    recordArtifact(state.runId, { sourcePath: join(tmp, 'head'), name: `${HEAD_JUDGED}-${head}`, kind: HEAD_JUDGED });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return null;
}

// The follow-up and regenerate jobs of the watcher (cedarloom.mts, the pull request follow-ups) on the run's pull request at a head the run
// pushed, as a worker that continues a capped one keeps that one's start head: running while one has not ended, else the commits they left
// (Job left) that the run has not taken yet, which their workers may have pushed to the run's branch, as a push by anyone else may not.
function followUpOf(state: RunState, push: Pushed): 'running' | string[] {
  const repo = (state.repo ?? '').toLowerCase(), pushed = readJournal(state.runId).events.flatMap((e) => (e.event === 'pr.pushed' ? [e.headSha] : []));
  const found = readJobs().jobs.filter((j) => (j.followUp || j.regenerate) && j.repo.toLowerCase() === repo && j.pr === push.pr && j.head !== undefined && pushed.includes(j.head));
  return found.some((j) => !j.handled) ? 'running' : found.flatMap((j) => j.left ?? []).filter((head) => !pushed.includes(head));
}

// Takes head, which the run's pull request holds, as the run's: as a follow-up of the watcher on the run's last push left it, or as a merge
// of the base branch into that push (by the poll, or a person's update of the branch) while the pull request is open, or once it merged
// there. A merge is judged in the watcher's clone, whose objects no worker of the run writes, as git merges a file's contents too: fetched
// there by its ID with the base branch's tip the repository provider gives, its parents must be that push and a commit of the base branch,
// and its tree the one git merges them to. Fetched into the worktree with the base branch's tip (the run's branch, or head itself once
// merged, as its branch may be gone), head must descend from that push, and its commits, new trees and new blobs read as their IDs name them, none
// but the base branch's own keeping CI from running (verifyHead). The worktree moves to it, recorded as pr.pushed, and the gate reads it
// again. Else the step fails as for a push by anyone else, also where the head of a merged pull request cannot be fetched.
// The heads the pull request of a stack's part had, newest first, which the part above it may still hold: a part is rebased itself when the
// one under it merges.
const headsOf = (repo: string, part: number) => listRuns({ only: isFlowRun }).runs.filter((r) => sameRepo(r.repo, repo) && r.pr === part).flatMap((r) => readJournal(r.runId).events.filter((e): e is Pushed => e.event === 'pr.pushed').map((e) => e.headSha)).toReversed();
// The rebases of a part that conflicted, by the part's head and the lower part's state and head: tried once each, then its follow-ups' to resolve.
const unrestacked = new Set<string>();
const restackKey = (repo: string, head: string, part: { state: string; headRefOid: string }) => `${repo.toLowerCase()} ${head} ${part.state} ${part.headRefOid}`;
// Whether the gate of the open run rebases its stacked part, at head, on its next turn (restackPush), so its conflict is no worker's yet.
export function restacks(state: RunState, head: string, def: string): boolean {
  const repo = state.repo ?? '', { clone, stack: lower } = runStart(state);
  if (lower === null || clone === null || state.branch === null) return false;
  const part = repositoryOf(repo).pullRequest(repo, lower);
  return part.state !== 'CLOSED' && !unrestacked.has(restackKey(repo, head, part)) && restackDue(clone, { branch: state.branch, head, def, lower: { number: lower, state: part.state, head: part.headRefOid }, seen: headsOf(repo, lower) }) !== null;
}
// The run's part, pushed at push.headSha, brought up to date with the part below it, #lower, or the default branch (landing), once that
// merged: rebased by the watcher (stack.mts, decision 0023), signed where the base's rules or git's config sign, and recorded as the run's
// push, as a worker's push is. True where it pushed. A conflict leaves the part as it is, as any pull request: its conflict follow-up merges
// its base in where the host says that conflicts, and the gate goes on. A lower part closed unmerged fails the run.
function restackPush(runId: string, state: RunState, push: Pushed, lower: number, landing: string | null): boolean {
  const repo = state.repo ?? '', branch = state.branch ?? '', { clone } = runStart(state), provider = repositoryOf(repo);
  if (clone === null || landing === null) throw new Error('the run recorded no clone, or its repository has no default branch');
  const part = read(`pull request #${lower}`, () => provider.pullRequest(repo, lower));
  const at = restackKey(repo, push.headSha, part);
  if (unrestacked.has(at)) return false;
  // A push would take it out of the merge queue, or the host refuses it: it lands as it is, or is restacked once out of it.
  if (part.state === 'MERGED' && read(`the merge queue of #${push.pr}`, () => provider.mergeQueue(repo, push.pr)).queued) return false;
  const own = hookFreeGit(clone);
  const sign = () => read(`the rules of ${landing}`, () => provider.branchRules(repo, landing).signedCommits) || read('git config', () => gitSigns(own));
  let done: string | string[] | null;
  try { done = restackTo(clone, { branch, head: push.headSha, def: landing, lower: { number: lower, state: part.state, head: part.headRefOid }, seen: headsOf(repo, lower), sign }, () => {}, own); } catch (e) {
    if (part.state === 'CLOSED') throw e;
    throw new Unread(`pull request #${push.pr} not restacked: ${message(e)}`);
  }
  if (done === null) return false;
  if (Array.isArray(done)) {
    unrestacked.add(at);
    log(`${repo}#${push.pr}: not restacked onto #${lower}, conflicts in ${done.join(', ')}: left to its follow-ups`);
    return false;
  }
  const tree = flowWorktree(runId), git = runGit(state, tree);
  try { git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`); git('checkout', '--quiet', '--detach', done); } catch (e) { throw new Unread(`the restack ${done} not fetched: ${message(e)}`); }
  appendEvent(runId, { event: 'pr.pushed', pr: push.pr, headSha: done });
  return true;
}

function adoptHead(runId: string, state: RunState, push: Pushed, head: string, as: 'follow-up' | 'open' | 'merged', into: string | null): typeof STEP_PENDING {
  const repo = state.repo ?? '', branch = state.branch ?? '', { baseBranch: started, clone } = runStart(state), tree = flowWorktree(runId);
  // The branch the pull request goes into now: the default branch for a stacked run whose part below merged.
  const baseBranch = into ?? started;
  if (baseBranch === null) throw new Error('the run recorded no base branch');
  const lead = `pull request #${push.pr} ${as === 'merged' ? `merged at ${head}, which the run did not push` : 'is no longer the run\'s'}`;
  const unfetched = (what: string, e: unknown) => (as === 'merged' ? new Error(`${lead}, and ${what} was not fetched: ${message(e)}`) : new Unread(`${what} not fetched: ${message(e)}`));
  if (as !== 'follow-up') {
    if (clone === null) throw new Error(`${lead}: the run recorded no clone to judge its merge in`);
    const at = read(`branch ${baseBranch}`, () => repositoryOf(repo).branchHead(repo, baseBranch));
    if (at === null) throw new Error(`${lead}: its base branch ${baseBranch} is gone`);
    const own = hookFreeGit(clone);
    try { own('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', head, at); } catch (e) { throw unfetched(`its head ${head} with ${baseBranch} at ${at}`, e); }
    const based = baseParent(own, push.headSha, head, at);
    if (based === null || !mergedTo(own, push.headSha, based, head)) throw new Error(`${lead}: its head ${head} is no merge of ${baseBranch} into the run's ${push.headSha}`);
  }
  const env = runSandbox(state) !== 'none' ? { GIT_ALLOW_PROTOCOL: 'https' } : {};
  const git = hookFreeGit(tree, undefined, undefined, env);
  const ref = (b: string) => `refs/remotes/origin/${b}`;
  try { git('fetch', '--quiet', '--no-tags', 'origin', as === 'merged' ? head : `+refs/heads/${branch}:${ref(branch)}`, `+refs/heads/${baseBranch}:${ref(baseBranch)}`); } catch (e) { throw unfetched(as === 'merged' ? `its head ${head}` : `branches ${branch} and ${baseBranch}`, e); }
  const fetched = git('rev-parse', '--verify', `${as === 'merged' ? head : ref(branch)}^{commit}`).trim(), tip = git('rev-parse', '--verify', `${ref(baseBranch)}^{commit}`).trim();
  if (fetched !== head) throw new Unread(`branch ${branch} moved on to ${fetched} while it was read`);
  try { git('merge-base', '--is-ancestor', push.headSha, head); } catch { throw new Error(`the ${as === 'follow-up' ? 'follow-up' : 'pull request'}'s head ${head} does not descend from the run's ${push.headSha}`); }
  verifyHead(git, hookFreeGitBatch(tree, undefined, undefined, env), push.headSha, head, { merged: tip });
  git('checkout', '--quiet', '--detach', head);
  appendEvent(runId, { event: 'pr.pushed', pr: push.pr, headSha: head });
  return STEP_PENDING;
}

// The commit of the base branch (an ancestor of its tip) head merges into pushed, its first parent, as its second and last; else null.
function baseParent(git: (...args: string[]) => string, pushed: string, head: string, tip: string): string | null {
  const [, first, base, ...more] = git('rev-list', '--parents', '-n', '1', head).trim().split(' ');
  if (first !== pushed || base === undefined || more.length) return null;
  try { git('merge-base', '--is-ancestor', base, tip); } catch { return null; }
  return base;
}

// Whether head's tree is the one git merges pushed and base to; a merge that conflicts is not.
function mergedTo(git: (...args: string[]) => string, pushed: string, base: string, head: string): boolean {
  try { return git('merge-tree', '--write-tree', '--no-messages', pushed, base).split('\n')[0] === git('rev-parse', '--verify', `${head}^{tree}`).trim(); } catch { return false; }
}
