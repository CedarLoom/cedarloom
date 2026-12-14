import { BenchRun, type BenchRuns, IssueRef } from '@cedarloom/core';
import { errorCode } from './project-files.ts';
import type { Opened } from './store.ts';

// The repository of a task named as an issue, owner/repo#n, else null.
const repoOfTask = (task: string): string | null =>
  IssueRef.safeParse(task).success ? task.slice(0, task.lastIndexOf('#')) : null;

/**
 * The runs `cedarloom bench run` appended to bench.jsonl at `path`, none before its first run, each with the repository of its
 * line, else of its task. A blank line, or one a crash cut off (no JSON), is no run; a line of JSON that is no run refuses the
 * read.
 */
export const benchRuns = async (path: string, read: (path: string) => Promise<string>): Promise<Opened<BenchRuns>> => {
  let text: string;
  try {
    text = await read(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { ok: true, value: { runs: [] } };
    throw error;
  }
  const runs: BenchRun[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
    const run = BenchRun.safeParse(json);
    if (!run.success) return { ok: false, refusal: { code: 'bench.unreadable', params: { path, line: index + 1 } } };
    runs.push({ ...run.data, repo: run.data.repo ?? repoOfTask(run.data.task) });
  }
  return { ok: true, value: { runs } };
};
