import { failureReason } from '@cedarloom/core';
import { Anchor, Group, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { Listing } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import { ShowAll } from './show-all.tsx';
import { itemOf } from './starts.tsx';
import { statusText, TaskDetail } from './task.tsx';
import { durationText, numberText, percentText, tokensText } from './task-format.ts';
import { StatusBadge } from './badge.tsx';
import { When } from './when.tsx';
import {
  filtered,
  hoursToMerge,
  modelsOf,
  ORDER_NAMES,
  type Order,
  PERIOD_NAMES,
  type Period,
  roundsOf,
  STATUS_NAMES,
  type Status,
  statusOf,
  sorted,
  type Task,
  tasksTiles,
  tokensOf,
  weekly,
} from './task-measures.ts';
import { Tiles } from './tiles.tsx';
import { Trends } from './trends.tsx';

// A task's key: a task names its repository and its issue or pull request, else it is a job's of its own with its start.
const keyOf = (task: Task): string => `${task.repo} ${String(task.issue)} ${String(task.pr)} ${task.start}`;

// The rows a long list shows before Show all.
const FIRST = 50;

type Shown = { model: string; status: '' | Status; period: Period; order: Order };

// '' for all, then each value once, sorted.
const allOf = (values: readonly string[]): string[] => ['', ...new Set(values.toSorted())];

const Filters = ({
  tasks,
  shown,
  show,
}: {
  tasks: readonly Task[];
  shown: Shown;
  show: (change: Partial<Shown>) => void;
}): ReactNode => (
  <Group align="flex-end">
    <Choice
      name={text('ui.tasks.filter', { filter: 'model' })}
      value={shown.model}
      values={allOf(tasks.flatMap(modelsOf))}
      label={(model) => model || text('ui.tasks.all', { filter: 'model' })}
      choose={(model) => show({ model })}
    />
    <Choice
      name={text('ui.tasks.filter', { filter: 'status' })}
      value={shown.status}
      values={['', ...STATUS_NAMES]}
      label={(status) => (status ? statusText(status) : text('ui.tasks.all', { filter: 'status' }))}
      choose={(status) => show({ status })}
    />
    <Choice
      name={text('ui.tasks.filter', { filter: 'period' })}
      value={shown.period}
      values={PERIOD_NAMES}
      label={(period) => text('ui.tasks.period', { period })}
      choose={(period) => show({ period })}
    />
    <Choice
      name={text('ui.tasks.filter', { filter: 'sort' })}
      value={shown.order}
      values={ORDER_NAMES}
      label={(sort) => text('ui.tasks.sort', { sort })}
      choose={(order) => show({ order })}
    />
  </Group>
);

// The key numbers of the shown tasks.
const TaskTiles = ({ tasks }: { tasks: readonly Task[] }): ReactNode => {
  const { count, merged, failed, score, green, tokens } = tasksTiles(tasks);
  return (
    <Tiles
      tiles={[
        {
          name: text('ui.tasks.tile', { tile: 'count' }),
          value: String(count),
          detail: text('ui.tasks.counted', { merged: String(merged), failed: String(failed) }),
        },
        { name: text('ui.tasks.tile', { tile: 'score' }), value: numberText(score) },
        { name: text('ui.tasks.tile', { tile: 'green' }), value: percentText(green) },
        { name: text('ui.tasks.tile', { tile: 'tokens' }), value: tokensText(tokens) },
      ]}
    />
  );
};

// A task's row: its button opens it, and takes the focus when the task was the one left for the list.
const taskRow = (task: Task, open: (key: string) => void, left: string | null): [string, ...ReactNode[]] => {
  const key = keyOf(task);
  const hours = hoursToMerge(task);
  return [
    key,
    <Anchor component="button" type="button" onClick={() => open(key)} ref={key === left ? focused : undefined}>
      {itemOf({ repo: task.repo, number: task.issue ?? task.pr })}
    </Anchor>,
    <StatusBadge kind="outcome" status={statusOf(task)}>
      {statusText(statusOf(task))}
    </StatusBadge>,
    failureReason(task) ?? '',
    numberText(task.score),
    durationText(hours === null ? null : hours * 3_600_000),
    String(roundsOf(task)),
    tokensText(tokensOf(task)),
    <When time={task.start} />,
  ];
};

// The list, its filters and order, and the open task, of one read.
const Dashboard = ({ tasks, client }: { tasks: Task[]; client: Api }): ReactNode => {
  // When the read arrived: the shares of a running task are those of that time.
  const [now] = useState(Date.now);
  const [shown, setShown] = useState<Shown>({ model: '', status: '', period: 'all', order: 'newest' });
  const [open, setOpen] = useState<string | null>(null);
  // The task left for the list: its button takes the focus back.
  const [left, setLeft] = useState<string | null>(null);
  const opened = tasks.find((task) => keyOf(task) === open);
  if (opened !== undefined) {
    const back = (): void => {
      setLeft(open);
      setOpen(null);
    };
    return <TaskDetail task={opened} tasks={tasks} now={now} back={back} client={client} />;
  }
  const listed = filtered(tasks, shown, now);
  const ordered = sorted(listed, shown.order);
  // The task left for the list shows, so its button takes the focus back.
  const leftAt = ordered.findIndex((task) => keyOf(task) === left);
  return (
    <Stack>
      <TaskTiles tasks={listed} />
      <Trends weeks={weekly(listed)} />
      <Filters
        tasks={tasks}
        shown={shown}
        show={(change) => {
          // A filter that hides and shows the task again must not take the focus from the select.
          setLeft(null);
          setShown({ ...shown, ...change });
        }}
      />
      <ShowAll items={ordered} count={Math.max(FIRST, leftAt + 1)}>
        {(first) => (
          <Listing
            columns={['task', 'outcome', 'reason', 'score', 'to_merge', 'rounds', 'tokens', 'started']}
            numbers={['score', 'to_merge', 'rounds', 'tokens']}
            empty={text('ui.empty')}
            rows={first.map((task) => taskRow(task, setOpen, left))}
          />
        )}
      </ShowAll>
    </Stack>
  );
};

/**
 * The watcher's tasks from one read of `cedarloom tasks --json`, which reads only local files: the key numbers and weekly trends
 * of the shown tasks, filters, order and a task's phases against their typical times work on that read, without another request.
 */
export const Tasks = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['tasks']} request={() => client.GET('/api/tasks')}>
    {({ tasks }) => (
      <Scoped refs={tasks.map(({ repo }) => repo)}>
        {(keep) => <Dashboard tasks={tasks.filter(({ repo }) => keep(repo))} client={client} />}
      </Scoped>
    )}
  </Load>
);
