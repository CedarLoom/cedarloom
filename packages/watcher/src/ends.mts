// Ending workers: a flow run's issue closed or retried (closeDone, retryOnce), a usage-limit end and its
// continue (limitEnd, continueLimited), the owner's cap lifts (uncapped), and the stops of a job out of time or stalled.
import { createHash, randomUUID } from 'node:crypto';
import { type Dirent, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Issue, LabelHistory } from '@cedarloom/contracts/tracker';
import { hookFreeGit } from '@cedarloom/shared/git';
import { formatQuestion, quote, type Question } from '@cedarloom/shared/question';
import { unguarded } from '@cedarloom/providers/registry';
import { ownerAnswerOf } from '@cedarloom/config/verdict';
import { accountName, resetOf } from '@cedarloom/config/account-usage';
import { measure, readings as hostReadings, reserved } from './capacity.mts';
import { writers } from '@cedarloom/shared/precheck';
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { accountsMap, type Action, answerAt, type Taking } from '@cedarloom/config/config';
import { asksNobody, choiceOf, type Decided, rowOfTaken, type Taken } from './choices.mts';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { ENTRY, entryOf } from './queue.mts';
import { type CareHeld, careHeldOf } from './care.mts';
import { capOf, keysOf, parse as parseCaps, type Cap, type Caps } from './caps.mts';
import { read as readTasks } from './tasks.mts';
import { type Event, type WaitCause } from '@cedarloom/shared/task-record';
import { TOOK } from './merge/comments.mts';
import { conflictHeld } from './merge/conflicts.mts';
import { capStopped } from './watch.mts';
import { type Text } from './records/pull-request.mts';
import { isTaken, addLabel, append, CAPS, CHOICES, committedConfig, QUEUE, type Config, DIR, dropLabel, edited, homeOf, type Job, label, labelsOf, LIMITS, live, loader, log, type Memory, message, namesOf, note, type OwnerStep, ownerStep, type Poll, readJson, remember, replaceJobIfNotCancelled, repoConfig, repositoryOf, sameLabel, syncCancelled, TASKS, trackerOf, unlabel, VERSION, writeJobs, writeJson } from './common.mts';
import { closeCompleted, tellNotClosed } from './not-closed.mts';
import { loginAt } from './branch-rules.mts';
import { issueTrust } from './issue-trust.mts';
import { hostedCandidates, type AnyCandidate } from './model-servers.mts';
import { noteSection, notesOf } from './records/notes.mts';
import { runStarted, takeMoved } from './run-journal.mts';
import { lacksRights } from './token-rights.mts';
import { accountArgs, admitted, capabilitiesOf, ended, endWaits, faulted, HostFault, kindOf, leftOf, pickedAccountOf, pluginArgs, provider, quietOf, runningWorkers, sandboxArgs, sandboxOf, workerArgs } from './starts.mts';
import { heldByHooks } from './starts/branch-hooks.mts';
import type { Limit } from '@cedarloom/contracts/session';
import { sameRepo } from '@cedarloom/shared/repository';

// The answer of c's repository for c's action at its class; a config it cannot read notifies.
// answers, where given, are the rows the decision was judged by, not the config as read now.
const answerOf = (c: Taken, answers?: Config['answers']) => {
  const [action, risk] = rowOfTaken(c);
  try { return (answers ?? repoConfig(c.repo)?.cfg.answers)?.[action][risk] ?? 'notify'; } catch { return 'notify'; }
};
// A default taken in place of an owner ask, recorded in choices.jsonl once post returns: the gh call that does what the default
// needs and posts the comment saying it, printing that comment's link. post gets whether the answer is allow, where it posts no
// comment for the owner, only one the watcher reads back as its own state. A post that throws records nothing, so the caller's retry
// records it once.
export function defaulted(c: Taken, post: (allow: boolean) => string, answers?: Config['answers']) { chose(c, /^https:\/\/\S+$/m.exec(post(answerOf(c, answers) === 'allow'))?.[0] ?? null, answers); }
// The line of default c in choices.jsonl, with the link of its comment or null. Where the repository's answer for its action at its class is
// allow, the log says it too, as `cedarloom choices` lists no such line among the choices made for the owner.
export function chose(c: Taken, url: string | null, answers?: Config['answers']) {
  const [action, risk] = rowOfTaken(c), answer = answerOf(c, answers);
  if (answer === 'allow') log(`${c.repo}#${c.n}: default taken by autonomy.actions.${action} allow: ${c.reason}`);
  const decided: Decided = { pull: c.issue ? null : c.n, row: { action, risk, answer } };
  try { append(CHOICES, { ...choiceOf(c, url), ...decided }); } catch (e) { log(`${c.repo}#${c.n}: default taken not recorded: ${message(e)}`, 'error'); }
}
// The line of a stop for the owner in choices.jsonl, once it took effect: on issue or pull request n of repo, by the row of action at risk.
// None where that row does not ask, as the owner gets such a stop at every answer. answers: the rows it was judged by.
export function recordAsk({ repo, n, issue, reason, action, risk }: { repo: string; n: number; issue?: true; reason: string; action: Action; risk: Risk }, answers: Config['answers']) {
  if (answerAt(answers, action, risk) !== 'ask') return;
  const decided: Decided = { pull: issue ? null : n, row: { action, risk, answer: 'ask' } };
  try { append(CHOICES, { at: new Date().toISOString(), task: `${repo}#${n}`, reason, ...decided }); } catch (e) { log(`${repo}#${n}: stop for the owner not recorded: ${message(e)}`, 'error'); }
}
// The line of a question a worker left for the owner: read at the least class from its task's (risk) where the questions row asks, as its
// level lets it decide what is below.
export function recordQuestion(at: { repo: string; n: number; issue?: true }, risk: Risk, answers: Config['answers']) {
  const from = RISKS.slice(RISKS.indexOf(risk)).find((r) => answerAt(answers, 'questions', r) === 'ask');
  if (from) recordAsk({ ...at, reason: 'a question of its worker', action: 'questions', risk: from }, answers);
}
// The label events of pull request n, oldest first, its label names in lower case.
export const labelEvents = (repo: string, n: number) => repositoryOf(repo).pullRequestLabelEvents(repo, n, true).map((e) => ({ ...e, label: e.label.toLowerCase() }));
// The label events of issue n, as labelEvents gives a pull request's.
const issueLabelEvents = (repo: string, n: number) => trackerOf(repo).events(repo, n, true)
  .flatMap(({ event, label, at }) => ((event === 'labeled' || event === 'unlabeled') && label !== null ? [{ event, label: label.toLowerCase(), at, by: null }] : []));
// The time label name was last added (labeled) or removed (unlabeled) on pull request n, or on issue n where issue is set.
export function labelTimes(repo: string, n: number, issue = false) {
  const events = issue ? issueLabelEvents(repo, n) : labelEvents(repo, n);
  return (event: 'labeled' | 'unlabeled', name: string, before?: string | null) => events.filter((e) => e.event === event && e.label === name.toLowerCase() && (!before || Date.parse(e.at) < Date.parse(before))).at(-1)?.at ?? null;
}
export const ownerAnswer = (repo: string, n: number, name: string, owners: string[], self: string) => ownerAnswerOf(labelEvents(repo, n), [repo.split('/')[0] ?? '', ...owners], name, self);
// The texts of pull request n: its comments, reviews and review comments.
export function texts(repo: string, n: number): Text[] {
  const of = (kind: Text['kind']) => (t: Omit<Text, 'kind' | 'body'> & { body: string | null }): Text => ({ ...t, kind, body: t.body ?? '' });
  const repository = repositoryOf(repo);
  return [
    ...repository.pullRequestComments(repo, n, true).map(of('comment')),
    ...repository.reviews(repo, n, true).map(of('review')),
    ...repository.reviewComments(repo, n, true).map(of('review comment')),
  ];
}
// Issue n, or null when there is none (deleted, say): gh reports that it cannot resolve the number.
export function issueAt(repo: string, n: number): Issue | null {
  try { return trackerOf(repo).view(repo, n); } catch (e) {
    if (/Could not resolve to an issue/.test(String((e as { stderr?: string }).stderr ?? ''))) return null;
    throw e;
  }
}
export const issueState = (repo: string, n: number): string | null => issueAt(repo, n)?.state ?? null;
// The commit of the job's branch on origin, or null when origin has no such branch: a new fix on it could not push without force.
export const headOf = (job: Pick<Job, 'repo' | 'branch'>) => repositoryOf(job.repo).branchHead(job.repo, job.branch);
// The owner issue of title: the issue known names while it exists and is open or reopen holds, else the one found by its exact title among
// the watcher's own issues, an open one first and a closed one only where its body has all links, else a new one, labelled
// needs-human. An open one gets the current text and the label again. One the owner closed stays closed, but reopen (a failed fix run,
// or true for that issue's number) reopens it: closing it asked for the fix again. Returns its number.
export function ownerIssue(repo: string, { title, body, links = [] }: { title: string; body: string; links?: string[] }, reopen: boolean | ((n: number) => boolean) = false, known?: number, step: OwnerStep = 'needs-human'): number {
  // Search drops punctuation, so the exact title is picked out here.
  const state = known === undefined ? null : issueState(repo, known);
  const found = known !== undefined && state !== null && (state === 'OPEN' || reopen) ? { number: known, state }
    : trackerOf(repo).list(repo, { state: 'all', search: `in:title "${title}" author:@me`, limit: 100 }).filter((i) => i.title === title && (i.state === 'OPEN' || links.every((l) => i.body.split(/\s+/).includes(l)))).toSorted((a, b) => Number(b.state === 'OPEN') - Number(a.state === 'OPEN'))[0];
  const again = found !== undefined && found.state !== 'OPEN' && (typeof reopen === 'function' ? reopen(found.number) : reopen);
  if (found && again) trackerOf(repo).reopen(repo, found.number);
  if (found && (found.state === 'OPEN' || again)) {
    trackerOf(repo).edit(repo, found.number, { title, addLabels: [labelsOf(repo).needsHuman], body: agentPost(body) });
    ownerStep(step, repo, found.number, 'issue');
  }
  if (found) return found.number;
  const url = trackerOf(repo).create(repo, title, [labelsOf(repo).needsHuman], agentPost(body));
  const created = repositoryOf(repo).parseWebUrl(url);
  if (created?.kind !== 'issue') throw new Error(`gh issue create printed no issue: ${url}`);
  const n = created.number;
  ownerStep(step, repo, n, 'issue');
  return n;
}
// Whether issue n is open with no open pull request from the repository itself that closes it (a worker's `Closes` line links one; an
// outsider's comes from a fork) and not yet labelled needs-human. A merged one is an earlier turn's: the issue was opened again since. A deleted or moved issue is not.
function unfinished(repo: string, n: number): boolean {
  const issue = trackerOf(repo).closing(repo, n);
  return issue !== null && issue.state === 'OPEN' && !issue.labels.some((l) => sameLabel(l, labelsOf(repo).needsHuman)) && !issue.closedBy.some((pr) => pr.state === 'OPEN' && !pr.isCrossRepository);
}
// Issue n of repo goes to the owner when it is unfinished (above): one comment that says why (none when why is null, after `stop`) and
// quotes detail, then needs-human, which ends unfinished, so a failed comment is posted again next poll. The retry names its ready
// label, or its queue entry for an issue the owner's queue started (queued). Where the questions row does not ask at critical (leftOpen; since: when its worker started) the
// issue stays open without needs-human and leaves the owner's queue, so no worker starts it again on its own: the comment says why,
// once after since. next: what the owner can do, where a plain retry ends the same. True once the owner has it.
export function toOwner(repo: string, n: number, why: string | null, ready: string, queued: boolean, detail: Question | string | null, leftOpen?: { self: string | null; since: string }, next?: string): boolean {
  if (!unfinished(repo, n)) return false;
  const quoted = detail ? `\n\n${typeof detail === 'string' ? quote(detail) : formatQuestion(detail)}` : '';
  if (leftOpen) {
    // Out of the queue first: a failed write throws before the comment, so the next poll tries both again.
    if (queued) edited(QUEUE, () => writeJson(QUEUE, readJson<string[]>(QUEUE, []).filter((e) => { const q = entryOf(e); return !(q && sameRepo(q.tracker, repo) && q.n === n); })));
    const posts = trackerOf(repo).comments(repo, n, false);
    const said = posts.some((p) => (leftOpen.self === null || p.author?.toLowerCase() === leftOpen.self.toLowerCase()) && byAgent(p.body ?? '') && (p.body ?? '').startsWith(TOOK) && Date.parse(p.at) >= Date.parse(leftOpen.since));
    const retry = queued ? 'queue it again with `cedarloom queue add`' : `add \`${ready}\` again`;
    if (!said && why !== null) defaulted({ repo, n, issue: true, kind: 'issue open', reason: why }, () => trackerOf(repo).comment(repo, n, agentPost(`${TOOK} leaving the issue open: ${why}. No worker starts it again on its own: to retry, ${retry}; to take it yourself, add \`${labelsOf(repo).needsHuman}\`.${quoted}`)));
    return false;
  }
  const retry = queued ? ': it stays queued' : ` and add \`${ready}\` again`;
  if (why !== null) trackerOf(repo).comment(repo, n, agentPost(`${why}, so it waits for you. ${next ?? `To retry, remove \`${labelsOf(repo).needsHuman}\`${retry}.`}${quoted}`));
  label(repo, n, 'issue');
  return true;
}
// The outside tracker's issue of a flow run whose pull request (url) merged: no closing reference of the repository reaches
// it, so the watcher closes it as completed with the link, or gives it to the owner (closeCompleted), then drops cl:session, which holds
// its queue entry until then. A failed call throws, so the next poll tries again.
export function closeOutside(tracker: string, issue: number, url: string) {
  if (trackerOf(tracker).view(tracker, issue).state === 'OPEN') closeCompleted(tracker, issue, `Its CedarLoom worker's pull request merged: ${url}`);
  dropLabel(tracker, issue, 'issue', labelsOf(tracker).session);
}
// Where the closes row does not ask at critical, the issue of a flow run whose step's worker reports every done check passing at sha (a full commit id) closes as completed,
// with the commit in its close comment, when sha is on the default branch, the issue is unfinished, not queued by the owner and its
// text trusted (issue-trust.mts). The
// close's log line, or null where the issue goes to the owner: nothing changed, or told and labelled where no step of its tracker closes it. No done check runs here: a reopen undoes it.
// Undefined, nothing decided, where a bot wrote or edited it while the App bot login is unread: the next poll decides.
export function closeDone(job: Pick<Job, 'repo' | 'issue' | 'queued'> & { ready: string }, sha: string, appBot: string | null | undefined): string | null | undefined {
  if (job.issue === undefined || job.queued) return null;
  const found = repoConfig(job.repo);
  if (!found || answerAt(found.cfg.answers, 'closes', 'critical') === 'ask' || !unfinished(job.repo, job.issue)) return null;
  const item = trackerOf(job.repo).read(job.repo, job.issue, true);
  const trust = issueTrust({ repo: job.repo, home: job.repo, cfg: found.cfg, appBot, writes: writers((login) => repositoryOf(job.repo).permission(job.repo, login)) });
  if (!trust.counts(item)) return trust.waits(item) ? undefined : null;
  // The default branch holds sha when it is ahead of sha or the same commit; a commit GitHub cannot find goes to the owner.
  let status = '';
  try { status = repositoryOf(job.repo).compareStatus(job.repo, sha, found.base, false); } catch { return null; }
  if (status !== 'ahead' && status !== 'identical') return null;
  dropLabel(job.repo, job.issue, 'issue', labelsOf(job.repo).session);
  dropLabel(job.repo, job.issue, 'issue', job.ready);
  // gh prints no link for a close's comment: the issue's stands for it.
  const n = job.issue, passes = `its CedarLoom worker reports that every done check already passes on \`${found.base}\` at ${sha}, so it built nothing.`;
  try {
    defaulted({ repo: job.repo, n, issue: true, kind: 'close', reason: `its worker reports every done check passing on ${found.base} at ${sha.slice(0, 7)}` }, (allow) => {
      trackerOf(job.repo).close(job.repo, n, allow ? { reason: 'completed' } : { reason: 'completed', comment: agentPost(`${TOOK} closing the issue: ${passes} If one does not, reopen the issue.`) });
      return item.url;
    });
  } catch (e) {
    tellNotClosed(trackerOf(job.repo), job.repo, n, e, `I${passes.slice(1)}`);
    label(job.repo, n, 'issue');
    return null;
  }
  return `closed as completed at ${sha.slice(0, 7)} by autonomy.actions.closes`;
}
// The heading of the comment with which the watcher retries a flow run's issue once (where the questions row does not ask), and the words
// before the branch it names where the retried worker pushed one.
export const RETRY = 'CedarLoom retries this issue once:';
export const RETRY_BRANCH = 'which continues the branch';
// Whether a comment by author with body is the watcher's (self) retry comment.
export const retryPost = (author: string | null | undefined, body: string | null, self: string) => self !== '' && author?.toLowerCase() === self.toLowerCase() && byAgent(body) && body?.startsWith(RETRY) === true;
// The issue of a flow run whose worker failed outside its work (why) gets one retry in place of the owner, taken at the level ask: the
// issue loses cl:session and gets its ready label again (a queued one stays queued), so the next worker continues the branch, to
// which push puts this one's commits first (pushForRetry), or starts afresh where there are none. False, and nothing changed, when the issue is not unfinished or has the watcher's
// (self) retry comment already, or is an outside tracker's, whose comments the watcher cannot tell as its own: the failure goes to the
// owner. The labels go first and the comment last, so a failed call retries whole next poll.
export function retryOnce(job: Pick<Job, 'repo' | 'branch' | 'issue' | 'tracker' | 'queued'> & { ready: string; risk?: Risk }, why: string, ask: Taking, self: string, push: () => void): boolean {
  if (job.tracker !== undefined || job.issue === undefined || !unfinished(job.repo, job.issue)) return false;
  const posts = trackerOf(job.repo).comments(job.repo, job.issue, false);
  if (posts.some((p) => retryPost(p.author, p.body, self))) return false;
  push();
  dropLabel(job.repo, job.issue, 'issue', labelsOf(job.repo).session);
  if (!job.queued) addLabel(job.repo, job.issue, 'issue', job.ready);
  const n = job.issue;
  // Posted at allow too: the comment is how the watcher tells the retry was taken once (retryPost).
  defaulted({ repo: job.repo, n, issue: true, kind: 'retry', ask, reason: `its worker ${why} without a pull request`, ...(job.risk ? { risk: job.risk } : {}) }, () => trackerOf(job.repo).comment(job.repo, n, agentPost(`${RETRY} its CedarLoom worker ${why} without a pull request. CedarLoom takes the default in place of asking you: one more worker, ${headOf(job) ? `${RETRY_BRANCH} \`${job.branch}\` where this one pushed it` : 'from the default branch, as this one pushed nothing'}. If that one fails too, the issue ${asksNobody(ask) ? 'stays open with no worker on it' : 'waits for you'}. To stop the retry, add \`${labelsOf(job.repo).needsHuman}\`.`)));
  return true;
}
export const waitsOn = (job: Pick<Job, 'waited'>, cause: WaitCause) => job.waited?.some((w) => w.cause === cause && w.to === undefined) ?? false;
// Opens a wait of cause at at, unless one lasts.
export function wait(job: Job, cause: WaitCause, at: number) {
  if (!waitsOn(job, cause)) (job.waited ??= []).push({ cause, from: new Date(at).toISOString() });
}
// Sets job aside past the wait limit (pastWaits): its session stops (one that waits after its usage limit has none), it holds no slot,
// and its worktree and branch stay for its continue (continueLimited, or cappedRun for the follow-up a reply starts). Its wait goes on,
// and its ended event, unless its usage limit wrote one, marks it, with no worker outcome.
export function setAside(job: Job, jobs: Job[], hours: number) {
  if (syncCancelled(job)) return;
  const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
  if (!job.limited) { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${at}: worker ${job.job} not stopped: ${message(e)}`, 'warn'); } }
  if (syncCancelled(job)) return;
  job.waitedOut = true;
  ended(job, null, null);
  writeJobs(jobs);
  log(`${at}: worker ${job.job} set aside after ${hours} hours of waits (caps.waits); its worktree and branch stay, its slots are free`);
}
// Whether worker job stalled at now, on any agent: it has stall minutes and a worktree, and runs (not stopped,
// out of time, ended or waiting for an answer), and its progress read now (progressed) leaves its stall minutes of active time since
// its last progress, else since its run's start (quietOf). A git read that fails is logged once per job.
const unreadGit = new Set<string>();
export function stalled(job: Job, now: number): boolean {
  if (job.stall === undefined || !job.worktree || job.handled || job.stopped || job.outOfTime || job.ended || waitsOn(job, 'owner')) return false;
  progressed(job, progressOf(job.worktree, (e) => {
    if (!unreadGit.has(job.job)) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: progress read without git, its files' change times alone: ${message(e)}`, 'warn');
    unreadGit.add(job.job);
  }), now);
  return quietOf(job, now) >= job.stall * 60_000;
}
// Records the read at now of job's progress (progressOf): a state other than the last one read is progress, which ends a gap (quietOf)
// that maxGap keeps when it is the longest. The first read only records its state.
function progressed(job: Job, state: string, now: number) {
  if (job.state === state) return;
  if (job.state !== undefined) {
    job.maxGap = Math.max(job.maxGap ?? 0, Math.round(quietOf(job, now) / 60_000));
    job.lastProgress = new Date(now).toISOString();
  }
  job.state = state;
}
// What a read of worktree's progress reads, hashed: its HEAD, and what git status lists with the newest change time of the files it
// lists, so an edit of a file already listed counts. hookFreeGit runs git without hooks, an fsmonitor or optional locks, so a read
// never runs the worker's config or holds index.lock while the worker's own git runs; each git call gets PROGRESS_READ, so a worktree
// that blocks git (a FIFO .gitignore, say) holds the poll no longer. hookFreeGit refuses git status in a worktree with a submodule,
// whose own config status would run: there the newest change time of its files stands in for the status (newestFile). Where hookFreeGit
// refuses the worktree (a config key that runs a command, say, which the worker can set), that time alone stands in, and unread gets
// the refusal; a git call that fails or times out throws, so a read that fails once counts as no progress.
const PROGRESS_READ = 15_000;
function progressOf(worktree: string, unread: (e: unknown) => void): string {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  let head: string, listed: string;
  try {
    const git = hookFreeGit(worktree, undefined, PROGRESS_READ);
    head = git('rev-parse', 'HEAD');
    if (git('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) return hash(`${head}\0${newestFile(worktree)}`);
    listed = git('status', '--porcelain', '-z', '--untracked-files=all');
  } catch (e) {
    // A git that ran and failed carries its exit status; a refusal of hookFreeGit is a plain Error.
    if (e instanceof Error && 'status' in e) throw e;
    unread(e);
    return hash(`\0${newestFile(worktree)}`);
  }
  const entries = listed.split('\0');
  let newest = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.length < 4) continue;
    newest = Math.max(newest, lstatSync(join(worktree, entry.slice(3)), { throwIfNoEntry: false })?.mtimeMs ?? 0);
    // A rename's or copy's old path is the next entry.
    if (/[RC]/.test(entry.slice(0, 2))) i++;
  }
  return hash(`${head}\0${listed}\0${newest}`);
}
// The folders a walk of a worktree's files skips: git's, CedarLoom's, whose meter the watcher writes itself, and the dependency and build
// folders a worker's tools fill.
const UNWALKED = new Set(['.git', '.cedarloom', 'node_modules', '.pnpm-store', '.venv', 'venv', '__pycache__', 'target', 'dist', 'build', '.next', '.cache']);
// The newest change time of a file below root, its folders' entries included, in milliseconds; a walk that reaches WALK_LIMIT entries
// stops there. Links are not followed.
// shortcut: a worktree with more files than WALK_LIMIT outside UNWALKED reads only part of them; list them from the index if that bites.
const WALK_LIMIT = 50_000;
function newestFile(root: string): number {
  let newest = 0, seen = 0;
  const folders = [root];
  while (folders.length && seen < WALK_LIMIT) {
    const folder = folders.pop()!;
    let entries: Dirent[];
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (++seen > WALK_LIMIT) break;
      if (UNWALKED.has(entry.name)) continue;
      const path = join(folder, entry.name);
      newest = Math.max(newest, lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (entry.isDirectory()) folders.push(path);
    }
  }
  return newest;
}
// The end of a run at its agent's usage limit: the account it ran on (the job's, else the signed-in one of the reading) gets no start
// before its reset, the whole agent where that account is unknown (resetOf, in limits.json, heldBy; an earlier reset of another run
// there stays the later one), the end is recorded with outcome limit and its agent, and the job waits to continue (continueLimited).
// It costs no follow-up, posts nothing and adds no needs-human.
export function limitEnd(job: Job, limit: Limit, jobs: Job[], accounts?: Config['accounts']) {
  const now = Date.now();
  const kept = readJson<Record<string, string>>(LIMITS, {});
  const { usage } = measure(DIR, [limit.agent], () => hostReadings(accountsMap(accounts)));
  const reading = usage.state === 'on' ? usage.agents.find((h) => h.agent === limit.agent) : undefined;
  const read = reading?.state === 'read' ? reading.accounts : [];
  const id = job.account ?? read.find((a) => a.active)?.id;
  const key = id === undefined ? limit.agent : `${limit.agent}@${id}`;
  const reset = resetOf(limit.resetsAt === null ? null : Date.parse(limit.resetsAt), usage, limit.agent, now, id);
  const until = new Date(Math.max(reset, Date.parse(kept[key] ?? '') || 0)).toISOString();
  writeJson(LIMITS, { ...kept, [key]: until });
  ended(job, 'limit', null);
  job.limited = true;
  wait(job, 'limit', now);
  writeJobs(jobs);
  // An interactive session provider (such as Orca) leaves the rate-limited agent open at its prompt: close it once the limit wait is recorded.
  try {
    if (capabilitiesOf(job.sessionProvider, limit.agent).needsYou) {
      provider(job.sessionProvider, 'stop', job.job);
      delete job.session;
      writeJobs(jobs);
    }
  } catch (e) {
    log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} session not closed after usage limit: ${message(e)}`, 'warn');
  }
  log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} stopped at the ${limit.agent} usage limit; no start on ${limit.agent}${id === undefined ? '' : ` account ${accountName(read, id)}`} until ${until}`);
}
// Each job that waits after its usage limit, or handed back at build (its stage), continues as a new run on the next candidate with room, by the role it started on
// (admitted, which leaves out the agents at their limit): its provider's continue hands the worktree and branch, uncommitted edits
// included, to the new run, whose brief adds the continue line and the user's note (records/notes.mts). The new run takes the job's place in jobs.json with its own id and
// agent, its start kept, its waits ended and its time limit counted from now (begun), with no count
// comment; alerts.json follows the new id. The waiting jobs hold no slot against each other here, only against the starts after them.
// A job its candidates hold, or whose old processes may still run (exit 4), waits for the next poll; one whose continue fails is stuck and ends as a failed worker (cycle).
export function continueLimited(poll: Poll) {
  const waiting = poll.jobs.filter((j) => j.limited && !j.handled && !j.stopped && !j.closed && !j.stuck && !isTaken(j) && !lacksRights(j.repo, j.tracker));
  // A job set aside past the wait limit holds no slot (setAside).
  // Nor does one take the slot of its flow run from a branch beside it that runs.
  const beside = new Set(runningWorkers(poll).filter((j) => j.flow).map(live));
  const taken = waiting.filter((j) => !j.waitedOut).map(live).filter((k) => !beside.has(k));
  for (const k of taken) poll.running.delete(k);
  for (const job of waiting) {
    const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    // The candidate continue starts the new run on, which a refusal (exit 3) names.
    let c: AnyCandidate | null = null;
    const noteFile = join(DIR, 'briefs', `note-${randomUUID()}.md`);
    const given = job.role ?? { build: poll.cfg.models.build };
    // Its brief names its agent's own review command, which no other agent has.
    const role = job.flow?.reviewCommand ? { ...given, build: { ...given.build, candidates: given.build.candidates.filter((x) => x.agent === job.agent) } } : given;
    try {
      // Every candidate's agent refused: it waits while a refused start's hour runs (expireRefusals); where each refused the work, no agent
      // is left before a restart, and it ends as failed, as a continue that fails.
      const hosted = hostedCandidates(role.build.candidates, poll.cfg.modelServers);
      if (hosted.every((x) => poll.refused.has(x.agent))) {
        if (hosted.some((x) => poll.refused.get(x.agent)?.at !== null)) { note(poll, at, `worker ${job.job} waits to continue: every candidate's agent refused a worker, a start of the last hour among them`); continue; }
        throw new Error(`every candidate's agent refused a worker's work, until the watcher restarts: ${[...new Set(hosted.map((x) => x.agent))].join(', ')}`);
      }
      // A provider the guard does not cover runs no worker, a continued one neither; the job waits until it is guarded. A repository
      // whose config this poll did not read gets its providers from the user and local config, the only layers that set them.
      let open = poll.unguarded.get(job.repo.toLowerCase());
      if (open === undefined) {
        try {
          const cfg = loader(job.repo);
          remember(job.repo, cfg);
          open = unguarded(cfg.providers);
        } catch (e) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: its providers were not read: ${message(e)}`, 'warn'); continue; }
      }
      if (open !== null) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${open}`); continue; }
      // The trigger of the care of pull requests holds a follow-up's or review's next run as it holds a new one, never a handback's own at build.
      if (job.followUp && job.stage !== 'build') {
        let held: CareHeld | null;
        try { held = careHeldOf(committedConfig(poll, job.repo)); } catch (e) { note(poll, at, `worker ${job.job} waits to continue after its usage limit: the config was not read: ${message(e)}`, 'warn'); continue; }
        if (held) { note(poll, at, `worker ${job.job} waits to continue after its usage limit: ${held.why}`, 'info', held.hold); continue; }
      }
      // A set-aside conflict follow-up held no other: it waits for one that runs on a pull request it shares a file with, as a new one does.
      if (job.waitedOut && job.conflict && job.pr !== undefined && !job.causes?.some((x) => x.kind === 'checks')) {
        let meets: string | null;
        try { meets = conflictHeld(job.repo, job.pr, poll.lists?.get(job.repo.toLowerCase())?.prs ?? [], poll.merging, committedConfig(poll, job.repo).generated); } catch (e) { meets = `the config was not read: ${message(e)}`; }
        if (meets) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${meets}`); continue; }
      }
      // A continued worker keeps off every model server, as every role but a low or medium start does.
      const room = admitted({ ...poll, jobs: poll.jobs.filter((j) => !waiting.includes(j)) }, { ...role, noModelServer: true });
      if (!room.fits || !room.candidate) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${room.line}`); continue; }
      let hooks: string | null = null;
      const place = job.pr !== undefined ? { home: job.repo, n: job.pr, on: 'pull request' as const } : job.issue !== undefined ? { home: homeOf(job), n: job.issue, on: 'issue' as const } : null;
      if (job.worktree && existsSync(job.worktree)) try { hooks = heldByHooks(poll, { repo: job.repo, clone: job.worktree, agent: room.candidate.agent, tree: job.worktree, place }); } catch (e) { hooks = `the hook files of its branch were not read: ${message(e)}`; }
      if (hooks) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${hooks}`); continue; }
      if (syncCancelled(job)) continue;
      c = room.candidate;
      const begun = Date.now();
      const caps = capabilitiesOf(job.sessionProvider, c.agent);
      // A take that landed since the poll read the takes holds the continue: checked after its capabilities read, right before the call.
      if (takeMoved(poll.takes, keysOf(job, poll.jobs))) { note(poll, at, 'skip: taken'); continue; }
      const roomUsage = 'usage' in room ? room.usage : undefined;
      const picked = pickedAccountOf(poll, c, roomUsage, caps);
      const notes = notesOf(poll, [job]), noted = notes.length > 0 && caps.note === true;
      if (noted) {
        mkdirSync(join(DIR, 'briefs'), { recursive: true, mode: 0o700 });
        writeFileSync(noteFile, noteSection(notes.flatMap((x) => x.texts)), { mode: 0o600 });
      }
      const out = provider(job.sessionProvider, 'continue', job.job, ...workerArgs(c, poll.cfg.workerPermissionMode, caps), ...pluginArgs(caps), ...accountArgs(picked), ...sandboxArgs(job.sessionProvider, poll.cfg.sandbox), ...(noted ? ['--note-file', noteFile] : [])) as { job: string; worktree?: unknown; aside?: unknown; left?: unknown };
      const now = Date.now();
      const next: Job = { ...job, job: out.job, first: job.first ?? job.job, sandbox: (job.sandbox ?? 'none') === 'none' ? 'none' : sandboxOf(job.sessionProvider, poll.cfg.sandbox), agent: c.agent, model: c.model, begun: new Date(now).toISOString(), launched: new Date(begun).toISOString(), waited: (job.waited ?? []).map((w) => ({ ...w })), version: VERSION };
      endWaits(next, now);
      for (const k of ['limited', 'waitedOut', 'outcome', 'worktree', 'ended', 'asked', 'effort', 'used', 'spent', 'session', 'account', 'stage', 'outOfTime', 'unended', 'halted', 'capped', 'stalled', 'roundGate', 'pauseSpent', 'lastOutput', 'noted'] as const) delete next[k];
      if (c.effort !== undefined) next.effort = c.effort;
      if (picked) next.account = picked.id;
      if (typeof out.worktree === 'string' && out.worktree) next.worktree = out.worktree;
      // Re-check under JOBS lock: if `cedarloom cancel` landed while `continue` spawned, stop the new worker (retaining it for retry if stop fails) and keep the cancel.
      if (!replaceJobIfNotCancelled(poll.jobs, job, next)) {
        try {
          provider(job.sessionProvider, 'stop', out.job);
        } catch (e) {
          log(`${at}: cancelled continuation ${out.job} not stopped, kept for retry: ${message(e)}`, 'warn');
          poll.jobs.push({ ...next, stopped: true, cancelled: true, outcome: true });
          writeJobs(poll.jobs);
        }
        continue;
      }
      // The new run counts at once, so the next waiting job finds its room taken.
      poll.running.add(live(next));
      if (next.conflict) poll.merging.add(live(next));
      poll.started[c.agent] = (poll.started[c.agent] ?? 0) + 1;
      runStarted(next, kindOf(next), poll.jobs, poll.takes);
      note(poll, at, `worker ${job.job} continues as ${out.job} on ${c.agent} ${c.model}${leftOf(out)}`);
      if (notes.length && !noted) log(`${at}: worker ${out.job} did not get the summary of its handback: its session provider ${job.sessionProvider} cannot give a continued worker a note`, 'warn');
      // The new run is tracked: what follows logs its failure and leaves the job as it is.
      try {
        reserved(DIR, begun, out.job);
      } catch (e) { note(poll, at, `worker ${out.job}: after its continue: ${message(e)}`, 'warn'); }
    } catch (e) {
      // Exit 3: the candidate's agent refused the worker's mode, its CLI's version or a start without the CedarLoom hooks, or the sandbox cannot run it, and the worktree stayed with the job; it waits for the next candidate.
      if ((e as { status?: unknown }).status === 3 && c) {
        poll.refused.set(c.agent, { why: message(e), at: Date.now() });
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${c.agent} refused it: ${message(e)}`);
        continue;
      }
      // Exit 4: a process the old worker left may still run in its worktree; the job waits for the next poll.
      // So it does after a fault of the computer.
      if (e instanceof HostFault || (e as { status?: unknown }).status === 4) {
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${e instanceof HostFault ? faulted(poll, e) : message(e)}`, 'warn');
        continue;
      }
      // Its failed end replaces the limit end.
      job.stuck = true;
      delete job.outcome;
      writeJobs(poll.jobs);
      note(poll, at, `worker ${job.job} not continued, it ends as failed: ${message(e)}`, 'error');
    } finally {
      rmSync(noteFile, { force: true });
    }
  }
  for (const k of taken) poll.running.add(k);
}
// The uncapped label on a task of an open job lifts its usage caps, as `cap <task> unlimited` does, when its last addition came from a
// login with write access (writers) while no job of the task ran, and the label was not changed after it: a worker acts as the owner's
// login, and the guard refuses it the label only on the gh calls it reads. It applies once, with the later of that addition's
// time and now as the cap's at: a later `cap` wins over it, and adding the label again lifts that. A label from anyone else changes nothing and is logged once. While an
// unlimited cap at or after the addition is in force, on a pull request whose last worker the watcher stopped past its cap, it removes
// needs-human where that stop alone set it (capStopped), as capCommand does. Adds to caps.
export function uncapped(memory: Memory, jobs: Job[], caps: Caps) {
  const open = jobs.filter((j) => !j.closed);
  const tasks = [...new Set(open.flatMap((j) => keysOf(j, jobs)))].filter((k) => ENTRY.test(k));
  const items = new Map<string, LabelHistory | null>();
  // One read per 50 tasks of one issue provider; a task whose providers cannot be read is left out, logged.
  const byProvider = new Map<string, { task: string; repo: string; number: number }[]>();
  for (const task of tasks) {
    const [, repo = '', n = ''] = ENTRY.exec(task) ?? [];
    let name: string;
    try { name = namesOf(repo).issues; } catch (e) { note(memory, `${task} uncapped`, `not read, its providers were not read: ${message(e)}`, 'warn'); continue; }
    byProvider.set(name, [...(byProvider.get(name) ?? []), { task, repo, number: Number(n) }]);
  }
  try {
    for (const group of byProvider.values()) for (let i = 0; i < group.length; i += 50) {
      const chunk = group.slice(i, i + 50);
      const found = trackerOf(chunk[0]?.repo ?? '').labelled(chunk);
      chunk.forEach(({ task }, j) => items.set(task, found[j] ?? null));
    }
  } catch (e) { return note(memory, 'uncapped', `not read: ${message(e)}`, 'warn'); }
  memory.seen.delete('uncapped');
  const writes = new Map<string, ReturnType<typeof writers>>();
  let ends: Event[] | undefined;
  for (const [task, item] of items) {
    // Read with its providers above, so its names are known.
    const uncap = labelsOf(ENTRY.exec(task)?.[1] ?? '').uncapped;
    if (!item?.labels.some((l) => sameLabel(l, uncap))) continue;
    const at = `${task} ${uncap}`;
    const mine = open.filter((j) => keysOf(j, jobs).includes(task));
    const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
    if (!job) continue;
    try {
      const added = item.added.filter((e) => sameLabel(e.label, uncap)).at(-1);
      const login = added?.actor ?? null;
      const repo = job.repo.toLowerCase();
      if (!writes.has(repo)) writes.set(repo, writers((login) => repositoryOf(job.repo).permission(job.repo, login)));
      if (!added) {
        note(memory, at, 'ignored: its addition is not among the last 50 label events', 'warn');
        continue;
      }
      if (Date.parse(added.labelUpdatedAt) > Date.parse(added.at)) {
        note(memory, at, 'ignored: the label was changed after its addition, as a rename to it would', 'warn');
        continue;
      }
      if (login === null || !writes.get(repo)?.(login)) {
        note(memory, at, `ignored: added by ${login ?? 'no actor'}, who has no write access`, 'warn');
        continue;
      }
      const time = Date.parse(added.at);
      const owner = capOf(caps, job, jobs);
      if (!owner || Date.parse(owner.at) < time) {
        // The task's jobs, each from its start to its end, or on while it is not handled: up to its stop past a limit (halted), but for one
        // a person took or whose continue failed, as a session may have run after that stop.
        const keys = keysOf(job, jobs);
        ends ??= readTasks(TASKS);
        const ran = [...ends.flatMap((e) => (e.event === 'ended' && [e.issue, e.pr].some((n) => n !== null && keys.includes(`${e.repo.toLowerCase()}#${n}`)) ? [[Date.parse(e.start), Date.parse(e.at)]] : [])), ...mine.filter((j) => !j.handled).map((j) => [Date.parse(j.started), j.halted !== undefined && !j.stuck && j.takenAt === undefined ? Date.parse(j.halted) : Infinity])];
        if (ran.some(([from = 0, to = 0]) => time >= from && time <= to)) {
          note(memory, at, `ignored: added while a job of its task ran, as a worker could have`, 'warn');
          continue;
        }
        // The file as it is: an unreadable caps.json stays for the owner to fix, as the cap command leaves it.
        const set: Cap = { at: new Date(Math.max(time, Date.now())).toISOString(), unlimited: true };
        edited(CAPS, () => {
          let file: Caps = {};
          try { file = parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
          writeJson(CAPS, { ...file, [task]: set });
        });
        caps[task] = set;
        log(`${at}: added by ${login}, the usage caps of its task are lifted`);
      } else if (!owner.unlimited) continue;
      if (job.capped === undefined || job.pr === undefined || !job.handled) continue;
      const last = labelTimes(job.repo, job.pr);
      const { needsHuman } = labelsOf(job.repo);
      if (capStopped(texts(job.repo, job.pr), loginAt(job.repo, memory), { labelled: last('labeled', needsHuman), unlabelled: last('unlabeled', needsHuman) }, job.started)) {
        unlabel(job.repo, job.pr, 'pull request');
        // Noted, as this key holds the pull request's own line: the poll then writes that line again, also where its text stayed the same.
        note(memory, `${job.repo}#${job.pr}`, `${needsHuman} of its cap stop removed for ${uncap}`);
      }
    } catch (e) { note(memory, at, `not applied: ${message(e)}`, 'warn'); }
  }
}
