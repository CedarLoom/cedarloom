import { Popover, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { FlowRun, MarkedTask } from './flow-runs.ts';
import { text } from './message.ts';

/** The most squares a place has room for, and how many it draws where the count of the rest takes the last places. */
const ROOM = 8;
const BESIDE_COUNT = 5;

/** The tasks in words: how many there are, and how many are stuck. */
export const readTasks = (tasks: readonly MarkedTask[]): string =>
  text('ui.flows.tasks-read', {
    count: tasks.length,
    stuck: tasks.filter(({ mark }) => mark === 'stuck').length,
  });

// A task by its issue, else its pull request; a run of neither by its own id.
const nameOf = ({ repo, issue, pr, runId }: FlowRun): string => {
  const number = issue ?? pr;
  return number === null ? runId : `${repo ?? text('ui.flows.local')}#${String(number)}`;
};

/** The squares of the tasks at a step or in a stage, in a place of one size that is there from the start, so a task moves nothing. */
export const TaskPlace = ({ tasks }: { tasks: readonly MarkedTask[] }): ReactNode => (
  <span className="flows-place" aria-hidden="true">
    {tasks.slice(0, tasks.length > ROOM ? BESIDE_COUNT : ROOM).map(({ run, mark }) => (
      <span key={run.runId} className="flows-task" data-mark={mark} />
    ))}
  </span>
);

/** The tasks the place of `name` has no room for, as a count over its last squares that opens all of them over the page. */
export const MoreTasks = ({ name, tasks }: { name: string; tasks: readonly MarkedTask[] }): ReactNode =>
  tasks.length > ROOM && (
    <Popover position="bottom-end" withArrow shadow="md" trapFocus returnFocus transitionProps={{ duration: 0 }}>
      <Popover.Target>
        <button
          type="button"
          className="flows-more"
          aria-label={text('ui.flows.more-tasks', { count: tasks.length - BESIDE_COUNT, step: name })}
        >
          +{tasks.length - BESIDE_COUNT}
        </button>
      </Popover.Target>
      <Popover.Dropdown role="dialog" aria-label={name}>
        <Text size="sm" fw={600}>
          {readTasks(tasks)}
        </Text>
        {/* Focusable so the keyboard scrolls it. */}
        <ul className="flows-task-list" tabIndex={0} aria-label={text('ui.flows.active-runs')}>
          {tasks.map(({ run, mark }) => (
            <li key={run.runId}>
              <span className="flows-task" data-mark={mark} aria-hidden="true" />
              {nameOf(run)}
              <span className="flows-card-line">{text('ui.flows.mark', { mark })}</span>
            </li>
          ))}
        </ul>
      </Popover.Dropdown>
    </Popover>
  );
