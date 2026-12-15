import {
  ConfigScope,
  type JsonValue,
  type SettingField,
  type SettingsRead,
  settingFields,
  settingSection,
} from '@cedarloom/core';
import {
  Button,
  Code,
  Group,
  NativeSelect,
  Paper,
  Radio,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Failed, focused, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { type DraftKind, draftKind, draftOf, draftValue } from './setting-draft.ts';

type Step = 'idle' | { asked: JsonValue } | 'sending' | { saved: JsonValue } | { failed: string };

// The reason a scope cannot be picked here, or null.
const unavailable = ({ repo, projectHere }: SettingsRead, scope: ConfigScope): string | null => {
  if (scope === 'local' && repo === null) return 'no_repo';
  if (scope === 'project' && !projectHere) return 'not_top';
  return null;
};

// The scopes to show the settings of, each one the app cannot write here disabled with its reason.
const ScopePick = ({
  read,
  scope,
  pick,
}: {
  read: SettingsRead;
  scope: ConfigScope;
  pick: (scope: ConfigScope) => void;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={text('ui.settings.scopes')} value={scope} onChange={pick}>
    <Stack gap="xs" mt="xs">
      {ConfigScope.options.map((option) => {
        const reason = unavailable(read, option);
        return (
          <Radio
            key={option}
            value={option}
            label={text('ui.feature.scope', { scope: option })}
            disabled={reason !== null}
            description={reason === null ? undefined : text('ui.settings.unavailable', { reason })}
          />
        );
      })}
    </Stack>
  </Radio.Group>
);

// What a change of the setting affects, as badges.
const Effects = ({ effects }: { effects: SettingField['effects'] }): ReactNode =>
  effects.map((effect) => (
    <StatusBadge key={effect} kind="feature" status={effect}>
      {text('ui.settings.effect', { effect })}
    </StatusBadge>
  ));

// The control of a setting's text, labeled with its key.
const Control = ({
  kind,
  field,
  draft,
  edit,
  disabled,
}: {
  kind: DraftKind;
  field: SettingField;
  draft: string;
  edit: (draft: string) => void;
  disabled: boolean;
}): ReactNode => {
  const label = <Code fz="inherit">{field.path.join('.')}</Code>;
  const shared = { label, description: field.node.description, disabled };
  if (kind === 'boolean' || kind === 'enum') {
    const values = kind === 'boolean' ? [true, false] : (field.node.enum ?? []);
    const data = [
      { value: '', label: text('ui.settings.none') },
      ...values.map((value) => ({
        value: JSON.stringify(value),
        label: typeof value === 'string' ? value : JSON.stringify(value),
      })),
    ];
    return <NativeSelect {...shared} data={data} value={draft} onChange={(event) => edit(event.currentTarget.value)} />;
  }
  if (kind === 'json')
    return (
      <Textarea
        {...shared}
        autosize
        minRows={1}
        ff="monospace"
        value={draft}
        onChange={(event) => edit(event.currentTarget.value)}
      />
    );
  return (
    <TextInput
      {...shared}
      inputMode={kind === 'string' ? undefined : 'decimal'}
      value={draft}
      onChange={(event) => edit(event.currentTarget.value)}
    />
  );
};

// What the scope holds of the setting, the layer that decides it and its default.
const Held = ({ field }: { field: SettingField }): ReactNode => {
  const { value, hidden, source, node } = field;
  let held = value === undefined ? 'none' : 'set';
  if (hidden) held = 'hidden';
  return (
    <Text size="sm" c="dimmed">
      {text('ui.settings.held', { held })}
      {source !== undefined && ` ${text('ui.settings.decided', { layer: source })}`}
      {node.default !== undefined && ` ${text('ui.settings.default', { value: JSON.stringify(node.default) })}`}
    </Text>
  );
};

// The confirmation of a change that affects security or merging: what it sets where, and what it affects.
const Ask = ({
  field,
  scope,
  value,
  send,
  cancel,
}: {
  field: SettingField;
  scope: ConfigScope;
  value: JsonValue;
  send: () => void;
  cancel: () => void;
}): ReactNode => (
  <Paper withBorder p="sm" role="group" aria-label={text('ui.settings.ask.label')}>
    <Stack gap="xs" align="flex-start">
      <Text tabIndex={-1} ref={focused}>
        {text('ui.settings.ask', {
          key: field.path.join('.'),
          value: JSON.stringify(value),
          removed: String(value === null),
          scope,
          effects: field.effects.join(' '),
        })}
      </Text>
      <Group>
        <Button onClick={send}>{text('ui.settings.confirm')}</Button>
        <Button variant="default" onClick={cancel}>
          {text('ui.feature.cancel')}
        </Button>
      </Group>
    </Stack>
  </Paper>
);

// Sends a setting's value, or null to remove it, stepping `step` through it; the settings it answers replace the read. It
// tells whether the change is made.
const useSet = (client: Api, field: SettingField, scope: ConfigScope, step: (step: Step) => void) => {
  const queries = useQueryClient();
  return async (value: JsonValue): Promise<boolean> => {
    step('sending');
    try {
      const body = { path: field.path, scope, value };
      const { data, error, response } = await client.POST('/api/settings', { body });
      if (data === undefined) {
        step({ failed: refusalText(error) });
        return false;
      }
      step({ saved: value });
      // A read that started before the change would answer with the settings before it.
      await queries.cancelQueries({ queryKey: ['settings'] });
      queries.setQueryData<Received<SettingsRead>>(['settings'], { answer: { data, response }, kept: null });
      return true;
    } catch (error) {
      step({ failed: refusalText(undefined) });
      throw error;
    }
  };
};

// Save, enabled once the text holds a new value, and Remove where the scope sets the setting.
const Actions = ({
  field,
  value,
  sending,
  start,
}: {
  field: SettingField;
  value: JsonValue | undefined;
  sending: boolean;
  start: (value: JsonValue) => void;
}): ReactNode => {
  const changed = value !== undefined && (field.hidden || JSON.stringify(value) !== JSON.stringify(field.value));
  return (
    <Group gap="xs">
      <Button size="xs" loading={sending} disabled={!changed} onClick={() => value !== undefined && start(value)}>
        {text('ui.settings.save')}
      </Button>
      {(field.value !== undefined || field.hidden) && (
        <Button size="xs" variant="default" disabled={sending} onClick={() => start(null)}>
          {text('ui.settings.remove')}
        </Button>
      )}
    </Group>
  );
};

// The refusal of the last change, or the line that says it is made, which takes the focus from the button.
const Outcome = ({ step, field, scope }: { step: Step; field: SettingField; scope: ConfigScope }): ReactNode => {
  if (typeof step !== 'object' || 'asked' in step) return null;
  if ('failed' in step) return <Failed message={step.failed} focus />;
  return (
    <Text size="sm" role="status" tabIndex={-1} ref={focused}>
      {text('ui.settings.saved', { key: field.path.join('.'), scope, removed: String(step.saved === null) })}
    </Text>
  );
};

// A setting of the scope: its control, what the scope holds, Save and Remove; a change that affects security or merging asks
// first. A refusal keeps the text entered.
const Setting = ({ client, field, scope }: { client: Api; field: SettingField; scope: ConfigScope }): ReactNode => {
  const kind = draftKind(field.node);
  const [draft, setDraft] = useState(draftOf(kind, field.value));
  const [step, setStep] = useState<Step>('idle');
  const set = useSet(client, field, scope, setStep);
  const value = draftValue(kind, draft);
  const sending = step === 'sending';
  const send = async (next: JsonValue) => {
    // A removed value leaves the control empty, a saved one the text entered, and a refusal what it held.
    if ((await set(next)) && next === null) setDraft('');
  };
  const start = (next: JsonValue) => (field.effects.length > 0 ? setStep({ asked: next }) : void send(next));
  const asked = typeof step === 'object' && 'asked' in step;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={field.path.join('.')}>
      {/* The confirmation sends the value it names, so the text stays as it is while it is open. */}
      <Control kind={kind} field={field} draft={draft} edit={setDraft} disabled={sending || asked} />
      <Held field={field} />
      {typeof step === 'object' && 'asked' in step ? (
        <Ask
          field={field}
          scope={scope}
          value={step.asked}
          send={() => void send(step.asked)}
          cancel={() => setStep('idle')}
        />
      ) : (
        <Actions field={field} value={value} sending={sending} start={start} />
      )}
      <Outcome step={step} field={field} scope={scope} />
    </Stack>
  );
};

// The settings under one top-level key, with its description and what a change of it affects.
const Section = ({
  client,
  read,
  name,
  fields,
  scope,
}: {
  client: Api;
  read: SettingsRead;
  name: string;
  fields: SettingField[];
  scope: ConfigScope;
}): ReactNode => {
  const id = `settings-${name}`;
  const top = settingSection(read.schema, name, scope);
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
      <Stack gap="sm">
        <Group gap="sm">
          <Title order={2} size="h4" id={id}>
            <Code fz="inherit">{name}</Code>
          </Title>
          <Effects effects={fields[0]?.effects ?? []} />
        </Group>
        {top?.description !== undefined && fields.length > 1 && <Text>{top.description}</Text>}
        {fields.map((field) => (
          // Another scope starts the field afresh from its value.
          <Setting key={`${scope} ${field.path.join('.')}`} client={client} field={field} scope={scope} />
        ))}
      </Stack>
    </Paper>
  );
};

/**
 * The Settings tab: each setting of cedarloom's config schema a scope may set, by its top-level key, with its value in the
 * scope, the layer that decides it, its default and what it affects; Save runs `cedarloom config set --scope <scope> <key>
 * <JSON value>`, Remove the same with null, after a confirmation where it affects security or merging.
 */
export const SettingsForm = ({ client, read }: { client: Api; read: SettingsRead }): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>('user');
  const fields = settingFields(read, scope);
  const names = [...new Set(fields.map(({ path }) => path[0] ?? ''))];
  return (
    <Stack>
      <Text>{text('ui.settings.all')}</Text>
      <ScopePick read={read} scope={scope} pick={setScope} />
      {names.map((name) => (
        <Section
          key={name}
          client={client}
          read={read}
          name={name}
          fields={fields.filter(({ path }) => path[0] === name)}
          scope={scope}
        />
      ))}
    </Stack>
  );
};
