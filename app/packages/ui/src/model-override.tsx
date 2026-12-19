import { Button, Group, Popover, Select, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { dataOf, Failed, type Received, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

type Overrides = components['schemas']['ModelOverrides'];
type Override = Overrides['overrides'][string];

// Overrides change only by the owner's hand, here or in a terminal.
const REFRESH_MS = 60_000;

/** The owner's model overrides by task, shared by every Model control. */
export const useModelOverrides = (client: Api): Overrides | null =>
  dataOf(useAnswer(['models'], () => client.GET('/api/models'), REFRESH_MS).answered);

// The stored override of issue, ignoring case as the watcher matches it.
const overrideOf = (overrides: Overrides | null, issue: string): Override | undefined =>
  Object.entries(overrides?.overrides ?? {}).find(([key]) => key.toLowerCase() === issue.toLowerCase())?.[1];

// A choice text, model:[<step>:]<grade> or effort:[<step>:]<effort>, as its kind, scope and value.
const partsOf = (choice: string): { kind: string; scope: string; value: string } => {
  const [kind = '', ...rest] = choice.split(':');
  return rest.length === 2
    ? { kind, scope: rest[0] ?? '', value: rest[1] ?? '' }
    : { kind, scope: 'task', value: rest[0] ?? '' };
};
const optionsOf = (choices: readonly string[], kind: 'model' | 'effort') =>
  choices
    .filter((choice) => partsOf(choice).kind === kind)
    .map((choice) => ({ value: choice, label: text('ui.model.choice', partsOf(choice)) }));

/** The override line: the stored texts and where they were set, or the risk class's models; one line either way. */
const OverrideLine = ({ override }: { override: Override | undefined }): ReactNode => (
  <Text size="sm" c="dimmed">
    {override === undefined
      ? text('ui.model.class')
      : text('ui.model.current', { texts: override.texts.join(' '), from: override.from })}
  </Text>
);

// Sends texts as issue's override (none clears it); its answer replaces the cached overrides, and `done` runs after it.
const useModelSend = (client: Api, issue: string, done: () => void) => {
  const queries = useQueryClient();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const send = async (texts: string[]): Promise<void> => {
    setSending(true);
    setFailed(null);
    try {
      const { data, error, response } = await client.POST('/api/models', { body: { issue, texts } });
      if (data === undefined) return setFailed(refusalText(error));
      queries.setQueryData<Received<Overrides>>(['models'], { answer: { data, response }, kept: null });
      done();
    } catch (error) {
      setFailed(text('ui.unreachable'));
      throw error;
    } finally {
      setSending(false);
    }
  };
  return { sending, failed, send: (texts: string[]) => void send(texts) };
};

// A list of one kind of choice, which asks for the choices when it first opens.
const Picker = ({
  kind,
  issue,
  choices,
  value,
  set,
  open,
}: {
  kind: 'model' | 'effort';
  issue: string;
  choices: readonly string[] | null;
  value: string | null;
  set: (value: string | null) => void;
  open: () => void;
}): ReactNode => (
  <Select
    size="xs"
    w={180}
    clearable
    aria-label={text('ui.model.pick', { kind, issue })}
    placeholder={text('ui.model.placeholder', { kind })}
    nothingFoundMessage={choices === null ? text('ui.model.loading') : text('ui.model.none')}
    data={optionsOf(choices ?? [], kind)}
    value={value}
    onChange={set}
    onDropdownOpen={open}
  />
);

/**
 * A grade and an effort for issue, each of the task or one step, from the choices its risk class allows (`cedarloom model
 * choices`, read when a list first opens), set as the app's override or cleared.
 */
export const ModelForm = ({
  client,
  issue,
  override,
}: {
  client: Api;
  issue: string;
  override: Override | undefined;
}): ReactNode => {
  const [wanted, setWanted] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const read = useAnswer(
    ['model-choices', issue],
    wanted ? () => client.GET('/api/model-choices', { params: { query: { issue } } }) : null,
  );
  const choices = dataOf(read.answered)?.choices ?? (read.answered === null ? null : []);
  const { sending, failed, send } = useModelSend(client, issue, () => {
    setModel(null);
    setEffort(null);
  });
  const open = (): void => setWanted(true);
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="nowrap">
        <Picker kind="model" issue={issue} choices={choices} value={model} set={setModel} open={open} />
        <Picker kind="effort" issue={issue} choices={choices} value={effort} set={setEffort} open={open} />
        <Button
          size="compact-sm"
          loading={sending}
          disabled={model === null && effort === null}
          onClick={() => send([model, effort].filter((choice) => choice !== null))}
        >
          {text('ui.model.set')}
        </Button>
        <Button
          size="compact-sm"
          variant="default"
          disabled={sending || override === undefined}
          onClick={() => send([])}
        >
          {text('ui.model.clear')}
        </Button>
      </Group>
      <OverrideLine override={override} />
      {failed !== null && <Failed message={failed} focus={false} />}
    </Stack>
  );
};

/** The Model control of a task's page: its override and the form that changes it. */
export const ModelOverride = ({ client, issue }: { client: Api; issue: string }): ReactNode => (
  <ModelForm client={client} issue={issue} override={overrideOf(useModelOverrides(client), issue)} />
);

/** A queue row's Model control: the override's texts, or the class's models, opening the form over the table. */
export const ModelCell = ({
  client,
  issue,
  overrides,
}: {
  client: Api;
  issue: string;
  overrides: Overrides | null;
}): ReactNode => {
  const override = overrideOf(overrides, issue);
  return (
    <Popover position="bottom-end" withinPortal trapFocus>
      <Popover.Target>
        <Button size="compact-sm" variant="default" aria-label={text('ui.model.open', { issue })}>
          {override === undefined ? text('ui.model.default') : override.texts.join(' ')}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <ModelForm client={client} issue={issue} override={override} />
      </Popover.Dropdown>
    </Popover>
  );
};
