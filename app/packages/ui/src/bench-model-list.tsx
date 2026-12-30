import './bench.css';
import { AGENT_NAMES, type BenchToday, takesEffort } from '@cedarloom/core';
import { Button, Group, Modal, Stack, Text, Title } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { type Model, ModelFields, type Models } from './bench-other-settings.tsx';
import { text } from './message.ts';

const AGENTS: ReadonlyMap<string, string> = new Map(Object.entries(AGENT_NAMES));

type Picking = { picked: (model: Model) => boolean; toggle: (model: Model) => void };

// One tap adds the model at an effort as a setup, a second takes it out.
const Pick = ({ model, label, picked, toggle }: Picking & { model: Model; label: string }): ReactNode => {
  const on = picked(model);
  return (
    <Button size="xs" variant={on ? 'filled' : 'default'} aria-pressed={on} onClick={() => toggle(model)}>
      {label}
    </Button>
  );
};

// The known models of an agent, each with the efforts it takes; one whose name holds its effort is a button itself.
const AgentModels = ({
  agent,
  models,
  efforts,
  ...picking
}: Picking & { agent: string; models: readonly string[]; efforts: readonly string[] }): ReactNode => {
  const name = AGENTS.get(agent) ?? agent;
  return (
    <Stack gap="xs" role="group" aria-label={name}>
      <Title order={3} size="h5">
        {name}
      </Title>
      {models.map((model) =>
        efforts.length === 0 ? (
          <Group key={model}>
            <Pick {...picking} model={{ agent, model }} label={model} />
          </Group>
        ) : (
          <Group key={model} gap="xs" role="group" aria-label={model}>
            <Text size="sm" w="100%">
              {model}
            </Text>
            {efforts.map((effort) => (
              <Pick {...picking} key={effort} model={{ agent, model, effort }} label={effort} />
            ))}
          </Group>
        ),
      )}
    </Stack>
  );
};

// A model the list does not know, typed.
const TypedModel = ({ models, picked, toggle }: Picking & { models: Models }): ReactNode => {
  const [model, setModel] = useState<Model>(() => {
    const agent = models[0]?.agent ?? 'claude';
    return { agent, model: '', ...(takesEffort(agent) ? { effort: 'medium' } : {}) };
  });
  const name = text('ui.bench.setup.another');
  return (
    <Stack gap="xs" role="group" aria-label={name}>
      <Title order={3} size="h5">
        {name}
      </Title>
      <Group gap="xs" align="flex-end">
        <ModelFields id="bench-typed" model={model} models={models} change={setModel} />
        <Button
          size="xs"
          variant="default"
          disabled={model.model === '' || picked(model)}
          onClick={() => toggle(model)}
        >
          {text('ui.bench.setup.add-typed')}
        </Button>
      </Group>
    </Stack>
  );
};

/** The known models by agent, to pick setups from, several in a row; another model is typed at its end. */
export const ModelList = ({
  opened,
  close,
  models,
  efforts,
  ...picking
}: Picking & {
  opened: boolean;
  close: () => void;
  models: Models;
  efforts: BenchToday['efforts'];
}): ReactNode => (
  <Modal
    opened={opened}
    onClose={close}
    size="lg"
    title={text('ui.bench.setup.add')}
    closeButtonProps={{ 'aria-label': text('ui.bench.setup.close') }}
  >
    <Stack className="bench-models">
      {[...Map.groupBy(models, ({ agent }) => agent)].map(([agent, own]) => (
        <AgentModels
          {...picking}
          key={agent}
          agent={agent}
          models={[...new Set(own.map((one) => one.model))]}
          efforts={efforts[agent] ?? []}
        />
      ))}
      <TypedModel {...picking} models={models} />
    </Stack>
  </Modal>
);
