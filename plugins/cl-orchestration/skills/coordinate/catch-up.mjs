// The catch-up precheck, `node precheck.mjs --catch-up <clones...> --orca <orca> [--state <folder>]`, <orca> the absolute path of the Orca executable: the backstop of a project bot that starts a run when an event that should have started one was lost, within the daily limits (state.mjs LIMITS).
// Exit 0 starts the run and exit 1 starts none, as Orca reads a precheck. One JSON line { start, condition, reason, probe, skipped?, issuesOff?, unplain? }: condition is the first condition below that holds (1 to 7), 'probe', 'failed' (a read failed or the 90-second limit neared: the run reports it), or null for no run; probe is true while no catch-up run started in the current UTC day, so the run takes the daily automatic-start probe; skipped, present when not empty, lists each owner comment of an issue that starts with "Owner answer (" but is no answer line, as <owner>/<repo>#<n> <at>: it is never an answer, and the sweep goes on to the next condition; issuesOff, present when not empty, lists each repository read whose GitHub issues are off (hasIssuesEnabled false): condition 3 reads none of its issues, and the sweep goes on with its other conditions and the other repositories; unplain, present when not empty, lists each open owner's pull request, as <owner>/<repo>#<n>, in a repository read, whose head branch is no plain name (merge-checks.mjs), so conditions 5 and 6 pass it: it is the owner's to rename or land.
// Each <clone> is the bot's checkout of one of the project's repositories, <folder> the one state folder of them all (default: state in the working folder); the local question queue is read in the working folder, and Orca only for the items of condition 4 and the worker list of condition 7. It writes nothing but the policy reader's ref in each clone. Conditions 1 and 3's local questions hold for the project; the others are read per repository, in the clones' order, the first that holds in one repository before the next is read. A pull request or issue is named <owner>/<repo>#<n>, its state file pr-<key>.json (state.mjs).
// The conditions, in this order; from 4 on only an open pull request whose state is neither held nor merged counts (condition 4 also counts one held with a reason that starts "owner answer:"), and from 1 on none that had LIMITS.prRuns runs today:
// 1. The merge lock is stale, or, while no merge holds the lock, a pull request state that is not held holds a merge command time and the merge log no line for it.
// 2. The default branch's tip has a red run, or red-main-<key>.json names the tip, and it names no report for that tip.
// 3. An owner answer that answered.json does not list: on an open issue that carries cl:needs-human or that pending.json lists, or a trusted author's issue updated in the last ANSWER_DAYS days whose answer has the full form, as <owner>/<repo>#<n> <at>, or on a local question, as <file> <at>.
// 4. A pull request is merge-ready: its state's handled names its head with the verdict merge or trial (merge-checks.mjs) and a reviewed head, its checks are green, or it has none and merge.requiredChecks is empty, the lock is free, no merge command is unconfirmed or held (merge.mjs pauses every merge then), and the tip's watch ended (10 minutes from tip-<key>.json's first sight, no run open) or red-main-<key>.json names the red tip and that pull request.
//    Or, on the same terms, handled names its head with the action owner and ownerAsk names that head, and the owner's comments on the Orca item ownerAsk names, since the bot's last, answer its newest ask.
//    Or, on the same terms but at any head and with any checks, a state held by an owner-path stop (owner answer:) has an owner comment there since the bot's last.
// 5. A bot pull request's head is red (a check failed, timed out, failed to start or errored) or in conflict and handled does not name that head.
// 6. A bot pull request's head is green, or has no checks and merge.requiredChecks is empty, the reviewed head does not name that head, handled does not name it or names it with the action fix or report while it is not in conflict and every dispatch and run for it has a result, and no claim-<key>-<head> folder is younger than stallMinutes.
// 7. An entry of a pull request state's dispatches or runs has no result, and its result file was written after its start or it has no startedAt (a headless job ended), or it started more than stallMinutes ago and Orca's worker list shows no working worker in the folder of its result file. An entry without startedAt started, for the time limit, when its state file was last written.
// A bot pull request is open and not from a fork, and either the owner's, opened by the policy's review.reviewer (the owner's login the project bot runs under) against the default branch on any head branch that is a plain name (merge-checks.mjs), with no issue needed even where its branch names one, or on the default branch as its base and a head branch <type>/<n>-<slug> where issue n exists, is no pull request and has a trusted author (precheck.mjs).
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { answer, readQueue, UnparsedAnswer } from './approval.mjs';
import { BRANCH } from './merge-checks.mjs';
import { checkStates, FAILED, redRuns, unconfirmed } from './merge.mjs';
import { itemEvents, ownerWord } from './orca-item.mts';
import { errorLine, json, read, sh } from './policy.mjs';
import { asks, trusts, writers } from './precheck.mjs';
import { claimFolder, count, inspectLock, isPrFile, LIMITS, logged, prFile, prFiles, redMainFile, refOf, tipFile } from './state.mjs';

const MINUTE = 60_000;
// Orca's --precheck-timeout is set above this, so the precheck answers before Orca skips the run.
const LIMIT = 90_000;
const MARGIN = 5_000;
const WATCH_MIN = 10 * MINUTE;
// An answer on an issue without cl:needs-human that no sweep read within this many days is left to the owner.
const ANSWER_DAYS = 7;
const BOT_BRANCH = /^[a-z]+\/([1-9]\d*)-./;

// 'none', 'red', 'pending' or 'green' of a statusCheckRollup, from the newest run of each check. A red check that did not fail counts as pending: a fix run finds nothing to fix there (bot-project.md, Pull request events).
function checks(rollup) {
  const states = checkStates(rollup).map((c) => (c.state === 'red' && !FAILED.includes(c.conclusion) ? 'pending' : c.state));
  if (!states.length) return 'none';
  if (states.includes('red')) return 'red';
  return states.every((state) => state === 'green') ? 'green' : 'pending';
}

// { condition, reason } of the first condition that holds, or null. run(cwd, cmd, args) gives stdout or throws; queue() lists the local questions as approval.mjs queue does.
function pending({ clones, state, orca, now, run, queue, counts, skipped, issuesOff, unplain }) {
  const lock = inspectLock(state, now);
  if (lock?.stale) return { condition: 1, reason: 'the merge lock is stale' };

  // A missing file is absent; one that cannot be read or parsed, or holds null, fails the precheck, so the run reports or rebuilds it.
  const stored = (name) => {
    let value;
    try { value = JSON.parse(readFileSync(join(state, name), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${name} is unreadable`); }
    if (value === null) throw new Error(`${name} is unreadable`);
    return value;
  };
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
  // A Land item that cannot be read (deleted, or a wrong --orca) skips its pull request; the sweep fails at its end, unless another condition starts a run.
  const unread = [];
  for (const clone of clones) {
    const found = inRepository({ clone, state, orca, now, run, stored, states, spent, acted, lock, paused, skipped, issuesOff, unplain, unread });
    if (found) return found;
  }
  if (unread.length) throw unread[0];
  return null;
}

// Conditions 2 to 7 in the repository of clone.
function inRepository({ clone, state, orca, now, run, stored, states, spent, acted, lock, paused, skipped, issuesOff, unplain, unread }) {
  const ageOf = (at) => now.getTime() - Date.parse(at);
  const { policy, errors, repo } = read(clone, run);
  if (!policy) throw new Error(errors.map(errorLine).join('; '));
  const gh = (...args) => JSON.parse(run(clone, 'gh', args));
  const stateOf = (n) => states.get(refOf(repo, n));
  const { defaultBranchRef: { name: branch }, hasIssuesEnabled } = gh('repo', 'view', repo, '--json', 'defaultBranchRef,hasIssuesEnabled');
  // gh lists no issue of a repository with issues off: it is named for the run's report before any condition returns, and its other conditions are still read.
  if (!hasIssuesEnabled) issuesOff.add(repo);
  const prs = gh('pr', 'list', '-R', repo, '--state', 'open', '--limit', '1000', '--json', 'number,author,baseRefName,headRefName,headRefOid,isCrossRepository,mergeable,statusCheckRollup')
    .sort((a, b) => a.number - b.number);
  // GitHub logins ignore case, as merge.mjs compares them.
  const owner = (pr) => !pr.isCrossRepository && !!policy.review.reviewer && pr.author?.login?.toLowerCase() === policy.review.reviewer.toLowerCase();
  // Named for the run's report before any condition returns, as issuesOff is.
  for (const pr of prs) if (owner(pr) && !BRANCH.test(pr.headRefName)) unplain.add(refOf(repo, pr.number));
  const tip = gh('api', `repos/${repo}/branches/${branch}`).commit.sha;
  const onTip = gh('run', 'list', '-R', repo, '--branch', branch, '--commit', tip, '--limit', '100', '--json', 'databaseId,headSha,status,conclusion,workflowDatabaseId,createdAt');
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

  // A head without checks passes while no check is required (review.md, Re-check); the run itself waits for checks that appear late.
  const passes = (pr) => checks(pr.statusCheckRollup) === 'green' || (checks(pr.statusCheckRollup) === 'none' && !policy.merge.requiredChecks.length);
  const open = prs.filter((pr) => !spent(refOf(repo, pr.number)) && !stateOf(pr.number)?.held && !stateOf(pr.number)?.mergedAt);
  const seen = stored(tipFile(repo));
  const watched = red ? null : !(seen?.sha === tip && ageOf(seen.firstSeen) < WATCH_MIN) && onTip.every((r) => r.status === 'completed');
  // An owner-path stop holds the pull request until the owner writes on its Land item again (bot-project.md, Merge).
  const ownerHeld = (s) => typeof s?.held === 'string' && s.held.startsWith('owner answer:');
  for (const pr of prs.filter((p) => !spent(refOf(repo, p.number)) && !stateOf(p.number)?.mergedAt && (!stateOf(p.number)?.held || ownerHeld(stateOf(p.number))))) {
    const s = stateOf(pr.number);
    // A push after an owner-answer hold leaves the hold to the owner's next word, so that word counts at any head.
    const held = ownerHeld(s);
    if (lock || paused || !(red ? redMain?.sha === tip && redMain.pr === pr.number : watched) || !(held || (s?.handled?.head === pr.headRefOid && s.reviewedHead && passes(pr)))) continue;
    if (!held && ['merge', 'trial'].includes(s.handled.action)) return { condition: 4, reason: `${repo}#${pr.number} is merge-ready` };
    // The item is read last, as its read is the slowest.
    const asked = s.handled?.action === 'owner' && s.ownerAsk?.head === s.handled.head && Number.isInteger(s.ownerAsk.item) && s.ownerAsk.item > 0;
    if (!asked) continue;
    let spoke;
    try { spoke = ownerWord(itemEvents((args) => run(clone, orca, args), s.ownerAsk.item), held); } catch (e) { unread.push(e); continue; }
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
  for (const pr of open) {
    if (!handled(pr) && (checks(pr.statusCheckRollup) === 'red' || pr.mergeable === 'CONFLICTING') && bot(pr)) return { condition: 5, reason: `${repo}#${pr.number} is red or in conflict at ${pr.headRefOid}` };
  }
  const stall = policy.stallMinutes * MINUTE;
  const claimed = (pr) => { try { return ageOf(new Date(lstatSync(join(state, claimFolder(repo, pr.number, pr.headRefOid))).mtimeMs)) < stall; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
  // A fix or an infrastructure report (red-runs.md) leaves the head as it was where a check that ran again passed: its green event can be lost once the fix run ended. A conflict stays the fix's.
  const fixed = (pr) => {
    const s = stateOf(pr.number);
    return ['fix', 'report'].includes(s.handled.action) && pr.mergeable !== 'CONFLICTING' && ![...(s.dispatches ?? []), ...(s.runs ?? [])].some((e) => e.head === pr.headRefOid && !e.result);
  };
  for (const pr of open) {
    if ((!handled(pr) || fixed(pr)) && stateOf(pr.number)?.reviewedHead !== pr.headRefOid && passes(pr) && !claimed(pr) && bot(pr)) return { condition: 6, reason: `${repo}#${pr.number} has no review for ${pr.headRefOid}` };
  }

  // The worktrees of Orca's working workers, read only for an entry past the stall limit. Working as orca.md's Host limit counts it; a row whose agent exited no longer works.
  // shortcut: the 100 newest dispatches only, so a live worker older than them counts as stalled. Page with --cursor when one is missed.
  let working;
  const works = (e) => {
    if (typeof e.resultFile !== 'string') return false;
    if (!working) {
      const { result } = JSON.parse(run(clone, orca, ['orchestration', 'worker-list', '--full', '--json', '--limit', '100']));
      // A list bound to one Orca run could miss a live worker of another one and release it.
      if (result.scope?.source !== 'all') throw new Error(`Orca's worker list covers ${result.scope?.source ?? 'an unknown scope'}, not every run`);
      working = new Set(result.workers.filter((w) => w.projection?.outcome === 'in_progress' && w.projection.liveness?.verdict !== 'exited').map((w) => w.projection.workspace?.id?.replace(/^[^:]*::/, '')));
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

// { start, condition, reason, probe } for state and clones at now; orca is the Orca executable, run(cwd, cmd, args, timeout) gives stdout or throws, clock() gives milliseconds.
export function catchUp({ clones, state, orca, now = new Date(), run = sh, queue = readQueue, clock = Date.now }) {
  const deadline = clock() + LIMIT - MARGIN;
  const timed = (cwd, cmd, args) => {
    const left = deadline - clock();
    if (left <= 0) throw new Error('the 90-second limit nears');
    return run(cwd, cmd, args, left);
  };
  let probe = false;
  const skipped = new Set(), issuesOff = new Set(), unplain = new Set();
  const named = (result) => ({ ...result, ...(skipped.size && { skipped: [...skipped] }), ...(issuesOff.size && { issuesOff: [...issuesOff] }), ...(unplain.size && { unplain: [...unplain] }) });
  try {
    const counts = count(state, now);
    if (counts.runs >= LIMITS.runs) return { start: false, condition: null, reason: `the daily limit of ${LIMITS.runs} runs is reached`, probe };
    if (counts.workerStarts >= LIMITS.workerStarts) return { start: false, condition: null, reason: `the daily limit of ${LIMITS.workerStarts} worker starts is reached`, probe };
    probe = counts.catchUp === 0;
    const found = pending({ clones, state, orca, now, run: timed, queue, counts, skipped, issuesOff, unplain });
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
    const { values, positionals } = parseArgs({ args: argv, options: { state: { type: 'string', default: 'state' }, orca: { type: 'string' } }, allowPositionals: true });
    // By its file, never a bare name (docs/agents/git-and-processes.md).
    if (!positionals.length || !isAbsolute(values.orca ?? '')) throw new Error('usage: node precheck.mjs --catch-up <clones...> --orca <absolute path of the Orca executable> [--state <folder>]');
    result = catchUp({ clones: positionals.map((clone) => resolve(clone)), state: resolve(values.state), orca: values.orca, ...options });
  } catch (e) {
    result = { start: true, condition: 'failed', reason: e.message.split('\n')[0], probe: false };
  }
  return { line: json(result), code: result.start ? 0 : 1 };
}
