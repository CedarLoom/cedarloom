import './chart-numbers.css';
import { Table } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A chart's numbers as a table, folded under it: the first cell of each row names it. */
export const ChartNumbers = ({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: readonly string[];
  rows: readonly (readonly string[])[];
}): ReactNode => (
  <details className="chart-numbers">
    <summary>{text('ui.chart.numbers')}</summary>
    <Table aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          {columns.map((column, at) => (
            <Table.Th key={at}>{column}</Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map(([name, ...values], at) => (
          <Table.Tr key={at}>
            <Table.Th scope="row">{name}</Table.Th>
            {values.map((value, column) => (
              <Table.Td key={column}>{value}</Table.Td>
            ))}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  </details>
);
