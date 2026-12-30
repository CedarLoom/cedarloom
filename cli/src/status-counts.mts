// The counts of the status line: read now, or as status last stored them.
import { type SpawnSyncOptions } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { pluginScript, stateFolder } from './plugin.mts';
import { run } from './process.mts';
import { type Problem, problems } from './repositories.mts';
import { startOrder, whatOf } from './starts.mts';
import { openSteps, TODO_KINDS, watcherStep } from './steps.mts';
import { takeStored } from './stored.mts';
import { type Doc, warn } from './values.mts';
import { watcherNotes } from './watcher-state.mts';

// The counts status writes and the plugin's packages/watcher/src/status-line.mts prints, in the watcher's state folder.
export const statusFile = () => join(stateFolder(), 'status-line.json');
// The status line refreshes older counts, so a waiting step shows within minutes and no render reads the host.
export const STATUS_TTL = 5 * 60_000;
export const statusPrint = (args: string[], options: SpawnSyncOptions = {}) => run(process.execPath, [pluginScript('packages/watcher/src/status-line.mts'), ...args], options);

// The counts: when they were read, the jobs list shows running, the owner's open steps, the next start and each red default branch
// with the watcher's note of it (its commit, failed checks and fix).
export type Counts = { at: string; running: number; steps: number; next: string | null; red: string[]; problems?: { repo: string; problem: Problem }[] };

// The watcher script's status with the count of the workers that run, null when it was not read.
export type Watched = Doc & { runningWorkers: number | null };

// The count line of counts, printed from a copy.
function printLine(counts: Counts) {
  const scratch = mkdtempSync(join(tmpdir(), 'cedarloom-')), copy = join(scratch, 'status-line.json');
  let line: ReturnType<typeof statusPrint>;
  try { writeFileAtomic(copy, JSON.stringify(counts)); line = statusPrint([copy]); } finally { rmSync(scratch, { recursive: true, force: true }); }
  if (line.status !== 0) throw new Error(line.stderr || 'the plugin\'s status line failed');
  process.stdout.write(line.stdout);
}

// The counts, read as todo lists the steps beside the watcher's status, and with print their count line; null when the workers or a step were not read, as they then undercount. Such counts replace
// no earlier ones, which then show their age.
export async function liveCounts(print: boolean, watched: Watched): Promise<Counts | null> {
  const running = watched.runningWorkers;
  if (running === null) return null;
  const next = startOrder().find((r) => r.held !== null);
  takeStored();
  let notRead = 0;
  const kinds = TODO_KINDS.map((k) => (k.id === 'watcher' ? { ...k, open: async () => watcherStep(watched) } : k));
  const steps = await openSteps((text) => { notRead += 1; warn(text); }, false, kinds);
  const summary = { at: new Date().toISOString(), running, steps: steps.length, next: next ? whatOf(next) : null, red: [...watcherNotes().values()].filter((n) => n.hold === 'merges').map((n) => `${n.key}: ${n.text}`), problems: [...problems.values()] };
  // Counts that were not all read replace no file.
  if (!notRead) {
    mkdirSync(dirname(statusFile()), { recursive: true, mode: 0o700 });
    writeFileAtomic(statusFile(), JSON.stringify({ ...summary, watcher: watched['running'] === true }));
  }
  if (print) printLine(summary);
  return notRead ? null : summary;
}

// The stored counts of a running watcher while they are younger than STATUS_TTL by their own time, not the file's, which statusline moves
// when it starts a refresh; of a stopped one at any age, with the workers that run now and its own step, which counts read while it
// ran (watcher) lack. null when there are none.
export function storedCounts(watched: Watched): Counts | null {
  try {
    const { watcher, ...counts } = JSON.parse(readFileSync(statusFile(), 'utf8')) as Counts & { watcher?: boolean };
    const age = Date.now() - Date.parse(counts.at);
    if (!(age >= 0)) return null;
    if (watched['running'] === true) return age < STATUS_TTL ? counts : null;
    return { ...counts, running: watched.runningWorkers ?? counts.running, steps: counts.steps + (watcher ? 1 : 0) };
  } catch { return null; }
}

// The count line of the stored counts (storedCounts); false when there are none or it is not printed.
export function storedLine(watched: Watched): boolean {
  const counts = storedCounts(watched);
  try { if (counts) printLine(counts); } catch { return false; }
  return counts !== null;
}
