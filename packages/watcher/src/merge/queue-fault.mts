// The faults of a repository's merge queue: a check that failed alike for pull requests tested apart, which is no fault of theirs, as the
// watcher keeps them in queue-faults.json, and what tells one failure from another.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DIR, edited, readJson, writeJson } from '../common.mts';
import { failedStep, stepLog, type WorkflowRun } from '../starts/failed-runs.mts';

const QUEUE_FAULTS = join(DIR, 'queue-faults.json');
// One failed step of a merge group: key, a hash of its workflow, job, step and error; job, and name as `<job> / <step>`, as they are shown;
// run, the CI run it failed in.
export type Failure = { key: string; job: string; name: string; run: number };
// A fault: since when two pull requests failed by it; pulls, by number, those it holds, each with its head, its removal's time and its CI
// run; adopted: the open pull request adopted as its fix; settled: when a fix took effect, after which each removal before it holds
// nothing; spent: that fix did not end it, so no other fix flow run starts.
export type QueueFault = Omit<Failure, 'run'> & { since: string; pulls: Record<string, { head: string; at: string; run: number }>; adopted?: number; settled?: string; spent?: true };

export const faultsOf = (repo: string): QueueFault[] => readJson<Record<string, QueueFault[]>>(QUEUE_FAULTS, {})[repo.toLowerCase()] ?? [];
export const keepFaults = (repo: string, faults: QueueFault[]) => edited(QUEUE_FAULTS, () => {
  const { [repo.toLowerCase()]: _, ...others } = readJson<Record<string, QueueFault[]>>(QUEUE_FAULTS, {});
  writeJson(QUEUE_FAULTS, { ...others, ...(faults.length ? { [repo.toLowerCase()]: faults } : {}) });
});
// Whether a fix of fault took effect after a removal at at.
export const settledSince = (fault: QueueFault, at: string) => fault.settled !== undefined && Date.parse(at) < Date.parse(fault.settled);

// What differs between two runs of one failure: times, durations and commit or run ids.
const VARIES = [/\b\d{4}-\d\d-\d\d[T ][\d:.,]+Z?/g, /\b\d\d:\d\d:\d\d(?:[.,]\d+)?\b/g, /\b[0-9a-f]{7,64}\b/g, /\b\d+(?:\.\d+)?\s?(?:ms|s|secs?|seconds?|mins?|minutes?)\b/g];
// A line that says only that the step failed.
const ONLY_FAILED = /\bexit(?:ed)?(?: with)?(?: exit)? (?:code|status)\b/i;
// The words and the crosses of test reporters.
const NAMES_ERROR = /error|exception|fail|fatal|panic|refused|denied|unreachable|time(?:d )?[- ]?out|\bnot ok\b|[\u2716\u2717\u2718\u00d7]/i;
const shown = (name: string) => name.replace(/[^\p{L}\p{N}\p{P}\p{S} ]+/gu, ' ').replaceAll('`', "'").trim().slice(0, 80);
// A job that started once another failed one of its run had ended only reports that one, as a gate job over the others does.
const reports = (run: WorkflowRun, j: WorkflowRun['jobs'][number]) => run.jobs.some((o) => o !== j && failedStep(o) && Date.parse(j.startedAt ?? '') >= Date.parse(o.completedAt ?? ''));
// The failures of runs, with their logs (withLogs): the error is the lines of the end of the step's log that name one, else all of them. A
// step whose log was not read or says nothing gives none, so it is like no other.
export const failuresOf = (runs: WorkflowRun[]): Failure[] => runs.flatMap((r) => r.jobs.filter((j) => !reports(r, j)).flatMap((j) => j.steps.filter((s) => s.conclusion === 'failure').flatMap((s) => {
  const lines = stepLog(j.log ?? '', s).map((line) => VARIES.reduce((text, part) => text.replace(part, '#'), line).trim()).filter((line) => line !== '' && !ONLY_FAILED.test(line));
  const errors = lines.filter((line) => NAMES_ERROR.test(line));
  if (!lines.length) return [];
  const key = createHash('sha256').update(JSON.stringify([r.name, j.name, s.name, errors.length ? errors : lines])).digest('hex').slice(0, 12);
  return [{ key, job: shown(j.name), name: `${shown(j.name)} / ${shown(s.name)}`, run: r.id }];
})));
