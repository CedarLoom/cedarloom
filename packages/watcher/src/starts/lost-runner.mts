// The red checks of a head whose jobs never got a runner: when their runs are started again, and what the owner is told once that ends.
import { redChecks } from '@cedarloom/config/merge';
import type { Check, StoppedJob } from '@cedarloom/contracts/tracker';
import { type Memory, rerunRecorded, repositoryOf, rerunsOf } from '../common.mts';
import type { On, PullAct } from '../poll/pull-poll.mts';
import type { Pr } from '../records/pull-request.mts';
import { rerunAll } from '../select/red.mts';
import { failedStep } from './failed-runs.mts';

// How long after its lost job ended a run is started again, the first time, the second and the third.
const AFTER = [15, 30, 60].map((minutes) => minutes * 60_000);
// The names of the lost checks, why no runner took them, and their runs. stop: only the owner can go on: a person cancelled a job, no
// runner takes it until something changes, or the last rerun got none either. due: when the runs are started again; n: which time.
export type Lost = { names: string[]; why: string; runs: number[]; stop: boolean; due: number; n: number };

const endOf = (jobs: StoppedJob[]) => Math.max(...jobs.map((j) => Date.parse(j.endedAt ?? '')));
// The jobs the host says ended outside their code, where they account for each of the red checks: null where one is red for another
// reason, names no run, or the host does not say. A job that failed after the last such job of its run ended is a gate job over them.
function stoppedJobs(repo: string, red: Check[]): StoppedJob[] | null {
  const found: StoppedJob[] = [];
  for (const id of new Set(red.map((c) => c.runId))) {
    const jobs = id === null ? [] : repositoryOf(repo).stoppedJobs(repo, id);
    if (id === null || !jobs.length) return null;
    const left = red.filter((c) => c.runId === id && !jobs.some((j) => j.name === c.name));
    if (left.length) {
      const all = repositoryOf(repo).runJobs(repo, id);
      if (!left.every((c) => all.some((j) => j.name === c.name && failedStep(j) && Date.parse(j.startedAt ?? '') >= endOf(jobs)))) return null;
    }
    found.push(...jobs);
  }
  return found.length ? found : null;
}
// What keeps the red checks of pr's head from a runner, null where one of them is red for another reason (stoppedJobs). Read once for
// the same red checks, as each poll asks while they wait.
export function lostRunner(repo: string, pr: Pick<Pr, 'number' | 'headRefOid' | 'checks'>, poll: Pick<Memory, 'stopped'>): Lost | null {
  const red = redChecks(pr.checks), at = `${repo}#${pr.number}`;
  const id = JSON.stringify(red.map((c) => [c.runId, c.name, c.completedAt]));
  const kept = poll.stopped?.get(at);
  const jobs = kept?.id === id ? kept.jobs : stoppedJobs(repo, red);
  if (jobs === null) return null;
  (poll.stopped ??= new Map()).set(at, { id, jobs });
  const past = rerunsOf(repo, pr.number, pr.headRefOid);
  const by = (['person', 'blocked'] as const).find((b) => jobs.some((j) => j.by === b)) ?? 'runner';
  const told = jobs.filter((j) => j.by === by);
  const spent = by === 'runner' && past >= AFTER.length;
  const why = `${[...new Set(told.map((j) => j.why))].join('; ')} (${[...new Set(told.map((j) => j.name))].sort().join(', ')})${spent ? `, also after ${past} reruns` : ''}`;
  return { names: red.map((c) => c.name), why, runs: red.flatMap((c) => c.runId ?? []), stop: by !== 'runner' || spent, due: endOf(jobs) + (AFTER[past] ?? 0), n: past + 1 };
}
// Starts the failed jobs of the lost runs again. Recorded first, so a rerun that is refused, or whose record would be lost, counts.
export function rerunLost({ r: { repo, poll }, pr, at, fence }: PullAct, d: On<'rerun'>): string {
  const runs = repositoryOf(repo).headRuns(repo, pr.headRefOid).filter((run) => d.runs.includes(run.id));
  // A host reruns the failed jobs of an ended run only.
  if (runs.some((run) => run.status !== 'completed')) return `wait: ${d.reason}, started again once the rest of its run ended`;
  fence();
  rerunRecorded(repo, pr.number, pr.headRefOid);
  const reran = rerunAll(repo, runs, poll, at);
  return `${d.reason}: rerun ${d.n} of ${AFTER.length}, no worker${reran.length ? `, of ${reran.map((run) => `${run.name} (${run.id})`).join(', ')}` : ', refused'}`;
}
