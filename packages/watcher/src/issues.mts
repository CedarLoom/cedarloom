// The ready issues of a repository (pollIssues): the flow runs it queues for them, and the comments on ready issues whose body
// fails the ready spec (readyComments); and its refine and shape issues (pollLabelRuns), each started as a flow run.
import { FlowValidationError, labelRisk } from '@cedarloom/config/flow';
import { listRuns, readJournal, reduceRun } from '@cedarloom/flow/journal';
import { claimAuthors, claimComment, claimOf, staleClaim, staleComment } from '@cedarloom/shared/claim';
import { whoseWork } from '@cedarloom/shared/order';
import { sameRepo } from '@cedarloom/shared/repository';
import { awaitRefine, needsYes, refineAdded } from './approve-plans.mts';
import { isTaken, addLabel, branchKey, type Config, dropLabel, homeOf, key, labelsOf, log, message, note, noteHeld, type Poll, type Queued, record, sameLabel, trackerOf } from './common.mts';
import { issueLoginAt } from './branch-rules.mts';
import { labelTimes } from './ends.mts';
import { issueTrust, NO_LABELER } from './issue-trust.mts';
import { isOwnAuthor, type Pr } from './records/pull-request.mts';
import { flowHooks } from './runs/ended.mts';
import { isFlowRun, issueHome, openFlowRuns, runFilesOf } from './runs/facts.mts';
import { startFlowRun } from './runs/start.mts';
import { TRIAGE_QUESTION } from './runs/triage.mts';
import { chainHeld } from './select/chains.mts';
import { textToOwner, createLabels, labelerOf, labelledIssues, type LabelRun, labelRunBranch, labelRunOf, takeableIssues, takenIn, taskRisk } from './select/issue-reads.mts';
import { pollTracker } from './select/ready-issues.mts';
import { lacksRights } from './token-rights.mts';
import { weekHold } from './week.mts';

export { flowEnded, flowHooks, settleFlowRuns } from './runs/ended.mts';
export { readPrFiles } from './select/ready-issues.mts';

// Where the default trigger implement is on (flow.triggers.implement): one flow run per open issue with its label that a person with write access marked ready, no open
// issue blocks and no item of its Starts after line holds (ready.mts pick), as many as the cap and the scopes' limits allow. Each picked issue is queued in the start order (startAll), which starts its run or holds it. The run's thread holds only the
// issue text that counts (issue-trust.mts), and an issue whose own text does not starts nothing. An issue is
// claimed once its run starts: the label off, cl:session on, and the run holds it. A read held for room makes the next poll read
// ready issues again, so a slot that frees goes to them before a scheduled run.
// cfg: the repository's config, whose ready label, models.build and config facts it reads, and whose trustedAuthors, with
// writes (write access), decide whose issue text counts (precheck.mts trusts); queued: the issues the owner's queue starts here,
// which need no label; labelled: the labelled ones are read too. The queued issues of an outside tracker (providers.issueMap) are read,
// claimed and commented on in that tracker, each tracker on its own (pollTracker), and their text counts only by trustedAuthors.
export function pollIssues(repo: string, clone: () => string, base: string, head: string | undefined, prs: Pr[], cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll, queued: Queued[], labelled: boolean) {
  const trackers = new Map<string, Queued[]>();
  for (const q of queued) if (q.tracker !== undefined) trackers.set(q.tracker.toLowerCase(), [...(trackers.get(q.tracker.toLowerCase()) ?? []), q]);
  poll.readyWaits.delete(repo.toLowerCase());
  pollTracker({ repo, home: repo, clone, base, head, prs, cfg, writes, poll, queued: queued.filter((q) => q.tracker === undefined), labelled });
  for (const group of trackers.values()) pollTracker({ repo, home: group[0]?.tracker ?? repo, clone, base, head, prs, cfg, writes: () => false, poll, queued: group, labelled: false });
}
// Where the default trigger refine or shape (role) is on: one flow run of its template (builtin/refine, builtin/shape) per open issue with
// its label that a person with write access labelled, claimed as a ready issue's flow run is. No ready check applies, since the run
// writes the issue's text, and the start takes no room: each agent step of the run waits for room as its turn comes (queueFlowSteps).
// An issue with the refine and the ready label is a ready one, whose own run refines it first, but one whose build waits for the owner's yes
// (approve-plans.mts), whose text this run writes; a refine run's step takes its label off.
export function pollLabelRuns(role: LabelRun, repo: string, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll) {
  const names = labelsOf(repo);
  const label = names[role], held = [names.session, names.needsHuman];
  const ownRun = (labels: string[]) => {
    const risk = labelRisk(labels, [names.risk]);
    const has = (name: string) => labels.some((l) => sameLabel(l, name));
    return role === 'refine' && has(names.ready) && (has(names.deferred) || risk === null || !needsYes(cfg, risk));
  };
  const skipped = (labels: string[]) => ownRun(labels) || labels.some((l) => held.some((name) => sameLabel(l, name)));
  createLabels(repo, [[label, role === 'refine' ? 'A CedarLoom run refines its text, then takes this label off' : 'Shaped by a CedarLoom flow run']], poll);
  const taken = takenIn(repo);
  // shortcut: the newest 100 such issues only; page through gh api once a repository keeps more.
  const issues = takeableIssues(repo, label, cfg, poll, (n) => role === 'refine' && awaitRefine.has(key(repo, n)))
    .filter((i) => !taken.has(i.number) && !skipped(i.labels.map((l) => l.name)));
  if (!issues.length) return note(poll, `${repo} ${role} issues`, 'none');
  const week = weekHold(poll, repo);
  if (week !== null) return noteHeld(poll, `${repo} ${role} issues`, `held: ${week}`);
  const labeler = labelerOf(repo, label, poll);
  const trust = issueTrust({ repo, home: repo, cfg, appBot: poll.appBot, writes });
  const { flow: template } = cfg.flow.triggers[role]!;
  for (const i of issues) {
    const n = i.number, at = `${repo}#${n}`;
    const by = labeler(n, i.updatedAt);
    // The label the watcher added itself counts, also where its account's labels do not, as a GitHub App bot's.
    if (!trust.labels(by) && !(role === 'refine' && refineAdded(repo, n))) { note(poll, at, `no ${role} run: ${label} was added by ${by ?? 'an unknown account'}, ${NO_LABELER}`); continue; }
    // Read again as it starts: its text, author, state and labels now, not those of the listing.
    const item = trackerOf(repo).read(repo, n, true);
    if (item.pullRequest || item.number !== n || item.state !== 'OPEN' || !sameRepo(item.repo, repo)) continue;
    const has = item.labels.map((l) => l.name);
    if (!has.some((l) => sameLabel(l, label)) || skipped(has)) continue;
    if (!trust.counts(item)) {
      // A bot's text while the App bot login is unread may be the App's: it waits for the next poll, its labels kept.
      if (!trust.waits(item)) note(poll, at, `no ${role} run: ${textToOwner(repo, n, item, label, false)}`);
      continue;
    }
    const branch = labelRunBranch(role, n);
    let runId: string;
    // A flow that cannot run here holds this issue alone, its label kept.
    try { runId = startFlowRun({ repo, clone: clone(), base, branch, issue: n, body: item.body, risk: taskRisk(repo, has), labels: has, taskKeys: [key(repo, n)], template, sandbox: poll.cfg.sandbox, files: [], config: cfg }, flowHooks); } catch (e) {
      if (!(e instanceof FlowValidationError)) throw e;
      noteHeld(poll, at, `no ${role} run: not started: ${e.message}`);
      continue;
    }
    awaitRefine.delete(key(repo, n));
    const run = reduceRun(runId, readJournal(runId).events);
    if (run.status === 'ended') { note(poll, at, `no ${role} run: flow run ${runId} ended ${run.outcome ?? ''} at its start: ${run.reason ?? ''}`); continue; }
    record({ event: 'claimed', at: new Date().toISOString(), repo, issue: n, pr: null }, at);
    let claim = '';
    try { addLabel(repo, n, 'issue', names.session); if (role !== 'refine') dropLabel(repo, n, 'issue', label); } catch (e) { claim = `; claim not labelled, the run holds it: ${message(e)}`; }
    note(poll, at, `flow run ${runId} of ${template} started on ${branch}${claim}`);
  }
}
// Each open flow run of a ready issue without a pull request holds a slot until its pull
// request opens: under its branch's key (live), which its step jobs run under, so it counts as a worker and toward maxOpenPullRequests
// (starts.mts usage) between its steps too, with the files its issue names for area limits (runFiles). A step's start takes the slot
// (flow-runner.mts queueFlowSteps). A refine or shape run opens no pull request: each of its steps waits for
// room alone. A run whose taken step job's work closed (slotless) holds none either, nor one whose only unhandled step jobs are set aside (waitedOut), until one continues. A run whose triage asked its owner holds none until the answer, and a run of a repository no longer in repos, the watched ones, starts no step, so it holds none.
export function holdRunSlots(poll: Pick<Poll, 'jobs' | 'running' | 'runFiles'>, repos: [string, string | undefined][]) {
  const watched = new Set(repos.map(([r]) => r.toLowerCase()));
  for (const r of openFlowRuns()) {
    if (r.repo === null || !watched.has(r.repo.toLowerCase()) || lacksRights(r.repo, r.tracker ?? undefined) || r.branch === null || r.pr !== null || (r.issue !== null && labelRunOf(r.branch, r.issue) !== null) || r.questions[TRIAGE_QUESTION]?.status === 'open') continue;
    const own = poll.jobs.filter((j) => j.flow?.run === r.runId && !j.handled);
    if (own.some((j) => isTaken(j) && j.slotless) || (own.length && own.every((j) => j.waitedOut))) continue;
    const slot = branchKey(r.repo, r.branch);
    poll.running.add(slot);
    poll.runFiles.set(slot, runFilesOf(r));
  }
}
// How long before sessionHours a claim is renewed: a few of the reads that renew it, 10 minutes apart.
const RENEW_HOURS = 0.5;
// Releases each claim of an open issue of repo (its own tracker) that outlived its worker (staleClaim): no job of jobs.json, flow run or take
// holds it, and neither its label nor a `cedarloom claim` heartbeat is sessionHours old. The label goes first, so a failed call posts
// nothing twice and the next poll tries again. Takes or flow runs unreadable this poll release nothing, and an issue whose label time is
// unread is kept. An issue that fails is logged and the rest go on. Where the tracker does not tell who wrote a claim (claimAuthors) none is
// released, which the log says once.
// Where whoseWork is not all it renews each claim it holds before it is sessionHours old, with a `cedarloom claim` heartbeat, as another
// watcher sees no worker of this one; with mine it releases only a claim its own login or App set the label of.
// shortcut: the newest 100 claimed issues only; page through gh api once a repository keeps more.
export function releaseStaleClaims(repo: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll) {
  const counts = claimAuthors(cfg.providers, writes);
  if (!counts) { note(poll, `${repo} issue claims`, `left-over ones stay until you remove ${labelsOf(repo).session}: ${cfg.providers.issues} does not tell whether the author of a claim may write to the repository`); return; }
  const flows = listRuns({ only: isFlowRun });
  const whose = whoseWork(cfg, repo), renews = whose !== 'all', releases = !poll.takes.partial && !flows.unreadable.length;
  if (!releases && !renews) return;
  const open = openFlowRuns(flows.runs);
  const names = labelsOf(repo);
  const tracker = trackerOf(repo);
  const chained = chainHeld(repo);
  const tracked = (n: number) => poll.jobs.some((j) => !j.handled && j.issue === n && sameRepo(homeOf(j), repo))
    || open.some((r) => (r.issue === n || r.batch?.issues.includes(n)) && sameRepo(issueHome(r), repo)) || chained.has(n)
    || Object.hasOwn(poll.takes.claims, key(repo, n));
  const setBy = labelerOf(repo, names.session, poll);
  for (const { number: n, updatedAt } of labelledIssues(repo, names.session)) {
    const held = tracked(n);
    if (held ? !renews : !releases) continue;
    try {
      if (whose === 'mine' && !held && !isOwnAuthor(setBy(n, updatedAt), issueLoginAt(repo, poll), poll.appBot)) continue;
      const labelled = labelTimes(repo, n, true)('labeled', names.session);
      const beat = labelled === null ? null : claimOf(tracker.comments(repo, n, false), labelled, counts)?.at ?? null;
      if (!staleClaim({ tracked: false, labelled, beat, hours: cfg.sessionHours - (held ? RENEW_HOURS : 0), now: Date.now() })) continue;
      if (held) {
        tracker.comment(repo, n, claimComment(`watcher-${issueLoginAt(repo, poll)}`, new Date()));
        continue;
      }
      dropLabel(repo, n, 'issue', names.session);
      tracker.comment(repo, n, staleComment(cfg.sessionHours, names.session, `${repo}#${n}`));
      log(`${repo}#${n}: ${names.session} removed, no worker or flow run on it and no heartbeat for ${cfg.sessionHours} hours`);
    } catch (e) { log(`${repo}#${n}: claim not released: ${message(e)}`, 'warn'); }
  }
}
