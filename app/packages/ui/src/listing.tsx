import { Stack, Table, Text, ThemeIcon } from '@mantine/core';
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

/** What a view or a section shows when it holds nothing: `children` below an icon. */
export const Empty = ({ children }: { children: ReactNode }): ReactNode => (
  <Stack align="center" gap="xs" py="xl">
    <ThemeIcon variant="light" size="xl" radius="md">
      <Inbox size={22} aria-hidden />
    </ThemeIcon>
    <Text c="dimmed">{children}</Text>
  </Stack>
);

/** A table: a header of the named columns, then a row per entry (its key, then its cells); `empty`, if given, for none. */
export const Listing = ({
  columns,
  rows,
  empty,
}: {
  columns: readonly Column[];
  rows: readonly (readonly [string, ...ReactNode[]])[];
  empty?: string;
}): ReactNode =>
  rows.length === 0 && empty !== undefined ? (
    <Empty>{empty}</Empty>
  ) : (
    <Table.ScrollContainer minWidth={480}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th key={column}>{text('ui.column', { column })}</Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map(([key, ...cells]) => (
            <Table.Tr key={key}>
              {cells.map((cell, index) => (
                <Table.Td key={columns[index]}>{cell}</Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
