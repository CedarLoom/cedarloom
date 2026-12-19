import './queue.css';
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice } from './choice.tsx';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { ModelCell, useModelOverrides } from './model-override.tsx';
import { dataOf, Failed, focused, Load, type Received, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import {
  filterQueueRows,
  nextSort,
  QUEUE_COLUMNS,
  QUEUE_STATES,
  type QueueColumn,
  type QueueFilter,
  type QueueRow,
  type QueueSort,
  queueRepos,
  queueRows,
  sortQueueRows,
} from './queue-table.ts';
import { Scoped } from './repo-scope.tsx';
import { isOutside, ItemLink, itemOf } from './starts.tsx';
import { durationText, timeText } from './task-format.ts';
import { useNow } from './when.tsx';

type Queued = components['schemas']['StartQueue'];
type Watched = components['schemas']['WatcherOverview'];
type TaskList = components['schemas']['TaskList'];
type To = 'top' | 'bottom';
type Answered = { count: number; moved: { issue: string; to: To } | { failed: string } };

// The start order changes only with the watcher's poll, at least a minute apart.
const REFRESH_MS = 60_000;

// To top and To bottom for an entry of the local queue, off while it is the only one. cedarloom queue --json gives no
// queue.json position, and its start order shows a move only after the watcher's next poll, so the entries move only to
// the top or the bottom, which need none, and only a lone entry is known to be first and last.
const Moves = ({
  issue,
  alone,
  moving,
  move,
}: {
  issue: string;
  alone: boolean;
  moving: boolean;
  move: (issue: string, to: To) => void;
}): ReactNode => (
  <Group gap="xs" wrap="nowrap">
    {(['top', 'bottom'] as const).map((to) => (
      <Button
        key={to}
        size="compact-sm"
        variant="default"
        aria-label={text('ui.queue.move-label', { to, issue })}
        disabled={moving || alone}
        onClick={() => move(issue, to)}
      >
        {text('ui.queue.move', { to })}
      </Button>
    ))}
  </Group>
);

// The moves with `cedarloom queue move`, one at a time; each answer's queue replaces the cached read's until the next refresh.
const useMoves = (client: Api) => {
  const queries = useQueryClient();
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [moving, setMoving] = useState(false);
  // A second click before the first re-render sees no state change yet.
  const busy = useRef(false);
  const answer = (outcome: Answered['moved']): void =>
    setAnswered((last) => ({ count: (last?.count ?? 0) + 1, moved: outcome }));
  const move = async (issue: string, to: To): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setMoving(true);
    try {
      const { data, error, response } = await client.POST('/api/queue/move', { body: { issue, to } });
      if (data !== undefined) {
        // A poll that started before the move would answer with the queue before it.
        await queries.cancelQueries({ queryKey: ['queue'] });
        queries.setQueryData<Received<Queued>>(['queue'], { answer: { data, response }, kept: null });
        answer({ issue, to });
        return;
      }
      answer({ failed: refusalText(error) });
    } catch (error) {
      answer({ failed: text('ui.unreachable') });
      throw error;
    } finally {
      busy.current = false;
      setMoving(false);
    }
  };
  return { answered, moving, move: (issue: string, to: To) => void move(issue, to) };
};

// The rows render anew, the button with them, so a move's answer takes the focus; each answer mounts anew.
const MoveAnswer = ({ moved }: { moved: Answered['moved'] }): ReactNode =>
  'failed' in moved ? (
    <Failed message={moved.failed} focus />
  ) : (
    <Text tabIndex={-1} ref={focused}>
      {`${text('ui.queue.moved', moved)} ${text('ui.queue.later')}`}
    </Text>
  );

// Filters for repository and state above the queue table.
const QueueFilters = ({
  repos,
  filter,
  onChange,
}: {
  repos: readonly string[];
  filter: QueueFilter;
  onChange: (next: QueueFilter) => void;
}): ReactNode => (
  <Group align="flex-end">
    <Choice
      name={text('ui.queue.filter', { filter: 'repo' })}
      value={filter.repo}
      values={['', ...repos]}
      label={(repo) => repo || text('ui.queue.all', { filter: 'repo' })}
      choose={(repo) => onChange({ ...filter, repo })}
    />
    <Choice
      name={text('ui.queue.filter', { filter: 'state' })}
      value={filter.state}
      values={['', ...QUEUE_STATES]}
      label={(state) =>
        state === ''
          ? text('ui.queue.all', { filter: 'state' })
          : text('ui.queue.state', { state: state.replaceAll('-', '_') })
      }
      choose={(state) => onChange({ ...filter, state })}
    />
  </Group>
);

// A GitHub issue as `#n`; an outside tracker's by its own reference, which has no page here.
const IssueLink = ({ row }: { row: QueueRow }): ReactNode => {
  if (isOutside(row)) return row.issue;
  return row.number === null ? null : <ItemLink item={itemOf(row)}>{`#${String(row.number)}`}</ItemLink>;
};

// The issue a row starts, whose model the owner may set: a queued or ready issue's; null for another start.
const issueOf = (row: QueueRow): string | null =>
  row.issue ?? (row.number !== null && (row.source === 'queue' || row.source === 'label') ? itemOf(row) : null);

const queueRowCells = (
  row: QueueRow,
  moves: (issue: string) => ReactNode,
  model: (issue: string) => ReactNode,
): [string, ...ReactNode[]] => {
  const ref = row.issue ?? itemOf(row);
  return [
    `${ref} ${String(row.position)}`,
    <ItemLink item={row.repo} />,
    <span className="queue-issue">
      <IssueLink row={row} />
      <span>{row.title}</span>
    </span>,
    text('ui.priority', { priority: row.priority }),
    row.risk === null ? null : (
      <StatusBadge kind="risk" status={row.risk}>
        {text('ui.choices.risk', { risk: row.risk })}
      </StatusBadge>
    ),
    <span title={row.held ?? undefined}>
      <StatusBadge kind="queue" status={row.state}>
        {text('ui.queue.state', { state: row.state.replaceAll('-', '_') })}
      </StatusBadge>
    </span>,
    row.ageMs === null || row.since === null ? null : (
      <span title={timeText(row.since)}>{durationText(row.ageMs)}</span>
    ),
    issueOf(row) === null ? null : model(issueOf(row) ?? ''),
    row.source === 'queue' ? moves(ref) : null,
  ];
};

const UnreachedSection = ({
  unreached,
  moves,
}: {
  unreached: readonly string[];
  moves: (issue: string) => ReactNode;
}): ReactNode =>
  unreached.length === 0 ? null : (
    <>
      <Title order={2} size="h4">
        {text('ui.queue.unreached')}
      </Title>
      <Listing
        columns={['what', 'move']}
        rows={unreached.map((issue) => [issue, <ItemLink item={issue} />, moves(issue)])}
      />
    </>
  );

const isQueueColumn = (column: QueueColumn | 'model' | 'move'): column is QueueColumn =>
  column !== 'move' && column !== 'model';

interface ListedProps {
  queue: Queued;
  overview: Watched | null;
  tasks: TaskList | null;
  keep: (ref: string) => boolean;
  answered: Answered | null;
  moves: (issue: string) => ReactNode;
  model: (issue: string) => ReactNode;
}

// The start order table with its repository/state filters and sort controls, plus unreached local queue entries.
const Listed = ({ queue, overview, tasks, keep, answered, moves, model }: ListedProps): ReactNode => {
  const now = useNow();
  const [filter, setFilter] = useState<QueueFilter>({ repo: '', state: '' });
  const [sort, setSort] = useState<QueueSort | null>(null);
  const allRows = queueRows(
    queue.starts.filter(({ repo }) => keep(repo)),
    { overview, tasks: tasks?.tasks ?? null },
    now,
  );
  const repos = queueRepos(allRows);
  const activeFilter: QueueFilter = {
    repo: filter.repo !== '' && repos.includes(filter.repo) ? filter.repo : '',
    state: filter.state,
  };
  const shown = sortQueueRows(filterQueueRows(allRows, activeFilter), sort);
  return (
    <WithFindings findings={queue.findings}>
      <Stack gap="md">
        {answered !== null && <MoveAnswer key={answered.count} moved={answered.moved} />}
        <Title order={2} size="h4">
          {text('ui.queue.order')}
        </Title>
        {allRows.length > 0 && <QueueFilters repos={repos} filter={activeFilter} onChange={setFilter} />}
        <Listing
          columns={[...QUEUE_COLUMNS, 'model', 'move']}
          numbers={['age']}
          sortable={QUEUE_COLUMNS}
          sort={sort}
          onSort={(column) => {
            if (isQueueColumn(column)) setSort((current) => nextSort(current, column));
          }}
          empty={allRows.length > 0 && shown.length === 0 ? text('ui.queue.empty') : text('ui.empty')}
          rows={shown.map((row) => queueRowCells(row, moves, model))}
        />
        <UnreachedSection unreached={queue.unreached.filter(keep)} moves={moves} />
      </Stack>
    </WithFindings>
  );
};

// The start order and the unreached entries of a queue answer, with To top and To bottom on each local entry.
const Ordered = ({
  client,
  queue,
  overview,
  tasks,
}: {
  client: Api;
  queue: Queued;
  overview: Watched | null;
  tasks: TaskList | null;
}): ReactNode => {
  const { answered, moving, move } = useMoves(client);
  const alone = queue.starts.filter(({ source }) => source === 'queue').length + queue.unreached.length === 1;
  const moves = (issue: string): ReactNode => <Moves issue={issue} alone={alone} moving={moving} move={move} />;
  const overrides = useModelOverrides(client);
  const model = (issue: string): ReactNode => <ModelCell client={client} issue={issue} overrides={overrides} />;
  return (
    <Scoped refs={[...queue.starts.map(({ repo }) => repo), ...queue.unreached]}>
      {(keep) => (
        <Listed
          queue={queue}
          overview={overview}
          tasks={tasks}
          keep={keep}
          answered={answered}
          moves={moves}
          model={model}
        />
      )}
    </Scoped>
  );
};

/** What the watcher starts next, from every source, as a sortable, filterable table; local queue entries move. */
export const Queue = ({ client }: { client: Api }): ReactNode => {
  const overview = useAnswer(['overview'], () => client.GET('/api/overview'), REFRESH_MS);
  const tasks = useAnswer(['tasks'], () => client.GET('/api/tasks'), REFRESH_MS);
  return (
    <Load queryKey={['queue']} request={() => client.GET('/api/queue')} every={REFRESH_MS}>
      {(queue) => (
        <Ordered client={client} queue={queue} overview={dataOf(overview.answered)} tasks={dataOf(tasks.answered)} />
      )}
    </Load>
  );
};
