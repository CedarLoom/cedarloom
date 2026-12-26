// The ready issues of one tracker as a poll lists them, and what the pick and a start ask of one.
import type { Labels } from '@cedarloom/config/config';
import { labelRisk } from '@cedarloom/config/flow';
import { doneLines, goal, size } from '@cedarloom/shared/issue-text';
import { sameRepo } from '@cedarloom/shared/repository';
import { recordPlan } from '../batch-command.mts';
import { issueLoginAt } from '../branch-rules.mts';
import { type Config, key, labelsOf, log, message, note, noteHeld, type Poll, type Queued, readJson, READY, sameLabel, trackerOf, writeJson } from '../common.mts';
import { retryPost } from '../ends.mts';
import { issueTrust } from '../issue-trust.mts';
import { expired, readOverrides, storedOf } from '../overrides.mts';
import { refOf } from '../queue.mts';
import { branchStem, PRIORITIES, priority } from '../ready.mts';
import type { Pr } from '../records/pull-request.mts';
import { queue } from '../starts.mts';
import { createLabels, isOverrideLabel, labelledIssues, takenIn } from './issue-reads.mts';

// What a poll reads the ready issues of home for, the repository itself or an outside tracker whose issues build in repo: head, the default
// branch's commit; queued, its issues in the owner's queue; labelled, whether the labelled ones are read too.
export type ReadyInput = {
  repo: string;
  home: string;
  clone: () => string;
  base: string;
  head: string | undefined;
  prs: Pr[];
  cfg: Config;
  writes: (login: string | undefined) => boolean;
  poll: Poll;
  queued: Queued[];
  labelled: boolean;
};
export type ListedIssue = Omit<Queued, 'queued'> & { queued?: number };
// The ready issues that no worker, run or pull request holds, with what the steps of the read ask of one.
export type ReadyList = ReadyInput & {
  inside: boolean;
  names: Labels;
  ready: string;
  at: string;
  issues: ListedIssue[];
  // An issue as its queue entry writes it.
  ref: (n: number) => string;
  free: (i: ListedIssue) => boolean;
  startOf: (i: ListedIssue, t: number) => Parameters<typeof queue>[1];
  waits: (i: ListedIssue, t: number, why: string) => void;
  waiting: (host: boolean) => void;
  board: (blockersOf: (i: ListedIssue) => string[] | null, started?: number[]) => void;
};
// Drops the repositories the watcher does not poll (repos: those it does) from ready.json: no poll keeps the state of their issues, so
// each overview would ask the host for every one.
export function dropUnpolledReady(repos: string[]) {
  const polled = new Set(repos.map((repo) => repo.toLowerCase()));
  const board = Object.entries(readJson<Record<string, unknown>>(READY, {})), kept = board.filter(([repo]) => polled.has(repo));
  if (kept.length < board.length) writeJson(READY, Object.fromEntries(kept));
}
// The ready issues of home as this poll lists them, on the board (ready.json); null for none.
export function readyList(input: ReadyInput): ReadyList | null {
  const { repo, home, prs, cfg, poll, queued, labelled } = input;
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
  const listed = labelled ? labelledIssues(repo, ready) : [];
  // shortcut: the newest 100 ready issues only; page through gh api once a repository keeps more ready.
  // An issue a worker of jobs.json or an open flow run holds is not read again, also one whose claim was not labelled.
  const taken = takenIn(home);
  // An outside tracker's issue whose worker's or trigger's pull request is open waits for it: no Closes line of the repository links the two.
  const building = (n: number) => !inside && prs.some((pr) => !pr.isCrossRepository && new RegExp(`^(?:(?:feat|fix)/${branchStem(home, n)}-|cedarloom/[a-z0-9-]+/${branchStem(home, n)}$)`).test(pr.headRefName));
  for (const q of queued.filter((q) => building(q.number))) noteHeld(poll, `queue ${ref(q.number)}`, `held: an open pull request of ${repo} builds it`);
  const issues: ListedIssue[] = [...queued, ...listed.filter((i) => !queued.some((q) => q.number === i.number))].filter((i) => !taken.has(i.number) && !building(i.number));
  const free = (i: ListedIssue) => !i.labels.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l.name, name)));
  // A labelled read into ready.json (a queue-only read lists no labelled issue), without the issues a worker took, each with its
  // labels, risk class (null without a risk label), Goal line and the first line of each Done when item; blockers null where it read none (a held issue, or no room). An unreadable file is this file's own cache, so it starts over.
  // shortcut: a watched repository whose ready issues are no longer read keeps its last entry, with its read time; drop it when that misleads.
  const board = (blockersOf: (i: ListedIssue) => string[] | null, started: number[] = []) => {
    if (!labelled) return;
    let kept: unknown = {};
    try { kept = readJson(READY, {}); } catch { /* starts over */ }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
    const others = kept as Record<string, unknown>;
    const entry = { repo, read: new Date().toISOString(), issues: issues.filter((i) => !started.includes(i.number)).map((i) => ({ number: i.number, title: i.title, priority: priority(i.labels), size: size(i.body), labels: i.labels.map((l) => l.name), assignees: i.assignees ?? [], risk: labelRisk(i.labels.map((l) => l.name), [names.risk]), goal: goal(i.body), done: doneLines(i.body), blockers: blockersOf(i) })) };
    try { writeJson(READY, { ...others, [repo.toLowerCase()]: entry }); } catch (e) { note(poll, 'ready', `not written: ${message(e)}`, 'error'); }
  };
  board(() => null);
  if (!issues.length) {
    clearPlan();
    note(poll, at, 'none');
    return null;
  }
  // An issue as a ready start of the start order; waits: one held at this read, with why.
  const startOf = (i: ListedIssue, t: number) => ({ repo, work: 'ready' as const, at: ref(i.number), number: i.number, title: i.title, tier: t, age: i.createdAt, ...(i.queued === undefined ? {} : { queued: i.queued }), ...(i.head ? { head: i.head } : {}) });
  const waits = (i: ListedIssue, t: number, why: string) => queue(poll, startOf(i, t), (hold) => hold(`not picked: ${why}`));
  return { ...input, inside, names, ready, at, issues, ref, free, startOf, waits, waiting, board };
}
// Whether an issue has the watcher's retry comment (retryOnce), read again only once the issue changed, as a new comment changes it.
// A failed read holds that issue alone as a retry for this poll, so it neither stops the other issues' starts nor loses an escalation.
// An outside tracker's issue gets none: its comments' authors are that tracker's accounts, never the watcher's login.
export function retried({ home, poll, inside, ref }: ReadyList, i: ListedIssue): boolean {
  if (!inside) return false;
  const at = key(home, i.number);
  const known = poll.retried.get(at);
  if (known?.updatedAt === i.updatedAt) return known.retry;
  let retry: boolean;
  try {
    retry = trackerOf(home).comments(home, i.number, false).some((p) => retryPost(p.author, p.body, issueLoginAt(home, poll)));
  } catch (e) {
    log(`${ref(i.number)}: comments not read, taken as a retry this poll: ${message(e)}`, 'warn');
    return true;
  }
  poll.retried.set(at, { updatedAt: i.updatedAt, retry });
  return retry;
}
// Whether an issue has a model override, by a label or stored on this machine; an unreadable overrides.json counts as one.
export const overrideOf = ({ home, ref }: ReadyList, i: ListedIssue) => i.labels.some((l) => isOverrideLabel(home, l.name)) || (() => { try { const o = storedOf(readOverrides(), ref(i.number)); return o !== undefined && !expired(o, Date.now()); } catch { return true; } })();
// Whose text of home's issues counts, and which waits for the App bot's login.
export const trustOf = ({ repo, home, cfg, writes, poll }: ReadyList) => issueTrust({ repo, home, cfg, writes, appBot: poll.appBot });
// The issues whose start as the lead of a batch was held for a reason of their own (the owner's ready.before step, a size without a
// runnable candidate, a template that is gone, an open pull request that closes it): they start alone, so the batch's other issues do not wait on them. Lasts until the watcher restarts.
export const unbatched = new Set<string>();
// The open pull request that closes an issue whose start it held: while it is open the pick passes over the issue, so it takes no other
// issue's room. Lasts until the watcher restarts.
export const pulledBy = new Map<string, number>();
