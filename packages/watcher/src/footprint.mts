// A change's diff footprint: the lines it changes in files that carry its logic, and the threshold above which the watcher's own
// record of merged tasks says a change was fixed again twice as often (kaizen.mts measures, runs/step-ends.mts escalate).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { hookFreeGit } from '@cedarloom/shared/git';
import { cloneOf, DIR, watchedClones, writeJson } from './common.mts';
import { fold, read, tasksFile } from './tasks.mts';
import { type Event, type Task } from '@cedarloom/shared/task-record';

const DAY = 86_400_000;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// The merged tasks the threshold reads: those merged in the last WINDOW_DAYS days, at least MIN_TASKS of them, and at least MIN_ABOVE above
// a percentile for it to count.
const WINDOW_DAYS = 90, MIN_TASKS = 40, MIN_ABOVE = 10;
const PERCENTILES = [50, 75, 90];
// A file the footprint leaves out: a lockfile, a test, a snapshot or a generated file.
const LEFT_OUT = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|npm-shrinkwrap\.json|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|Pipfile\.lock|bun\.lockb?)$|(?:^|\/)(?:tests?|__tests__|__snapshots__|__generated__|generated|dist|node_modules)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[^/]+$|\.snap$|\.min\.(?:js|css)$|\.(?:map|pb\.go)$|\.generated\./i;
// What run.escalated's reason starts with when the diff's footprint raised the run.
export const FOOTPRINT_REASON = 'its diff footprint is';
const counted = (path: string) => !LEFT_OUT.test(path);

// A binary file the footprint counts as no lines: an image, a font, an archive, a document or a media file. Any other counted file git reads as binary (a NUL byte
// in a source file) counts as Infinity: its lines are hidden.
const ASSET = /\.(?:png|jpe?g|gif|ico|webp|avif|bmp|tiff?|heic|pdf|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|tar|jar|mp[34]|mov|webm|wav|ogg|flac|wasm|docx?|xlsx?|pptx?)$/i;

// The lines (added and deleted) in the counted files of a numstat -z listing ("<added>\t<deleted>\t<path>\0" per file).
function footprintOf(numstat: string): number {
  return numstat.split('\0').filter(Boolean).reduce((sum, row) => {
    const [added = '', deleted = '', ...path] = row.split('\t');
    const name = path.join('\t');
    if (!counted(name)) return sum;
    return added === '-' ? sum + (ASSET.test(name) ? 0 : Infinity) : sum + (Number(added) || 0) + (Number(deleted) || 0);
  }, 0);
}

// The footprint of the diff from base to head in tree, read with no attributes from the empty tree or a user file, and no size limit
// that makes a file binary: a worktree's worker can write the repository's own attributes (info/attributes, which git still reads: a
// non-empty one gives Infinity) and config. An untracked .gitattributes is not read from the empty tree. A git that cannot be read so
// (before 2.41, with no --attr-source) gives Infinity too: the footprint is unreadable.
export function footprintBetween(tree: string, base: string, head: string): number {
  try {
    const git = hookFreeGit(tree);
    const attributes = git('rev-parse', '--path-format=absolute', '--git-path', 'info/attributes').trim();
    if (existsSync(attributes) && statSync(attributes).size > 0) return Infinity;
    const plain = [`--attr-source=${git('hash-object', '-t', 'tree', devNull).trim()}`, '-c', `core.attributesFile=${devNull}`, '-c', 'core.bigFileThreshold=1g'];
    return footprintOf(git(...plain, 'diff', '--numstat', '-z', '--no-renames', base, head));
  } catch { return Infinity; }
}

// The lowest of the 50th, 75th and 90th percentiles of the rows' footprints above which the share of rows with a later fix is above
// 0 and at least twice the share at or below it, with at least MIN_ABOVE rows above; null with fewer than MIN_TASKS rows, or with none
// that holds. A percentile is the nearest rank.
function thresholdOf(rows: { footprint: number; fixed: boolean }[]): number | null {
  if (rows.length < MIN_TASKS) return null;
  const sorted = rows.map((r) => r.footprint).toSorted((a, b) => a - b);
  const rate = (part: typeof rows) => (part.length ? part.filter((r) => r.fixed).length / part.length : 0);
  const found = PERCENTILES.map((p) => sorted[Math.ceil((p / 100) * sorted.length) - 1]!).filter((v) => {
    const above = rows.filter((r) => r.footprint > v), rest = rows.filter((r) => r.footprint <= v);
    return above.length >= MIN_ABOVE && rate(above) > 0 && rate(above) >= 2 * rate(rest);
  });
  return found.length ? Math.min(...found) : null;
}

// The threshold over the merged tasks of the last WINDOW_DAYS days before now, each one's footprint read from its merge commit (the
// closed event of its pull request in events) in the watcher's clone of its repository; a task whose merge commit the clone lacks is left
// out.
export function footprintThreshold(events: Event[], now = Date.now()): number | null {
  const since = new Date(now - WINDOW_DAYS * DAY).toISOString();
  const merges = new Map(events.flatMap((e) => (e.event === 'closed' && e.state === 'merged' && typeof e.mergeCommit === 'string' && SHA.test(e.mergeCommit) ? [[`${e.repo.toLowerCase()}#${e.pr}`, e.mergeCommit] as const] : [])));
  const clones = new Map(watchedClones().map((c) => [c.repo.toLowerCase(), c.clone]));
  const rows = fold(events).filter((t: Task) => t.outcome === 'merged' && t.end !== null && t.end >= since).flatMap((t) => {
    const merge = merges.get(`${t.repo.toLowerCase()}#${t.pr}`);
    try {
      const clone = clones.get(t.repo.toLowerCase()) ?? cloneOf(t.repo, undefined, false);
      const footprint = merge === undefined || clone === undefined ? Infinity : footprintBetween(clone, `${merge}^1`, merge);
      return Number.isFinite(footprint) ? [{ footprint, fixed: t.fixedAfter !== null || t.reverted !== null }] : [];
    } catch { return []; }
  });
  return thresholdOf(rows);
}

// The threshold the watcher uses for a run, from a file in the state folder that holds it for an hour: a run that finds it older reads the task log and
// the clones again and writes it; one that cannot gives null.
const CACHE = join(DIR, 'footprint.json');
export function cachedThreshold(now = Date.now()): number | null {
  try {
    const kept = JSON.parse(readFileSync(CACHE, 'utf8')) as { at?: unknown; threshold?: unknown };
    if (typeof kept.at === 'number' && now - kept.at < 3_600_000 && (kept.threshold === null || typeof kept.threshold === 'number')) return kept.threshold;
  } catch { /* none, or unreadable: read the log again */ }
  try {
    const threshold = footprintThreshold(read(tasksFile()), now);
    writeJson(CACHE, { at: now, threshold });
    return threshold;
  } catch { return null; }
}
