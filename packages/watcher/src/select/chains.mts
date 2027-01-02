// Flow chains: the next flow of an issue whose run ended, and the claims a chain holds.
import { homedir } from 'node:os';
import { FlowValidationError } from '@cedarloom/config/flow';
import type { Item } from '@cedarloom/contracts/tracker';
import { FlowNotFoundError } from '@cedarloom/flow/flows';
import { listRuns, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { byAgent } from '@cedarloom/shared/thread';
import { addLabel, type Config, dropLabel, key, labelsOf, log, message, note, notes, type Poll, readJson, record, sameLabel, trackerOf, UNSETTLED } from '../common.mts';
import { planWaits } from '../approve-plans.mts';
import { headOf, toOwner } from '../ends.mts';
import { type IssueTrust, issueTrust, OUTSIDE, uncounted, UNTRUSTED } from '../issue-trust.mts';
import { awaitsYes, blockedBy, branchOf, branchStem } from '../ready.mts';
import { chainGoesOn, flowHooks, unsettled } from '../runs/ended.mts';
import { batchIssuesOf, isFlowRun, issueHome, openFlowRuns } from '../runs/facts.mts';
import { startFlowRun } from '../runs/start.mts';
import { readyHold } from '../start-points.mts';
import { acceptStep, higher, holdingBlockers, labelRunOf, NO_STEP, takenIn, taskRisk } from './issue-reads.mts';

// A batch issue a chain's next run carries: as read now, with its risk class.
type Carried = { number: number; title: string; body: string; risk: Risk };

// The next flow of each chain whose run of repo ended and goes on (chainGoesOn), as unsettled.json holds it: one run of it per issue the
// run's last step says it filed (step.ended filed), else of the run's own issue, once, one deeper in the chain, with the flows after it.
// A named issue must be the run's own, or an open issue of repo created since that last step started; it is read again, its text
// must count (issue-trust.mts), no other run may hold it but a refine run, whose end it waits for, and one not the run's own must carry neither cl:session nor cl:needs-human. The run's own
// issue still carries cl:session, which its run kept for this start (flowEnded). A start waits, tried again next poll, while the issue
// is deferred, an open issue blocks it, the owner has not accepted its text (approve-plans.mts), the owner's ready.before step holds it, or it cannot be read or started now; one refused is
// logged and given up. Once none is left, the run's own issue that no run holds loses its claim, and goes to the owner where the next
// flow refused a start or the issue's own text does not count, and the end settles. The runs start at once, each claimed as a ready issue's is; each step waits for room as its turn comes (queueFlowSteps).
export function followChains(repo: string, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll) {
  const labels = labelsOf(repo);
  const trust = issueTrust({ repo, home: repo, cfg, appBot: poll.appBot, writes });
  for (const runId of Object.keys(readJson<Record<string, string>>(UNSETTLED, {}))) {
    const { events } = readJournal(runId);
    const parent = events.length ? reduceRun(runId, events) : null;
    if (parent === null || parent.status !== 'ended' || !sameRepo(parent.repo, repo) || !chainGoesOn(parent)) continue;
    const own = parent.issue!, next = parent.next[0]!, at = `${repo}#${own}`;
    const last = lastStep(parent);
    const named = last?.filed ?? [own];
    const since = last?.startedAt ?? parent.startedAt ?? '';
    const children = () => listRuns({ only: isFlowRun }).runs.filter((r) => r.parentRunId === parent.runId);
    let waits = false;
    // Why the chain goes on no more, for the owner.
    const refused: string[] = [];
    for (const n of named) {
      if (children().some((r) => r.issue === n)) continue;
      const why = linkRefusal(repo, n, own, since, labels, trust);
      let hold: string | null = null;
      if (typeof why !== 'string') try { hold = linkHold(repo, n, why, cfg, labels.deferred, linkRisk(repo, why, parent), trust); } catch (e) { hold = `not read: ${message(e)}`; }
      // The owner's step (cedarloom todo), kept while the issue is not read or its refine run goes.
      const plan = `${repo}#${n} plan`, yes = hold === awaitsYes(labels.planAccepted);
      if (yes) note(poll, plan, acceptStep(repo, n), 'info', 'owner');
      else if (why !== 'wait' && notes.get(plan.toLowerCase())?.hold === 'owner') note(poll, plan, NO_STEP);
      if (why === 'wait' || hold !== null) { waits = true; if (hold !== null) note(poll, `${repo}#${n}`, `the ${next} run after flow run ${parent.runId} waits: ${hold}`); continue; }
      if (typeof why === 'string') {
        note(poll, `${repo}#${n}`, `no ${next} run after flow run ${parent.runId}: ${why}`, 'warn');
        if (n === own && [UNTRUSTED, OUTSIDE].includes(why)) refused.push(`#${n}: ${why}`);
        continue;
      }
      // A batch's chain goes on with the batch where its first issue does: its other issues are read again, and one that is gone, closed,
      // taken, held or critical now stays out (the cleanup below gives it to the owner); one not read waits as the first issue would.
      const carried: Carried[] = [];
      let late = false;
      if (n === own) for (const m of parent.batch ? batchIssuesOf(parent) : []) {
        const read = linkRefusal(repo, m.number, m.number, since, labels, trust);
        if (read === 'wait') { late = true; break; }
        if (typeof read === 'string') { note(poll, `${repo}#${m.number}`, `not carried to the ${next} run after flow run ${parent.runId}: ${read}`, 'warn'); continue; }
        const risk = taskRisk(repo, read.labels.map((l) => l.name));
        let held: string | null = risk === 'critical' ? 'it is critical now' : null;
        if (held === null) try { held = linkHold(repo, m.number, read, cfg, labels.deferred, linkRisk(repo, read, parent), trust, [own, ...carried.map((c) => c.number)]); } catch (e) { held = `not read: ${message(e)}`; }
        if (held !== null) { note(poll, `${repo}#${m.number}`, `not carried to the ${next} run after flow run ${parent.runId}: ${held}`, 'warn'); continue; }
        carried.push({ number: m.number, title: read.title, body: read.body, risk });
      }
      if (late) { waits = true; continue; }
      const started = startLink(repo, n, why, parent, carried, clone, base, cfg, poll);
      if (started === false) waits = true;
      else if (started !== true) refused.push(`#${n}: ${started}`);
    }
    if (waits) continue;
    try {
      // Once: a poll that fails to settle the end below posts no second comment.
      const hand = (n: number, why: string, queued: boolean, detail: string | null) => {
        const said = trackerOf(repo).comments(repo, n, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why},`));
        toOwner(repo, n, said ? null : why, labels.ready, queued, detail);
      };
      if (!openFlowRuns().some((r) => r.issue === own && sameRepo(issueHome(r), repo))) {
        dropLabel(repo, own, 'issue', labels.session);
        if (refused.length) hand(own, `Flow run ${parent.runId} ended, and the next flow of its chain, ${next}, did not start`, parent.queued, refused.join('\n'));
      }
      // A batch's other issues that no next run took on (the first issue was split into parts) go to the owner.
      for (const m of parent.batch?.issues ?? []) {
        if (openFlowRuns().some((r) => (r.issue === m || r.batch?.issues.includes(m)) && sameRepo(issueHome(r), repo))) continue;
        dropLabel(repo, m, 'issue', labels.session);
        hand(m, `Flow run ${parent.runId} of batch with #${own} ended, and its chain went on without this issue; \`cedarloom run show ${parent.runId}\` says more`, false, null);
      }
      unsettled(parent.runId, true);
    } catch (e) { note(poll, at, `flow run ${parent.runId}: its chain's end not settled, tried again next poll: ${message(e)}`, 'warn'); }
  }
}
// The step whose end led to run parent's end: only what it filed goes on, from its own start.
const lastStep = (parent: RunState) => parent.steps.filter((x) => x.endedAt !== null).sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!)).at(-1);
// The chains of repo whose run ended and waits for its next runs (followChains).
const waitingChains = (repo: string): RunState[] => Object.keys(readJson<Record<string, string>>(UNSETTLED, {})).flatMap((runId) => {
  try {
    const { events } = readJournal(runId);
    const s = events.length ? reduceRun(runId, events) : null;
    return s !== null && s.status === 'ended' && chainGoesOn(s) && sameRepo(s.repo, repo) ? [s] : [];
  } catch { return []; }
});
// The issues a chain's next run of repo is still to start on and no open run holds, by key, each with the class that run has at least (linkRisk).
export function chainLinks(repo: string): Map<string, Risk> {
  const chains = waitingChains(repo);
  if (!chains.length) return new Map();
  const { runs } = listRuns({ only: isFlowRun }), taken = takenIn(repo);
  return new Map(chains.flatMap((s) => (lastStep(s)?.filed ?? [s.issue!])
    .filter((n) => !taken.has(n) && !runs.some((r) => r.parentRunId === s.runId && r.issue === n)).map((n) => [key(repo, n), s.risk ?? 'medium'] as const)));
}
// The issues of repo whose chain's run ended and waits for its next runs (followChains): the chain holds their claim, however long a
// hold keeps the next run waiting.
export const chainHeld = (repo: string): Set<number> => new Set(waitingChains(repo).flatMap((s) => [s.issue!, ...(s.batch?.issues ?? [])]));
// A next run's risk class: its issue's (taskRisk), never below chain run parent's, as a worker filed the issue.
const linkRisk = (repo: string, item: Item, parent: RunState): Risk => higher(taskRisk(repo, item.labels.map((l) => l.name)), parent.risk ?? 'medium');
// Starts the next flow of chain run parent on issue n of repo, as read now (item), and claims the issue; why, for a comment
// without this machine's paths, where the start is refused, and false where it failed otherwise, so the next poll tries again.
function startLink(repo: string, n: number, item: Item, parent: RunState, carried: Carried[], clone: () => string, base: string, cfg: Config, poll: Poll): string | boolean {
  const next = parent.next[0]!, labels = item.labels.map((l) => l.name);
  const branch = branchOf(branchStem(null, n), item.title, labels);
  try {
    const risk = carried.reduce((r, c) => higher(r, c.risk), linkRisk(repo, item, parent));
    const child = startFlowRun({ repo, clone: clone(), base, branch, issue: n, body: item.body, risk, labels, continues: headOf({ repo, branch }) !== null, taskKeys: [key(repo, n), ...carried.map((i) => key(repo, i.number))], ...(carried.length ? { batch: { issues: carried.map(({ number, title, body }) => ({ number, title, body })), hardFiles: parent.batch!.hardFiles } } : {}), template: next, links: { of: parent.chainOf!, next: parent.next.slice(1) }, chain: { parentRunId: parent.runId, depth: parent.chainDepth + 1 }, sandbox: poll.cfg.sandbox, files: [], config: cfg }, flowHooks);
    for (const m of [n, ...carried.map((c) => c.number)]) record({ event: 'claimed', at: new Date().toISOString(), repo, issue: m, pr: null }, `${repo}#${m}`);
    const { session, ready } = labelsOf(repo);
    try { addLabel(repo, n, 'issue', session); dropLabel(repo, n, 'issue', ready); } catch (e) { note(poll, `${repo}#${n}`, `claim not labelled, the run holds it: ${message(e)}`, 'warn'); }
    note(poll, `${repo}#${n}`, `flow run ${child} of ${next} started on ${branch}, after flow run ${parent.runId} of chain ${parent.chainOf!}`);
    return true;
  } catch (e) {
    // A refused start (its template gone or invalid, its branch or worktree) is given up; any other is tried again.
    if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) {
      note(poll, `${repo}#${n}`, `no ${next} run after flow run ${parent.runId}: ${message(e)}`, 'warn');
      return e.message.replaceAll(clone(), 'the clone').replaceAll(homedir(), '~');
    }
    note(poll, `${repo}#${n}`, `the ${next} run after flow run ${parent.runId} not started, tried again next poll: ${message(e)}`, 'warn');
    return false;
  }
}
// Why issue n of repo takes no next run of a chain run whose last step started at since: a reason, 'wait' to try again next poll, else the
// issue as read now. own: the run's own issue.
function linkRefusal(repo: string, n: number, own: number, since: string, labels: { session: string; needsHuman: string }, trust: IssueTrust): string | Item {
  let item: Item;
  try { item = trackerOf(repo).read(repo, n, true); } catch (e) {
    const gone = /HTTP 404|HTTP 410/.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`);
    if (gone) return `#${n} is gone`;
    log(`${repo}#${n}: not read for its chain's next run, tried again next poll: ${message(e)}`, 'warn');
    return 'wait';
  }
  if (item.pullRequest || item.number !== n || !sameRepo(item.repo, repo)) return `#${n} is no issue of ${repo}`;
  if (item.state !== 'OPEN') return `#${n} is closed`;
  if (n !== own && !(Date.parse(item.at) >= Date.parse(since))) return `#${n} was not filed by the step that ended the run`;
  const holder = openFlowRuns().find((r) => r.issue === n && sameRepo(issueHome(r), repo));
  // A refine run writes its text and gives it back, as the one the owner's yes waits for (planWaits).
  if (holder) return labelRunOf(holder.branch, n) === 'refine' ? 'wait' : 'another flow run holds it';
  const claimed = item.labels.find((l) => (n === own ? [labels.needsHuman] : [labels.session, labels.needsHuman]).some((name) => sameLabel(l.name, name)));
  if (claimed) return `it has ${claimed.name}`;
  // A bot's text while the App bot login is unread may be the App's: it waits for the next poll.
  if (!trust.counts(item)) return trust.waits(item) ? 'wait' : uncounted(item);
  return item;
}
// Why issue n of repo, as read now, waits for its chain's next run as a ready issue waits for its start: deferred, a blocker (holdingBlockers),
// the owner's yes to its text (planWaits), or the owner's ready.before step; null where it may start. batch: the issues of repo its run builds with it, which block nothing while open.
function linkHold(repo: string, n: number, item: Item, cfg: Config, deferred: string, risk: Risk, trust: IssueTrust, batch: number[] = []): string | null {
  if (item.labels.some((l) => sameLabel(l.name, deferred))) return `it is on hold (${deferred})`;
  const blockers = holdingBlockers(repo, n).filter((b) => b.dropped !== null || !batch.some((m) => b.ref.toLowerCase() === `${repo}#${m}`.toLowerCase()));
  if (blockers.length) return blockedBy(blockers);
  const wait = planWaits(repo, item, risk, cfg, trust);
  if (wait) return wait;
  const branch = branchOf(branchStem(null, n), item.title, item.labels.map((l) => l.name));
  return readyHold(cfg.flow.points.ready.before, { repo, issue: n, title: item.title, labels: item.labels.map((l) => l.name), risk, branch });
}
