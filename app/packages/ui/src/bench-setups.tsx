import './bench.css';
import type { BenchConfiguration } from '@cedarloom/core';
import { Button, Group, Modal, NativeSelect, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { extrasText } from './bench-format.ts';
import { ModelFields, type Models, OtherSettings } from './bench-other-settings.tsx';
import { text } from './message.ts';

/** A setup of the run to start; today's own is fixed, as the others are compared with it. */
export type SetupRow = { id: number; today: boolean; configuration: BenchConfiguration };

type Shared = { models: Models; flows: readonly string[]; change: (rows: SetupRow[]) => void };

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
    label={text('ui.bench.setup.flow')}
    size="xs"
    w={220}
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

type SetupProps = Omit<Shared, 'change'> & {
  row: SetupRow;
  name: string;
  update: (configuration: BenchConfiguration) => void;
  remove: () => void;
};

// One setup: its name and what else differs in a line that keeps its height, then its fields.
const Setup = ({ row, name, models, flows, update, remove }: SetupProps): ReactNode => {
  const { id, today, configuration } = row;
  const extras = extrasText({ ...configuration, flow: undefined });
  return (
    <Stack gap={4} className="bench-setup" role="group" aria-label={name}>
      <Text size="sm" truncate title={extras}>
        <Text span inherit fw={600}>
          {name}
        </Text>{' '}
        <Text span inherit c="dimmed">
          {extras}
        </Text>
      </Text>
      <Group gap="xs" align="flex-end">
        <ModelFields
          id={`bench-setup-${String(id)}`}
          model={configuration}
          models={models}
          disabled={today}
          change={({ agent, model, effort }) => update({ ...configuration, agent, model, effort })}
        />
        <FlowSelect
          configuration={configuration}
          flows={flows}
          disabled={today}
          change={(flow) => update({ ...configuration, flow })}
        />
        <OtherButton name={name} disabled={today} configuration={configuration} models={models} update={update} />
        <Button size="xs" variant="default" aria-label={`${text('ui.agents.remove-agent')}: ${name}`} onClick={remove}>
          {text('ui.agents.remove-agent')}
        </Button>
      </Group>
    </Stack>
  );
};

/** The setups a run compares, one row each: today's first and fixed, the others with their agent, model, effort, flow and other settings. */
export const SetupRows = ({
  rows,
  today,
  models,
  flows,
  change,
}: Shared & { rows: readonly SetupRow[]; today: BenchConfiguration | null }): ReactNode => {
  const nextId = Math.max(0, ...rows.map(({ id }) => id)) + 1;
  const first = models[0];
  const added = rows.at(-1)?.configuration ?? (first === undefined ? null : { ...first, variant: 'full' });
  return (
    <Stack gap="md">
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
      <Group gap="xs">
        <Button
          size="xs"
          variant="default"
          disabled={added === null}
          onClick={() => added !== null && change([...rows, { id: nextId, today: false, configuration: added }])}
        >
          {text('ui.bench.setup.add')}
        </Button>
        <Button
          size="xs"
          variant="default"
          disabled={today === null || rows.some((row) => row.today)}
          onClick={() => today !== null && change([{ id: nextId, today: true, configuration: today }, ...rows])}
        >
          {text('ui.bench.setup.add-today')}
        </Button>
      </Group>
    </Stack>
  );
};
