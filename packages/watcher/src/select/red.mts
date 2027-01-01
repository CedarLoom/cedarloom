// A red default branch: its failed runs and their logs, the fix that repairs it (an adopted pull request or a flow run), the note that
// says so and, once the fix is used up, the owner's step; and the owner issues of failed scheduled and deploy runs (pollWorkflows).
import type { Selected } from '@cedarloom/config/flow-select';
import { inActiveHours, triggerState } from '@cedarloom/config/triggers';
import { FlowValidationError } from '@cedarloom/config/flow';
import { checkKey, redChecks } from '@cedarloom/config/merge';
import type { Check, CiRun } from '@cedarloom/contracts/tracker';
import { readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { runs } from '@cedarloom/hosts/registry';
import { authorLogin } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { branchKey, COMMIT, type Config, log, type Memory, message, namesOf, note, noteHeld, notes, own, type Poll, repositoryOf, rerunRecorded, rerunRefused, rerunsOf, trackerOf } from '../common.mts';
import { hostPause } from '../host-pause.mts';
import { closeCompleted } from '../not-closed.mts';
import { ownerIssue } from '../ends.mts';
import { fenced } from '../merge/comments.mts';
import { hostedCandidates } from '../model-servers.mts';
import type { Pr } from '../records/pull-request.mts';
import { keptAt } from '../runs/end.mts';
import { type FlowHooks, RERUN_ASKED } from '../runs/facts.mts';
import { pickAt, pickFlow } from '../runs/plan.mts';
import { startFlowRun } from '../runs/start.mts';
import { admitted, queue, scopeHeld } from '../starts.mts';
import { limited, refusal } from '../starts/lost-runner.mts';
import { checkText, type CheckText, failedStep, infraReruns, NOT_PASSED, stepLog, type StepLog, type WorkflowRun } from '../starts/failed-runs.mts';
import { adoptRed, type DefaultHead, isRed, redTask } from '../watch.mts';

// The CI runs of head that repo's own pushes and pull requests started, the newest of each workflow and event.
export function newestRuns(repo: string, head: string): CiRun[] {
  const newest = new Map<string, CiRun>();
  for (const r of repositoryOf(repo).headRuns(repo, head)) {
    if (!sameRepo(r.headRepository, repo)) continue;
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
// red: the commit of the default branch the runs are of. Each rerun of one is recorded first, so one whose record would be lost never
// runs; one the host is known to have refused, or turned down for its rate limit, does not count.
export function rerunAll(repo: string, runs: WorkflowRun[], poll: Pick<Memory, 'seen'>, at: string, red?: string): WorkflowRun[] {
  for (const r of runs) {
    if (red !== undefined) rerunRecorded(repo, null, red, r.id);
    try { repositoryOf(repo).rerunFailed(repo, r.id); } catch (e) {
      if (red !== undefined && (refusal(e) || limited(e) || hostPause(repo))) rerunRefused(repo, null, red);
      note(poll, `${at} rerun`, `refused: ${message(e)}`, 'warn');
      return [];
    }
  }
  return runs;
}
// runs of the default branch's commit oid, with each the watcher started again past its first attempt, as Forgejo gives every run attempt 1.
// A record that cannot be read throws, so nothing runs again.
function counted(repo: string, oid: string, runs: CiRun[]): CiRun[] {
  const again = new Set(rerunsOf(repo, null, oid).flatMap((r) => (r.refused ? [] : [r.run])));
  return runs.map((r) => (again.has(r.id) ? { ...r, attempt: Math.max(r.attempt, 2) } : r));
}
// The last lines of each failed step of runs (withLogs); a log that was not read gives why as its line. A job that started once
// every other failed job of its run had ended gives one line in all, as a job that only reports them does (a required gate job), but
// keeps its log where none of them has a failed step to quote.
export const failedLogs = (runs: WorkflowRun[]): StepLog[] => runs.flatMap((r) => r.jobs.flatMap((j) => {
  const steps = j.steps.filter((s) => s.conclusion === 'failure');
  const others = r.jobs.filter((o) => o !== j && (o.conclusion === 'failure' || failedStep(o)));
  const reports = others.some(failedStep) && others.every((o) => Date.parse(j.startedAt ?? '') >= Date.parse(o.completedAt ?? ''));
  return (reports ? steps.slice(0, 1) : steps).map((s) => ({ run: r.name, job: j.name, step: s.name,
    lines: reports ? ['(not quoted: it started after the other failed jobs of its run had ended, as a job that only reports them does)']
      : j.unread === undefined ? stepLog(j.log ?? '', s) : [`(log not read: ${j.unread})`] }));
}));
// What the failed checks of commit sha that no CI run reports say, of those counts takes; none, with a note, where they cannot be read.
export function checkTexts(repo: string, sha: string, counts: (c: Check) => boolean, poll: Pick<Memory, 'seen'>, at: string): CheckText[] {
  try { return redChecks(repositoryOf(repo).checkDetails(repo, sha)).filter(counts).map(checkText); } catch (e) {
    note(poll, `${at} checks`, `what they say not read: ${message(e)}`, 'warn');
    return [];
  }
}
// The class a red fix's run starts at; a sensitive file it changes raises it to critical (runs/step-ends.mts escalate).
const RED_RISK = 'high' as const;
// The trigger that starts a red fix's run (flow.triggers).
const RED_TRIGGER = 'red-main';
// The polls that try to read a red commit's runs before its fix starts without them: a login that may not read runs never reads them.
const RUN_READS = 3;
// A failed check (checkKey: `run\n<name>\n<workflow>`, or `status\n<name>` for a commit status) as the owner knows it.
const checkName = (k: string) => { const [kind, name, workflow] = k.split('\n'); return kind === 'run' && workflow ? `${workflow} / ${name}` : name ?? k; };
const SHOWN_CHECKS = 3;
// What every note of a red default branch starts with: its red commit, its failed checks (none named where they were not read) and
// that its merges are held.
export function redLine(oid: string, failed: string[] | null | undefined): string {
  const names = (failed ?? []).map(checkName);
  const shown = names.length > SHOWN_CHECKS ? [...names.slice(0, SHOWN_CHECKS), `${names.length - SHOWN_CHECKS} more`] : names;
  return `red at ${oid.slice(0, 7)}${shown.length ? ` (${shown.join(', ')})` : ''}, merges held`;
}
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
    if (hostPause(repo)) throw e;
    note(poll, `${repo}#${pr.number} compare`, `not compared with ${oid.slice(0, 7)}: ${message(e)}`);
    return null;
  }
}
// The owner's one step for the red default branch base of repo where no run repairs it: the note of `<repo> <base> red fix`, held for the owner
// (cedarloom todo, attention) until it ends.
const ownerStepOf = (repo: string, base: string, poll: Poll) => {
  const at = `${repo} ${base} red fix`;
  return {
    say: (oid: string, failed: string[] | null | undefined, why: string) => note(poll, at, `${redLine(oid, failed).replace(', merges held', '')}: ${why}. Fix it yourself: ${repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: oid })}`, 'warn', 'owner'),
    end: () => { if (notes.get(at.toLowerCase())?.hold === 'owner') note(poll, at, 'no fix of yours is asked for now'); },
  };
};
// The fix of repo's default branch base, red at oid (its entry in poll.red) with the failed checks failed. While the repository is in work mode
// off, only the note of the red branch (redLine), which says so. Runs that failed outside the
// code only are rerun once: the runs are read until that is decided, on RUN_READS polls at most where the read fails, and
// a rerun still running decides whether the commit stays red.
// Then the note of the red branch (redLine), which says what the watcher does: when an open
// pull request already fixes oid (adoptRed), it adopts it as the fix instead of starting a worker, and drops it again if it fails a
// check or closes; a pull request whose head could not be compared with oid defers the fix to the next poll and keeps the adopted one
// for it; while the trigger red-main is off, nothing but the owner's step (ownerStepOf), and outside its activeHours it waits; when no
// build candidate can run a worker, nothing. Else one fix flow run on cedarloom/red-<sha> from base, of the template
// the trigger's flow, flow.select or flow.default gives (pickFlow) at RED_RISK, on the red task (redTask), once the fix of an earlier red commit has ended and its pull request
// is closed, queued first in the start order (startAll); a fix without room holds every start after it (admitted). fixes: the
// repository's red fix runs, oldest first, each with the commit it fixes. Returns the number of the pull request adopted as the fix in this poll, which alone passes the red hold, or null.
export function fixRed(repo: string, base: string, oid: string, failed: string[] | null | undefined, clone: () => string, cfg: Config, wholeHeld: string | null, prs: Pr[], owners: string[], fixes: RedFix[], poll: Poll, hooks: FlowHooks): number | null {
  const at = `${repo} ${base}`;
  const step = ownerStepOf(repo, base, poll);
  const red = redLine(oid, failed);
  const mark = poll.red.get(repo.toLowerCase()) ?? { oid };
  if (wholeHeld !== null) {
    delete mark.adopted;
    step.end();
    noteHeld(poll, at, `${red}, no fix: ${wholeHeld}`, 'merges');
    return null;
  }
  if (!mark.checked) {
    // The step may still name an earlier red commit.
    step.end();
    let reran: WorkflowRun[] = [];
    let rerunning = false;
    try {
      const runsAgain = (runs: CiRun[]) => runs.some((r) => r.attempt > 1 && r.status !== 'completed');
      let newest = newestRuns(repo, oid);
      // By the host's count first, which holds the fix also while the watcher's own cannot be read.
      rerunning = runsAgain(newest);
      if (!rerunning) rerunning = runsAgain(newest = counted(repo, oid, newest));
      if (!rerunning) reran = rerunAll(repo, infraReruns(rerunLogs(repo, failedRuns(repo, newest))), poll, at, oid);
    } catch (e) {
      note(poll, `${at} runs`, `not read: ${message(e)}`, 'warn');
      // A read that a rate limit stopped does not count.
      if (hostPause(repo) || (mark.unread = (mark.unread ?? 0) + 1) < RUN_READS) {
        noteHeld(poll, at, `${red}, the fix waits: the commit's runs were not read, tried again next poll`, 'merges', 'warn');
        return null;
      }
    }
    if (rerunning) { noteHeld(poll, at, `${red}, a rerun runs`, 'merges'); return null; }
    if (reran.length) { log(`${at}: ${red}, reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')}: the runs failed outside the code`, 'info', 'merges'); return null; }
    mark.checked = true;
  }
  // Whether a pull request's head was not compared with oid in this poll: not known to contain it, nor known not to.
  let unknown = false;
  const contains = (pr: Pr) => {
    const has = holdsRed(repo, oid, pr, poll);
    if (has === null) unknown = true;
    return has === true;
  };
  const github = namesOf(repo).repository === 'github';
  const adoptOf = (appBot: string | null) => adoptRed(prs, { base, self: poll.self ?? '', appBot, codeOwners: owners, ...(mark.adopted === undefined ? {} : { current: mark.adopted }), contains, own: (pr) => own(repo, pr.checks) });
  const adopted = adoptOf(github ? poll.appBot ?? null : null);
  if (adopted) {
    mark.adopted = adopted.number;
    step.end();
    noteHeld(poll, at, `${red}, adopted #${adopted.number} as the fix`, 'merges');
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
  return startFix({ repo, base, at, line: red, branch: `cedarloom/red-${oid.slice(0, 7)}`, title: `${base} red at ${oid.slice(0, 7)}`, red: { oid, checks: () => checkTexts(repo, oid, (c) => !failed || failed.includes(checkKey(c)), poll, at) }, body: () => redTask({ repo, base, oid, checks: repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: oid }) }), off: (why) => step.say(oid, failed, why), on: step.end, started: () => { mark.fixed = true; },
    before: () => {
      const before = fixes.find(({ run, red: fixed }) => fixed.oid !== oid && (run.status === 'open' || (run.pr !== null && prs.some((pr) => pr.number === run.pr))));
      return before ? `the fix waits for the fix of ${before.red.oid.slice(0, 7)}${before.run.pr === null ? `, flow run ${before.run.runId}` : `, #${before.run.pr}`}` : null;
    } }, clone, cfg, poll, hooks);
}
// One fix flow run of repo on branch from base, for a red default branch (red, its commit and what its failed checks outside the CI runs say) or a fault of its merge queue (poll/queue-faults.mts):
// line and what comes of it are the note of at; body gives its task and title its row in the start order; off tells the owner that the
// switch holds it, on that it does not; before gives an earlier fix it waits for; started runs once it started.
export type Fix = { repo: string; base: string; at: string; line: string; branch: string; title: string; red?: { oid: string; checks: () => CheckText[] }; body: () => string; off: (why: string) => void; on: () => void; before?: () => string | null; started?: () => void };
export function startFix({ repo, base, at, line, branch, title, red, body, off, on: isOn, before, started }: Fix, clone: () => string, cfg: Config, poll: Poll, hooks: FlowHooks): null {
  const build = cfg.models.levels?.build[RED_RISK] ?? cfg.models.build;
  // The switch stops the fix run alone: the hold, the rerun and the adoption before it go on, as nothing else repairs the branch.
  const { on, onLayer } = triggerState(cfg, RED_TRIGGER);
  if (!on) {
    const why = `the trigger ${RED_TRIGGER} is off (${onLayer})`;
    noteHeld(poll, at, `${line}, no fix: ${why}`, 'merges');
    off(`${why}, so no fix run starts`);
    return null;
  }
  isOn();
  const spec = cfg.flow.triggers[RED_TRIGGER]!;
  if (!inActiveHours(spec, new Date())) {
    noteHeld(poll, at, `${line}, the fix waits: outside activeHours ${spec.activeHours} of the trigger ${RED_TRIGGER}`, 'merges');
    return null;
  }
  if (!hostedCandidates(build.candidates, poll.cfg.modelServers).some((c) => runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))) {
    const none = `models.build names no candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has no refusal that holds`;
    noteHeld(poll, at, `${line}, no fix: ${none}`, 'merges');
    return null;
  }
  const waits = before?.();
  if (waits) {
    noteHeld(poll, at, `${line}, ${waits}`, 'merges');
    return null;
  }
  queue(poll, { repo, work: 'red', at, title }, (hold) => {
    const room = admitted(poll, { build, risk: RED_RISK, fix: true });
    if (!room.fits) {
      if (red) poll.redWaits.add(repo.toLowerCase());
      return hold(`${line}, the fix waits: ${room.line}`);
    }
    // A scope's limit holds this fix alone: it skips maxOpenPullRequests but takes a worker.
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`${line}, the fix waits: ${limit}`);
    try {
      let picked: Selected;
      try { picked = pickFlow(cfg, RED_TRIGGER, { risk: RED_RISK, repo, paths: [], labels: [] }, pickAt(clone(), base, repo)); } catch (e) {
        if (e instanceof FlowValidationError) return hold(`${line}, the fix waits: ${e.message}`);
        throw e;
      }
      const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: null, ...(red ? { red: { oid: red.oid, checks: red.checks() } } : {}), body: body(), risk: RED_RISK, labels: [], taskKeys: [], template: picked.template, step: picked.step, sandbox: poll.cfg.sandbox, files: [], config: cfg }, hooks);
      // A run whose start was not recorded ended at once: the next poll starts the fix again.
      const run = reduceRun(runId, readJournal(runId).events);
      if (run.status === 'ended') return hold(`${line}, fix not started: flow run ${runId} ended ${run.outcome ?? ''} at its start: ${run.reason ?? ''}`, null);
      // The run holds its build's slot from its start (holdRunSlots), as an issue's run does: later starts of this poll count it.
      poll.running.add(branchKey(repo, branch));
      poll.runFiles.set(branchKey(repo, branch), []);
      started?.();
      noteHeld(poll, at, `${line}, fix flow run ${runId} of ${picked.template} started on ${branch}`, 'merges');
    } catch (e) { hold(`${line}, fix not started: ${message(e)}`); }
  });
  return null;
}
// A red fix's flow run and the commit it fixes (runs/facts.mts redOf).
export type RedFix = { run: RunState; red: { oid: string } };
// The newest commit of repo's default branch, or null for a repository with no commits.
const newestOid = (repo: string) => repositoryOf(repo).defaultBranchHead(repo);
// The cause outside the code that state's build worker gave when it asked for a rerun (RERUN_ASKED), else null; none once the run opened a pull request.
export const causeOf = (state: RunState) => (state.pr === null ? state.steps.findLast((x) => x.reason?.startsWith(RERUN_ASKED))?.reason?.slice(RERUN_ASKED.length) || null : null);
// The end of a red fix's flow run (fixRed), red its start's commit (runs/facts.mts redOf). Where the run's build worker found no cause
// in the code and asked for a rerun, the commit's failed runs still on their first attempt are rerun, so none runs a second time, while
// the commit is still the newest of the default branch, read now: a newer commit's runs may have deployed. A commit still red after it
// is the owner's (redRun).
export function redRunEnded(state: RunState, { oid }: { oid: string }) {
  const repo = state.repo ?? '', at = `${repo} red at ${oid.slice(0, 7)}`;
  const cause = causeOf(state);
  if (!cause) return;
  const seen = { seen: new Map() };
  try {
    const runs = newestOid(repo) === oid ? failedRuns(repo, counted(repo, oid, newestRuns(repo, oid))).filter((r) => r.attempt === 1) : null;
    if (runs === null) log(`${at}: rerun not run: the default branch has a newer commit`, 'warn');
    else if (!runs.length) log(`${at}: rerun not run: no failed run is on its first attempt`, 'warn');
    else {
      const reran = rerunAll(repo, runs, seen, at, oid);
      if (reran.length) log(`${at}: flow run ${state.runId} found no cause in the code (${cause.split('\n')[0]}), reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')} once`);
    }
  } catch (e) { log(`${at}: runs not read: ${message(e)}`, 'warn'); }
}
const QUOTED_CAUSE = 300;
// The fix flow run of the default branch base's red commit once it exists: no second one starts for the commit, also after a restart. The
// note of the red branch says how the run goes. A run that ended with no pull request of it open has used up the fix: the owner's
// step (ownerStepOf) says so while the commit stays red and ends with it. head: the newest commit; fixes: the repository's red fix runs.
export function redRun(repo: string, base: string, head: DefaultHead | null, fixes: RedFix[], prs: Pr[], poll: Poll) {
  const step = ownerStepOf(repo, base, poll);
  const found = head && isRed(head) ? fixes.find(({ red }) => red.oid === head.oid) : undefined;
  if (!found || !head) return step.end();
  const { run } = found;
  const open = run.pr !== null && prs.some((pr) => pr.number === run.pr);
  const line = redLine(head.oid, head.failed);
  const state = run.status === 'open' ? 'runs' : `ended ${run.outcome ?? ''}`.trim();
  noteHeld(poll, `${repo} ${base}`, `${line}, fix flow run ${run.runId} of ${run.template} ${state} on ${run.branch ?? 'its branch'}${open ? `, pull request #${run.pr}` : ''}`, 'merges');
  if (run.status === 'open' || open) return step.end();
  const cause = causeOf(run)?.split('\n')[0]?.slice(0, QUOTED_CAUSE);
  step.say(head.oid, head.failed, `flow run ${run.runId} of ${run.template} ended ${run.outcome ?? ''} without a fix that merged, and no other starts for this commit${cause ? `; its build worker found no cause in the code: ${cause}` : ''}${keptAt(run)}`);
}
// The events of default-branch runs that never turn its head red (scheduled and deploy runs); a red push run is a red default branch.
// A release run's branch is its tag, so the read by branch never lists one.
const OFF_HEAD = ['schedule', 'workflow_dispatch', 'repository_dispatch', 'deployment'];
// A failed run of these conclusions gets the owner issue; a cancelled or skipped one changes nothing.
const RUN_FAILED = ['failure', 'timed_out', 'startup_failure'];
const WORKFLOW_FAILED = 'Workflow failed';
const QUOTED_STEPS = 5;
// The owner issue of run, a failed run of OFF_HEAD, quoting the last log lines of its first failed steps (logs), each fenced.
function workflowText(run: CiRun, logs: StepLog[], noJobs: boolean) {
  const more = logs.length - QUOTED_STEPS;
  return {
    title: `${WORKFLOW_FAILED}: ${run.path}`,
    body: [
      `The newest ${run.event} run of \`${run.path}\` on the default branch failed (${run.conclusion}): ${run.url}`,
      '',
      'No push runs it, so the default branch stays green. The CedarLoom watcher updates this issue on each newer failed run and closes it once one passes.',
      ...(logs.length ? logs.slice(0, QUOTED_STEPS).flatMap((l) => ['', `${l.job} / ${l.step}, the last lines:`, '', fenced(l.lines.join('\n').slice(-4000))]) : ['', `${noJobs ? 'No job of the run can be read, so no log is quoted here. ' : ''}The run page shows the cause.`]),
      ...(more > 0 ? ['', `${more} more failed steps: the run page shows them.`] : []),
    ].join('\n'),
  };
}
// The newest OFF_HEAD run of each active workflow on repo's default branch base, by the workflow's id, and the watcher's issues of failed
// workflows, read only where there is such a run.
// shortcut: the newest 100 completed runs on base only; page further once other runs push a workflow's newest out of them between polls.
export function workflowReads(repo: string, base: string) {
  const newest = new Map<number, CiRun>();
  for (const r of repositoryOf(repo).completedRuns(repo, base)) {
    if (OFF_HEAD.includes(r.event) && (newest.get(r.workflowId)?.createdAt ?? '') < r.createdAt) newest.set(r.workflowId, r);
  }
  // shortcut: the first 100 workflows only (one conditional page); page further once a watched repository has more.
  const active = new Set(newest.size ? repositoryOf(repo).activeWorkflows(repo) : []);
  for (const id of newest.keys()) if (!active.has(id)) newest.delete(id);
  return { newest, listed: newest.size ? trackerOf(repo).list(repo, { state: 'all', search: `in:title "${WORKFLOW_FAILED}" author:@me`, limit: 100 }) : [] };
}
// The newest OFF_HEAD run of each active workflow on repo's default branch base (a deleted or disabled one never passes again; Forgejo names no disabled one, so it counts there): a failed one opens or updates the workflow's one owner issue,
// found by its title among the watcher's issues and reopened once closed, unless it already quotes that run (an issue the owner closed
// on it stays closed); a passing one closes it.
export function pollWorkflows(repo: string, base: string, poll: Poll) {
  const { newest, listed } = workflowReads(repo, base);
  for (const run of newest.values()) {
    const at = `${repo} ${run.path}`;
    const found = listed.find((i) => i.title === `${WORKFLOW_FAILED}: ${run.path}`);
    if (run.conclusion === 'success' && found?.state === 'OPEN') {
      const closed = closeCompleted(repo, found.number, `The newest ${run.event} run passed: ${run.url}`);
      note(poll, at, `passed, owner issue #${found.number} ${closed ? 'closed' : 'left to the owner to close'}`);
    } else if (RUN_FAILED.includes(run.conclusion ?? '') && !found?.body.includes(run.url)) {
      // GitLab can keep job logs from people who read its issues (public_jobs, CI_DEBUG_TRACE), so the issue there quotes none.
      const runs = namesOf(repo).repository === 'gitlab' ? null : withLogs(repo, failedRuns(repo, [run]));
      const text = workflowText(run, runs ? failedLogs(runs) : [], runs !== null && !runs[0]?.jobs.length);
      note(poll, at, `failed, owner issue #${ownerIssue(repo, text, true, found?.number)}`);
    }
  }
}
