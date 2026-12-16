import { Paper, Stack, Table, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ChartFrame } from './chart-frame.tsx';
import { chartColor } from './chart-color.ts';
import { ChartLine } from './chart-line.tsx';
import { ticks } from './chart-ticks.ts';
import { Empty, None } from './listing.tsx';
import { ExtensionActions } from './extension-actions.tsx';
import { dataOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { numberText } from './task-format.ts';
import { Tiles } from './tiles.tsx';

type Drawn = components['schemas']['ExtensionViewData'];
type Of<K extends Drawn['kind']> = Extract<Drawn, { kind: K }>['data'];
type Cell = Of<'table'>['rows'][number][number];

// A cell as text; the extension's text stays text, a yes or no stays a word.
const CellText = ({ cell }: { cell: Cell }): ReactNode => {
  if (cell === null) return <None />;
  if (typeof cell === 'boolean') return text('ui.extension.yes-no', { value: String(cell) });
  return typeof cell === 'number' ? numberText(cell) : cell;
};

// A row's cells, each aligned as its column.
const Row = ({ row, align }: { row: readonly Cell[]; align: (at: number) => { ta?: 'right' } }): ReactNode => (
  <Table.Tr>
    {row.map((cell, at) => (
      <Table.Td key={at} {...align(at)}>
        <CellText cell={cell} />
      </Table.Td>
    ))}
  </Table.Tr>
);

// Rows under their columns; a column of numbers aligns right.
const ExtensionTable = ({ data: { columns, rows } }: { data: Of<'table'> }): ReactNode => {
  const numeric = columns.map((_, at) => rows.every((row) => row[at] === null || typeof row[at] === 'number'));
  const align = (at: number) => (numeric[at] === true ? { ta: 'right' as const } : {});
  if (rows.length === 0) return <Empty>{text('ui.extension.empty')}</Empty>;
  return (
    <Table.ScrollContainer minWidth={480}>
      <Table style={{ fontVariantNumeric: 'tabular-nums' }}>
        <Table.Thead>
          <Table.Tr>
            {columns.map((column, at) => (
              <Table.Th key={at} {...align(at)}>
                {column}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row, index) => (
            <Row key={index} row={row} align={align} />
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
};

// Each item on its own line, its detail under it.
const ExtensionList = ({ data: { items } }: { data: Of<'list'> }): ReactNode =>
  items.length === 0 ? (
    <Empty>{text('ui.extension.empty')}</Empty>
  ) : (
    <Paper withBorder radius="md">
      <Stack component="ul" gap={0} m={0} p={0} style={{ listStyle: 'none' }}>
        {items.map(({ label, detail }, index) => (
          <Stack
            component="li"
            key={index}
            gap={2}
            px="md"
            py="sm"
            style={index > 0 ? { borderTop: '1px solid var(--cl-line)' } : undefined}
          >
            <Text fw={500}>{label}</Text>
            {detail !== undefined && (
              <Text size="sm" c="dimmed">
                {detail}
              </Text>
            )}
          </Stack>
        ))}
      </Stack>
    </Paper>
  );

// A line per series over the labels, from 0.
const ExtensionChart = ({ name, data: { labels, series } }: { name: string; data: Of<'chart'> }): ReactNode => {
  const keys = series.map((one, index) => ({ name: one.name, color: chartColor(index) }));
  const top = Math.max(0, ...series.flatMap(({ values }) => values.map((value) => value ?? 0)));
  return (
    <ChartFrame
      label={name}
      legend={keys}
      x={{ bands: labels }}
      y={{ ticks: ticks(top), text: numberText }}
      tips={labels.map((label, index) => ({
        title: label,
        x: index,
        y: Math.max(0, ...series.map(({ values }) => values[index] ?? 0)),
        values: series.map((one, place) => ({
          name: one.name,
          color: chartColor(place),
          value: numberText(one.values[index] ?? null),
        })),
      }))}
      marks={(place) =>
        series.map(({ values }, index) => (
          <ChartLine key={index} place={place} values={values} color={chartColor(index)} format={numberText} />
        ))
      }
    />
  );
};

// The view's data drawn by its kind with the app's own components.
const Drawing = ({ name, drawn }: { name: string; drawn: Drawn }): ReactNode => {
  if (drawn.kind === 'table') return <ExtensionTable data={drawn.data} />;
  if (drawn.kind === 'list') return <ExtensionList data={drawn.data} />;
  if (drawn.kind === 'stat')
    return (
      <Tiles
        tiles={drawn.data.stats.map(({ label: tile, value, ...rest }) => ({
          name: tile,
          value: typeof value === 'number' ? numberText(value) : value,
          ...rest,
        }))}
      />
    );
  return <ExtensionChart name={name} data={drawn.data} />;
};

/**
 * The view `view` of the extension `id`: the data its command printed, drawn by the view's kind, and the actions it declares
 * for the view. The app runs no code of the extension; a refusal of its data shows alone.
 */
export const ExtensionView = ({ client, id, view }: { client: Api; id: string; view: string }): ReactNode => {
  const listed = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered);
  const actions = listed?.find((one) => one.id === id)?.actions.filter((action) => action.view === view) ?? [];
  return (
    <Load
      queryKey={['extensions', id, view]}
      request={() => client.GET('/api/extensions/{id}/views/{view}', { params: { path: { id, view } } })}
    >
      {(drawn) => (
        <Stack gap="md">
          <Text c="dimmed">{text('ui.extension.from', { id })}</Text>
          <Drawing name={view} drawn={drawn} />
          <ExtensionActions client={client} id={id} view={view} actions={actions} />
        </Stack>
      )}
    </Load>
  );
};
