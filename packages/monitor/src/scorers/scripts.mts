// The script scorers, which grade a run's transcripts with no model call (score.mts), and which of their rows in scores.jsonl still count.
import { createHash } from 'node:crypto';
import * as procedureCompliance from './procedure-compliance.mts';
import * as testsRun from './tests-run.mts';

export type Graded = { label: string; score: number; reason: string };
// version: raised with every change of a grade. brief: the risk class of a flow run's, follow-up's or conflict repair's brief, null for any other run. reviews: whether
// the job's flow has a review step.
export type Script = { name: string; version: number; description: string; passingScore: number; samplingRate: number; labels?: { value: string; score: number }[]; grade: (transcripts: string[], brief: string | null, reviews: boolean) => Graded };
export const SCRIPT_SCORERS: Script[] = [testsRun, procedureCompliance];
type Of = { job: string | null; sessions: string[] };
// The deterministic id of a script scorer's grade of a run: its job (a local session's sessions), the scorer and its version.
export const scoreIdOf = (run: Of, script: Script) => createHash('sha256').update(JSON.stringify([run.job ?? run.sessions.join(' '), script.name, script.version])).digest('hex').slice(0, 16);

// Whether a row of scores.jsonl is a grade by another version of its script scorer than this one, which no number counts.
export function outdated(row: { scorer?: unknown; scoreId?: unknown; job?: unknown; sessions?: unknown }): boolean {
  const script = SCRIPT_SCORERS.find((s) => s.name === row.scorer);
  return script !== undefined && typeof row.scoreId === 'string' && row.scoreId !== scoreIdOf(row as Of, script);
}
