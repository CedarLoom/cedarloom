// The ready issues of one tracker: which may start, in which batch, stack or hold, and the flow run each starts (issues.mts pollIssues).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildFor } from '@cedarloom/config/config';
import type { Selected } from '@cedarloom/config/flow-select';
import { FlowValidationError, issueRisk } from '@cedarloom/config/flow';
import type { Post } from '@cedarloom/contracts/tracker';
import { FlowNotFoundError } from '@cedarloom/flow/flows';
import { readJournal, reduceRun } from '@cedarloom/flow/journal';
import { runs } from '@cedarloom/hosts/registry';
import { doneLines, goal, size, startsAfter } from '@cedarloom/shared/issue-text';
import { areasOf, scopeRoom, sessionOf } from '@cedarloom/shared/order';
import { authorLogin, trusts } from '@cedarloom/shared/precheck';
import { RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost } from '@cedarloom/shared/thread';
import { handGroups, recordPlan, settleHand } from '../batch-command.mts';
import { groupBatches, type Planned, sizeOfAll } from '../batch.mts';
import { addLabel, branchKey, type Config, dropLabel, key, labelsOf, log, message, note, noteHeld, type Poll, type Queued, readJson, READY, READY_COMMENTS, record, repositoryOf, type Role, sameLabel, trackerOf, WORKER, writeJson } from '../common.mts';
import { headOf, RETRY, RETRY_BRANCH, retryPost, withBot } from '../ends.mts';
import { fenced } from '../merge/comments.mts';
import { busyServers, planRoutine, serverOf } from '../model-servers.mts';
import { expired, readOverrides, storedOf } from '../overrides.mts';
import { refOf } from '../queue.mts';
import { branchOf, branchStem, filesOf, outsideTrust, paths, pick, PRIORITIES, priority, tier, workerBrief } from '../ready.mts';
import type { Pr } from '../records/pull-request.mts';
import { flowHooks } from '../runs/ended.mts';
import { issueHome, openFlowRuns, stackParent } from '../runs/facts.mts';
import { pickAt, pickTemplate } from '../runs/plan.mts';
import { startFlowRun } from '../runs/start.mts';
import { lowerOf, stackOn, stacksOn } from '../stack.mts';
import { readyHold } from '../start-points.mts';
import { admitted, areaScopes, hostRoom, queue, QUEUE_READ, scopeHeld } from '../starts.mts';
import { bodyToOwner, createLabels, higher, isOverrideLabel, labelerOf, openBlockers, runModels, takenIn, taskRisk } from './issue-reads.mts';

// The ready issues of home, the repository itself or an outside tracker whose issues build in repo.
export function pollTracker(repo: string, home: string, clone: () => string, base: string, head: string | undefined, prs: Pr[], cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll, queued: Queued[], labelled: boolean) {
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
// The milestone of an issue of home, read once per change of the issue; null for none or an unread one, which only keeps it from grouping by it.
const milestones = new Map<string, string | null>();
// The issues whose start as the lead of a batch was held for a reason of their own (the owner's ready.before step, a size without a
// runnable candidate, a template that is gone): they start alone, so the batch's other issues do not wait on them. Lasts until the watcher restarts.
const unbatched = new Set<string>();
const MILESTONES_KEPT = 2000;
function milestoneOf(home: string, i: { number: number; updatedAt: string }): string | null {
  const at = `${key(home, i.number)}@${i.updatedAt}`;
  if (!milestones.has(at)) { if (milestones.size >= MILESTONES_KEPT) milestones.clear(); try { milestones.set(at, trackerOf(home).view(home, i.number).milestone); } catch { return null; } }
  return milestones.get(at) ?? null;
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
