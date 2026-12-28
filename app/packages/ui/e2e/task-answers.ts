import { CostedTasks, endedInQueue, findTaskForRef, TaskRecords, typicalTimes } from '@cedarloom/core';
import { z } from 'zod';

const numberIn = (address: URL, name: string): number | null => {
  const value = address.searchParams.get(name);
  return value === null ? null : Number(value);
};

type Job = TaskRecords[number]['jobs'][number];
const spent = ({ start, tokens }: Job): { start: string; tokens: number | null } => ({
  start,
  tokens: tokens?.reduce((sum, t) => sum + t.input_tokens + t.output_tokens + t.cache_creation_input_tokens, 0) ?? null,
});

// The tasks that ended in the window `since`, as 7d or 336h, before `now`, and those that run.
const within = (tasks: TaskRecords, since: string, now: Date): TaskRecords => {
  const from = now.getTime() - Number.parseInt(since, 10) * (since.endsWith('d') ? 24 : 1) * 3_600_000;
  return tasks.filter(({ end }) => end === null || Date.parse(end) >= from);
};

// A record with the costs cedarloom prints: unknown where a test's record names none.
const Unknown = z.number().nullable().default(null);
const Priced = z.array(
  z.looseObject({
    cost_usd: Unknown,
    jobs: z.array(
      z.looseObject({
        step: z.string(),
        cost_usd: Unknown,
        tokens: z.array(z.looseObject({ step: z.string().optional(), cost_usd: Unknown })).nullable(),
      }),
    ),
  }),
);
const costed = (records: unknown): CostedTasks => {
  const tasks = Priced.parse(records);
  for (const job of tasks.flatMap(({ jobs }) => jobs)) {
    for (const row of job.tokens ?? []) row.step ??= job.step;
  }
  return CostedTasks.parse(tasks);
};

/**
 * What the server answers at `address`, a read below /api/tasks, from the whole records of a test's tasks: those of the
 * window it asks for where `now` is given, else all.
 */
export const taskAnswer = (address: URL, records: unknown, now?: Date): unknown => {
  const since = address.searchParams.get('since');
  const all = TaskRecords.parse(records);
  const tasks = since === null || now === undefined ? all : within(all, since, now);
  if (address.pathname === '/api/tasks/tokens') {
    return {
      tasks: tasks.map(({ repo, issue, pr, jobs }) => ({ repo, issue, pr, jobs: jobs.map(spent) })),
    };
  }
  if (address.pathname === '/api/tasks/names') {
    return {
      tasks: tasks
        .toSorted((a, b) => (b.end ?? '9').localeCompare(a.end ?? '9'))
        .map((task) => Object.assign({}, task, { inQueue: endedInQueue(task) })),
    };
  }
  const repo = address.searchParams.get('repo') ?? '';
  const start = address.searchParams.get('start');
  const started = start === null ? tasks : tasks.filter((task) => task.start === start);
  const found = findTaskForRef(started, { repo, issue: numberIn(address, 'issue'), pr: numberIn(address, 'pr') });
  const task =
    costed(records).find(
      (one) =>
        one.repo === found?.repo && one.issue === found.issue && one.pr === found.pr && one.start === found.start,
    ) ?? null;
  return { task, typical: task === null ? {} : typicalTimes(tasks, task.repo) };
};
