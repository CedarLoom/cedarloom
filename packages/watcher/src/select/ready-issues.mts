// The ready issues of one tracker: which may start, in which batch, stack or hold, and the flow run each starts (issues.mts pollIssues).
import { createHash } from 'node:crypto';
import { labelRisk } from '@cedarloom/config/flow';
import { ready as readyProblems, startsAfter } from '@cedarloom/shared/issue-text';
import { areasOf, scopeRoom, sessionOf } from '@cedarloom/shared/order';
import { belowHigh, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost } from '@cedarloom/shared/thread';
import { planWaits, unaccepted, waitingPlan, wasAsked } from '../approve-plans.mts';
import { handGroups, recordPlan } from '../batch-command.mts';
import { groupBatches, type Planned } from '../batch.mts';
import { key, labelsOf, message, note, noteHeld, notes, type Poll, readJson, READY_COMMENTS, repositoryOf, sameLabel, trackerOf, writeJson } from '../common.mts';
import type { IssueTrust } from '../issue-trust.mts';
import { fenced } from '../merge/comments.mts';
import { busyServers, planServer } from '../model-servers.mts';
import { awaitsYes, filesOf, paths, pick, tier } from '../ready.mts';
import type { Pr } from '../records/pull-request.mts';
import { retryOf } from '../records/retries.mts';
import { issueHome, openFlowRuns, stackParent } from '../runs/facts.mts';
import { pickAt, pickReadyFlow, triages } from '../runs/plan.mts';
import { lowerOf, stackOn, stacksOn } from '../stack.mts';
import { admitted, areaScopes, hostRoom, queue, QUEUE_READ, slotsTaken } from '../starts.mts';
import { type ReadyStart, startReady } from '../starts/ready-start.mts';
import { chainLinks } from './chains.mts';
import { acceptStep, textToOwner, labelerOf, holdingBlockers, NO_STEP, ownerStep, taskRisk, ticketHold } from './issue-reads.mts';
import { type ListedIssue, overrideOf, pulledBy, type ReadyInput, readyList, type ReadyList, retried, trustOf, unbatched } from './ready-list.mts';

type Limit = { room: number; waits: string };
// The room for the starts of this read under the worker cap; null where every issue is held, or none has room.
function readyRoom(l: ReadyList): Limit | null {
  const { repo, cfg, poll, queued, names, at, issues, free, waits, waiting } = l;
  const { models: { build } } = cfg;
  // A deferred issue is never picked: it waits for its label, not for room.
  const parked = (i: ListedIssue) => i.labels.some((l) => sameLabel(l.name, names.deferred));
  const onHold = `it is on hold (${names.deferred})`;
  const unread = (why: string) => { for (const i of issues.filter(free)) waits(i, tier(i), parked(i) ? onHold : why); };
  // Issues all held, or all on hold, ask for no room: the host's capacity waits and the ready read's are left alone.
  if (!issues.some((i) => free(i) && !parked(i))) {
    for (const i of issues.filter((i) => free(i) && parked(i))) waits(i, tier(i), onHold);
    noteHeld(poll, at, `${issues.length} held`);
    return null;
  }
  // Each issue takes a slot. A start needs room for one worker: without it now, there is none later in this poll. Every build candidate
  // counts, a size's included: each issue's start checks its own.
  const allCandidates = cfg.models.levels?.build
    ? [...new Map(RISKS.flatMap((r) => [...cfg.models.levels!.build[r].candidates, ...(cfg.models.levels!.build[r].sized ?? [])]).map((c) => [JSON.stringify(c), c])).values()]
    : [...build.candidates, ...(build.sized ?? [])];
  const { byRisk: _byRisk, ...flatBuild } = build;
  const serverCandidates = cfg.models.levels ? RISKS.filter(belowHigh).flatMap((r) => cfg.models.levels!.build[r].candidates) : build.candidates;
  const serverFree = planServer({
    risk: 'medium',
    candidates: serverCandidates,
    servers: cfg.modelServers,
    pools: poll.serverPools,
    busy: busyServers(poll),
  }).eligible;
  const cap = admitted(poll, { build: { ...flatBuild, candidates: allCandidates }, session: sessionOf(cfg, repo, cfg.session) });
  const room = Math.max(cap.limit - slotsTaken(poll), serverFree ? 1 : 0);
  if (room < 1) {
    poll.issuesRead.delete(repo.toLowerCase());
    if (queued.length) poll.issuesRead.delete(QUEUE_READ);
    unread('it waits for room under the worker cap');
    waiting(true);
    noteHeld(poll, at, `held: ${cap.line}`);
    return null;
  }
  // The limits per scope hold each issue as its turn comes, once every repository's pull requests are read.
  return { room, waits: 'room under the worker cap' };
}
export type Candidates = ReturnType<typeof readCandidates>;
// The issues as the pick judges them (ready.mts pick): who labelled each, its files, its blockers and the pull request it stacks on.
function readCandidates({ repo, home, base, head, prs, cfg, poll, inside, names, ready, issues, free, board }: ReadyList, unaccepted: (n: number) => boolean) {
  const labeler = labelerOf(home, ready, poll);
  // The issues that hold it back, read on every read: closing a blocker need not change the issue's updatedAt.
  const blockers = (n: number) => holdingBlockers(home, n).map((b) => (b.ref.toLowerCase().startsWith(`${home.toLowerCase()}#`) ? { ...b, ref: b.ref.slice(home.length) } : b));
  // Where the repository has areas, each issue's files: the paths it names, resolved against the default branch's files (treeOf,
  // ready.mts filesOf); and the open pull requests' files, which count in their areas (areaScopes).
  const areas = areasOf(poll.cfg, repo);
  if (areas.length) readPrFiles(repo, prs, poll);
  const batchOn = inside && cfg.flow.batch.enabled;
  const files = areas.length || batchOn ? filesOf(treeOf(repo, head, base, poll)) : (_named: string[]): string[] => [];
  // The pull request a ready issue stacks on, where it is one of the three cases (stack.mts): the pull request of the open flow run of the
  // issue it follows, so one the watcher itself opened. An outside tracker's issue and a queued one do not stack. A stacked issue is held by
  // neither its blocker nor its Starts after line; one whose read fails stays blocked. occupied: the pull requests an open run, or an issue
  // picked in this read, stacks on already.
  const stackRuns = openFlowRuns().filter((r) => sameRepo(r.repo, repo));
  const occupied = new Set(stackRuns.flatMap((r) => stackParent(r) ?? []));
  const stackFor = (i: ListedIssue) => {
    if (!inside || i.queued !== undefined || !stacksOn(cfg)) return null;
    try {
      const lower = lowerOf({ repo, blockers: holdingBlockers(home, i.number), after: startsAfter(i.body) }, (n) => stackRuns.find((r) => r.issue === n && sameRepo(issueHome(r), home))?.pr ?? null);
      const stack = lower === null ? null : stackOn(prs, lower, { def: base, needsHuman: names.needsHuman, owned: (n) => stackRuns.some((r) => r.pr === n), occupied, bots: cfg.reviewBots.logins });
      // One that waits for the owner's yes leaves the pull request to another.
      if (stack && !unaccepted(i.number)) occupied.add(stack.parent);
      return stack;
    } catch (e) { note(poll, `${repo}#${i.number} stack`, `not stacked: ${message(e)}`, 'warn'); return null; }
  };
  const stacked = new Map<number, NonNullable<ReturnType<typeof stackFor>>>();
  // A queued issue's blockers were read with the queue: it comes here only once none holds it.
  const candidates = issues.map((i) => {
    const stack = free(i) ? stackFor(i) : null;
    if (stack) stacked.set(i.number, stack);
    return { number: i.number, labels: i.labels, files: files(paths(i.body)), body: i.body, ...(i.queued !== undefined ? { queued: i.queued, labeler: null, blockers: [] } : free(i) ? { labeler: labeler(i.number, i.updatedAt), blockers: stack ? [] : blockers(i.number), ...(stack ? { stacked: true as const } : {}) } : { labeler: null, blockers: [] }) };
  });
  const blockersRead = (i: ListedIssue) => (free(i) || i.queued !== undefined ? candidates.find((c) => c.number === i.number)?.blockers.map((b) => b.ref) ?? null : null);
  board(blockersRead);
  return { areas, batchOn, stacked, candidates, blockersRead };
}
// Why an issue starts on the first build candidate alone, else null.
const alone = (l: ReadyList, i: ListedIssue) => (retried(l, i) ? 'a retry' : taskRisk(l.home, i.labels.map((l) => l.name)) === 'critical' ? 'critical work' : null);
// Whether the flow flowOf names for an issue triages a ticket itself (a triage step): its body then needs no ready form. One whose flow
// cannot be picked keeps the ready check.
function triagesOf({ repo, clone, base, cfg, home, issues }: ReadyList, flowOf: (risk: Risk, labels: string[], at: ReturnType<typeof pickAt>) => string) {
  const known = new Map<string, boolean>();
  return (n: number): boolean => {
    const labels = issues.find((i) => i.number === n)?.labels.map((l) => l.name) ?? [], risk = taskRisk(home, labels);
    try {
      const at = pickAt(clone(), base, repo);
      const id = flowOf(risk, labels, at);
      if (!known.has(id)) known.set(id, triages(id, cfg.flow, at));
      return known.get(id)!;
    } catch { return false; }
  };
}
type PickOptions = Parameters<typeof pick>[1] & Required<Pick<Parameters<typeof pick>[1], 'areaRoom' | 'formless'>>;
// What the pick judges the issues by, each pull request and ticket a body's Starts after line names read once.
function pickOptions(l: ReadyList, limit: Limit, areas: Candidates['areas'], unaccepted: (n: number) => boolean): PickOptions {
  const { repo, cfg, poll, names } = l;
  // Each area's room under its own limits now, so an issue held there takes no slot of the worker cap from another area's.
  const areaRoom = areaScopes(poll, repo).map((s) => ({ area: s.area, ...scopeRoom([s], true) }));
  const pullStates = new Map<string, ReturnType<typeof pullState>>();
  const pull = (ref: string) => {
    const k = ref.toLowerCase();
    const known = pullStates.get(k);
    if (known !== undefined) return known;
    const state = pullState(ref);
    pullStates.set(k, state);
    return state;
  };
  const ticketHolds = new Map<string, string | null>();
  const ticket: PickOptions['ticket'] = (item) => {
    const k = `${item.ref.toLowerCase()} ${item.until}`;
    if (!ticketHolds.has(k)) ticketHolds.set(k, ticketHold(item));
    return ticketHolds.get(k) ?? null;
  };
  return { trusted: trustOf(l).labels, ...limit, now: Date.now(), pull, ticket, areas, areaRoom, labels: names, unaccepted, formless: triagesOf(l, (risk, labels, at) => pickReadyFlow(cfg, l.home, { risk, repo, paths: [], labels }, at).template) };
}
// A critical issue starts on the build role's first candidate or one within the bench margin, a retried one on the first alone, at
// no size's model. While none of its candidates has room it waits alone: they take no slot from the other issues and hold neither a kaizen run (hostWaits) nor a scheduled run (readyWaits).
// Only such an issue pick() would start waits so, read again next poll: one held for another reason keeps that reason.
// An open area keeps Infinity room in this pass so one held issue never hides another in the same area; an already-full area keeps 0.
function heldAlone(l: ReadyList, { candidates }: Candidates, options: PickOptions): number[] {
  const { repo, cfg, poll, issues, free, waits } = l;
  const { models: { build } } = cfg;
  const criticalBuild = cfg.models.levels?.build.critical ?? build;
  const criticalRoom = issues.some((i) => free(i) && alone(l, i) === 'critical work') ? hostRoom(poll, { build: criticalBuild, risk: 'critical', critical: true }) : null;
  const retryRoom = issues.some((i) => free(i) && alone(l, i) === 'a retry') ? hostRoom(poll, { build, retry: true }) : null;
  const waitsAlone = (i: ListedIssue) => { const kind = alone(l, i); return kind !== null && (kind === 'critical work' ? criticalRoom : retryRoom)?.fits === false; };
  const aloneCandidates = candidates.filter((c) => { const i = issues.find((i) => i.number === c.number); return i !== undefined && free(i) && waitsAlone(i); });
  const held = aloneCandidates.length
    ? pick(aloneCandidates, { ...options, room: Infinity, areaRoom: options.areaRoom.map((a) => ({ ...a, room: a.room < 1 ? 0 : Infinity })) }).picked
    : [];
  for (const i of issues.filter((i) => held.includes(i.number))) {
    poll.issuesRead.delete(i.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
    waits(i, tier(i), `${alone(l, i)} waits for ${alone(l, i) === 'critical work' ? 'the first build candidate or one within the bench margin' : 'the first build candidate'}: ${(alone(l, i) === 'critical work' ? criticalRoom : retryRoom)?.line}`);
  }
  return held;
}
// Batches (flow.batch, batch.mts): the issues that would start but for their blockers and the room, which stay with their run
// where it is the owner's queue, a stacked part, a retry, a model override or critical work, or where it has no class yet or its flow is still to refine it, which its run does
// first and then gives it back (runs/class.mts). So does one without the ready form where the batch's flow has no triage. A batch starts as its first issue, with that issue's turn and
// slot, and the files and risk of all; its other issues leave the pick and wait with it.
function planBatches(l: ReadyList, { areas, batchOn, stacked, candidates }: Candidates, options: PickOptions, held: number[]): Planned[] {
  const { repo, home, cfg, poll, issues, ref, free } = l;
  const untriaged = (i: ListedIssue) => {
    const labels = i.labels.map((l) => l.name), { risk, refine } = labelsOf(home);
    return labelRisk(labels, [risk]) === null || (options.formless(i.number) && labels.some((l) => sameLabel(l, refine)));
  };
  // An issue whose retry names a branch, or cannot be read, starts by itself.
  const asked = (n: number) => { const retry = retryOf(home, n, 'issue'); return retry === null || retry?.branch !== undefined; };
  const batchTriages = triagesOf(l, (risk) => cfg.flow.batch.flow[risk as keyof typeof cfg.flow.batch.flow]);
  const planned: Planned[] = batchOn ? (() => {
    const solo = new Set(issues.filter((i) => !free(i) || i.queued !== undefined || stacked.has(i.number) || held.includes(i.number) || untriaged(i) || retried(l, i) || asked(i.number) || overrideOf(l, i) || unbatched.has(ref(i.number))).map((i) => i.number));
    const eligible = new Set(pick(candidates.map((c) => ({ ...c, blockers: [] })), { ...options, formless: (n) => options.formless(n) && batchTriages(n), room: Infinity, areas: [], areaRoom: [] }).picked);
    let groups: number[][] = [];
    try { groups = handGroups(repo); } catch (e) { note(poll, 'batches', `groups started by hand not read: ${message(e)}`, 'warn'); }
    const hand = new Map(groups.flatMap((g, i) => g.map((n) => [n, `hand:${i}`] as const)));
    const startable = issues.filter((i) => eligible.has(i.number)).sort((a, b) => tier(a) - tier(b) || a.number - b.number);
    return groupBatches(startable.map((i) => ({ number: i.number, labels: i.labels.map((l) => l.name), milestone: milestoneOf(home, i), ...(hand.has(i.number) ? { group: hand.get(i.number)! } : {}), files: candidates.find((c) => c.number === i.number)?.files ?? [], risk: taskRisk(home, i.labels.map((l) => l.name)), blockers: candidates.find((c) => c.number === i.number)?.blockers.map((b) => b.ref) ?? [] })), cfg.flow.batch, solo, areas);
  })() : [];
  if (batchOn) try { recordPlan(repo, planned); } catch (e) { note(poll, 'batches', `not written: ${message(e)}`, 'error'); }
  return planned;
}
// Queues each issue the pick left out with why, and comments on those whose body fails the ready check.
function holdSkipped({ repo, home, poll, queued, labelled, ready, issues, waits, waiting }: ReadyList, { candidates }: Candidates, limit: Limit, skipped: ReturnType<typeof pick>['skipped'], trust: IssueTrust) {
  readyComments(home, issues, skipped.flatMap((s) => (s.problems ? [{ number: s.number, problems: s.problems }] : [])), { labelled, trust, ready }, poll);
  for (const { number, reason } of skipped) {
    // An area's room (it waits for room under area ...) holds no scheduled run, which counts in no area: its issue is read again at the next read.
    if (reason === `it waits for ${limit.waits}`) {
      waiting(true);
      poll.issuesRead.delete(repo.toLowerCase());
      if (queued.length) poll.issuesRead.delete(QUEUE_READ);
    }
    const i = issues.find((i) => i.number === number), c = candidates.find((c) => c.number === number);
    if (i && c) waits(i, tier(c), reason);
  }
}
// The tickets whose owner was asked for the yes at their listed state (askYes), by key.
const askedFor = new Map<string, string>();
// The tickets that wait for a refine run, at the listed state whose next read was asked for early, by key.
const refining = new Map<string, string>();
// Asks the owner for the yes to the text of each issue that waits for it alone (skipped), and of a blocked one whose text changed since its
// yes, once per change of the issue. Each is read as its start reads it, and one whose text does not count goes to the owner instead. Gives the
// issues that wait for the yes.
function askYes(l: ReadyList, skipped: ReturnType<typeof pick>['skipped'], unaccepted: (n: number) => boolean, trust: IssueTrust): number[] {
  const { repo, home, cfg, poll, names, ready, issues, free } = l;
  const changed = (i: ListedIssue) => free(i) && i.labels.some((l) => sameLabel(l.name, names.planAccepted)) && unaccepted(i.number) && wasAsked(home, i.number);
  return issues.filter((i) => skipped.some((s) => s.number === i.number && s.unaccepted) || changed(i)).flatMap((i) => {
    const n = i.number, at = `${key(home, n)} yes`, again = () => poll.issuesRead.delete(i.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
    if (askedFor.get(at) === i.updatedAt) return [n];
    try {
      const item = trackerOf(home).read(home, n, true);
      if (trust.waits(item)) {
        again();
        note(poll, at, 'not asked: a bot wrote or edited it, and the GitHub App bot login was not read this poll');
        return [];
      }
      if (!trust.counts(item)) { note(poll, at, textToOwner(home, n, item, ready, i.queued !== undefined)); return []; }
      const why = planWaits(home, item, labelRisk(item.labels.map((l) => l.name), [names.risk]), cfg, trust);
      if (why !== awaitsYes(names.planAccepted)) {
        // Not the owner's step. Read again at once, but only once per change: a refine run that cannot start yet waits for the usual read.
        if (why === null || refining.get(at) !== i.updatedAt) again();
        refining.set(at, i.updatedAt);
        return [];
      }
      askedFor.set(at, i.updatedAt);
    } catch (e) {
      again();
      note(poll, at, `not asked, tried again next poll: ${message(e)}`, 'warn');
    }
    return [n];
  });
}
// Notes each issue of home whose body fails the ready check, with its first problem (`<issue> ticket`), or whose text waits for the owner's yes by
// the planAccepted label (`<issue> plan`), as the owner's step (cedarloom todo), and ends each such step whose issue passed says waits on it no more, but
// for the plan a chain's next run waits for, which is followChains' to end.
export function readySteps(home: string, failing: { number: number; problems?: string[] }[], passed: (n: number) => boolean, poll: Pick<Poll, 'seen'>) {
  const at = (f: (typeof failing)[number]) => `${home}#${f.number} ${f.problems ? 'ticket' : 'plan'}`, open = new Set(failing.map((f) => at(f).toLowerCase()));
  for (const f of failing) {
    const { number } = f;
    note(poll, at(f), f.problems ? ownerStep(home, number, `its body fails the ready check: ${f.problems[0]}`) : acceptStep(home, number), 'info', 'owner');
  }
  const prefix = `${home}#`.toLowerCase(), links = chainLinks(home);
  for (const n of notes.values()) {
    const at = n.key.toLowerCase(), number = at.startsWith(prefix) ? /^(\d+) (?:ticket|plan)$/.exec(at.slice(prefix.length))?.[1] : undefined;
    if (n.hold !== 'owner' || number === undefined || open.has(at) || !passed(Number(number)) || (at.endsWith(' plan') && links.has(key(home, Number(number))))) continue;
    note(poll, n.key, NO_STEP);
  }
}
// Reads the ready issues of home and queues the start of each it picks.
export function pollTracker(input: ReadyInput) {
  const l = readyList(input);
  // A labelled read names every ready issue, so one it leaves out waits on the check no more; a queue-only read names the queue's alone.
  const gone = (n: number) => input.labelled && !l?.issues.some((i) => i.number === n);
  if (!l) return readySteps(input.home, [], gone, input.poll);
  const trust = trustOf(l);
  const waitsYes = (n: number) => l.issues.some((i) => i.number === n && unaccepted(l.home, i, l.cfg, trust));
  const limit = readyRoom(l);
  // Without room no issue is picked: a step ends whose body passes now and whose text waits for no yes, and a text asked for already is the
  // owner's step again, as once a hold is released.
  if (!limit) {
    const links = chainLinks(l.home), plans = l.issues.filter((i) => typeof waitingPlan(l.home, i, l.cfg, links.get(key(l.home, i.number)), true) !== 'string');
    return readySteps(l.home, plans.filter((i) => !holdingBlockers(l.home, i.number).length).map(({ number }) => ({ number })), (n) => gone(n) || l.issues.some((i) => i.number === n && !readyProblems(i.body).length && !plans.includes(i)), l.poll);
  }
  const { poll, at, issues, startOf, prs, ref, waits } = l;
  const c = readCandidates(l, waitsYes);
  const { candidates } = c;
  const options = pickOptions(l, limit, c.areas, waitsYes);
  const pulled = issues.filter((i) => i.queued === undefined && prs.some((p) => p.number === pulledBy.get(ref(i.number))));
  for (const i of pulled) waits(i, tier(i), 'an open pull request closes it');
  const held = [...pulled.map((i) => i.number), ...heldAlone(l, { ...c, candidates: candidates.filter((x) => !pulled.some((i) => i.number === x.number)) }, options)];
  const planned = planBatches(l, c, options, held);
  const leads = new Map(planned.map((b) => [b.issues[0]!, b])), mates = new Map(planned.flatMap((b) => b.issues.slice(1).map((n) => [n, b.issues[0]!] as const)));
  const unit = candidates.filter((c) => !held.includes(c.number) && !mates.has(c.number)).map((c) => { const b = leads.get(c.number); return b ? { ...c, blockers: [], files: b.files } : c; });
  const { picked, skipped } = pick(unit, options);
  for (const [n, lead] of mates) { const why = skipped.find((s) => s.number === lead); if (why) skipped.push({ number: n, reason: `batched with #${lead}: ${why.reason}` }); }
  holdSkipped(l, c, limit, skipped, trust);
  readySteps(l.home, [...skipped.flatMap((s) => (s.problems ? [{ number: s.number, problems: s.problems }] : [])), ...askYes(l, skipped, waitsYes, trust).map((number) => ({ number }))], (n) => input.labelled || l.issues.some((i) => i.number === n), l.poll);
  if (!picked.length) return note(poll, at, 'none picked');
  note(poll, at, `picked ${picked.map((n) => `#${n}`).join(', ')}`);
  // The issues this poll started a worker for, which leave ready.json.
  const started: number[] = [];
  for (const n of picked) {
    const issue = issues.find((i) => i.number === n);
    const candidate = unit.find((i) => i.number === n);
    if (!issue || !candidate) continue;
    const s: ReadyStart = { l, c, trust, issue, files: candidate.files, group: leads.get(n), started };
    queue(poll, startOf(issue, tier(candidate)), (hold) => startReady(s, hold));
  }
}
// The milestone of an issue of home, read once per change of the issue; null for none or an unread one, which only keeps it from grouping by it.
const milestones = new Map<string, string | null>();
const MILESTONES_KEPT = 2000;
function milestoneOf(home: string, i: { number: number; updatedAt: string }): string | null {
  const at = `${key(home, i.number)}@${i.updatedAt}`;
  if (!milestones.has(at)) { if (milestones.size >= MILESTONES_KEPT) milestones.clear(); try { milestones.set(at, trackerOf(home).view(home, i.number).milestone); } catch { return null; } }
  return milestones.get(at) ?? null;
}
// One comment per body version on each issue whose body fails the ready check, its problems fenced: an edited body is checked again on
// the next read. The issue is read as its start reads it, and one whose text does not count (trust) goes to the owner instead, unless
// it may be the App bot's: it is read again on the next poll, its labels kept.
// ready-comments.json keeps the versions commented on across restarts; a labelled read drops the issues it no longer lists. A failed
// comment is tried again on the next read; an unreadable file starts over, so each failing issue gets its comment again.
function readyComments(repo: string, issues: { number: number; body: string; queued?: number }[], failing: { number: number; problems: string[] }[], { labelled, trust, ready }: { labelled: boolean; trust: IssueTrust; ready: string }, poll: Poll) {
  let all: Record<string, Record<string, string>> = {};
  try {
    const kept = readJson<unknown>(READY_COMMENTS, {});
    if (kept && typeof kept === 'object' && !Array.isArray(kept)) all = kept as typeof all;
  } catch { /* starts over */ }
  const mine = Object.fromEntries(Object.entries(all[repo.toLowerCase()] ?? {}).filter(([n]) => !labelled || issues.some((i) => String(i.number) === n)));
  for (const { number, problems } of failing) {
    const issue = issues.find((i) => i.number === number);
    const hash = createHash('sha256').update(issue?.body ?? '').digest('hex');
    if (mine[number] === hash) continue;
    const text = `No CedarLoom worker starts for this issue yet: its body fails the ready check.\n\n${fenced(problems.join('\n'))}\n\nEdit the body to fix them, and the watcher checks it again on its next ready read.`;
    try {
      const item = trackerOf(repo).read(repo, number, true);
      if (trust.waits(item)) {
        poll.issuesRead.delete(issue?.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        note(poll, `${key(repo, number)} ready check`, 'not commented: a bot wrote or edited it, and the GitHub App bot login was not read this poll');
        continue;
      }
      if (!trust.counts(item)) {
        note(poll, `${key(repo, number)} ready check`, textToOwner(repo, number, item, ready, issue?.queued !== undefined));
        continue;
      }
      trackerOf(repo).comment(repo, number, agentPost(text));
      mine[number] = hash;
    } catch (e) { note(poll, `${key(repo, number)} ready check`, `comment failed: ${message(e)}`, 'warn'); }
  }
  try { writeJson(READY_COMMENTS, { ...all, [repo.toLowerCase()]: mine }); } catch (e) { note(poll, 'ready comments', `not written: ${message(e)}`, 'error'); }
}
// The files of repo's default branch base at its head commit, read once per head, on each read where the head is unknown: one REST
// call for the whole tree.
// shortcut: GitHub truncates a tree past 100,000 entries; a path an issue names beyond them names no file or a new one.
function treeOf(repo: string, head: string | undefined, base: string, poll: Pick<Poll, 'trees'>): string[] {
  const kept = (poll.trees ??= new Map()).get(repo.toLowerCase());
  if (head !== undefined && kept?.head === head) return kept.files;
  const tracked = repositoryOf(repo).treeFiles(repo, head ?? base);
  if (head !== undefined) poll.trees.set(repo.toLowerCase(), { head, files: tracked });
  return tracked;
}
// The files each open pull request changes, into prFiles: one read per poll for those whose head is not read yet, kept by head.
export function readPrFiles(repo: string, prs: Pick<Pr, 'number' | 'headRefOid'>[], poll: Pick<Poll, 'prFiles'>): void {
  const unread = prs.filter((pr) => poll.prFiles.get(key(repo, pr.number))?.head !== pr.headRefOid);
  if (unread.length) for (const got of repositoryOf(repo).headFiles(repo, unread.map((pr) => pr.number))) poll.prFiles.set(key(repo, got.number), { head: got.head, files: got.files });
  const open = new Set(prs.map((pr) => key(repo, pr.number)));
  for (const k of poll.prFiles.keys()) if (k.startsWith(`${repo.toLowerCase()}#`) && !open.has(k)) poll.prFiles.delete(k);
}
// The state of pull request ref (owner/repo#number), read on every ready read: a merge need not change the issue that waits for it. A
// failed read (a number that is no pull request, a repository it cannot read, a rate limit) gives its error's first line, so it holds
// only the issue that names the pull request; the rate gate keeps its own wait.
function pullState(ref: string): 'merged' | 'open' | 'closed' | { unread: string } {
  const [, repo = '', n = ''] = /^(.+)#(\d+)$/.exec(ref) ?? [];
  try {
    const { state, merged } = repositoryOf(repo).pullRequestState(repo, n);
    return merged ? 'merged' : state === 'open' ? 'open' : 'closed';
  } catch (e) { return { unread: String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n')[0] ?? '' }; }
}
