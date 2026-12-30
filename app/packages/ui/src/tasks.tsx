import { statusOf, type TaskOpened } from '@cedarloom/core';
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
import { NoProject } from './no-project.tsx';
import { TaskFilters } from './task-filters.tsx';
import { type WatchedRepos, watchesNone } from './watched-repos.ts';
import { statusText, TaskDetail } from './task.tsx';
import { TaskPane } from './task-pane.tsx';
import { type OpenedRead, openedRead } from './task-reads.ts';
import { type Acted, TaskActions, TaskMenu } from './task-menu.tsx';
import { numberText, percentText, tokensText } from './task-format.ts';
import { StatusBadge } from './badge.tsx';
import { When } from './when.tsx';
import { filtered, taskOfKey, sorted, type Task, taskKey, tasksTiles, tokensOf, weekly } from './task-measures.ts';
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
  const name = itemOf({ repo: task.repo, number: task.issue ?? task.pr });
  return [
    key,
    <StatusBadge kind="outcome" status={statusOf(task)}>
      {statusText(statusOf(task))}
    </StatusBadge>,
    <Stack gap={2} align="flex-start">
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
        {task.title ?? name}
      </Anchor>
      {task.title !== null && (
        <Text size="xs" c="dimmed">
          {name}
        </Text>
      )}
    </Stack>,
    numberText(task.score),
    tokensText(tokensOf(task)),
    <When time={task.start} />,
    mine,
  ];
};

const COLUMNS = ['state', 'task', 'score', 'tokens', 'started', 'action'] as const;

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
  empty,
}: {
  client: Api;
  listed: readonly Task[];
  empty: string;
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
      <Group gap="xs" wrap="nowrap">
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
          numbers={['score', 'tokens']}
          empty={empty}
          rows={first.map((task) => taskRow(task, opens, left, mineOf(task)))}
          pick={pick}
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

// The listed tasks, then their numbers and trends; `ran` where the read held a task, so none listed is the filters' doing.
const Results = ({
  client,
  listed,
  tasks,
  ran,
  opens,
  left,
}: {
  client: Api;
  listed: readonly Task[];
  tasks: readonly Task[];
  ran: boolean;
  opens: Opens;
  left: string | null;
}): ReactNode => {
  const empty = text('ui.tasks.empty', { filtered: ran ? 'yes' : 'no' });
  return (
    <>
      <TaskList client={client} listed={listed} opens={opens} left={left} empty={empty} />
      <TaskTiles tasks={listed} />
      <Trends weeks={weekly(listed, tasks)} empty={empty} />
    </>
  );
};

interface DashboardProps {
  client: Api;
  tasks: Task[];
  none: boolean;
  ran: boolean;
}

// The filters and order of the list, kept in the address; `changed` hears each change.
const Filters = ({
  changed,
  ...filters
}: Omit<Parameters<typeof TaskFilters>[0], 'show'> & { changed: () => void }): ReactNode => {
  // Another visit of the page starts from its address, not from what was typed.
  const visit = useVisit();
  const navigate = useNavigate();
  return (
    <TaskFilters
      key={visit}
      {...filters}
      show={(change) => {
        changed();
        void navigate({ to: '/tasks', search: (prev: ListSearch) => ({ ...prev, ...change }), replace: true });
      }}
    />
  );
};

// The list, its filters and order from the address, of one read; a task's button opens its detail. The numbers and
// trends of the listed tasks follow it.
const Dashboard = ({ client, tasks, none, ran }: DashboardProps): ReactNode => {
  // When the read arrived: the shares of a running task are those of that time.
  const [now] = useState(Date.now);
  const search = useSearch({ from: '/tasks' });
  const { period = 'all', order = 'newest', sel, tab: _tab, ...picks } = search;
  // The task left for the list: its button takes the focus back, until a filter changes.
  const back = useLocation({ select: ({ state }) => state.task ?? null });
  const [left, setLeft] = useState(back);
  const { select, open } = useOpens();
  const selected = taskOf(tasks, sel);
  // While no project is watched the page has no filters, so none of the address hides a task.
  const listed = sorted(none ? tasks : filtered(tasks, picks, period, now), order);
  return (
    <Stack>
      {none ? (
        <NoProject link />
      ) : (
        <Filters
          tasks={tasks}
          shown={listed.length}
          now={now}
          search={search}
          // A filter that hides and shows the task again must not take the focus from the select.
          changed={() => setLeft(null)}
        />
      )}
      <Results
        client={client}
        listed={listed}
        tasks={tasks}
        ran={ran}
        opens={{ select: (key) => void select(key), open }}
        left={left}
      />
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
 * The watcher's tasks of all time from one read of `cedarloom tasks --json`, which reads only local files: the key numbers and weekly trends
 * of the shown tasks, their filters and order work on that read, without another request.
 */
export const Tasks = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const none = watchesNone(watched);
  const pending = <ListingSkeleton columns={COLUMNS} lines={2} />;
  // Whether a project is watched decides whether filters show, so the page waits for that list.
  if (watched.answered === null) return pending;
  return (
    <Load queryKey={['tasks']} request={() => client.GET('/api/tasks', { params: { query: {} } })} pending={pending}>
      {({ tasks }) =>
        // Tasks of a project watched before stay listed below the way to the first steps.
        none && tasks.length === 0 ? (
          <NoProject link />
        ) : (
          <Scoped refs={tasks.map(({ repo }) => repo)}>
            {(keep) => (
              <Dashboard
                client={client}
                tasks={tasks.filter(({ repo }) => keep(repo))}
                none={none}
                ran={tasks.length > 0}
              />
            )}
          </Scoped>
        )
      }
    </Load>
  );
};

// One task, or the way back to the list for a task that is there no more or out of the filter.
const Opened = ({ opened, read, client }: { opened: TaskOpened | null; read?: OpenedRead; client: Api }): ReactNode => {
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
  const task = opened?.task ?? null;
  if (opened !== null && task !== null && read !== undefined) {
    return (
      <TaskDetail
        task={task}
        typical={opened.typical}
        read={read}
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

/** A task of `cedarloom tasks --json` by its key, under the filter as in the list: its phase times against its repository's. */
export const TaskView = ({ client }: { client: Api }): ReactNode => {
  const { taskId } = useParams({ from: '/tasks/$taskId' });
  const named = taskOfKey(taskId);
  if (named === null) return <Opened opened={null} client={client} />;
  const read = openedRead(client, named);
  return (
    <Load {...read}>
      {(opened) => (
        <Scoped refs={opened.task === null ? [] : [opened.task.repo]}>
          {(keep) => <Opened opened={keep(named.repo) ? opened : null} read={read} client={client} />}
        </Scoped>
      )}
    </Load>
  );
};
