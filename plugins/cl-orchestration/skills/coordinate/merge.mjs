// Usage: node merge.mjs <state file> --run <run id> --orca <orca> [--method squash|merge|rebase], <orca> the absolute path of the Orca executable. The only place a project bot runs gh pr merge. The bot first takes the judgment steps of Merge (merge.md, steps 1 to 5.2) and records the head and verdict it accepted in the state file's handled, the action owner for an owner verdict it asked the owner to land (ownerAsk); this script then merges that pull request or says why not, in one JSON line { outcome, reason }:
// merged, with tipWake { tip, at } where no other run armed it, the wake of the repository's other pull requests a minute after the merge commit's watch, or after the time the push runs of the commit before it took where that is longer; wait (the lock is held, with wakeAt a minute on; the watch of the default branch runs, with tipWake where this run armed that tip's wake, once per tip; another pull request waits for its checks after an update, a check of merge.requiredChecks still runs on the head, or the owner has not answered the ask: an event or the catch-up sweep retries); redMain (the default branch is red and the answered report names another pull request or none); restart (the head, the verdict, the trial base or the threads changed, or the owner's item holds no ask of these facts, reason "owner ask: ...": the judgment steps run again); stop (the owner's, also for a required check that failed or has no run on the head, for a reviewed head that the policy's review.reviewer login has not approved on GitHub or, for a critical owner verdict, whose review of record GitHub does not show on the pull request at that head, or for an owner answer that is no yes, reason "owner answer: ..."; exit 1 when an error stopped it, exit 2 for a bad argument).
// An owner verdict merges only at the owner's yes: the answer "Land it" in Orca, by the owner, to the newest ask of the project bot on the item ownerAsk names, whose facts are those ownerAsk() of approval.mjs builds now from the state and verdict, with no owner event after it but Orca's status event of that answer. Each yes lands once: answered.json lists it as <owner/repo>#<n> item-<item> <event id> before the merge command.
// <state file> is <bot home>/state/pr-<key>.json (state.mjs), and its repository one that <bot home>/repositories.json lists. The squash or merge commit's subject and body come from pr-<key>-subject.txt and pr-<key>-body.md beside it (step 5.1). <bot home>/pre-merge.json, if present, names a command that gets the pull request's text on stdin and must exit 0: { "command": [<program>, <args>...] }.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { askMatches, LAND, ownerAsk, REPO, reviewLink, unaskable } from './approval.mjs';
import { APPROVED } from './approve.mjs';
import { itemEvents, newestAsk } from './orca-item.mts';
import { escaped, isMain, json, sh } from './policy.mjs';
import { append, appendLog, change, inspectLock, isPrFile, keyOf, logged, prFile, prFiles, readState, redMainFile, removeLock, takeLock, tipFile } from './state.mjs';
import { unresolvedThreads } from './thread.mjs';

const MINUTE = 60_000;
// The watch: a tip younger than this holds the next merge, also where no CI runs.
const WATCH_MIN = 10 * MINUTE;
// An expected workflow with no run on the tip by then counts as not run; the order rule waits as long for an updated branch's checks.
const WAIT_MAX = 30 * MINUTE;
const CONFIRM_MAX = 2 * MINUTE;
const POLL = 5_000;
const METHODS = ['squash', 'merge', 'rebase'];
const ACTIONS = ['merge', 'trial', 'owner'];
const GREEN = ['success', 'skipped', 'neutral'];
const COMMIT = /^[0-9a-f]{40}$/;
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]+$/;
const REVIEW_URL = /^https:\/\/\S+$/;
const RUN_ID =/^[A-Za-z0-9._:-]{1,128}$/;
// A failed merge command that landed nothing: gh's own check, which sends no merge, or an error GitHub's API gave, but for its time-outs. A network error or a timeout may have merged.
const REFUSED = /^(?:(?:\S+ )?Pull request \S+ is not mergeable: |GraphQL: (?!.*(?:something went wrong|time-?out|timed out)))/i;
const CHECKS = fileURLToPath(new URL('./merge-checks.mjs', import.meta.url));

const firstLine = (text) => escaped(String(text ?? '').trim().split('\n')[0] ?? '');
const answer = (outcome) => (reason) => ({ outcome, reason });
const [wait, redMain, restart, stop] = ['wait', 'redMain', 'restart', 'stop'].map(answer);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ageOf = (now, at) => now.getTime() - Date.parse(at);
// The time form Orca's --once --by takes, to the second, in UTC.
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');

// The newest run of each workflow, taken from the newest commit that has one: a workflow that failed on an earlier commit and passed on a later one is green again, one that failed and ran no more stays red.
function latestRuns(runs, newestFirst) {
  const latest = new Map();
  for (const sha of newestFirst) {
    for (const r of runs.filter((x) => x.headSha === sha)) if (!latest.has(r.workflowDatabaseId)) latest.set(r.workflowDatabaseId, r);
  }
  return [...latest.values()];
}

const isRed = (r) => r.status === 'completed' && !GREEN.includes(r.conclusion);
const replaces = (x, r) => r.conclusion === 'cancelled' && x.workflowDatabaseId === r.workflowDatabaseId && x.createdAt > r.createdAt;
// The red runs among the runs of one commit, of every event: each red run counts, whatever came after it; a cancelled one is replaced by a newer run of its workflow.
export const redRuns = (onCommit) => onCommit.filter((r) => isRed(r) && !onCommit.some((x) => replaces(x, r)));

const GOOD = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
// The conclusions of a check that failed; a cancelled, stale or action-required one is red too, but leaves nothing to fix.
export const FAILED = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ERROR'];
// { name, state, conclusion } of each check of a statusCheckRollup, state 'green', 'red' or 'pending': check runs carry status and conclusion, commit statuses a state, which conclusion gives for them.
// The rollup lists every run of a check; as gh pr checks does, only the newest of each (by name and workflow, or a status's context) counts.
export function checkStates(rollup) {
  // gh prints a missing time as the zero time. A skipped run has an end but no start; a run that has not started has neither and is newer than every other.
  const startOf = (c) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const done = (c) => (c.status === undefined ? !['PENDING', 'EXPECTED'].includes(c.state) : c.status === 'COMPLETED');
  const stateOf = (c) => (!done(c) ? 'pending' : GOOD.includes(c.conclusion ?? c.state) ? 'green' : 'red');
  const RANK = { green: 0, pending: 1, red: 2 };
  const rank = (c) => (stateOf(c) === 'red' && FAILED.includes(c.conclusion ?? c.state) ? 3 : RANK[stateOf(c)]);
  const newest = new Map();
  for (const c of rollup ?? []) {
    const key = c.context ?? `${c.name}\n${c.workflowName}`;
    const kept = newest.get(key);
    // Of runs that started in the same second the list order says nothing: the one furthest from green counts, a failed one before another red one.
    if (!kept || startOf(kept) < startOf(c) || (startOf(kept) === startOf(c) && rank(kept) < rank(c))) newest.set(key, c);
  }
  return [...newest.values()].map((c) => ({ name: c.context ?? c.name, state: stateOf(c), conclusion: c.conclusion ?? c.state }));
}

// null when every required check is green, else the answer: a red or missing check stops, one that runs waits.
function required(names, rollup) {
  const states = checkStates(rollup);
  const having = (state) => names.filter((name) => states.some((c) => c.name === name && c.state === state));
  const red = having('red'), missing = names.filter((name) => !states.some((c) => c.name === name)), running = having('pending');
  if (red.length) return stop(`required check(s) failed on the head: ${red.join(', ')}`);
  if (missing.length) return stop(`required check(s) have no run on the head: ${missing.join(', ')}`);
  return running.length ? wait(`required check(s) still run on the head: ${running.join(', ')}`) : null;
}

// A check that has not finished, or no check yet: the runs of a pushed update appear some time after the push.
const pending = (rollup) => !rollup?.length || rollup.some((c) => (c.status !== undefined && c.status !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(c.state));

// A merge command the merge log does not confirm, or one held for the owner: it pauses every merge in the state folder, in each of the project's repositories.
export const unconfirmed = (state, s) => Boolean(s.mergeCommandAt && (s.held || !logged(state, s.repo, s.pr)));

// The answer while a merge command nobody confirmed pauses every merge, else null.
export function paused(state) {
  for (const file of prFiles(state)) {
    const other = readState(join(state, file));
    // A state that cannot be read, or that its name does not name, could hide a merge command nobody confirmed.
    if (!named(file, other)) return wait(`${file} is unreadable`);
    if (unconfirmed(state, other)) return wait(`the merge of ${other.repo}#${other.pr} is not confirmed`);
  }
  return null;
}

function tipOf(gh, repo, branch) {
  const tip = JSON.parse(gh('api', `repos/${repo}/branches/${branch}`)).commit.sha;
  if (!COMMIT.test(tip)) throw new Error('GitHub gave no commit for the default branch');
  return tip;
}

// Writes next over the tip record read, unless another run wrote the file since, so no run replaces a newer tip with an older one. Gives the record written or null.
const retip = (state, repo, read, next) => change(join(state, tipFile(repo)), (current) => (current?.version === read?.version && current?.sha === read?.sha ? next : null));

// The record of tip, first seen now unless the tip file names it already; null when another run wrote the file meanwhile.
function sight(state, repo, tip, now) {
  const seen = readState(join(state, tipFile(repo)));
  // The last passed tip goes into an API path.
  if ((seen?.passed ?? null) !== null && !COMMIT.test(seen.passed)) throw new Error(`${tipFile(repo)} holds no commit as the last passed tip`);
  if (seen?.sha === tip && !Number.isNaN(Date.parse(seen.firstSeen))) return seen;
  return retip(state, repo, seen, { sha: tip, firstSeen: now.toISOString(), passed: seen?.passed ?? null });
}

// How long the push runs of commit sha took, from the first one's creation to the last one's update, else 0: the next commit's runs take about as long.
function ciTime(runs, sha) {
  const of = runs.filter((r) => r.headSha === sha);
  const time = Math.max(...of.map((r) => Date.parse(r.updatedAt))) - Math.min(...of.map((r) => Date.parse(r.createdAt)));
  return Number.isFinite(time) ? time : 0;
}

// The tip wake of a tip first seen at firstSeen: a minute after its watch, or after ci (the previous commit's ciTime) where that is longer.
const wakeOf = (tip, firstSeen, ci) => ({ tip, at: iso(Date.parse(firstSeen) + Math.max(WATCH_MIN, ci) + MINUTE) });

// wait for a tip younger than the watch. The first run that waits for a tip arms the repository's wake (wake in the tip file) and names it in tipWake.
function young(state, repo, seen, reason, ci) {
  if (!seen) return wait(`${tipFile(repo)} changed while it was read`);
  if (seen.wake || !retip(state, repo, seen, { ...seen, wake: true })) return wait(reason);
  return { ...wait(reason), tipWake: wakeOf(seen.sha, seen.firstSeen, ci) };
}

// The watch of the default branch, read from GitHub. null when it passed, else the answer.
function watch({ gh, repo, n, branch, state, now }) {
  const stopped = paused(state);
  if (stopped) return { answer: stopped };
  const tip = tipOf(gh, repo, branch);
  const seen = sight(state, repo, tip, now);
  if (!seen) return { answer: wait(`${tipFile(repo)} changed while the watch was read`) };
  const list = (...filter) => JSON.parse(gh('run', 'list', '-R', repo, '--branch', branch, ...filter, '--limit', '100', '--json', 'databaseId,headSha,status,conclusion,workflowDatabaseId,createdAt,updatedAt'))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Push runs give the expected workflows and the commits since the last passed tip; the tip's own runs of every event give red and not completed.
  const runs = list('--event', 'push');
  const onTipAll = list('--commit', tip);
  const since = seen.passed && seen.passed !== tip ? JSON.parse(gh('api', `repos/${repo}/compare/${seen.passed}...${tip}`)).commits.map((c) => c.sha).reverse() : [];
  const red = [
    ...redRuns(onTipAll),
    ...latestRuns(runs, [tip, ...since.filter((sha) => sha !== tip)]).filter((r) => r.headSha !== tip && isRed(r)),
  ];
  if (red.length) {
    const report = readState(join(state, redMainFile(repo)));
    if (report?.sha !== tip || report?.pr !== n) return { answer: redMain(`the default branch is red at ${tip}${report?.sha === tip ? `; its report names #${report.pr ?? 'none'}` : ''}`) };
  }
  const age = ageOf(now, seen.firstSeen);
  // The commit with runs before the tip, its first parent as a rule: its workflows are the expected ones.
  const before = runs.find((r) => r.headSha !== tip)?.headSha;
  if (age < WATCH_MIN) return { answer: young(state, repo, seen, `the tip ${tip} is younger than 10 minutes`, ciTime(runs, before)) };
  const onTip = runs.filter((r) => r.headSha === tip);
  // A run of another event (a schedule, workflow_run) holds the merge as long as an expected workflow without a run does, no longer; one that replaces a cancelled push run holds it as a push run does.
  const open = (r) => r.status !== 'completed';
  if (onTip.some(open) || onTipAll.some((x) => open(x) && (age < WAIT_MAX || onTip.some((r) => replaces(x, r))))) return { answer: wait(`a run on the tip ${tip} has not completed`) };
  const missing = new Set(runs.filter((r) => r.headSha === before).map((r) => r.workflowDatabaseId).filter((id) => !onTip.some((r) => r.workflowDatabaseId === id)));
  if (missing.size && age < WAIT_MAX) return { answer: wait(`${missing.size} expected workflow(s) have no run on the tip ${tip} yet`) };
  // A red tip the answered report names passes for that pull request only, so it is not marked as passed.
  if (!red.length && seen.passed !== tip && !retip(state, repo, seen, { ...seen, passed: tip })) return { answer: wait(`${tipFile(repo)} changed while the watch was read`) };
  return { tip, passed: red.length ? seen.passed : tip, ci: ciTime(runs, tip) };
}

// While a pull request the bot updated waits for its checks, the next merge would put it behind again.
function order({ gh, repo, n, state, now }) {
  for (const file of readdirSync(state).filter(isPrFile)) {
    const other = readState(join(state, file));
    if (!other || other.repo?.toLowerCase() !== repo.toLowerCase() || other.pr === n || other.mergedAt || !(ageOf(now, other.updatedAt) < WAIT_MAX)) continue;
    const pr = JSON.parse(gh('pr', 'view', String(other.pr), '-R', repo, '--json', 'state,statusCheckRollup'));
    if (pr.state === 'OPEN' && pending(pr.statusCheckRollup)) return wait(`${repo}#${other.pr} waits for its checks after an update`);
  }
  return null;
}

// What the pre-merge command reads: the pull request's text, every commit message, then the commit the merge writes.
const premergeInput = (pr, subject, body) => [pr.title, pr.body, pr.headRefName, `${pr.headRepositoryOwner?.login}/${pr.headRefName}`, ...(pr.commits ?? []).map((c) => `${c.messageHeadline}\n${c.messageBody}`), subject, body].join('\n\n');

// The pre-merge command gets these variables only: it needs no token of the bot's.
const premergeEnv = () => Object.fromEntries(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR'].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));

// null when it passed or none is configured, else the reason. An unreadable or malformed configuration refuses: a check the owner set up never drops out unseen.
function premerge(home, pr, subject, body) {
  let config;
  try { config = readFileSync(join(home, 'pre-merge.json'), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; return 'pre-merge.json is unreadable'; }
  let command;
  try { ({ command } = JSON.parse(config)); } catch { return 'pre-merge.json is no JSON'; }
  // By its file, never a bare name: Windows looks for one in the working folder first (docs/agents/git-and-processes.md).
  if (!Array.isArray(command) || !command.length || !command.every((a) => typeof a === 'string' && a) || !isAbsolute(command[0])) return 'pre-merge.json names no program by its absolute path';
  // gh pr view lists the last 100 commits only: a longer pull request could hide a message the command never reads.
  if ((pr.commits?.length ?? 0) >= 100) return 'the pull request has more commits than the pre-merge command is shown';
  const r = spawnSync(command[0], command.slice(1), { cwd: home, env: premergeEnv(), input: premergeInput(pr, subject, body), encoding: 'utf8', stdio: ['pipe', 'ignore', 'ignore'], timeout: CONFIRM_MAX, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) return `the pre-merge command did not run: ${r.error.code ?? r.error.message}`;
  return r.status === 0 ? null : `the pre-merge command refused the merge (exit ${r.status ?? r.signal})`;
}

// null when the policy's review.reviewer login, the project bot's own, approved the reviewed head on GitHub in its latest review of that head, else the reason. The project bot and its build chats write the state, so its reviewed head is a claim until a review GitHub pins to that commit names it; the login comes from the default branch's policy, which they cannot push. A later review of the same head voids an earlier approval. A read that fails throws, and nothing merges.
// authored: that login opened the pull request, which GitHub lets no author approve; then an unedited comment review whose body is the approval verdict of that head counts as the approval.
function approval(gh, repo, n, reviewer, reviewed, authored) {
  if (typeof reviewer !== 'string' || !reviewer) return 'the policy names no approval login (review.reviewer)';
  // GitHub lists the reviews in chronological order (https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request).
  // Bodies are read only where a comment can be the verdict.
  const latest = gh('api', `repos/${repo}/pulls/${n}/reviews?per_page=100`, '--paginate', '--jq', authored ? '.[] | {login: .user.login, state, commit: .commit_id, body, id: .node_id}' : '.[] | {login: .user.login, state, commit: .commit_id}')
    .split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter((r) => typeof r.login === 'string' && r.login.toLowerCase() === reviewer.toLowerCase() && r.commit === reviewed).at(-1);
  if (!latest) return `no review by ${reviewer} names the reviewed head ${reviewed}`;
  if (latest.state === 'APPROVED') return null;
  if (!(authored && latest.state === 'COMMENTED' && latest.body === `${APPROVED}${reviewed}`)) return `the latest review by ${reviewer} of the reviewed head ${reviewed} is ${latest.state}, not an approval`;
  // In a comment the body is the verdict, and an account with write access can edit it; REST shows no edit, GraphQL does (https://docs.github.com/en/graphql/reference/objects#pullrequestreview).
  const node = JSON.parse(gh('api', 'graphql', '-f', 'query=query($id: ID!) { node(id: $id) { ... on PullRequestReview { lastEditedAt } } }', '-f', `id=${latest.id}`)).data?.node;
  if (!node || node.lastEditedAt === undefined) return `GitHub gave no edit time of the latest review by ${reviewer} of the reviewed head ${reviewed}`;
  return node.lastEditedAt === null ? null : `the approval comment by ${reviewer} of the reviewed head ${reviewed} was edited at ${node.lastEditedAt}`;
}

// null when GitHub shows the review of record that the state's reviewUrl links (reviewLink), a review or a comment, on this pull request, at the reviewed head and by the
// review.reviewer login, else the reason. approve.mjs approves no critical head, so for one this backs what the owner's ask names; the verdict in it is the bot's own report
// (review.md, Review of record). One read; a read that fails throws, and nothing merges.
function recorded(gh, s, reviewer) {
  if (typeof reviewer !== 'string' || !reviewer) return 'the policy names no approval login (review.reviewer)';
  // unaskable() refused a state whose reviewUrl is no such link.
  const link = reviewLink(s);
  const review = link.kind === 'pullrequestreview';
  const r = JSON.parse(gh('api', review ? `repos/${s.repo}/pulls/${s.pr}/reviews/${link.id}` : `repos/${s.repo}/issues/comments/${link.id}`));
  const on = String(review ? r?.pull_request_url : r?.issue_url).toLowerCase();
  const named = review ? r?.commit_id : /^Head: ([0-9a-f]{40})\r?$/m.exec(String(r?.body ?? ''))?.[1];
  if (!on.endsWith(`/repos/${s.repo.toLowerCase()}/${review ? 'pulls' : 'issues'}/${s.pr}`)) return `the review of record at ${s.reviewUrl} is not on ${s.repo}#${s.pr}`;
  if (named !== s.reviewedHead) return `the review of record at ${s.reviewUrl} names ${COMMIT.test(named ?? '') ? named : 'no head'}, not the reviewed head ${s.reviewedHead}`;
  const login = String(r?.user?.login ?? '');
  return login.toLowerCase() === reviewer.toLowerCase() ? null : `the review of record at ${s.reviewUrl} is by ${escaped(login) || 'nobody'}, not ${reviewer}`;
}

// null when the owner answered the ask of fields on the Orca item with the yes, else the answer; yes() gives the yes's event id. read(args) runs Orca.
// The ask is the newest a bot posted on the item: none, or one with other facts (another head, file list, class or review), restarts, so the bot asks again at this head.
function ownerAnswer(read, item, fields, yes) {
  const events = itemEvents(read, item);
  const at = newestAsk(events);
  if (at < 0) return restart('owner ask: the item holds no ask of the project bot');
  const ask = events[at];
  if (!askMatches(ask.data.ask, fields)) return restart('owner ask: the newest ask on the item names other facts than this head and verdict');
  const later = events.slice(at + 1);
  const replied = later.findIndex((e) => e.kind === 'commented' && e.actor.kind === 'owner' && e.data.answers === ask.id);
  if (replied < 0) return wait('the owner has not answered');
  const { text } = later[replied].data;
  if (text !== LAND) return stop(`owner answer: ${text === 'Hold' ? 'Hold' : 'no "Land it"'}`);
  // Orca follows each answer with one owner status event of cause answer; any other owner event since is a later word.
  const since = later.slice(replied + 1).filter((e) => e.actor.kind === 'owner');
  if (since.slice(since[0]?.kind === 'status' && since[0].data.cause === 'answer' ? 1 : 0).length) return stop('owner answer: a later word of the owner on the item voids the yes');
  if (!/^e\d+$/.test(later[replied].id)) throw new Error('the owner\'s yes has no event id e<digits>');
  yes(later[replied].id);
  return null;
}

// The file's name carries the repository and number its state names, so a state copied or rewritten under another name merges nothing.
const named = (file, s) => Number.isInteger(s?.pr) && typeof s.repo === 'string' && REPO.test(s.repo) && basename(file) === prFile(s.repo, s.pr);

// The lock's holder text, or null while another run holds it. A lock its run left behind is removed only while it is still the one read, then taken once more.
function take(state, holding, now) {
  const holder = takeLock(state, holding, now());
  if (holder) return holder;
  const lock = inspectLock(state, now());
  if (lock && !lock.stale) return null;
  if (lock) removeLock(state, lock.raw);
  return takeLock(state, holding, now());
}

// lock.holder is the merge lock's holder text once this run took it; merge() releases it.
function land({ stateFile, method, runId, orca, run, now, sleep, lock }) {
  const state = dirname(stateFile), home = dirname(state);
  const s = readState(stateFile);
  const n = s?.pr, repo = s?.repo;
  if (!named(stateFile, s)) return stop(`${basename(stateFile)} is no readable pull request state`);
  // The bot's file tools write the state but not the list, so no state merges in a repository outside the project; the gh login's repository scope bounds a shell write of the list.
  let listed;
  try { listed = JSON.parse(readFileSync(join(home, 'repositories.json'), 'utf8')); } catch (e) { return stop(`repositories.json is unreadable: ${firstLine(e.code ?? e.message)}`); }
  if (!Array.isArray(listed) || !listed.every((r) => typeof r === 'string' && REPO.test(r))) return stop('repositories.json holds no list of owner/repo');
  if (!listed.some((r) => r.toLowerCase() === repo.toLowerCase())) return stop(`${repo} is no repository of the project`);
  if (s.held) return stop(`held: ${s.held}`);
  const accepted = s.handled?.head;
  if (!COMMIT.test(accepted ?? '') || !ACTIONS.includes(s.handled?.action) || !COMMIT.test(s.reviewedHead ?? '')) return stop('the state holds no accepted head with a merge, trial or owner verdict');
  const owned = s.handled.action === 'owner';
  if (owned && !(Number.isInteger(s.ownerAsk?.item) && s.ownerAsk.item > 0 && s.ownerAsk.head === accepted)) return stop('the state holds no owner ask at the accepted head');
  const scratch = s.clones?.at(-1);
  if (typeof scratch !== 'string' || typeof s.project !== 'string') return stop('the state names no project or scratch clone');
  // The merge log keeps one line per merge.
  if ((s.reviewUrl ?? null) !== null && !REVIEW_URL.test(s.reviewUrl)) return stop('the state names no review URL without whitespace');
  const gh = (...args) => run(home, 'gh', args);
  const git = (...args) => run(scratch, 'git', ['-c', 'core.fsmonitor=false', ...args]);

  const pr = JSON.parse(gh('pr', 'view', String(n), '-R', repo, '--json', 'state,headRefOid,baseRefName,isCrossRepository,title,body,headRefName,headRepositoryOwner,commits,author'));
  const branch = JSON.parse(gh('repo', 'view', repo, '--json', 'defaultBranchRef')).defaultBranchRef.name;
  if (!BRANCH.test(branch)) return stop('the default branch has no plain name');
  if (pr.state !== 'OPEN') return stop(`the pull request is ${pr.state}`);
  if (pr.isCrossRepository) return stop('the pull request comes from a fork');
  if (pr.baseRefName !== branch) return stop(`the pull request's base is not ${branch}`);

  const t = now();
  const watched = watch({ gh, repo, n, branch, state, now: t });
  if (watched.answer) return watched.answer;
  const ordered = order({ gh, repo, n, state, now: t });
  if (ordered) return ordered;

  if (pr.headRefOid !== accepted) return restart(`the head is ${pr.headRefOid}, not the accepted ${accepted}`);
  // In a folder that is no clone of its own, git answers from the repository above it.
  if (git('rev-parse', '--git-dir').trim() !== '.git') return stop('the scratch clone is not the top folder of a clone of its own');
  git('fetch', '--quiet', 'origin');
  // The verdict judges the fetched default branch: a push since the watch read the tip has had no watch.
  const base = git('rev-parse', '--verify', `refs/remotes/origin/${branch}`).trim();
  if (base !== watched.tip) return wait(`the default branch moved to ${base} after its watch was read`);
  let verdict;
  try {
    verdict = JSON.parse(run(home, process.execPath, [CHECKS, s.project, repo, scratch, branch, s.reviewedHead, accepted, s.riskClass]));
  } catch (e) {
    return stop(`no verdict: ${firstLine(e.stderr || e.message)}`);
  }
  if (verdict.next === 'ready' || (verdict.next === 'owner' && !owned)) return stop(`the verdict is ${verdict.next}`);
  if (owned && verdict.next !== 'owner') return restart(`the verdict is ${verdict.next}, not owner`);
  // The owner's yes lifts only owner-only and class: what the head does then is afterOwner.
  if (owned && verdict.ownerReasons?.includes('unsafe-path')) return stop('the verdict is owner for an unsafe path');
  if (owned && verdict.afterOwner === 'ready') return stop('the verdict after the owner\'s yes is ready');
  const next = owned ? verdict.afterOwner : verdict.next, action = owned ? 'merge' : s.handled.action;
  if (next !== action) return restart(`the verdict is ${next}, not ${action}`);
  if (next === 'trial' && base !== s.trialBase) return restart('the default branch moved since the trial merge');
  const threads = unresolvedThreads(home, repo, n, run).length;
  if (threads) return restart(`${threads} review thread(s) are unresolved`);

  let subject = '', bodyFile = null, body = '';
  if (method !== 'rebase') {
    bodyFile = join(state, `pr-${keyOf(repo, n)}-body.md`);
    try {
      subject = readFileSync(join(state, `pr-${keyOf(repo, n)}-subject.txt`), 'utf8').replace(/\r?\n$/, '');
      body = readFileSync(bodyFile, 'utf8');
    } catch (e) {
      return stop(`no subject or body file: ${e.code}`);
    }
    if (!subject || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(subject)) return stop('the subject file holds no single line');
  }
  const refused = premerge(home, pr, subject, body);
  if (refused) return stop(refused);

  // Read after the other checks: a check can turn red after the bot read it (merge.md, step 2).
  const checked = JSON.parse(gh('pr', 'view', String(n), '-R', repo, '--json', 'headRefOid,statusCheckRollup'));
  if (checked.headRefOid !== accepted) return restart(`the head is ${checked.headRefOid}, not the accepted ${accepted}`);
  const unchecked = required(verdict.requiredChecks, checked.statusCheckRollup);
  if (unchecked) return unchecked;
  // Last before the command, as a dismissal can follow the review. approve.mjs approves no critical head: there the owner's yes is the approval, given on the review of record that recorded() finds.
  if (!(owned && verdict.risk === 'critical')) {
    const unapproved = approval(gh, repo, n, verdict.reviewer, s.reviewedHead, pr.author?.login?.toLowerCase() === verdict.reviewer?.toLowerCase());
    if (unapproved) return stop(unapproved);
  }
  let yes = null;
  if (owned) {
    const unasked = unaskable(s, verdict);
    if (unasked.length) return stop(`no owner ask: ${unasked.join('; ')}`);
    const unrecorded = verdict.risk === 'critical' ? recorded(gh, s, verdict.reviewer) : null;
    if (unrecorded) return stop(unrecorded);
    const unanswered = ownerAnswer((args) => run(home, orca, args), s.ownerAsk.item, ownerAsk(s, verdict), (id) => { yes = id; });
    if (unanswered?.reason.startsWith('owner ask:')) change(stateFile, (fresh) => { if (!fresh) return null; const { ownerAsk: _asked, ...rest } = fresh; return rest; });
    if (unanswered) return unanswered;
  }

  // The lock covers the merge command and its confirmation only: the reads above run beside another pull request's merge, so the pause and the tip are read again under it.
  lock.holder = take(state, { pr: n, head: accepted }, now);
  if (!lock.holder) return { ...wait('the merge lock is held'), wakeAt: iso(now().getTime() + MINUTE) };
  const stopped = paused(state);
  if (stopped) return stopped;
  const tip = tipOf(gh, repo, branch);
  if (tip !== watched.tip) return young(state, repo, sight(state, repo, tip, now()), `the default branch moved to ${tip} before the merge lock was taken`, watched.ci);
  // Spent before the command, so a command that fails or is held never lands a second time on the same yes.
  if (owned && !append(join(state, 'answered.json'), `${repo}#${n} item-${s.ownerAsk.item} ${yes}`)) return stop('owner answer: the yes was used');

  // The bot or the owner may have written the state during the checks: a hold or another accepted head written since wins.
  let changed;
  const commanded = change(stateFile, (fresh) => {
    if (fresh?.held) changed = stop(`held: ${fresh.held}`);
    else if (fresh?.handled?.head !== accepted || fresh?.handled?.action !== s.handled.action) changed = restart('the state changed during the checks');
    return changed ? null : { ...fresh, mergeCommandAt: now().toISOString() };
  });
  if (!commanded) return changed;
  // Pinned to the accepted head; never --admin, which passes branch protection, nor --auto, which would merge a later push.
  const args = ['pr', 'merge', String(n), '-R', repo, `--${method}`, '--match-head-commit', accepted];
  if (bodyFile) args.push('--subject', subject, '--body-file', bodyFile);
  let failed = null;
  try { gh(...args); } catch (e) { failed = firstLine(e.stderr || e.message); }

  // A state that became unreadable keeps the merge command time, so later merges still pause.
  const amend = (edit) => change(stateFile, (current) => edit(current ?? commanded));
  const held = (why) => { amend((current) => ({ ...current, held: why })); return stop(why); };
  let merged;
  try {
    const deadline = now().getTime() + CONFIRM_MAX;
    for (;;) {
      merged = JSON.parse(gh('pr', 'view', String(n), '-R', repo, '--json', 'state,mergeCommit,mergedAt,headRefOid,autoMergeRequest'));
      if (merged.state === 'MERGED') break;
      if (merged.autoMergeRequest) {
        gh('pr', 'merge', String(n), '-R', repo, '--disable-auto');
        return held('the merge command turned on auto-merge');
      }
      // GitHub refused the command because the head moved: that push gets its re-review (a review-only fix run, Approval in review.md), and nothing is left to confirm.
      if (failed && merged.state === 'OPEN' && COMMIT.test(merged.headRefOid ?? '') && merged.headRefOid !== accepted) {
        amend(({ mergeCommandAt, ...rest }) => rest);
        return restart(`the head moved to ${merged.headRefOid} and GitHub refused the merge: ${failed}`);
      }
      // GitHub refused the command and nothing landed: the hold is this pull request's alone. A state that became unreadable keeps the merge command time, so every merge still pauses.
      if (REFUSED.test(failed ?? '') && merged.state === 'OPEN' && merged.headRefOid === accepted && !merged.mergedAt && !merged.mergeCommit) {
        let why = `GitHub refused the merge: ${failed}`;
        change(stateFile, (current) => {
          if (!current) return { ...commanded, held: (why = `the merge is not confirmed: ${failed}`) };
          const { mergeCommandAt: _commanded, ...rest } = current;
          return { ...rest, held: why };
        });
        return stop(why);
      }
      if (failed || merged.state !== 'OPEN' || now().getTime() >= deadline) return held(`the merge is not confirmed${failed ? `: ${failed}` : ''}`);
      sleep(POLL);
    }
  } catch (e) {
    // After the command, any error leaves the merge unconfirmed: held, so the owner sees it and no later merge runs on a guess.
    return held(`the merge is not confirmed: ${firstLine(e.stderr || e.message)}`);
  }
  const unreviewed = merged.headRefOid !== accepted;
  appendLog(state, `- ${merged.mergedAt} ${repo} #${n} reviewed ${s.reviewedHead} merged ${merged.headRefOid} commit ${merged.mergeCommit?.oid} review ${s.reviewUrl ?? 'none'} run ${runId}${unreviewed ? ' unreviewed head' : ''}${yes ? ` owner yes item-${s.ownerAsk.item} ${yes}` : ''}`);
  amend((current) => ({ ...current, mergedAt: merged.mergedAt, ...(unreviewed ? { held: 'unreviewed head' } : {}) }));
  // The merge commit's watch holds the repository's other pull requests: this run arms their wake, unless another run's wait armed it already.
  const commit = merged.mergeCommit?.oid;
  const armed = COMMIT.test(commit ?? '') && change(join(state, tipFile(repo)), (current) => (current?.sha === commit && current.wake ? null : { sha: commit, firstSeen: merged.mergedAt, passed: watched.passed, wake: true }));
  const woke = armed ? { tipWake: wakeOf(commit, merged.mergedAt, watched.ci) } : {};
  if (unreviewed) return { ...stop(`a head nobody reviewed merged: ${merged.headRefOid}`), ...woke };
  return { outcome: 'merged', reason: `merged ${accepted} as ${commit}`, ...woke };
}

// The answer for the pull request of stateFile; runId names the bot's run in the merge log, orca is the Orca executable. run(cwd, cmd, args) gives stdout or throws; now() and sleep(ms) are the clock.
export function merge(stateFile, { method = 'squash', runId, orca }, { run = sh, now = () => new Date(), sleep = pause } = {}) {
  const file = resolve(stateFile), state = dirname(file);
  const lock = { holder: null };
  let result;
  try {
    result = land({ stateFile: file, method, runId, orca, run, now, sleep, lock });
  } catch (e) {
    result = { ...stop(firstLine(e.stderr || e.message)), error: true };
  }
  if (!lock.holder) return result;
  // A failed release never hides what happened before it, a merge least of all.
  try {
    if (!removeLock(state, lock.holder)) result = { ...result, reason: `${result.reason}; the lock was no longer this run's` };
  } catch (e) {
    result = { ...result, reason: `${result.reason}; the lock was not released: ${firstLine(e.message)}` };
  }
  return result;
}

if (isMain(import.meta.url)) {
  const usage = 'usage: node merge.mjs <state file> --run <run id> --orca <absolute path of the Orca executable> [--method squash|merge|rebase]';
  let file, method, runId, orca;
  try {
    const { values, positionals } = parseArgs({ args: process.argv.slice(2), options: { method: { type: 'string', default: 'squash' }, run: { type: 'string' }, orca: { type: 'string' } }, allowPositionals: true });
    // By its file, never a bare name (docs/agents/git-and-processes.md).
    if (positionals.length !== 1 || !METHODS.includes(values.method) || !RUN_ID.test(values.run ?? '') || !isAbsolute(values.orca ?? '')) throw new Error(usage);
    [file] = positionals;
    ({ method, run: runId, orca } = values);
  } catch (e) {
    console.log(json(stop(firstLine(e.message))));
    process.exit(2);
  }
  try {
    const { error, ...result } = merge(file, { method, runId, orca });
    console.log(json(result));
    if (error) process.exitCode = 1;
  } catch (e) {
    console.log(json(stop(firstLine(e.message))));
    process.exitCode = 1;
  }
}
