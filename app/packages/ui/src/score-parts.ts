import { failureReason } from '@cedarloom/core';
import { GITHUB } from './github-page.ts';
import type { components } from './openapi.d.ts';
import { hoursToMerge, type Phase, phaseTokens, scoreCosts, type Task, tokensOf } from './task-measures.ts';

type RubricFailure = components['schemas']['RubricScores']['failed'][number];

/** One weighted area of a task's score, built from what `cedarloom tasks --json` reports. */
type ScorePartKey = 'outcome' | 'rounds' | 'time' | 'tokens' | 'efficiency';

/** Whether the task's CLI record shows a clean part, a cause for lost points, or missing data. */
type ScorePartStatus = 'ok' | 'deducted' | 'unknown';

/** Typed reasons behind a score part, formatted through the UI message catalog. */
export type ScoreReason =
  | { code: 'outcome'; outcome: string | null; failure: string | null }
  | { code: 'ci_red'; count: number; green: number }
  | { code: 'findings'; blocking: number; important: number; minor: number }
  | { code: 'follow_ups'; followUps: number; conflicts: number; questions: number }
  | { code: 'time_cost'; phases: Phase[]; hours: number | null }
  | { code: 'time_waits'; queue: number; owner: number; ci: number; limit: number }
  | { code: 'tokens'; total: number | null; build: number | null; fix: number | null }
  | { code: 'tool_calls'; failed: number | null; repeated: number | null };

/** A single score part with its status and the reasons behind it. */
export interface ScorePart {
  part: ScorePartKey;
  status: ScorePartStatus;
  reasons: ScoreReason[];
}

const outcomePart = (task: Task): ScorePart => {
  let status: ScorePartStatus = 'deducted';
  if (task.outcome === null) status = 'unknown';
  else if (task.outcome === 'merged') status = 'ok';
  return {
    part: 'outcome',
    status,
    reasons: [{ code: 'outcome', outcome: task.outcome, failure: failureReason(task) }],
  };
};

const ciCounts = (task: Task): { ciRed: number; ciGreen: number } => ({
  ciRed: task.counts.ciRed ?? task.phases.ci.filter(({ result }) => result === 'red').length,
  ciGreen: task.counts.ciGreen ?? task.phases.ci.filter(({ result }) => result === 'green').length,
});

const findingsSum = (findings: Task['counts']['findings']): number =>
  findings === null ? 0 : findings.blocking + findings.important + findings.minor;

const roundsReasons = (ciRed: number, ciGreen: number, counts: Task['counts']): ScoreReason[] => {
  const { findings, followUps, conflicts } = counts;
  const questions = counts.questions ?? 0;
  const reasons: ScoreReason[] = [];
  if (ciRed + ciGreen > 0) reasons.push({ code: 'ci_red', count: ciRed, green: ciGreen });
  if (findings !== null && findingsSum(findings) > 0) reasons.push({ code: 'findings', ...findings });
  if (followUps + conflicts + questions > 0) reasons.push({ code: 'follow_ups', followUps, conflicts, questions });
  return reasons;
};

const roundsPart = (task: Task): ScorePart => {
  const { ciRed, ciGreen } = ciCounts(task);
  const { findings, followUps, conflicts } = task.counts;
  const questions = task.counts.questions ?? 0;
  const severeFindings = (findings?.blocking ?? 0) + (findings?.important ?? 0);
  const deducted = ciRed + followUps + conflicts + questions + severeFindings > 0;
  return { part: 'rounds', status: deducted ? 'deducted' : 'ok', reasons: roundsReasons(ciRed, ciGreen, task.counts) };
};

const timePart = (task: Task): ScorePart => {
  const costPhases = scoreCosts(task);
  const hours = hoursToMerge(task);
  const reasons: ScoreReason[] = [{ code: 'time_cost', phases: costPhases, hours }];
  const { waits } = task;
  if (waits !== null && (waits.queue > 0 || waits.owner > 0 || waits.ci > 0 || waits.limit > 0)) {
    reasons.push({ code: 'time_waits', ...waits });
  }
  let status: ScorePartStatus = 'ok';
  if (task.outcome !== 'merged') status = 'unknown';
  else if (costPhases.length > 0) status = 'deducted';
  return { part: 'time', status, reasons };
};

const tokensPart = (task: Task): ScorePart => {
  const total = tokensOf(task);
  const byPhase = phaseTokens(task);
  return {
    part: 'tokens',
    status: total === null ? 'unknown' : 'ok',
    reasons: [{ code: 'tokens', total, build: byPhase.build ?? null, fix: byPhase.fix ?? null }],
  };
};

const efficiencyPart = (task: Task): ScorePart => {
  const counted = task.jobs.flatMap(({ calls }) => (calls == null ? [] : [calls]));
  if (counted.length === 0) {
    return { part: 'efficiency', status: 'unknown', reasons: [{ code: 'tool_calls', failed: null, repeated: null }] };
  }
  const failed = counted.reduce((sum, { failed: n }) => sum + n, 0);
  const repeated = counted.reduce((sum, { repeated: n }) => sum + n, 0);
  return {
    part: 'efficiency',
    status: failed > 0 || repeated > 0 ? 'deducted' : 'ok',
    reasons: [{ code: 'tool_calls', failed, repeated }],
  };
};

/** Each part of a task's score and the reasons behind it from `cedarloom tasks --json`. */
export const scorePartsOf = (task: Task): ScorePart[] => [
  outcomePart(task),
  roundsPart(task),
  timePart(task),
  tokensPart(task),
  efficiencyPart(task),
];

/** The failed rubric judge runs from `cedarloom scores --json` that match a task's repository and issue or pull request. */
export const matchingRubricFailures = (
  ref: { repo: string | null; issue: number | null; pr: number | null },
  failed: readonly RubricFailure[],
): RubricFailure[] => {
  if (ref.repo === null) return [];
  const repo = ref.repo.toLowerCase();
  return failed.filter(
    (run) =>
      run.repo !== null &&
      run.repo.toLowerCase() === repo &&
      ((ref.issue !== null && run.issue === ref.issue) || (ref.pr !== null && run.pr === ref.pr)),
  );
};

/** The latest task record matching a repository and issue or pull request, or null when absent from `cedarloom tasks`. */
export const findTaskForRef = (
  tasks: readonly Task[],
  ref: { repo: string; issue: number | null; pr: number | null },
): Task | null => {
  const repo = ref.repo.toLowerCase();
  const inRepo = tasks.filter((task) => task.repo.toLowerCase() === repo);
  const byPr = ref.pr === null ? [] : inRepo.filter((task) => task.pr === ref.pr);
  const byIssue = ref.issue === null ? [] : inRepo.filter((task) => task.issue === ref.issue);
  const matches = byPr.length > 0 ? byPr : byIssue;
  return matches.toSorted((a, b) => b.start.localeCompare(a.start))[0] ?? null;
};

/** GitHub links for a task's repository, issue and pull request. */
export const taskGithubLinks = ({
  repo,
  issue,
  pr,
}: {
  repo: string | null;
  issue: number | null;
  pr: number | null;
}): { repo: string | null; issue: string | null; pr: string | null } => ({
  repo: repo === null ? null : `${GITHUB}/${repo}`,
  issue: repo !== null && issue !== null ? `${GITHUB}/${repo}/issues/${String(issue)}` : null,
  pr: repo !== null && pr !== null ? `${GITHUB}/${repo}/pull/${String(pr)}` : null,
});
