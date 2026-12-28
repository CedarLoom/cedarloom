import type { TaskRecords } from './measures.ts';
import type { RunList } from './runs.ts';

type TaskRef = Pick<TaskRecords[number], 'repo' | 'issue' | 'pr' | 'start'>;

/** The latest task record matching a repository and issue or pull request, or null when absent from `cedarloom tasks`. */
export const findTaskForRef = <T extends TaskRef>(
  tasks: readonly T[],
  ref: { repo: string; issue: number | null; pr: number | null },
): T | null => {
  const repo = ref.repo.toLowerCase();
  const inRepo = tasks.filter((task) => task.repo.toLowerCase() === repo);
  const byPr = ref.pr === null ? [] : inRepo.filter((task) => task.pr === ref.pr);
  const byIssue = ref.issue === null ? [] : inRepo.filter((task) => task.issue === ref.issue);
  const matches = byPr.length > 0 ? byPr : byIssue;
  return matches.toSorted((a, b) => b.start.localeCompare(a.start))[0] ?? null;
};

type Named = 'repo' | 'tracker' | 'issue' | 'pr';

/** Whether a run is of a task's issue, held by the same tracker, or of its pull request. */
export const isRunOf = (
  { repo, tracker, issue, pr }: Pick<TaskRecords[number], Named>,
  run: Pick<RunList['runs'][number], Named>,
): boolean =>
  run.repo?.toLowerCase() === repo.toLowerCase() &&
  ((issue !== null && run.issue === issue && run.tracker === tracker) || (pr !== null && run.pr === pr));
