import { endedInQueue } from '@cedarloom/shared/task-record';
import type { Flow, Measures, TaskRecords } from './measures.ts';

const HOUR_MS = 3_600_000;
const LONGEST_WAITS = 5;
const roundHours = (hours: number): number => Math.round(hours * 100) / 100;

type EndedTask = TaskRecords[number] & { end: string };
type CauseHours = NonNullable<Flow['waits']>['totals'];

// One task's wall hours split into active work and each wait cause; active stays at least 0 when waits overlap.
const hoursOf = ({ start, end, waits }: EndedTask): CauseHours => {
  const wall = Math.max(0, (Date.parse(end) - Date.parse(start)) / HOUR_MS);
  const { queue, owner, ci, limit } = waits;
  return { active: Math.max(0, wall - queue - owner - ci - limit), queue, owner, ci, limit };
};

const sumHours = (items: readonly CauseHours[]): CauseHours => ({
  active: roundHours(items.reduce((sum, item) => sum + item.active, 0)),
  queue: roundHours(items.reduce((sum, item) => sum + item.queue, 0)),
  owner: roundHours(items.reduce((sum, item) => sum + item.owner, 0)),
  ci: roundHours(items.reduce((sum, item) => sum + item.ci, 0)),
  limit: roundHours(items.reduce((sum, item) => sum + item.limit, 0)),
});

/**
 * Where task time went across `windows` (one per UTC day): total hours by cause, hours per day by cause and the five
 * tasks with the longest waits; undefined when no task ended in the windows. A task that ended in the queue counts in none.
 */
export const flowWaits = (
  tasks: readonly TaskRecords[number][],
  windows: readonly Measures['window'][],
): Flow['waits'] => {
  const ended = tasks.filter((task): task is EndedTask => task.end !== null && !endedInQueue(task));
  const perDay = windows.map(({ since, until }) => ({
    day: since.slice(0, 10),
    tasks: ended.filter(({ end }) => end >= since && end < until),
  }));
  const inWindow = perDay.flatMap(({ tasks: dayTasks }) => dayTasks);
  if (inWindow.length === 0) return undefined;
  const longest = inWindow
    .map((task) => {
      const { queue, owner, ci, limit } = task.waits;
      const waits = {
        queue: roundHours(queue),
        owner: roundHours(owner),
        ci: roundHours(ci),
        limit: roundHours(limit),
      };
      return {
        repo: task.repo,
        issue: task.issue,
        pr: task.pr,
        end: task.end,
        wait: queue + owner + ci + limit,
        waits,
      };
    })
    .filter(({ wait }) => wait > 0)
    .toSorted((a, b) => b.wait - a.wait || b.end.localeCompare(a.end) || a.repo.localeCompare(b.repo))
    .slice(0, LONGEST_WAITS)
    .map(({ repo, issue, pr, wait, waits }) => ({ repo, issue, pr, wait: roundHours(wait), waits }));
  return {
    totals: sumHours(inWindow.map(hoursOf)),
    days: perDay.map(({ day, tasks: dayTasks }) => ({ day, hours: sumHours(dayTasks.map(hoursOf)) })),
    longest,
  };
};
