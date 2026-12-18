// The owner's local issue queue (docs/watcher/start-order.md#queue), without I/O: queue.json in the watcher's state folder lists owner/repo#number
// entries across the watched repositories, the first to start first. An entry starts its open blockers first, depth first in their
// listed order, then itself once they are closed.
import type { Labels } from '../core/config.mts';
import { REPO_NAME } from '../core/registry.mts';

// An entry: owner/repo#number (or org/project/repo#number for Azure DevOps Services).
export const ENTRY = new RegExp(`^(${REPO_NAME.source.slice(1, -1)})#([1-9]\\d{0,9})$`);
// An issue as the watcher reads it: open or not, its labels, whether an open pull request of its repository closes it (pulled), and its
// open blockers as owner/repo#number, read only when needed.
export type Read = { open: boolean; labels: string[]; pulled: boolean; blockers: () => string[] };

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
// is not closed starts it (that issue or one of its blockers); the entries held, with why; and the closed
// entries, which leave the queue. An entry with its repository's session or needsHuman label (labels), or one an open pull request closes, is held and stays; a
// blocker an open pull request closes starts nothing while it waits for that pull request. read may throw (a deleted issue, a failed
// read): that entry is held with the error.
export function resolve(entries: string[], read: (ref: string) => Read, watched: (repo: string) => boolean, labels: (repo: string) => Labels) {
  const start: { ref: string; position: number; head?: true }[] = [], held: { entry: string; reason: string }[] = [], closed: string[] = [];
  // Whether no entry before this one is left in the queue: a closed one leaves it.
  let top = true;
  for (const entry of entries) {
    const head: boolean = top;
    top = false;
    const repo = ENTRY.exec(entry)?.[1];
    if (!repo) { held.push({ entry, reason: 'not an issue as owner/repo#number' }); continue; }
    if (!watched(repo)) { held.push({ entry, reason: `${repo} is not watched` }); continue; }
    try {
      const issue = read(entry);
      if (!issue.open) { closed.push(entry); top = head; continue; }
      const { session, needsHuman } = labels(repo);
      const label = [session, needsHuman].find((l) => issue.labels.some((n) => n.toLowerCase() === l.toLowerCase()));
      if (label) { held.push({ entry, reason: `it has ${label}` }); continue; }
      if (issue.pulled) { held.push({ entry, reason: 'an open pull request closes it' }); continue; }
      const leaves: string[] = [], seen = new Set<string>();
      // The hold reason of ref and its blockers, or null; path: the issues from the entry down to ref.
      const visit = (ref: string, path: string[]): string | null => {
        seen.add(ref.toLowerCase());
        const it = ref === entry ? issue : read(ref);
        // A blocker closed since its issue's blockers were read starts nothing.
        if (!it.open) return null;
        const blockers = it.blockers();
        if (!blockers.length) { if (!it.pulled) leaves.push(ref); return null; }
        for (const b of blockers) {
          const of = ENTRY.exec(b)?.[1];
          if (!of || !watched(of)) return `blocker ${b} is outside the watched repositories`;
          if (path.some((p) => p.toLowerCase() === b.toLowerCase())) return `its blockers form a cycle: ${[...path, b].join(' -> ')}`;
          if (seen.has(b.toLowerCase())) continue;
          const why = visit(b, [...path, b]);
          if (why) return why;
        }
        return null;
      };
      const why = visit(entry, [entry]);
      if (why) { held.push({ entry, reason: why }); continue; }
      for (const ref of leaves) if (!start.some((s) => s.ref.toLowerCase() === ref.toLowerCase())) start.push({ ref, position: start.length, ...(head ? { head: true as const } : {}) });
    } catch (e) { held.push({ entry, reason: (e as Error).message }); }
  }
  return { start, held, closed };
}
