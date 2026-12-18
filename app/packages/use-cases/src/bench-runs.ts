import { BenchRun, type BenchRuns, type Finding, IssueRef } from '@cedarloom/core';
import { errorCode } from './project-files.ts';
import type { Opened } from './store.ts';

// The repository of a task named as an issue, owner/repo#n, else null.
const repoOfTask = (task: string): string | null =>
  IssueRef.safeParse(task).success ? task.slice(0, task.lastIndexOf('#')) : null;

const asRun = (json: unknown): BenchRun | undefined => {
  const run = BenchRun.safeParse(json);
  return run.success ? { ...run.data, repo: run.data.repo ?? repoOfTask(run.data.task) } : undefined;
};

// A valid run appended onto a cut-off line without a newline sits at a later "{" running to the line's end.
const trailingRun = (line: string): BenchRun | undefined => {
  if (!line.endsWith('}')) return undefined;
  for (let start = line.indexOf('{', 1); start !== -1; start = line.indexOf('{', start + 1)) {
    try {
      const run = asRun(JSON.parse(line.slice(start)));
      if (run !== undefined) return run;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return undefined;
};

/**
 * The runs `cedarloom bench run` appended to bench.jsonl at `path`, none before its first run, each with the repository of its
 * line, else of its task. A blank line is skipped; a line cut off by a crash reports a warning finding and still reads a valid
 * run appended after it on the same line; a line of JSON that is no run refuses the read.
 */
export const benchRuns = async (path: string, read: (path: string) => Promise<string>): Promise<Opened<BenchRuns>> => {
  let text: string;
  try {
    text = await read(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { ok: true, value: { runs: [], findings: [] } };
    throw error;
  }
  const runs: BenchRun[] = [];
  const findings: Finding[] = [];
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '') continue;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      findings.push({ code: 'bench.truncated', severity: 'warning', params: { path, line: index + 1 } });
      const run = trailingRun(line);
      if (run !== undefined) runs.push(run);
      continue;
    }
    const run = asRun(json);
    if (run === undefined)
      return { ok: false, refusal: { code: 'bench.unreadable', params: { path, line: index + 1 } } };
    runs.push(run);
  }
  return { ok: true, value: { runs, findings } };
};
