import { failureReason, roundsOf, statusOf } from '@cedarloom/core';
import { Anchor, Button, Group, Stack, Text } from '@mantine/core';
import { useLocation, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Empty, Listing, ListingSkeleton, type Pick } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import { OwnerScoreMenu, scoredRef, useRecentScores } from './owner-score.tsx';
import type { ScopeSearch } from './repo-filter.ts';
import { Scoped } from './repo-scope.tsx';
import { useRecentRubricFailures } from './score-breakdown.tsx';
import { matchingRubricFailures } from './score-parts.ts';
import { ShowMore } from './show-more.tsx';
import { itemOf } from './starts.tsx';
import { TaskFilters, valueText } from './task-filters.tsx';
import { statusText, TaskDetail } from './task.tsx';
import { TaskPane } from './task-pane.tsx';
import { type Acted, TaskActions, TaskMenu } from './task-menu.tsx';
import { durationText, numberText, percentText, tokensText } from './task-format.ts';
import { StatusBadge } from './badge.tsx';
import { When } from './when.tsx';
import { filtered, hoursToMerge, sorted, type Task, taskKey, tasksTiles, tokensOf, weekly } from './task-measures.ts';
import { Tiles } from './tiles.tsx';
import { Trends } from './trends.tsx';
import { useVisit } from './use-visit.ts';
import type { TasksSearch } from './view-search.ts';

// The list's address as it is before a change: a task's tab is typed apart from the tabs of other pages.
type ListSearch = ScopeSearch & Omit<TasksSearch, 'tab'>;

// The rows a long list shows before Show all.
const FIRST = 50;

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** On the list's entry, the task it was left for: its button takes the focus back when the list returns. */
    task?: string;
  }
}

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

// Who created a task and their group; none is named for a deleted account or an integration.
const Author = ({ task: { author, authorGroup } }: { task: Task }): ReactNode => {
  if (authorGroup === null) return valueText('created-by', 'unknown');
  return (
    <Stack gap={0} miw="4rem" style={{ overflowWrap: 'anywhere' }}>
      {author ?? text('ui.tasks.no-author')}
      <Text size="xs" c="dimmed">
        {text('ui.tasks.group', { group: authorGroup })}
      </Text>
    </Stack>
  );
};

// How a row's button opens its task: beside the list, or with Enter on its page.
interface Opens {
  select: (key: string) => void;
  open: (key: string) => void;
}

// A task's row, `mine` its last cell: its button opens it, and takes the focus when the task was the one left for the list.
const taskRow = (
  task: Task,
  { select, open }: Opens,
  left: string | null,
  mine: ReactNode,
): [string, ...ReactNode[]] => {
  const key = taskKey(task);
  const hours = hoursToMerge(task);
  return [
    key,
    <Stack gap={0} align="flex-start">
      <Anchor
        component="button"
        type="button"
        data-opens
        inherit
        ta="left"
        onClick={() => select(key)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          open(key);
        }}
        ref={key === left ? focused : undefined}
      >
        {itemOf({ repo: task.repo, number: task.issue ?? task.pr })}
      </Anchor>
      {task.title !== null && (
        <Text size="sm" lineClamp={2}>
          {task.title}
        </Text>
      )}
    </Stack>,
    <Author task={task} />,
    <StatusBadge kind="outcome" status={statusOf(task)}>
      {statusText(statusOf(task))}
    </StatusBadge>,
    failureReason(task) ?? '',
    numberText(task.score),
    durationText(hours === null ? null : hours * 3_600_000),
    String(roundsOf(task)),
    tokensText(tokensOf(task)),
    <When time={task.start} />,
    mine,
  ];
};

const COLUMNS = [
  'task',
  'created_by',
  'outcome',
  'reason',
  'score',
  'to_merge',
  'rounds',
  'tokens',
  'started',
  'action',
] as const;

// What a finished task's actions take: the task to score, and its issue for the bench.
const actedOn = (task: Task): Acted | null => {
  const ref = scoredRef(task);
  if (ref === null) return null;
  return { task: ref, issue: task.issue === null ? null : `${task.repo}#${String(task.issue)}` };
};

// The tasks as rows, each finished one with the menu of the owner's own score and that of the row.
const TaskList = ({
  client,
  listed,
  opens,
  left,
}: {
  client: Api;
  listed: readonly Task[];
  opens: Opens;
  left: string | null;
}): ReactNode => {
  // The task left for the list shows, so its button takes the focus back.
  const leftAt = listed.findIndex((task) => taskKey(task) === left);
  const scores = useRecentScores(client);
  const mineOf = (task: Task): ReactNode => {
    const acted = actedOn(task);
    if (acted === null) return null;
    return (
      <Group gap="xs">
        <OwnerScoreMenu client={client} task={acted.task} scores={scores} size="xs" />
        <TaskMenu client={client} {...acted} />
      </Group>
    );
  };
  const byKey = new Map(listed.map((task) => [taskKey(task), actedOn(task)]));
  const pick: Pick = {
    name: (key) => byKey.get(key)?.task ?? null,
    actions: (keys) => <TaskActions client={client} tasks={keys.flatMap((key) => byKey.get(key) ?? [])} />,
  };
  return (
    <ShowMore items={listed} count={Math.max(FIRST, leftAt + 1)}>
      {(first) => (
        <Listing
          columns={COLUMNS}
          numbers={['score', 'to_merge', 'rounds', 'tokens']}
          empty={text('ui.empty')}
          rows={first.map((task) => taskRow(task, opens, left, mineOf(task)))}
          pick={pick}
          dense
        />
      )}
    </ShowMore>
  );
};

// The task of a key; a later read can hold the pull request the task had none of when the key was taken.
const taskOf = (tasks: readonly Task[], key: string | undefined): Task | undefined =>
  tasks.find((one) => taskKey(one) === key) ?? tasks.find((one) => taskKey({ ...one, pr: null }) === key);

// Opens a task beside the list, none for none, or on its page.
const useOpens = () => {
  const navigate = useNavigate();
  const select = (key: string | undefined, state?: { task: string }): Promise<void> =>
    navigate({
      to: '/tasks',
      search: (prev: ListSearch) => ({ ...prev, sel: key }),
      replace: true,
      resetScroll: false,
      ...(state && { state }),
    });
  const open = (taskId: string): void => {
    // Back to this entry from the task, its button takes the focus and nothing lies beside the list.
    void select(undefined, { task: taskId }).then(() =>
      navigate({
        to: '/tasks/$taskId',
        params: { taskId },
        search: (prev: ListSearch) => ({ ...prev, sel: undefined }),
      }),
    );
  };
  return { select, open };
};

// The list, its filters and order from the address, of one read; a task's button opens its detail. The list is last, as
// a filter changes its length and must move nothing else.
const Dashboard = ({ client, tasks }: { client: Api; tasks: Task[] }): ReactNode => {
  // When the read arrived: the shares of a running task are those of that time.
  const [now] = useState(Date.now);
  const search = useSearch({ from: '/tasks' });
  const { period = 'all', order = 'newest', sel, tab: _tab, ...picks } = search;
  const visit = useVisit();
  const navigate = useNavigate();
  // The task left for the list: its button takes the focus back, until a filter changes.
  const back = useLocation({ select: ({ state }) => state.task ?? null });
  const [left, setLeft] = useState(back);
  const { select, open } = useOpens();
  const selected = taskOf(tasks, sel);
  const listed = sorted(filtered(tasks, picks, period, now), order);
  return (
    <Stack>
      {/* Another visit of the page starts from its address, not from what was typed. */}
      <TaskFilters
        key={visit}
        tasks={tasks}
        shown={listed.length}
        now={now}
        search={search}
        show={(change) => {
          // A filter that hides and shows the task again must not take the focus from the select.
          setLeft(null);
          void navigate({
            to: '/tasks',
            search: (prev: ListSearch) => ({ ...prev, ...change }),
            replace: true,
          });
        }}
      />
      <TaskTiles tasks={listed} />
      <Trends weeks={weekly(listed, tasks)} />
      <TaskList client={client} listed={listed} opens={{ select: (key) => void select(key), open }} left={left} />
      {selected !== undefined && (
        <TaskPane
          key={sel}
          task={selected}
          tasks={tasks}
          client={client}
          open={() => open(taskKey(selected))}
          close={() => void select(undefined)}
        />
      )}
    </Stack>
  );
};

/**
 * The watcher's tasks from one read of `cedarloom tasks --json`, which reads only local files: the key numbers and weekly trends
 * of the shown tasks, their filters and order work on that read, without another request.
 */
export const Tasks = ({ client }: { client: Api }): ReactNode => (
  <Load
    queryKey={['tasks']}
    request={() => client.GET('/api/tasks')}
    pending={<ListingSkeleton columns={COLUMNS} lines={3} />}
  >
    {({ tasks }) => (
      <Scoped refs={tasks.map(({ repo }) => repo)}>
        {(keep) => <Dashboard client={client} tasks={tasks.filter(({ repo }) => keep(repo))} />}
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
  const back = (): void =>
    void navigate({
      to: '/tasks',
      search: (prev: ListSearch) => ({ ...prev, tab: undefined }),
      state: { task: taskId },
    });
  const task = taskOf(tasks, taskId);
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
