// The watcher's ready issues (docs/watcher/start-order.md#ready-issues), without I/O: which issues start a flow run, on which branch, and
// the thread its steps read, with only the issue text that counts (issue-trust.mts).
import type { Post } from '@cedarloom/contracts/tracker';
import { DEVCONTAINER_SCRIPT as SCRIPT } from '@cedarloom/providers/sandbox/registry';
import { byAgent, fromOutside } from '@cedarloom/shared/thread';
import { type AwaitedTicket, ready, startsAfter } from '@cedarloom/shared/issue-text';
import { SHARED, sourceOf, type Area } from '@cedarloom/shared/order';
import type { Labels } from '@cedarloom/config/config';
import { BRANCH_CHECK } from './alerts.mts';
import { NO_LABELER, OUTSIDE } from './issue-trust.mts';
import { fnmatch } from './merge/code-owners.mts';

// An issue that holds another back: its reference, and how it was closed without its work done (dropped), null while it is open.
export type Holding = { ref: string; dropped: string | null };
// Why those issues hold it.
export const blockedBy = (blockers: Holding[]) => `blocked by ${blockers.map((b) => (b.dropped === null ? b.ref : `${b.ref} (${b.dropped})`)).join(', ')}`;

// An open issue with the ready label, the login of whoever last added that label (from its timeline), or null when no event names one,
// the issues that hold it back (`#12`, or `owner/repo#12` in another repository), the repository's files it names (filesOf) and its body.
// queued: its position in the owner's local queue, which needs no label: the owner put it there on this machine.
// stacked: its pull request stacks on the one below it (stack.mts), so no blocker or Starts after line holds it.
export type ReadyIssue = { number: number; labels: { name: string }[]; labeler: string | null; blockers: Holding[]; files: string[]; body: string; queued?: number; stacked?: true };

// The priority labels the watcher creates, with their descriptions. Any cl:p<number> ranks by its number, the lowest first.
export const PRIORITIES = [['cl:p1', 'CedarLoom priority 1: starts before cl:p2'], ['cl:p2', 'CedarLoom priority 2, as an unlabelled issue: starts before cl:p3'], ['cl:p3', 'CedarLoom priority 3: starts after unlabelled ready issues']] as const;
// An issue's cl:p<number> label of the lowest number, in lower case; null without one.
export const priority = (labels: { name: string }[]) => labels.map((l) => l.name.toLowerCase()).filter((n) => /^cl:p\d{1,9}$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))[0] ?? null;
// An issue's tier in the start order (order.mts): the number of its priority label, 2 without one.
export const tier = (issue: Pick<ReadyIssue, 'labels'>) => Number(priority(issue.labels)?.slice(4) ?? 2);

// The paths an issue's body names: each word with a / or a file extension, without a leading ./ or / and trailing punctuation, and
// a link to a file on GitHub (`.../blob/<ref>/<path>`) as its path.
export const paths = (body: string): string[] =>
  [...new Set(body.split(/[^\w./@+-]+/).map((t) => t.replace(/^.*?\/(?:blob|tree)\/[^/]+\//, '').replace(/^\.?\/+/, '').replace(/[./]+$/, '')).filter((t) => /\/|\.\w+$/.test(t)))];

// The repository's files that the paths named name, from the default branch's files (tracked), built once per read: a path that is
// one file, else the one file it is the trailing part of. A path with a / that names no file counts as a new file where its folder
// is a folder of the repository or the trailing part of exactly one. A word that names no file or several, as prose's `e.g` or
// `and/or`, a link or a bare `index.ts` without a root one does, names none.
export function filesOf(tracked: string[]): (named: string[]) => string[] {
  const all = new Set(tracked), folders = new Set(tracked.flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  const byName = new Map<string, string[]>();
  for (const f of tracked) { const n = f.slice(f.lastIndexOf('/') + 1); byName.set(n, [...(byName.get(n) ?? []), f]); }
  const one = (t: string): string[] => {
    const name = t.slice(t.lastIndexOf('/') + 1);
    if (all.has(t)) return [t];
    const ends = (byName.get(name) ?? []).filter((f) => f.endsWith(`/${t}`));
    if (ends.length) return ends.length === 1 ? ends : [];
    const dir = t.slice(0, t.lastIndexOf('/'));
    if (!t.includes('/') || folders.has(dir)) return t.includes('/') ? [t] : [];
    const deeper = [...folders].filter((d) => d.endsWith(`/${dir}`));
    return deeper.length === 1 ? [`${deeper[0]}/${name}`] : [];
  };
  return (named) => [...new Set(named.flatMap(one))];
}

// The areas paths fall in: each path in every area with a glob that matches it, a path in none in shared.
export const inAreas = (paths: string[], areas: Area[]): string[] => [...new Set(paths.flatMap((p) => {
  const hit = areas.filter((a) => a.paths.some((g) => fnmatch(g).test(p))).map((a) => a.name);
  return hit.length ? hit : [SHARED];
}))];

// The issues that start a flow run now and why each other one waits. trusted(login): write access to the repository; room: the
// issues the worker cap allows now (the limits per scope hold each picked issue as its start comes); waits: what an issue past the room
// waits for; areas: the repository's areas; areaRoom: each area's room under its own limits and the limit that sets it, which each
// issue picked in it takes one of; now: the time in milliseconds; pull(ref): the state of pull request owner/repo#number, or why the
// watcher cannot read it; ticket(item): what a ticket item still waits for (select/issue-reads.mts ticketHold), or null. An issue whose body fails the ready check (issue-text.mts ready) waits with its problems, but one of formless, whose flow triages it instead. An issue waits for each
// item of its Starts after line (issue-text.mts startsAfter) that still holds: a time not yet passed, a pull request not merged or a ticket not closed or released, read only
// once nothing before it holds the issue. An issue whose area has no room waits for it and takes no slot of room. Queued issues go
// first in queue order, then by tier, then the oldest. Each source, the queue and the ready label, picks up to room: the start order
// (order.mts startInOrder) decides their turns, and each start checks its own room.
export function pick(issues: ReadyIssue[], { trusted, room, waits, now, pull, ticket, labels: names, areas = [], areaRoom = [], formless = () => false }: { formless?: (n: number) => boolean; trusted: (login: string) => boolean; room: number; labels: Labels; waits: string; now: number; pull: (ref: string) => 'merged' | 'open' | 'closed' | { unread: string }; ticket: (item: AwaitedTicket) => string | null; areas?: Area[]; areaRoom?: { area: string; room: number; by: string }[] }): { picked: number[]; skipped: { number: number; reason: string; problems?: string[] }[] } {
  const picked: number[] = [], skipped: { number: number; reason: string; problems?: string[] }[] = [];
  const left = new Map(areaRoom.map((a) => [a.area, { ...a }]));
  const taken = { queue: 0, label: 0 };
  const queued = (i: ReadyIssue) => i.queued ?? Number.MAX_SAFE_INTEGER;
  // Why a body's Starts after line holds it, naming each item that holds, or null.
  const after = (body: string) => {
    const { times, pulls, tickets } = startsAfter(body);
    const holding = [...times.filter((t) => t.at > now).map((t) => t.item), ...pulls.flatMap((ref) => {
      const state = pull(ref);
      return state === 'merged' ? [] : [state === 'open' ? `${ref} merges` : state === 'closed' ? `${ref}, closed without merging` : `${ref}, which the watcher cannot read (${state.unread})`];
    }), ...tickets.flatMap((item) => ticket(item) ?? [])];
    return holding.length ? `starts after ${holding.join(' and ')}` : null;
  };
  for (const issue of [...issues].sort((a, b) => queued(a) - queued(b) || tier(a) - tier(b) || a.number - b.number)) {
    const labels = issue.labels.map((l) => l.name.toLowerCase());
    const mineAreas = inAreas(issue.files, areas).flatMap((a) => left.get(a) ?? []);
    const full = mineAreas.find((a) => a.room < 1);
    // Here too, not at its start alone, where it would take a slot of room on each read.
    const untrusted = fromOutside(issue.body) ? OUTSIDE
      : issue.queued !== undefined ? null
      : issue.labeler === null ? 'no label event names who marked it ready'
      : !trusted(issue.labeler) ? `marked ready by ${issue.labeler}, ${NO_LABELER}` : null;
    const session = labels.includes(names.session.toLowerCase()), owner = labels.includes(names.needsHuman.toLowerCase()), parked = labels.includes(names.deferred.toLowerCase());
    const problems = session || owner || parked || untrusted ? [] : formless(issue.number) ? [] : ready(issue.body);
    const reason = session ? `a worker holds it (${names.session})`
      : owner ? `it waits for the owner (${names.needsHuman})`
      : parked ? `it is on hold (${names.deferred})`
      : untrusted ?? (problems.length ? `its body fails the ready check: ${problems.join('; ')}`
      : issue.blockers.length ? blockedBy(issue.blockers) : (issue.stacked ? null : after(issue.body)) ?? (full ? `it waits for room under ${full.by}` : taken[sourceOf(issue)] >= room ? `it waits for ${waits}` : null));
    if (reason) skipped.push({ number: issue.number, reason, ...(problems.length ? { problems } : {}) });
    else {
      picked.push(issue.number);
      taken[sourceOf(issue)] += 1;
      for (const a of mineAreas) Object.assign(a, { room: a.room - 1, by: `${a.by}, with #${issue.number} picked` });
    }
  }
  return { picked, skipped };
}

type Entry = { kind: 'body' | 'comment'; author: string | null; at: string; url: string; agent: boolean; text: string };

// Text in lower-case letters, digits and hyphens.
const slugOf = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// The part of an issue's branch that names it: its number, after an outside tracker's slug (tracker, null for the repository's own
// issue), so the issues of a repository and of its trackers never share a branch.
export const branchStem = (tracker: string | null, number: number) => (tracker === null ? `${number}` : `${slugOf(tracker)}-${number}`);
// Whether branch is one a worker or a trigger builds issue number of an outside tracker on: no Closes line of the repository links the two.
export const buildsOutside = (tracker: string, number: number, branch: string) => new RegExp(`^(?:(?:feat|fix)/${branchStem(tracker, number)}-|cedarloom/[a-z0-9-]+/${branchStem(tracker, number)}$)`).test(branch);
// The branch of an issue: fix for a bug label, else feat, its stem and a slug of the title.
export function branchOf(stem: string, title: string, labels: string[]): string {
  const slug = slugOf(title).slice(0, 50).replace(/-+$/, '');
  return `${labels.some((l) => l.toLowerCase() === 'bug') ? 'fix' : 'feat'}/${stem}-${slug || 'issue'}`;
}

// An issue's trusted thread: its body, then the comments whose author trusted(item) accepts, oldest first, and how many it left out.
// The caller checks first that the issue's own text counts.
function thread(issue: Post, comments: Post[], trusted: (post: Post) => boolean): { thread: Entry[]; left: number } {
  const kept = comments.filter(trusted).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const entry = (kind: Entry['kind'], i: Post): Entry => ({ kind, author: i.author, at: i.at, url: i.url, agent: byAgent(i.body), text: i.body });
  return { thread: [entry('body', issue), ...kept.map((c) => entry('comment', c))], left: comments.length - kept.length };
}

// An issue's trusted thread as a brief quotes it: each entry under its author, date and link, then the number of comments left out,
// never their text.
export function threadText(issue: Post, comments: Post[], trusted: (post: Post) => boolean): string {
  const { thread: entries, left } = thread(issue, comments, trusted);
  const quoted = entries.map((e) => [`${e.agent ? 'Agent text' : e.kind === 'body' ? 'Issue body' : 'Comment'}, ${e.author ?? '(deleted)'}, ${e.at}, ${e.url}`, '', ...e.text.split(/\r?\n/).map((l) => (l ? `> ${l}` : '>'))].join('\n'));
  return [...quoted, `Comments left out: ${left}`].join('\n\n');
}
// The rules every flow run's step worker follows (instructions/worker.md), filled. work: the branch its commits go to and that branch's
// base, quoted for the shell; null for a step that commits nothing, whose rules leave out the branch check.
export function workerRules(text: string, work: { branch: string; base: string } | null): string {
  const arg = (name: string) => `'${name.replaceAll("'", "'\\''")}'`;
  const rules = work === null
    ? text.split('\n').filter((line) => !line.includes('{branch-check.mts}')).join('\n')
    : text.replaceAll('{branch-check.mts}', BRANCH_CHECK).replaceAll('{branch}', () => arg(work.branch)).replaceAll('{base}', () => arg(work.base));
  return rules.replaceAll('{devcontainer.mts}', SCRIPT).trimEnd();
}
