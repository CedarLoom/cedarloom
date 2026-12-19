// The watcher's ready issues (docs/watcher/start-order.md#ready-issues), without I/O: which issues start a build worker, and the brief each
// worker gets, with only the issue text whose author trusted(item) accepts.
import { RISKS, type Batch, type Risk } from '../core/flow.mts';
import { UNKNOWN_EDITOR, type Editor, type Post } from '../providers/issues/contract.mts';
import { SCRIPT } from '../providers/sandbox/devcontainer.mts';
import { byAgent } from './thread.mjs';
import { ready, startsAfter } from '../skills/workflow/scripts/text.mts';
import { SHARED, sourceOf, type Area } from './order.mts';
import type { Labels } from '../core/config.mts';
import { fnmatch } from './watch.mts';

// An open issue with the ready label, the login of whoever last added that label (from its timeline), or null when no event names one,
// its open blocking issues (`#12`, or `owner/repo#12` in another repository), the repository's files it names (filesOf) and its body.
// queued: its position in the owner's local queue, which needs no label: the owner put it there on this machine.
export type ReadyIssue = { number: number; labels: { name: string }[]; labeler: string | null; blockers: string[]; files: string[]; body: string; queued?: number };

// The priority labels the watcher creates, with their descriptions. Any cl:p<number> ranks by its number, the lowest first.
export const PRIORITIES = [['cl:p1', 'CedarLoom priority 1: starts before cl:p2'], ['cl:p2', 'CedarLoom priority 2, as an unlabelled issue: starts before cl:p3'], ['cl:p3', 'CedarLoom priority 3: starts after unlabelled ready issues']] as const;
// An issue's cl:p<number> label of the lowest number, in lower case; null without one.
export const priority = (labels: { name: string }[]) => labels.map((l) => l.name.toLowerCase()).filter((n) => /^cl:p\d{1,9}$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))[0] ?? null;
// An issue's tier in the start order (order.mts): the number of its priority label, 2 without one.
export const tier = (issue: Pick<ReadyIssue, 'labels'>) => Number(priority(issue.labels)?.slice(4) ?? 2);

// The highest risk class an issue's body names (`Risk: routine|elevated|critical`, also in Markdown emphasis); defaults to elevated
// when none is named, so unlabelled issues never drop to routine.
const ISSUE_RISK = /\bRisk\W{0,6}(routine|elevated|critical)\b/gi;
export function issueRisk(body: string): Risk {
  const found = [...body.matchAll(ISSUE_RISK)].map((m) => (m[1] ?? '').toLowerCase() as Risk);
  return found.length ? RISKS[Math.max(...found.map((r) => RISKS.indexOf(r)))]! : 'elevated';
}

// Whether an issue's body names its risk class critical, as `Risk: critical`, also in Markdown emphasis: its worker starts as critical
// work. A wider match only makes work wait for the first candidate, the safe side.
export const criticalIssue = (body: string) => issueRisk(body) === 'critical';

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

// The issues that start a build worker now and why each other one waits. trusted(login): write access to the repository; room: the
// issues the worker cap allows now (the limits per scope hold each picked issue as its start comes); waits: what an issue past the room
// waits for; areas: the repository's areas; areaRoom: each area's room under its own limits and the limit that sets it, which each
// issue picked in it takes one of; now: the time in milliseconds; pull(ref): the state of pull request owner/repo#number, or why the
// watcher cannot read it. An issue whose body fails the ready check (text.mts ready) waits with its problems. An issue waits for each
// item of its Starts after line (text.mts startsAfter) that still holds: a time not yet passed or a pull request not merged, read only
// once nothing before it holds the issue. An issue whose area has no room waits for it and takes no slot of room. Queued issues go
// first in queue order, then by tier, then the oldest. Each source, the queue and the ready label, picks up to room: the start order
// (order.mts startInOrder) decides their turns, and each start checks its own room.
// batch: where on, a picked issue of the ready label that is not critical leads a group, which takes each later issue that would be
// picked but for room, of its risk class and the same areas, while the files the group's issues name stay within batch.soft; the group
// takes the lead's slot alone, and groups lists each with more than the lead, the lead first, whose later issues are neither picked nor skipped.
export function pick(issues: ReadyIssue[], { trusted, room, waits, now, pull, labels: names, areas = [], areaRoom = [], batch = null }: { trusted: (login: string) => boolean; room: number; labels: Labels; waits: string; now: number; pull: (ref: string) => 'merged' | 'open' | 'closed' | { unread: string }; areas?: Area[]; areaRoom?: { area: string; room: number; by: string }[]; batch?: Batch | null }): { picked: number[]; groups: number[][]; skipped: { number: number; reason: string; problems?: string[] }[] } {
  const picked: number[] = [], skipped: { number: number; reason: string; problems?: string[] }[] = [];
  const groups: { risk: Risk; area: string; files: Set<string>; numbers: number[] }[] = [];
  const areaOf = (i: ReadyIssue) => (areas.length ? inAreas(i.files, areas).sort().join(',') : '');
  const left = new Map(areaRoom.map((a) => [a.area, { ...a }]));
  const taken = { queue: 0, label: 0 };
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
  for (const issue of [...issues].sort((a, b) => queued(a) - queued(b) || tier(a) - tier(b) || a.number - b.number)) {
    const labels = issue.labels.map((l) => l.name.toLowerCase());
    const mineAreas = inAreas(issue.files, areas).flatMap((a) => left.get(a) ?? []);
    const full = mineAreas.find((a) => a.room < 1);
    const untrusted = issue.queued !== undefined ? null
      : issue.labeler === null ? 'no label event names who marked it ready'
      : !trusted(issue.labeler) ? `marked ready by ${issue.labeler}, who has no write access` : null;
    const session = labels.includes(names.session.toLowerCase()), owner = labels.includes(names.needsHuman.toLowerCase());
    const problems = session || owner || untrusted ? [] : ready(issue.body);
    const holds = session ? `a worker holds it (${names.session})`
      : owner ? `it waits for the owner (${names.needsHuman})`
      : untrusted ?? (problems.length ? `its body fails the ready check: ${problems.join('; ')}`
      : issue.blockers.length ? `blocked by ${issue.blockers.join(', ')}` : after(issue.body));
    // An issue that names no file would join any group without adding to its files, so it never groups.
    const risk = issueRisk(issue.body), groupable = batch !== null && issue.queued === undefined && risk !== 'critical' && issue.files.length > 0;
    const joins = holds === null && groupable ? groups.find((g) => g.risk === risk && g.area === areaOf(issue) && new Set([...g.files, ...issue.files]).size <= batch.soft) : undefined;
    const reason = holds ?? (joins ? null : full ? `it waits for room under ${full.by}` : taken[sourceOf(issue)] >= room ? `it waits for ${waits}` : null);
    if (reason) skipped.push({ number: issue.number, reason, ...(problems.length ? { problems } : {}) });
    else if (joins) {
      joins.numbers.push(issue.number);
      for (const f of issue.files) joins.files.add(f);
    } else {
      picked.push(issue.number);
      taken[sourceOf(issue)] += 1;
      for (const a of mineAreas) Object.assign(a, { room: a.room - 1, by: `${a.by}, with #${issue.number} picked` });
      if (groupable) groups.push({ risk, area: areaOf(issue), files: new Set(issue.files), numbers: [issue.number] });
    }
  }
  return { picked, groups: groups.map((g) => g.numbers).filter((n) => n.length > 1), skipped };
}

export type Entry = { kind: 'body' | 'comment'; author: string | null; at: string; url: string; agent: boolean; text: string };

// Text in lower-case letters, digits and hyphens.
const slugOf = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// The part of an issue's branch that names it: its number, after an outside tracker's slug (tracker, null for the repository's own
// issue), so the issues of a repository and of its trackers never share a branch.
export const branchStem = (tracker: string | null, number: number) => (tracker === null ? `${number}` : `${slugOf(tracker)}-${number}`);
// The branch of an issue: fix for a bug label, else feat, its stem and a slug of the title.
function branchOf(stem: string, title: string, labels: string[]): string {
  const slug = slugOf(title).slice(0, 50).replace(/-+$/, '');
  return `${labels.some((l) => l.toLowerCase() === 'bug') ? 'fix' : 'feat'}/${stem}-${slug || 'issue'}`;
}

// The trust rule for an outside tracker's text, from trust(account) for one account: its creator and every account that edited it (a post
// with no editors listed counts as edited by an unknown one) each count, and an owner or admin there is no owner of this repository.
export const outsideTrust = (trust: (account: { author: string | null; association: string }) => boolean) => {
  const alone = (account: Editor) => trust({ ...account, association: 'NONE' });
  return (post: Post & { editors?: Editor[] }) => alone(post) && (post.editors ?? [UNKNOWN_EDITOR]).every(alone);
};

// An issue's trusted thread: its body, then the comments whose author trusted(item) accepts, oldest first, and how many it left out.
// The caller checks the body's author first.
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
// The rules every worker the watcher starts follows: the Rules section of the worker brief template (instructions/worker.md), filled.
export const workerRules = (template: string) => template.slice(template.indexOf('\n## Rules\n') + 1).replaceAll('{devcontainer.mts}', SCRIPT).trimEnd();

// The build worker's brief for issue number of repo: the worker brief template (instructions/worker.md) filled in one pass, so
// issue text that holds a {placeholder} stays as written, without the template's line for the person who fills it. An issue whose
// body's author trusted(item) refuses gives null: none of its text reaches a brief. kept: the branch a retried worker pushed, which
// the brief names in place of the issue's branch (branchOf). facts: the config facts (config.mts configFacts). reviewAfter: the issue's
// class where the watcher's review follow-up reviews the pull request once green (watch.mts reviewAfterOf), which skips the worker's
// own review and fix steps, else null. outside: the outside tracker that holds the issue and its reference there, as PROJ-12: no
// closing line of repo closes it, so the pull request names it and the watcher closes it once that merges.
export function workerBrief({ repo, number, outside, title, labels, base, issue, comments, trusted, template, kept, facts, reviewAfter }: { repo: string; number: number; outside?: { tracker: string; ref: string }; title: string; labels: string[]; base: string; issue: Post; comments: Post[]; trusted: (post: Post) => boolean; template: string; kept?: string | undefined; facts: string; reviewAfter: Risk | null }): { branch: string; text: string } | null {
  if (!trusted(issue)) return null;
  const branch = kept ?? branchOf(branchStem(outside?.tracker ?? null, number), title, labels);
  const ref = outside?.ref ?? `${repo}#${number}`;
  const values: Record<string, string> = {
    issue: ref, title, branch, base,
    closing: outside ? `that names \`${ref}\` in its title, without a closing line: the watcher closes \`${ref}\` once it merges` : `with the repository provider's closing line for \`${ref}\` (a done check, also in a template)`,
    'sibling issues, earlier attempts, the owner\'s answer; or none': 'none', 'devcontainer.mts': SCRIPT, thread: threadText(issue, comments, trusted),
    'config facts': facts,
    review: reviewAfter ? ` At the issue's risk class, ${reviewAfter}, skip its review and fix steps (3 and 4, in the critical flow its review and fix rounds) and open the pull request after the gate: the watcher's review follow-up reviews it once its checks are green. A class you find higher runs them.` : '',
  };
  return { branch, text: template.replace(/^(# [^\n]*\n\n)[^\n]*\n\n/, '$1').replace(/\{([^{}\n]+)\}/g, (m, k: string) => values[k] ?? m) };
}
