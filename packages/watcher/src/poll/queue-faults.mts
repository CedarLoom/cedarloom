// The faults of a repository's merge queue (merge/queue-fault.mts): found where a check fails alike for two pull requests tested apart, each
// with its one fix, which goes to the front of the queue, and the pull requests it holds until that fix takes effect.
import { mergesItself } from '@cedarloom/config/config';
import { inMode, NOT_MINE } from '@cedarloom/config/triggers';
import { budget } from '@cedarloom/providers/registry';
import { sameRepo } from '@cedarloom/shared/repository';
import { COMMIT, HOUR, isTaken, key, message, namesOf, note, noteHeld, notes, noTried, own, owned, ownerLift, repositoryOf, sameLabel } from '../common.mts';
import { STARTED } from '../merge/comments.mts';
import { type Away, mayQueue, queueState, type QueueState } from '../merge/merge-queue.mts';
import { type Failure, failuresOf, keepFaults, type QueueFault, settledSince } from '../merge/queue-fault.mts';
import { listedOf, runsOf } from '../records/flow-runs.mts';
import { hasLabel, type Pr } from '../records/pull-request.mts';
import { prTaken } from '../records/takes.mts';
import { keptAt } from '../runs/end.mts';
import { flowHooks } from '../runs/ended.mts';
import { isFlowRun } from '../runs/facts.mts';
import { causeOf, startFix } from '../select/red.mts';
import { stopFollowUp } from '../starts/follow-up.mts';
import { adoptRed, queueTask } from '../watch.mts';
import { isJobOf } from './pull-poll.mts';
import type { RepoPoll } from './repo.mts';

// How long a fault that holds no pull request is remembered, so that the same failure starts no second fix flow run.
const KEPT = 7 * 24 * HOUR;
const CAUSE_SHOWN = 300;

// pr's standing to its base's merge queue, read once a poll.
export function queueOnce(r: RepoPoll, pr: Pr): QueueState {
  const read = r.queueStates.get(pr.number) ?? queueState(r, pr);
  r.queueStates.set(pr.number, read);
  return read;
}
const branchOf = (f: QueueFault) => `cedarloom/queue-${f.key.slice(0, 7)}`;
const holdsAny = (f: QueueFault) => Object.keys(f.pulls).length > 0;
// The fix flow run of f, found by its branch, so none starts twice after a restart.
const runOf = ({ repo, poll }: RepoPoll, f: QueueFault) => runsOf(poll)
  .filter((x) => isFlowRun(x.runId) && x.issue === null && sameRepo(x.repo, repo) && x.branch === branchOf(f) && Date.parse(x.startedAt ?? '') >= Date.parse(f.since))
  .sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? '')).at(-1);

// Whether the count comment line is of a follow-up on head for a failure in the merge queue alone.
const queueOnly = (line: string, head: string) => {
  const [, at, reasons = ''] = STARTED.exec(line) ?? [];
  return at === head && reasons.startsWith('merge queue CI red: ') && !reasons.includes('; ');
};
// f holds pr for its removal left, by failure x. What the watcher did for that failure is taken back: a follow-up for it alone stops and counts
// no try, one that ended at this head counts none either, and needs-human goes where the watcher set it for that.
function hold({ repo, poll, names }: RepoPoll, f: QueueFault, pr: Pr, left: Away, x: Failure) {
  const n = pr.number, head = pr.headRefOid, at = `${repo}#${n}`;
  f.pulls[n] = { head, at: left.at!, run: x.run };
  if (prTaken(poll, repo, n, pr.headRefName)) return;
  const tries = poll.jobs.filter((j) => isJobOf(repo, pr, j) && j.followUp === true && !j.review && queueOnly(j.counted ?? j.count ?? '', head));
  for (const j of tries) {
    if (j.handled) { if (j.counted) noTried(repo, n, j.job, j.counted); }
    else if (!j.stopped && !isTaken(j)) stopFollowUp(poll, at, j, `${f.name} fails in the merge queue for other pull requests too`);
  }
  if (!hasLabel(pr, names.needsHuman)) return;
  let why = '';
  owned((all) => { why = all[key(repo, n)]?.reason ?? ''; return false; });
  const forIt = why.startsWith('not queued again, ') || (why.startsWith('needs-human: ') && why.includes('merge queue CI red: '))
    || (tries.length > 0 && why === `needs-human: a follow-up left the head at ${head}`) || tries.some((j) => why.startsWith(`worker ${j.job} `));
  if (!forIt) return;
  ownerLift(repo, n, 'pull request');
  pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
}
// Puts pr, the fix of a fault, first: it enters the queue at the front (landMerge), and one queued behind others is taken out and queued there
// once per head, where the host can.
function goesFirst(r: RepoPoll, pr: Pr) {
  const { repo, poll, cfg, names, watchOnly } = r, at = `${repo}#${pr.number}`, head = pr.headRefOid;
  r.queueFixes.add(pr.number);
  if (watchOnly || r.theirs(pr) || !mergesItself(cfg.answers) || poll.fronted?.get(at) === head || !mayQueue(r, pr) || hasLabel(pr, names.needsHuman) || prTaken(poll, repo, pr.number, pr.headRefName)) return;
  const { queued, first } = queueOnce(r, pr);
  if (!queued || first !== false) return;
  (poll.fronted ??= new Map()).set(at, head);
  repositoryOf(repo).dequeuePullRequest(repo, pr.number);
  r.queueStates.delete(pr.number);
  // The watcher's own removal, so a failed enqueue leaves it to be queued again on the next poll.
  const left = poll.left?.get(at), read = left?.head === head ? left : { verdicts: -Infinity, texts: -Infinity };
  (poll.left ??= new Map()).set(at, { head, at: Date.now(), verdicts: read.verdicts, texts: read.texts });
  if (repositoryOf(repo).enqueuePullRequest(repo, pr.number, head, true) !== head) throw new Error(`#${pr.number} was taken out of the merge queue and not queued again at ${head.slice(0, 7)}`);
  (poll.enqueued ??= new Map()).set(at, head);
  note(poll, `${at} queue`, `moved to the front of the merge queue at ${head.slice(0, 7)}`);
}
const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
// Whether pr says that it fixes f: opened since the check first failed, with a title that names the merge queue and the failed job.
const saysFixes = (pr: Pr, f: QueueFault) => Date.parse(pr.createdAt) > Date.parse(f.since) && words(f.job).trim() !== '' && [words(f.job), ' merge queue '].every((part) => words(pr.title).includes(part));

// One poll of fault f: its fix, which is adopted or started where there is none, and its one line (cedarloom status, overview), with the owner's
// step once its fix is used up.
function repair(r: RepoPoll, f: QueueFault) {
  const { repo, base, poll, prs, cfg, clone, owners, watchOnly } = r;
  const at = `${repo} ${base} merge queue ${f.key.slice(0, 7)}`, step = `${at} fix`;
  const pulls = Object.keys(f.pulls).map(Number), page = (n: number) => repositoryOf(repo).webUrl(repo, { kind: 'run', number: n });
  const line = `${f.name} fails alike for ${pulls.length ? pulls.map((n) => `#${n}`).join(', ') : 'pull requests that moved on'}`;
  const say = (what: string, level: 'info' | 'error' = 'info') => noteHeld(poll, at, `${line}, ${what}`, 'merges', level);
  const noStep = () => { if (notes.get(step.toLowerCase())?.hold === 'owner') note(poll, step, 'no fix of yours is asked for now'); };
  const over = (why: string) => { noStep(); if (notes.get(at.toLowerCase())?.hold === 'merges') note(poll, at, why); };
  const settle = (when: string | null, why: string) => { f.settled = when ?? new Date().toISOString(); delete f.adopted; over(`${why}, the pull requests it held are queued again`); };
  if (f.settled !== undefined) return;
  const run = runOf(r, f), pull = run && prs.find((pr) => !pr.isCrossRepository && (pr.number === run.pr || pr.headRefName === run.branch));
  if (run && !f.spent) {
    if (!pull && run.pr !== null) {
      const { mergedAt } = repositoryOf(repo).pullRequest(repo, run.pr);
      if (mergedAt) return settle(mergedAt, `fixed by #${run.pr}`);
    }
    const cause = run.status === 'ended' ? causeOf(run)?.split('\n')[0]?.slice(0, CAUSE_SHOWN) : undefined;
    if (cause) return settle(run.endedAt, `flow run ${run.runId} found no cause in the code (${cause})`);
    if (run.status === 'open' || pull) {
      noStep();
      say(`fix flow run ${run.runId} of ${run.template} ${run.status === 'open' ? 'runs' : `ended ${run.outcome ?? ''}`.trim()} on ${run.branch}${pull ? `, pull request #${pull.number}` : ''}`);
      if (pull) goesFirst(r, pull);
      return;
    }
  }
  if (f.adopted !== undefined && !prs.some((pr) => pr.number === f.adopted)) {
    const { mergedAt } = repositoryOf(repo).pullRequest(repo, f.adopted);
    if (mergedAt) return settle(mergedAt, `fixed by #${f.adopted}`);
    delete f.adopted;
  }
  if (!holdsAny(f)) return over('holds no pull request now');
  if (watchOnly) {
    noStep();
    return say(`no fix: ${inMode('watch')}`);
  }
  const appBot = namesOf(repo).repository === 'github' ? poll.appBot ?? null : null;
  const adopted = adoptRed(prs.filter((pr) => !Object.hasOwn(f.pulls, pr.number)), { base, self: poll.self ?? '', appBot, codeOwners: owners, ...(f.adopted === undefined ? {} : { current: f.adopted }), contains: (pr) => saysFixes(pr, f), own: (pr) => own(repo, pr.checks) });
  if (adopted) {
    f.adopted = adopted.number;
    noStep();
    say(`adopted #${adopted.number} as the fix`);
    return goesFirst(r, adopted);
  }
  delete f.adopted;
  const asks = (why: string) => note(poll, step, `${line}: ${why}. Fix it yourself, in a pull request whose title names the merge queue and ${f.job}: ${page(f.pulls[pulls[0]!]!.run)}`, 'warn', 'owner');
  if (run) {
    say(`fix flow run ${run.runId} of ${run.template} ended ${run.outcome ?? ''}`.trim());
    return asks(`flow run ${run.runId} of ${run.template} ended ${run.outcome ?? ''} and the check still fails, so no other starts for it${keptAt(run)}`);
  }
  // The watcher that fixes it may do so in a pull request this one does not adopt, so its owner ends the hold.
  if (!r.shared) {
    say(`no fix: ${NOT_MINE}`);
    return asks(`${NOT_MINE}, so queue yours again once it is fixed`);
  }
  // A flow run whose journal cannot be read may be its fix.
  const unread = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  if (unread) return say(`fix not started: flow run ${unread.runId}'s journal not read: ${unread.error}`, 'error');
  startFix({ repo, base, at, line, branch: branchOf(f), title: `${base} merge queue: ${f.name}`, body: () => queueTask({ repo, base, name: f.name, pulls, pages: [...new Set(Object.values(f.pulls).map((p) => page(p.run)))] }), off: asks, on: noStep }, clone, cfg, poll, flowHooks);
}
function tryRepair(r: RepoPoll, f: QueueFault) {
  try { repair(r, f); } catch (e) {
    if (budget.paused()) throw e;
    noteHeld(r.poll, `${r.repo} ${r.base} merge queue ${f.key.slice(0, 7)}`, `${f.name} fails alike for pull requests, not all of its fix handled, tried again next poll: ${message(e)}`, 'merges', 'error');
  }
}
// Goes on with each fault of the repository's queue, before its pull requests are judged: which of them is a fix, and which fix took effect.
export function pollFaults(r: RepoPoll) {
  if (!r.configRead || !r.faults.length) return;
  const before = JSON.stringify(r.faults);
  try {
    for (const f of r.faults) {
      for (const [n, { head }] of Object.entries(f.pulls)) if (r.prs.find((pr) => pr.number === Number(n))?.headRefOid !== head) delete f.pulls[n];
      tryRepair(r, f);
    }
    r.faults = r.faults.filter((f) => holdsAny(f) || Date.now() - Date.parse(f.settled ?? f.since) < KEPT);
  } finally { if (JSON.stringify(r.faults) !== before) keepFaults(r.repo, r.faults); }
}
// The fault of the queue that holds pr, which the queue turned away (left), or null where its failure is its own or that of nobody else yet: a
// known one, or a new one where another pull request, tested on the base apart from it, failed in the same step with the same error.
export function faultFor(r: RepoPoll, pr: Pr, left: Away): QueueFault | null {
  if (left.fault) return left.fault;
  const { at } = left;
  if (at === null || r.queueFixes.has(pr.number)) return null;
  for (const x of failuresOf(left.failed)) {
    // A removal before the fix took effect is held by the settled fault, which lets it be queued again.
    const known = r.faults.find((f) => f.key === x.key && (f.settled === undefined || settledSince(f, at)));
    if (!known) continue;
    hold(r, known, pr, left, x);
    keepFaults(r.repo, r.faults);
    return known;
  }
  const mine = failuresOf(left.runs);
  if (!mine.length) return null;
  const others = r.prs.flatMap((o) => {
    if (o.number === pr.number || o.baseRefName !== pr.baseRefName || o.isCrossRepository || r.queueFixes.has(o.number) || !COMMIT.test(o.headRefOid)) return [];
    try {
      const away = queueOnce(r, o).away();
      return away === null || away.at === null ? [] : [{ pr: o, left: away, at: away.at, own: failuresOf(away.runs), all: failuresOf(away.failed) }];
    } catch (e) {
      // One whose merge group still runs, or cannot be read, tells nothing yet.
      if (budget.paused()) throw e;
      return [];
    }
  });
  const before = (k: string) => r.faults.find((f) => f.key === k);
  const like = (k: string) => others.filter((o) => !(before(k) && settledSince(before(k)!, o.at)));
  const shared = mine.find((x) => like(x.key).some((o) => o.own.some((y) => y.key === x.key)));
  if (!shared) return null;
  const alike = like(shared.key).flatMap((o) => { const x = o.all.find((y) => y.key === shared.key); return x ? [{ ...o, x }] : []; });
  let fault = before(shared.key);
  if (fault) {
    // Its fix took effect and it fails again.
    if (runOf(r, fault)) fault.spent = true;
    delete fault.settled;
    fault.pulls = {};
  } else r.faults.push(fault = { key: shared.key, job: shared.job, name: shared.name, since: new Date(Math.min(...[at, ...alike.map((o) => o.at)].map((t) => Date.parse(t)))).toISOString(), pulls: {} });
  hold(r, fault, pr, left, shared);
  for (const o of alike) hold(r, fault, o.pr, o.left, o.x);
  keepFaults(r.repo, r.faults);
  tryRepair(r, fault);
  keepFaults(r.repo, r.faults);
  return fault;
}
