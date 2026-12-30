import { Button, Paper, Stack, Table, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ChartFrame } from './chart-frame.tsx';
import { chartColor } from './chart-color.ts';
import { ChartLines } from './chart-line.tsx';
import { ticks } from './chart-ticks.ts';
import { Empty, None } from './listing.tsx';
import { ExtensionActions, ExtensionColumnAction, ExtensionRowActions } from './extension-actions.tsx';
import { cardActions, ExtensionCards } from './extension-cards.tsx';
import { dataOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { numberText } from './task-format.ts';
import { Tiles } from './tiles.tsx';

type Drawn = components['schemas']['ExtensionViewData'];
type Of<K extends Drawn['kind']> = Extract<Drawn, { kind: K }>['data'];
type Cell = Of<'table'>['rows'][number][number];
type Action = components['schemas']['ExtensionList'][number]['actions'][number];

// A cell as text; the extension's text stays text, a yes or no stays a word.
const CellText = ({ cell }: { cell: Cell }): ReactNode => {
  if (cell === null) return <None />;
  if (typeof cell === 'boolean') return text('ui.extension.yes-no', { value: String(cell) });
  return typeof cell === 'number' ? numberText(cell) : cell;
};

// The row actions a table draws on each row, given the row, and the key of a row: its cells in the columns the actions
// name, so an open confirmation stays with its row when the data comes back in another order.
type RowActions = { draw: (row: readonly Cell[]) => ReactNode; key: (row: readonly Cell[]) => string } | null;

// A row's cells, each aligned as its column, and its row actions after them.
const Row = ({
  row,
  columns,
  align,
  actions,
}: {
  row: readonly Cell[];
  columns: readonly string[];
  align: (at: number) => { ta?: 'right' };
  actions: RowActions;
}): ReactNode => (
  <Table.Tr role="row">
    {row.map((cell, at) => (
      <Table.Td key={at} role="cell" data-label={columns[at]} data-name={at === 0 || undefined} {...align(at)}>
        <CellText cell={cell} />
      </Table.Td>
    ))}
    {actions && (
      <Table.Td role="cell" data-label={text('ui.extension.actions')}>
        {actions.draw(row)}
      </Table.Td>
    )}
  </Table.Tr>
);

// Rows under their columns, with a column of row actions where the view has any; a column of numbers aligns right.
const ExtensionTable = ({
  data: { columns, rows },
  actions,
}: {
  data: Of<'table'>;
  actions: RowActions;
}): ReactNode => {
  const numeric = columns.map((_, at) => rows.every((row) => row[at] === null || typeof row[at] === 'number'));
  const align = (at: number) => (numeric[at] === true ? { ta: 'right' as const } : {});
  if (rows.length === 0) return <Empty>{text('ui.extension.empty')}</Empty>;
  // A repeated key gets its occurrence after it: React keys must differ, whatever cells the extension prints.
  const seen = new Map<string, number>();
  const keyOf = (row: readonly Cell[], index: number): string | number => {
    if (!actions) return index;
    const key = actions.key(row);
    const before = seen.get(key) ?? 0;
    seen.set(key, before + 1);
    return before === 0 ? key : `${key}#${before}`;
  };
  return (
    // In a narrow box a row becomes lines, as in every list of the app.
    <Table.ScrollContainer className="listing-scroll" minWidth={0}>
      <Table role="table" className="listing" style={{ fontVariantNumeric: 'tabular-nums' }}>
        <Table.Thead role="rowgroup">
          <Table.Tr role="row">
            {columns.map((column, at) => (
              <Table.Th key={at} role="columnheader" {...align(at)}>
                {column}
              </Table.Th>
            ))}
            {actions && <Table.Th role="columnheader">{text('ui.extension.actions')}</Table.Th>}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody role="rowgroup">
          {rows.map((row, index) => (
            <Row key={keyOf(row, index)} row={row} columns={columns} align={align} actions={actions} />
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
      numbers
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
      marks={(place) => (
        <ChartLines
          place={place}
          lines={series.map(({ values }, index) => ({ values, color: chartColor(index) }))}
          format={numberText}
        />
      )}
    />
  );
};

/**
 * A view's data drawn by its kind with the app's own components, with row actions on a table's rows where it has any and
 * a card's action buttons drawn by `action`.
 */
const Drawing = ({
  name,
  drawn,
  actions,
  action,
}: {
  name: string;
  drawn: Drawn;
  actions: RowActions;
  action: (name: string, label: string) => ReactNode;
}): ReactNode => {
  if (drawn.kind === 'table') return <ExtensionTable data={drawn.data} actions={actions} />;
  if (drawn.kind === 'list') return <ExtensionList data={drawn.data} />;
  if (drawn.kind === 'cards') return <ExtensionCards data={drawn.data} action={action} />;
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

// The button of a view action a card names, which asks in the side column; it is off, the same size, while the extension list is not
// read, and with why where the view declares no action of that name.
const CardAction = ({
  client,
  id,
  refresh,
  declared,
  name,
  label,
}: {
  client: Api;
  id: string;
  refresh: readonly unknown[];
  declared: readonly Action[] | undefined;
  name: string;
  label: string;
}): ReactNode => {
  const found = declared?.find((one) => one.name === name && one.row === undefined);
  return found ? (
    <ExtensionColumnAction client={client} id={id} refresh={refresh} action={found} label={label} />
  ) : (
    <Button
      variant="default"
      size="xs"
      disabled
      title={declared === undefined ? undefined : text('ui.extension.no-action', { action: name })}
    >
      {label}
    </Button>
  );
};

// The actions the view declares, undefined while the extension list is not read: those its rows take, and the others, but
// for those a card of it names.
const useViewActions = (client: Api, id: string, view: string, drawn: Drawn) => {
  const listed = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered);
  const read = listed
    ? (listed.find((one) => one.id === id)?.actions.filter((action) => action.view === view) ?? [])
    : undefined;
  const declared = read ?? [];
  const onCards = drawn.kind === 'cards' ? cardActions(drawn.data) : new Set<string>();
  return {
    read,
    actions: declared.filter((action) => action.row === undefined && !onCards.has(action.name)),
    onRows: declared.filter((action) => action.row !== undefined),
  };
};

/** A view's drawing with the actions that target it: its row actions on each row of a table, the others below it. */
export const ViewWithActions = ({
  client,
  id,
  view,
  drawn,
}: {
  client: Api;
  id: string;
  view: string;
  drawn: Drawn;
}) => {
  const { read, actions, onRows } = useViewActions(client, id, view, drawn);
  const refresh = ['extensions', id, view];
  return (
    <>
      <Drawing
        name={view}
        drawn={drawn}
        action={(name, label) => (
          <CardAction client={client} id={id} refresh={refresh} declared={read} name={name} label={label} />
        )}
        actions={
          onRows.length > 0 && drawn.kind === 'table'
            ? {
                draw: (row) => (
                  <ExtensionRowActions
                    client={client}
                    id={id}
                    refresh={refresh}
                    actions={onRows}
                    columns={drawn.data.columns}
                    row={row}
                  />
                ),
                key: (row) =>
                  JSON.stringify(
                    [...new Set(onRows.map((action) => action.row))].map(
                      (column) => row[drawn.data.columns.indexOf(column ?? '')] ?? null,
                    ),
                  ),
              }
            : null
        }
      />
      <ExtensionActions client={client} id={id} refresh={refresh} actions={actions} />
    </>
  );
};

/**
 * The view `view` of the extension `id`: the data its command printed, drawn by the view's kind, and the actions it declares
 * for the view, a row action on each row of a table. The app runs no code of the extension; a refusal of its data shows alone.
 */
export const ExtensionView = ({ client, id, view }: { client: Api; id: string; view: string }): ReactNode => (
  <Load
    queryKey={['extensions', id, view]}
    request={() => client.GET('/api/extensions/{id}/views/{view}', { params: { path: { id, view } } })}
  >
    {(drawn) => (
      <Stack gap="md">
        <Text c="dimmed">{text('ui.extension.from', { id })}</Text>
        <ViewWithActions client={client} id={id} view={view} drawn={drawn} />
      </Stack>
    )}
  </Load>
);
