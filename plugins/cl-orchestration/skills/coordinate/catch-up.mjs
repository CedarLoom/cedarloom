// The catch-up precheck, `node precheck.mjs --catch-up <clones...> --orca <orca> --host-limit <host lock folder> --project <project> --prompts <folder>... [--state <folder>]`, <orca> the absolute path of the Orca executable, each <folder> the prompts folder of a project bot on the host: the backstop of a project bot that starts a run when an event that should have started one was lost, within the daily limits (state.mjs LIMITS).
// Exit 0 starts the run and exit 1 starts none, as Orca reads a precheck. One JSON line { start, condition, reason, probe, skipped?, issuesOff?, unplain? }: condition is the first condition below that holds (1 to 7, or 'threads' in 4's place), 'probe', 'failed' (a read failed or the 90-second limit neared: the run reports it), or null for no run; probe is true while no catch-up run started in the current UTC day, so the run takes the daily automatic-start probe; skipped, present when not empty, lists each owner comment of an issue that starts with "Owner answer (" but is no answer line, as <owner>/<repo>#<n> <at>: it is never an answer, and the sweep goes on to the next condition. It also lists, as <condition> <owner>/<repo>#<n>: <host line>, each condition 5 for a conflict and each condition 6 that the host limit has no room for (precheck.mjs hostRoom, decided once per sweep; a count that fails is no room, and fails the sweep at its end where no condition holds), and the sweep goes on as well; a red head is never skipped, as its run may rerun or report without a worker; issuesOff, present when not empty, lists each repository read whose GitHub issues are off (hasIssuesEnabled false): condition 3 reads none of its issues, and the sweep goes on with its other conditions and the other repositories; unplain, present when not empty, lists each open owner's pull request, as <owner>/<repo>#<n>, in a repository read, whose head branch is no plain name (merge-checks.mjs), so conditions 5 and 6 pass it: it is the owner's to rename or land.
// Each <clone> is the bot's checkout of one of the project's repositories, <folder> the one state folder of them all (default: state in the working folder); the local question queue is read in the working folder, and Orca only for the items of condition 4 and the worker list of condition 7. It writes nothing but the policy reader's ref in each clone and, once it decides on host room, the readings it keeps in the host lock folder (host-capacity.mts). Conditions 1 and 3's local questions hold for the project; the others are read per repository, in the clones' order, the first that holds in one repository before the next is read. A pull request or issue is named <owner>/<repo>#<n>, its state file pr-<key>.json (state.mjs).
// The conditions, in this order; from 4 on only an open pull request whose state is neither held nor merged counts (condition 4 also counts one held with a reason that starts "owner answer:"), and from 1 on none that had LIMITS.prRuns runs today:
// 1. The merge lock is stale, or, while no merge holds the lock, a pull request state that is not held holds a merge command time and the merge log no line for it.
// 2. The default branch's tip has a red run, or red-main-<key>.json names the tip, and it names no report for that tip.
// 3. An owner answer that answered.json does not list: on an open issue that carries cl:needs-human or that pending.json lists, or a trusted author's issue updated in the last ANSWER_DAYS days whose answer has the full form, as <owner>/<repo>#<n> <at>, or on a local question, as <file> <at>.
// 4. A pull request is merge-ready: its state's handled names its head with the verdict merge or trial (merge-checks.mjs) and a reviewed head, its checks are green, or it has none and merge.requiredChecks is empty, the lock is free, no merge-claim-<key>-<head> folder is younger than 30 minutes, no merge command is unconfirmed or held (merge.mjs pauses every merge then), and the tip's watch ended (10 minutes from tip-<key>.json's first sight, no run open) or red-main-<key>.json names the red tip and that pull request.
//    Or, on the same terms, handled names its head with the action owner and ownerAsk names that head, and the owner's comments on the Orca item ownerAsk names, since the bot's last, answer its newest ask.
//    Or, on the same terms but at any head and with any checks, a state held by an owner-path stop (owner answer:) has an owner comment there since the bot's last.
//    The first two need no unresolved review thread (thread.mjs) that the state's settled does not hold. Where only such threads keep a pull request from condition 4, its threadsTaken does not name its head with the id of each such thread a trusted author opened, and no review-claim-<key>-<head> folder is younger than stallMinutes, condition is 'threads': a run takes them (review.md, Threads).
// 5. A bot pull request's head is red (a check failed, timed out, was cancelled, failed to start or errored) or in conflict and handled does not name that head.
// 6. A bot pull request's head is green, or has no checks and merge.requiredChecks is empty, the reviewed head does not name that head, handled does not name it or names it with the action fix or report while it is not in conflict and every dispatch and run for it has a result, and no claim-<key>-<head> folder is younger than stallMinutes.
// 7. An entry of a pull request state's dispatches or runs has no result, and its result file was written after its start or it has no startedAt (a headless job ended), or it started more than stallMinutes ago and Orca's worker list shows no working worker in the folder of its result file. An entry without startedAt started, for the time limit, when its state file was last written.
// A bot pull request is open and not from a fork, and either the owner's, opened by the policy's review.reviewer (the owner's login the project bot runs under) against the default branch on any head branch that is a plain name (merge-checks.mjs), with no issue needed even where its branch names one, or on the default branch as its base and a head branch <type>/<n>-<slug> where issue n exists, is no pull request and has a trusted author (precheck.mjs).
// The event precheck of the project bot's pull request event rules and wakes (bot-reports.md, merge-runs.md): `node precheck.mjs --event <owner/repo>#<n> --event-kind <ci_passed|ci_failed|pr_conflicted|review|review_comment|wake> --state <folder> --orca <orca> <clone>`, or `--event-kind pr_merged` without --event over several clones. Exit 0 starts the run, 1 none; one JSON line { start, pr, kind, reason }, pr the <owner/repo>#<n> the run is about. It writes nothing but the review claim; a run claims its other work itself.
//    Exit 1 for a pull request that is not open, and where step 3 of Every run (bot-project.md) would end the run: ci_passed, ci_failed and pr_conflicted on a held state; ci_passed where handled answers the head with update or merges are paused (merge.mjs); ci_failed and pr_conflicted where handled answers the head with fix, and ci_failed where no check failed or was cancelled. A report in handled leaves the comparison of its red runs to the run.
//    review and review_comment: exit 0 only where the state is not held, its reviewedHead is the head, a review thread that settled does not hold has a first comment by a trustedAuthors entry that ends in [bot], threadsTaken does not name the head with the id of each such thread, and this precheck makes review-claim-<key>-<head> (one older than stallMinutes is made once more).
//    wake, and pr_merged over the open pull requests of every clone's repository: exit 0 only for one that condition 4 counts merge-ready, but for the lock, which a merge holds through its confirm loop, and with a tip the tip file does not name counted as young. A failed read, an unreadable state file or a read past the 90-second limit starts the run (reason "precheck error: ..."), so an outage never drops an event.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { answer, readQueue, UnparsedAnswer } from './approval.mjs';
import { BRANCH } from './merge-checks.mjs';
import { checkStates, FAILED, paused, redRuns, unconfirmed } from './merge.mjs';
import { itemEvents, ownerWord } from './orca-item.mts';
import { errorLine, json, read, sh } from './policy.mjs';
import { PROJECT } from './host-capacity.mts';
import { asks, hostRoom, trusts, writers } from './precheck.mjs';
import { claimFolder, count, inspectLock, isPrFile, LIMITS, live, logged, MERGE_CLAIM_LIMIT, mergeClaimFolder, parseRef, prFile, prFiles, redMainFile, refOf, reviewClaimFolder, tipFile } from './state.mjs';
import { rest, unresolvedThreads } from './thread.mjs';

const MINUTE = 60_000;
// Orca's --precheck-timeout is set above this, so the precheck answers before Orca skips the run.
const LIMIT = 90_000;
const MARGIN = 5_000;
const WATCH_MIN = 10 * MINUTE;
// An answer on an issue without cl:needs-human that no sweep read within this many days is left to the owner.
const ANSWER_DAYS = 7;
const BOT_BRANCH = /^[a-z]+\/([1-9]\d*)-./;

// The conclusions of a red check that a run acts on: a failed one gets a fix, a cancelled or timed-out one its rerun (red-runs.md).
const RED = [...FAILED, 'CANCELLED'];
// 'none', 'red', 'pending' or 'green' of a statusCheckRollup, from the newest run of each check. Any other red check (action required, stale) counts as pending: a run finds nothing to fix or rerun there (bot-project.md, Pull request events).
function checks(rollup) {
  const states = checkStates(rollup).map((c) => (c.state === 'red' && !RED.includes(c.conclusion) ? 'pending' : c.state));
  if (!states.length) return 'none';
  if (states.includes('red')) return 'red';
  return states.every((state) => state === 'green') ? 'green' : 'pending';
}

// A head without checks passes while no check is required (review.md, Re-check); the run itself waits for checks that appear late.
const passes = (pr, policy) => checks(pr.statusCheckRollup) === 'green' || (checks(pr.statusCheckRollup) === 'none' && !policy.merge.requiredChecks.length);
// An owner-path stop holds the pull request until the owner writes on its Land item again (bot-project.md, Merge).
const ownerHeld = (s) => typeof s?.held === 'string' && s.held.startsWith('owner answer:');

// The unresolved review threads (thread.mjs) that the state s's settled does not hold.
const unsettled = (threads, s) => threads.filter((t) => !(s?.settled ?? []).includes(t.id));
// Whether a thread's first comment is by a review bot that policy's trustedAuthors lists: its threads go to a review-only fix run (review.md, Threads).
const byReviewBot = (policy) => (t) => {
  const login = rest(t.comments.nodes[0] ?? {}).user.login;
  return Boolean(login?.endsWith('[bot]') && (policy.trustedAuthors ?? []).includes(login));
};
// Whether a run took the threads at head: the state's threadsTaken names head and the id of each of threads, so a later one starts one more run (review.md, Threads).
const taken = (s, head, threads) => s?.threadsTaken?.head === head && threads.every((t) => s.threadsTaken.ids?.includes(t.id));

// Condition 4 for pull request pr (a gh pr row) and its state s, but for the lock, the pause, the tip's watch and a merge claim: 'ready' for the verdict merge or trial at its reviewed, passing head; 'word' where only an owner word on its Land item, which the caller reads, makes it ready; 'threads' where only review threads that settled does not hold keep it from either, but for an owner-answer hold, which waits for the owner's word alone; else null. threads() gives the pull request's unresolved review threads, read last as it calls GitHub.
function mergeReady(s, pr, policy, threads) {
  // A push after an owner-answer hold leaves the hold to the owner's next word, so that word counts at any head.
  const held = ownerHeld(s);
  if (!held && !(s?.handled?.head === pr.headRefOid && s.reviewedHead && passes(pr, policy))) return null;
  const asked = s.handled?.action === 'owner' && s.ownerAsk?.head === s.handled.head && Number.isInteger(s.ownerAsk.item) && s.ownerAsk.item > 0;
  const ready = !held && ['merge', 'trial'].includes(s.handled.action) ? 'ready' : asked ? 'word' : null;
  return ready && !held && unsettled(threads(), s).length ? 'threads' : ready;
}

// The default branch of repo, its tip, the runs on it and whether its GitHub issues are on; gh(...args) gives the parsed output.
function tipRuns(gh, repo) {
  const { defaultBranchRef: { name: branch }, hasIssuesEnabled } = gh('repo', 'view', repo, '--json', 'defaultBranchRef,hasIssuesEnabled');
  const tip = gh('api', `repos/${repo}/branches/${branch}`).commit.sha;
  return { branch, tip, hasIssuesEnabled, onTip: gh('run', 'list', '-R', repo, '--branch', branch, '--commit', tip, '--limit', '100', '--json', 'databaseId,headSha,status,conclusion,workflowDatabaseId,createdAt') };
}

// The parsed file name in state. A missing file is absent; one that cannot be read or parsed, or holds null, fails the precheck, so the run reports or rebuilds it.
function storedIn(state, name) {
  let value;
  try { value = JSON.parse(readFileSync(join(state, name), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${name} is unreadable`); }
  if (value === null) throw new Error(`${name} is unreadable`);
  return value;
}

// run(cwd, cmd, args, timeout) bounded by the 90-second limit from now on clock(): a call past it throws, which starts the run.
function timedRun(run, clock) {
  const deadline = clock() + LIMIT - MARGIN;
  return (cwd, cmd, args) => {
    const left = deadline - clock();
    if (left <= 0) throw new Error('the 90-second limit nears');
    return run(cwd, cmd, args, left);
  };
}

// { condition, reason } of the first condition that holds, or null. run(cwd, cmd, args) gives stdout or throws; queue() lists the local questions as approval.mjs queue does.
function pending({ clones, state, orca, host, readings, now, run, queue, counts, skipped, issuesOff, unplain }) {
  // A Land item or a host count that cannot be read skips its pull request; the sweep fails at its end, unless another condition starts a run.
  const unread = [];
  // null where the host has room for one more worker, else its host line. The first gated start's issue and disk floor stand for the sweep, as the run's own start passes the limit again; a count that fails counts as no room.
  let decided;
  const room = (issue, policy) => {
    if (!decided) {
      try { decided = hostRoom({ ...host, issue, diskFloor: policy.cleanup.diskFloorGB * 2 ** 30, orca: (args) => run(clones[0], orca, args) }, readings); } catch (e) { unread.push(e); decided = { fits: false, line: `host: no count: ${String(e.stderr || e.message).trim().split('\n')[0]}` }; }
    }
    return decided.fits ? null : decided.line;
  };
  const lock = inspectLock(state, now);
  if (lock?.stale) return { condition: 1, reason: 'the merge lock is stale' };

  const stored = (name) => storedIn(state, name);
  const acted = new Set(stored('answered.json') ?? []);
  // By <ref>, so equal numbers in two repositories stay apart.
  const states = new Map();
  for (const file of prFiles(state)) {
    const s = isPrFile(file) ? stored(file) : null;
    if (!Number.isInteger(s?.pr) || typeof s.repo !== 'string' || prFile(s.repo, s.pr) !== file) throw new Error(`${file} is unreadable`);
    states.set(refOf(s.repo, s.pr), s);
  }
  const spent = (ref) => (counts.prs[ref] ?? 0) >= LIMITS.prRuns;
  // A lock still here is live: the merge that holds it confirms its own command. A held state is the owner's to clear.
  for (const s of states.values()) if (!lock && !s.held && !spent(refOf(s.repo, s.pr)) && s.mergeCommandAt && !logged(state, s.repo, s.pr)) return { condition: 1, reason: `the merge of ${s.repo}#${s.pr} is not confirmed` };
  for (const q of queue()) {
    if (q.error) throw new Error(`the question ${q.file} ${q.error}`);
    if (q.status === 'answered' && !acted.has(`${q.file} ${q.at}`)) return { condition: 3, reason: `the question ${q.file} has an answer` };
  }
  const paused = [...states.values()].some((s) => unconfirmed(state, s));
  for (const clone of clones) {
    const found = inRepository({ clone, state, orca, now, run, stored, states, spent, acted, lock, paused, skipped, issuesOff, unplain, unread, room });
    if (found) return found;
  }
  if (unread.length) throw unread[0];
  return null;
}

// Conditions 2 to 7 in the repository of clone.
function inRepository({ clone, state, orca, now, run, stored, states, spent, acted, lock, paused, skipped, issuesOff, unplain, unread, room }) {
  const ageOf = (at) => now.getTime() - Date.parse(at);
  const { policy, errors, repo } = read(clone, run);
  if (!policy) throw new Error(errors.map(errorLine).join('; '));
  const gh = (...args) => JSON.parse(run(clone, 'gh', args));
  const stateOf = (n) => states.get(refOf(repo, n));
  const { branch, tip, onTip, hasIssuesEnabled } = tipRuns(gh, repo);
  // gh lists no issue of a repository with issues off: it is named for the run's report before any condition returns, and its other conditions are still read.
  if (!hasIssuesEnabled) issuesOff.add(repo);
  const prs = gh('pr', 'list', '-R', repo, '--state', 'open', '--limit', '1000', '--json', 'number,author,baseRefName,headRefName,headRefOid,isCrossRepository,mergeable,statusCheckRollup')
    .sort((a, b) => a.number - b.number);
  // GitHub logins ignore case, as merge.mjs compares them.
  const owner = (pr) => !pr.isCrossRepository && !!policy.review.reviewer && pr.author?.login?.toLowerCase() === policy.review.reviewer.toLowerCase();
  // Named for the run's report before any condition returns, as issuesOff is.
  for (const pr of prs) if (owner(pr) && !BRANCH.test(pr.headRefName)) unplain.add(refOf(repo, pr.number));
  const redMain = stored(redMainFile(repo));
  // A report for the tip counts as red: merge.mjs's watch also reads red runs on the commits since the last passed tip. A red run that ran again and passed keeps the tip red here until the tip moves or the report is answered, an accepted wait.
  const red = redRuns(onTip).length > 0 || redMain?.sha === tip;
  if (red && !(redMain?.sha === tip && redMain.report)) return { condition: 2, reason: `the default branch of ${repo} is red at ${tip} and has no report` };

  const writes = writers(repo, (cmd, args) => run(clone, cmd, args));
  // A run records the issue in pending.json before approval.mjs apply takes cl:needs-human off: one that ended before its answered.json entry leaves the answer to act on.
  const pending = new Set(stored('pending.json') ?? []);
  // An answer through the question queue takes cl:needs-human off at once, so the open issues updated in the answer window are read too.
  const since = new Date(now.getTime() - ANSWER_DAYS * 24 * 60 * MINUTE).toISOString().slice(0, 10);
  const listed = (...filter) => gh('issue', 'list', '-R', repo, ...filter, '--state', 'open', '--limit', '1000', '--json', 'number,labels,comments,author,body,url');
  const asker = asks(policy, writes);
  // Only triage rights set the label: without it, an issue counts as a question only when a trusted author wrote it and the answer has the question queue's full form.
  const full = (issue, at) => issue.comments.some((c) => c.createdAt === at && c.body?.startsWith('Owner answer ('));
  const labeled = hasIssuesEnabled ? listed('--label', 'cl:needs-human') : [];
  for (const issue of hasIssuesEnabled ? [...labeled, ...listed('--search', `updated:>=${since}`)] : []) {
    const known = labeled.includes(issue) || pending.has(refOf(repo, issue.number));
    // Only a question's answer is read: a malformed one is skipped, and on any other issue it is an ordinary comment. asker calls the API, so it comes last.
    if (!known && !(issue.comments.some((c) => c.body?.startsWith('Owner answer (')) && asker(issue))) continue;
    // An unparsable newest answer may replace an earlier one, so the issue's answer is skipped whole and named for the run's report.
    let found;
    try {
      found = answer(issue, writes);
    } catch (e) {
      if (!(e instanceof UnparsedAnswer)) throw e;
      skipped.add(`${refOf(repo, issue.number)} ${e.at}`);
      continue;
    }
    if (found && !known && !full(issue, found.at)) continue;
    // An answer without a time has no key: it fails the precheck, which reports it, rather than start a run on every pass.
    if (found && !Number.isFinite(Date.parse(found.at))) throw new Error(`the answer on ${repo}#${issue.number} has no time`);
    if (found && !acted.has(`${refOf(repo, issue.number)} ${found.at}`)) return { condition: 3, reason: `${repo}#${issue.number} has an answer` };
  }

  const open = prs.filter((pr) => !spent(refOf(repo, pr.number)) && !stateOf(pr.number)?.held && !stateOf(pr.number)?.mergedAt);
  const seen = stored(tipFile(repo));
  const watched = red ? null : !(seen?.sha === tip && ageOf(seen.firstSeen) < WATCH_MIN) && onTip.every((r) => r.status === 'completed');
  for (const pr of prs.filter((p) => !spent(refOf(repo, p.number)) && !stateOf(p.number)?.mergedAt && (!stateOf(p.number)?.held || ownerHeld(stateOf(p.number))))) {
    const s = stateOf(pr.number);
    // A merge run that claimed this head is at work on it.
    if (lock || paused || !(red ? redMain?.sha === tip && redMain.pr === pr.number : watched) || live(state, mergeClaimFolder(repo, pr.number, pr.headRefOid), MERGE_CLAIM_LIMIT, now)) continue;
    let threads;
    const ready = mergeReady(s, pr, policy, () => (threads = unresolvedThreads(clone, repo, pr.number, run)));
    if (!ready) continue;
    if (ready === 'ready') return { condition: 4, reason: `${repo}#${pr.number} is merge-ready` };
    // A run takes the threads; one a review event started holds its claim (review.md, Threads).
    if (ready === 'threads') {
      if (taken(s, pr.headRefOid, unsettled(threads, s).filter((t) => trusts(policy, writes)(rest(t.comments.nodes[0] ?? {})))) || live(state, reviewClaimFolder(repo, pr.number, pr.headRefOid), policy.stallMinutes * MINUTE, now)) continue;
      return { condition: 'threads', reason: `${repo}#${pr.number} has ${unsettled(threads, s).length} unsettled review thread(s) at ${pr.headRefOid}` };
    }
    // The item is read last, as its read is the slowest.
    let spoke;
    try { spoke = ownerWord(itemEvents((args) => run(clone, orca, args), s.ownerAsk.item), ownerHeld(s)); } catch (e) { unread.push(e); continue; }
    if (spoke) return { condition: 4, reason: `${repo}#${pr.number} has an owner word on its Land item` };
  }

  const trusted = trusts(policy, writes);
  // A branch named after an issue that does not exist, was deleted, or is a pull request is no bot pull request, unless the owner opened it; nor is one on another base, which the run leaves for the owner (review.md, Names).
  const issue = (n) => { try { return gh('api', `repos/${repo}/issues/${n}`); } catch (e) { if (/\(HTTP 4(04|10)\)/.test(e.stderr)) return null; throw e; } };
  const bot = (pr) => {
    // The owner's counts without an issue, whatever its branch names; a stacked one waits until it targets the default branch.
    if (owner(pr)) return pr.baseRefName === branch && BRANCH.test(pr.headRefName);
    const n = BOT_BRANCH.exec(pr.headRefName)?.[1];
    if (pr.isCrossRepository || pr.baseRefName !== branch || n === undefined) return false;
    const found = issue(n);
    return found !== null && !found.pull_request && trusted(found);
  };
  const handled = (pr) => stateOf(pr.number)?.handled?.head === pr.headRefOid;
  // Whether the host has no room for the worker that condition starts for pr: the sweep names it in skipped and goes on.
  const hostFull = (condition, pr) => {
    const line = room(refOf(repo, pr.number), policy);
    if (line !== null) skipped.add(`${condition} ${refOf(repo, pr.number)}: ${line}`);
    return line !== null;
  };
  for (const pr of open) {
    if (!handled(pr) && (checks(pr.statusCheckRollup) === 'red' || pr.mergeable === 'CONFLICTING') && bot(pr) && (checks(pr.statusCheckRollup) === 'red' || !hostFull(5, pr))) return { condition: 5, reason: `${repo}#${pr.number} is red or in conflict at ${pr.headRefOid}` };
  }
  const stall = policy.stallMinutes * MINUTE;
  const claimed = (pr) => live(state, claimFolder(repo, pr.number, pr.headRefOid), stall, now);
  // A fix or an infrastructure report (red-runs.md) leaves the head as it was where a check that ran again passed: its green event can be lost once the fix run ended. A conflict stays the fix's.
  const fixed = (pr) => {
    const s = stateOf(pr.number);
    return ['fix', 'report'].includes(s.handled.action) && pr.mergeable !== 'CONFLICTING' && ![...(s.dispatches ?? []), ...(s.runs ?? [])].some((e) => e.head === pr.headRefOid && !e.result);
  };
  for (const pr of open) {
    if ((!handled(pr) || fixed(pr)) && stateOf(pr.number)?.reviewedHead !== pr.headRefOid && passes(pr, policy) && !claimed(pr) && bot(pr) && !hostFull(6, pr)) return { condition: 6, reason: `${repo}#${pr.number} has no review for ${pr.headRefOid}` };
  }

  // The worktrees of Orca's working workers, read only for an entry past the stall limit. Working as orca.md's Host limit counts it; a row whose agent exited no longer works.
  // Every page, newest rows first: a live worker older than the first page would else count as stalled. --full prints the cursor in result.page (orca-count.mts).
  let working;
  const works = (e) => {
    if (typeof e.resultFile !== 'string') return false;
    if (!working) {
      const found = new Set(), cursors = new Set();
      for (let cursor; ;) {
        const { result } = JSON.parse(run(clone, orca, ['orchestration', 'worker-list', '--full', '--json', '--limit', '100', ...(cursor === undefined ? [] : ['--cursor', cursor])]));
        // A list bound to one Orca run could miss a live worker of another one and release it.
        if (result.scope?.source !== 'all') throw new Error(`Orca's worker list covers ${result.scope?.source ?? 'an unknown scope'}, not every run`);
        for (const w of result.workers.filter((w) => w.projection?.outcome === 'in_progress' && w.projection.liveness?.verdict !== 'exited')) found.add(w.projection.workspace?.id?.replace(/^[^:]*::/, ''));
        const next = result.page?.nextCursor;
        if (next === undefined || next === null) break;
        if (typeof next !== 'string' || cursors.has(next)) throw new Error('orca orchestration worker-list printed no next cursor that was not read before');
        cursors.add(cursor = next);
      }
      working = found;
    }
    return working.has(dirname(e.resultFile));
  };
  for (const s of open.map((pr) => stateOf(pr.number)).filter(Boolean)) {
    const stalled = [...(s.dispatches ?? []), ...(s.runs ?? [])].find((e) => {
      if (e.result) return false;
      // An earlier dispatch in the same worktree leaves its own result file there; an entry without a start time takes any, as its fallback start moves with each state write.
      const written = typeof e.resultFile === 'string' && e.resultFile ? lstatSync(e.resultFile, { throwIfNoEntry: false })?.mtimeMs : undefined;
      if (written > (e.startedAt == null ? -Infinity : Date.parse(e.startedAt))) return true;
      // A start time that cannot be read counts as past the stall limit; a missing one is the state file's last write.
      const start = e.startedAt == null ? lstatSync(join(state, prFile(s.repo, s.pr))).mtimeMs : Date.parse(e.startedAt);
      return !(now.getTime() - start <= stall) && !works(e);
    });
    if (stalled) return { condition: 7, reason: `a dispatch or run of ${repo}#${s.pr} has no result` };
  }
  return null;
}

// { start, condition, reason, probe } for state and clones at now; orca is the Orca executable, host { folder, project, prompts } the host lock folder, the project and the prompts folders of the host limit, readings the machine's (host-capacity.mts), run(cwd, cmd, args, timeout) gives stdout or throws, clock() gives milliseconds.
export function catchUp({ clones, state, orca, host, readings = undefined, now = new Date(), run = sh, queue = readQueue, clock = Date.now }) {
  const timed = timedRun(run, clock);
  let probe = false;
  const skipped = new Set(), issuesOff = new Set(), unplain = new Set();
  const named = (result) => ({ ...result, ...(skipped.size && { skipped: [...skipped] }), ...(issuesOff.size && { issuesOff: [...issuesOff] }), ...(unplain.size && { unplain: [...unplain] }) });
  try {
    const counts = count(state, now);
    if (counts.runs >= LIMITS.runs) return { start: false, condition: null, reason: `the daily limit of ${LIMITS.runs} runs is reached`, probe };
    if (counts.workerStarts >= LIMITS.workerStarts) return { start: false, condition: null, reason: `the daily limit of ${LIMITS.workerStarts} worker starts is reached`, probe };
    probe = counts.catchUp === 0;
    const found = pending({ clones, state, orca, host, readings, now, run: timed, queue, counts, skipped, issuesOff, unplain });
    if (found) return named({ start: true, ...found, probe });
    if (probe) return named({ start: true, condition: 'probe', reason: 'no catch-up run started today', probe });
    // A pull request at its limit is named, so its skip does not read as an idle project.
    const spent = Object.keys(counts.prs).filter((n) => counts.prs[n] >= LIMITS.prRuns);
    return named({ start: false, condition: null, reason: spent.length ? `nothing pending; at the daily limit of ${LIMITS.prRuns} runs: ${spent.join(', ')}` : 'nothing pending', probe });
  } catch (e) {
    return named({ start: true, condition: 'failed', reason: String(e.stderr || e.message).trim().split('\n')[0], probe });
  }
}

// { line, code } of the command line's arguments after --catch-up. A bad argument starts the run too, which reports it.
export function catchUpLine(argv, options = {}) {
  let result;
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { state: { type: 'string', default: 'state' }, orca: { type: 'string' }, 'host-limit': { type: 'string' }, project: { type: 'string' }, prompts: { type: 'string', multiple: true } }, allowPositionals: true });
    const { 'host-limit': folder, project, prompts = [] } = values;
    // By its file, never a bare name (docs/agents/git-and-processes.md).
    if (!positionals.length || !isAbsolute(values.orca ?? '') || !isAbsolute(folder ?? '') || !PROJECT.test(project ?? '') || !prompts.length) throw new Error('usage: node precheck.mjs --catch-up <clones...> --orca <absolute path of the Orca executable> --host-limit <absolute host lock folder> --project <project> --prompts <folder>... [--state <folder>]');
    result = catchUp({ clones: positionals.map((clone) => resolve(clone)), state: resolve(values.state), orca: values.orca, host: { folder, project, prompts: prompts.map((f) => resolve(f)) }, ...options });
  } catch (e) {
    result = { start: true, condition: 'failed', reason: e.message.split('\n')[0], probe: false };
  }
  return { line: json(result), code: result.start ? 0 : 1 };
}

const KINDS = ['ci_passed', 'ci_failed', 'pr_conflicted', 'review', 'review_comment', 'wake', 'pr_merged'];
const EVENT_USAGE = 'usage: node precheck.mjs --event <owner/repo>#<n> --event-kind <ci_passed|ci_failed|pr_conflicted|review|review_comment|wake> --state <folder> --orca <absolute path of the Orca executable> <clone>, or --event-kind pr_merged --state <folder> --orca <orca> <clones...>';

function policyOf(clone, run) {
  const { policy, errors, repo } = read(clone, run);
  if (!policy) throw new Error(errors.map(errorLine).join('; '));
  return { policy, repo };
}

// The first of prs (gh pr rows of repo) a merge run would land now, { pr: <owner/repo>#<n> }, else { reason }: condition 4 but for the lock, which a merge holds through its confirm loop, and with a tip the tip file does not name counted as young.
function landable({ clone, repo, policy, prs, state, orca, now, run }) {
  const stopped = paused(state);
  if (stopped) return { reason: stopped.reason };
  const { tip, onTip } = tipRuns((...args) => JSON.parse(run(clone, 'gh', args)), repo);
  const seen = storedIn(state, tipFile(repo)), redMain = storedIn(state, redMainFile(repo));
  const red = redRuns(onTip).length > 0 || redMain?.sha === tip;
  const watched = seen?.sha === tip && now.getTime() - Date.parse(seen.firstSeen) >= WATCH_MIN && onTip.every((r) => r.status === 'completed');
  for (const pr of prs) {
    const s = storedIn(state, prFile(repo, pr.number));
    if (!s || s.mergedAt || (s.held && !ownerHeld(s)) || !(red ? redMain?.sha === tip && redMain.pr === pr.number : watched)) continue;
    if (live(state, mergeClaimFolder(repo, pr.number, pr.headRefOid), MERGE_CLAIM_LIMIT, now)) continue;
    const ready = mergeReady(s, pr, policy, () => unresolvedThreads(clone, repo, pr.number, run));
    if (!ready || ready === 'threads') continue;
    if (ready === 'ready' || ownerWord(itemEvents((args) => run(clone, orca, args), s.ownerAsk.item), ownerHeld(s))) return { pr: `${repo}#${pr.number}` };
  }
  return { reason: watched || red ? `no pull request of ${repo} is merge-ready` : `the watch of the tip ${tip} of ${repo} has not ended` };
}

// Whether this call made the claim folder in state. One older than limit was left behind: only the caller whose rename moves it aside makes it once more, so two callers never both win it.
function claim(state, folder, limit, now) {
  const make = () => { try { mkdirSync(join(state, folder)); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } };
  if (make()) return true;
  if (live(state, folder, limit, now)) return false;
  const aside = `${folder}.stale-${randomUUID()}`;
  try { renameSync(join(state, folder), join(state, aside)); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  // A claim another caller made between the age check and the rename goes back to it.
  if (live(state, aside, limit, now)) { renameSync(join(state, aside), join(state, folder)); return false; }
  rmdirSync(join(state, aside));
  return make();
}

// The event precheck's { start, pr, kind, reason } of kind about ref (none for pr_merged) at now; run(cwd, cmd, args) gives stdout or throws.
function event({ kind, ref, clones, state, orca, now = new Date(), run = sh }) {
  const yes = (pr, reason) => ({ start: true, pr, kind, reason });
  const no = (pr, reason) => ({ start: false, pr, kind, reason });
  if (kind === 'pr_merged') {
    const reasons = [];
    for (const clone of clones) {
      const { policy, repo } = policyOf(clone, run);
      const prs = JSON.parse(run(clone, 'gh', ['pr', 'list', '-R', repo, '--state', 'open', '--limit', '1000', '--json', 'number,headRefName,headRefOid,isCrossRepository,mergeable,statusCheckRollup']))
        .sort((a, b) => a.number - b.number);
      const found = landable({ clone, repo, policy, prs, state, orca, now, run });
      if (found.pr) return yes(found.pr, `${found.pr} is merge-ready`);
      reasons.push(found.reason);
    }
    return no(null, reasons.join('; '));
  }
  const { repo, n } = parseRef(ref);
  const [clone] = clones;
  const { policy, repo: cloned } = policyOf(clone, run);
  if (cloned.toLowerCase() !== repo.toLowerCase()) throw new Error(`${clone} is a clone of ${cloned}, not ${repo}`);
  const pr = JSON.parse(run(clone, 'gh', ['pr', 'view', String(n), '-R', repo, '--json', 'number,headRefOid,statusCheckRollup,state']));
  if (pr.state !== 'OPEN') return no(ref, `${ref} is ${pr.state}`);
  if (kind === 'wake') {
    const found = landable({ clone, repo, policy, prs: [pr], state, orca, now, run });
    return found.pr ? yes(ref, `${ref} is merge-ready`) : no(ref, found.reason);
  }
  const s = storedIn(state, prFile(repo, n));
  const action = s?.handled?.head === pr.headRefOid ? s.handled.action : null;
  if (s?.held) return no(ref, `${ref} is held`);
  if (kind === 'review' || kind === 'review_comment') {
    const head = pr.headRefOid;
    // Threads before the review of record go into that review's threads file (review.md, Threads).
    if (s?.reviewedHead !== head) return no(ref, `${head} is not the reviewed head`);
    const bots = unsettled(unresolvedThreads(clone, repo, n, run), s).filter(byReviewBot(policy));
    if (!bots.length) return no(ref, `no unsettled review thread of a trusted review bot at ${head}`);
    if (taken(s, head, bots)) return no(ref, `a run took the review threads at ${head}`);
    // Event runs never run their precheck again, so the claim holds the head for one run of the comments of one review.
    if (!claim(state, reviewClaimFolder(repo, n, head), policy.stallMinutes * MINUTE, now)) return no(ref, `a run took the review threads at ${head}`);
    return yes(ref, `${bots.length} unsettled review thread(s) of a trusted review bot at ${head}`);
  }
  if (kind === 'ci_passed') {
    if (action === 'update') return no(ref, `handled answers ${pr.headRefOid} with update`);
    const stopped = paused(state);
    if (stopped) return no(ref, stopped.reason);
  } else {
    if (action === 'fix') return no(ref, `handled answers ${pr.headRefOid} with fix`);
    if (kind === 'ci_failed' && checks(pr.statusCheckRollup) !== 'red') return no(ref, `no check failed or was cancelled at ${pr.headRefOid}`);
  }
  return yes(ref, `${kind} at ${pr.headRefOid}`);
}

// { line, code } of the event precheck's command line; options as event's, with clock() giving milliseconds. A bad argument, a failed read or one past the 90-second limit starts the run, so no event is dropped.
export function eventLine(argv, { run = sh, clock = Date.now, ...options } = {}) {
  let result, values = {};
  try {
    let positionals;
    ({ values, positionals } = parseArgs({ args: argv, options: { event: { type: 'string' }, 'event-kind': { type: 'string' }, state: { type: 'string' }, orca: { type: 'string' } }, allowPositionals: true }));
    const kind = values['event-kind'], merged = kind === 'pr_merged';
    if (!KINDS.includes(kind) || merged === Boolean(values.event) || !values.state || !isAbsolute(values.orca ?? '') || !positionals.length || (!merged && positionals.length !== 1)) throw new Error(EVENT_USAGE);
    result = event({ kind, ref: values.event, clones: positionals.map((clone) => resolve(clone)), state: resolve(values.state), orca: values.orca, run: timedRun(run, clock), ...options });
  } catch (e) {
    result = { start: true, pr: values.event ?? null, kind: values['event-kind'] ?? null, reason: `precheck error: ${String(e.stderr || e.message).trim().split('\n')[0]}` };
  }
  return { line: json(result), code: result.start ? 0 : 1 };
}
