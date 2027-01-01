// The failed workflow runs of a head: which a rerun answers, and the logs a follow-up's brief quotes; and what its failed checks outside them say.
import type { CheckDetail, RunJob, RunStep } from '@cedarloom/contracts/tracker';
import { redact } from '@cedarloom/shared/redact';
import type { FollowUp } from '../records/pull-request.mts';

// The conclusions of a CI run that did not pass.
export const NOT_PASSED = ['failure', 'timed_out', 'cancelled', 'startup_failure'];
// A run of a pull request's head that did not pass, with its jobs. log: a job's log, read for a job with a failed step where it is
// needed; unread: why it was not read.
type LoggedJob = RunJob & { log?: string; unread?: string };
export type WorkflowRun = { id: number; name: string; conclusion: string | null; attempt: number; jobs: LoggedJob[] };
// The last lines of a failed step, for the brief.
export type StepLog = { run: string; job: string; step: string; lines: string[] };

export const failedStep = (j: RunJob) => j.steps.some((s) => s.conclusion === 'failure');
// A step that ended cancelled (a time-out, a fail-fast stop) shows the job ran its code, so it lost no runner.
const ranCode = (j: RunJob) => j.steps.some((s) => s.conclusion === 'failure' || s.conclusion === 'cancelled');
// GitHub's error for a job no runner took, which can still end with a failed step.
const LOST_RUNNER = 'not acquired by Runner';
// A job that lost its runner: it did not pass, and its log names a lost runner or it ended with no failed or cancelled step.
const lostRunner = (j: LoggedJob) => (j.conclusion === 'cancelled' || j.conclusion === 'failure') && (!!j.log?.includes(LOST_RUNNER) || !ranCode(j));

// Whether a run failed outside the code: it was cancelled or failed to start, or a job of it lost its runner and each other job with
// a failed step started after that (a gate job over the others; a fail-fast job started before).
export function infrastructure(run: WorkflowRun): boolean {
  if (run.conclusion === 'cancelled' || run.conclusion === 'startup_failure') return true;
  const lost = run.jobs.filter(lostRunner);
  const end = Math.max(...lost.map((j) => Date.parse(j.completedAt ?? '')));
  return lost.length > 0 && run.jobs.filter((j) => failedStep(j) && !lost.includes(j)).every((j) => Date.parse(j.startedAt ?? '') >= end);
}

// The runs that did not pass, when there is one and each failed outside the code and was not rerun yet; else none. The watcher
// reruns them once on a red default branch.
export function infraReruns(runs: WorkflowRun[]): WorkflowRun[] {
  return runs.length > 0 && runs.every((r) => r.attempt === 1 && infrastructure(r)) ? runs : [];
}

// The runs the watcher reruns once in place of a follow-up worker, or none: CI red is the follow-up's only reason, it carries no text
// (text a rerun would count as answered), each run that did not pass is one of infraReruns, and each failed check is
// a job of them that did not pass.
export function reruns(d: FollowUp, runs: WorkflowRun[]): WorkflowRun[] {
  const infra = infraReruns(runs);
  // A run that never started its jobs (a startup failure) reports its check under the run's name.
  const jobs = new Set(infra.flatMap((r) => r.jobs.length ? r.jobs.filter((j) => !['success', 'skipped', 'neutral'].includes(j.conclusion ?? '')).map((j) => j.name) : [r.name]));
  return d.reasons.length === 1 && !d.texts.length && d.failed.length > 0 && d.failed.every((name) => jobs.has(name)) ? infra : [];
}

// The head of a Playwright failure in a job's log (`1) [project] › …`, after the line's time), and the errors of a picture comparison.
const TEST_FAILURE = /^(?:\S+Z )? *\d+\) \[[^\]\n]+\] › /m;
const PICTURE_ERROR = /toHaveScreenshot|A snapshot doesn't exist at .*\.png/;
// The jobs of runs (withLogs) whose failed tests all failed on a picture comparison: an expected change of a view, no broken job.
export const picturesOnly = (runs: WorkflowRun[]): string[] => runs.flatMap((r) => r.jobs.filter((j) => {
  const [, ...failures] = (j.log ?? '').replace(/\x1b\[[0-9;]*m/g, '').split(TEST_FAILURE);
  return failures.length > 0 && failures.every((f) => PICTURE_ERROR.test(/Error: .*/.exec(f)?.[0] ?? ''));
}).map((j) => j.name));

export const LOG_LINES = 60;
// The last LOG_LINES lines of a job's log (each line led by its time) from step's start to its end, to the second, without the
// times and terminal escapes, up to the step's last exit code error, as GitHub writes a job's cleanup in that same second; of the
// whole log as it is for a step without times (GitLab's).
export function stepLog(log: string, step: RunStep): string[] {
  const from = Date.parse(step.startedAt ?? '');
  const to = Date.parse(step.completedAt ?? '') + 1000;
  const all = log.trimEnd().replace(/^\uFEFF/, '').split(/\r?\n/);
  const own = step.startedAt === null ? all : all.filter((line) => {
    const at = Date.parse(line.slice(0, line.indexOf(' ')));
    return at >= from && at < to;
  }).map((line) => line.slice(line.indexOf(' ') + 1));
  const exit = step.startedAt === null ? -1 : own.findLastIndex((line) => line.startsWith('##[error]Process completed with exit code'));
  return (exit < 0 ? own : own.slice(0, exit + 1)).slice(-LOG_LINES).map((line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''));
}

// What a failed check that no CI run reports says: its page, '' without one, and its lines, none where it says nothing.
export type CheckText = { name: string; url: string; lines: string[] };
// The most characters of each part of a check's text (title, summary, annotations, text), and the most checks a brief quotes.
const CHECK_PART = 1500;
const SHOWN_TEXTS = 10;
// text without control or format characters but line breaks and tabs.
export const plain = (text: string) => text.replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n').replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, '');
// Masked after the characters that could split a secret are gone and before the cut, which could leave half of one.
const masked = (text: string, max: number) => {
  const all = redact(plain(text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''))).trim();
  return all.length > max ? `${all.slice(0, max)} [cut]` : all;
};
export function checkText(c: CheckDetail): CheckText {
  const said = [c.title, c.summary, c.annotations.join('\n'), c.text].map((part) => masked(part, CHECK_PART)).filter(Boolean).join('\n');
  return { name: masked(c.name, 200).replace(/\s+/g, ' '), url: /^https?:\/\/\S+$/i.test(c.url) ? masked(c.url, 500) : '', lines: said ? said.split('\n') : [] };
}
// checks for a brief, untrusted: the name, page and lines of each in a block of its own, and the count of those past SHOWN_TEXTS.
export const checkLines = (checks: CheckText[], block: (text: string) => string): string[] => [
  ...checks.slice(0, SHOWN_TEXTS).flatMap((c) => [block([c.name, ...(c.url ? [c.url] : []), ...c.lines].join('\n')), '']),
  ...(checks.length > SHOWN_TEXTS ? [`${checks.length - SHOWN_TEXTS} more, not quoted.`, ''] : []),
];
