// What the end of a flow run does to its issue, pull request, alert or trigger, and the ends still to settle.
import { answerAt, takenAt } from '@cedarloom/config/config';
import { CHAIN_GO_ON } from '@cedarloom/config/flow';
import { ANALYZE_FLOW } from '@cedarloom/config/triggers';
import { failsAt, holdsHuman, ownerCleared } from '@cedarloom/config/verdict';
import type { TerminalOutcome } from '@cedarloom/contracts/trigger-events';
import { listRuns, MAX_CHAIN_DEPTH, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { type Handled, issueText } from '../alerts.mts';
import { issueLoginAt, loginAt } from '../branch-rules.mts';
import { addLabel, ALERTS, answersOf, comment, dropLabel, edited, labelsOf, type Item, log, message, ownerLabel, readJson, repoConfig, repositoryOf, runFailed, trackerOf, UNSETTLED, writeJson } from '../common.mts';
import { defaulted, headOf, ownerAnswer, ownerIssue, recordAsk, retryOnce, toOwner } from '../ends.mts';
import { fenced, TOOK } from '../merge/comments.mts';
import { refOf } from '../queue.mts';
import { filedAnalysis, filedPlan } from '../runs.mts';
import { labelRunOf } from '../select/issue-reads.mts';
import { redRunEnded } from '../select/red.mts';
import { keptAt } from './end.mts';
import { alertsOf, CANCELLED, DRAFT_FLOWS, DRAFTS, endedInLoop, isFlowRun, issueHome, issuesOf, redOf, runDrafts } from './facts.mts';
import { staleOf, unreadyOf } from './scripts.mts';
import { unwrittenNote } from './ticket.mts';
import { triageNote } from './triage.mts';
import { pushForRetry } from './push.mts';

// The issue of a flow run, once the run ends (flow-runner.mts): it loses cl:session and the label that
// started the run, the refine or shape label for a run that label started (labelRunOf, whatever its template) and else the ready label, and goes to the
// owner unless the run ended done, merged or with proposals only. The comment names the run, whose journal says why: a reason can hold
// this machine's paths. A done builtin/maintain, builtin/backlog or builtin/analyze run, and one that ends with proposals only, first files its drafts.
// again: a later poll's settlement of an end whose tracker call failed (settleFlowRuns). It takes no retry, as the first try settled that,
// and posts no second owner comment where the first try posted it before its label failed.
export function flowEnded(state: RunState, again = false) {
  const { repo, issue } = state;
  if (repo === null) return;
  // Its drafts go to the owner as its plan issue, that of a flow other than builtin/maintain and builtin/backlog titled by the flow's id, or a
  // builtin/analyze run's as issues to plan; filed again, an item its open plan holds, or a cause an open issue names, is skipped.
  const analysis = state.template === ANALYZE_FLOW;
  if (DRAFT_FLOWS.includes(state.template) ? state.outcome === 'done' : state.outcome === 'proposals-only' && state.artifacts.some((a) => a.kind === DRAFTS)) {
    // Drafts that cannot be read are read no better on a later poll: the end settles with none filed. A filing that fails on the
    // tracker leaves the end unsettled, so a later poll files again,
    // the weekly analysis's after a day (settleFlowRuns).
    let drafts: unknown[] | null = null;
    try { drafts = runDrafts(state); } catch (e) { log(`${repo} flow run ${state.runId}: its drafts not read, so none filed: ${message(e)}`, 'warn'); }
    if (drafts !== null) try { log(`${repo} flow run ${state.runId}: ${analysis ? filedAnalysis(repo, drafts) : filedPlan(repo, state.template ?? 'flow', state.runId, drafts)}`); } catch (e) {
      log(`${repo} flow run ${state.runId}: its drafts not filed, tried again ${analysis ? 'in a day' : 'next poll'}: ${message(e)}`, 'warn');
      if (!again || analysis) try { unsettled(state.runId, false); } catch (f) { log(`${repo} flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
      return;
    }
  } else if (state.outcome === 'proposals-only') log(`${repo} flow run ${state.runId}: it left no drafts list, so no plan is filed`);
  // A link of a chain that goes on keeps its issue's claim for the next flow's run, which the poll starts (followChains).
  if (state.next.length > 0 && state.chainDepth >= MAX_CHAIN_DEPTH) log(`${repo} flow run ${state.runId}: its chain ${state.chainOf ?? ''} is ${MAX_CHAIN_DEPTH} deep, so ${state.next[0]!} does not follow`, 'warn');
  if (chainGoesOn(state)) {
    if (again) return;
    try { unsettled(state.runId, false); } catch (e) { log(`${repo} flow run ${state.runId}: its chain's next run not recorded, so none starts: ${message(e)}`, 'error'); }
    // A run a trigger started took no label: the claim holds its issue from a ready start until its next run takes it.
    try { addLabel(repo, issue!, 'issue', labelsOf(repo).session); } catch (e) { log(`${repo}#${issue!}: flow run ${state.runId}: its chain's claim not labelled: ${message(e)}`, 'warn'); }
    return;
  }
  if (issue === null && state.trigger !== null) return triggerRunEnded(state, null, again);
  if (issue === null) {
    let red: ReturnType<typeof redOf>;
    try { red = redOf(state); } catch (e) {
      // Settled on a later poll, as an end whose alert issue was not written is: it may be a red fix's or an alert fix's.
      log(`${repo} flow run ${state.runId} ended, its start not read, tried again next poll: ${message(e)}`, 'warn');
      if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${repo} flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
      return;
    }
    return red ? redEnded(state, red) : alertRunEnded(state, again);
  }
  const home = issueHome(state);
  if (state.trigger !== null) return triggerRunEnded(state, { home, issue }, again);
  try {
    // First, apart from its issue's tracker.
    const pull = leavePullRequest(state);
    let asked = pull.asked;
    const settle = () => { if (!asked) tellFailed(state, home, issue, 'issue'); unsettled(state.runId, true); pull.stop(); };
    const { ready } = labelsOf(repo), label = labelsOf(repo)[labelRunOf(state.branch, issue) ?? 'ready'];
    if (state.returned !== null) {
      for (const n of issuesOf(state)) {
        if (state.tracker === null && !state.queued) addLabel(home, n, 'issue', ready);
        dropLabel(home, n, 'issue', labelsOf(home).session);
        log(`${home}#${n}: flow run ${state.runId} gave it back to its start: ${state.returned}`);
      }
      settle();
      return;
    }
    // An outside tracker's issue has no ready label, and an open pull request of its branch holds its
    // queue entry (pollTracker building) until the merge closes it (closeOutside).
    // A run that failed outside its work, by the worker of its newest failed step (step.ended failure), after which only steps of
    // parallel branches or fanOut targets ended, its siblings, with no other step failed on its work, and without a pull request gets
    // the one retry (retryOnce): its issue gets its ready label back, unless queued, and the retry continues the
    // branch with what the run committed (pushForRetry). A run that went on past that step failed for another reason. The retry's labels are its own. A
    // retry that fails part-way leaves the issue to its owner below, as the end settles again without a retry.
    const ended = state.steps.filter((x) => x.endedAt !== null).sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!));
    const failed = ended.filter((x) => x.transition === 'fail'), last = failed.at(-1);
    const siblings = last !== undefined && ended.slice(ended.indexOf(last) + 1).every((x) => (x.branchPath?.length ?? 0) > 0 || x.target !== undefined);
    // A chain's run gets no retry, which would start the default flow.
    const failure = state.outcome === 'failed' && state.pr === null && label === ready && state.batch === null && state.chainOf === null && siblings && failed.every((x) => x.failure !== undefined) ? last.failure : undefined;
    const ask = failure ? takenAt(answersOf(repo), 'questions', state.risk ?? 'medium') : null;
    let retried = false;
    // What the watcher pushes for no run, as a change of the checks, stays on the kept branch alone.
    const push = () => { try { pushForRetry(state); } catch (e) { log(`${home}#${issue}: flow run ${state.runId}: its commits not pushed, so its retry starts without them: ${message(e)}`, 'warn'); } };
    if (failure && ask !== null && !again) {
      try { retried = retryOnce({ repo, branch: state.branch ?? '', issue, ready, ...(state.risk ? { risk: state.risk } : {}), ...(state.tracker === null ? {} : { tracker: state.tracker }), ...(state.queued ? { queued: true } : {}) }, failure, ask, issueLoginAt(repo, {}), push); } catch (e) { log(`${home}#${issue}: flow run ${state.runId} not retried, so it goes to you: ${message(e)}`, 'warn'); }
    }
    if (retried) {
      log(`${home}#${issue}: flow run ${state.runId} ${failure} without a pull request, retried once without asking`);
      settle();
      return;
    }
    // Each issue of a batch run settles as the run's own: a failed run gives every one of them to the owner. Where its ready check refused
    // some, or its stale check found the work of some done elsewhere, only those settle so: the others get back the ready label their claim
    // took, and start again alone or in another batch. A branch on origin holds the work of all, and a next run would go on from it: then
    // every issue goes to the owner.
    const unready = unreadyOf(state), stale = staleOf(state), held = again ? takenSince(state) : null;
    const left = unready ?? (stale !== null && headOf({ repo, branch: state.branch ?? '' }) === null ? stale : null);
    for (const n of issuesOf(state)) {
      // Another run took it since the first try: its labels are that one's.
      if (held?.has(n)) continue;
      const problems = unready?.get(n), stays = left !== null && !left.has(n);
      if (stays) addLabel(home, n, 'issue', ready);
      dropLabel(home, n, 'issue', labelsOf(home).session);
      if (stays) {
        log(`${home}#${n}: flow run ${state.runId} ended as another issue of its batch is ${unready ? 'not ready' : 'done elsewhere'}, so it can start again without it`);
        continue;
      }
      if (state.tracker === null) dropLabel(home, n, 'issue', label);
      const why = `Flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
      if (!['done', 'merged', 'proposals-only'].includes(state.outcome ?? '')) {
        // Where the questions row does not ask at critical the issue stays open without needs-human, once said since the run started (toOwner).
        // An outside tracker's comments come from its own account, which no repository login names: its comment is found by its heading alone.
        const answers = answersOf(repo);
        const leftOpen = answerAt(answers, 'questions', 'critical') !== 'ask' ? { self: state.tracker === null ? issueLoginAt(repo, {}) : null, since: state.startedAt ?? '' } : undefined;
        const said = !leftOpen && again && trackerOf(home).comments(home, n, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why};`));
        // The first try asked, before a later call of it failed.
        asked ||= said;
        // A failure that the questions row at its class would have retried is asked there, any other end at critical, as an outside tracker's.
        if (toOwner(home, n, said ? null : `${why}; \`cedarloom run show ${state.runId}\` says why${keptAt(state)}`, label, state.queued, said ? null : problems ? `Its body fails the ready check:\n\n${fenced(problems.join('\n'))}` : triageNote(state) ?? unwrittenNote(state), leftOpen, retryNext(home, n, state, label))) {
          // Left open, the issue got no needs-human, so nobody was asked.
          asked ||= !leftOpen;
          recordAsk({ repo: home, n, issue: true, reason: why, action: 'questions', risk: failure && ask === null && state.tracker === null ? state.risk ?? 'medium' : 'critical' }, answers);
        }
      }
    }
    settle();
  } catch (e) {
    log(`${home}#${issue}: flow run ${state.runId} ended, its labels not settled, tried again next poll: ${message(e)}`, 'warn');
    if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${home}#${issue}: flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
  }
}
// How the owner retries issue n of a run that failed.
const retryNext = (home: string, n: number, state: RunState, label: string) => `To retry, run \`cedarloom retry ${refOf(home, n, state.key)}${state.batch === null ? '' : ' --fresh'}\`, or remove \`${labelsOf(home).needsHuman}\`${state.queued ? ': it stays queued' : ` and add \`${label}\` again`}.`;
// Whether a flow run's end starts its chain's next flow: a link of a chain with flows still to run, of an issue of its own repository, that
// ended done or merged, short of MAX_CHAIN_DEPTH.
export const chainGoesOn = (state: RunState) => state.next.length > 0 && (state.returned === null || state.chainDepth > 0) && state.issue !== null && state.tracker === null && state.chainDepth < MAX_CHAIN_DEPTH && CHAIN_GO_ON.includes(state.outcome as TerminalOutcome);

// Whether a needs-human verdict still holds the pull request: the owner removing the label answers it (ownerCleared).
function needsHumanHolds(repo: string, pr: number, verdicts: RunState['verdicts'], label: string) {
  if (!holdsHuman(verdicts)) return false;
  const { labelled, unlabelled } = ownerAnswer(repo, pr, label, repoConfig(repo)?.cfg.trustedAuthors ?? [], loginAt(repo, {}));
  return holdsHuman(ownerCleared(verdicts, labelled, unlabelled));
}
// A run that ended escalated after its pull request opened, or in its review loop (endedInLoop), or failed with a reviewer's last verdict a fail (failsAt: on its head, or on any while none stands there), as after a review of a head a follow-up
// moved found what its fix rounds did not fix, leaves the pull request to you: the poll merges nothing its verdicts failed. So does a run you
// cancelled, with needs-human at every level, as you stopped it yourself. Where
// the questions row does not ask at critical it stays open without needs-human, as at the safety stop, with one comment per run; the poll neither merges nor
// follows up the head the run last pushed (poll.mts), and a head you push goes on. The line of a stop the row asked for (Stop) is
// the caller's to write once the run's end settles, as a later poll goes through a failed one again. asked: the pull request got needs-human.
type Left = { asked: boolean; stop: () => void };
const NOT_ASKED: Left = { asked: false, stop: () => {} };
function leavePullRequest(state: RunState): Left {
  const { repo, pr } = state, cancelled = state.outcome === 'stopped' && state.reason === CANCELLED;
  if (repo === null || pr === null || !(cancelled || state.outcome === 'escalated' || endedInLoop(state) || (state.outcome === 'failed' && (failsAt(state.verdicts, state.prHead) || needsHumanHolds(repo, pr, state.verdicts.filter((v) => v.headSha === state.prHead), labelsOf(repo).needsHuman))))) return NOT_ASKED;
  // Closing or merging it ends its loop too.
  if ((cancelled || endedInLoop(state)) && repositoryOf(repo).pullRequest(repo, pr).state !== 'OPEN') return NOT_ASKED;
  const answers = answersOf(repo);
  if (cancelled || answerAt(answers, 'questions', 'critical') === 'ask') {
    const why = `flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
    ownerLabel(repo, pr, 'pull request', why);
    // One you cancelled goes to you at every answer.
    return { asked: true, stop: cancelled ? NOT_ASKED.stop : () => recordAsk({ repo, n: pr, reason: why, action: 'questions', risk: 'critical' }, answers) };
  }
  const heading = `${TOOK} leaving it open: flow run ${state.runId}`;
  if (repositoryOf(repo).pullRequestComments(repo, pr, false).some((p) => byAgent(p.body) && (p.body ?? '').startsWith(`${heading} ended`))) return NOT_ASKED;
  const why = `flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
  defaulted({ repo, n: pr, kind: 'left open', reason: why, ...(state.risk ? { risk: state.risk } : {}) }, () => comment(repo, pr, `${heading} ended ${state.outcome}, and \`cedarloom run show ${state.runId}\` says why. It gets no \`${labelsOf(repo).needsHuman}\`, and nothing merges or follows up this head; a head you push goes on by the usual rules. To take it yourself, add \`${labelsOf(repo).needsHuman}\`.`));
  return NOT_ASKED;
}
// The one notice and warn line of a run that ended failed or escalated without asking, on its issue or pull request n (null for a run
// of neither): a needs-human label's notice tells of one that asked.
function tellFailed(state: RunState, repo: string, n: number | null, on: Item) {
  if (state.outcome !== 'failed' && state.outcome !== 'escalated') return;
  if (runFailed(state.runId, repo, n, on)) log(`${n === null ? repo : `${repo}#${n}`}: flow run ${state.runId} ended ${state.outcome} without asking: \`cedarloom run show ${state.runId}\` says why`, 'warn');
}
// The end of a flow run a user trigger started (trigger-runner.mts), which took none of the labels a ready or shape run takes: its pull
// request goes to you as an issue run's does (leavePullRequest), and a run of an issue (home's issue, null for a pull request's or a
// manual run) that did not end done, merged or with proposals only says so on the issue once, naming the run, whose journal says why.
function triggerRunEnded(state: RunState, at: { home: string; issue: number } | null, again: boolean) {
  const where = at === null ? `${state.repo ?? ''} flow run ${state.runId}` : `${at.home}#${at.issue}: flow run ${state.runId}`;
  try {
    const pull = leavePullRequest(state);
    if (at !== null && !['done', 'merged', 'proposals-only'].includes(state.outcome ?? '')) {
      const { home, issue } = at;
      const why = `Flow run ${state.runId} of ${state.template}, which trigger ${state.trigger} started, ended ${state.outcome}`;
      const said = again && trackerOf(home).comments(home, issue, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why};`));
      if (!said) trackerOf(home).comment(home, issue, agentPost(`${why}; \`cedarloom run show ${state.runId}\` says why${keptAt(state)}.`));
    }
    if (!pull.asked) {
      if (at !== null) tellFailed(state, at.home, at.issue, 'issue');
      else tellFailed(state, state.repo ?? '', state.pr, 'pull request');
    }
    unsettled(state.runId, true);
    pull.stop();
  } catch (e) {
    log(`${where} ended, its end not settled, tried again next poll: ${message(e)}`, 'warn');
    if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${where}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
  }
}
// A run is recorded unsettled before its end is (endFlowRun's ending), so a stop between the end and its settlement (flowEnded, which
// drops the entry) leaves the settlement to a later poll, or a chain's next run to followChains; a failed record is logged, and the end
// goes on.
function flowEnding(state: RunState) {
  if (state.repo === null) return;
  try { unsettled(state.runId, false); } catch (e) { log(`${state.repo} flow run ${state.runId}: its end not recorded as unsettled first: ${message(e)}`, 'warn'); }
}
// The hooks of every flow run the watcher ends.
export const flowHooks = { ending: flowEnding, ended: (state: RunState) => flowEnded(state) };
// The number of a pull request of repo's branch that the run that started at startedAt opened, never an earlier
// attempt's on a reused branch: one opened before the run started (10 minutes allowed for this machine's clock) or closed before it; null for none.
function openedOn(repo: string, branch: string, startedAt: string): number | null {
  const at = Date.parse(startedAt);
  if (!branch || Number.isNaN(at)) return null;
  return repositoryOf(repo).pullRequests(repo, { state: 'all', head: branch }).find((p) => p.headRefName === branch && !p.isCrossRepository && Date.parse(p.createdAt) >= at - 10 * 60_000 && !(p.closedAt && Date.parse(p.closedAt) < at))?.number ?? null;
}
// Drops run runId from unsettled.json (settled), else records it there to settle on a later poll (settleFlowRuns).
export const unsettled = (runId: string, settled: boolean) => edited(UNSETTLED, () => {
  const all = readJson<Record<string, string>>(UNSETTLED, {});
  if (settled) delete all[runId];
  else all[runId] = new Date().toISOString();
  writeJson(UNSETTLED, all);
});
// The end of an alert fix's flow run (select/alert-runs.mts pollAlerts): its pull request stands for its alerts,
// which alerts.json then records for the run where it records nothing (its start's write failed), and goes to you as an issue run's
// does (leavePullRequest). Without one, a run cancelled before its branch was on origin frees them, a retry keeping the owner issue it retries; any other gets
// one owner issue that names all its alerts, recorded on each in alerts.json, so closing it retries them. The issue is found again by
// its title, so a later poll's settle opens no second one.
function alertRunEnded(state: RunState, again: boolean) {
  const repo = state.repo ?? '', branch = state.branch ?? '', at = `${repo} flow run ${state.runId}`;
  try {
    const { alerts, retries } = alertsOf(state);
    if (!alerts.length) {
      tellFailed(state, repo, state.pr, 'pull request');
      return unsettled(state.runId, true);
    }
    // A pull request the run opened whose number its journal missed (a lost answer of the create) is found by its branch.
    const pr = state.pr ?? openedOn(repo, branch, state.startedAt ?? '');
    if (pr !== null) {
      edited(ALERTS, () => {
        const handled = readJson<Handled>(ALERTS, {});
        const missing = alerts.filter((k) => !Object.hasOwn(handled, k));
        for (const k of missing) handled[k] = { job: state.runId };
        if (missing.length) writeJson(ALERTS, handled);
      });
      const pull = leavePullRequest({ ...state, pr });
      if (!pull.asked) tellFailed(state, repo, pr, 'pull request');
      unsettled(state.runId, true);
      pull.stop();
      return;
    }
    const pushed = headOf({ repo, branch }) !== null;
    if (state.outcome === 'stopped' && state.reason === CANCELLED && !pushed) {
      edited(ALERTS, () => {
        const handled = readJson<Handled>(ALERTS, {});
        for (const k of alerts) if (handled[k]?.job === state.runId) { if (retries === null) delete handled[k]; else handled[k] = { retry: retries }; }
        writeJson(ALERTS, handled);
      });
    } else {
      const reason = `Flow run ${state.runId} of ${state.template} ended ${state.outcome}; \`cedarloom run show ${state.runId}\` says why${keptAt(state)}.`;
      const issue = ownerIssue(repo, issueText(repo, alerts[0] ?? '', repositoryOf(repo), { run: state.runId, branch, alerts, reason, pushed }), true, retries ?? undefined);
      edited(ALERTS, () => {
        const handled = readJson<Handled>(ALERTS, {});
        for (const k of alerts) handled[k] = { job: state.runId, issue };
        writeJson(ALERTS, handled);
      });
    }
    unsettled(state.runId, true);
  } catch (e) {
    log(`${at} ended, its alerts not settled, tried again next poll: ${message(e)}`, 'warn');
    if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${at}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
  }
}
// The end of a red fix's flow run (red.mts redRunEnded).
function redEnded(state: RunState, red: { oid: string }) {
  redRunEnded(state, red);
  // Its commit's owner step (red.mts redRun) is a note, which sends no notice.
  tellFailed(state, state.repo ?? '', state.pr, 'pull request');
  unsettled(state.runId, true);
}
// The issues of state's home that another flow run holds, or took since state ended; a trigger's run settles no label (triggerRunEnded).
const takenSince = (state: RunState) => new Set(listRuns({ only: isFlowRun }).runs.filter((r) => r.runId !== state.runId && r.trigger === null && sameRepo(issueHome(r), issueHome(state)) && (r.status === 'open' || Date.parse(r.startedAt ?? '') >= Date.parse(state.endedAt ?? ''))).flatMap(issuesOf));
// Settles each flow run end that unsettled.json holds again (flowEnded), before the poll reads any issue, so no read starts the issue
// meanwhile. One whose run's journal is gone is dropped, and so is one whose issues other flow runs all took since, whose labels
// are theirs. One that cannot be read keeps its entry and holds no other, and so does one whose end is not recorded yet (flowEnding). A done
// analysis is settled a day after its last try: an owner whose repositories are never listed fails each one.
export function settleFlowRuns() {
  for (const [runId, tried] of Object.entries(readJson<Record<string, string>>(UNSETTLED, {}))) try {
    const { events } = readJournal(runId);
    const state = events.length ? reduceRun(runId, events) : null;
    if (state !== null && state.status !== 'ended') continue;
    // A chain's run whose next flow is still to start is followChains' to settle.
    if (state !== null && chainGoesOn(state)) continue;
    if (state?.template === ANALYZE_FLOW && state.outcome === 'done' && Date.now() - Date.parse(tried) < 24 * 60 * 60_000) continue;
    if (state !== null && (state.issue === null || state.trigger !== null || !issuesOf(state).every((n) => takenSince(state).has(n)))) flowEnded(state, true);
    else unsettled(runId, true);
  } catch (e) { log(`flow run ${runId}: its end not settled, tried again next poll: ${message(e)}`, 'warn'); }
}
