import { BenchRun, type BenchRuns, type BenchState, type Finding, IssueRef } from '@cedarloom/core';
import { z } from 'zod';
import { errorCode } from './project-files.ts';
import type { Opened } from './opened.ts';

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

// bench-run.json as `cedarloom bench run` writes it: ended and stopped once the run ends.
const StateFile = z.object({
  suite: z.string(),
  started: z.iso.datetime(),
  pid: z.int().positive(),
  ended: z.iso.datetime().optional(),
  stopped: z.string().nullable().optional(),
});

// The state file's fields, null for text that holds none.
const stateFileOf = (text: string): z.infer<typeof StateFile> | null => {
  try {
    return StateFile.safeParse(JSON.parse(text)).data ?? null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
};

/**
 * The latest suite run from its state file at `path`, none without one, unreadable for one this app cannot read: running while
 * it has not ended and its process lives, else stopped as it says, or as interrupted when its process ended without saying so.
 */
const benchState = async (
  path: string,
  read: (path: string) => Promise<string>,
  alive: (pid: number, started: string) => Promise<boolean>,
): Promise<BenchState | null | 'unreadable'> => {
  let text: string;
  try {
    text = await read(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  const state = stateFileOf(text);
  if (state === null) return 'unreadable';
  const { suite, started, pid, ended, stopped } = state;
  if (ended !== undefined) return { suite, started, running: false, stopped: stopped ?? null };
  return (await alive(pid, started))
    ? { suite, started, running: true, stopped: null }
    : { suite, started, running: false, stopped: 'interrupted' };
};

/** The latest suite run's state, none with a warning for a state file this app cannot read. */
export const stateOf = async (
  path: string,
  read: (path: string) => Promise<string>,
  alive: (pid: number, started: string) => Promise<boolean>,
): Promise<{ state: BenchState | null; findings: Finding[] }> => {
  const state = await benchState(path, read, alive);
  return state === 'unreadable'
    ? { state: null, findings: [{ code: 'bench.state-unreadable', severity: 'warning', params: { path } }] }
    : { state, findings: [] };
};

/**
 * The runs `cedarloom bench run` appended to bench.jsonl at `path`, none before its first run, each with the repository of its
 * line, else of its task. A blank line is skipped; a line cut off by a crash reports a warning finding and still reads a valid
 * run appended after it on the same line; a line of JSON that is no run refuses the read.
 */
export const benchRuns = async (
  { path, statePath }: { path: string; statePath: string },
  read: (path: string) => Promise<string>,
  alive: (pid: number, started: string) => Promise<boolean>,
): Promise<Opened<BenchRuns>> => {
  const { state, findings } = await stateOf(statePath, read, alive);
  let text: string;
  try {
    text = await read(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { ok: true, value: { runs: [], state, findings } };
    throw error;
  }
  const runs: BenchRun[] = [];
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
  return { ok: true, value: { runs, state, findings } };
};
