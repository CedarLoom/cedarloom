import {
  ConfigScope,
  type JsonValue,
  type SettingField,
  type SettingsRead,
  settingFields,
  settingSection,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Paper, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import { StatusBadge } from './badge.tsx';
import { FoldSection } from './fold-section.tsx';
import { inTurn } from './in-turn.ts';
import { Failed, focused, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { Refused, useRequest } from './request.ts';
import { ScopePick } from './scope-pick.tsx';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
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
  settingActions,
  settingSections,
  stringDraftValue,
} from './setting-draft.ts';

/** A setting's control state from the value its scope holds. */
export const initialDraft = (field: SettingField): FieldDraft => {
  const map = mapOf(field.node);
  if (map !== null) return { kind: 'map', map, entries: mapDraftOf(map, field.value) };
  const kind = draftKind(field.node);
  if (kind === 'boolean') return { kind, value: booleanDraftOf(field.value) };
  if (kind === 'list') return { kind, items: listDraftOf(field.value) };
  if (kind === 'string') return { kind, text: field.value === undefined ? undefined : draftOf(kind, field.value) };
  return { kind, text: draftOf(kind, field.value) };
};

/** The value a setting's control holds, undefined while it holds none of its kind. */
export const currentDraftValue = (field: SettingField, draft: FieldDraft): JsonValue | undefined => {
  if (draft.kind === 'boolean') return draft.value;
  if (draft.kind === 'list') return draft.items;
  if (draft.kind === 'map') return mapDraftValue(draft.map, draft.entries);
  if (draft.kind === 'string') return stringDraftValue(field.node, draft.text);
  return draftValue(draft.kind, draft.text);
};

/** What a change of a setting affects, as badges. */
export const Effects = ({ effects }: { effects: SettingField['effects'] }): ReactNode =>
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

/** The confirmation of a change that affects security or merging: what it sets where, and what it affects. */
export const Ask = ({
  field,
  scope,
  value,
  send,
  cancel,
}: {
  field: Pick<SettingField, 'path' | 'effects'>;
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
    if (path[0] === 'models') await queries.invalidateQueries({ queryKey: ['agents'] });
    // A feature also switches by a key of another section, as alerts.enabled.
    else void queries.invalidateQueries({ queryKey: ['features'] });
    return null;
  });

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

/** The refusal of the last change, or the line that says it is made, which takes the focus from the button. */
export const Outcome = ({
  saved,
  failed,
  field,
  scope,
}: {
  saved: JsonValue | undefined;
  failed: string | null;
  field: Pick<SettingField, 'path'>;
  scope: ConfigScope;
}): ReactNode => {
  if (failed !== null) return <Failed message={failed} focus />;
  if (saved === undefined) return null;
  return (
    <Text size="sm" role="status" tabIndex={-1} ref={focused}>
      {text('ui.settings.saved', { key: field.path.join('.'), scope, removed: String(saved === null) })}
    </Text>
  );
};

interface SettingProps {
  client: Api;
  field: SettingField;
  scope: ConfigScope;
}

/**
 * A change of a setting through `save`, which gives its refusal or null once made: `start` sends a value, or null to remove
 * the setting, and asks first where the setting affects security or merging; `made` runs after each change made. `cancelled`: a question was, so the button it came from takes the focus back.
 */
export const useSettingChange = (
  { effects }: Pick<SettingField, 'effects'>,
  save: (value: JsonValue) => Promise<string | null>,
  made: (value: JsonValue) => void,
) => {
  // The value a change that affects security or merging asks about before it is sent.
  const [asked, setAsked] = useState<{ value: JsonValue } | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const saving = useRequest(async (next: JsonValue) => {
    const failed = await save(next);
    if (failed !== null) throw new Refused(failed);
    return next;
  });
  const send = async (next: JsonValue): Promise<void> => {
    setAsked(null);
    if (await saving.send(next)) made(next);
  };
  const start = (next: JsonValue): void => {
    if (effects.length === 0) {
      void send(next);
      return;
    }
    saving.reset();
    setAsked({ value: next });
  };
  const cancel = (): void => {
    setCancelled(true);
    setAsked(null);
  };
  return { saving, asked, cancelled, start, send, cancel };
};

// A setting of the scope: its typed control, what the scope holds, Save (when changed) and Remove; security/merging asks first.
const Setting = ({ client, field, scope }: SettingProps): ReactNode => {
  const [draft, setDraft] = useState<FieldDraft>(() => initialDraft(field));
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const { saving, asked, start, send, cancel } = useSettingChange(
    field,
    (value) => saveSetting(client, queries, { path: field.path, scope, value }, clone),
    (value) => value === null && setDraft(initialDraft({ ...field, value: undefined })),
  );
  const value = currentDraftValue(field, draft);
  const { sending } = saving;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={field.path.join('.')}>
      <SettingControl field={field} draft={draft} disabled={sending || asked !== null} onChange={setDraft} />
      <Held field={field} />
      {asked !== null ? (
        <Ask field={field} scope={scope} value={asked.value} send={() => void send(asked.value)} cancel={cancel} />
      ) : (
        <Actions field={field} value={value} sending={sending} start={start} />
      )}
      <Outcome saved={saving.data} failed={saving.error} field={field} scope={scope} />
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
  forceOpen: boolean;
}

// The Agents tab is the one editor of models; the link keeps the picked clone.
const ModelsLink = (): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) => <Link to="/settings" search={(previous) => ({ ...previous, tab: 'agents' })} {...props} />}
  >
    {text('ui.settings.models-link')}
  </Anchor>
);

// Collapsible section for one top-level key, with its count, effects, description and fields.
const Section = ({ client, read, name, fields, setCount, scope, forceOpen }: SectionProps): ReactNode => {
  const id = `settings-${name}`;
  const top = settingSection(read.schema, name, scope);
  return (
    <FoldSection
      id={id}
      title={
        <>
          <Title order={2} size="h4" id={id}>
            <Code fz="inherit">{name}</Code>
          </Title>
          <Effects effects={fields[0]?.effects ?? []} />
        </>
      }
      note={text('ui.settings.section-count', { set: setCount, total: fields.length })}
      forceOpen={forceOpen}
    >
      {top?.description !== undefined && fields.length > 1 && <Text size="sm">{top.description}</Text>}
      {name === 'models' ? (
        <ModelsLink />
      ) : (
        fields.map((field) => (
          <Setting key={`${scope} ${field.path.join('.')}`} client={client} field={field} scope={scope} />
        ))
      )}
    </FoldSection>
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
 * The All settings tab: schema-driven typed inputs (toggle, enum, number, text, list),
 * searchable and collapsible sections, a set-only filter, the config layer picker, and Save shown only when
 * changed, writing through `cedarloom config set` with security/merge confirmations.
 */
export const SettingsForm = ({ client, read, field }: SettingsFormProps): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>(() => scopeOf(read, field));
  const [query, setQuery] = useState(field ?? '');
  const [setOnly, setSetOnly] = useState(false);
  const visible = filterSettingFields(settingFields(read, scope), { query, setOnly });
  const sections = settingSections(visible);
  return (
    <Stack gap="md">
      <Text>{text('ui.settings.all')}</Text>
      <ScopePick repo={read.repo} scope={scope} pick={setScope} />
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
            forceOpen={query.trim() !== ''}
          />
        ))
      )}
    </Stack>
  );
};
