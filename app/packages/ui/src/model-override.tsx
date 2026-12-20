import { Button, Group, Popover, Select, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { dataOf, Failed, failureOf, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

type Overrides = components['schemas']['ModelOverrides'];
type Override = Overrides['overrides'][string];

// Overrides change only by the owner's hand, here or in a terminal.
const REFRESH_MS = 60_000;

/** The overrides as read: null with no failure while the read runs; failure where it failed. */
export interface OverridesRead {
  overrides: Overrides | null;
  failure: string | null;
}

/** The owner's model overrides by task, shared by every Model control. */
export const useModelOverrides = (client: Api): OverridesRead => {
  const { answered } = useAnswer(['models'], () => client.GET('/api/models'), REFRESH_MS);
  return { overrides: dataOf(answered), failure: failureOf(answered) };
};

// The stored override of issue, ignoring case as the watcher matches it; null while the overrides are not read.
const overrideOf = ({ overrides }: OverridesRead, issue: string): Override | undefined | null =>
  overrides === null
    ? null
    : Object.entries(overrides.overrides).find(([key]) => key.toLowerCase() === issue.toLowerCase())?.[1];

// A choice text, model:[<step>:]<grade> or effort:[<step>:]<effort>, as its kind, scope and value.
const partsOf = (choice: string): { kind: string; scope: string; value: string } => {
  const [kind = '', ...rest] = choice.split(':');
  return rest.length === 2
    ? { kind, scope: rest[0] ?? '', value: rest[1] ?? '' }
    : { kind, scope: 'task', value: rest[0] ?? '' };
};
const optionsOf = (choices: readonly string[], kind: 'model' | 'effort') =>
  choices
    .filter((choice) => partsOf(choice).kind.toLowerCase() === kind)
    .map((choice) => ({ value: choice, label: text('ui.model.choice', partsOf(choice)) }));

// What the override line says: the stored texts and where they were set, the risk class's models, or that the read runs.
const lineOf = (override: Override | undefined | null): string => {
  if (override === null) return text('ui.model.reading');
  return override === undefined
    ? text('ui.model.class')
    : text('ui.model.current', { texts: override.texts.join(' '), from: override.from });
};

/** The override line, one line in every state, or why the overrides were not read. */
const OverrideLine = ({ read, override }: { read: OverridesRead; override: Override | undefined | null }): ReactNode =>
  read.failure === null ? (
    <Text size="sm" c="dimmed">
      {lineOf(override)}
    </Text>
  ) : (
    <Failed message={read.failure} focus={false} />
  );

// Sends texts as issue's override (none clears it); the overrides are read again after it.
const useModelSend = (client: Api, issue: string) => {
  const queries = useQueryClient();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const send = async (texts: string[]): Promise<void> => {
    setSending(true);
    setFailed(null);
    try {
      const { data, error } = await client.POST('/api/models', { body: { issue, texts } });
      if (data === undefined) return setFailed(refusalText(error));
      // A read that started before the edit would answer with the overrides before it: it is cancelled and read again.
      await queries.invalidateQueries({ queryKey: ['models'] });
    } catch (error) {
      setFailed(text('ui.unreachable'));
      throw error;
    } finally {
      setSending(false);
    }
  };
  return { sending, failed, send: (texts: string[]) => void send(texts) };
};

// What an empty list says: that the choices are read, why they were not, or that the class allows none.
const emptyOf = (choices: readonly string[] | string | null): string => {
  if (choices === null) return text('ui.model.loading');
  return typeof choices === 'string' ? choices : text('ui.model.none');
};

// The choices once read, else none.
const readOf = (choices: readonly string[] | string | null): readonly string[] | null =>
  typeof choices === 'object' ? choices : null;

// What a list offers: the choices once read, else the stored value alone, so it shows while they load.
const offeredOf = (choices: readonly string[] | string | null, value: string | null): readonly string[] =>
  readOf(choices) ?? (value === null ? [] : [value]);

// Whether a chosen text is allowed: any until the choices are read, then only a listed one. A stored text the risk class
// no longer allows is refused, so Set waits for a replacement.
const allows = (choices: readonly string[] | string | null, choice: string | null): boolean =>
  choice === null || (readOf(choices)?.includes(choice) ?? true);

// Whether Set has something to send: a choice, each allowed.
const settable = (choices: readonly string[] | string | null, model: string | null, effort: string | null): boolean =>
  (model !== null || effort !== null) && allows(choices, model) && allows(choices, effort);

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
  choices: readonly string[] | string | null;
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
    nothingFoundMessage={emptyOf(choices)}
    data={optionsOf(offeredOf(choices, value), kind)}
    // Inside a popover, a list in a portal would close it on a click.
    comboboxProps={{ withinPortal: false }}
    value={value}
    onChange={set}
    onDropdownOpen={open}
  />
);

// The stored texts of a kind: the first is what the form starts from, the others it keeps.
const storedOf = (override: Override | undefined | null, kind: 'model' | 'effort'): string[] =>
  override?.texts.filter((choice) => partsOf(choice).kind.toLowerCase() === kind) ?? [];

// The texts to send: the form's choices, and the stored texts of other scopes that it does not edit.
const textsOf = (chosen: (string | null)[], stored: string[]): string[] => {
  const picked = chosen.filter((choice) => choice !== null);
  const taken = new Set(
    picked.map((choice) => `${partsOf(choice).kind.toLowerCase()}:${partsOf(choice).scope.toLowerCase()}`),
  );
  return [
    ...picked,
    ...stored.filter(
      (choice) => !taken.has(`${partsOf(choice).kind.toLowerCase()}:${partsOf(choice).scope.toLowerCase()}`),
    ),
  ];
};

/**
 * A grade and an effort for issue, each of the task or one step, from the choices its risk class allows (`cedarloom model
 * choices`, read when a list first opens), set as the app's override, which replaces the stored one, or cleared.
 */
const ModelForm = ({ client, issue, read }: { client: Api; issue: string; read: OverridesRead }): ReactNode => {
  const override = overrideOf(read, issue);
  const [wanted, setWanted] = useState(false);
  const [model, setModel] = useState<string | null>(storedOf(override, 'model')[0] ?? null);
  const [effort, setEffort] = useState<string | null>(storedOf(override, 'effort')[0] ?? null);
  const listed = useAnswer(
    ['model-choices', issue],
    wanted ? () => client.GET('/api/model-choices', { params: { query: { issue } } }) : null,
  );
  const choices = dataOf(listed.answered)?.choices ?? failureOf(listed.answered);
  const kept = [...storedOf(override, 'model').slice(1), ...storedOf(override, 'effort').slice(1)];
  const { sending, failed, send } = useModelSend(client, issue);
  const open = (): void => setWanted(true);
  return (
    <Stack gap={4}>
      <Group gap="xs">
        <Picker kind="model" issue={issue} choices={choices} value={model} set={setModel} open={open} />
        <Picker kind="effort" issue={issue} choices={choices} value={effort} set={setEffort} open={open} />
        <Button
          size="compact-sm"
          loading={sending}
          disabled={!settable(choices, model, effort)}
          onClick={() => send(textsOf([model, effort], kept))}
        >
          {text('ui.model.set')}
        </Button>
        <Button
          size="compact-sm"
          variant="default"
          disabled={sending || override === undefined || override === null}
          onClick={() => send([])}
        >
          {text('ui.model.clear')}
        </Button>
      </Group>
      <OverrideLine read={read} override={override} />
      {failed !== null && <Failed message={failed} focus={false} />}
    </Stack>
  );
};

/** The Model control of a task's page: its override and the form that changes it, which starts from the override once read. */
export const ModelOverride = ({ client, issue }: { client: Api; issue: string }): ReactNode => {
  const read = useModelOverrides(client);
  const override = overrideOf(read, issue);
  if (override === null) return <OverrideLine read={read} override={override} />;
  return <ModelForm key={override?.at ?? 'class'} client={client} issue={issue} read={read} />;
};

// A queue cell's label: the override's texts, the class's models, or that the read runs.
const cellOf = (override: Override | undefined | null): string => {
  if (override === null) return text('ui.model.reading');
  return override === undefined ? text('ui.model.default') : override.texts.join(' ');
};

/** A queue row's Model control, of a fixed width: the override's texts, or the class's models, opening the form over the table. */
export const ModelCell = ({ client, issue, read }: { client: Api; issue: string; read: OverridesRead }): ReactNode => {
  const override = overrideOf(read, issue);
  const label = read.failure === null ? cellOf(override) : text('ui.model.unread');
  return (
    <Popover position="bottom-end" withinPortal trapFocus>
      <Popover.Target>
        <Button
          size="compact-sm"
          variant="default"
          w={160}
          title={label}
          aria-label={text('ui.model.open', { issue, label })}
          disabled={read.failure !== null || override === null}
        >
          {label}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <ModelForm client={client} issue={issue} read={read} />
      </Popover.Dropdown>
    </Popover>
  );
};
