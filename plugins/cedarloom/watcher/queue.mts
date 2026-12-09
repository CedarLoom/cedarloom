// The owner's local issue queue (docs/watcher.md#queue), without I/O: queue.json in the watcher's state folder lists owner/repo#number
// entries across the watched repositories, the first to start first. An entry starts its open blockers first, depth first in their
// listed order, then itself once they are closed.
import { NEEDS_OWNER, SESSION } from './watch.mts';

// An entry: owner/repo#number.
export const ENTRY = /^([A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+)#([1-9]\d{0,9})$/;
// An issue as the watcher reads it: open or not, its labels, and its open blockers as owner/repo#number, read only when needed.
export type Read = { open: boolean; labels: string[]; blockers: () => string[] };

// What the queue starts this poll: each issue with no open blocker to start, with the position of the first entry it serves; the
// entries held, with why; and the closed entries, which leave the queue. An entry with needs-owner or cl:session is held and stays.
// read may throw (a deleted issue, a failed read): that entry is held with the error.
export function resolve(entries: string[], read: (ref: string) => Read, watched: (repo: string) => boolean) {
  const start: { ref: string; position: number }[] = [], held: { entry: string; reason: string }[] = [], closed: string[] = [];
  for (const [position, entry] of entries.entries()) {
    const repo = ENTRY.exec(entry)?.[1];
    if (!repo) { held.push({ entry, reason: 'not an issue as owner/repo#number' }); continue; }
    if (!watched(repo)) { held.push({ entry, reason: `${repo} is not watched` }); continue; }
    try {
      const issue = read(entry);
      if (!issue.open) { closed.push(entry); continue; }
      const label = [SESSION, NEEDS_OWNER].find((l) => issue.labels.some((n) => n.toLowerCase() === l));
      if (label) { held.push({ entry, reason: `it has ${label}` }); continue; }
      const leaves: string[] = [], seen = new Set<string>();
      // The hold reason of ref and its blockers, or null; path: the issues from the entry down to ref.
      const visit = (ref: string, path: string[]): string | null => {
        seen.add(ref.toLowerCase());
        const blockers = ref === entry ? issue.blockers() : read(ref).blockers();
        if (!blockers.length) { leaves.push(ref); return null; }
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
      for (const ref of leaves) if (!start.some((s) => s.ref.toLowerCase() === ref.toLowerCase())) start.push({ ref, position });
    } catch (e) { held.push({ entry, reason: (e as Error).message }); }
  }
  return { start, held, closed };
}
