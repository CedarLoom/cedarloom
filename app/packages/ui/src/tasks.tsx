import { failureReason } from '@cedarloom/core';
import { Anchor, Button, Group, Stack } from '@mantine/core';
import { useLocation, useNavigate, useParams, useRouter, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { Empty, Listing } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import type { ScopeSearch } from './repo-filter.ts';
import { Scoped } from './repo-scope.tsx';
import { useRecentRubricFailures } from './score-breakdown.tsx';
import { matchingRubricFailures } from './score-parts.ts';
import { ShowAll } from './show-all.tsx';
import { itemOf } from './starts.tsx';
import { statusText, TaskDetail } from './task.tsx';
import { TemplateRuns } from './template-runs.tsx';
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
  taskKey,
  tasksTiles,
  tokensOf,
  weekly,
} from './task-measures.ts';
import { Tiles } from './tiles.tsx';
import { Trends } from './trends.tsx';
import type { TasksSearch } from './view-search.ts';

// The rows a long list shows before Show all.
const FIRST = 50;

type Shown = { model: string; status: '' | Status; period: Period; order: Order };

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** On the list's entry, the task it was left for: its button takes the focus back when the list returns. */
    task?: string;
  }
}

// '' for all, then each value once, sorted.
const allOf = (values: readonly string[]): string[] => ['', ...new Set(values.toSorted())];

const Filters = ({
  tasks,
  shown,
  show,
}: {
  tasks: readonly Task[];
  shown: Shown;
  show: (change: TasksSearch) => void;
}): ReactNode => (
  <Group align="flex-end">
    <Choice
      name={text('ui.tasks.filter', { filter: 'model' })}
      value={shown.model}
      values={allOf(tasks.flatMap(modelsOf))}
      label={(model) => model || text('ui.tasks.all', { filter: 'model' })}
      // '' is all, which the address leaves out.
      choose={(model) => show({ model: model || undefined })}
    />
    <Choice
      name={text('ui.tasks.filter', { filter: 'status' })}
      value={shown.status}
      values={['', ...STATUS_NAMES]}
      label={(status) => (status ? statusText(status) : text('ui.tasks.all', { filter: 'status' }))}
      choose={(status) => show({ status: status || undefined })}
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
  const key = taskKey(task);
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

// The list, its filters and order from the address, of one read, with `templates` after the trends; a task's button opens its detail.
const Dashboard = ({ tasks, templates }: { tasks: Task[]; templates: ReactNode }): ReactNode => {
  // When the read arrived: the shares of a running task are those of that time.
  const [now] = useState(Date.now);
  const { model = '', status = '', period = 'all', order = 'newest' } = useSearch({ from: '/tasks' });
  const shown: Shown = { model, status, period, order };
  const navigate = useNavigate();
  const { history } = useRouter();
  // The task left for the list: its button takes the focus back, until a filter changes.
  const back = useLocation({ select: ({ state }) => state.task ?? null });
  const [left, setLeft] = useState(back);
  const open = (taskId: string): void => {
    // Back to this entry from the task, its button takes the focus; flushed, as the history batches it with the push.
    history.replace(history.location.href, { task: taskId });
    history.flush();
    void navigate({ to: '/tasks/$taskId', params: { taskId }, search: true });
  };
  const listed = filtered(tasks, shown, now);
  const ordered = sorted(listed, shown.order);
  // The task left for the list shows, so its button takes the focus back.
  const leftAt = ordered.findIndex((task) => taskKey(task) === left);
  return (
    <Stack>
      <TaskTiles tasks={listed} />
      <Trends weeks={weekly(listed)} />
      {templates}
      <Filters
        tasks={tasks}
        shown={shown}
        show={(change) => {
          // A filter that hides and shows the task again must not take the focus from the select.
          setLeft(null);
          void navigate({
            to: '/tasks',
            search: (prev: ScopeSearch & TasksSearch) => ({ ...prev, ...change }),
            replace: true,
          });
        }}
      />
      <ShowAll items={ordered} count={Math.max(FIRST, leftAt + 1)}>
        {(first) => (
          <Listing
            columns={['task', 'outcome', 'reason', 'score', 'to_merge', 'rounds', 'tokens', 'started']}
            numbers={['score', 'to_merge', 'rounds', 'tokens']}
            empty={text('ui.empty')}
            rows={first.map((task) => taskRow(task, open, left))}
          />
        )}
      </ShowAll>
    </Stack>
  );
};

/**
 * The watcher's tasks from one read of `cedarloom tasks --json`, which reads only local files: the key numbers and weekly trends
 * of the shown tasks, their filters and order work on that read, without another request.
 */
export const Tasks = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['tasks']} request={() => client.GET('/api/tasks')}>
    {({ tasks }) => (
      <Scoped refs={tasks.map(({ repo }) => repo)}>
        {(keep) => (
          <Dashboard
            tasks={tasks.filter(({ repo }) => keep(repo))}
            templates={<TemplateRuns client={client} keep={keep} />}
          />
        )}
      </Scoped>
    )}
  </Load>
);

// One task of the shown tasks, or the way back to the list when they hold it no more.
const Opened = ({ tasks, client }: { tasks: Task[]; client: Api }): ReactNode => {
  const [now] = useState(Date.now);
  const { taskId } = useParams({ from: '/tasks/$taskId' });
  const navigate = useNavigate();
  const failed = useRecentRubricFailures(client);
  const back = (): void => void navigate({ to: '/tasks', search: true, state: { task: taskId } });
  const task = tasks.find((one) => taskKey(one) === taskId);
  if (task !== undefined) {
    return (
      <TaskDetail
        task={task}
        tasks={tasks}
        now={now}
        back={back}
        client={client}
        rubricFailed={matchingRubricFailures(task, failed)}
      />
    );
  }
  return (
    <Stack align="flex-start">
      <Button variant="subtle" onClick={back} ref={focused}>
        {text('ui.tasks.back')}
      </Button>
      <Empty>{text('ui.tasks.gone')}</Empty>
    </Stack>
  );
};

/**
 * A task of `cedarloom tasks --json` by its key, under the filter as in the list: its phase times against those of the
 * other shown tasks.
 */
export const TaskView = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['tasks']} request={() => client.GET('/api/tasks')}>
    {({ tasks }) => (
      <Scoped refs={tasks.map(({ repo }) => repo)}>
        {(keep) => <Opened tasks={tasks.filter(({ repo }) => keep(repo))} client={client} />}
      </Scoped>
    )}
  </Load>
);
