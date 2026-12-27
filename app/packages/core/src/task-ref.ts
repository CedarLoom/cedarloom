import type { TaskRecords } from './measures.ts';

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
