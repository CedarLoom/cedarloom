// The owner's local issue queue (docs/watcher/start-order.md#queue), without I/O: queue.json in the watcher's state folder lists issues of
// the watched repositories (owner/repo#number) and of the outside trackers providers.issueMap maps to them (KEY-number or
// <tracker path>#number), the first to start first. An entry starts its open blockers first, depth first in their listed order, then itself
// once they are closed. A blocker closed without its work done (ready.mts Holding) holds it.
import type { Labels } from '@cedarloom/config/config';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { Holding } from './ready.mts';

// An entry of a repository or tracker path: owner/repo#number (or org/project/repo#number for Azure DevOps Services).
export const ENTRY = new RegExp(`^(${REPO_NAME.source.slice(1, -1)})#([1-9]\\d{0,9})$`);
// An entry of an outside tracker's key: KEY-number, as Jira's PROJ-12 or Linear's ENG-12, the key as providers.issueMap writes it.
const KEY_ENTRY = /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})-([1-9]\d{0,9})$/;
// An entry's tracker (a repository, a tracker path or a key), its number and whether it is a key's (KEY-number); null for no entry.
export function entryOf(entry: string): { tracker: string; n: number; key: boolean } | null {
  const path = ENTRY.exec(entry), key = path ? null : KEY_ENTRY.exec(entry);
  const [, tracker = '', n = ''] = path ?? key ?? [];
  return path || key ? { tracker, n: Number(n), key: key !== null } : null;
}
// Issue n of tracker as an entry writes it.
export const refOf = (tracker: string, n: number, key: boolean) => (key ? `${tracker}-${n}` : `${tracker}#${n}`);
// The key of the task an entry names, as keysOf (caps.mts) writes it: its tracker or repository in lower case and its number; null for no entry.
export function taskKeyOf(target: string): string | null {
  const entry = entryOf(target);
  return entry && `${entry.tracker.toLowerCase()}#${entry.n}`;
}
// Where a tracker's issues build: the watched repository, or why its entries are held.
export type Place = (tracker: string) => { repo: string } | string;
// An issue as the watcher reads it: open or not, its labels, whether an open pull request of its repository closes it (pulled), and its
// blockers, each ref an entry, read only when needed.
export type Read = { open: boolean; labels: string[]; pulled: boolean; blockers: () => Holding[] };

// An edit of the queue: add puts an issue last or at position, move puts a queued one there, remove takes it out; issues compare case
// aside. Returns the new list, or throws why the edit does not apply.
export type QueueEdit = { verb: 'add' | 'move'; issue: string; position?: number } | { verb: 'remove'; issue: string };
export function queued(list: string[], edit: QueueEdit): string[] {
  const at = list.findIndex((e) => e.toLowerCase() === edit.issue.toLowerCase());
  if (edit.verb === 'add' && at >= 0) throw new Error(`${edit.issue} is queued already, at ${at + 1}: cedarloom queue move ${edit.issue} <position>`);
  if (edit.verb !== 'add' && at < 0) throw new Error(`${edit.issue} is not queued`);
  const rest = list.filter((_, i) => i !== at);
  if (edit.verb === 'remove') return rest;
  const to = Math.min((edit.position ?? rest.length + 1) - 1, rest.length);
  return [...rest.slice(0, to), edit.issue, ...rest.slice(to)];
}

// What the queue starts: each issue with no open blocker to start, in start order (position), head where the queue's first entry that
// can start starts it (that issue or one of its blockers), a held entry passing the head to the next; the entries held, with why; and the closed entries, which leave the
// queue. place gives where an entry's tracker builds, else the entry is held. An entry with its repository's session or needsHuman
// label (labels), or one an open pull request closes, is held and stays; one with its deferred label goes on to the ready pick alone, never as
// the head and without its blockers, which holds it with that label as its reason; a blocker an open pull request closes starts
// nothing while it waits for that pull request. read may throw (a deleted issue, a failed read): that entry is held with the error.
export function resolve(entries: string[], read: (ref: string) => Read, place: Place, labels: (repo: string) => Labels) {
  const start: { ref: string; position: number; head?: true }[] = [], held: { entry: string; reason: string }[] = [], closed: string[] = [];
  // Whether no entry before this one started anything: a closed or held one passes the head on.
  let top = true;
  for (const entry of entries) {
    const head: boolean = top;
    const parsed = entryOf(entry);
    if (!parsed) { held.push({ entry, reason: 'not an issue as owner/repo#number or KEY-number' }); continue; }
    const at = place(parsed.tracker);
    if (typeof at === 'string') { held.push({ entry, reason: at }); continue; }
    try {
      const issue = read(entry);
      if (!issue.open) { closed.push(entry); continue; }
      const { session, needsHuman, deferred } = labels(at.repo);
      const has = (l: string) => issue.labels.some((n) => n.toLowerCase() === l.toLowerCase());
      const label = [session, needsHuman].find(has);
      if (label) { held.push({ entry, reason: `it has ${label}` }); continue; }
      if (issue.pulled) { held.push({ entry, reason: 'an open pull request closes it' }); continue; }
      if (has(deferred)) { start.push({ ref: entry, position: start.length }); continue; }
      const leaves: string[] = [], seen = new Set<string>();
      // The hold reason of ref and its blockers, or null; path: the issues from the entry down to ref.
      const visit = (ref: string, path: string[]): string | null => {
        seen.add(ref.toLowerCase());
        const it = ref === entry ? issue : read(ref);
        // A blocker closed since its issue's blockers were read starts nothing.
        if (!it.open) return null;
        // A blocker's deferred label is the one of its own repository; its tracker passed the checks below before it was visited.
        const parkedAs = ref === entry ? null : labels((place(entryOf(ref)!.tracker) as { repo: string }).repo).deferred;
        if (parkedAs !== null && it.labels.some((n) => n.toLowerCase() === parkedAs.toLowerCase())) return `blocker ${ref} has ${parkedAs}`;
        const blockers = it.blockers();
        if (!blockers.length) { if (!it.pulled) leaves.push(ref); return null; }
        for (const { ref: b, dropped } of blockers) {
          if (dropped !== null) return `blocker ${b} is ${dropped}`;
          const of = entryOf(b);
          if (!of || typeof place(of.tracker) === 'string') return `blocker ${b} is outside the watched repositories and trackers`;
          if (path.some((p) => p.toLowerCase() === b.toLowerCase())) return `its blockers form a cycle: ${[...path, b].join(' -> ')}`;
          if (seen.has(b.toLowerCase())) continue;
          const why = visit(b, [...path, b]);
          if (why) return why;
        }
        return null;
      };
      const why = visit(entry, [entry]);
      if (why) { held.push({ entry, reason: why }); continue; }
      let added = false;
      for (const ref of leaves) if (!start.some((s) => s.ref.toLowerCase() === ref.toLowerCase())) { start.push({ ref, position: start.length, ...(head ? { head: true as const } : {}) }); added = true; }
      if (added) top = false;
    } catch (e) { held.push({ entry, reason: (e as Error).message }); }
  }
  return { start, held, closed };
}
