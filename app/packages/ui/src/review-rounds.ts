import type { components } from './openapi.d.ts';
import { findingsSum } from './score-parts.ts';
import { jobTokens, type FullTask } from './task-measures.ts';

type Run = components['schemas']['TaskRuns']['runs'][number];

/** A round of a run's review loop: when it started and ended, what its reviews found and took, and its workers' tokens. */
export interface ReviewRound {
  round: number;
  start: string;
  end: string | null;
  /** Null while none of its reviews gave a verdict. */
  found: { taken: number; raised: number | null } | null;
  /** Null unless the tokens of each of its workers are known, as while one runs. */
  tokens: number | null;
}

const sumOf = (counts: readonly (number | null)[]): number | null =>
  counts.length > 0 && counts.every((n) => n !== null) ? counts.reduce((sum, n) => sum + n, 0) : null;

// The tokens of the workers of `steps`, null until each is among `jobs`: a worker is listed once it ended, a little after its step.
// A loop holds only worker and script steps.
const workerTokens = (steps: Run['steps'], jobs: FullTask['jobs']): number | null =>
  steps.every(
    ({ step, kind, status, endedAt }) =>
      endedAt !== null && (kind === 'script' || status === 'skipped' || jobs.some((job) => job.step === step)),
  )
    ? sumOf(jobs.map(jobTokens))
    : null;

/** The rounds of the review loop of `run`, oldest first: a verdict or worker of `jobs` counts in the round it began in. */
export const reviewRounds = (run: Run, jobs: FullTask['jobs']): ReviewRound[] =>
  [...new Set(run.steps.flatMap(({ round }) => (round === undefined ? [] : [round])))].map((round) => {
    const first = run.steps.findIndex((step) => step.round === round);
    const last = run.steps.findLastIndex((step) => step.round === round);
    const start = run.steps[first]?.startedAt ?? '';
    const end = run.steps[last]?.endedAt ?? null;
    const until = run.steps[last + 1]?.startedAt ?? run.endedAt;
    const within = (at: string): boolean =>
      Date.parse(at) >= Date.parse(start) && (until === null || Date.parse(at) <= Date.parse(until));
    const counted = run.verdicts.flatMap(({ recordedAt, findings, raised }) =>
      findings !== undefined && within(recordedAt)
        ? [{ taken: findingsSum(findings), raised: raised === undefined ? null : findingsSum(raised) }]
        : [],
    );
    return {
      round,
      start,
      end,
      found:
        counted.length === 0
          ? null
          : {
              taken: sumOf(counted.map(({ taken }) => taken)) ?? 0,
              raised: sumOf(counted.map(({ raised }) => raised)),
            },
      tokens: workerTokens(
        run.steps.filter((step) => step.round === round),
        jobs.filter((job) => within(job.start)),
      ),
    };
  });
