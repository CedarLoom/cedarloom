// The counts of the status line: read now, or as status last stored them.
import { type SpawnSyncOptions } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { pluginScript, stateFolder } from './plugin.mts';
import { run } from './process.mts';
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
export type Counts = { at: string; running: number; steps: number; next: string | null; red: string[] };

// The watcher script's status with the count of the workers that run, null when it was not read.
export type Watched = Doc & { runningWorkers: number | null };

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
  const summary = { at: new Date().toISOString(), running, steps: steps.length, next: next ? whatOf(next) : null, red: [...watcherNotes().values()].filter((n) => n.hold === 'merges').map((n) => `${n.key}: ${n.text}`) };
  const file = statusFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Counts that were not all read replace no file: the line is made from a copy that goes after it.
  const scratch = notRead && print ? mkdtempSync(join(tmpdir(), 'cedarloom-')) : undefined;
  const shown = scratch ? join(scratch, 'status-line.json') : file;
  if (!notRead || scratch) writeFileAtomic(shown, JSON.stringify(summary));
  let line: ReturnType<typeof statusPrint> | null;
  try { line = print ? statusPrint([shown]) : null; } finally { if (scratch) rmSync(scratch, { recursive: true, force: true }); }
  if (line && line.status !== 0) throw new Error(line.stderr || 'the plugin\'s status line failed');
  if (line) process.stdout.write(line.stdout);
  return notRead ? null : summary;
}

// The stored counts while they are younger than STATUS_TTL by their own time, not the file's, which statusline moves when it starts a
// refresh; null when they are older or missing.
export function storedCounts(): Counts | null {
  try {
    const counts = JSON.parse(readFileSync(statusFile(), 'utf8')) as Counts;
    const age = Date.now() - Date.parse(counts.at);
    return age >= 0 && age < STATUS_TTL ? counts : null;
  } catch { return null; }
}

// The stored count line while its counts are fresh (storedCounts); false when they are not or it is not printed.
export function storedLine(): boolean {
  if (!storedCounts()) return false;
  const line = statusPrint([]);
  if (line.status !== 0) return false;
  process.stdout.write(line.stdout);
  return true;
}
