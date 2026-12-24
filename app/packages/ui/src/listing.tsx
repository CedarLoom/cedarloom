import './listing.css';
import { Stack, Table, Text, ThemeIcon, VisuallyHidden } from '@mantine/core';
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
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
  | 'role'
  | 'effort'
  | 'layer'
  | 'merges'
  | 'period'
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
  | 'variant'
  | 'version'
  | 'solve_rate'
  | 'interval'
  | 'pass_at_k'
  | 'configuration'
  | 'pass_hat_k'
  | 'per_solved'
  | 'per_run'
  | 'wall'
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
  | 'graded'
  | 'passed'
  | 'rate'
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
  | 'owner_pulls'
  | 'ready_pulls'
  | 'open_issues'
  | 'ready_issues'
  | 'main'
  | 'release'
  | 'tokens_7d'
  | 'latest_merged'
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
  | 'active';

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
  <Text span c="dimmed" inherit={inherit}>
    <span aria-hidden>–</span>
    <VisuallyHidden>{NONE}</VisuallyHidden>
  </Text>
);

const blank = (cell: ReactNode): boolean => cell === null || cell === undefined || cell === '' || cell === NONE;

// One row's cells, each under its column and aligned as `align` gives it.
const Row = ({
  cells,
  columns,
  align,
  labels,
}: {
  cells: readonly ReactNode[];
  columns: readonly Column[];
  align: (column: Column | undefined) => { ta?: 'right' };
  labels: readonly string[] | undefined;
}): ReactNode => (
  <Table.Tr>
    {cells.map((cell, index) => (
      // The label heads the cell where a narrow screen stacks a row as a card.
      <Table.Td key={columns[index]} data-label={labels?.[index]} {...align(columns[index])}>
        {blank(cell) ? <None /> : cell}
      </Table.Td>
    ))}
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

export const HeaderCell = <C extends Column>({
  column,
  align,
  sortable,
  sort,
  onSort,
}: {
  column: C;
  align: { ta?: 'right' };
  sortable: boolean;
  sort: { column: C; direction: 'asc' | 'desc' } | null | undefined;
  onSort: ((column: C) => void) | undefined;
}): ReactNode => {
  const label = text('ui.column', { column });
  if (!sortable || onSort === undefined) {
    return (
      <Table.Th key={column} {...align}>
        {label}
      </Table.Th>
    );
  }
  const active = sort?.column === column;
  return (
    <Table.Th key={column} aria-sort={ariaSortOf(active, sort?.direction)} {...align}>
      <button type="button" className="listing-sort" onClick={() => onSort(column)}>
        {label}
        <SortIcon active={active} direction={sort?.direction} />
      </button>
    </Table.Th>
  );
};

interface ListingProps<C extends Column> {
  columns: readonly C[];
  rows: readonly (readonly [string, ...ReactNode[]])[];
  numbers?: readonly C[];
  empty?: string;
  open?: { key: string; detail: ReactNode } | undefined;
  sortable?: readonly C[];
  sort?: { column: C; direction: 'asc' | 'desc' } | null | undefined;
  onSort?: ((column: C) => void) | undefined;
  cards?: boolean;
  dense?: boolean;
}

// The header row of the named columns.
const Head = <C extends Column>({
  columns,
  align,
  sortable,
  sort,
  onSort,
}: {
  columns: readonly C[];
  align: (column: Column | undefined) => { ta?: 'right' };
  sortable: readonly C[];
  sort: { column: C; direction: 'asc' | 'desc' } | null | undefined;
  onSort: ((column: C) => void) | undefined;
}): ReactNode => (
  <Table.Thead>
    <Table.Tr>
      {columns.map((column) => (
        <HeaderCell
          key={column}
          column={column}
          align={align(column)}
          sortable={sortable.includes(column)}
          sort={sort}
          onSort={onSort}
        />
      ))}
    </Table.Tr>
  </Table.Thead>
);

// The width below which a table scrolls: a dense one has more columns.
const minWidthOf = (cards: boolean, dense: boolean): number => {
  if (cards) return 0;
  return dense ? 900 : 480;
};

// The table's spacing and font size where `dense`.
const densely = (dense: boolean) => (dense ? { horizontalSpacing: 6, fz: 'xs' } : {});

/**
 * A table: a header of the named columns (optionally sortable), then a row per entry (its key, then its cells), and
 * under the row of `open`'s key, if given, its detail across every column; the `numbers` columns align right; `empty`,
 * if given, for none; with `cards`, a narrow screen shows each row as a card of labeled cells; `dense` sets cells closer
 * and smaller, for a table of many columns.
 */
export const Listing = <C extends Column>({
  columns,
  rows,
  numbers = [],
  empty,
  open,
  sortable = [],
  sort,
  onSort,
  cards = false,
  dense = false,
}: ListingProps<C>): ReactNode => {
  const numeric = new Set<Column>(numbers);
  const align = (column: Column | undefined): { ta?: 'right' } =>
    column !== undefined && numeric.has(column) ? { ta: 'right' as const } : {};
  const labels = cards ? columns.map((column) => text('ui.column', { column })) : undefined;
  return rows.length === 0 && empty !== undefined ? (
    <Empty>{empty}</Empty>
  ) : (
    <Table.ScrollContainer minWidth={minWidthOf(cards, dense)}>
      <Table
        className={cards ? 'listing-cards' : undefined}
        style={{ fontVariantNumeric: 'tabular-nums' }}
        {...densely(dense)}
      >
        <Head columns={columns} align={align} sortable={sortable} sort={sort} onSort={onSort} />
        <Table.Tbody>
          {rows.map(([key, ...cells]) => (
            <Fragment key={key}>
              <Row cells={cells} columns={columns} align={align} labels={labels} />
              {open?.key === key && (
                <Table.Tr>
                  <Table.Td colSpan={columns.length}>{open.detail}</Table.Td>
                </Table.Tr>
              )}
            </Fragment>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
};
