// The start of a picked ready issue: its room, its batch and models as they are now, its branch, its flow run and its claim.
import { buildFor } from '@cedarloom/config/config';
import type { Selected } from '@cedarloom/config/flow-select';
import { FlowValidationError, labelRisk } from '@cedarloom/config/flow';
import type { RunModels } from '@cedarloom/config/model-override';
import type { Post } from '@cedarloom/contracts/tracker';
import { FlowNotFoundError } from '@cedarloom/flow/flows';
import { readJournal, reduceRun } from '@cedarloom/flow/journal';
import { runs } from '@cedarloom/hosts/registry';
import { size } from '@cedarloom/shared/issue-text';
import { sessionOf } from '@cedarloom/shared/order';
import { belowHigh, type Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { planWaits } from '../approve-plans.mts';
import { settleHand } from '../batch-command.mts';
import { type Planned, sizeOfAll } from '../batch.mts';
import { issueLoginAt } from '../branch-rules.mts';
import { addLabel, branchKey, dropLabel, key, labelsOf, log, message, note, record, type Role, trackerOf } from '../common.mts';
import { headOf, RETRY, RETRY_BRANCH, retryPost } from '../ends.mts';
import { serverOf } from '../model-servers.mts';
import { retryOf, startedRetry } from '../records/retries.mts';
import { branchOf, branchStem } from '../ready.mts';
import { flowHooks } from '../runs/ended.mts';
import { pickAt, pickReadyFlow } from '../runs/plan.mts';
import { startFlowRun } from '../runs/start.mts';
import type { IssueTrust } from '../issue-trust.mts';
import { textToOwner, higher, runModels, taskRisk } from '../select/issue-reads.mts';
import type { Candidates } from '../select/ready-issues.mts';
import { type ListedIssue, overrideOf, pulledBy, type ReadyList, retried, unbatched } from '../select/ready-list.mts';
import { readyHold } from '../start-points.mts';
import { admitted, hostRoom, type queue, QUEUE_READ, scopeHeld } from '../starts.mts';

type HoldStart = Parameters<Parameters<typeof queue>[2]>[0];
// The start of one picked issue: its candidate of the pick, the batch it leads, and the issues this poll started a run for so far.
export type ReadyStart = { l: ReadyList; c: Candidates; trust: IssueTrust; issue: ListedIssue; files: string[]; group: Planned | undefined; started: number[] };
// Reads the issue again at the next poll.
const readAgain = ({ l: { repo, poll }, issue }: ReadyStart) => poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
type Turn = { risk: Risk; retry: boolean; overridden: boolean; now: ReturnType<typeof admitted> };
// The issue's risk, and its room as its turn comes; null where it waits.
function turnOf(s: ReadyStart, hold: HoldStart): Turn | null {
  const { l, issue, files, group } = s;
  const { repo, home, cfg, poll, issues, ref, waiting } = l;
  const { models: { build } } = cfg;
  const n = issue.number;
  // It starts on its size's build candidates, where models.build names some, critical work on the first candidate or one within the
  // bench margin, and a retry (the watcher's retry comment), also of critical work, on the first alone, so a retry runs on another model than the one that
  // failed only where that is the first. A size none of whose candidates can run waits alone: it holds neither a kaizen run
  // (hostWaits) nor a scheduled run (readyWaits).
  const sized = sizeOfAll([issue.body, ...(group?.issues.slice(1).map((m) => issues.find((i) => i.number === m)?.body ?? '') ?? [])].map(size));
  const risk = higher(taskRisk(home, issue.labels.map((l) => l.name)), group?.risk);
  const risky = risk === 'critical';
  const retry = retried(l, issue);
  const levelBuild = cfg.models.levels?.build[risk] ?? build;
  const own = risky || retry ? levelBuild : buildFor(levelBuild, sized);
  if (own !== levelBuild && !own.candidates.some((c) => (belowHigh(risk) && serverOf(c, poll.cfg.modelServers) !== null) || (serverOf(c, poll.cfg.modelServers) === null && runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent)))) {
    readAgain(s);
    if (group) unbatched.add(ref(n));
    hold(`not picked: models.build names no size ${sized} candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has no refusal that holds`);
    return null;
  }
  // Critical work and a retry that find the first candidate taken by an earlier start of this poll wait alone, as held ones do:
  // they hold neither a kaizen run (hostWaits, which admitted() adds) nor a scheduled run (readyWaits).
  const first = risky || retry;
  const issueRole: Role = { build: own, risk, session: sessionOf(cfg, repo, cfg.session), ...(risky ? { critical: true } : {}), ...(retry ? { retry: true } : {}) };
  const now = (first ? hostRoom : admitted)(poll, issueRole);
  // An issue with an override label or a stored override waits on its override's room, checked once its labels are read (runModels);
  // an unreadable overrides.json counts as one, and its read holds the start there.
  const overridden = overrideOf(l, issue);
  const limit = now.fits || overridden ? scopeHeld(poll, repo, true, files) : null;
  if ((!now.fits && !overridden) || limit) {
    // An area's room holds no scheduled run, which counts in no area, and a weekly token limit holds those itself, for days: its issue is
    // read again at the next read.
    if (!limit?.startsWith('area ') && !limit?.includes(' maxTokensPerWeek ')) {
      readAgain(s);
      if (now.fits || !first) waiting(!now.fits);
    }
    hold(`not picked: it waits for room under ${limit ?? 'the worker cap'}`);
    return null;
  }
  return { risk, retry, overridden, now };
}
type Item = ReturnType<ReturnType<typeof trackerOf>['read']>;
// The issue as it is now; null where it no longer starts.
function readItem({ l: { home, names, ready }, issue }: ReadyStart, hold: HoldStart): Item | null {
  const n = issue.number;
  // Read again as it starts: its text, author and state now, not those of the listing.
  const item = trackerOf(home).read(home, n, true);
  // A transferred issue redirects to its new repository, whose trust this read does not decide.
  if (item.pullRequest || item.number !== n || item.state !== 'OPEN' || !sameRepo(item.repo, home)) { hold(`not started: it is no longer an open issue of ${home}`, null); return null; }
  // Its labels now: a session that claimed it, the owner who took it or took its label off since the listing holds it.
  const has = item.labels.map((l) => l.name.toLowerCase());
  const claimed = [names.session, names.needsHuman, names.deferred].find((l) => has.includes(l.toLowerCase()));
  if (claimed || (issue.queued === undefined && !has.includes(ready.toLowerCase()))) { hold(`not started: ${claimed ? `it has ${claimed}` : `it no longer has ${ready}`}`, null); return null; }
  return item;
}
// The open pull request of the repository itself that closes issue n, but for one from branch, which the run continues.
const pulled = (home: string, n: number, branch: string) => trackerOf(home).closing(home, n)?.closedBy.find((p) => p.state === 'OPEN' && !p.isCrossRepository && p.headRefName !== branch);
type Fresh = { leadRisk: Risk; batched: { item: Item; risk: Risk }[] };
// The issue's risk and its batch's other issues, as they are now.
function readBatch(s: ReadyStart, item: Item): Fresh {
  const { l: { repo, home, cfg, poll, names, ready, ref }, c: { candidates }, trust, issue, group } = s;
  const n = issue.number;
  // The class by the labels read just now, which the run starts at. A batch's other issues are read again as well: one no
  // longer open, ready, unclaimed, trusted, classed or below critical stays out of the batch and goes back to its own run, and one that
  // leads without a class starts alone, for its triage.
  const leadRisk = taskRisk(home, item.labels.map((l) => l.name));
  const classed = (i: Item) => labelRisk(i.labels.map((l) => l.name), [labelsOf(home).risk]) !== null;
  const found = leadRisk === 'critical' || !group || !classed(item) ? [] : group.issues.slice(1).flatMap((m) => {
    try {
      const it = trackerOf(home).read(home, m, true), h = it.labels.map((l) => l.name.toLowerCase());
      const ok = !it.pullRequest && it.number === m && it.state === 'OPEN' && sameRepo(it.repo, home) && h.includes(ready.toLowerCase()) && ![names.session, names.needsHuman, names.deferred].some((l) => h.includes(l.toLowerCase())) && classed(it) && trust.counts(it);
      if (trust.waits(it)) readAgain(s);
      const itRisk = ok ? taskRisk(home, it.labels.map((l) => l.name)) : 'critical';
      if (itRisk === 'critical') return [];
      if (pulled(home, m, branchOf(branchStem(null, n), item.title, item.labels.map((l) => l.name)))) { note(poll, ref(m), `not batched with #${n}: an open pull request closes it`); return []; }
      const wait = planWaits(home, it, itRisk, cfg, trust);
      if (wait) { note(poll, ref(m), `not batched with #${n}: ${wait}`); return []; }
      // The owner's ready.before steps hold each issue of the batch, as they hold one that starts alone.
      const stop = readyHold(cfg.flow.points.ready.before, { repo, issue: m, title: it.title, labels: it.labels.map((l) => l.name), risk: itRisk, branch: branchOf(branchStem(null, m), it.title, it.labels.map((l) => l.name)) });
      if (stop) { note(poll, ref(m), `not batched with #${n}: ${stop}`); return []; }
      return [{ item: it, risk: itRisk }];
    } catch (e) { log(`${ref(m)}: not batched with #${n}, read failed: ${message(e)}`, 'warn'); return []; }
  });
  // An issue that stays out takes each issue that waits for it with it: a blocker leaves no issue in the batch that it blocks.
  const out = new Set(group?.issues.slice(1).filter((m) => !found.some((b) => b.item.number === m)));
  const batched = found.filter((b) => {
    if (!(candidates.find((c) => c.number === b.item.number)?.blockers ?? []).some((x) => out.has(Number(x.ref.slice(1))))) return true;
    out.add(b.item.number);
    return false;
  });
  return { leadRisk, batched };
}
// The risk the run starts at and its models, once they have room; null where they wait.
function freshModels(s: ReadyStart, { risk, retry, overridden, now }: Turn, item: Item, { leadRisk, batched }: Fresh, hold: HoldStart): { freshRisk: Risk; models: RunModels } | null {
  const { l: { repo, home, cfg, poll, ref, waiting }, issue } = s;
  const { models: { build } } = cfg;
  const n = issue.number;
  const freshRisk = batched.reduce((r, b) => higher(r, b.risk), leadRisk);
  const freshRisky = freshRisk === 'critical';
  const freshLevelBuild = cfg.models.levels?.build[freshRisk] ?? build;
  const freshOwn = freshRisky || retry ? freshLevelBuild : buildFor(freshLevelBuild, sizeOfAll([item.body, ...batched.map((b) => b.item.body)].map(size)));
  // The task's model override from its labels (runModels): its build starts on the override's candidates alone.
  const models = runModels(home, n, ref(n), item.labels.map((l) => l.name), freshRisk, cfg, s.trust.account, poll);
  if (models === null) {
    readAgain(s);
    hold('not started: its model override (overrides.json or its labels) was not read, tried again next poll');
    return null;
  }
  const effectiveRole: Role = { build: models.build ? { candidates: models.build.candidates } : freshOwn, risk: freshRisk, session: sessionOf(cfg, repo, cfg.session), ...(freshRisky ? { critical: true } : {}), ...(retry ? { retry: true } : {}), ...(models.build ? { override: true as const } : {}) };
  const candidateRoom = freshRisk === risk && !models.build && now.fits ? now : (freshRisky || retry ? hostRoom : admitted)(poll, effectiveRole);
  if (!candidateRoom.fits) {
    readAgain(s);
    // An issue the early room check let through for its override label holds a scheduled run as that check would have.
    if (overridden && !now.fits && risk !== 'critical' && !retry) waiting(true);
    hold(`not picked: ${models.build ? candidateRoom.line : 'it waits for room under the worker cap'}`);
    return null;
  }
  return { freshRisk, models };
}
type Placed = { branch: string; into: string; parent: number | undefined };
// The branch the run builds on and the one it goes into, once its text is trusted and the owner's ready.before steps pass; null where it is held.
function placeOf(s: ReadyStart, item: Item, freshRisk: Risk, hold: HoldStart): Placed | null {
  const { l: { repo, home, base, cfg, poll, inside, ready, ref }, c: { stacked }, trust, issue, group } = s;
  const n = issue.number;
  // A retry continues the branch its retried worker pushed, also after the issue's title or labels changed, while it is there. One the owner
  // asked for builds on the branch it named, which a fresh one makes.
  const retry = retryOf(home, n, 'issue'), asked = retry?.branch;
  if (retry === null) {
    readAgain(s);
    hold('not started: its retry (retries.json) was not read, tried again next poll');
    return null;
  }
  // Another push since would have the run build on commits the owner did not ask for.
  if (asked !== undefined && retry?.head !== undefined && headOf({ repo, branch: asked }) !== retry.head) {
    readAgain(s);
    hold(`not started: the branch ${asked} moved since its retry was asked: check it, then run \`cedarloom retry\` again, with --fresh to start on a new branch`);
    return null;
  }
  const pushed = inside ? retriedBranch(trackerOf(home).comments(home, n, false).filter(trust.edits), issueLoginAt(home, poll), n) : undefined;
  const kept = pushed !== undefined && headOf({ repo, branch: pushed }) !== null ? pushed : undefined;
  // An issue whose text does not count starts no run.
  if (!trust.counts(item)) {
    if (trust.waits(item)) {
      readAgain(s);
      hold('not started: a bot wrote or edited it, and the GitHub App bot login was not read this poll');
      return null;
    }
    hold(`not started: ${textToOwner(home, n, item, ready, issue.queued !== undefined)}`, null);
    return null;
  }
  const labels = item.labels.map((l) => l.name), branch = asked ?? kept ?? branchOf(branchStem(inside ? null : home, n), item.title, labels);
  const wait = planWaits(home, item, labelRisk(labels, [labelsOf(home).risk]), cfg, trust);
  if (wait) {
    readAgain(s);
    hold(`not started: ${wait}`);
    return null;
  }
  // Read for a picked issue only; a queued one was held by the queue's own read.
  const closer = issue.queued === undefined ? pulled(home, n, branch) : undefined;
  if (closer) {
    pulledBy.set(ref(n), closer.number);
    if (group) unbatched.add(ref(n));
    hold('not started: an open pull request closes it', null);
    return null;
  }
  // The ready.before steps, last before the run starts, so they run only for a start that would go ahead; a held one runs them again
  // at the next read.
  const stepHeld = readyHold(cfg.flow.points.ready.before, { repo, ...(inside ? {} : { tracker: home }), issue: n, title: item.title, labels, risk: freshRisk, branch });
  if (stepHeld) {
    if (group) unbatched.add(ref(n));
    hold(`not started: ${stepHeld}`);
    return null;
  }
  // A stacked issue's pull request goes into the head branch of the one below it, which its run starts from.
  const stack = stacked.get(n);
  return { branch, into: stack?.base ?? base, parent: stack?.parent };
}
type Started = { runId: string; template: string; continues: boolean };
// Starts the issue's flow run; null where its template or its start refuses it.
function startRun({ l: { repo, home, clone, base, cfg, poll, inside, ref }, issue, files }: ReadyStart, retry: boolean, item: Item, batched: Fresh['batched'], { freshRisk, models }: { freshRisk: Risk; models: RunModels }, { branch, into, parent }: Placed, hold: HoldStart): Started | null {
  const n = issue.number;
  // The template of the implement trigger's flow, else the one flow.select or flow.default picks, and the triage before either for an issue without a risk label (pickReadyFlow): the issue starts a
  // flow run of it (flow-runner.mts), whose agent steps' workers start once the run advanced. Where its branch is on origin, the run continues it from its head: only a login with
  // write access to the repository, or the watcher, pushes a branch there.
  const labels = item.labels.map((l) => l.name);
  let picked: Selected;
  try { picked = batched.length ? { template: cfg.flow.batch.flow[freshRisk as keyof typeof cfg.flow.batch.flow], layer: 'default' } : pickReadyFlow(cfg, home, { risk: freshRisk, repo, paths: [], labels }, pickAt(clone(), base, repo)); } catch (e) {
    if (e instanceof FlowValidationError) { hold(`not started: ${e.message}`); return null; }
    throw e;
  }
  const { template } = picked;
  const continues = headOf({ repo, branch }) !== null;
  let runId: string;
  try { runId = startFlowRun({ repo, clone: clone(), base: into, ...(parent === undefined ? {} : { stack: parent }), branch, issue: n, ...(inside ? {} : { tracker: home, key: issue.key === true }), ...(issue.queued === undefined ? {} : { queued: true }), ...(retry ? { retry: true } : {}), ...(batched.length ? { batch: { issues: batched.map((b) => ({ number: b.item.number, title: b.item.title, body: b.item.body })), hardFiles: cfg.flow.batch.hardFiles } } : {}), title: item.title, body: item.body, risk: freshRisk, labels, models, continues, taskKeys: [key(home, n), ...batched.map((b) => key(home, b.item.number))], template, step: picked.step, sandbox: poll.cfg.sandbox, files, config: cfg }, flowHooks); } catch (e) {
    if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) {
      if (batched.length) unbatched.add(ref(n));
      hold(`not started: ${e.message}`);
      return null;
    }
    throw e;
  }
  unbatched.delete(ref(n));
  startedRetry(home, n);
  return { runId, template, continues };
}
// Claims the issue and its batch for the run that started.
function claimRun({ l: { repo, home, poll, inside, names, ready, ref, board }, c: { blockersRead }, issue, files, started }: ReadyStart, batched: Fresh['batched'], branch: string, { runId, template, continues }: Started, hold: HoldStart) {
  const n = issue.number;
  // A run whose start was not recorded ended at once, and its end gave the issue to the owner (flowEnded).
  const run = reduceRun(runId, readJournal(runId).events);
  if (run.status === 'ended') return hold(`not started: flow run ${runId} ended ${run.outcome ?? ''} at its start: ${run.reason ?? ''}`, null);
  // The run holds its build's slot from its start (holdRunSlots): later starts of this poll count it.
  poll.running.add(branchKey(repo, branch));
  // Its worker starts once the run advanced, so no further issue takes a busy computer's one start this poll.
  poll.claimed = true;
  poll.runFiles.set(branchKey(repo, branch), files);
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
  note(poll, ref(n), `flow run ${runId} of ${template} ${continues ? 'continues' : 'started on'} ${branch}${batched.length ? ` with ${batched.map((b) => ref(b.item.number)).join(', ')}` : ''}${claim}`);
}
// Starts the flow run of one picked issue as its turn comes: the starts before it in the order took their slots.
export function startReady(s: ReadyStart, hold: HoldStart) {
  const turn = turnOf(s, hold);
  const item = turn && readItem(s, hold);
  if (!turn || !item) return;
  const fresh = readBatch(s, item);
  const chosen = freshModels(s, turn, item, fresh, hold);
  const placed = chosen && placeOf(s, item, chosen.freshRisk, hold);
  if (!chosen || !placed) return;
  const run = startRun(s, turn.retry, item, fresh.batched, chosen, placed, hold);
  if (run) claimRun(s, fresh.batched, placed.branch, run, hold);
}
// The watcher's (self) retry comment is the record of the branch issue n's retried worker pushed: the branch it names, where that
// is one of issue n's branches (branchOf), else undefined.
function retriedBranch(comments: Post[], self: string, n: number): string | undefined {
  const post = comments.findLast((c) => retryPost(c.author, c.body, self));
  const named = post?.body?.slice(RETRY.length).match(new RegExp(`${RETRY_BRANCH} \`([^\`]+)\``))?.[1];
  return named !== undefined && new RegExp(`^(?:feat|fix)/${n}-[a-z0-9-]+$`).test(named) ? named : undefined;
}
