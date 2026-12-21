// A red default branch: its failed runs and their logs, the owner issue that names it, the flow run that repairs it and that run's
// end, and its close once the branch is green again; and the owner issues of failed scheduled and deploy runs (pollWorkflows).
import { runs } from '../providers/agent/contract.mts';
import { type CiRun } from '../providers/tracker/contract.mts';
import { quote } from '../core/question.mts';
import { budget } from '../core/registry.mts';
import { authorLogin } from '../core/precheck.mts';
import { agentPost, byAgent } from '../core/thread.mts';
import { adoptRed, failedStep, fenced, infraReruns, isRed, PAUSED, redTask, NOT_PASSED, stepLog, type DefaultHead, type Pr, type ReleaseProvider, type StepLog, type WorkflowRun } from './watch.mts';
import { branchKey, COMMIT, type Config, key, labelsOf, log, type Memory, message, namesOf, note, noteHeld, type Poll, repositoryOf, own, trackerOf } from './common.mts';
import { type RunState, readJournal, reduceRun } from '../core/journal.mts';
import { FlowValidationError } from '../core/flow.mts';
import { type Selected } from '../core/flow-select.mts';
import { type FlowHooks, pickAt, pickTemplate, RERUN_ASKED, startFlowRun } from './flow-runner.mts';
import { nonColabCandidates } from './colab-routing.mts';
import { admitted, queue, scopeHeld } from './starts.mts';
import { ownerIssue } from './ends.mts';

// The CI runs of head that repo's own pushes and pull requests started, the newest of each workflow and event.
export function newestRuns(repo: string, head: string): CiRun[] {
  const newest = new Map<string, CiRun>();
  for (const r of repositoryOf(repo).headRuns(repo, head)) {
    if (r.headRepository?.toLowerCase() !== repo.toLowerCase()) continue;
    const k = `${r.workflowId} ${r.event}`;
    if (!newest.has(k) || (newest.get(k)?.createdAt ?? '') < r.createdAt) newest.set(k, r);
  }
  return [...newest.values()];
}
// The runs of newest that did not pass, with their jobs.
export function failedRuns(repo: string, newest: CiRun[]): WorkflowRun[] {
  return newest.filter((r) => NOT_PASSED.includes(r.conclusion ?? ''))
    .map((r) => ({ id: r.id, name: r.name, conclusion: r.conclusion, attempt: r.attempt, jobs: repositoryOf(repo).runJobs(repo, r.id) }));
}
// runs with the log of each job with a failed step, or why it was not read (expired, say); a log read before stays.
export const withLogs = (repo: string, runs: WorkflowRun[]): WorkflowRun[] => runs.map((r) => ({ ...r, jobs: r.jobs.map((j) => {
  if (!failedStep(j) || j.log !== undefined || j.unread !== undefined) return j;
  try { return { ...j, log: repositoryOf(repo).jobLog(repo, j.id) }; } catch (e) { return { ...j, unread: message(e) }; }
}) }));
// runs with the logs that can decide a rerun (a lost runner): read only while each run is on its first attempt, as infraReruns needs.
export const rerunLogs = (repo: string, runs: WorkflowRun[]) => (runs.every((r) => r.attempt === 1) ? withLogs(repo, runs) : runs);
// Reruns the failed jobs of runs and returns them; a refused rerun returns none, so the caller goes on as without one (reruns before it stay).
export function rerunAll(repo: string, runs: WorkflowRun[], poll: Pick<Memory, 'seen'>, at: string): WorkflowRun[] {
  try {
    for (const r of runs) repositoryOf(repo).rerunFailed(repo, r.id);
    return runs;
  } catch (e) {
    note(poll, `${at} rerun`, `refused: ${message(e)}`, 'warn');
    return [];
  }
}
// The last lines of each failed step of runs (withLogs); a log that was not read gives why as its line.
export const failedLogs = (runs: WorkflowRun[]): StepLog[] => runs.flatMap((r) => r.jobs.flatMap((j) => j.steps.filter((s) => s.conclusion === 'failure')
  .map((s) => ({ run: r.name, job: j.name, step: s.name, lines: j.unread === undefined ? stepLog(j.log ?? '', s) : [`(log not read: ${j.unread})`] }))));
const MAIN_RED = 'Main red at';
// A red fix's run takes the critical flow (cedarloom#1815): its pull request then merges past the owner's paths, the check definitions aside.
const RED_RISK = 'critical' as const;
// The owner issue of a red default branch: one per red commit, as a new red commit is a new break. state: paused, no fix flow run can
// start (none, why), an open pull request adopted as the fix (adopted), or its fix flow run's branch, with its pull request or, once
// it ended without one, its end: a build worker that found no cause in the code gives that cause as rerun, with the runs the watcher reran.
type RedState = { paused: true } | { none: string } | { adopted: number } | { branch: string; pr?: number; end?: { reason: string; rerun?: { cause: string; reran: string[] } } };
function redText(repo: string, oid: string, state: RedState) {
  const { needsHuman } = labelsOf(repo);
  const rules = `is critical work: it merges once green and past the review of the critical gates, by the usual rules, unless a merge check of its \`needsHuman\` level holds it: then it gets \`${needsHuman}\` and you merge it`;
  let what: string;
  if ('paused' in state) what = 'The repository is paused (`watch.paused`), so no fix flow run starts: fix it yourself.';
  else if ('none' in state) what = `No fix flow run can start (${state.none}): fix it yourself.`;
  else if ('adopted' in state) what = `The watcher adopted #${state.adopted} as the fix, so no fix flow run starts. It passes the red hold and merges by the usual rules, unless a merge check of its \`needsHuman\` level holds it or it has \`${needsHuman}\`. If it fails a check or closes, a fix flow run starts.`;
  else if (state.end?.rerun) {
    const { cause, reran } = state.end.rerun;
    const rerun = reran.length ? `The watcher reran ${reran.join(', ')} once. If the commit stays red after it, fix it yourself.` : 'The watcher did not rerun them all: the commit was no longer the newest, GitHub refused a rerun, the runs could not be read, or each was rerun before (its log says which). Fix it yourself.';
    what = `The CedarLoom fix flow run on the branch \`${state.branch}\` found no cause in the code and ended without a pull request, and no other starts for this commit. ${rerun}\n\nThe cause its build worker gave:\n\n${quote(cause)}`;
  } else if (state.end) what = `The CedarLoom fix flow run on the branch \`${state.branch}\` ended without a pull request, and no other starts for this commit. While it stays red, fix it yourself.\n\n${state.end.reason}`;
  else if (state.pr !== undefined) what = `The CedarLoom fix flow run opened #${state.pr}, which ${rules}.`;
  else what = `A CedarLoom fix flow run works on the branch \`${state.branch}\` once it has room. Its pull request ${rules}.`;
  return {
    title: `${MAIN_RED} ${oid.slice(0, 7)}`,
    body: `The newest commit of the default branch, ${repositoryOf(repo).webUrl(repo, { kind: 'commit', sha: oid })}, has a failed check: ${repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: oid })}\n\nWhile it is red, the CedarLoom watcher merges no other pull request into it. ${what}`,
  };
}
const GREEN_AGAIN = 'The default branch is green again at';
// Once the default branch is green at oid, the watcher's own open owner issues of red commits (redText) close, naming oid. The owner
// shares the watcher's login, so only the agent line of the body marks the watcher's: an owner's issue of that title stays open.
export function closeRed(repo: string, at: string, oid: string) {
  const listed = trackerOf(repo).list(repo, { state: 'open', search: `in:title "${MAIN_RED}" author:@me`, limit: 100 });
  const mine = listed.filter((i) => new RegExp(`^${MAIN_RED} [0-9a-f]{7}$`).test(i.title) && byAgent(i.body));
  for (const i of mine) trackerOf(repo).close(repo, i.number, { comment: agentPost(`${GREEN_AGAIN} ${repositoryOf(repo).webUrl(repo, { kind: 'commit', sha: oid })}`) });
  if (mine.length) log(`${at}: green at ${oid.slice(0, 7)}, owner issues closed: ${mine.map((i) => `#${i.number}`).join(', ')}`);
}
// Whether the watcher closed issue n as green (closeRed), its last comment: the same commit red again reopens it, as no owner closed it.
const closedGreen = (repo: string, n: number) => {
  const last = trackerOf(repo).lastComment(repo, n);
  return byAgent(last) && last.startsWith(GREEN_AGAIN);
};
// The repository's entry in red: its default branch's red commit, from its newest commit head. It stays while that commit is pending
// again (a rerun runs), so its fix mark holds, and goes once the commit is green or another is newest. A new red commit starts a new entry.
export const markRed = (red: Memory['red'], repo: string, head: DefaultHead | null) => {
  const k = repo.toLowerCase();
  if (head && isRed(head)) { if (red.get(k)?.oid !== head.oid) red.set(k, { oid: head.oid, since: Date.now() }); }
  else if (head?.state !== 'PENDING' || red.get(k)?.oid !== head.oid) red.delete(k);
};
// Whether pr's head holds the red commit oid of repo (is ahead of it), cached per head in the repository's red mark of poll; null
// where the comparison failed, which a rate limit throws.
export function holdsRed(repo: string, oid: string, pr: Pr, poll: Poll): boolean | null {
  if (!COMMIT.test(pr.headRefOid) || pr.headRefOid === oid) return false;
  const mark = poll.red.get(repo.toLowerCase());
  const cached = mark?.oid === oid ? mark.contains?.get(pr.headRefOid) : undefined;
  if (cached !== undefined) return cached;
  try {
    const has = repositoryOf(repo).compareStatus(repo, oid, pr.headRefOid, true) === 'ahead';
    if (mark?.oid === oid) (mark.contains ??= new Map()).set(pr.headRefOid, has);
    return has;
  } catch (e) {
    if (budget.paused()) throw e;
    note(poll, `${repo}#${pr.number} compare`, `not compared with ${oid.slice(0, 7)}: ${message(e)}`);
    return null;
  }
}
// The fix of repo's default branch base, red at oid (its entry in poll.red). Runs that failed outside the code only are rerun once:
// the runs are read until that is decided, and a rerun still running decides whether the commit stays red. Then the owner issue,
// written again only when its text changes: while the repository is paused, it is all; when an open pull request already fixes oid
// (adoptRed), the watcher adopts it as the fix instead of starting a worker, and drops it again if it fails a check or closes; a
// pull request whose head could not be compared with oid defers the fix to the next poll and keeps the adopted one for it; when
// no build candidate can run a worker, the owner issue is all. Else one fix flow run on cedarloom/red-<sha> from base, of the template
// flow.select picks at class critical, on the red task (redTask), once the fix of an earlier red commit has ended and its pull request
// is closed, queued first in the start order (startAll); a fix without room holds every start after it (admitted). fixes: the
// repository's red fix runs, oldest first, each with the commit it fixes. Returns the number of the pull request adopted as the fix in this poll, which alone passes the red hold, or null.
export function fixRed(repo: string, base: string, oid: string, clone: () => string, cfg: Config, paused: boolean, prs: Pr[], owners: string[], providers: readonly ReleaseProvider[], fixes: RedFix[], poll: Poll, hooks: FlowHooks): number | null {
  const build = cfg.models.build;
  const at = `${repo} ${base}`;
  const red = `red at ${oid.slice(0, 7)}, merges held`;
  const mark = poll.red.get(repo.toLowerCase()) ?? { oid };
  if (!mark.checked) {
    let reran: WorkflowRun[] = [];
    let rerunning = false;
    try {
      const newest = newestRuns(repo, oid);
      rerunning = newest.some((r) => r.attempt > 1 && r.status !== 'completed');
      if (!rerunning) reran = rerunAll(repo, infraReruns(rerunLogs(repo, failedRuns(repo, newest))), poll, at);
    } catch (e) { note(poll, `${at} runs`, `not read: ${message(e)}`, 'warn'); }
    if (rerunning) { noteHeld(poll, at, `${red}, a rerun runs`, 'merges'); return null; }
    if (reran.length) { log(`${at}: ${red}, reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')}: the runs failed outside the code`, 'info', 'merges'); return null; }
    mark.checked = true;
  }
  const issue = (state: RedState) => {
    const text = redText(repo, oid, state);
    if (mark.issue === undefined || mark.body !== text.body) { mark.issue = ownerIssue(repo, text, (n) => closedGreen(repo, n), mark.issue, 'red default branch'); mark.body = text.body; }
    return mark.issue;
  };
  if (paused) {
    delete mark.adopted;
    noteHeld(poll, at, `${red}, no fix: ${PAUSED}, owner issue #${issue({ paused: true })}`, 'merges');
    return null;
  }
  // Whether a pull request's head was not compared with oid in this poll: not known to contain it, nor known not to.
  let unknown = false;
  const contains = (pr: Pr) => {
    const has = holdsRed(repo, oid, pr, poll);
    if (has === null) unknown = true;
    return has === true;
  };
  const github = namesOf(repo).repository === 'github';
  const adoptOf = (appBot: string | null) => adoptRed(prs, { base, providers, self: poll.self ?? '', appBot, codeOwners: owners, ...(mark.adopted === undefined ? {} : { current: mark.adopted }), contains, own: (pr) => own(repo, pr.checks) });
  const adopted = adoptOf(github ? poll.appBot ?? null : null);
  if (adopted) {
    mark.adopted = adopted.number;
    noteHeld(poll, at, `${red}, adopted #${adopted.number} as the fix, owner issue #${issue({ adopted: adopted.number })}`, 'merges');
    return adopted.number;
  }
  // While the App bot login is unread, a bot's pull request the App's login would adopt may be the App's fix: the fix waits for it.
  if (github && poll.appBot === undefined && [...new Set(prs.map((pr) => authorLogin(pr.author?.login)))].some((login) => login.endsWith('[bot]') && adoptOf(login))) {
    noteHeld(poll, at, `${red}, the fix waits: a bot's pull request may be the fix, and the GitHub App bot login was not read this poll`, 'merges', 'warn');
    return null;
  }
  if (unknown) {
    noteHeld(poll, at, `${red}, the fix waits: a pull request's head was not compared with ${oid.slice(0, 7)}`, 'merges', 'warn');
    return null;
  }
  delete mark.adopted;
  if (!nonColabCandidates(build.candidates).some((c) => runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))) {
    const none = `models.build names no candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has no refusal that holds`;
    noteHeld(poll, at, `${red}, no fix: ${none}, owner issue #${issue({ none })}`, 'merges');
    return null;
  }
  const before = fixes.find(({ run, red: fixed }) => fixed.oid !== oid && (run.status === 'open' || (run.pr !== null && prs.some((pr) => pr.number === run.pr))));
  if (before) {
    noteHeld(poll, at, `${red}, the fix waits for the fix of ${before.red.oid.slice(0, 7)}${before.run.pr === null ? `, flow run ${before.run.runId}` : `, #${before.run.pr}`}`, 'merges');
    return null;
  }
  const branch = `cedarloom/red-${oid.slice(0, 7)}`;
  // The issue first: the brief names it, so the fix's pull request closes it.
  const n = issue({ branch });
  queue(poll, { repo, work: 'red', at, number: n, title: `${base} red at ${oid.slice(0, 7)}` }, (hold) => {
    const room = admitted(poll, { build, fix: true });
    if (!room.fits) {
      poll.redWaits.add(repo.toLowerCase());
      return hold(`${red}, the fix waits: ${room.line}`);
    }
    // A scope's limit holds this fix alone: it skips maxOpenPullRequests but takes a worker.
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`${red}, the fix waits: ${limit}`);
    try {
      let picked: Selected;
      try { picked = pickTemplate(cfg.flow, { risk: RED_RISK, repo, paths: [], labels: [] }, pickAt(clone(), base, repo)); } catch (e) {
        if (e instanceof FlowValidationError) return hold(`${red}, the fix waits: ${e.message}`);
        throw e;
      }
      const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: null, red: { oid, issue: n }, body: redTask({ repo, base, oid, checks: repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: oid }) }), risk: RED_RISK, labels: [], taskKeys: [key(repo, n)], template: picked.template, step: picked.step, sandbox: poll.cfg.sandbox, files: [], config: cfg }, hooks);
      // A run whose start was not recorded ended at once: the next poll starts the fix again.
      const run = reduceRun(runId, readJournal(runId).events);
      if (run.status === 'ended') return hold(`${red}, fix not started: flow run ${runId} ended ${run.outcome ?? ''} at its start: ${run.reason ?? ''}`, null);
      // The run holds its build's slot from its start (holdRunSlots), as an issue's run does: later starts of this poll count it.
      poll.running.add(branchKey(repo, branch));
      poll.runFiles.set(branchKey(repo, branch), []);
      mark.fixed = true;
      noteHeld(poll, at, `${red}, fix flow run ${runId} of ${picked.template} started on ${branch}, owner issue #${n}`, 'merges');
    } catch (e) { hold(`${red}, fix not started: ${message(e)}`); }
  });
  return null;
}
// A red fix's flow run and the commit it fixes with its owner issue (flow-runner.mts redOf).
export type RedFix = { run: RunState; red: { oid: string; issue: number } };
// The newest commit of repo's default branch, or null for a repository with no commits.
const newestOid = (repo: string) => repositoryOf(repo).defaultBranchHead(repo);
// The end of a red fix's flow run (fixRed), red its start's commit and owner issue (flow-runner.mts redOf): the owner issue links its
// pull request, which the poll merges past the red hold; without one, it says how the run ended. Where the run's build worker found no
// cause in the code and asked for a rerun (RERUN_ASKED), the commit's failed runs still on their first attempt are rerun, so none runs a
// second time, while the commit is still the newest of the default branch, read now: a newer commit's runs may have deployed. The owner
// issue says so and stays for a commit still red after it; the green commit closes it (closeRed). A failed write throws.
export function redRunEnded(state: RunState, { oid, issue }: { oid: string; issue: number }) {
  const repo = state.repo ?? '', at = `${repo} red at ${oid.slice(0, 7)}`;
  const cause = state.pr === null ? state.steps.findLast((x) => x.reason?.startsWith(RERUN_ASKED))?.reason?.slice(RERUN_ASKED.length) || null : null;
  let reran: string[] = [];
  if (cause) {
    const seen = { seen: new Map() };
    try {
      const runs = newestOid(repo) === oid ? failedRuns(repo, newestRuns(repo, oid)).filter((r) => r.attempt === 1) : null;
      if (runs === null) log(`${at}: rerun not run: the default branch has a newer commit`, 'warn');
      else if (!runs.length) log(`${at}: rerun not run: no failed run is on its first attempt`, 'warn');
      else reran = rerunAll(repo, runs, seen, at).map((r) => `${r.name} (${r.id})`);
    } catch (e) { log(`${at}: runs not read: ${message(e)}`, 'warn'); }
  }
  const end = { reason: `Flow run ${state.runId} of ${state.template} ended ${state.outcome}; \`cedarloom run show ${state.runId}\` says why.`, ...(cause ? { rerun: { cause, reran } } : {}) };
  ownerIssue(repo, redText(repo, oid, { branch: state.branch ?? '', ...(state.pr === null ? { end } : { pr: state.pr }) }), false, issue, 'red default branch');
}
// The events of default-branch runs that never turn its head red (scheduled and deploy runs); a red push run is a red default branch.
// A release run's branch is its tag, so the read by branch never lists one.
const OFF_HEAD = ['schedule', 'workflow_dispatch', 'repository_dispatch', 'deployment'];
// A failed run of these conclusions gets the owner issue; a cancelled or skipped one changes nothing.
const RUN_FAILED = ['failure', 'timed_out', 'startup_failure'];
const WORKFLOW_FAILED = 'Workflow failed';
const QUOTED_STEPS = 5;
// The owner issue of run, a failed run of OFF_HEAD, quoting the last log lines of its first failed steps (logs), each fenced.
function workflowText(run: CiRun, logs: StepLog[]) {
  const more = logs.length - QUOTED_STEPS;
  return {
    title: `${WORKFLOW_FAILED}: ${run.path}`,
    body: [
      `The newest ${run.event} run of \`${run.path}\` on the default branch failed (${run.conclusion}): ${run.url}`,
      '',
      'No push runs it, so the default branch stays green. The CedarLoom watcher updates this issue on each newer failed run and closes it once one passes.',
      ...(logs.length ? logs.slice(0, QUOTED_STEPS).flatMap((l) => ['', `${l.job} / ${l.step}, the last lines:`, '', fenced(l.lines.join('\n').slice(-4000))]) : ['', 'No step failed with a log: the run page shows the cause.']),
      ...(more > 0 ? ['', `${more} more failed steps: the run page shows them.`] : []),
    ].join('\n'),
  };
}
// The newest OFF_HEAD run of each active workflow on repo's default branch base (a deleted or disabled one never passes again): a failed one opens or updates the workflow's one owner issue,
// found by its title among the watcher's issues and reopened once closed, unless it already quotes that run (an issue the owner closed
// on it stays closed); a passing one closes it.
// shortcut: the newest 100 completed runs on base only; page further once other runs push a workflow's newest out of them between polls.
export function pollWorkflows(repo: string, base: string, poll: Poll) {
  const newest = new Map<number, CiRun>();
  for (const r of repositoryOf(repo).completedRuns(repo, base)) {
    if (OFF_HEAD.includes(r.event) && (newest.get(r.workflowId)?.createdAt ?? '') < r.createdAt) newest.set(r.workflowId, r);
  }
  if (!newest.size) return;
  // shortcut: the first 100 workflows only (one conditional page); page further once a watched repository has more.
  const active = new Set(repositoryOf(repo).activeWorkflows(repo));
  for (const id of newest.keys()) if (!active.has(id)) newest.delete(id);
  if (!newest.size) return;
  const listed = trackerOf(repo).list(repo, { state: 'all', search: `in:title "${WORKFLOW_FAILED}" author:@me`, limit: 100 });
  for (const run of newest.values()) {
    const at = `${repo} ${run.path}`;
    const found = listed.find((i) => i.title === `${WORKFLOW_FAILED}: ${run.path}`);
    if (run.conclusion === 'success' && found?.state === 'OPEN') {
      trackerOf(repo).close(repo, found.number, { comment: agentPost(`The newest ${run.event} run passed: ${run.url}`) });
      note(poll, at, `passed, owner issue #${found.number} closed`);
    } else if (RUN_FAILED.includes(run.conclusion ?? '') && !found?.body.includes(run.url)) {
      note(poll, at, `failed, owner issue #${ownerIssue(repo, workflowText(run, failedLogs(withLogs(repo, failedRuns(repo, [run])))), true, found?.number)}`);
    }
  }
}
