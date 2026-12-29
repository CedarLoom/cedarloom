// The flow point verdicts Kaizen measures (packages/monitor/src/kaizen.mts): those of the run journals, and the merge.before ones of
// journals the daily cleanup deleted, which it first keeps in point-runs.jsonl in the watcher's state folder.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { POINT_NAMES } from '@cedarloom/config/flow';
import { listRuns, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { append, edited } from './common.mts';
import { rows, tasksFile } from './tasks.mts';

const DAY = 86_400_000;
// The point whose steps kaizen.mts --propose judges: the only one that journals every run's verdict (PointRun).
export const FENCED = 'merge.before';
// A flow point step's verdict: its repository, point and step, by its name without its place in the list, when, whether it held and its
// run time (0 where its run did not record one). merge.before journals each run's verdict; pr.before only each job's last gate run
// (run-journal.mts points), so a hold a later run passed is not there; the other points journal no verdict. id: its run and its place
// among the run's verdicts, as two verdicts may be alike in all else.
export type PointRun = { id: string; repo: string; point: string; step: string; at: string; held: boolean; ms: number };

const keptFile = () => join(dirname(tasksFile()), 'point-runs.jsonl');
const pointsOf = (run: RunState): PointRun[] => (run.repo === null ? [] : run.verdicts
  .map((v, i) => ({ id: `${run.runId}/${i}`, repo: run.repo!, point: v.step, step: v.reviewer.replace(/^\d+\. /, ''), at: v.recordedAt, held: v.verdict === 'fail', ms: v.durationMs ?? 0 }))
  .filter((p) => (POINT_NAMES as string[]).includes(p.point)));

// Each verdict once: a cleanup that ended between keepPointRuns and the journal's removal leaves it in both.
export function pointRuns(): { points: PointRun[]; unreadable: string[] } {
  const { runs, unreadable } = listRuns();
  const points = new Map([...rows<PointRun>(keptFile()) as PointRun[], ...runs.flatMap(pointsOf)].map((p) => [p.id, p]));
  return { points: [...points.values()], unreadable: unreadable.map((u) => u.runId) };
}

// Keeps the merge.before verdicts of a run whose journal goes.
export function keepPointRuns(runId: string): void {
  for (const p of pointsOf(reduceRun(runId, readJournal(runId).events))) if (p.point === FENCED) append(keptFile(), p);
}

// Drops the kept verdicts older than two windows of days (kaizen.unusedFenceDays): a proposal needs one from before the last window, so
// one window alone would never give any.
export function dropPointRuns(days: number, now: number): void {
  const file = keptFile();
  if (!existsSync(file)) return;
  edited(file, () => {
    const all = rows<PointRun>(file), kept = all.filter((p) => now - Date.parse(p.at ?? '') < 2 * days * DAY);
    if (kept.length < all.length) writeFileAtomic(file, kept.map((p) => `${JSON.stringify(p)}\n`).join(''));
  });
}
