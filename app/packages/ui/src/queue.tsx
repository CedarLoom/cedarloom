import './queue.css';
import { Anchor, Button, Group, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { blockerOf } from './board-matrix.ts';
import { Choice } from './choice.tsx';
import { useReadOnly } from './client-context.ts';
import { WithFindings } from './findings.tsx';
import { SidePane, useLost } from './frame.tsx';
import { shortRepoOf } from './github-page.ts';
import { Listing, ListingSkeleton } from './listing.tsx';
import { dataOf, focusedInPlace, Load, useAnswer } from './load.tsx';
import { useRecentTasks } from './task-reads.ts';
import { text } from './message.ts';
import { ModelCell, useModelOverrides } from './model-override.tsx';
import type { components } from './openapi.d.ts';
import { type QueueEdit, useQueueEdits } from './queue-edits.ts';
import {
  filterQueueRows,
  keptOrder,
  nextSort,
  QUEUE_SORTS,
  QUEUE_STATES,
  type QueueColumn,
  type QueueFilter,
  type QueueRow,
  queueRows,
  sortQueueRows,
  START_ORDER,
} from './queue-table.ts';
import { Scoped } from './repo-scope.tsx';
import { type StartText, useStartText } from './start-text.ts';
import { isOutside, ItemLink, itemOf, workText } from './starts.tsx';
import { durationText, timeText } from './task-format.ts';
import { SaidLine } from './said.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';

type Queued = components['schemas']['StartQueue'];
type Watched = components['schemas']['WatcherOverview'];
type TaskList = components['schemas']['TaskList'];

const COLUMNS = ['place', 'issue', 'starts', 'why', 'risk', 'move'] as const;
const isSort = (column: (typeof COLUMNS)[number]): column is QueueColumn => column !== 'why' && column !== 'move';

const refOf = (row: QueueRow): string => row.issue ?? itemOf(row);

// A GitHub issue as `#n`; an outside tracker's by its own reference, which has no page here.
const IssueLink = ({ row }: { row: QueueRow }): ReactNode => {
  if (isOutside(row)) return row.issue;
  return row.number === null ? null : <ItemLink item={itemOf(row)}>{`#${String(row.number)}`}</ItemLink>;
};

// Why a start stands where it does.
const whyText = ({ ticket, source, priority }: QueueRow): string => {
  if (!ticket) return workText(source);
  if (source === 'queue') return text('ui.queue.why', { why: 'queue' });
  return text('ui.queue.why', { why: priority === 'high' ? 'high' : 'age' });
};

const Risk = ({ row }: { row: QueueRow }): ReactNode =>
  row.risk !== null && (
    <StatusBadge kind="risk" status={row.risk}>
      {text('ui.choices.risk', { risk: row.risk })}
    </StatusBadge>
  );

const Starts = ({ row, starts }: { row: QueueRow; starts: StartText }): ReactNode => (
  <span title={row.held ?? undefined}>
    <StatusBadge kind="queue" status={starts.status}>
      {starts.words}
    </StatusBadge>
  </span>
);

type Edit = (issues: readonly string[], edit: QueueEdit) => void;

// An edit's button. While it is off it keeps the focus, so an edit that turns it off does not lose it.
const EditButton = ({
  edit,
  name,
  off,
  act,
}: {
  edit: QueueEdit;
  name?: string;
  off: boolean;
  act: () => void;
}): ReactNode => {
  const locked = [useLost(), useReadOnly(), off].includes(true);
  const hold = edit === 'hold' || edit === 'release';
  const label = hold ? text('ui.hold.action', { action: edit }) : text('ui.queue.move', { to: edit });
  return (
    <Button
      size="compact-sm"
      variant="default"
      aria-label={name === undefined ? undefined : `${label}: ${name}`}
      aria-disabled={locked}
      {...(locked && { 'data-disabled': true })}
      onClick={() => {
        if (!locked) act();
      }}
    >
      {label}
    </Button>
  );
};

// Only GitHub's issues take the label that holds a start.
const holdable = (row: QueueRow | undefined): row is QueueRow =>
  row !== undefined && row.ticket && row.number !== null && !isOutside(row);

const PutFirst = ({ row, edit }: { row: QueueRow; edit: Edit }): ReactNode => (
  <EditButton edit="top" name={refOf(row)} off={row.place === 1} act={() => edit([refOf(row)], 'top')} />
);

// Each fact of a ticket, by the name its column has.
const Facts = ({ row, starts }: { row: QueueRow; starts: StartText }): ReactNode => {
  const { ready } = row;
  const facts: [string, ReactNode][] = [
    [text('ui.column', { column: 'place' }), row.place ?? null],
    [text('ui.column', { column: 'starts' }), <Starts row={row} starts={starts} />],
    [text('ui.column', { column: 'reason' }), row.held],
    [text('ui.column', { column: 'why' }), whyText(row)],
    [text('ui.column', { column: 'priority' }), text('ui.priority', { priority: row.priority })],
    [text('ui.column', { column: 'risk' }), row.risk === null ? null : <Risk row={row} />],
    [text('ui.column', { column: 'size' }), ready?.size ?? null],
    [
      text('ui.column', { column: 'age' }),
      row.since === null || row.ageMs === null ? null : (
        <span title={timeText(row.since)}>{durationText(row.ageMs)}</span>
      ),
    ],
  ];
  return (
    <dl className="ticket-facts">
      {facts.map(
        ([name, fact]) =>
          fact !== null && (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{fact}</dd>
            </div>
          ),
      )}
    </dl>
  );
};

// What the ticket waits for and what waits for it.
const Links = ({ row: { repo, ready } }: { row: QueueRow }): ReactNode => (
  <>
    {(ready?.blockers ?? []).map((blocker) => (
      <StatusBadge key={blocker} kind="start" status="held">
        <Anchor href={blockerOf(repo, blocker).url} c="inherit" size="sm" fw={600}>
          {text('ui.board.blocked-by', { blocker })}
        </Anchor>
      </StatusBadge>
    ))}
    {ready !== null && (ready.blocks ?? 0) > 0 && (
      <Text size="sm">{text('ui.board.unblocks', { count: ready.blocks })}</Text>
    )}
  </>
);

// What a ticket can be told: hold or release, to the bottom while it is `queued`, first.
const TicketEdits = ({ row, queued, edit }: { row: QueueRow; queued: boolean; edit: Edit }): ReactNode => {
  const ref = refOf(row);
  const hold = row.onHold ? 'release' : 'hold';
  return (
    <>
      {holdable(row) && <EditButton edit={hold} name={ref} off={false} act={() => edit([ref], hold)} />}
      {queued && <EditButton edit="bottom" name={ref} off={false} act={() => edit([ref], 'bottom')} />}
      <PutFirst row={row} edit={edit} />
    </>
  );
};

// One ticket beside the list: why it waits, its model and its edits.
const TicketPane = ({
  row,
  starts,
  model,
  edits,
  close,
}: {
  row: QueueRow;
  starts: StartText;
  model: ReactNode;
  edits: ReactNode;
  close: () => void;
}): ReactNode => (
  <SidePane title={row.title} onClose={close} foot={row.ticket ? edits : undefined}>
    {/* The focus goes there, so Escape closes it. */}
    <div tabIndex={-1} ref={focusedInPlace}>
      <Stack gap="sm">
        <ItemLink item={refOf(row)} />
        <Facts row={row} starts={starts} />
        <Links row={row} />
        {row.ticket && model}
      </Stack>
    </div>
  </SidePane>
);

// The search and the state filter, and the button that sorts the list again.
const QueueBar = ({
  filter,
  choose,
  moved,
  reorder,
}: {
  filter: QueueFilter;
  choose: (next: QueueFilter) => void;
  moved: boolean;
  reorder: () => void;
}): ReactNode => (
  <Group align="flex-end">
    <TextInput
      type="search"
      label={text('ui.queue.find')}
      value={filter.find}
      onChange={(event) => choose({ ...filter, find: event.currentTarget.value })}
    />
    <Choice
      name={text('ui.queue.filter')}
      value={filter.state}
      values={['', ...QUEUE_STATES]}
      label={(state) =>
        state === '' ? text('ui.queue.all') : text('ui.queue.state', { state: state.replaceAll('-', '_') })
      }
      choose={(state) => choose({ ...filter, state })}
    />
    <Button
      variant="default"
      aria-disabled={!moved}
      {...(!moved && { 'data-disabled': true })}
      onClick={() => {
        if (moved) reorder();
      }}
    >
      {text('ui.queue.reorder')}
    </Button>
  </Group>
);

interface ListedProps {
  client: Api;
  watched: WatchedRepos;
  queue: Queued;
  rows: readonly QueueRow[];
  edit: Edit;
}

// The rows in the order a person last asked for: an edit or a poll changes only what they say.
const useKeptOrder = (rows: readonly QueueRow[]) => {
  const [sort, setSort] = useState(START_ORDER);
  const [order, setOrder] = useState(() => rows.map(({ key }) => key));
  const kept = keptOrder(rows, order);
  const sortBy = (next: typeof sort): void => {
    setSort(next);
    setOrder(sortQueueRows(rows, next).map(({ key }) => key));
  };
  const moved = sortQueueRows(rows, sort).some(({ key }, index) => key !== kept[index]?.key);
  return { sort, sortBy, kept, moved };
};

// The edits of the ticked tickets.
const TickedEdits = ({ rows, edit }: { rows: readonly QueueRow[]; edit: Edit }): ReactNode => (
  <>
    <EditButton edit="top" off={rows.length === 0} act={() => edit(rows.map(refOf), 'top')} />
    {([false, true] as const).map((onHold) => {
      const issues = rows.filter((row) => holdable(row) && row.onHold === onHold).map(refOf);
      const action = onHold ? 'release' : 'hold';
      return <EditButton key={action} edit={action} off={issues.length === 0} act={() => edit(issues, action)} />;
    })}
  </>
);

const Title = ({ row, open }: { row: QueueRow; open: () => void }): ReactNode => (
  <span className="queue-task">
    <UnstyledButton className="queue-title" data-opens onClick={open}>
      {row.title}
    </UnstyledButton>
    <Text span size="sm" c="dimmed">
      <IssueLink row={row} /> <span title={row.repo}>{shortRepoOf(row.repo)}</span>
    </Text>
  </span>
);

// Only a ticket takes a tick.
const tickName = (row: QueueRow | undefined): string | null => (row?.ticket === true ? refOf(row) : null);

const Listed = ({ client, watched, queue, rows, edit }: ListedProps): ReactNode => {
  const startText = useStartText(watched);
  const overrides = useModelOverrides(client);
  const [filter, setFilter] = useState<QueueFilter>({ find: '', state: '' });
  const { sort, sortBy, kept, moved } = useKeptOrder(rows);
  const [opened, setOpened] = useState<string | null>(null);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const open = opened === null ? undefined : byKey.get(opened);
  const queued = queue.queue.some((issue) => issue.toLowerCase() === opened);
  return (
    <Stack gap="md">
      <QueueBar filter={filter} choose={setFilter} moved={moved} reorder={() => sortBy(sort)} />
      <div className="queue-list">
        <Listing
          columns={COLUMNS}
          wide={['why']}
          sortable={QUEUE_SORTS}
          sort={sort}
          onSort={(column) => {
            if (isSort(column)) sortBy(nextSort(sort, column));
          }}
          empty={rows.length > 0 ? text('ui.queue.empty') : text('ui.queue.none')}
          pick={{
            name: (key) => tickName(byKey.get(key)),
            actions: (keys) => <TickedEdits rows={keys.flatMap((key) => byKey.get(key) ?? [])} edit={edit} />,
          }}
          rows={filterQueueRows(kept, filter).map((row) => [
            row.key,
            row.place,
            <Title row={row} open={() => setOpened(row.key)} />,
            <Starts row={row} starts={startText(row)} />,
            whyText(row),
            row.risk === null ? null : <Risk row={row} />,
            row.ticket ? <PutFirst row={row} edit={edit} /> : null,
          ])}
        />
      </div>
      {open !== undefined && (
        <TicketPane
          key={open.key}
          row={open}
          starts={startText(open)}
          model={<ModelCell client={client} issue={refOf(open)} read={overrides} />}
          edits={<TicketEdits row={open} queued={queued} edit={edit} />}
          close={() => setOpened(null)}
        />
      )}
    </Stack>
  );
};

// The rows of a queue answer with the edits made here.
const Ordered = ({
  overview,
  tasks,
  ...props
}: Pick<ListedProps, 'client' | 'watched' | 'queue'> & {
  overview: Watched | null;
  tasks: TaskList | null;
}): ReactNode => {
  const { client, queue } = props;
  const now = useNow();
  const { said, failed, rows: withHolds, edit } = useQueueEdits(client);
  const rows = withHolds(queueRows(queue, { overview, tasks: tasks?.tasks ?? null }, now));
  return (
    <>
      <SaidLine said={said} failed={failed} />
      <Scoped refs={rows.map(({ repo }) => repo)}>
        {(keep) => (
          <WithFindings findings={queue.findings}>
            <Listed {...props} rows={rows.filter(({ repo }) => keep(repo))} edit={edit} />
          </WithFindings>
        )}
      </Scoped>
    </>
  );
};

/** What the watcher starts next, from every source, in a list that sorts and filters: a ticket is put first, held or released there. */
export const Queue = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const overview = useAnswer(['overview'], () => client.GET('/api/overview'));
  const tasks = useRecentTasks(client);
  return (
    <Load
      queryKey={['queue']}
      request={() => client.GET('/api/queue')}
      pending={<ListingSkeleton columns={COLUMNS} lines={2} />}
    >
      {(queue) => (
        <Ordered
          client={client}
          watched={watched}
          queue={queue}
          overview={dataOf(overview.answered)}
          tasks={dataOf(tasks.answered)}
        />
      )}
    </Load>
  );
};
