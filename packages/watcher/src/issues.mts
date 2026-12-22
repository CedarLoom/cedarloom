// The ready issues of a repository (pollIssues): the flow runs it queues for them, and the comments on ready issues whose body
// fails the ready spec (readyComments); and its shape issues (pollShape), each started as a flow run.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CHAIN_GO_ON, FlowValidationError, issueRisk } from '@cedarloom/config/flow';
import type { TerminalOutcome } from '@cedarloom/contracts/trigger-events';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { groupBatches, sizeOfAll, type Planned } from './batch.mts';
import { handGroups, recordPlan, settleHand } from './batch-command.mts';
import type { Selected } from '@cedarloom/config/flow-select';
import { runs } from '@cedarloom/hosts/registry';
import type { Editor, Item, LabelHistory, Post } from '@cedarloom/contracts/tracker';
import { type Usage } from '@cedarloom/config/account-usage';
import { authorLogin, trusts } from '@cedarloom/shared/precheck';
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { buildFor, configFacts, levelAt, overrideLabel, type Facts } from '@cedarloom/config/config';
import { read as readTasks } from './tasks.mts';
import { keysOf } from './caps.mts';
import { classModels, labelSources, resolveRunModels, shownIgnored, storedSources, type OverrideStep, type RunModels, type Source } from '@cedarloom/config/model-override';
import { clearExpired, expired, readOverrides, storedOf, type Stored } from './overrides.mts';
import { doneLines, goal, size, startsAfter } from '@cedarloom/shared/issue-text';
import { lowerOf, stackOn, stacksOn } from './stack.mts';
import { fold } from '@cedarloom/shared/fold';
import { areasOf, scopeRoom, sessionOf } from '@cedarloom/shared/order';
import { busyServers, planRoutine, serverOf, type AnyCandidate } from './model-servers.mts';
import { refOf } from './queue.mts';
import { branchOf, branchStem, filesOf, labelRisk, paths, pick, outsideTrust, priority, PRIORITIES, tier, workerBrief } from './ready.mts';
import { claimOf, staleClaim, staleComment } from '@cedarloom/shared/claim';
import { fenced, TOOK, type Pr } from './watch.mts';
import { addLabel, ALERTS, TASKS, askOf, branchKey, comment, type Config, dropLabel, edited, homeOf, key, labelsOf, log, message, note, noteHeld, ownRepository, type Poll, type Queued, readJson, READY, READY_COMMENTS, record, repoConfig, repositoryOf, type Role, sameLabel, trackerOf, UNSETTLED, WORKER, writeJson } from './common.mts';
import { admitted, areaScopes, hostRoom, queue, QUEUE_READ, scopeHeld } from './starts.mts';
import { defaulted, headOf, labelTimes, ownerAnswer, ownerIssue, RETRY, RETRY_BRANCH, retryOnce, retryPost, toOwner, withBot } from './ends.mts';
import { issueText, type Handled } from './alerts.mts';
import { readyHold } from './start-points.mts';
import { listRuns, MAX_CHAIN_DEPTH, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { alertsOf, batchIssuesOf, CANCELLED, isFlowRun, issueHome, openFlowRuns, pickAt, pickTemplate, redOf, runDrafts, runFilesOf, stackParent, startFlowRun } from './flow-runner.mts';
import { FlowNotFoundError } from '@cedarloom/flow/flows';
import { holdsHuman, ownerCleared } from '@cedarloom/config/verdict';
import { filedPlan } from './runs.mts';
import { redRunEnded } from './red.mts';
import { sameRepo } from '@cedarloom/shared/repository';

// The config facts of a worker brief for the build candidate admitted() picked (config.mts configFacts), with the usage reading
// it picked by, none without one, as startWorker then starts nothing. cfg is the loader's JSON of the whole resolved config, of
// which Config types what the watcher reads.
export const factsOf = (cfg: Config, { candidate, usage }: { candidate: AnyCandidate | null; usage?: Usage }) => (candidate && usage ? configFacts(cfg as unknown as Facts, candidate.agent, usage) : '');
// Where the default trigger build is on (flow.triggers.build): one flow run per open issue with its label that a person with write access marked ready, no open
// issue blocks and no item of its Starts after line holds (ready.mts pick), as many as the cap and the scopes' limits allow. Each picked issue is queued in the start order (startAll), which starts its run or holds it. The run's thread holds only the
// issue text whose author trusted (ready.mts workerBrief), and an issue whose body's author is not trusted starts nothing. An issue is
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
  pollTracker(repo, repo, clone, base, head, prs, cfg, writes, poll, queued.filter((q) => q.tracker === undefined), labelled);
  for (const group of trackers.values()) pollTracker(repo, group[0]?.tracker ?? repo, clone, base, head, prs, cfg, () => false, poll, group, false);
}
// The ready issues of home, the repository itself or an outside tracker whose issues build in repo.
function pollTracker(repo: string, home: string, clone: () => string, base: string, head: string | undefined, prs: Pr[], cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll, queued: Queued[], labelled: boolean) {
  const { trustedAuthors, models: { build } } = cfg;
  const inside = sameRepo(home, repo);
  // An issue as its queue entry writes it.
  const ref = (n: number) => refOf(home, n, queued[0]?.key === true);
  const names = labelsOf(repo);
  const ready = names.ready;
  const at = `${home} ready issues`;
  // The repository's planned batches (batches.json) go where batches are off or no issue is ready.
  const clearPlan = () => { if (inside) try { recordPlan(repo, []); } catch (e) { note(poll, 'batches', `not written: ${message(e)}`, 'error'); } };
  if (!cfg.flow.batch.enabled) clearPlan();
  // Set again below while a pickable issue waits, true once one waits for the host limit, false for a limit of its scope only; such
  // an issue is read again on the next poll.
  const waiting = (host: boolean) => { if (host || !poll.readyWaits.has(repo.toLowerCase())) poll.readyWaits.set(repo.toLowerCase(), host); };
  if (labelled) createLabels(repo, [[ready, 'Ready for a CedarLoom worker'], ...PRIORITIES], poll);
  const listed = labelled ? trackerOf(repo).list(repo, { state: 'open', label: ready, limit: 100 }) : [];
  // shortcut: the newest 100 ready issues only; page through gh api once a repository keeps more ready.
  // An issue a build worker of jobs.json or an open flow run holds is not read again, also one whose claim was not labelled.
  const taken = takenIn(home);
  // An outside tracker's issue whose worker's or trigger's pull request is open waits for it: no Closes line of the repository links the two.
  const building = (n: number) => !inside && prs.some((pr) => !pr.isCrossRepository && new RegExp(`^(?:(?:feat|fix)/${branchStem(home, n)}-|cedarloom/[a-z0-9-]+/${branchStem(home, n)}$)`).test(pr.headRefName));
  for (const q of queued.filter((q) => building(q.number))) noteHeld(poll, `queue ${ref(q.number)}`, `held: an open pull request of ${repo} builds it`);
  const issues: (Omit<Queued, 'queued'> & { queued?: number })[] = [...queued, ...listed.filter((i) => !queued.some((q) => q.number === i.number))].filter((i) => !taken.has(i.number) && !building(i.number));
  const free = (i: (typeof issues)[number]) => !i.labels.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l.name, name)));
  // A labelled read into ready.json (a queue-only read lists no labelled issue), without the issues a worker took, each with its
  // labels, risk class, Goal line and the first line of each Done when item; blockers null where it read none (a held issue, or no room). An unreadable file is this file's own cache, so it starts over.
  // shortcut: a repository whose ready issues are no longer read keeps its last entry, with its read time; drop it when that misleads.
  const board = (blockersOf: (i: (typeof issues)[number]) => string[] | null, started: number[] = []) => {
    if (!labelled) return;
    let kept: unknown = {};
    try { kept = readJson(READY, {}); } catch { /* starts over */ }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
    const others = kept as Record<string, unknown>;
    const entry = { repo, read: new Date().toISOString(), issues: issues.filter((i) => !started.includes(i.number)).map((i) => ({ number: i.number, title: i.title, priority: priority(i.labels), size: size(i.body), labels: i.labels.map((l) => l.name), assignees: i.assignees ?? [], risk: issueRisk(i.body), goal: goal(i.body), done: doneLines(i.body), blockers: blockersOf(i) })) };
    try { writeJson(READY, { ...others, [repo.toLowerCase()]: entry }); } catch (e) { note(poll, 'ready', `not written: ${message(e)}`, 'error'); }
  };
  board(() => null);
  if (!issues.length) { clearPlan(); return note(poll, at, 'none'); }
  // An issue as a ready start of the start order; waits: one held at this read, with why.
  const startOf = (i: (typeof issues)[number], t: number) => ({ repo, work: 'ready' as const, at: ref(i.number), number: i.number, title: i.title, tier: t, age: i.createdAt, ...(i.queued === undefined ? {} : { queued: i.queued }), ...(i.head ? { head: i.head } : {}) });
  const waits = (i: (typeof issues)[number], t: number, why: string) => queue(poll, startOf(i, t), (hold) => hold(`not picked: ${why}`));
  // A deferred issue is never picked: it waits for its label, not for room.
  const parked = (i: (typeof issues)[number]) => i.labels.some((l) => sameLabel(l.name, names.deferred));
  const onHold = `it is on hold (${names.deferred})`;
  const unread = (why: string) => { for (const i of issues.filter(free)) waits(i, tier(i), parked(i) ? onHold : why); };
  // Issues all held, or all on hold, ask for no room: the host's capacity waits and the ready read's are left alone.
  if (!issues.some((i) => free(i) && !parked(i))) {
    for (const i of issues.filter((i) => free(i) && parked(i))) waits(i, tier(i), onHold);
    return noteHeld(poll, at, `${issues.length} held`);
  }
  // Each issue takes a slot. A start needs room for one worker: without it now, there is none later in this poll. Every build candidate
  // counts, a size's included: each issue's start checks its own.
  const allCandidates = cfg.models.levels?.build
    ? [...new Map(RISKS.flatMap((r) => [...cfg.models.levels!.build[r].candidates, ...(cfg.models.levels!.build[r].sized ?? [])]).map((c) => [JSON.stringify(c), c])).values()]
    : [...build.candidates, ...(build.sized ?? [])];
  const { byRisk: _byRisk, ...flatBuild } = build;
  const repoSession = sessionOf(cfg.watch, repo, cfg.session);
  const routineCandidates = cfg.models.levels?.build.routine.candidates ?? build.candidates;
  const serverFree = planRoutine({
    risk: 'routine',
    candidates: routineCandidates,
    servers: cfg.modelServers,
    pools: poll.serverPools,
    busy: busyServers(poll),
  }).eligible;
  // A models.build that names no candidate at all waits for no room: each issue's start holds it alone.
  const cap = (allCandidates.length ? admitted : hostRoom)(poll, { build: { ...flatBuild, candidates: allCandidates }, session: repoSession });
  const room = allCandidates.length ? Math.max(cap.limit - poll.running.size, serverFree ? 1 : 0) : Infinity;
  if (room < 1) {
    poll.issuesRead.delete(repo.toLowerCase());
    if (queued.length) poll.issuesRead.delete(QUEUE_READ);
    unread('it waits for room under the worker cap');
    waiting(true);
    return noteHeld(poll, at, `held: ${cap.line}`);
  }
  // The limits per scope hold each issue as its turn comes, once every repository's pull requests are read.
  const limit = { room, waits: 'room under the worker cap' };
  const labeler = labelerOf(home, ready, poll);
  // The open issues that block it, read on every read: closing a blocker need not change the issue's updatedAt.
  const blockers = (n: number) => openBlockers(home, n).map((b) => (b.toLowerCase().startsWith(`${home.toLowerCase()}#`) ? b.slice(home.length) : b));
  // Where the repository has areas, each issue's files: the paths it names, resolved against the default branch's files (treeOf,
  // ready.mts filesOf); and the open pull requests' files, which count in their areas (areaScopes).
  const areas = areasOf(poll.cfg.watch, repo);
  if (areas.length) readPrFiles(repo, prs, poll);
  const batchOn = inside && cfg.flow.batch.enabled;
  const files = areas.length || batchOn ? filesOf(treeOf(repo, head, base, poll)) : (_named: string[]): string[] => [];
  // The pull request a ready issue stacks on, where it is one of the three cases (stack.mts): the pull request of the open flow run of the
  // issue it follows, so one the watcher itself opened. An outside tracker's issue and a queued one do not stack. A stacked issue is held by
  // neither its blocker nor its Starts after line; one whose read fails stays blocked. occupied: the pull requests an open run, or an issue
  // picked in this read, stacks on already.
  const stackRuns = openFlowRuns().filter((r) => sameRepo(r.repo, repo));
  const occupied = new Set(stackRuns.flatMap((r) => stackParent(r) ?? []));
  const stackFor = (i: (typeof issues)[number]) => {
    if (!inside || i.queued !== undefined || !stacksOn(cfg)) return null;
    try {
      const lower = lowerOf({ repo, blockers: openBlockers(home, i.number), after: startsAfter(i.body) }, (n) => stackRuns.find((r) => r.issue === n && sameRepo(issueHome(r), home))?.pr ?? null);
      const stack = lower === null ? null : stackOn(prs, lower, { def: base, needsHuman: names.needsHuman, owned: (n) => stackRuns.some((r) => r.pr === n), occupied, bots: cfg.reviewBots.logins });
      if (stack) occupied.add(stack.parent);
      return stack;
    } catch (e) { note(poll, `${repo}#${i.number} stack`, `not stacked: ${message(e)}`, 'warn'); return null; }
  };
  const stacked = new Map<number, NonNullable<ReturnType<typeof stackFor>>>();
  // A queued issue's blockers were read with the queue: it comes here only once none is open.
  const candidates = issues.map((i) => {
    const stack = free(i) ? stackFor(i) : null;
    if (stack) stacked.set(i.number, stack);
    return { number: i.number, labels: i.labels, files: files(paths(i.body)), body: i.body, ...(i.queued !== undefined ? { queued: i.queued, labeler: null, blockers: [] } : free(i) ? { labeler: labeler(i.number, i.updatedAt), blockers: stack ? [] : blockers(i.number), ...(stack ? { stacked: true as const } : {}) } : { labeler: null, blockers: [] }) };
  });
  const blockersRead = (i: (typeof issues)[number]) => (free(i) || i.queued !== undefined ? candidates.find((c) => c.number === i.number)?.blockers ?? null : null);
  board(blockersRead);
  // Each area's room under its own limits now, so an issue held there takes no slot of the worker cap from another area's.
  const areaRoom = areaScopes(poll, repo).map((s) => ({ area: s.area, ...scopeRoom([s], true) }));
  // Whether an issue has the watcher's retry comment (retryOnce), read again only once the issue changed, as a new comment changes it.
  // A failed read holds that issue alone as a retry for this poll, so it neither stops the other issues' starts nor loses an escalation.
  // An outside tracker's issue gets none: its comments' authors are that tracker's accounts, never the watcher's login.
  const retried = (i: (typeof issues)[number]) => {
    if (!inside) return false;
    const at = key(home, i.number);
    const known = poll.retried.get(at);
    if (known?.updatedAt === i.updatedAt) return known.retry;
    let retry: boolean;
    try {
      retry = trackerOf(home).comments(home, i.number, false).some((p) => retryPost(p.author, p.body, poll.self ?? ''));
    } catch (e) {
      log(`${ref(i.number)}: comments not read, taken as a retry this poll: ${message(e)}`, 'warn');
      return true;
    }
    poll.retried.set(at, { updatedAt: i.updatedAt, retry });
    return retry;
  };
  // A critical issue starts on the build role's first candidate or one within the bench margin, a retried one on the first alone, at
  // no size's model. While none of its candidates has room it waits alone: they take no slot from the other issues and hold neither a leftover run (hostWaits) nor a scheduled run (readyWaits).
  // Only such an issue pick() would start waits so, read again next poll: one held for another reason keeps that reason.
  // An open area keeps Infinity room in this pass so one held issue never hides another in the same area; an already-full area keeps 0.
  const alone = (i: (typeof issues)[number]) => (retried(i) ? 'a retry' : taskRisk(home, inside, i.number, i.body, i.labels.map((l) => l.name), poll) === 'critical' ? 'critical work' : null);
  const overrideOf = (i: (typeof issues)[number]) => i.labels.some((l) => isOverrideLabel(home, l.name)) || (() => { try { const o = storedOf(readOverrides(), ref(i.number)); return o !== undefined && !expired(o, Date.now()); } catch { return true; } })();
  // The risk class of an issue whose build list names no candidate, which waits alone too unless it has a model override; else null.
  const emptied = (i: (typeof issues)[number]) => {
    const risk = taskRisk(home, inside, i.number, i.body, i.labels.map((l) => l.name), poll), level = cfg.models.levels?.build[risk] ?? build;
    return level.candidates.length || (alone(i) === null && buildFor(level, size(i.body)).candidates.length) || overrideOf(i) ? null : risk;
  };
  const pullStates = new Map<string, ReturnType<typeof pullState>>();
  const pull = (ref: string) => {
    const k = ref.toLowerCase();
    const known = pullStates.get(k);
    if (known !== undefined) return known;
    const state = pullState(ref);
    pullStates.set(k, state);
    return state;
  };
  const options = { trusted: writes, ...limit, now: Date.now(), pull, areas, areaRoom, labels: names };
  const criticalBuild = cfg.models.levels?.build.critical ?? build;
  const criticalRoom = issues.some((i) => free(i) && alone(i) === 'critical work') ? hostRoom(poll, { build: criticalBuild, risk: 'critical', critical: true }) : null;
  const retryRoom = issues.some((i) => free(i) && alone(i) === 'a retry') ? hostRoom(poll, { build, retry: true }) : null;
  const waitsAlone = (i: (typeof issues)[number]) => { const kind = alone(i); return kind !== null && (kind === 'critical work' ? criticalRoom : retryRoom)?.fits === false; };
  const aloneCandidates = candidates.filter((c) => { const i = issues.find((i) => i.number === c.number); return i !== undefined && free(i) && (emptied(i) !== null || waitsAlone(i)); });
  const held = aloneCandidates.length
    ? pick(aloneCandidates, { ...options, room: Infinity, areaRoom: areaRoom.map((a) => ({ ...a, room: a.room < 1 ? 0 : Infinity })) }).picked
    : [];
  for (const i of issues.filter((i) => held.includes(i.number))) {
    poll.issuesRead.delete(i.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
    const none = emptied(i);
    waits(i, tier(i), none ? `models.build names no candidate for ${none} work` : `${alone(i)} waits for ${alone(i) === 'critical work' ? 'the first build candidate or one within the bench margin' : 'the first build candidate'}: ${(alone(i) === 'critical work' ? criticalRoom : retryRoom)?.line}`);
  }
  // Batches (flow.batch, batch.mts): the issues that would start but for their open blockers and the room, which stay with their run
  // where it is the owner's queue, a stacked part, a retry, a model override or critical work. A batch starts as its first issue, with that issue's turn and
  // slot, and the files and risk of all; its other issues leave the pick and wait with it.
  const planned: Planned[] = batchOn ? (() => {
    const solo = new Set(issues.filter((i) => !free(i) || i.queued !== undefined || stacked.has(i.number) || held.includes(i.number) || emptied(i) !== null || retried(i) || overrideOf(i) || unbatched.has(ref(i.number))).map((i) => i.number));
    const eligible = new Set(pick(candidates.map((c) => ({ ...c, blockers: [] })), { ...options, room: Infinity, areas: [], areaRoom: [] }).picked);
    let groups: number[][] = [];
    try { groups = handGroups(repo); } catch (e) { note(poll, 'batches', `groups started by hand not read: ${message(e)}`, 'warn'); }
    const hand = new Map(groups.flatMap((g, i) => g.map((n) => [n, `hand:${i}`] as const)));
    const startable = issues.filter((i) => eligible.has(i.number)).sort((a, b) => tier(a) - tier(b) || a.number - b.number);
    return groupBatches(startable.map((i) => ({ number: i.number, labels: i.labels.map((l) => l.name), milestone: milestoneOf(home, i), ...(hand.has(i.number) ? { group: hand.get(i.number)! } : {}), files: candidates.find((c) => c.number === i.number)?.files ?? [], risk: taskRisk(home, inside, i.number, i.body, i.labels.map((l) => l.name), poll), blockers: candidates.find((c) => c.number === i.number)?.blockers ?? [] })), cfg.flow.batch, solo, areas);
  })() : [];
  if (batchOn) try { recordPlan(repo, planned); } catch (e) { note(poll, 'batches', `not written: ${message(e)}`, 'error'); }
  const leads = new Map(planned.map((b) => [b.issues[0]!, b])), mates = new Map(planned.flatMap((b) => b.issues.slice(1).map((n) => [n, b.issues[0]!] as const)));
  const unit = candidates.filter((c) => !held.includes(c.number) && !mates.has(c.number)).map((c) => { const b = leads.get(c.number); return b ? { ...c, blockers: [], files: b.files } : c; });
  const { picked, skipped } = pick(unit, options);
  for (const [n, lead] of mates) { const why = skipped.find((s) => s.number === lead); if (why) skipped.push({ number: n, reason: `batched with #${lead}: ${why.reason}` }); }
  // The App bot posts in the repository's own tracker only.
  const appBot = inside && cfg.providers.issues === 'github';
  const byPolicy = trusts({ trustedAuthors: withBot(trustedAuthors, appBot ? poll.appBot : null) }, writes);
  // An outside tracker's text counts by outsideTrust (ready.mts); the repository's own tracker needs no editor check, as only the author
  // and users with write access edit another's text there.
  const trusted = inside ? byPolicy : outsideTrust(byPolicy);
  // A bot's body while the App bot login is unread may be the App's: it waits for the next poll, its labels kept.
  const appPending = (item: Post) => appBot && poll.appBot === undefined && authorLogin(item.author).endsWith('[bot]');
  readyComments(home, issues, skipped.flatMap((s) => (s.problems ? [{ number: s.number, problems: s.problems }] : [])), { labelled, trusted, appPending, ready, outside: !inside }, poll);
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
  if (!picked.length) return note(poll, at, 'none picked');
  note(poll, at, `picked ${picked.map((n) => `#${n}`).join(', ')}`);
  // The issues this poll started a worker for, which leave ready.json.
  const started: number[] = [];
  for (const n of picked) {
    const issue = issues.find((i) => i.number === n);
    const candidate = unit.find((i) => i.number === n);
    if (!issue || !candidate) continue;
    // Checked as its turn comes: the starts before it in the order took their slots.
    queue(poll, startOf(issue, tier(candidate)), (hold) => {
      // It starts on its size's build candidates, where models.build names some, critical work on the first candidate or one within the
      // bench margin, and a retry (the watcher's retry comment), also of critical work, on the first alone, so a retry runs on another model than the one that
      // failed only where that is the first. A size none of whose candidates can run waits alone: it holds neither a leftover run
      // (hostWaits) nor a scheduled run (readyWaits).
      const group = leads.get(n);
      const sized = sizeOfAll([issue.body, ...(group?.issues.slice(1).map((m) => issues.find((i) => i.number === m)?.body ?? '') ?? [])].map(size));
      const risk = higher(taskRisk(home, inside, n, issue.body, issue.labels.map((l) => l.name), poll), group?.risk);
      const risky = risk === 'critical';
      const retry = retried(issue);
      const levelBuild = cfg.models.levels?.build[risk] ?? build;
      const own = risky || retry ? levelBuild : buildFor(levelBuild, sized);
      const none = !own.candidates.length && !overrideOf(issue);
      if (none || (own !== levelBuild && !own.candidates.some((c) => (risk === 'routine' && serverOf(c, poll.cfg.modelServers) !== null) || (serverOf(c, poll.cfg.modelServers) === null && runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))))) {
        poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        if (group) unbatched.add(ref(n));
        return hold(none ? `not picked: models.build names no candidate for ${risk} work` : `not picked: models.build names no size ${sized} candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has no refusal that holds`);
      }
      // Critical work and a retry that find the first candidate taken by an earlier start of this poll wait alone, as held ones do:
      // they hold neither a leftover run (hostWaits, which admitted() adds) nor a scheduled run (readyWaits).
      const first = risky || retry;
      const issueRole: Role = { build: own, risk, session: repoSession, ...(risky ? { critical: true } : {}), ...(retry ? { retry: true } : {}) };
      const now = (first || !own.candidates.length ? hostRoom : admitted)(poll, issueRole);
      // An issue with an override label or a stored override waits on its override's room, checked once its labels are read (runModels);
      // an unreadable overrides.json counts as one, and its read holds the start there.
      const overridden = overrideOf(issue);
      const limit = now.fits || overridden ? scopeHeld(poll, repo, true, candidate.files) : null;
      if ((!now.fits && !overridden) || limit) {
        // An area's room holds no scheduled run, which counts in no area: its issue is read again at the next read.
        if (!limit?.startsWith('area ')) {
          poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
          if (now.fits || (!first && own.candidates.length)) waiting(!now.fits);
        }
        return hold(`not picked: it waits for room under ${limit ?? 'the worker cap'}`);
      }
      // Read again as it starts: its text, author and state now, not those of the listing.
      const item = trackerOf(home).read(home, n, !inside);
      // A transferred issue redirects to its new repository, whose trust this read does not decide.
      if (item.pullRequest || item.number !== n || item.state !== 'OPEN' || !sameRepo(item.repo, home)) return hold(`not started: it is no longer an open issue of ${home}`, null);
      // Its labels now: a session that claimed it, the owner who took it or took its label off since the listing holds it.
      const has = item.labels.map((l) => l.name.toLowerCase());
      const claimed = [names.session, names.needsHuman, names.deferred].find((l) => has.includes(l.toLowerCase()));
      if (claimed || (issue.queued === undefined && !has.includes(ready.toLowerCase()))) return hold(`not started: ${claimed ? `it has ${claimed}` : `it no longer has ${ready}`}`, null);
      // Re-check Risk from the freshly read body and labels, which the run starts at. A batch's other issues are read again as well: one no
      // longer open, ready, unclaimed, trusted or below critical stays out of the batch and goes back to its own run.
      const leadRisk = taskRisk(home, inside, n, item.body, item.labels.map((l) => l.name), poll);
      const found = leadRisk === 'critical' || !group ? [] : group.issues.slice(1).flatMap((m) => {
        try {
          const it = trackerOf(home).read(home, m, false), h = it.labels.map((l) => l.name.toLowerCase());
          const ok = !it.pullRequest && it.number === m && it.state === 'OPEN' && sameRepo(it.repo, home) && h.includes(ready.toLowerCase()) && ![names.session, names.needsHuman, names.deferred].some((l) => h.includes(l.toLowerCase())) && trusted(it) && !appPending(it);
          const itRisk = ok ? taskRisk(home, inside, m, it.body, it.labels.map((l) => l.name), poll) : 'critical';
          if (itRisk === 'critical') return [];
          // The owner's ready.before steps hold each issue of the batch, as they hold one that starts alone.
          const stop = readyHold(cfg.flow.points.ready.before, { repo, issue: m, title: it.title, labels: it.labels.map((l) => l.name), risk: itRisk, branch: branchOf(branchStem(null, m), it.title, it.labels.map((l) => l.name)) });
          if (stop) { note(poll, ref(m), `not batched with #${n}: ${stop}`); return []; }
          return [{ item: it, risk: itRisk }];
        } catch (e) { log(`${ref(m)}: not batched with #${n}, read failed: ${message(e)}`, 'warn'); return []; }
      });
      // An issue that stays out takes each issue that waits for it with it: a blocker leaves no issue in the batch that it blocks.
      const out = new Set(group?.issues.slice(1).filter((m) => !found.some((b) => b.item.number === m)));
      const batched = found.filter((b) => {
        if (!(candidates.find((c) => c.number === b.item.number)?.blockers ?? []).some((x) => out.has(Number(x.slice(1))))) return true;
        out.add(b.item.number);
        return false;
      });
      const freshRisk = batched.reduce((r, b) => higher(r, b.risk), leadRisk);
      const freshRisky = freshRisk === 'critical';
      const freshLevelBuild = cfg.models.levels?.build[freshRisk] ?? build;
      const freshOwn = freshRisky || retry ? freshLevelBuild : buildFor(freshLevelBuild, sizeOfAll([item.body, ...batched.map((b) => b.item.body)].map(size)));
      // The task's model override from its labels (runModels): its build starts on the override's candidates alone.
      const models = runModels(home, n, ref(n), item.labels.map((l) => l.name), freshRisk, cfg, (login) => writes(login) || trustedAuthors.some((a) => a.toLowerCase() === login.toLowerCase()), poll);
      if (models === null) {
        poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        return hold('not started: its model override (overrides.json or its labels) was not read, tried again next poll');
      }
      // An override that names no build model leaves an emptied build list empty: the issue waits alone, as above.
      if (!models.build && !freshOwn.candidates.length) {
        poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        return hold(`not picked: models.build names no candidate for ${freshRisk} work`);
      }
      const effectiveRole: Role = { build: models.build ? { candidates: models.build.candidates } : freshOwn, risk: freshRisk, session: repoSession, ...(freshRisky ? { critical: true } : {}), ...(retry ? { retry: true } : {}), ...(models.build ? { override: true as const } : {}) };
      const candidateRoom = freshRisk === risk && !models.build && now.fits ? now : (freshRisky || retry ? hostRoom : admitted)(poll, effectiveRole);
      if (!candidateRoom.fits) {
        poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        // An issue the early room check let through for its override label holds a scheduled run as that check would have.
        if (overridden && !now.fits && !first) waiting(true);
        return hold(`not picked: ${models.build ? candidateRoom.line : 'it waits for room under the worker cap'}`);
      }
      const comments = trackerOf(home).comments(home, n, false);
      // A retry continues the branch its retried worker pushed, also after the issue's title or labels changed, while it is there.
      const pushed = inside ? retriedBranch(comments, poll.self ?? '', n) : undefined;
      const kept = pushed !== undefined && headOf({ repo, branch: pushed }) !== null ? pushed : undefined;
      // An issue whose body's author is not trusted starts no run.
      const outside = inside ? undefined : { tracker: home, ref: ref(n) };
      // A stacked issue's pull request goes into the head branch of the one below it, which its worker starts from.
      const stack = stacked.get(n);
      const into = stack?.base ?? base;
      const trustedBrief = workerBrief({ repo, number: n, ...(outside ? { outside } : {}), title: item.title, labels: item.labels.map((l) => l.name), base: into, issue: item, comments, trusted, template: readFileSync(WORKER, 'utf8'), kept, facts: '' });
      if (!trustedBrief) {
        if (appPending(item)) {
          poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
          return hold('not started: its body is by a bot, and the GitHub App bot login was not read this poll');
        }
        return hold(`not started: ${bodyToOwner(home, n, item, ready, issue.queued !== undefined)}`, null);
      }
      // The ready.before steps, last before the run starts, so they run only for a start that would go ahead; a held one runs them again
      // at the next read.
      const stepHeld = readyHold(cfg.flow.points.ready.before, { repo, ...(inside ? {} : { tracker: home }), issue: n, title: item.title, labels: item.labels.map((l) => l.name), risk: freshRisk, branch: trustedBrief.branch });
      if (stepHeld) { if (group) unbatched.add(ref(n)); return hold(`not started: ${stepHeld}`); }
      // The template flow.select picks for the issue's risk, labels and repository, else flow.default (pickTemplate): the issue starts a
      // flow run of it (flow-runner.mts), whose agent steps' workers start on later polls. Where its branch is on origin, the run continues it from its head, as a build worker continues it: only a login with
      // write access to the repository, or the watcher, pushes a branch there.
      const labels = item.labels.map((l) => l.name);
      let picked: Selected;
      try { picked = batched.length ? { template: cfg.flow.batch.flow[freshRisk as keyof typeof cfg.flow.batch.flow], layer: 'default' } : pickTemplate(cfg.flow, { risk: freshRisk, repo, paths: [], labels }, pickAt(clone(), base, repo)); } catch (e) {
        if (e instanceof FlowValidationError) return hold(`not started: ${e.message}`);
        throw e;
      }
      const { template } = picked;
      const continues = headOf({ repo, branch: trustedBrief.branch }) !== null;
      let runId: string;
      try { runId = startFlowRun({ repo, clone: clone(), base: into, ...(stack ? { stack: stack.parent } : {}), branch: trustedBrief.branch, issue: n, ...(inside ? {} : { tracker: home, key: issue.key === true }), ...(issue.queued === undefined ? {} : { queued: true }), ...(retry ? { retry: true } : {}), ...(batched.length ? { batch: { issues: batched.map((b) => ({ number: b.item.number, title: b.item.title, body: b.item.body })), hardFiles: cfg.flow.batch.hardFiles } } : {}), body: item.body, risk: freshRisk, labels, models, continues, taskKeys: [key(home, n), ...batched.map((b) => key(home, b.item.number))], template, step: picked.step, sandbox: poll.cfg.sandbox, files: candidate.files, config: cfg }, flowHooks); } catch (e) {
        if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) {
          if (batched.length) unbatched.add(ref(n));
          return hold(`not started: ${e.message}`);
        }
        throw e;
      }
      unbatched.delete(ref(n));
      // A run whose start was not recorded ended at once, and its end gave the issue to the owner (flowEnded).
      const run = reduceRun(runId, readJournal(runId).events);
      if (run.status === 'ended') return hold(`not started: flow run ${runId} ended ${run.outcome ?? ''} at its start: ${run.reason ?? ''}`, null);
      // The run holds its build's slot from its start (holdRunSlots), as a build worker does: later starts of this poll count it.
      poll.running.add(branchKey(repo, trustedBrief.branch));
      poll.runFiles.set(branchKey(repo, trustedBrief.branch), candidate.files);
      // Task records hold the repository's own issues only, as a build's do.
      if (inside) record({ event: 'claimed', at: new Date().toISOString(), repo, issue: n, pr: null }, ref(n));
      let claim = '';
      try { addLabel(home, n, 'issue', names.session); if (inside) dropLabel(home, n, 'issue', ready); } catch (e) { claim = `; claim not labelled, the run holds it: ${message(e)}`; }
      started.push(n);
      // The batch's other issues are claimed as its first is, each holding the run too.
      for (const b of batched) {
        const m = b.item.number;
        record({ event: 'claimed', at: new Date().toISOString(), repo, issue: m, pr: null }, ref(m));
        try { addLabel(home, m, 'issue', names.session); dropLabel(home, m, 'issue', ready); } catch (e) { claim += `; ${ref(m)}'s claim not labelled, the run holds it: ${message(e)}`; }
        started.push(m);
      }
      board(blockersRead, started);
      if (batched.length) try { settleHand(repo, [n, ...batched.map((b) => b.item.number)]); } catch (e) { note(poll, 'batches', `hand group not settled: ${message(e)}`, 'warn'); }
      return note(poll, ref(n), `flow run ${runId} of ${template} ${continues ? 'continues' : 'started on'} ${trustedBrief.branch}${batched.length ? ` with ${batched.map((b) => ref(b.item.number)).join(', ')}` : ''}${claim}`);
    });
  }
}
// Where the default trigger shape is on (flow.triggers.shape): one flow run of its template (builtin/shape) per open issue with its label
// that a person with write access labelled, claimed as a ready issue's flow run is. No ready check applies, since the run makes the
// issue ready, and the start takes no room: each agent step of the run waits for room as its turn comes (queueFlowSteps).
export function pollShape(repo: string, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll) {
  const names = labelsOf(repo);
  const label = names.shape;
  createLabels(repo, [[label, 'Shaped by a CedarLoom flow run']], poll);
  const taken = takenIn(repo);
  // shortcut: the newest 100 shape issues only; page through gh api once a repository keeps more.
  const issues = trackerOf(repo).list(repo, { state: 'open', label, limit: 100 })
    .filter((i) => !taken.has(i.number) && !i.labels.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l.name, name))));
  if (!issues.length) return note(poll, `${repo} shape issues`, 'none');
  const labeler = labelerOf(repo, label, poll);
  const trusted = trusts({ trustedAuthors: withBot(cfg.trustedAuthors, cfg.providers.issues === 'github' ? poll.appBot : null) }, writes);
  const { flow: template } = cfg.flow.triggers['shape']!;
  for (const i of issues) {
    const n = i.number, at = `${repo}#${n}`;
    const by = labeler(n, i.updatedAt);
    if (!writes(by ?? undefined)) { note(poll, at, `no shape run: ${by ?? 'an unknown account'} added ${label} without write access`); continue; }
    // Read again as it starts: its text, author, state and labels now, not those of the listing.
    const item = trackerOf(repo).read(repo, n);
    if (item.pullRequest || item.number !== n || item.state !== 'OPEN' || !sameRepo(item.repo, repo)) continue;
    const has = item.labels.map((l) => l.name);
    if (!has.some((l) => sameLabel(l, label)) || has.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l, name)))) continue;
    if (!trusted(item)) {
      // A bot's body while the App bot login is unread may be the App's: it waits for the next poll, its labels kept.
      if (!(cfg.providers.issues === 'github' && poll.appBot === undefined && authorLogin(item.author).endsWith('[bot]'))) note(poll, at, `no shape run: ${bodyToOwner(repo, n, item, label, false)}`);
      continue;
    }
    const branch = shapeBranch(n);
    const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: n, body: item.body, risk: taskRisk(repo, true, n, item.body, has, poll), labels: has, taskKeys: [key(repo, n)], template, sandbox: poll.cfg.sandbox, files: [], config: cfg }, flowHooks);
    const run = reduceRun(runId, readJournal(runId).events);
    if (run.status === 'ended') { note(poll, at, `no shape run: flow run ${runId} ended ${run.outcome ?? ''} at its start: ${run.reason ?? ''}`); continue; }
    record({ event: 'claimed', at: new Date().toISOString(), repo, issue: n, pr: null }, at);
    let claim = '';
    try { addLabel(repo, n, 'issue', names.session); dropLabel(repo, n, 'issue', label); } catch (e) { claim = `; claim not labelled, the run holds it: ${message(e)}`; }
    note(poll, at, `flow run ${runId} of ${template} started on ${branch}${claim}`);
  }
}
// The branch a shape run records, which it never pushes: a ready issue's branch starts with feat/ or fix/ (ready.mts branchOf), so it names
// the run's start (flowEnded).
const shapeBranch = (n: number) => `shape/${n}`;
// Each open flow run of a ready issue without a pull request holds a slot for its whole build, as a build worker holds one until its pull
// request opens: under its branch's key (live), which its step jobs run under, so it counts as a worker and toward maxOpenPullRequests
// (starts.mts usage) between its steps too, with the files its issue names for area limits (runFiles). A step's start takes the slot
// (flow-runner.mts queueFlowSteps). A shape run opens no pull request: each of its steps waits for room alone. A
// run of a repository no longer in repos, the watched ones, starts no step, so it holds none.
export function holdRunSlots(poll: Pick<Poll, 'running' | 'runFiles'>, repos: [string, string | undefined][]) {
  const watched = new Set(repos.map(([r]) => r.toLowerCase()));
  for (const r of openFlowRuns()) {
    if (r.repo === null || !watched.has(r.repo.toLowerCase()) || r.branch === null || r.pr !== null || (r.issue !== null && r.branch === shapeBranch(r.issue))) continue;
    const slot = branchKey(r.repo, r.branch);
    poll.running.add(slot);
    poll.runFiles.set(slot, runFilesOf(r));
  }
}
// Releases each claim of an open issue of repo (its own tracker) that outlived its worker (staleClaim): no job of jobs.json, flow run or take
// holds it, and neither its label nor a `cedarloom claim` heartbeat is sessionHours old. The label goes first, so a failed call posts
// nothing twice and the next poll tries again. Takes or flow runs unreadable this poll release nothing, and an issue whose label time is
// unread is kept. An issue that fails is logged and the rest go on.
// shortcut: the newest 100 claimed issues only; page through gh api once a repository keeps more.
export function releaseStaleClaims(repo: string, cfg: Config, poll: Poll) {
  // Only GitHub reports who a comment's author is, which a claim comment needs.
  if (cfg.providers.issues !== 'github' || poll.takes.partial) return;
  const flows = listRuns({ only: isFlowRun });
  if (flows.unreadable.length) return;
  const open = openFlowRuns(flows.runs);
  const names = labelsOf(repo);
  const tracker = trackerOf(repo);
  const chained = chainHeld(repo);
  const tracked = (n: number) => poll.jobs.some((j) => !j.handled && j.issue === n && sameRepo(homeOf(j), repo))
    || open.some((r) => (r.issue === n || r.batch?.issues.includes(n)) && sameRepo(issueHome(r), repo)) || chained.has(n)
    || Object.hasOwn(poll.takes.claims, key(repo, n));
  for (const { number: n } of tracker.list(repo, { state: 'open', label: names.session, limit: 100 })) {
    if (tracked(n)) continue;
    try {
      const labelled = labelTimes(repo, n, true)('labeled', names.session);
      const beat = labelled === null ? null : claimOf(tracker.comments(repo, n, false), labelled)?.at ?? null;
      if (!staleClaim({ tracked: false, labelled, beat, hours: cfg.sessionHours, now: Date.now() })) continue;
      dropLabel(repo, n, 'issue', names.session);
      tracker.comment(repo, n, staleComment(cfg.sessionHours, names.session, `${repo}#${n}`));
      log(`${repo}#${n}: ${names.session} removed, no worker or flow run on it and no heartbeat for ${cfg.sessionHours} hours`);
    } catch (e) { log(`${repo}#${n}: claim not released: ${message(e)}`, 'warn'); }
  }
}
// The issues of repo, a repository or an outside tracker, an open flow run holds, also one whose claim was not labelled: not read again.
const takenIn = (repo: string) => new Set(openFlowRuns().flatMap((r) => (sameRepo(issueHome(r), repo) ? [r.issue, ...(r.batch?.issues ?? [])] : [])));
// The higher of two risk classes; b may be absent.
const higher = (a: Risk, b?: Risk): Risk => (b !== undefined && RISKS.indexOf(b) > RISKS.indexOf(a) ? b : a);
// The milestone of an issue of home, read once per change of the issue; null for none or an unread one, which only keeps it from grouping by it.
const milestones = new Map<string, string | null>();
// The issues whose start as the lead of a batch was held for a reason of their own (the owner's ready.before step, a size without a
// runnable candidate, a template that is gone): they start alone, so the batch's other issues do not wait on them. Lasts until the watcher restarts.
const unbatched = new Set<string>();
// A batch issue a chain's next run carries: as read now, with its risk class.
type Carried = { number: number; title: string; body: string; risk: Risk };
const MILESTONES_KEPT = 2000;
function milestoneOf(home: string, i: { number: number; updatedAt: string }): string | null {
  const at = `${key(home, i.number)}@${i.updatedAt}`;
  if (!milestones.has(at)) { if (milestones.size >= MILESTONES_KEPT) milestones.clear(); try { milestones.set(at, trackerOf(home).view(home, i.number).milestone); } catch { return null; } }
  return milestones.get(at) ?? null;
}
// Who last added label to an issue, from the timeline, read again only once the issue changed.
// Whether a label of home is a model override label: of the model, effort or vendor prefix (labels.model, labels.effort, labels.vendor).
const isOverrideLabel = (home: string, name: string) => {
  const { model, effort, vendor } = labelsOf(home);
  return overrideLabel({ model: [fold(model)], effort: [fold(effort)], vendor: [fold(vendor)] }, name);
};
// The model override of issue n of home, task as the queue writes it (model-override.mts): the owner's stored one (overrides.json),
// which replaces its labels, else its labels. Each label of the model, effort or vendor prefix counts where a
// login trusted accepts (write access, or trustedAuthors) added it last, while no job of the task ran (its ended jobs in tasks.jsonl,
// its jobs not handled); the rest are ignored, each logged. The label history is read only for an issue with such a label; null where
// it or overrides.json cannot be read, so the start waits for the next poll rather than lose the override.
function runModels(home: string, n: number, task: string, labels: string[], risk: Risk, cfg: Config, trusted: (login: string) => boolean, poll: Poll): RunModels | null {
  const at = `${task} model override`;
  // The owner's override on this machine (overrides.json): above any label. A file that cannot be read holds the start.
  let stored: Stored | undefined;
  try {
    const gone = clearExpired();
    for (const g of gone) note(poll, `${g} model override`, 'expired and cleared');
    stored = storedOf(readOverrides(), task);
  } catch (e) {
    note(poll, at, `not read: ${message(e)}`, 'warn');
    return null;
  }
  const marked = labels.filter((l) => isOverrideLabel(home, l));
  let sources: Source[] = [];
  let ignored: { what: string; why: string }[] = [];
  if (stored) {
    // The stored override replaces the labels whole, so no label's step pick outranks it.
    const own = storedSources(stored.texts, stored.from);
    if ('problems' in own) ignored = own.problems.map((p) => shownIgnored({ what: `${stored.from}: ${p.what}`, why: p.why }));
    else sources = own;
    ignored = [...ignored, ...marked.map((l) => shownIgnored({ what: l, why: 'the override set with cedarloom model replaces the labels' }))];
  } else if (marked.length) {
    let added: LabelHistory['added'];
    try {
      const item = trackerOf(home).labelled([{ repo: home, number: n }])[0];
      // An item a partial answer lacks is no empty history: the start waits for the next poll.
      if (!item) { note(poll, at, 'not read: the label history has no entry for it', 'warn'); return null; }
      added = item.added;
    } catch (e) {
      note(poll, at, `not read: ${message(e)}`, 'warn');
      return null;
    }
    // The task's jobs: the issue's, and those of its pull requests (caps.mts keysOf), as the uncapped label's window takes them.
    const key = `${home.toLowerCase()}#${n}`;
    const ends = readTasks(TASKS).flatMap((e) => (e.event === 'ended' ? [e] : []));
    const ofIssue = (e: { repo: string; tracker?: string | undefined; issue?: number | null | undefined }) => sameRepo(e.tracker ?? e.repo, home) && e.issue === n;
    const prs = new Set([...ends.filter((e) => ofIssue(e) && e.pr !== null), ...poll.jobs.filter((j) => j.pr !== undefined && keysOf(j, poll.jobs).includes(key))].map((e) => `${e.repo.toLowerCase()}#${e.pr}`));
    const ran = [
      ...ends.filter((e) => ofIssue(e) || (e.pr !== null && prs.has(`${e.repo.toLowerCase()}#${e.pr}`))).map((e) => [Date.parse(e.start), Date.parse(e.at)]),
      ...poll.jobs.filter((j) => !j.handled && keysOf(j, poll.jobs).includes(key)).map((j) => [Date.parse(j.started), Infinity]),
    ];
    ({ sources, ignored } = labelSources(labels, labelsOf(home), added, trusted, (time) => ran.some(([from = 0, to = 0]) => Date.parse(time) >= from && Date.parse(time) <= to)));
  }
  if (!sources.length && !ignored.length) return {};
  const models = resolveClass(sources, cfg, risk);
  const all = [...ignored, ...(models.ignored ?? [])];
  if (all.length) note(poll, at, `ignored: ${all.map((i) => `${i.what}: ${i.why}`).join('; ')}`, 'warn');
  return all.length ? { ...models, ignored: all } : models;
}
// The models sources set at risk under cfg: the class's candidates of each step role are their base and floor. Review's are its
// reviewers' that run a worker, else build's (command reviewers only); verify's floor also counts review's, as a recheck merge step
// runs on them.
export function resolveClass(sources: Source[], cfg: Pick<Config, 'models' | 'agents' | 'grades'>, risk: Risk, steps?: readonly OverrideStep[]): RunModels {
  const { bases, floors } = classModels(cfg.models, risk);
  return resolveRunModels(sources, bases, risk, { agents: cfg.agents, grades: cfg.grades }, floors, steps);
}
// The class of issue n of home over its Risk line by its risk labels (labelRisk): a lower one counts only on the repository's own
// tracker (inside), where the watcher's login added it last (ownerAdded); an outside tracker's accounts are never the watcher's.
export const taskRisk = (home: string, inside: boolean, n: number, body: string, labels: string[], poll: Pick<Poll, 'self'>) =>
  labelRisk(issueRisk(body), labels, labelsOf(home).risk, (label) => inside && ownerAdded(home, n, label, poll));
// Whether the watcher's login added label to issue or pull request n of repo last, the label unchanged since, as a rename to it would
// change it; a provider that cannot date a label's change never says so (packages/contracts/src/tracker.mts LabelHistory).
export function ownerAdded(repo: string, n: number, label: string, poll: Pick<Poll, 'self'>) {
  const last = trackerOf(repo).labelled([{ repo, number: n }])[0]?.added.filter((e) => e.label.toLowerCase() === label.toLowerCase()).at(-1);
  return last !== undefined && Date.parse(last.labelUpdatedAt) <= Date.parse(last.at) && last.actor?.toLowerCase() === (poll.self ||= ownRepository().login()).toLowerCase();
}
const labelerOf = (repo: string, label: string, poll: Poll) => (n: number, updatedAt: string) => {
  const at = `${key(repo, n)} ${label.toLowerCase()}`;
  const known = poll.labelers.get(at);
  if (known?.updatedAt === updatedAt) return known.login;
  const login = trackerOf(repo).timeline(repo, n)
    .filter((e) => e.event === 'labeled' && e.label?.toLowerCase() === label.toLowerCase()).at(-1)?.actor ?? null;
  poll.labelers.set(at, { updatedAt, login });
  return login;
};
// Each label, once per watcher run, without --force, so an owner's color and description stay.
function createLabels(repo: string, labels: (readonly [string, string])[], poll: Poll) {
  const labelKey = `${repo.toLowerCase()} ${labels[0]![0].toLowerCase()}`;
  if (poll.readyLabelled.has(labelKey)) return;
  for (const [name, description] of labels) try { trackerOf(repo).createLabel(repo, { name, description, color: 'ededed' }); } catch (e) {
    if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
  }
  poll.readyLabelled.add(labelKey);
}
// Not picked again: an issue whose body's author is not trusted goes to the owner, without its text. Gives why, for the log.
function bodyToOwner(repo: string, n: number, item: Post & { editors?: Editor[] }, ready: string, queued: boolean) {
  const by = item.author ?? 'a deleted account';
  const why = `its body is by ${by}, whose text does not count, or was edited by an account whose text does not`;
  // needs-human first: a failed call keeps the label, so the next poll tries again, and needs-human alone already holds it.
  toOwner(repo, n, `No CedarLoom worker started for this issue: ${why}`, ready, queued, null);
  dropLabel(repo, n, 'issue', ready);
  return `${why}; labelled ${labelsOf(repo).needsHuman}`;
}
// One comment per body version on each issue whose body fails the ready check, its problems fenced: an edited body is checked again on
// the next read. The issue is read as its start reads it, and one whose body's author is not trusted goes to the owner instead, unless
// that author may be the App's bot (appPending): it is read again on the next poll, its labels kept.
// ready-comments.json keeps the versions commented on across restarts; a labelled read drops the issues it no longer lists. A failed
// comment is tried again on the next read; an unreadable file starts over, so each failing issue gets its comment again.
function readyComments(repo: string, issues: { number: number; body: string; queued?: number }[], failing: { number: number; problems: string[] }[], { labelled, trusted, appPending, ready, outside }: { labelled: boolean; outside: boolean; trusted: (post: Post) => boolean; appPending: (post: Post) => boolean; ready: string }, poll: Poll) {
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
      const item = trackerOf(repo).read(repo, number, outside);
      if (!trusted(item) && appPending(item)) {
        poll.issuesRead.delete(issue?.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        note(poll, `${key(repo, number)} ready check`, 'not commented: its body is by a bot, and the GitHub App bot login was not read this poll');
        continue;
      }
      if (!trusted(item)) {
        note(poll, `${key(repo, number)} ready check`, bodyToOwner(repo, number, item, ready, issue?.queued !== undefined));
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
// The watcher's (self) retry comment is the record of the branch issue n's retried worker pushed: the branch it names, where that
// is one of issue n's branches (branchOf), else undefined.
function retriedBranch(comments: Post[], self: string, n: number): string | undefined {
  const post = comments.findLast((c) => retryPost(c.author, c.body, self));
  const named = post?.body?.slice(RETRY.length).match(new RegExp(`${RETRY_BRANCH} \`([^\`]+)\``))?.[1];
  return named !== undefined && new RegExp(`^(?:feat|fix)/${n}-[a-z0-9-]+$`).test(named) ? named : undefined;
}
// The open issues that block issue n of repo, as owner/repo#number, read on every read: closing a blocker need not change the issue.
// key: the tracker writes its issues as KEY-number.
export const openBlockers = (repo: string, n: number, key = false) => trackerOf(repo).blockers(repo, n, true).filter((b) => b.state === 'OPEN')
  .map((b) => (key ? `${b.repo}-${b.number}` : `${b.repo}#${b.number}`));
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
// The issue of a flow run, once the run ends (flow-runner.mts), as settle leaves a build worker's: it loses cl:session and the label that
// started the run, the shape label for a shape run (its branch shape/<n>, whatever its template) and else the ready label, and goes to the
// owner unless the run ended done, merged or with proposals only. The comment names the run, whose journal says why: a reason can hold
// this machine's paths. A done builtin/maintain run first files its drafts as its plan issue.
// again: a later poll's settlement of an end whose tracker call failed (settleFlowRuns). It takes no retry, as the first try settled that,
// and posts no second owner comment where the first try posted it before its label failed.
export function flowEnded(state: RunState, again = false) {
  const { repo, issue } = state;
  if (repo === null) return;
  // A done builtin/maintain run's drafts go to the owner as its plan issue, as a scheduled maintain run's do; filed again, an item its
  // open plan holds is skipped.
  if (state.template === 'builtin/maintain' && state.outcome === 'done') {
    // Drafts that cannot be read are read no better on a later poll: the end settles without a plan. A filing that fails on the
    // tracker leaves the end unsettled, so a later poll files again.
    let drafts: unknown[] | null = null;
    try { drafts = runDrafts(state); } catch (e) { log(`${repo} flow run ${state.runId}: its drafts not read, so no plan filed: ${message(e)}`, 'warn'); }
    if (drafts !== null) try { log(`${repo} flow run ${state.runId}: ${filedPlan(repo, drafts)}`); } catch (e) {
      log(`${repo} flow run ${state.runId}: its plan not filed, tried again next poll: ${message(e)}`, 'warn');
      if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${repo} flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
      return;
    }
  }
  // A link of a chain that goes on keeps its issue's claim for the next flow's run, which the poll starts (followChains).
  // A chain's run recorded before its end (flowEnding) whose chain does not go on settles here like any other: its entry goes first, and a
  // failed settlement below records it again, so settleFlowRuns does not settle it a second time.
  if (!again && state.next.length > 0 && !chainGoesOn(state)) try { unsettled(state.runId, true); } catch (e) { log(`${repo} flow run ${state.runId}: its early record not dropped: ${message(e)}`, 'warn'); }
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
    return red ? redEnded(state, red, again) : alertRunEnded(state, again);
  }
  const home = issueHome(state);
  if (state.trigger !== null) return triggerRunEnded(state, { home, issue }, again);
  try {
    // First, apart from its issue's tracker.
    leavePullRequest(state);
    const { ready, shape } = labelsOf(repo);
    const label = state.branch === shapeBranch(issue) ? shape : ready;
    // As a build's issue (ends.mts settle): an outside tracker's has no ready label, and an open pull request of its branch holds its
    // queue entry (pollTracker building) until the merge closes it (closeOutside).
    // A run that failed outside its work, by the worker of its newest failed step (step.ended failure), after which only steps of
    // parallel branches or fanOut targets ended, its siblings, with no other step failed on its work, and without a pull request gets
    // the one retry a build worker gets (retryOnce): its issue gets its ready label back, unless queued, and the retry continues the
    // branch where the run pushed it. A run that went on past that step failed for another reason. The retry's labels are its own. A
    // retry that fails part-way leaves the issue to its owner below, as the end settles again without a retry.
    const ended = state.steps.filter((x) => x.endedAt !== null).sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!));
    const failed = ended.filter((x) => x.transition === 'fail'), last = failed.at(-1);
    const siblings = last !== undefined && ended.slice(ended.indexOf(last) + 1).every((x) => (x.branchPath?.length ?? 0) > 0 || x.target !== undefined);
    const failure = state.outcome === 'failed' && state.pr === null && label === ready && state.batch === null && siblings && failed.every((x) => x.failure !== undefined) ? last.failure : undefined;
    const ask = failure ? levelAt(askOf(repo, 'questions'), state.risk ?? 'routine') : 'always';
    let retried = false;
    if (failure && ask !== 'always' && !again) {
      try { retried = retryOnce({ repo, branch: state.branch ?? '', issue, ready, ...(state.risk ? { risk: state.risk } : {}), ...(state.tracker === null ? {} : { tracker: state.tracker }), ...(state.queued ? { queued: true } : {}) }, failure, ask, ownRepository().login()); } catch (e) { log(`${home}#${issue}: flow run ${state.runId} not retried, so it goes to you: ${message(e)}`, 'warn'); }
    }
    if (retried) {
      log(`${home}#${issue}: flow run ${state.runId} ${failure} without a pull request, retried once by needsHuman ${ask}`);
      return;
    }
    // Each issue of a batch run settles as the run's own: a failed run gives every one of them to the owner.
    for (const n of [issue, ...(state.batch?.issues ?? [])]) {
      dropLabel(home, n, 'issue', labelsOf(home).session);
      if (state.tracker === null) dropLabel(home, n, 'issue', label);
      const why = `Flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
      if (!['done', 'merged', 'proposals-only'].includes(state.outcome ?? '')) {
        // At needsHuman never the issue stays open without needs-human, once said since the run started (toOwner).
        // An outside tracker's comments come from its own account, which no repository login names: its comment is found by its heading alone.
        const atNever = askOf(repo, 'questions') === 'never' ? { self: state.tracker === null ? ownRepository().login() : null, since: state.startedAt ?? '' } : undefined;
        const said = !atNever && again && trackerOf(home).comments(home, n, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why};`));
        toOwner(home, n, said ? null : `${why}; \`cedarloom run show ${state.runId}\` says why`, label, state.queued, null, atNever);
      }
    }
    if (again) unsettled(state.runId, true);
  } catch (e) {
    log(`${home}#${issue}: flow run ${state.runId} ended, its labels not settled, tried again next poll: ${message(e)}`, 'warn');
    if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${home}#${issue}: flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
  }
}
// Whether a flow run's end starts its chain's next flow: a link of a chain with flows still to run, of an issue of its own repository, that
// ended done or merged, short of MAX_CHAIN_DEPTH.
const chainGoesOn = (state: RunState) => state.next.length > 0 && state.issue !== null && state.tracker === null && state.chainDepth < MAX_CHAIN_DEPTH && CHAIN_GO_ON.includes(state.outcome as TerminalOutcome);

// Whether a needs-human verdict still holds the pull request: the owner removing the label answers it (ownerCleared).
function needsHumanHolds(repo: string, pr: number, verdicts: RunState['verdicts'], label: string) {
  if (!holdsHuman(verdicts)) return false;
  const { labelled, unlabelled } = ownerAnswer(repo, pr, label, repoConfig(repo)?.cfg.trustedAuthors ?? [], ownRepository().login());
  return holdsHuman(ownerCleared(verdicts, labelled, unlabelled));
}

// The next flow of each chain whose run of repo ended and goes on (chainGoesOn), as unsettled.json holds it: one run of it per issue the
// run's last step says it filed (step.ended filed), else of the run's own issue, once, one deeper in the chain, with the flows after it.
// A named issue must be the run's own, or an open issue of repo created since that last step started; it is read again, its body's author
// must be trusted, no other run may hold it, and one not the run's own must carry neither cl:session nor cl:needs-human. The run's own
// issue still carries cl:session, which its run kept for this start (flowEnded). A start waits, tried again next poll, while the issue
// is deferred, an open issue blocks it, the owner's ready.before step holds it, or it cannot be read or started now; one refused is
// logged and given up. Once none is left, the run's own issue that no run holds loses its claim, and the end settles. The runs start
// at once, each claimed as a ready issue's is; each step waits for room as its turn comes (queueFlowSteps).
export function followChains(repo: string, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll) {
  const labels = labelsOf(repo);
  const trusted = trusts({ trustedAuthors: withBot(cfg.trustedAuthors, cfg.providers.issues === 'github' ? poll.appBot : null) }, writes);
  const appBotUnread = cfg.providers.issues === 'github' && poll.appBot === undefined;
  for (const runId of Object.keys(readJson<Record<string, string>>(UNSETTLED, {}))) {
    const { events } = readJournal(runId);
    const parent = events.length ? reduceRun(runId, events) : null;
    if (parent === null || parent.status !== 'ended' || !sameRepo(parent.repo, repo) || !chainGoesOn(parent)) continue;
    const own = parent.issue!, next = parent.next[0]!, at = `${repo}#${own}`;
    // The step whose end led to the run's end: only what it filed goes on, from its own start.
    const last = parent.steps.filter((x) => x.endedAt !== null).sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!)).at(-1);
    const named = last?.filed ?? [own];
    const since = last?.startedAt ?? parent.startedAt ?? '';
    const children = () => listRuns({ only: isFlowRun }).runs.filter((r) => r.parentRunId === parent.runId);
    let waits = false;
    for (const n of named) {
      if (children().some((r) => r.issue === n)) continue;
      const why = linkRefusal(repo, n, own, since, labels, trusted, appBotUnread);
      let hold: string | null = null;
      if (typeof why !== 'string') try { hold = linkHold(repo, n, why, cfg, labels.deferred, linkRisk(repo, n, why, parent, poll)); } catch (e) { hold = `its blockers not read: ${message(e)}`; }
      if (why === 'wait' || hold !== null) { waits = true; if (hold !== null) note(poll, `${repo}#${n}`, `the ${next} run after flow run ${parent.runId} waits: ${hold}`); continue; }
      if (typeof why === 'string') { note(poll, `${repo}#${n}`, `no ${next} run after flow run ${parent.runId}: ${why}`, 'warn'); continue; }
      // A batch's chain goes on with the batch where its first issue does: its other issues are read again, and one that is gone, closed,
      // taken, held or critical now stays out (the cleanup below gives it to the owner); one not read waits as the first issue would.
      const carried: Carried[] = [];
      let late = false;
      if (n === own) for (const m of parent.batch ? batchIssuesOf(parent) : []) {
        const read = linkRefusal(repo, m.number, m.number, since, labels, trusted, appBotUnread);
        if (read === 'wait') { late = true; break; }
        if (typeof read === 'string') { note(poll, `${repo}#${m.number}`, `not carried to the ${next} run after flow run ${parent.runId}: ${read}`, 'warn'); continue; }
        const risk = taskRisk(repo, true, m.number, read.body, read.labels.map((l) => l.name), poll);
        let held: string | null = risk === 'critical' ? 'it is critical now' : null;
        if (held === null) try { held = linkHold(repo, m.number, read, cfg, labels.deferred, linkRisk(repo, m.number, read, parent, poll)); } catch (e) { held = `its blockers not read: ${message(e)}`; }
        if (held !== null) { note(poll, `${repo}#${m.number}`, `not carried to the ${next} run after flow run ${parent.runId}: ${held}`, 'warn'); continue; }
        carried.push({ number: m.number, title: read.title, body: read.body, risk });
      }
      if (late) { waits = true; continue; }
      if (!startLink(repo, n, why, parent, carried, clone, base, cfg, poll)) waits = true;
    }
    if (waits) continue;
    try {
      if (!openFlowRuns().some((r) => r.issue === own && sameRepo(issueHome(r), repo))) dropLabel(repo, own, 'issue', labels.session);
      // A batch's other issues that no next run took on (the first issue was split into parts) go to the owner.
      for (const m of parent.batch?.issues ?? []) {
        if (openFlowRuns().some((r) => (r.issue === m || r.batch?.issues.includes(m)) && sameRepo(issueHome(r), repo))) continue;
        dropLabel(repo, m, 'issue', labels.session);
        const why = `Flow run ${parent.runId} of batch with #${own} ended, and its chain went on without this issue; \`cedarloom run show ${parent.runId}\` says more`;
        const said = trackerOf(repo).comments(repo, m, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why},`));
        toOwner(repo, m, said ? null : why, labels.ready, false, null);
      }
      unsettled(parent.runId, true);
    } catch (e) { note(poll, at, `flow run ${parent.runId}: its chain's end not settled, tried again next poll: ${message(e)}`, 'warn'); }
  }
}
// The issues of repo whose chain's run ended and waits for its next runs (followChains): the chain holds their claim, however long a
// hold keeps the next run waiting.
function chainHeld(repo: string): Set<number> {
  return new Set(Object.keys(readJson<Record<string, string>>(UNSETTLED, {})).flatMap((runId) => {
    try {
      const { events } = readJournal(runId);
      const s = events.length ? reduceRun(runId, events) : null;
      return s !== null && s.status === 'ended' && chainGoesOn(s) && sameRepo(s.repo, repo) ? [s.issue!, ...(s.batch?.issues ?? [])] : [];
    } catch { return []; }
  }));
}
// A next run's risk class: issue n's (taskRisk, its body's over its risk labels), never below chain run parent's, as a worker wrote the
// body it files.
const linkRisk = (repo: string, n: number, item: Item, parent: RunState, poll: Pick<Poll, 'self'>): Risk =>
  RISKS[Math.max(RISKS.indexOf(taskRisk(repo, true, n, item.body, item.labels.map((l) => l.name), poll)), RISKS.indexOf(parent.risk ?? 'routine'))]!;
// Starts the next flow of chain run parent on issue n of repo, as read now (item), and claims the issue; false where the start failed
// other than by a refusal, so the next poll tries again.
function startLink(repo: string, n: number, item: Item, parent: RunState, carried: Carried[], clone: () => string, base: string, cfg: Config, poll: Poll): boolean {
  const next = parent.next[0]!, labels = item.labels.map((l) => l.name);
  const branch = branchOf(branchStem(null, n), item.title, labels);
  try {
    const risk = carried.reduce((r, c) => higher(r, c.risk), linkRisk(repo, n, item, parent, poll));
    const child = startFlowRun({ repo, clone: clone(), base, branch, issue: n, body: item.body, risk, labels, continues: headOf({ repo, branch }) !== null, taskKeys: [key(repo, n), ...carried.map((i) => key(repo, i.number))], ...(carried.length ? { batch: { issues: carried.map(({ number, title, body }) => ({ number, title, body })), hardFiles: parent.batch!.hardFiles } } : {}), template: next, links: { of: parent.chainOf!, next: parent.next.slice(1) }, chain: { parentRunId: parent.runId, depth: parent.chainDepth + 1 }, sandbox: poll.cfg.sandbox, files: [], config: cfg }, flowHooks);
    for (const m of [n, ...carried.map((c) => c.number)]) record({ event: 'claimed', at: new Date().toISOString(), repo, issue: m, pr: null }, `${repo}#${m}`);
    const { session, ready } = labelsOf(repo);
    try { addLabel(repo, n, 'issue', session); dropLabel(repo, n, 'issue', ready); } catch (e) { note(poll, `${repo}#${n}`, `claim not labelled, the run holds it: ${message(e)}`, 'warn'); }
    note(poll, `${repo}#${n}`, `flow run ${child} of ${next} started on ${branch}, after flow run ${parent.runId} of chain ${parent.chainOf!}`);
    return true;
  } catch (e) {
    // A refused start (its template gone or invalid, its branch or worktree) is given up; any other is tried again.
    if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) { note(poll, `${repo}#${n}`, `no ${next} run after flow run ${parent.runId}: ${message(e)}`, 'warn'); return true; }
    note(poll, `${repo}#${n}`, `the ${next} run after flow run ${parent.runId} not started, tried again next poll: ${message(e)}`, 'warn');
    return false;
  }
}
// Why issue n of repo takes no next run of a chain run whose last step started at since: a reason, 'wait' to try again next poll, else the
// issue as read now. own: the run's own issue.
function linkRefusal(repo: string, n: number, own: number, since: string, labels: { session: string; needsHuman: string }, trusted: (item: Item) => boolean, appBotUnread: boolean): string | Item {
  let item: Item;
  try { item = trackerOf(repo).read(repo, n); } catch (e) {
    const gone = /HTTP 404|HTTP 410/.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`);
    if (gone) return `#${n} is gone`;
    log(`${repo}#${n}: not read for its chain's next run, tried again next poll: ${message(e)}`, 'warn');
    return 'wait';
  }
  if (item.pullRequest || item.number !== n || !sameRepo(item.repo, repo)) return `#${n} is no issue of ${repo}`;
  if (item.state !== 'OPEN') return `#${n} is closed`;
  if (n !== own && !(Date.parse(item.at) >= Date.parse(since))) return `#${n} was not filed by the step that ended the run`;
  if (openFlowRuns().some((r) => r.issue === n && sameRepo(issueHome(r), repo))) return 'another flow run holds it';
  const claimed = item.labels.find((l) => (n === own ? [labels.needsHuman] : [labels.session, labels.needsHuman]).some((name) => sameLabel(l.name, name)));
  if (claimed) return `it has ${claimed.name}`;
  if (!trusted(item)) {
    // A bot's body while the App bot login is unread may be the App's: it waits for the next poll.
    if (appBotUnread && authorLogin(item.author).endsWith('[bot]')) return 'wait';
    return `its body's author ${authorLogin(item.author) || 'unknown'} is not trusted`;
  }
  return item;
}
// Why issue n of repo, as read now, waits for its chain's next run as a ready issue waits for its start: deferred, an open blocker, or
// the owner's ready.before step; null where it may start.
function linkHold(repo: string, n: number, item: Item, cfg: Config, deferred: string, risk: Risk): string | null {
  if (item.labels.some((l) => sameLabel(l.name, deferred))) return `it is on hold (${deferred})`;
  const blockers = openBlockers(repo, n);
  if (blockers.length) return `blocked by ${blockers.join(', ')}`;
  const branch = branchOf(branchStem(null, n), item.title, item.labels.map((l) => l.name));
  return readyHold(cfg.flow.points.ready.before, { repo, issue: n, title: item.title, labels: item.labels.map((l) => l.name), risk, branch });
}
// A run that ended escalated after its pull request opened, or failed on a failing verdict, as after a review of a head a follow-up
// moved found what its fix rounds did not fix, leaves the pull request to you: the poll merges nothing its verdicts failed. At
// needsHuman never it stays open without needs-human, as at the safety stop, with one comment per run; the poll neither merges nor
// follows up the head the run last pushed (poll.mts), and a head you push goes on.
function leavePullRequest(state: RunState) {
  const { repo, pr } = state;
  if (repo === null || pr === null || !(state.outcome === 'escalated' || (state.outcome === 'failed' && (state.verdicts.at(-1)?.verdict === 'fail' || needsHumanHolds(repo, pr, state.verdicts.filter((v) => v.headSha === state.prHead), labelsOf(repo).needsHuman))))) return;
  if (askOf(repo, 'questions') !== 'never') { addLabel(repo, pr, 'pull request', labelsOf(repo).needsHuman); return; }
  const heading = `${TOOK} leaving it open instead of asking: flow run ${state.runId}`;
  if (repositoryOf(repo).pullRequestComments(repo, pr, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${heading} ended`))) return;
  const why = `flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
  defaulted({ repo, n: pr, kind: 'left open', ask: 'never', reason: why, ...(state.risk ? { risk: state.risk } : {}) }, () => comment(repo, pr, `${heading} ended ${state.outcome}, and \`cedarloom run show ${state.runId}\` says why. It gets no \`${labelsOf(repo).needsHuman}\`, and nothing merges or follows up this head; a head you push goes on by the usual rules. To take it yourself, add \`${labelsOf(repo).needsHuman}\`.`));
}
// The end of a flow run a user trigger started (trigger-runner.mts), which took none of the labels a ready or shape run takes: its pull
// request goes to you as an issue run's does (leavePullRequest), and a run of an issue (home's issue, null for a pull request's or a
// manual run) that did not end done, merged or with proposals only says so on the issue once, naming the run, whose journal says why.
function triggerRunEnded(state: RunState, at: { home: string; issue: number } | null, again: boolean) {
  const where = at === null ? `${state.repo ?? ''} flow run ${state.runId}` : `${at.home}#${at.issue}: flow run ${state.runId}`;
  try {
    leavePullRequest(state);
    if (at !== null && !['done', 'merged', 'proposals-only'].includes(state.outcome ?? '')) {
      const { home, issue } = at;
      const why = `Flow run ${state.runId} of ${state.template}, which trigger ${state.trigger} started, ended ${state.outcome}`;
      const said = again && trackerOf(home).comments(home, issue, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why};`));
      if (!said) trackerOf(home).comment(home, issue, agentPost(`${why}; \`cedarloom run show ${state.runId}\` says why.`));
    }
    // A run of no issue was recorded unsettled before its end (flowEnding).
    if (again || at === null) unsettled(state.runId, true);
  } catch (e) {
    log(`${where} ended, its end not settled, tried again next poll: ${message(e)}`, 'warn');
    if (!again) try { unsettled(state.runId, false); } catch (f) { log(`${where}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, 'error'); }
  }
}
// An alert fix's run, as one without an issue, is recorded unsettled before its end is (endFlowRun's ending), so a stop between the end
// and its settlement (alertRunEnded, which drops the entry) leaves the settlement to a later poll; a failed record is logged, and the
// end goes on.
function flowEnding(state: RunState) {
  // A chain's run with flows still to run is recorded too, so its next run starts after a stop between its end and flowEnded.
  if (state.repo === null || (state.issue !== null && state.next.length === 0)) return;
  try { unsettled(state.runId, false); } catch (e) { log(`${state.repo} flow run ${state.runId}: its end not recorded as unsettled first: ${message(e)}`, 'warn'); }
}
// The hooks of every flow run the watcher ends.
export const flowHooks = { ending: flowEnding, ended: (state: RunState) => flowEnded(state) };
// The number of a pull request of repo's branch that the run that started at startedAt opened, as prOf takes a job's; null for none.
function openedOn(repo: string, branch: string, startedAt: string): number | null {
  const at = Date.parse(startedAt);
  if (!branch || Number.isNaN(at)) return null;
  return repositoryOf(repo).pullRequests(repo, { state: 'all', head: branch }).find((p) => p.headRefName === branch && !p.isCrossRepository && Date.parse(p.createdAt) >= at - 10 * 60_000 && !(p.closedAt && Date.parse(p.closedAt) < at))?.number ?? null;
}
// Drops run runId from unsettled.json (settled), else records it there to settle on a later poll (settleFlowRuns).
const unsettled = (runId: string, settled: boolean) => edited(UNSETTLED, () => {
  const all = readJson<Record<string, string>>(UNSETTLED, {});
  if (settled) delete all[runId];
  else all[runId] = new Date().toISOString();
  writeJson(UNSETTLED, all);
});
// The end of an alert fix's flow run (poll.mts pollAlerts): its pull request stands for its alerts,
// which alerts.json then records for the run where it records nothing (its start's write failed), and goes to you as an issue run's
// does (leavePullRequest). Without one, a run cancelled before its branch was on origin frees them, a retry keeping the owner issue it retries; any other gets
// one owner issue that names all its alerts, recorded on each in alerts.json, so closing it retries them. The issue is found again by
// its title, so a later poll's settle opens no second one.
function alertRunEnded(state: RunState, again: boolean) {
  const repo = state.repo ?? '', branch = state.branch ?? '', at = `${repo} flow run ${state.runId}`;
  try {
    const { alerts, retries } = alertsOf(state);
    if (!alerts.length) return unsettled(state.runId, true);
    // A pull request the run opened whose number its journal missed (a lost answer of the create) is found by its branch, as a fix
    // worker's is (ends.mts prOf).
    const pr = state.pr ?? openedOn(repo, branch, state.startedAt ?? '');
    if (pr !== null) {
      edited(ALERTS, () => {
        const handled = readJson<Handled>(ALERTS, {});
        const missing = alerts.filter((k) => !Object.hasOwn(handled, k));
        for (const k of missing) handled[k] = { job: state.runId };
        if (missing.length) writeJson(ALERTS, handled);
      });
      leavePullRequest({ ...state, pr });
      unsettled(state.runId, true);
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
      const reason = `Flow run ${state.runId} of ${state.template} ended ${state.outcome}; \`cedarloom run show ${state.runId}\` says why.`;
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
// The end of a red fix's flow run (red.mts redRunEnded), settled where it was tried again.
function redEnded(state: RunState, red: { oid: string }, again: boolean) {
  redRunEnded(state, red);
  if (again) unsettled(state.runId, true);
}
// Settles each flow run end that unsettled.json holds again (flowEnded), before the poll reads any issue, so no read starts the issue
// meanwhile. One whose run's journal is gone is dropped, and so is one whose issue another flow run holds now, whose labels are that
// one's. One that cannot be read keeps its entry and holds no other, and so does one whose end is not recorded yet (flowEnding).
export function settleFlowRuns() {
  for (const runId of Object.keys(readJson<Record<string, string>>(UNSETTLED, {}))) try {
    const { events } = readJournal(runId);
    const state = events.length ? reduceRun(runId, events) : null;
    if (state !== null && state.status !== 'ended') continue;
    // A chain's run whose next flow is still to start is followChains' to settle.
    if (state !== null && chainGoesOn(state)) continue;
    if (state !== null && (state.issue === null || !takenIn(issueHome(state)).has(state.issue))) flowEnded(state, true);
    else unsettled(runId, true);
  } catch (e) { log(`flow run ${runId}: its end not settled, tried again next poll: ${message(e)}`, 'warn'); }
}
