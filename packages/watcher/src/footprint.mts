// A change's diff footprint: the lines it changes in files that carry its logic, and the threshold above which the watcher's own
// record of merged tasks says a change was fixed again twice as often (kaizen.mts measures, runs/step-ends.mts escalate).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { hookFreeGit, hookFreeGitBatch } from '@cedarloom/shared/git';
import { cloneOf, DIR, loader, watchEntries, writeJson } from './common.mts';
import { fold, read, tasksFile } from './tasks.mts';
import { type Event } from '@cedarloom/shared/task-record';

const DAY = 86_400_000;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// The merged tasks the threshold reads: those merged in the last WINDOW_DAYS days, at least MIN_TASKS of them, and at least MIN_ABOVE above
// a percentile for it to count.
const WINDOW_DAYS = 90, MIN_TASKS = 40, MIN_ABOVE = 10;
const PERCENTILES = [50, 75, 90];
// A file the footprint leaves out: a lockfile, a test, a snapshot or a generated file.
const LEFT_OUT = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|npm-shrinkwrap\.json|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|Pipfile\.lock|bun\.lockb?)$|(?:^|\/)(?:tests?|__tests__|__snapshots__|__generated__|generated|dist|node_modules)\/|(?:^|\/)test_[^/]*$|\.snap$|\.min\.(?:js|css)$|\.(?:map|pb\.go)$|\.generated\./i;
// A test by its file name, read without its folders: one pattern over the whole path takes quadratic time on a hostile one.
const TEST_NAME = /[._-](?:test|spec)\.[^/]/i;
// What run.escalated's reason starts with when the diff's footprint raised the run.
export const FOOTPRINT_REASON = 'its diff footprint is';
const counted = (path: string) => !LEFT_OUT.test(path) && !TEST_NAME.test(path.slice(path.lastIndexOf('/') + 1));
// Markdown and translations: by file type, or a data file in a folder of translations.
const TEXT = /\.(?:mdx?|markdown|po|pot|xlf|xliff|arb|strings)$/i;
const TRANSLATIONS = /(?:^|\/)(?:i18n|l10n|lang|locales?|messages|translations?)\//i, DATA = /\.(?:json|ya?ml|properties)$/i;
/** Whether the lines of the file at path are code lines, those a later fix is judged by (tasks.mts fixesAfter). */
export const isCode = (path: string): boolean => counted(path) && !TEXT.test(path) && !(TRANSLATIONS.test(path) && DATA.test(path));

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

// The options of a git in tree that reads a diff with no attributes from the empty tree or a user file, and no size limit that makes a file
// binary: a worktree's worker can write the repository's own attributes (info/attributes, which git still reads: a non-empty one gives
// null) and config. An untracked .gitattributes is not read from the empty tree. A git that cannot read so (before 2.41, with no
// --attr-source) refuses the options.
function plainOptions(tree: string): string[] | null {
  const git = hookFreeGit(tree);
  const attributes = git('rev-parse', '--path-format=absolute', '--git-path', 'info/attributes').trim();
  if (existsSync(attributes) && statSync(attributes).size > 0) return null;
  return [`--attr-source=${git('hash-object', '-t', 'tree', devNull).trim()}`, '-c', `core.attributesFile=${devNull}`, '-c', 'core.bigFileThreshold=1g'];
}

// The footprint of the diff from base to head in tree (plainOptions); Infinity for one that cannot be read.
export function footprintBetween(tree: string, base: string, head: string): number {
  try {
    const plain = plainOptions(tree);
    return plain ? footprintOf(hookFreeGit(tree)(...plain, 'diff', '--numstat', '-z', '--no-renames', base, head)) : Infinity;
  } catch { return Infinity; }
}

// The footprint of each of commits against its first parent in tree, by commit, read by one git (plainOptions): one that tree lacks, or
// without a parent, is left out, and all are where git fails.
function footprintsOf(tree: string, commits: string[]): Map<string, number> {
  try {
    const plain = plainOptions(tree);
    if (!plain) return new Map();
    // --ignore-missing holds for the commits read after it.
    const log = hookFreeGitBatch(tree)([...plain, 'log', '--ignore-missing', '--no-walk=unsorted', '--stdin', '--min-parents=1', '--diff-merges=first-parent', '--no-show-signature', '--no-notes', '--format=%x01%H', '--numstat', '-z', '--no-renames'], `${commits.join('\n')}\n`).toString();
    // Each commit is \x01 and its hash, then its numstat rows, each ended by a NUL: a \x01 inside a path follows no NUL.
    return new Map(log.split(/(?:^|\0)\x01/).slice(1).map((entry) => {
      const [hash = '', ...rows] = entry.split('\0');
      return [hash, footprintOf(rows.join('\0').trimStart())] as const;
    }));
  } catch { return new Map(); }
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

// footprints.json: the footprint of each merge commit counted before, null for an unreadable one, and the rule that counted them. A commit
// never changes, so each is counted once.
const COUNTED = join(DIR, 'footprints.json');
const RULE = [LEFT_OUT, TEST_NAME, ASSET].join(' ');
function readCounted(): Map<string, number | null> {
  try {
    const kept = JSON.parse(readFileSync(COUNTED, 'utf8')) as { rule: string; commits: Record<string, number | null> };
    if (kept.rule === RULE) return new Map(Object.entries(kept.commits));
  } catch { /* none, or unreadable: count each again */ }
  return new Map();
}

// Counts the footprints of the merge commits of tasks in the watcher's clone of each one's repository into counted; a commit without a clone,
// or that its clone lacks, stays out.
function count(tasks: { repo: string; commit: string }[], counted: Map<string, number | null>) {
  const entries = watchEntries(loader());
  for (const [key, open] of Map.groupBy(tasks, (t) => t.repo.toLowerCase())) {
    let clone: string | undefined;
    try { clone = cloneOf(open[0]!.repo, entries.get(key)?.[1], false); } catch { /* no clone of it: its tasks are left out */ }
    if (clone !== undefined) for (const [commit, footprint] of footprintsOf(clone, [...new Set(open.map((t) => t.commit))])) counted.set(commit, Number.isFinite(footprint) ? footprint : null);
  }
}

// The threshold over the merged tasks of the last WINDOW_DAYS days before now, each one's footprint that of its merge commit (the closed
// event of its pull request in events), counted once; a task without a readable one is left out.
export function footprintThreshold(events: Event[], now = Date.now()): number | null {
  const since = new Date(now - WINDOW_DAYS * DAY).toISOString();
  const merges = new Map(events.flatMap((e) => (e.event === 'closed' && e.state === 'merged' && typeof e.mergeCommit === 'string' && SHA.test(e.mergeCommit) ? [[`${e.repo.toLowerCase()}#${e.pr}`, e.mergeCommit] as const] : [])));
  const merged = fold(events).flatMap((t) => {
    const commit = t.outcome === 'merged' && t.end !== null && t.end >= since ? merges.get(`${t.repo.toLowerCase()}#${t.pr}`) : undefined;
    return commit === undefined ? [] : [{ repo: t.repo, commit, fixed: t.fixedAfter !== null || t.reverted !== null }];
  });
  const counted = readCounted(), before = counted.size;
  const open = merged.filter((t) => !counted.has(t.commit));
  if (open.length) count(open, counted);
  if (counted.size > before) {
    const commits = Object.fromEntries(merged.flatMap(({ commit }) => (counted.has(commit) ? [[commit, counted.get(commit)]] : [])));
    try { writeJson(COUNTED, { rule: RULE, commits }); } catch (e) { console.error(`the footprints are not kept for the next read: ${(e as Error).message}`); }
  }
  return thresholdOf(merged.flatMap(({ commit, fixed }) => { const footprint = counted.get(commit) ?? null; return footprint === null ? [] : [{ footprint, fixed }]; }));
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
