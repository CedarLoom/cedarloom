// The watcher's ready issues (docs/watcher-start-order.md#ready-issues), without I/O: which issues start a build worker, and the brief each
// worker gets, with only the issue text whose author trusted(item) accepts.
import { byAgent } from '../pipeline/thread.mjs';
import { ready, startsAfter } from '../skills/workflow/text.mts';
import { SHARED, type Area } from './order.mts';
import { fnmatch, NEEDS_OWNER, SESSION } from './watch.mts';

// An open issue with the ready label, the login of whoever last added that label (from its timeline), or null when no event names one,
// its open blocking issues (`#12`, or `owner/repo#12` in another repository), the files it names (named) and its body. queued: its
// position in the owner's local queue, which needs no label: the owner put it there on this machine. files: in a repository with areas,
// the repository's files it names (filesOf).
export type ReadyIssue = { number: number; labels: { name: string }[]; labeler: string | null; blockers: string[]; named: string[]; files?: string[]; body: string; queued?: number };
// What changes files now: an open pull request (`#12`) and the files it changes.
export type Open = { by: string; files: string[] };

// The priority labels the watcher creates, with their descriptions. Any cl:p<number> ranks by its number, the lowest first.
export const PRIORITIES = [['cl:p1', 'CedarLoom priority 1: starts before cl:p2'], ['cl:p2', 'CedarLoom priority 2, as an unlabelled issue: starts before cl:p3'], ['cl:p3', 'CedarLoom priority 3: starts after unlabelled ready issues']] as const;
// An issue's cl:p<number> label of the lowest number, in lower case; null without one.
export const priority = (labels: { name: string }[]) => labels.map((l) => l.name.toLowerCase()).filter((n) => /^cl:p\d{1,9}$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))[0] ?? null;
// An issue's priority: the number of its priority label, 2 without one.
const rank = (issue: ReadyIssue) => Number(priority(issue.labels)?.slice(4) ?? 2);

// The paths an issue's body names: each word with a / or a file extension, without a leading ./ or / and trailing punctuation, and
// a link to a file on GitHub (`.../blob/<ref>/<path>`) as its path.
export const paths = (body: string): string[] =>
  [...new Set(body.split(/[^\w./@+-]+/).map((t) => t.replace(/^.*?\/(?:blob|tree)\/[^/]+\//, '').replace(/^\.?\/+/, '').replace(/[./]+$/, '')).filter((t) => /\/|\.\w+$/.test(t)))];

// Whether named names file: the whole path or its trailing segments, as an issue writes `watcher/cedarloom.mts` for a deeper file.
const names = (named: string[]) => (file: string) => named.some((t) => file === t || file.endsWith(`/${t}`));

// The repository's files that the paths named name, from the default branch's files (tracked), built once per read: a path that is
// one file and the trailing part of no other, else the one file it is the trailing part of. A path with a / that names no file counts
// as a new file where its folder is a folder of the repository or the trailing part of exactly one. A word that names no file or
// several, as prose's `e.g` or `and/or`, a link or a bare `index.ts` does, names none.
export function filesOf(tracked: string[]): (named: string[]) => string[] {
  const all = new Set(tracked), folders = new Set(tracked.flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  const byName = new Map<string, string[]>();
  for (const f of tracked) { const n = f.slice(f.lastIndexOf('/') + 1); byName.set(n, [...(byName.get(n) ?? []), f]); }
  const one = (t: string): string[] => {
    const name = t.slice(t.lastIndexOf('/') + 1);
    const ends = (byName.get(name) ?? []).filter((f) => f.endsWith(`/${t}`));
    if (ends.length) return ends.length === 1 && !all.has(t) ? ends : [];
    if (all.has(t)) return [t];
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

// An issue's tier in the start order (order.mts): its priority, and within a priority one whose named files overlap an open pull request
// after one whose files overlap none.
export const tier = (issue: ReadyIssue, open: Open[]) => rank(issue) * 2 + Number(open.some((o) => o.files.some(names(issue.named))));

// The issues that start a build worker now and why each other one waits. trusted(login): write access to the repository; room: the
// issues the worker cap allows now (the limits per scope hold each picked issue as its start comes); waits: what an issue past the room
// waits for; hot: the repository's hotFiles; open: the open pull requests; areas: the repository's areas; starting: the build workers
// without a pull request yet, each with the files its issue names (filesOf); areaRoom: each area's room under its own limits and the limit that
// sets it, which each issue picked in it takes one of; now: the time in milliseconds; pull(ref): the state of pull request
// owner/repo#number, or why the watcher cannot read it. An issue whose body fails the ready check (text.mts ready) waits with
// its problems. An issue waits for each item of its Starts after line (text.mts startsAfter) that still holds: a time not yet passed or a
// pull request not merged, read only once nothing before it holds the issue. An issue whose area has no room waits for it and takes no slot of room. An issue that names a hot file waits while an open pull request or an issue picked before it changes that file. In a
// repository with areas, an issue waits while an open pull request, a starting worker or an issue picked before it changes one of its
// files, so the work of one area on overlapping files starts one after another; files in different areas never overlap. Queued issues
// go first in queue order, then by tier, then the oldest.
export function pick(issues: ReadyIssue[], { trusted, room, waits, hot, open, now, pull, areas = [], starting = [], areaRoom = [] }: { trusted: (login: string) => boolean; room: number; waits: string; hot: string[]; open: Open[]; now: number; pull: (ref: string) => 'merged' | 'open' | 'closed' | { unread: string }; areas?: Area[]; starting?: Open[]; areaRoom?: { area: string; room: number; by: string }[] }): { picked: number[]; skipped: { number: number; reason: string; problems?: string[] }[] } {
  const picked: number[] = [], skipped: { number: number; reason: string; problems?: string[] }[] = [];
  const holders = [...open];
  const changing = areas.length ? [...open, ...starting] : [];
  const left = new Map(areaRoom.map((a) => [a.area, { ...a }]));
  const tiers = new Map(issues.map((issue) => [issue, tier(issue, open)]));
  const queued = (i: ReadyIssue) => i.queued ?? Number.MAX_SAFE_INTEGER;
  // Why a body's Starts after line holds it, naming each item that holds, or null.
  const after = (body: string) => {
    const { times, pulls } = startsAfter(body);
    const holding = [...times.filter((t) => t.at > now).map((t) => t.item), ...pulls.flatMap((ref) => {
      const state = pull(ref);
      return state === 'merged' ? [] : [state === 'open' ? `${ref} merges` : state === 'closed' ? `${ref}, closed without merging` : `${ref}, which the watcher cannot read (${state.unread})`];
    })];
    return holding.length ? `starts after ${holding.join(' and ')}` : null;
  };
  for (const issue of [...issues].sort((a, b) => queued(a) - queued(b) || (tiers.get(a) ?? 0) - (tiers.get(b) ?? 0) || a.number - b.number)) {
    const labels = issue.labels.map((l) => l.name.toLowerCase());
    const mine = hot.filter(names(issue.named));
    const held = holders.flatMap((h) => mine.filter((f) => h.files.includes(f)).map((f) => `${h.by} changes hot file ${f}`))[0]
      ?? changing.flatMap((h) => h.files.filter((f) => issue.files?.includes(f)).map((f) => `${h.by} changes ${f} in area ${inAreas([f], areas).join(', ')}`))[0];
    const mineAreas = inAreas(issue.files ?? [], areas).flatMap((a) => left.get(a) ?? []);
    const full = mineAreas.find((a) => a.room < 1);
    const untrusted = issue.queued !== undefined ? null
      : issue.labeler === null ? 'no label event names who marked it ready'
      : !trusted(issue.labeler) ? `marked ready by ${issue.labeler}, who has no write access` : null;
    const problems = labels.includes(SESSION) || labels.includes(NEEDS_OWNER) || untrusted ? [] : ready(issue.body);
    const reason = labels.includes(SESSION) ? `a worker holds it (${SESSION})`
      : labels.includes(NEEDS_OWNER) ? `it waits for the owner (${NEEDS_OWNER})`
      : untrusted ?? (problems.length ? `its body fails the ready check: ${problems.join('; ')}`
      : issue.blockers.length ? `blocked by ${issue.blockers.join(', ')}` : after(issue.body) ?? held ?? (full ? `it waits for room under ${full.by}` : picked.length >= room ? `it waits for ${waits}` : null));
    if (reason) skipped.push({ number: issue.number, reason, ...(problems.length ? { problems } : {}) });
    else {
      picked.push(issue.number);
      holders.push({ by: `#${issue.number}`, files: mine });
      if (areas.length) changing.push({ by: `#${issue.number}`, files: issue.files ?? [] });
      for (const a of mineAreas) Object.assign(a, { room: a.room - 1, by: `${a.by}, with #${issue.number} picked` });
    }
  }
  return { picked, skipped };
}

// Why the parked draft n still waits, or null: another open pull request changes one of its hot files, unless it is a parked draft
// opened after n, so drafts on one file resume oldest first and a waiting one holds no file for the others.
export function parkedBehind(n: number, open: (Open & { number: number; parked: boolean })[], hot: string[]): string | null {
  const mine = open.find((o) => o.number === n)?.files.filter((f) => hot.includes(f)) ?? [];
  return open.flatMap((o) => (o.number === n || (o.parked && o.number > n) ? [] : mine.filter((f) => o.files.includes(f)).map((f) => `${o.by} changes hot file ${f}`)))[0] ?? null;
}

// An issue or a comment as the REST API gives it; user null for a deleted account.
export type Item = { user: { login: string } | null; author_association: string; body: string | null; created_at: string; html_url: string };
export type Entry = { kind: 'body' | 'comment'; author: string | null; at: string; url: string; agent: boolean; text: string };

// The branch of an issue: fix for a bug label, else feat, and a slug of the title in lower-case letters, digits and hyphens.
export function branchOf(number: number, title: string, labels: string[]): string {
  const slug = title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
  return `${labels.some((l) => l.toLowerCase() === 'bug') ? 'fix' : 'feat'}/${number}-${slug || 'issue'}`;
}

// An issue's trusted thread: its body, then the comments whose author trusted(item) accepts, oldest first, and how many it left out.
// The caller checks the body's author first.
export function thread(issue: Item, comments: Item[], trusted: (item: Item) => boolean): { thread: Entry[]; left: number } {
  const kept = comments.filter(trusted).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const entry = (kind: Entry['kind'], i: Item): Entry => ({ kind, author: i.user?.login ?? null, at: i.created_at, url: i.html_url, agent: byAgent(i.body), text: i.body ?? '' });
  return { thread: [entry('body', issue), ...kept.map((c) => entry('comment', c))], left: comments.length - kept.length };
}

// The build worker's brief for issue number of repo: the worker brief template (instructions/worker.md) filled in one pass, so
// issue text that holds a {placeholder} stays as written, without the template's line for the person who fills it. An issue whose
// body's author trusted(item) refuses gives null: none of its text reaches a brief.
export function workerBrief({ repo, number, title, labels, base, hot, issue, comments, trusted, template }: { repo: string; number: number; title: string; labels: string[]; base: string; hot: string[]; issue: Item; comments: Item[]; trusted: (item: Item) => boolean; template: string }): { branch: string; text: string } | null {
  if (!trusted(issue)) return null;
  const branch = branchOf(number, title, labels);
  const { thread: entries, left } = thread(issue, comments, trusted);
  const quoted = entries.map((e) => [`${e.agent ? 'Agent text' : e.kind === 'body' ? 'Issue body' : 'Comment'}, ${e.author ?? '(deleted)'}, ${e.at}, ${e.url}`, '', ...e.text.split(/\r?\n/).map((l) => (l ? `> ${l}` : '>'))].join('\n'));
  const values: Record<string, string> = {
    'owner/repo': repo, number: String(number), title, branch, base, 'list, or none': hot.length ? hot.join(', ') : 'none',
    'sibling issues, earlier attempts, the owner\'s answer; or none': 'none', thread: [...quoted, `Comments left out: ${left}`].join('\n\n'),
  };
  return { branch, text: template.replace(/^(# [^\n]*\n\n)[^\n]*\n\n/, '$1').replace(/\{([^{}\n]+)\}/g, (m, k: string) => values[k] ?? m) };
}
