import { readFileSync } from 'node:fs';
import { CostedTasks } from '@cedarloom/core';
import { pickFields } from '@cedarloom/shared/task-fields';
import { pickedBy } from '@cedarloom/shared/task-filters';
import { expect, it } from 'vitest';
import { type Exec, MAX_OUTPUT } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { flow } from './reports.ts';
import { taskList, taskNames, taskOpened, taskTokens } from './tasks.ts';

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const HOUR = 3_600_000;
const MB = 1_000_000;
const recorded = (name: string): string => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

// 5,000 merged tasks with six workers each, one every 105 minutes of the last year, as `cedarloom tasks --json` gives them.
const task = CostedTasks.element.loose().parse(JSON.parse(recorded('tasks.json'))[1]);
const TASKS = Array.from({ length: 5000 }, (_, index) => {
  const end = NOW - index * 1.75 * HOUR;
  return {
    ...task,
    issue: 10_000 + index,
    pr: 20_000 + index,
    start: new Date(end - 5 * HOUR).toISOString(),
    end: new Date(end).toISOString(),
    jobs: [...task.jobs, ...task.jobs, ...task.jobs],
  };
});

// The value after a flag of a command line.
const after = (args: readonly string[], flag: string): string | undefined =>
  args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;

// A cedarloom that holds TASKS and, like the runner, stops a command that prints too much.
const exec: Exec = async (_command, args) => {
  const print = (stdout: string) => {
    if (Buffer.byteLength(stdout) > MAX_OUTPUT) throw new Error(`printed too much: ${args.slice(0, 3).join(' ')}`);
    return { exitCode: 0, stdout, stderr: '' };
  };
  if (args[0] === 'measures') {
    if (args.includes('--rows')) return print('[]');
    return print(args.includes('--by') ? `[${recorded('measures.json')}]` : recorded('measures.json'));
  }
  const since = after(args, '--since');
  const hours =
    since === undefined ? Number.POSITIVE_INFINITY : Number.parseInt(since, 10) * (since.endsWith('d') ? 24 : 1);
  const picked = pickedBy(TASKS, { search: after(args, '--search') }).filter(
    ({ end }) => NOW - Date.parse(end) <= hours * HOUR,
  );
  const fields = after(args, '--fields');
  return print(
    fields === undefined ? JSON.stringify(picked, null, 2) : JSON.stringify(pickFields(picked, fields.split(','))),
  );
};

// The bytes a read answers the page with.
const sizeOf = async (read: Promise<Opened<unknown>>): Promise<number> => {
  const answer = await read;
  if (!answer.ok) throw new Error(answer.refusal.code);
  return JSON.stringify(answer.value).length;
};

it('reads 5,000 tasks within what a command may print, and answers a page without their list under 1 MB', async () => {
  await expect(exec('cedarloom', ['tasks', '--json', '--local'])).rejects.toThrow('printed too much');
  const all = await taskList(exec, {});
  expect(all.ok && all.value.tasks.length).toBe(5000);
  expect((await flow(exec, '90d', { repos: [], owners: [] })).ok).toBe(true);
  const [first] = TASKS;
  const query = { repo: task.repo, issue: first?.issue, pr: first?.pr, start: first?.start };
  const reads = [
    taskList(exec, { since: '336h' }),
    taskNames(exec, {}),
    taskTokens(exec, { since: '90d' }),
    taskOpened(exec, query),
  ];
  for (const size of await Promise.all(reads.map(sizeOf))) {
    expect(size).toBeGreaterThan(1000);
    expect(size).toBeLessThan(MB);
  }
});
