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
  Paper,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import { StatusBadge } from './badge.tsx';
import { inTurn } from './in-turn.ts';
import { Failed, focused, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { type FieldDraft, knownModelsFromValues, SettingControl } from './setting-control.tsx';
import {
  booleanDraftOf,
  draftKind,
  draftOf,
  draftValue,
  filterSettingFields,
  listDraftOf,
  mapDraftOf,
  mapDraftValue,
  mapOf,
  roleDraftOf,
  roleDraftValue,
  settingActions,
  settingSections,
  stringDraftValue,
} from './setting-draft.ts';

type Step = 'idle' | { asked: JsonValue } | 'sending' | { saved: JsonValue } | { failed: string };

/** A setting's control state from the value its scope holds. */
export const initialDraft = (field: SettingField): FieldDraft => {
  const map = mapOf(field.node);
  if (map !== null) return { kind: 'map', map, entries: mapDraftOf(map, field.value) };
  const kind = draftKind(field.node, field.path);
  if (kind === 'boolean') return { kind, value: booleanDraftOf(field.value) };
  if (kind === 'list') return { kind, items: listDraftOf(field.value) };
  if (kind === 'role') return { kind, role: roleDraftOf(field.path, field.value) };
  if (kind === 'string') return { kind, text: field.value === undefined ? undefined : draftOf(kind, field.value) };
  return { kind, text: draftOf(kind, field.value) };
};

/** The value a setting's control holds, undefined while it holds none of its kind. */
export const currentDraftValue = (field: SettingField, draft: FieldDraft): JsonValue | undefined => {
  if (draft.kind === 'boolean') return draft.value;
  if (draft.kind === 'list') return draft.items;
  if (draft.kind === 'role') return roleDraftValue(field.path, draft.role);
  if (draft.kind === 'map') return mapDraftValue(draft.map, draft.entries);
  if (draft.kind === 'string') return stringDraftValue(field.node, draft.text);
  return draftValue(draft.kind, draft.text);
};

// What a change of the setting affects, as badges.
const Effects = ({ effects }: { effects: SettingField['effects'] }): ReactNode =>
  effects.map((effect) => (
    <StatusBadge key={effect} kind="feature" status={effect}>
      {text('ui.settings.effect', { effect })}
    </StatusBadge>
  ));

// What the scope holds of the setting, its resolved value where another setting decides its default, the layer that decides it and its default.
const Held = ({ field }: { field: SettingField }): ReactNode => {
  const { value, hidden, source, node, resolved } = field;
  let held = value === undefined ? 'none' : 'set';
  if (hidden) held = 'hidden';
  return (
    <Text size="sm" c="dimmed">
      {text('ui.settings.held', { held })}
      {resolved !== undefined && ` ${text('ui.settings.resolved', { value: JSON.stringify(resolved) })}`}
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

/**
 * Sends a setting's value, or null to remove it, and gives its refusal, or null once made; the settings it answers replace
 * the read, in the order the saves ran.
 */
export const saveSetting = (
  client: Api,
  queries: QueryClient,
  { path, scope, value }: { path: string[]; scope: ConfigScope; value: JsonValue },
  clone?: string,
): Promise<string | null> =>
  inTurn('settings', async () => {
    const query = cloneQuery(clone);
    const { data, error, response } = await client.POST('/api/settings', {
      params: { query },
      body: { path, scope, value },
    });
    if (data === undefined) return refusalText(error);
    const key = configKey('settings', clone);
    await queries.cancelQueries({ queryKey: key });
    queries.setQueryData<Received<SettingsRead>>(key, { answer: { data, response }, kept: null });
    if (path.join('.') === 'needsHuman') await queries.invalidateQueries({ queryKey: ['needsHumanNever'] });
    return null;
  });

// Sends a setting's value, or null to remove it, stepping `step` through it.
const useSet = (client: Api, field: SettingField, scope: ConfigScope, step: (step: Step) => void) => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  return async (value: JsonValue): Promise<boolean> => {
    step('sending');
    try {
      const failed = await saveSetting(client, queries, { path: field.path, scope, value }, clone);
      step(failed === null ? { saved: value } : { failed });
      return failed === null;
    } catch (error) {
      step({ failed: refusalText(undefined) });
      throw error;
    }
  };
};

// Save appears only when the value changed; Remove stays for keys set in this config.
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
  const { showSave, showRemove } = settingActions(field, value);
  if (!showSave && !showRemove) return null;
  return (
    <Group gap="xs">
      {showSave && value !== undefined && (
        <Button size="xs" loading={sending} onClick={() => start(value)}>
          {text('ui.settings.save')}
        </Button>
      )}
      {showRemove && (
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

interface SettingProps {
  client: Api;
  field: SettingField;
  scope: ConfigScope;
  knownModels: Record<string, readonly string[]>;
}

// A setting of the scope: its typed control, what the scope holds, Save (when changed) and Remove; security/merging asks first.
const Setting = ({ client, field, scope, knownModels }: SettingProps): ReactNode => {
  const [draft, setDraft] = useState<FieldDraft>(() => initialDraft(field));
  const [step, setStep] = useState<Step>('idle');
  const set = useSet(client, field, scope, setStep);
  const value = currentDraftValue(field, draft);
  const sending = step === 'sending';
  const send = async (next: JsonValue) => {
    if ((await set(next)) && next === null) setDraft(initialDraft({ ...field, value: undefined }));
  };
  const start = (next: JsonValue) => (field.effects.length > 0 ? setStep({ asked: next }) : void send(next));
  const asked = typeof step === 'object' && 'asked' in step;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={field.path.join('.')}>
      <SettingControl
        field={field}
        draft={draft}
        knownModels={knownModels}
        disabled={sending || asked}
        onChange={setDraft}
      />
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

interface SectionProps {
  client: Api;
  read: SettingsRead;
  name: string;
  fields: SettingField[];
  setCount: number;
  scope: ConfigScope;
  knownModels: Record<string, readonly string[]>;
  forceOpen: boolean;
}

// Collapsible section for one top-level key, with its count, effects, description and fields.
const Section = ({ client, read, name, fields, setCount, scope, knownModels, forceOpen }: SectionProps): ReactNode => {
  const [open, setOpen] = useState(true);
  const expanded = forceOpen || open;
  const id = `settings-${name}`;
  const panelId = `settings-panel-${name}`;
  const top = settingSection(read.schema, name, scope);
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
      <Stack gap="sm">
        <UnstyledButton
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setOpen((now) => !now)}
          w="100%"
        >
          <Group gap="sm" justify="space-between" wrap="wrap">
            <Group gap="xs">
              {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
              <Title order={2} size="h4" id={id}>
                <Code fz="inherit">{name}</Code>
              </Title>
              <Effects effects={fields[0]?.effects ?? []} />
            </Group>
            <Text size="xs" c="dimmed">
              {text('ui.settings.section-count', { set: setCount, total: fields.length })}
            </Text>
          </Group>
        </UnstyledButton>
        {expanded && (
          <Stack gap="md" id={panelId}>
            {top?.description !== undefined && fields.length > 1 && <Text size="sm">{top.description}</Text>}
            {fields.map((field) => (
              <Setting
                key={`${scope} ${field.path.join('.')}`}
                client={client}
                field={field}
                scope={scope}
                knownModels={knownModels}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
};

// Compact segmented config layer picker, disabling unavailable layers with a short note.
const CompactScopePick = ({
  read,
  scope,
  pick,
}: {
  read: SettingsRead;
  scope: ConfigScope;
  pick: (scope: ConfigScope) => void;
}): ReactNode => {
  const data = ConfigScope.options.map((option) => ({
    value: option,
    label: text('ui.settings.scope-short', { scope: option }),
    disabled: option !== 'user' && read.repo === null,
  }));
  const unavailableNotes = read.repo === null ? [text('ui.settings.unavailable')] : [];
  return (
    <Stack gap={4}>
      <Group gap="sm" align="center" wrap="wrap">
        <Text size="sm" fw={500} id="settings-scope-label">
          {text('ui.settings.scopes')}
        </Text>
        <SegmentedControl
          aria-labelledby="settings-scope-label"
          size="xs"
          data={data}
          value={scope}
          onChange={(value) => {
            const parsed = ConfigScope.safeParse(value);
            if (parsed.success) pick(parsed.data);
          }}
        />
      </Group>
      {unavailableNotes.map((note) => (
        <Text key={note} size="xs" c="dimmed">
          {note}
        </Text>
      ))}
    </Stack>
  );
};

// The first scope that holds `field`, else user.
const scopeOf = (read: SettingsRead, field: string | undefined): ConfigScope =>
  (['user', 'owner', 'local', 'project'] as const).find((scope) =>
    settingFields(read, scope).some(({ path }) => path.join('.') === field),
  ) ?? 'user';

interface SettingsFormProps {
  client: Api;
  read: SettingsRead;
  /** The key the search starts filtered to. */
  field?: string | undefined;
}

/**
 * The All settings tab: schema-driven typed inputs (toggle, enum, number, text, list, model role candidate editor),
 * searchable and collapsible sections, a set-only filter, a compact segmented config picker, and Save shown only when
 * changed, writing through `cedarloom config set` with security/merge confirmations.
 */
export const SettingsForm = ({ client, read, field }: SettingsFormProps): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>(() => scopeOf(read, field));
  const [query, setQuery] = useState(field ?? '');
  const [setOnly, setSetOnly] = useState(false);
  const visible = filterSettingFields(settingFields(read, scope), { query, setOnly });
  const sections = settingSections(visible);
  const knownModels = knownModelsFromValues(read.values.user);
  return (
    <Stack gap="md">
      <Text>{text('ui.settings.all')}</Text>
      <CompactScopePick read={read} scope={scope} pick={setScope} />
      <Group gap="md" align="flex-end" wrap="wrap">
        <TextInput
          label={text('ui.settings.search')}
          placeholder={text('ui.settings.search-placeholder')}
          size="xs"
          w={280}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <Switch
          label={text('ui.settings.set-only')}
          checked={setOnly}
          onChange={(event) => setSetOnly(event.currentTarget.checked)}
          pb={4}
        />
      </Group>
      {sections.length === 0 ? (
        <Text c="dimmed">{text('ui.settings.no-matches')}</Text>
      ) : (
        sections.map(({ name, fields, setCount }) => (
          <Section
            key={name}
            client={client}
            read={read}
            name={name}
            fields={fields}
            setCount={setCount}
            scope={scope}
            knownModels={knownModels}
            forceOpen={query.trim() !== ''}
          />
        ))
      )}
    </Stack>
  );
};
