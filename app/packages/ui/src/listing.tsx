import { Stack, Table, Text, ThemeIcon, VisuallyHidden } from '@mantine/core';
import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import { text } from './message.ts';

type Column =
  | 'check'
  | 'status'
  | 'run'
  | 'change'
  | 'action'
  | 'subject'
  | 'started'
  | 'operation'
  | 'path'
  | 'setting'
  | 'suggested'
  | 'actual'
  | 'state'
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
  | 'phase'
  | 'share'
  | 'timeline'
  | 'host'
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
  | 'hosts'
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
  | 'pass_hat_k'
  | 'per_solved'
  | 'per_run'
  | 'wall'
  | 'runs'
  | 'scope'
  | 'workers'
  | 'open_pulls'
  | 'held';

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

// A cell without a value, also one a formatter wrote as "none": a muted dash that reads as none.
const None = (): ReactNode => (
  <Text span c="dimmed">
    <span aria-hidden>–</span>
    <VisuallyHidden>{NONE}</VisuallyHidden>
  </Text>
);

const blank = (cell: ReactNode): boolean => cell === null || cell === undefined || cell === '' || cell === NONE;

/**
 * A table: a header of the named columns, then a row per entry (its key, then its cells); the `numbers` columns align
 * right; `empty`, if given, for none.
 */
export const Listing = ({
  columns,
  rows,
  numbers = [],
  empty,
}: {
  columns: readonly Column[];
  rows: readonly (readonly [string, ...ReactNode[]])[];
  numbers?: readonly Column[];
  empty?: string;
}): ReactNode => {
  const align = (column: Column | undefined) =>
    column !== undefined && numbers.includes(column) ? { ta: 'right' as const } : {};
  return rows.length === 0 && empty !== undefined ? (
    <Empty>{empty}</Empty>
  ) : (
    <Table.ScrollContainer minWidth={480}>
      <Table style={{ fontVariantNumeric: 'tabular-nums' }}>
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th key={column} {...align(column)}>
                {text('ui.column', { column })}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map(([key, ...cells]) => (
            <Table.Tr key={key}>
              {cells.map((cell, index) => (
                <Table.Td key={columns[index]} {...align(columns[index])}>
                  {blank(cell) ? <None /> : cell}
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
};
