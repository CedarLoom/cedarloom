import './listing.css';
import { Button, Skeleton, Stack, Table, Text, ThemeIcon, VisuallyHidden } from '@mantine/core';
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { Pending, type Reads } from './load.tsx';
import { text } from './message.ts';

type Column =
  | 'pick'
  | 'actor'
  | 'action'
  | 'started'
  | 'check'
  | 'status'
  | 'run'
  | 'setting'
  | 'suggested'
  | 'actual'
  | 'state'
  | 'work_mode'
  | 'fix'
  | 'target'
  | 'reason'
  | 'repo'
  | 'kind'
  | 'what'
  | 'title'
  | 'checks'
  | 'merge'
  | 'note'
  | 'merged'
  | 'time'
  | 'position'
  | 'class'
  | 'source'
  | 'priority'
  | 'detail'
  | 'move'
  | 'task'
  | 'outcome'
  | 'score'
  | 'to_merge'
  | 'round'
  | 'rounds'
  | 'tokens'
  | 'cost'
  | 'cache_reads'
  | 'basis'
  | 'phase'
  | 'share'
  | 'typical'
  | 'timeline'
  | 'agent'
  | 'model'
  | 'account'
  | 'week'
  | 'green'
  | 'per_merged'
  | 'per_solved'
  | 'role'
  | 'effort'
  | 'layer'
  | 'merges'
  | 'first_try'
  | 'agents'
  | 'failed_calls'
  | 'repeated_calls'
  | 'jobs'
  | 'day'
  | 'opened'
  | 'build'
  | 'follow_up'
  | 'conflict'
  | 'version'
  | 'runs'
  | 'scope'
  | 'bot'
  | 'threads'
  | 'addressed'
  | 'head'
  | 'workers'
  | 'open_pulls'
  | 'held'
  | 'scorer'
  | 'passed'
  | 'partly'
  | 'failed'
  | 'change'
  | 'tasks'
  | 'label'
  | 'cause'
  | 'surface'
  | 'issue'
  | 'days_7'
  | 'days_14'
  | 'seen'
  | 'trend'
  | 'before'
  | 'after'
  | 'level'
  | 'line'
  | 'repeats'
  | 'five_hour'
  | 'seven_day'
  | 'sessions'
  | 'name'
  | 'calls'
  | 'errors'
  | 'last_used'
  | 'sightings'
  | 'count'
  | 'wait'
  | 'queue'
  | 'owner'
  | 'ci'
  | 'limit'
  | 'risk'
  | 'choice'
  | 'link'
  | 'component'
  | 'processes'
  | 'memory'
  | 'cedarloom_share'
  | 'cpu'
  | 'running'
  | 'age'
  | 'part'
  | 'error_rate'
  | 'date'
  | 'main'
  | 'release'
  | 'clone'
  | 'links'
  | 'step'
  | 'duration'
  | 'reviewer'
  | 'verdict'
  | 'findings'
  | 'freshness'
  | 'size'
  | 'template'
  | 'failure_rate'
  | 'average'
  | 'created_by'
  | 'judge'
  | 'shared_tasks'
  | 'agreement'
  | 'active'
  | 'bench'
  | 'setup'
  | 'setups'
  | 'solved'
  | 'try'
  | 'tries'
  | 'switch'
  | 'per_task'
  | 'rule'
  | 'refused_7'
  | 'queued'
  | 'working'
  | 'review'
  | 'needs'
  | 'shipped'
  | 'place'
  | 'starts'
  | 'why';

/** What a view or a section shows when it holds nothing: `children` below an icon, then `below`, such as a link. */
export const Empty = ({ children, below }: { children: ReactNode; below?: ReactNode }): ReactNode => (
  <Stack align="center" gap="xs" py="xl">
    <ThemeIcon variant="light" size="xl" radius="md">
      <Inbox size={22} aria-hidden />
    </ThemeIcon>
    <Text c="dimmed" ta="center" maw="40rem">
      {children}
    </Text>
    {below}
  </Stack>
);

const NONE = text('ui.tasks.none');

/** A cell without a value, also one a formatter wrote as "none": a muted dash that reads as none; `inherit` keeps it as high as the cell's text. */
export const None = ({ inherit = false }: { inherit?: boolean }): ReactNode => (
  <Text span c="dimmed" inherit={inherit} className="listing-none">
    <span aria-hidden>–</span>
    <VisuallyHidden>{NONE}</VisuallyHidden>
  </Text>
);

const blank = (cell: ReactNode): boolean => cell === null || cell === undefined || cell === '' || cell === NONE;

/** The tick boxes of a list: `name` names a row to tick, null for one without a box; `actions` are those for the ticked. */
export interface Pick {
  name: (key: string) => string | null;
  actions: (keys: readonly string[]) => ReactNode;
}

/** The box that ticks a row, `name` its accessible name. */
export const TickBox = ({ name, ticked, toggle }: { name: string; ticked: boolean; toggle: () => void }): ReactNode => (
  <label className="listing-tick">
    <input type="checkbox" aria-label={name} checked={ticked} onChange={toggle} />
  </label>
);

// The roles keep the table's meaning where a narrow screen lays its cells out as a grid.
const TickCell = ({
  name,
  ticked,
  toggle,
}: {
  name: string | null;
  ticked: boolean;
  toggle: () => void;
}): ReactNode => (
  <Table.Td role="cell" className="listing-pick" data-pick>
    {name !== null && (
      <TickBox name={`${text('ui.column', { column: 'pick' })}: ${name}`} ticked={ticked} toggle={toggle} />
    )}
  </Table.Td>
);

// What a column gives its head and each of its cells.
interface CellProps {
  ta?: 'right';
  'data-wide'?: true;
}

// Times and durations, which never break in two.
const WHOLE: ReadonlySet<Column> = new Set(['time', 'started', 'duration']);

// In a narrow box a row is two columns: its name first over both, long texts over both, and no label where the value
// speaks for itself.
const NAMES: readonly Column[] = ['task', 'title', 'name', 'what', 'issue'];
const BARE: ReadonlySet<Column> = new Set(['state', 'status', 'repo', 'time', 'started', 'duration']);
const FULL: ReadonlySet<Column> = new Set(['detail', 'reason', 'note', 'why', 'line', 'timeline', 'trend']);
const NEVER_NAMES: ReadonlySet<Column> = new Set(['pick', 'state', 'status', 'time', 'started']);
const nameOf = (columns: readonly Column[]): Column | undefined =>
  NAMES.find((name) => columns.includes(name)) ?? columns.find((column) => !NEVER_NAMES.has(column));

// What a cell of `column` is to the styles. The label heads it where a narrow screen shows a row as two columns.
const marksOf = (column: Column | undefined, columns: readonly Column[]) => {
  if (column === undefined) return {};
  const name = column === nameOf(columns);
  return {
    'data-label': text('ui.column', { column }),
    'data-name': name || undefined,
    'data-bare': name || BARE.has(column) || undefined,
    'data-full': FULL.has(column) || undefined,
    'data-whole': WHOLE.has(column) || undefined,
  };
};

// One row's cells, each under its column and aligned as `align` gives it.
const Row = ({
  cells,
  columns,
  align,
  tick,
}: {
  cells: readonly ReactNode[];
  columns: readonly Column[];
  align: (column: Column | undefined) => CellProps;
  tick: ReactNode;
}): ReactNode => (
  <Table.Tr role="row" data-row>
    {tick}
    {cells.map((cell, index) => {
      const column = columns[index];
      return (
        <Table.Td role="cell" key={column} {...marksOf(column, columns)} {...align(column)}>
          {blank(cell) ? <None /> : cell}
        </Table.Td>
      );
    })}
  </Table.Tr>
);

const SortIcon = ({ active, direction }: { active: boolean; direction: 'asc' | 'desc' | undefined }): ReactNode => {
  if (!active) return <ArrowUpDown size={13} aria-hidden />;
  return direction === 'asc' ? <ArrowUp size={13} aria-hidden /> : <ArrowDown size={13} aria-hidden />;
};

const ariaSortOf = (active: boolean, direction: 'asc' | 'desc' | undefined): 'ascending' | 'descending' | 'none' => {
  if (!active) return 'none';
  return direction === 'asc' ? 'ascending' : 'descending';
};

const HeaderCell = <C extends Column>({
  column,
  align,
  sortable,
  sort,
  onSort,
  more,
}: {
  column: C;
  align: CellProps;
  more?: ReactNode;
  sortable: boolean;
  sort: { column: C; direction: 'asc' | 'desc' } | null | undefined;
  onSort: ((column: C) => void) | undefined;
}): ReactNode => {
  const label = text('ui.column', { column });
  if (!sortable || onSort === undefined) {
    return (
      <Table.Th role="columnheader" key={column} {...align}>
        {label}
        {more}
      </Table.Th>
    );
  }
  const active = sort?.column === column;
  return (
    <Table.Th role="columnheader" key={column} aria-sort={ariaSortOf(active, sort?.direction)} {...align}>
      <button type="button" className="listing-sort" onClick={() => onSort(column)}>
        {label}
        <SortIcon active={active} direction={sort?.direction} />
      </button>
    </Table.Th>
  );
};

interface Opened {
  key: string;
  detail: ReactNode;
}

interface ListingProps<C extends Column> {
  columns: readonly C[];
  rows: readonly (readonly [string, ...ReactNode[]])[];
  numbers?: readonly C[];
  /** Columns left out while the table's own box is too narrow for them; what opens beside the list shows them too. */
  wide?: readonly C[];
  empty?: string;
  open?: Opened | readonly Opened[] | undefined;
  sortable?: readonly C[];
  sort?: { column: C; direction: 'asc' | 'desc' } | null | undefined;
  onSort?: ((column: C) => void) | undefined;
  dense?: boolean;
  pick?: Pick | undefined;
  heads?: Partial<Record<C, ReactNode>>;
  /** The first cell of each row where the caller holds the ticks: its box, or null, in the same column. */
  tick?: ((key: string) => ReactNode) | undefined;
  /** The heading of a row's group, which stands above the first row of each run of one heading. */
  group?: ((key: string) => string) | undefined;
}

// The header row of the named columns.
const Head = <C extends Column>({
  columns,
  align,
  sortable,
  sort,
  onSort,
  picks,
  heads,
}: {
  columns: readonly C[];
  picks: boolean;
  heads: Partial<Record<C, ReactNode>>;
  align: (column: Column | undefined) => CellProps;
  sortable: readonly C[];
  sort: { column: C; direction: 'asc' | 'desc' } | null | undefined;
  onSort: ((column: C) => void) | undefined;
}): ReactNode => (
  <Table.Thead role="rowgroup">
    <Table.Tr role="row">
      {picks && (
        <Table.Th role="columnheader" className="listing-pick">
          <VisuallyHidden>{text('ui.column', { column: 'pick' })}</VisuallyHidden>
        </Table.Th>
      )}
      {columns.map((column) => (
        <HeaderCell
          key={column}
          column={column}
          align={align(column)}
          sortable={sortable.includes(column)}
          sort={sort}
          onSort={onSort}
          more={heads[column]}
        />
      ))}
    </Table.Tr>
  </Table.Thead>
);

// The tick cell of a caller that holds the ticks itself.
const ownTicks =
  (tick: (key: string) => ReactNode) =>
  (key: string): ReactNode => (
    <Table.Td role="cell" className="listing-pick" data-pick>
      {tick(key)}
    </Table.Td>
  );

// The tick cell of each row and the bar of the ticked ones, none without `pick`; with `tick` the caller holds both.
const useTicks = (
  pick: Pick | undefined,
  rows: readonly (readonly [string, ...ReactNode[]])[],
  tick: ((key: string) => ReactNode) | undefined,
): { cell: ((key: string) => ReactNode) | undefined; bar: ReactNode } => {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  if (tick !== undefined) return { cell: ownTicks(tick), bar: null };
  if (pick === undefined) return { cell: undefined, bar: null };
  const toggle = (key: string): void => setTicked((before) => before.symmetricDifference(new Set([key])));
  return {
    cell: (key) => <TickCell name={pick.name(key)} ticked={ticked.has(key)} toggle={() => toggle(key)} />,
    // A ticked row the list no longer shows is not acted on.
    bar: (
      <PickBar
        keys={rows.map(([key]) => key).filter((key) => ticked.has(key))}
        actions={pick.actions}
        clear={() => setTicked(new Set())}
      />
    ),
  };
};

// The `numbers` columns align right; the `wide` ones show only where the table has room.
const alignOf =
  (numbers: readonly Column[], wide: readonly Column[]) =>
  (column: Column | undefined): CellProps => ({
    ...(column !== undefined && numbers.includes(column) && { ta: 'right' as const }),
    ...(column !== undefined && wide.includes(column) && { 'data-wide': true as const }),
  });

// The heading row above the first row of each run of one group.
const Heading = ({
  rows,
  at,
  group,
  span,
}: {
  rows: readonly (readonly [string, ...ReactNode[]])[];
  at: number;
  group: ((key: string) => string) | undefined;
  span: number;
}): ReactNode => {
  const [key, before] = [rows[at]?.[0], rows[at - 1]?.[0]];
  if (group === undefined || key === undefined) return null;
  const heading = group(key);
  if (before !== undefined && group(before) === heading) return null;
  return (
    <Table.Tr role="row" className="listing-group">
      {/* A column head, as it names the rows below it across every column. */}
      <Table.Th role="columnheader" scope="colgroup" colSpan={span}>
        {heading}
      </Table.Th>
    </Table.Tr>
  );
};

// A row per entry, after its tick where rows take one, and under the opened one its detail.
const Body = ({
  columns,
  rows,
  align,
  open,
  tickOf,
  group,
}: {
  columns: readonly Column[];
  rows: readonly (readonly [string, ...ReactNode[]])[];
  align: (column: Column | undefined) => CellProps;
  open: readonly Opened[];
  tickOf: ((key: string) => ReactNode) | undefined;
  group: ((key: string) => string) | undefined;
}): ReactNode => (
  <Table.Tbody role="rowgroup">
    {rows.map(([key, ...cells], at) => (
      <Fragment key={key}>
        <Heading rows={rows} at={at} group={group} span={columns.length + (tickOf ? 1 : 0)} />
        <Row cells={cells} columns={columns} align={align} tick={tickOf?.(key)} />
        {open
          .filter((opened) => opened.key === key)
          .map(({ detail }) => (
            <Table.Tr role="row" key="detail">
              <Table.Td role="cell" colSpan={columns.length + (tickOf ? 1 : 0)}>
                {detail}
              </Table.Td>
            </Table.Tr>
          ))}
      </Fragment>
    ))}
  </Table.Tbody>
);

// The bar holds its place while nothing is ticked, so a tick moves no row, and sticks only while a row is ticked; a button without ticked rows keeps the focus.
const PickBar = ({
  keys,
  actions,
  clear,
}: {
  keys: readonly string[];
  actions: Pick['actions'];
  clear: () => void;
}): ReactNode => (
  <div className="listing-bar" role="group" aria-label={text('ui.list.bar')} data-on={keys.length > 0 || undefined}>
    <Text span size="sm" className="listing-count">
      {text('ui.list.picked', { count: keys.length })}
    </Text>
    {actions(keys)}
    <Button
      size="compact-sm"
      variant="subtle"
      aria-disabled={keys.length === 0}
      {...(keys.length === 0 ? { 'data-disabled': true } : { onClick: clear })}
    >
      {text('ui.list.clear')}
    </Button>
  </div>
);

// The table's spacing and font size where `dense`.
const densely = (dense: boolean) => (dense ? { horizontalSpacing: 4, fz: 'xs', 'data-dense': true } : {});

/**
 * A table: a header of the named columns (optionally sortable), then a row per entry (its key, then its cells), and
 * under each row of a key of `open`, if given, its detail across every column; the `numbers` columns align right; `empty`,
 * if given, for none; a narrow box shows each row as two columns under its name; `dense` sets cells closer and smaller, for a
 * table of many columns; with `pick`, rows take ticks, and a bar below holds the actions for the ticked; `heads` adds
 * to a column's head, such as its total. A cell's link or button with `data-opens` is what a click on its row and Enter
 * open. `tick` draws that first cell for a caller that holds the ticks itself, and `group` heads the rows by their group.
 */
export const Listing = <C extends Column>({
  columns,
  rows,
  numbers = [],
  wide = [],
  empty,
  open,
  sortable = [],
  sort,
  onSort,
  dense = false,
  pick,
  heads = {},
  tick,
  group,
}: ListingProps<C>): ReactNode => {
  const ticks = useTicks(pick, rows, tick);
  const align = alignOf(numbers, wide);
  if (rows.length === 0 && empty !== undefined) return <Empty>{empty}</Empty>;
  return (
    <>
      <Table.ScrollContainer className="listing-scroll" minWidth={0}>
        <Table role="table" className="listing" style={{ fontVariantNumeric: 'tabular-nums' }} {...densely(dense)}>
          <Head
            columns={columns}
            align={align}
            sortable={sortable}
            sort={sort}
            onSort={onSort}
            picks={ticks.cell !== undefined}
            heads={heads}
          />
          <Body
            columns={columns}
            rows={rows}
            align={align}
            open={[open ?? []].flat()}
            tickOf={ticks.cell}
            group={group}
          />
        </Table>
      </Table.ScrollContainer>
      {ticks.bar}
    </>
  );
};

// As many rows as the design draws while a list loads.
const SKELETON_ROWS = 9;

/**
 * A list before it arrives: its columns over rows of as many `lines` as what comes, then the loader that names what it
 * `reads`, below so the list starts where it stays.
 */
export const ListingSkeleton = ({
  columns,
  lines,
  reads,
}: {
  columns: readonly Column[];
  lines: number;
  reads?: Reads;
}): ReactNode => (
  <div>
    <div aria-hidden>
      <Listing
        columns={columns}
        rows={Array.from({ length: SKELETON_ROWS }, (_, row) => [
          String(row),
          ...columns.map((column, at) => (
            <Stack key={column} gap={6} py={3} w="100%">
              {Array.from({ length: at === 0 ? lines : 1 }, (_line, line) => (
                <Skeleton key={line} height={16} />
              ))}
            </Stack>
          )),
        ])}
      />
    </div>
    <div className="listing-loading">
      <Pending reads={reads} />
    </div>
  </div>
);
