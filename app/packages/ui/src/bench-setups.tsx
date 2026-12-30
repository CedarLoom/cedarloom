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

/**
 * The setups a run compares, one table row each: today's first and fixed, the others with their model, effort, flow and
 * other settings. No setup is added twice.
 */
export const SetupRows = ({
  rows,
  today,
  models,
  efforts,
  flows,
  change,
}: Shared & {
  rows: readonly SetupRow[];
  today: BenchConfiguration | null;
  efforts: BenchToday['efforts'];
  change: (rows: SetupRow[]) => void;
}): ReactNode => {
  const [adding, setAdding] = useState(false);
  const nextId = Math.max(0, ...rows.map(({ id }) => id)) + 1;
  const todays = today === null ? null : setupText(today);
  const picked = new Set(rows.map(({ configuration }) => setupText(configuration)));
  // The setup of a model picked from the list: a plain run of it.
  const plain = (model: Model): BenchConfiguration => ({ ...model, variant: 'full' });
  const addToday = (configuration: BenchConfiguration): void =>
    change([{ id: nextId, today: true, configuration }, ...rows]);
  const toggle = (model: Model): void => {
    const configuration = plain(model);
    const key = setupText(configuration);
    if (picked.has(key)) change(rows.filter((row) => setupText(row.configuration) !== key));
    else if (today !== null && key === todays) addToday(today);
    else change([...rows, { id: nextId, today: false, configuration }]);
  };
  return (
    <Stack gap="md">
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
                update={(configuration) =>
                  change(rows.map((one) => (one.id === row.id ? { ...one, configuration } : one)))
                }
                remove={() => change(rows.filter(({ id }) => id !== row.id))}
              />
            ))}
          </Table.Tbody>
        </Table>
      </div>
      <Group gap="xs">
        <Button size="xs" variant="default" onClick={() => setAdding(true)}>
          {text('ui.bench.setup.add')}
        </Button>
        <Button
          size="xs"
          variant="default"
          disabled={todays === null || picked.has(todays) || rows.some((row) => row.today)}
          onClick={() => today !== null && addToday(today)}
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
        toggle={toggle}
      />
    </Stack>
  );
};
