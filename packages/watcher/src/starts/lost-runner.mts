// The red checks of a head whose jobs never got a runner: when their runs are started again, and what the owner is told once that ends.
import { redChecks } from '@cedarloom/config/merge';
import type { Check, RunJob, StoppedJob } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { type Memory, message, note, rerunRecorded, rerunRefused, repositoryOf, rerunsOf } from '../common.mts';
import type { On, PullAct } from '../poll/pull-poll.mts';
import type { Pr } from '../records/pull-request.mts';
import { failedStep } from './failed-runs.mts';

// How long after its lost job ended, or after the rerun before, a run is started again, the first time, the second and the third.
const AFTER = [15, 30, 60].map((minutes) => minutes * 60_000);
// Whether the host turned a call down for its rate limit.
export const limited = (e: unknown) => /\bHTTP(?:\/[\d.]+)? 429\b|rate limit/i.test(message(e));
// Whether another try may bring a failed call through: after a server error, a lost connection or a rate limit, not what the host refused.
export const passing = (e: unknown) => limited(e) || (!refusal(e) && /\bHTTP(?:\/[\d.]+)? 5\d\d\b|calls paused|ran past|time(?:d |-)?out|ETIMEDOUT|ECONN|EAI_AGAIN|ENOTFOUND|connect|network|socket|fetch failed|no answer|no such host|\bEOF\b/i.test(message(e)));
// Whether the host itself refused a call, which another try would not change: no server error, lost connection or rate limit. gh words
// a 403 on a rerun without its number.
export const refusal = (e: unknown) => /\bHTTP(?:\/[\d.]+)? 4\d\d\b|cannot be rerun/.test(message(e)) && !limited(e);
// How long red checks the host names no lost runner for are not asked about again, as they may stay red for hours.
const ASKED = 10 * 60_000;
// The names of the lost checks, why no runner took them, and their runs. stop: only the owner can go on: the run was cancelled on
// request, no runner takes a job until something changes, the host refused the last rerun, or it got no runner either. due: when the
// runs are started again; n: which time.
export type Lost = { names: string[]; why: string; runs: number[]; stop: boolean; due: number; n: number };

const endOf = (jobs: { endedAt: string | null }[]) => Math.max(0, ...jobs.map((j) => Date.parse(j.endedAt ?? '') || 0));
// What the host says of the jobs of the red checks. jobs: those that ended outside their code, where they account for each red check,
// else null; after: the gate jobs over them, which failed for them: when each began, no job of its run still ran but one that failed as
// late; cancelled: whether a run was cancelled on request.
function stoppedJobs(repo: string, red: Check[]): { jobs: StoppedJob[] | null; after: string[]; cancelled: boolean } {
  const found: StoppedJob[] = [], after: string[] = [];
  let whole = red.length > 0;
  for (const id of new Set(red.map((c) => c.runId))) {
    const jobs = id === null ? [] : repositoryOf(repo).stoppedJobs(repo, id);
    found.push(...jobs);
    if (id === null || jobs.every((j) => j.by === 'matrix')) { whole = false; continue; }
    const left = red.filter((c) => c.runId === id && !jobs.some((j) => j.name === c.name)).map((c) => c.name);
    if (!left.length) continue;
    const all = repositoryOf(repo).runJobs(repo, id);
    const rest = all.filter((j) => j.conclusion !== 'skipped' && !left.includes(j.name));
    // A job that began after the gate ended, as one that reports on it, says nothing of it. One without an end still runs.
    const last = (gate: RunJob) => rest.every((j) => Date.parse(j.completedAt ?? '') <= Date.parse(gate.startedAt ?? '') || Date.parse(j.startedAt ?? '') >= Date.parse(gate.completedAt ?? ''));
    if (left.every((name) => all.some((j) => j.name === name && failedStep(j) && last(j) && Date.parse(j.startedAt ?? '') >= endOf(jobs)))) after.push(...left);
    else whole = false;
  }
  return { jobs: whole ? found : null, after, cancelled: found.some((j) => j.by === 'person') };
}
// Names as a public comment may hold them: no mention and no markup.
const plain = (names: string[]) => [...new Set(names)].sort().map((name) => name.replace(/[^\w.,:()/ -]/g, '')).join(', ');
// What keeps the red checks of pr's head from a runner, null where one of them is red for another reason (stoppedJobs). Read once for
// the same red checks, as each poll asks while they wait.
export function lostRunner(repo: string, pr: Pick<Pr, 'number' | 'headRefOid' | 'checks'>, poll: Pick<Memory, 'stopped'>): Lost | null {
  const red = redChecks(pr.checks), at = `${repo}#${pr.number}`;
  const id = JSON.stringify(red.map((c) => [c.runId, c.name, c.completedAt]));
  const stopped = (poll.stopped ??= new Map());
  let read = stopped.get(at);
  if (read?.id !== id || (read.jobs === null && Date.now() - read.at >= ASKED)) {
    stopped.delete(at);
    if (!red.length) return null;
    read = { id, at: Date.now(), ...stoppedJobs(repo, red) };
    stopped.set(at, read);
  }
  const { jobs, after } = read;
  if (jobs === null) return null;
  const past = rerunsOf(repo, pr.number, pr.headRefOid), last = past.at(-1), ended = endOf(jobs);
  const by = (['person', 'blocked'] as const).find((b) => jobs.some((j) => j.by === b)) ?? 'runner';
  const told = jobs.filter((j) => j.by === by);
  const refused = by === 'runner' && last?.refused === true && Date.parse(last.at) >= ended;
  const spent = by === 'runner' && !refused && past.length >= AFTER.length;
  const why = `${[...new Set(told.map((j) => j.why))].join('; ')} (${plain(told.map((j) => j.name))})${after.length ? `, and ${plain(after)} failed after it` : ''}${refused ? ', and the host refused to start it again' : spent ? `, also after ${past.length} tries to start it again` : ''}`;
  return { names: red.map((c) => c.name), why, runs: [...new Set(red.flatMap((c) => c.runId ?? []))], stop: by !== 'runner' || refused || spent, due: Math.max(ended, last ? Date.parse(last.at) : 0) + (AFTER[past.length] ?? 0), n: past.length + 1 };
}
// checks with the lost ones as pending.
export const asPending = (checks: Check[], lost: Lost | null): Check[] => (lost ? checks.map((c) => (c.runId !== null && lost.runs.includes(c.runId) && lost.names.includes(c.name) ? { ...c, state: 'pending' as const, conclusion: null } : c)) : checks);
// Starts the failed jobs of the lost runs again. Recorded first, so a rerun whose record would be lost never runs. A try the host does not
// answer counts too; one it refuses goes to the owner with the next poll.
export function rerunLost({ r: { repo, poll }, pr, at, fence }: PullAct, d: On<'rerun'>): string {
  const runs = repositoryOf(repo).headRuns(repo, pr.headRefOid).filter((run) => d.runs.includes(run.id));
  // A host reruns the failed jobs of an ended run only.
  if (runs.some((run) => run.status !== 'completed')) return `wait: ${d.reason}, started again once the rest of its run ended`;
  fence();
  rerunRecorded(repo, pr.number, pr.headRefOid);
  try { for (const id of d.runs) repositoryOf(repo).rerunFailed(repo, id); } catch (e) {
    if (budget.paused()) throw e;
    if (refusal(e)) rerunRefused(repo, pr.number, pr.headRefOid);
    note(poll, `${at} rerun`, `failed: ${message(e)}`, 'warn');
    return `wait: ${d.reason}: rerun ${d.n} of ${AFTER.length} failed`;
  }
  return `${d.reason}: rerun ${d.n} of ${AFTER.length}, no worker, of ${d.runs.join(', ')}`;
}
