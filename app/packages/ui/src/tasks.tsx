import { Anchor, Group, NativeSelect, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Listing } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import { itemOf } from './starts.tsx';
import { statusText, TaskDetail } from './task.tsx';
import { durationText, numberText, tokensText } from './task-format.ts';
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
  tokensOf,
  weekly,
} from './task-measures.ts';
import { Trends } from './trends.tsx';

// A task's key: a task names its repository and its issue or pull request, else it is a job's of its own with its start.
const keyOf = (task: Task): string => `${task.repo} ${String(task.issue)} ${String(task.pr)} ${task.start}`;

// A select of `values`, each shown by `label`; it answers only a value of them.
const Choice = <T extends string>({
  filter,
  value,
  values,
  label,
  choose,
}: {
  filter: 'repo' | 'model' | 'status' | 'period' | 'sort';
  value: T;
  values: readonly T[];
  label: (value: T) => string;
  choose: (value: T) => void;
}): ReactNode => (
  <NativeSelect
    label={text('ui.tasks.filter', { filter })}
    value={value}
    data={values.map((option) => ({ value: option, label: label(option) }))}
    onChange={(event) => {
      const picked = values.find((option) => option === event.currentTarget.value);
      if (picked !== undefined) choose(picked);
    }}
  />
);

type Shown = { repo: string; model: string; status: '' | Status; period: Period; order: Order };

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
      filter="repo"
      value={shown.repo}
      values={allOf(tasks.map((task) => task.repo))}
      label={(repo) => repo || text('ui.tasks.all', { filter: 'repo' })}
      choose={(repo) => show({ repo })}
    />
    <Choice
      filter="model"
      value={shown.model}
      values={allOf(tasks.flatMap(modelsOf))}
      label={(model) => model || text('ui.tasks.all', { filter: 'model' })}
      choose={(model) => show({ model })}
    />
    <Choice
      filter="status"
      value={shown.status}
      values={['', ...STATUS_NAMES]}
      label={(status) => (status ? statusText(status) : text('ui.tasks.all', { filter: 'status' }))}
      choose={(status) => show({ status })}
    />
    <Choice
      filter="period"
      value={shown.period}
      values={PERIOD_NAMES}
      label={(period) => text('ui.tasks.period', { period })}
      choose={(period) => show({ period })}
    />
    <Choice
      filter="sort"
      value={shown.order}
      values={ORDER_NAMES}
      label={(sort) => text('ui.tasks.sort', { sort })}
      choose={(order) => show({ order })}
    />
  </Group>
);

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
    numberText(task.score),
    durationText(hours === null ? null : hours * 3_600_000),
    String(roundsOf(task)),
    tokensText(tokensOf(task)),
    <When time={task.start} />,
  ];
};

// The list, its filters and order, and the open task, of one read.
const Dashboard = ({ tasks }: { tasks: Task[] }): ReactNode => {
  // When the read arrived: the shares of a running task are those of that time.
  const [now] = useState(Date.now);
  const [shown, setShown] = useState<Shown>({ repo: '', model: '', status: '', period: 'all', order: 'newest' });
  const [open, setOpen] = useState<string | null>(null);
  // The task left for the list: its button takes the focus back.
  const [left, setLeft] = useState<string | null>(null);
  const opened = tasks.find((task) => keyOf(task) === open);
  if (opened !== undefined) {
    const back = (): void => {
      setLeft(open);
      setOpen(null);
    };
    return <TaskDetail task={opened} now={now} back={back} />;
  }
  const listed = filtered(tasks, shown, now);
  return (
    <Stack>
      <Filters
        tasks={tasks}
        shown={shown}
        show={(change) => {
          // A filter that hides and shows the task again must not take the focus from the select.
          setLeft(null);
          setShown({ ...shown, ...change });
        }}
      />
      <Listing
        columns={['task', 'outcome', 'score', 'to_merge', 'rounds', 'tokens', 'started']}
        empty={text('ui.empty')}
        rows={sorted(listed, shown.order).map((task) => taskRow(task, setOpen, left))}
      />
      <Trends weeks={weekly(listed)} />
    </Stack>
  );
};

/**
 * The watcher's tasks from one read of `cedarloom tasks --json`, which reads only local files: filters, order, a task's phases
 * and the weekly trends work on that read, without another request.
 */
export const Tasks = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/tasks')}>{({ tasks }) => <Dashboard tasks={tasks} />}</Load>
);
