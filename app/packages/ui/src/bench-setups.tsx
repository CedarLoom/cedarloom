import './bench.css';
import type { BenchConfiguration, BenchToday } from '@cedarloom/core';
import { Button, Group, Modal, NativeSelect, Stack, Table, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { extrasText, modelText, setupText } from './bench-format.ts';
import { ModelList } from './bench-model-list.tsx';
import { type Model, type Models, OtherSettings } from './bench-other-settings.tsx';
import { text } from './message.ts';

/** A setup of the run to start; today's own is fixed, as the others are compared with it. */
export type SetupRow = { id: number; today: boolean; configuration: BenchConfiguration };

type Shared = { models: Models; flows: readonly string[] };

// The flow a setup runs; one it names stays among those to pick.
const FlowSelect = ({
  configuration: { flow = '', variant },
  flows,
  disabled,
  change,
}: {
  configuration: BenchConfiguration;
  flows: readonly string[];
  disabled: boolean;
  change: (flow: string | undefined) => void;
}): ReactNode => (
  <NativeSelect
    aria-label={text('ui.bench.setup.flow')}
    size="xs"
    // Only the full plugin runs a flow.
    disabled={disabled || variant !== 'full'}
    value={flow}
    data={[
      { value: '', label: text('ui.bench.setup.no-flow') },
      ...[...new Set([...flows, flow])].filter((one) => one !== '').map((one) => ({ value: one, label: one })),
    ]}
    onChange={({ currentTarget: { value } }) => change(value === '' ? undefined : value)}
  />
);

// The settings beside the model and the flow, behind a button.
const OtherButton = ({
  name,
  disabled,
  ...editing
}: {
  name: string;
  disabled: boolean;
  configuration: BenchConfiguration;
  models: Models;
  update: (configuration: BenchConfiguration) => void;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const { update, ...shown } = editing;
  return (
    <>
      <Button size="xs" variant="default" disabled={disabled} onClick={() => setOpen(true)}>
        {text('ui.bench.setup.other')}
      </Button>
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        size="lg"
        title={`${text('ui.bench.setup.other')}: ${name}`}
        closeButtonProps={{ 'aria-label': text('ui.feature.cancel') }}
      >
        <OtherSettings
          {...shown}
          save={(next) => {
            update(next);
            setOpen(false);
          }}
          close={() => setOpen(false)}
        />
      </Modal>
    </>
  );
};

type SetupProps = Shared & {
  row: SetupRow;
  name: string;
  update: (configuration: BenchConfiguration) => void;
  remove: () => void;
};

// One setup: its model, then its name and what else differs in a line that keeps its height, then its effort and controls.
const Setup = ({ row, name, models, flows, update, remove }: SetupProps): ReactNode => {
  const { today, configuration } = row;
  const { agent, model, effort } = configuration;
  const extras = extrasText({ ...configuration, flow: undefined });
  return (
    <Table.Tr aria-label={name}>
      <Table.Th scope="row">
        <Text size="sm" fw={600}>
          {modelText({ agent, model })}
        </Text>
        <Text size="sm" c="dimmed" truncate title={extras}>
          {[name, extras].filter(Boolean).join(', ')}
        </Text>
      </Table.Th>
      <Table.Td data-label={text('ui.agents.effort')}>{effort ?? text('ui.settings.none')}</Table.Td>
      <Table.Td data-label={text('ui.bench.setup.flow')}>
        <FlowSelect
          configuration={configuration}
          flows={flows}
          disabled={today}
          change={(flow) => update({ ...configuration, flow })}
        />
      </Table.Td>
      <Table.Td>
        <Group gap="xs" justify="flex-end">
          <OtherButton name={name} disabled={today} configuration={configuration} models={models} update={update} />
          <Button
            size="xs"
            variant="default"
            aria-label={`${text('ui.agents.remove-agent')}: ${name}`}
            onClick={remove}
          >
            {text('ui.agents.remove-agent')}
          </Button>
        </Group>
      </Table.Td>
    </Table.Tr>
  );
};

// The setup of a model picked from the list: a plain run of it.
const plain = (model: Model): BenchConfiguration => ({ ...model, variant: 'full' });

const nextId = (rows: readonly SetupRow[]): number => Math.max(0, ...rows.map(({ id }) => id)) + 1;

const withToday = (rows: readonly SetupRow[], configuration: BenchConfiguration): SetupRow[] => [
  { id: nextId(rows), today: true, configuration },
  ...rows,
];

// The rows with the model's setup taken out, or added where none is: as today's own where it is that.
const toggled = (rows: readonly SetupRow[], today: BenchConfiguration | null, model: Model): SetupRow[] => {
  const configuration = plain(model);
  const key = setupText(configuration);
  const others = rows.filter((row) => setupText(row.configuration) !== key);
  if (others.length < rows.length) return others;
  if (today !== null && key === setupText(today)) return withToday(rows, today);
  return [...rows, { id: nextId(rows), today: false, configuration }];
};

type TableProps = Shared & { rows: readonly SetupRow[]; change: (rows: SetupRow[]) => void };

const SetupTable = ({ rows, models, flows, change }: TableProps): ReactNode => (
  <div className="bench-setups">
    <Table verticalSpacing="xs">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{text('ui.agents.model')}</Table.Th>
          <Table.Th w={80}>{text('ui.agents.effort')}</Table.Th>
          <Table.Th w="30%">{text('ui.bench.setup.flow')}</Table.Th>
          <Table.Td w="17rem" />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((row, index) => (
          <Setup
            key={row.id}
            row={row}
            name={row.today ? text('ui.bench.setup.today') : text('ui.bench.setup.number', { number: index + 1 })}
            models={models}
            flows={flows}
            update={(configuration) => change(rows.map((one) => (one.id === row.id ? { ...one, configuration } : one)))}
            remove={() => change(rows.filter(({ id }) => id !== row.id))}
          />
        ))}
      </Table.Tbody>
    </Table>
  </div>
);

/**
 * The setups a run compares, one table row each: today's first and fixed, the others with their model, effort, flow and
 * other settings. No setup is added twice.
 */
export const SetupRows = ({
  today,
  efforts,
  ...shown
}: TableProps & { today: BenchConfiguration | null; efforts: BenchToday['efforts'] }): ReactNode => {
  const { rows, models, change } = shown;
  const [adding, setAdding] = useState(false);
  const picked = new Set(rows.map(({ configuration }) => setupText(configuration)));
  return (
    <Stack gap="md">
      <SetupTable {...shown} />
      <Group gap="xs">
        <Button size="xs" variant="default" onClick={() => setAdding(true)}>
          {text('ui.bench.setup.add')}
        </Button>
        <Button
          size="xs"
          variant="default"
          disabled={today === null || picked.has(setupText(today)) || rows.some((row) => row.today)}
          onClick={() => today !== null && change(withToday(rows, today))}
        >
          {text('ui.bench.setup.add-today')}
        </Button>
      </Group>
      <ModelList
        opened={adding}
        close={() => setAdding(false)}
        models={models}
        efforts={efforts}
        picked={(model) => picked.has(setupText(plain(model)))}
        toggle={(model) => change(toggled(rows, today, model))}
      />
    </Stack>
  );
};
