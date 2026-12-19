// Ending workers: a job's end, retry or hand-off to the owner (settle, closeDone, endFix, retryOnce), a usage-limit end and its
// continue (limitEnd, continueLimited), the owner's cap lifts (uncapped), and the stops of a job out of time or stalled.
import { createHash } from 'node:crypto';
import { type Dirent, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LabelHistory } from '../providers/issues/contract.mts';
import { hookFreeGit } from '../core/git.mts';
import { formatQuestion, quote, type Question } from '../core/question.mts';
import { unguarded } from '../core/registry.mts';
import { accountName, resetOf } from './account-usage.mts';
import { measure, readings as hostReadings, reserved } from './capacity.mts';
import { authorLogin, trusts, writers } from './precheck.mjs';
import { agentPost, byAgent } from './thread.mjs';
import { accountsMap } from '../core/config.mts';
import { issueText, type Handled } from './alerts.mts';
import { choiceOf, type Taken } from './choices.mts';
import { type OwnerAsk } from './order.mts';
import { ENTRY } from './queue.mts';
import { capOf, keysOf, parse as parseCaps, type Cap, type Caps } from './caps.mts';
import { read as readTasks, type Event, type WaitCause } from './tasks.mts';
import { BYPASS, capStopped, type Text } from './watch.mts';
import { addLabel, ALERTS, append, homeOf, CAPS, CHOICES, type Config, DIR, dropLabel, edited, HOUR, type Job, label, labelsOf, type Limit, LIMITS, live, loader, log, type Memory, message, namesOf, note, type OwnerStep, ownerStep, ownRepository, type Poll, readJson, remember, replaceJobIfNotCancelled, repoConfig, repositoryOf, sameLabel, type Status, syncCancelled, TASKS, trackerOf, unlabel, VERSION, writeJobs, writeJson } from './common.mts';
import { nonColabCandidates, type AnyCandidate } from './colab-routing.mts';
import { runStarted, takeMoved } from './run-journal.mts';
import { accountArgs, activeOf, admitted, capabilitiesOf, ended, endWaits, hoursOf, kindOf, leftOf, limitOf, pickedAccountOf, pluginArgs, provider, quietOf, sandboxArgs, sandboxOf, SERVER_ERROR, workerArgs } from './starts.mts';

// Whether job's task is taken now, as the poll marked it (markTaken).
export const isTaken = (job: Pick<Job, 'takenAt' | 'released'>) => job.takenAt !== undefined && job.released === undefined;
// A default taken in place of an owner ask, recorded in choices.jsonl once post, the gh call that posts the comment saying it and
// prints that comment's link, returns. A post that throws records nothing, so the caller's retry records it once.
export function defaulted(c: Taken, post: () => string) { chose(c, /^https:\/\/\S+$/m.exec(post())?.[0] ?? null); }
// The one writer of choices.jsonl: the line of default c, with the link of its comment or null.
export function chose(c: Taken, url: string | null) {
  try { append(CHOICES, choiceOf(c, url)); } catch (e) { log(`${c.repo}#${c.n}: default taken not recorded: ${message(e)}`, 'error'); }
}
// The label events of issue or pull request n, oldest first.
export const labelEvents = (repo: string, n: number) => trackerOf(repo).events(repo, n, true)
  .flatMap(({ event, label, at }) => ((event === 'labeled' || event === 'unlabeled') && label !== null ? [{ event, label: label.toLowerCase(), at }] : []));
// The time label name was last added (labeled) or removed (unlabeled) on issue or pull request n.
export function labelTimes(repo: string, n: number) {
  const events = labelEvents(repo, n);
  return (event: 'labeled' | 'unlabeled', name: string, before?: string | null) => events.filter((e) => e.event === event && e.label === name.toLowerCase() && (!before || Date.parse(e.at) < Date.parse(before))).at(-1)?.at ?? null;
}
export function texts(repo: string, n: number): Text[] {
  const of = (kind: Text['kind']) => (t: Omit<Text, 'kind' | 'body'> & { body: string | null }): Text => ({ ...t, kind, body: t.body ?? '' });
  return [
    ...trackerOf(repo).comments(repo, n, true).map(of('comment')),
    ...repositoryOf(repo).reviews(repo, n, true).map(of('review')),
    ...repositoryOf(repo).reviewComments(repo, n, true).map(of('review comment')),
  ];
}
// The state of issue n, or null when there is none (deleted, say): gh reports that it cannot resolve the number.
export function issueState(repo: string, n: number): string | null {
  try { return trackerOf(repo).view(repo, n).state; } catch (e) {
    if (/Could not resolve to an issue/.test(String((e as { stderr?: string }).stderr ?? ''))) return null;
    throw e;
  }
}
// The commit of the job's branch on origin, or null when origin has no such branch: a new fix job on it could not push without force.
export const headOf = (job: Pick<Job, 'repo' | 'branch'>) => repositoryOf(job.repo).branchHead(job.repo, job.branch);
// The owner issue of title: the issue a failed fix job retries (known) while it exists, else the one found by its exact title among
// the watcher's own issues, else a new one, labelled needs-human. An open one gets the current text and the label again. One the owner
// closed stays closed, but reopen (a failed fix job, or true for that issue's number) reopens it: closing it asked for the fix again.
// Returns its number.
export function ownerIssue(repo: string, { title, body }: { title: string; body: string }, reopen: boolean | ((n: number) => boolean) = false, known?: number, step: OwnerStep = 'needs-human'): number {
  // Search drops punctuation, so the exact title is picked out here.
  const state = known === undefined ? null : issueState(repo, known);
  const found = known !== undefined && state !== null ? { number: known, state }
    : trackerOf(repo).list(repo, { state: 'all', search: `in:title "${title}" author:@me`, limit: 100 }).find((i) => i.title === title);
  const again = found !== undefined && found.state !== 'OPEN' && (typeof reopen === 'function' ? reopen(found.number) : reopen);
  if (found && again) trackerOf(repo).reopen(repo, found.number);
  if (found && (found.state === 'OPEN' || again)) {
    trackerOf(repo).edit(repo, found.number, { title, addLabels: [labelsOf(repo).needsHuman], body: agentPost(body) });
    ownerStep(step, repo, found.number);
  }
  if (found) return found.number;
  const url = trackerOf(repo).create(repo, title, [labelsOf(repo).needsHuman], agentPost(body));
  const created = repositoryOf(repo).parseWebUrl(url);
  if (created?.kind !== 'issue') throw new Error(`gh issue create printed no issue: ${url}`);
  const n = created.number;
  ownerStep(step, repo, n);
  return n;
}
// Whether issue n is open with no open or merged pull request from the repository itself that closes it (a worker's `Closes` line
// links one; an outsider's comes from a fork) and not yet labelled needs-human. A deleted or moved issue is not.
function unfinished(repo: string, n: number): boolean {
  const issue = trackerOf(repo).closing(repo, n);
  return issue !== null && issue.state === 'OPEN' && !issue.labels.some((l) => sameLabel(l, labelsOf(repo).needsHuman)) && !issue.closedBy.some((pr) => pr.state !== 'CLOSED' && !pr.isCrossRepository);
}
// Issue n of repo goes to the owner when it is unfinished (above): one comment that says why (none when why is null, after `stop`) and
// quotes detail, then needs-human, which ends unfinished, so a failed comment is posted again next poll. The retry names its ready
// label, or its queue entry for an issue the owner's queue started (queued). At ownerAsk bypass (since: when its worker started) the
// issue stays open without needs-human and no worker starts it again on its own: the comment says why, once after since.
export function toOwner(repo: string, n: number, why: string | null, ready: string, queued: boolean, detail: Question | string | null, bypass?: { self: string; since: string }) {
  if (!unfinished(repo, n)) return;
  const quoted = detail ? `\n\n${typeof detail === 'string' ? quote(detail) : formatQuestion(detail)}` : '';
  if (bypass && why !== null) {
    const posts = trackerOf(repo).comments(repo, n, false);
    const said = posts.some((p) => p.author?.toLowerCase() === bypass.self.toLowerCase() && byAgent(p.body ?? '') && p.body?.startsWith(BYPASS) && Date.parse(p.at) >= Date.parse(bypass.since));
    if (!said) defaulted({ repo, n, kind: 'issue open', ask: 'bypass', reason: why }, () => trackerOf(repo).comment(repo, n, agentPost(`${BYPASS} leaving the issue open instead of asking: ${why}. No worker starts it again on its own: to retry, add \`${ready}\` again; to take it yourself, add \`${labelsOf(repo).needsHuman}\`.${quoted}`)));
    return;
  }
  const retry = queued ? ': it stays queued' : ` and add \`${ready}\` again`;
  if (why !== null) trackerOf(repo).comment(repo, n, agentPost(`${why}, so it waits for you. To retry, remove \`${labelsOf(repo).needsHuman}\`${retry}.${quoted}`));
  label(repo, n);
}
// The issue of a build worker, once the worker ends: the issue loses cl:session and the ready label where its claim left it. A pull
// request of the worker, draft or ready, finishes it (why undefined); without one it goes to the owner when unfinished, with why, or
// loses the labels alone after `stop`; self at ownerAsk bypass, where it stays open (toOwner), unless the owner's queue holds it: an
// entry without needs-human or cl:session would start it again. Any other job has no such issue.
export function settle(job: Job, why?: string, detail: Question | string | null = null, self?: string) {
  if (job.ready === undefined || job.issue === undefined) return;
  const home = homeOf(job);
  dropLabel(home, job.issue, labelsOf(home).session);
  dropLabel(home, job.issue, job.ready);
  if (why !== undefined) toOwner(home, job.issue, job.stopped ? null : why, job.ready, job.queued === true, detail, self === undefined || job.queued ? undefined : { self, since: job.started });
}
// An outside tracker's issue once its worker's or flow run's pull request (url) merged: no closing reference of the repository reaches
// it, so the watcher closes it as completed with the link, then drops cl:session, which holds its queue entry until then. A failed call
// throws, so the next poll tries again.
export function closeOutside(job: Pick<Job, 'tracker' | 'issue'>, url: string) {
  const { tracker, issue } = job;
  if (tracker === undefined || issue === undefined) return;
  if (trackerOf(tracker).view(tracker, issue).state === 'OPEN') trackerOf(tracker).close(tracker, issue, { reason: 'completed', comment: agentPost(`Its CedarLoom worker's pull request merged: ${url}`) });
  dropLabel(tracker, issue, labelsOf(tracker).session);
}
// trusted plus the configured GitHub App's bot, when there is one.
export const withBot = (trusted: string[], bot: string | null | undefined) => (bot ? [...trusted, bot] : trusted);

// At ownerAsk bypass, the issue of a build worker that reports every done check passing at sha (a full commit id) closes as completed,
// with the commit in its close comment, when sha is on the default branch, the issue is unfinished, not queued by the owner and its
// body's author trusted. The
// close's log line, or null, and nothing changed, where the issue goes to the owner. No done check runs here: a reopen undoes it.
// Undefined, nothing decided, where a bot wrote the body while the App bot login is unread: the next poll decides.
export function closeDone(job: Job, sha: string, appBot: string | null | undefined): string | null | undefined {
  if (job.issue === undefined || job.ready === undefined || job.queued) return null;
  const found = repoConfig(job.repo);
  if (found?.cfg.ownerAsk !== 'bypass' || !unfinished(job.repo, job.issue)) return null;
  const item = trackerOf(job.repo).read(job.repo, job.issue);
  if (!trusts({ trustedAuthors: withBot(found.cfg.trustedAuthors, found.cfg.providers.issues === 'github' ? appBot : null) }, writers((login) => repositoryOf(job.repo).permission(job.repo, login)))(item)) {
    return found.cfg.providers.issues === 'github' && appBot === undefined && authorLogin(item.author).endsWith('[bot]') ? undefined : null;
  }
  // The default branch holds sha when it is ahead of sha or the same commit; a commit GitHub cannot find goes to the owner.
  let status = '';
  try { status = repositoryOf(job.repo).compareStatus(job.repo, sha, found.base, false); } catch { return null; }
  if (status !== 'ahead' && status !== 'identical') return null;
  dropLabel(job.repo, job.issue, labelsOf(job.repo).session);
  dropLabel(job.repo, job.issue, job.ready);
  // gh prints no link for a close's comment: the issue's stands for it.
  const n = job.issue;
  defaulted({ repo: job.repo, n, kind: 'close', ask: 'bypass', reason: `its worker reports every done check passing on ${found.base} at ${sha.slice(0, 7)}` }, () => {
    trackerOf(job.repo).close(job.repo, n, { reason: 'completed', comment: agentPost(`${BYPASS} closing the issue instead of asking: its CedarLoom worker reports that every done check already passes on \`${found.base}\` at ${sha}, so it built nothing. If one does not, reopen the issue.`) });
    return item.url;
  });
  return `closed as completed at ${sha.slice(0, 7)} by ownerAsk bypass`;
}
// The heading of the comment with which the watcher retries a build worker's issue once (ownerAsk above strict), and the words
// before the branch it names where the retried worker pushed one.
export const RETRY = 'CedarLoom retries this issue once:';
export const RETRY_BRANCH = 'which continues the branch';
// Whether a comment by author with body is the watcher's (self) retry comment.
export const retryPost = (author: string | null | undefined, body: string | null, self: string) => self !== '' && author?.toLowerCase() === self.toLowerCase() && byAgent(body) && body?.startsWith(RETRY) === true;
// The issue of a build worker that failed outside its work (why) gets one retry in place of the owner, as ownerAsk ask allows: the
// issue loses cl:session and gets its ready label again (a queued one stays queued), so the next worker continues the branch this one
// pushed, or starts afresh where it pushed nothing. False, and nothing changed, when the issue is not unfinished or has the watcher's
// (self) retry comment already, or is an outside tracker's, whose comments the watcher cannot tell as its own: the failure goes to the
// owner. The labels go first and the comment last, so a failed call retries whole next poll.
export function retryOnce(job: Pick<Job, 'repo' | 'branch' | 'issue' | 'ready' | 'tracker' | 'queued'>, why: string, ask: Exclude<OwnerAsk, 'strict'>, self: string): boolean {
  if (job.tracker !== undefined || job.ready === undefined || job.issue === undefined || !unfinished(job.repo, job.issue)) return false;
  const posts = trackerOf(job.repo).comments(job.repo, job.issue, false);
  if (posts.some((p) => retryPost(p.author, p.body, self))) return false;
  dropLabel(job.repo, job.issue, labelsOf(job.repo).session);
  if (!job.queued) addLabel(job.repo, job.issue, job.ready);
  const n = job.issue;
  defaulted({ repo: job.repo, n, kind: 'retry', ask, reason: `its worker ${why} without a pull request` }, () => trackerOf(job.repo).comment(job.repo, n, agentPost(`${RETRY} its CedarLoom worker ${why} without a pull request. By \`ownerAsk\` ${ask}, CedarLoom takes the default in place of asking you: one more worker, ${headOf(job) ? `${RETRY_BRANCH} \`${job.branch}\` where this one pushed it` : 'from the default branch, as this one pushed nothing'}. If that one fails too, the issue ${ask === 'bypass' && !job.queued ? 'stays open with no worker on it' : 'waits for you'}. To stop the retry, add \`${labelsOf(job.repo).needsHuman}\`.`)));
  return true;
}
// The pull request of a fix job, looked up by its branch, from now on stands for it (job.pr). Never takes the worker's result.pr,
// which could name any pull request, nor an earlier attempt's on a reused branch: one opened before the job started (10 minutes allowed
// for this machine's clock) or closed before it. True when there is one.
export function prOf(job: Job): boolean {
  const prs = repositoryOf(job.repo).pullRequests(job.repo, { state: 'all', head: job.branch });
  const opened = prs.find((pr) => pr.headRefName === job.branch && !pr.isCrossRepository && Date.parse(pr.createdAt) >= Date.parse(job.started) - 10 * 60_000 && !(pr.closedAt && Date.parse(pr.closedAt) < Date.parse(job.started)));
  if (opened) job.pr = opened.number;
  return opened !== undefined;
}
// The pull request of a build worker without one, whose result's or status's reason names a GitHub 5xx (a failed
// `gh pr create`): when its branch's head on origin is its own (committed after it started, less 10 minutes for this machine's clock,
// as prOf), the watcher opens it as a ready pull request, titled as that commit, with the worker's summary and the `Closes` line of its
// issue as body, and it stands for the worker from then on (job.pr). One try per job (prTried, set before the create): a failed create
// links a pull request GitHub made anyway (prOf), also on a later poll that retries a failed end, else is logged and the worker ends
// without one. Never after `stop`. True when the worker has a pull request.
export function openAfter5xx(job: Job, s: Status): boolean {
  if (job.stopped || job.prTried || ![s.result?.reason, s.reason].some((t) => t && SERVER_ERROR.test(t))) return false;
  const sha = headOf(job);
  if (sha === null) return false;
  const commit = repositoryOf(job.repo).commit(job.repo, sha);
  if (commit.date === null || Date.parse(commit.date) < Date.parse(job.started) - 10 * 60_000) return false;
  // Kept in jobs.json, written after the loop also when this end fails part-way.
  job.prTried = true;
  try {
    const title = commit.message.split(/\r?\n/)[0]!.trim();
    // An outside tracker's issue is named, not closed: its merge closes it (closeOutside).
    const named = job.tracker === undefined ? `Closes ${job.repo}#${job.issue}` : job.key ? `${job.tracker}-${job.issue}` : `${job.tracker}#${job.issue}`;
    const body = [s.result?.summary?.trim(), job.issue === undefined ? '' : named].filter(Boolean).join('\n\n');
    const url = repositoryOf(job.repo).createPullRequest(job.repo, job.branch, title, agentPost(body)).trim();
    const created = repositoryOf(job.repo).parseWebUrl(url);
    if (created?.kind !== 'pullRequest') throw new Error(`gh pr create named no pull request: ${url}`);
    const n = created.number;
    job.pr = n;
    log(`${job.repo}#${n}: worker ${job.job} pushed ${job.branch} without a pull request after a GitHub 5xx, pull request opened`);
    return true;
  } catch (e) {
    log(`${job.repo} ${job.branch}: worker ${job.job}: pull request not opened after a GitHub 5xx: ${message(e)}`, 'error');
    return prOf(job);
  }
}
// The end of a fix worker that has no pull request yet: without one, the job gets one owner issue that names all its alerts and quotes
// the worker's own question or reason (the provider's reason, which can name a local path, goes to the log only), and alerts.json records
// the issue on each alert, so closing it retries them. A job `stop` ended frees its alerts instead, with no issue, unless its branch is
// on origin, which a new fix job could not push to. A worker that waits for an answer with no pull request to ask on is stopped: nobody
// would answer it.
export function endFix(job: Job & { alerts: string[] }, s: Status): string {
  const { status } = s;
  if (prOf(job)) return `opened #${job.pr}`;
  const pushed = headOf(job) !== null;
  if (job.stopped && !pushed) {
    // A stopped retry keeps its issue for the next one.
    edited(ALERTS, () => {
      const handled = readJson<Handled>(ALERTS, {});
      for (const k of job.alerts) if (handled[k]?.job === job.job) { if (job.issue === undefined) delete handled[k]; else handled[k] = { retry: job.issue }; }
      writeJson(ALERTS, handled);
    });
    return `no pull request, ${job.cancelled ? 'cancelled by cedarloom cancel' : 'stopped by cedarloom stop'}: its alerts get a new fix job`;
  }
  if (status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
  // needs-you without a result file asks in its status's reason, as cycle reads it for a pull request. `stop` leaves no worker text.
  const question = job.stopped ? null : s.result?.question ?? (status === 'needs-you' ? s.reason || null : null);
  const reason = job.stopped ? null : job.outOfTime ? `It ran out of time (${limitOf(job)}).` : s.result?.reason || null;
  const issue = ownerIssue(job.repo, issueText(job.repo, job.alerts[0] ?? '', repositoryOf(job.repo), { job: job.job, branch: job.branch, alerts: job.alerts, question, reason, pushed }), true, job.issue);
  edited(ALERTS, () => {
    const handled = readJson<Handled>(ALERTS, {});
    for (const k of job.alerts) handled[k] = { job: job.job, issue };
    writeJson(ALERTS, handled);
  });
  return `no pull request${status === 'needs-you' ? ', stopped' : ''}${job.cancelled ? ', cancelled by cedarloom cancel' : job.stopped ? ', stopped by cedarloom stop' : ''}, owner issue #${issue}`;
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
// Whether job is out of time at now: its active time (activeOf) reached its hours (hoursOf). A worker and a job that ended have no hours.
export function late(job: Pick<Job, 'schedule' | 'handled' | 'stopped' | 'outOfTime' | 'ended' | 'started' | 'begun' | 'waited'>, now: number, scheduleHours: number): boolean {
  if (job.handled || job.stopped) return false;
  if (job.outOfTime) return true;
  const hours = hoursOf(job, scheduleHours);
  if (job.ended || hours === null) return false;
  return activeOf(job, now) >= hours * HOUR;
}
// Whether worker job stalled at now, on any agent: it has stall minutes and a worktree, is no scheduled run, and runs (not stopped,
// out of time, ended or waiting for an answer), and its progress read now (progressed) leaves its stall minutes of active time since
// its last progress, else since its run's start (quietOf). A git read that fails is logged once per job.
const unreadGit = new Set<string>();
export function stalled(job: Job, now: number): boolean {
  if (job.stall === undefined || !job.worktree || job.schedule !== undefined || job.handled || job.stopped || job.outOfTime || job.ended || waitsOn(job, 'owner')) return false;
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
// The folders a walk of a worktree's files skips: git's, and the dependency and build folders a worker's tools fill.
const UNWALKED = new Set(['.git', 'node_modules', '.pnpm-store', '.venv', 'venv', '__pycache__', 'target', 'dist', 'build', '.next', '.cache']);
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
  log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} stopped at the ${limit.agent} usage limit; no start on ${limit.agent}${id === undefined ? '' : ` account ${accountName(read, id)}`} until ${until}`);
}
// Each job that waits after its usage limit, or handed back at build (its stage), continues as a new run on the next candidate with room, by the role it started on
// (admitted, which leaves out the agents at their limit): its provider's continue hands the worktree and branch, uncommitted edits
// included, to the new run, whose brief adds the continue note. The new run takes the job's place in jobs.json with its own id and
// agent, its start kept (prOf links a pull request the first run opened), its waits ended and its time limit counted from now (begun), with no count
// comment; alerts.json follows the new id. The waiting jobs hold no slot against each other here, only against the starts after them.
// A job its candidates hold waits for the next poll; one whose continue fails is stuck and ends as a failed worker (cycle).
export function continueLimited(poll: Poll) {
  const waiting = poll.jobs.filter((j) => j.limited && !j.handled && !j.stopped && !j.closed && !j.stuck && !isTaken(j));
  // A job set aside past the wait limit holds no slot (setAside).
  const taken = waiting.filter((j) => !j.waitedOut).map(live);
  for (const k of taken) poll.running.delete(k);
  for (const job of waiting) {
    const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    // The candidate continue starts the new run on, which a refusal (exit 3) names.
    let c: AnyCandidate | null = null;
    const role = job.role ?? { build: poll.cfg.models.build };
    try {
      // No agent is left to continue on before a restart: it ends as failed, as a continue that fails.
      const nonColab = nonColabCandidates(role.build.candidates);
      if (nonColab.every((x) => poll.refused.has(x.agent))) throw new Error(`every candidate's agent refused a worker since the watcher started: ${[...new Set(nonColab.map((x) => x.agent))].join(', ')}`);
      // A provider the guard does not cover runs no worker, a continued one neither; the job waits until it is guarded. A repository
      // whose config this poll did not read gets its providers from the user and local config, the only layers that set them.
      let open = poll.unguarded.get(job.repo.toLowerCase());
      if (open === undefined) {
        try {
          const cfg = loader(['--repo', job.repo]);
          remember(job.repo, cfg);
          open = unguarded(cfg.providers);
        } catch (e) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: its providers were not read: ${message(e)}`, 'warn'); continue; }
      }
      if (open !== null) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${open}`); continue; }
      // A set-aside conflict follow-up held its repository's turn no more: it waits for a conflict follow-up that runs there.
      if (job.waitedOut && job.conflict && poll.merging.has(job.repo.toLowerCase())) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: a conflict follow-up runs in ${job.repo}`); continue; }
      // A continued worker keeps off the Colab model server, as every role but a routine start does.
      const room = admitted(poll, { ...role, disallowColab: true });
      if (!room.fits || !room.candidate) { note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${room.line}`); continue; }
      if (syncCancelled(job)) continue;
      c = room.candidate;
      const begun = Date.now();
      const caps = capabilitiesOf(job.sessionProvider, c.agent);
      // A take that landed since the poll read the takes holds the continue: checked after its capabilities read, right before the call.
      if (takeMoved(poll.takes, keysOf(job, poll.jobs))) { note(poll, at, 'skip: taken'); continue; }
      const roomUsage = 'usage' in room ? room.usage : undefined;
      const picked = pickedAccountOf(poll, c, roomUsage, caps);
      const out = provider(job.sessionProvider, 'continue', job.job, ...workerArgs(c, poll.cfg.workerPermissionMode, caps), ...pluginArgs(caps), ...accountArgs(picked), ...sandboxArgs(job.sessionProvider, poll.cfg.sandbox)) as { job: string; worktree?: unknown; aside?: unknown; left?: unknown };
      const now = Date.now();
      const next: Job = { ...job, job: out.job, first: job.first ?? job.job, sandbox: (job.sandbox ?? 'none') === 'none' ? 'none' : sandboxOf(job.sessionProvider, poll.cfg.sandbox), agent: c.agent, model: c.model, begun: new Date(now).toISOString(), waited: (job.waited ?? []).map((w) => ({ ...w })), version: VERSION };
      endWaits(next, now);
      for (const k of ['limited', 'waitedOut', 'outcome', 'worktree', 'ended', 'asked', 'effort', 'used', 'session', 'account', 'stage', 'outOfTime', 'capped', 'hours', 'stalled', 'roundGate'] as const) delete next[k];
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
      if (next.conflict) poll.merging.add(next.repo.toLowerCase());
      poll.started[c.agent] = (poll.started[c.agent] ?? 0) + 1;
      runStarted(next, kindOf(next), poll.jobs, poll.takes);
      note(poll, at, `worker ${job.job} continues as ${out.job} on ${c.agent} ${c.model}${leftOf(out)}`);
      // The new run is tracked: what follows logs its failure and leaves the job as it is.
      try {
        reserved(DIR, begun, out.job);
        if (job.alerts) {
          const alerts = job.alerts;
          edited(ALERTS, () => {
            const handled = readJson<Handled>(ALERTS, {});
            for (const k of alerts) if (handled[k]?.job === job.job) handled[k] = { ...handled[k], job: out.job };
            writeJson(ALERTS, handled);
          });
        }
      } catch (e) { note(poll, at, `worker ${out.job}: after its continue: ${message(e)}`, 'warn'); }
    } catch (e) {
      // Exit 3: the candidate's agent refused the worker's mode, its CLI's version or a start without the CedarLoom hooks, or the sandbox cannot run it, and the worktree stayed with the job; it waits for the next candidate.
      if ((e as { status?: unknown }).status === 3 && c) {
        poll.refused.set(c.agent, message(e));
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === 'build' ? 'its handback' : 'its usage limit'}: ${c.agent} refused it: ${message(e)}`);
        continue;
      }
      // Its failed end replaces the limit end.
      job.stuck = true;
      delete job.outcome;
      writeJobs(poll.jobs);
      note(poll, at, `worker ${job.job} not continued, it ends as failed: ${message(e)}`, 'error');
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
        // The task's jobs, each from its start to its end, or on while it is not handled.
        const keys = keysOf(job, jobs);
        ends ??= readTasks(TASKS);
        const ran = [...ends.flatMap((e) => (e.event === 'ended' && [e.issue, e.pr].some((n) => n !== null && keys.includes(`${e.repo.toLowerCase()}#${n}`)) ? [[Date.parse(e.start), Date.parse(e.at)]] : [])), ...mine.filter((j) => !j.handled).map((j) => [Date.parse(j.started), Infinity])];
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
      memory.self ||= ownRepository().login();
      const last = labelTimes(job.repo, job.pr);
      const { needsHuman } = labelsOf(job.repo);
      if (capStopped(texts(job.repo, job.pr), memory.self, { labelled: last('labeled', needsHuman), unlabelled: last('unlabeled', needsHuman) }, job.started)) {
        unlabel(job.repo, job.pr);
        log(`${job.repo}#${job.pr}: ${needsHuman} of its cap stop removed for ${uncap}`);
      }
    } catch (e) { note(memory, at, `not applied: ${message(e)}`, 'warn'); }
  }
}
