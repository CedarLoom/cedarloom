import './listing.css';
import './chart-numbers.css';
import { Table } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A chart's numbers as a table, folded under it: the first cell of each row names it. In a narrow box a row becomes lines, as in every list. */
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
    <div className="listing-scroll">
      {/* More than five value columns beside the name fit no page side by side. */}
      <Table role="table" className="listing" aria-label={label} data-many={columns.length > 6 || undefined}>
        <Table.Thead role="rowgroup">
          <Table.Tr role="row">
            {columns.map((column, at) => (
              <Table.Th key={at} role="columnheader">
                {column}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody role="rowgroup">
          {rows.map(([name, ...values], at) => (
            <Table.Tr key={at} role="row">
              <Table.Th scope="row" role="rowheader">
                {name}
              </Table.Th>
              {values.map((value, column) => (
                <Table.Td key={column} role="cell" data-label={columns[column + 1]}>
                  {value}
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </div>
  </details>
);
