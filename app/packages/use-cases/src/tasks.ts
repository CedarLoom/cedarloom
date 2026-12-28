import {
  CostedTasks,
  endedInQueue,
  findTaskForRef,
  TaskEnds,
  TaskEvents,
  type TaskEventsQuery,
  type TaskList,
  type TaskNames,
  type TaskOpened,
  type TaskQuery,
  TaskRows,
  TaskTimes,
  type TaskTokenList,
  TaskTokens,
  type TaskWindow,
  typicalTimes,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec } from './command-runner.ts';
import { whole } from './command-output.ts';
import type { Opened } from './opened.ts';

// The dotted paths of the fields a schema reads, as `cedarloom tasks --fields` takes them.
const pathsOf = (schema: unknown): string[] => {
  if (schema instanceof z.ZodNullable) return pathsOf(schema.unwrap());
  if (schema instanceof z.ZodArray) return pathsOf(schema.element);
  if (!(schema instanceof z.ZodObject)) return [];
  return Object.entries(schema.shape).flatMap(([key, field]) => {
    const below = pathsOf(field);
    return below.length === 0 ? [key] : below.map((path) => `${key}.${path}`);
  });
};

/**
 * The watcher's task records from `cedarloom tasks --json --local`, which reads only local files: those `picks` keeps, each with
 * the fields `schema` reads alone, as all fields of thousands of tasks are more than a command may print.
 */
export const readTasks = <T>(exec: Exec, schema: z.ZodType<T>, picks: readonly string[] = []): Promise<Opened<T>> =>
  whole(exec, 'cedarloom', ['tasks', '--json', '--local', ...picks, '--fields', pathsOf(schema).join(',')], schema);

const sinceOf = ({ since }: TaskWindow): string[] => (since === undefined ? [] : ['--since', since]);

/** The tasks of the window with what a list of them shows. */
export const taskList = async (exec: Exec, window: TaskWindow): Promise<Opened<TaskList>> => {
  const read = await readTasks(exec, TaskRows, sinceOf(window));
  return read.ok ? { ok: true, value: { tasks: read.value } } : read;
};

/** The names of the tasks of the window, the last ended first and those that run before them. */
export const taskNames = async (exec: Exec, window: TaskWindow): Promise<Opened<TaskNames>> => {
  const read = await readTasks(exec, TaskEnds, sinceOf(window));
  if (!read.ok) return read;
  const running = read.value.filter(({ end }) => end === null);
  const ended = read.value.flatMap((task) => (task.end === null ? [] : [{ ...task, end: task.end }]));
  const tasks = [...running, ...ended.toSorted((a, b) => b.end.localeCompare(a.end))].map((task) => {
    const { repo, issue, pr, start, outcome } = task;
    return { repo, issue, pr, start, outcome, inQueue: endedInQueue(task) };
  });
  return { ok: true, value: { tasks } };
};

// A worker's input, output and cache write tokens; null where none are known.
const sumOf = (rows: z.infer<typeof TaskTokens>[number]['jobs'][number]['tokens']): number | null =>
  rows === null || rows.length === 0
    ? null
    : rows.reduce((sum, row) => sum + row.input_tokens + row.output_tokens + row.cache_creation_input_tokens, 0);

/** The tokens of each worker of the tasks of the window. */
export const taskTokens = async (exec: Exec, window: TaskWindow): Promise<Opened<TaskTokenList>> => {
  const read = await readTasks(exec, TaskTokens, sinceOf(window));
  if (!read.ok) return read;
  const tasks = read.value.map(({ repo, issue, pr, jobs }) => ({
    repo,
    issue,
    pr,
    jobs: jobs.map(({ start, tokens }) => ({ start, tokens: sumOf(tokens) })),
  }));
  return { ok: true, value: { tasks } };
};

// The task of an owner/repo#n, as History names it: that of the repository's own issue, else of the pull request.
const numbered = (tasks: TaskTimes, repo: string, number: number | null): TaskTimes[number] | null => {
  const own = tasks.filter(({ tracker }) => tracker === null);
  return (
    findTaskForRef(own, { repo, issue: number, pr: null }) ?? findTaskForRef(tasks, { repo, issue: null, pr: number })
  );
};

// The record a query names; a record can hold the pull request its task had none of when the query was made.
const named = (tasks: TaskTimes, query: TaskQuery): TaskTimes[number] | null => {
  const { repo, start } = query;
  const issue = query.issue ?? null;
  const pr = query.pr ?? null;
  if (start === undefined) return issue === pr ? numbered(tasks, repo, pr) : findTaskForRef(tasks, { repo, issue, pr });
  const started = tasks.filter((task) => task.issue === issue && task.start === start);
  return started.find((task) => task.pr === pr) ?? (pr === null ? (started[0] ?? null) : null);
};

/** The whole record of the task `query` names, and the typical time of each phase in its repository. */
export const taskOpened = async (exec: Exec, query: TaskQuery): Promise<Opened<TaskOpened>> => {
  const timed = await readTasks(exec, TaskTimes, ['--repo', query.repo]);
  if (!timed.ok) return timed;
  const found = named(timed.value, query);
  if (found === null) return { ok: true, value: { task: null, typical: {} } };
  const { repo, issue, pr, start } = found;
  // As the search reads a record: its issue, then its pull request, each empty where it has none.
  const search = `${repo}#${String(issue ?? '')} ${repo}#${String(pr ?? '')}`;
  const read = await readTasks(exec, CostedTasks, ['--repo', repo, '--search', search]);
  if (!read.ok) return read;
  const task = read.value.find((one) => one.issue === issue && one.pr === pr && one.start === start) ?? null;
  return { ok: true, value: { task, typical: typicalTimes(timed.value, repo) } };
};

/** What happened in the task of an issue or pull request, in time order, from `cedarloom task --events`. */
export const taskEvents = (exec: Exec, { repo, number }: TaskEventsQuery): Promise<Opened<TaskEvents>> =>
  whole(exec, 'cedarloom', ['task', `${repo}#${number}`, '--events', '--json'], TaskEvents);
