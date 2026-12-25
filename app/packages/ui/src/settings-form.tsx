import {
  ConfigScope,
  type JsonValue,
  type SettingField,
  type SettingsRead,
  settingFields,
  settingSection,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink, valueText } from './back-link.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { StatusBadge } from './badge.tsx';
import { FoldSection } from './fold-section.tsx';
import { inTurn } from './in-turn.ts';
import { Failed, focused, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { SettingSearch } from './setting-search.tsx';
import { Refused, useRequest } from './request.ts';
import { Overridden } from './overridden.tsx';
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

const heldAs = ({ value, hidden }: SettingField): string => {
  if (hidden) return 'hidden';
  if (value === undefined) return 'none';
  return typeof value === 'object' ? 'set' : 'value';
};

// A switch as the messages choose its word, any other value as a reader reads it.
const worded = (value: JsonValue): string => (typeof value === 'boolean' ? String(value) : valueText(value));

// What applies without the user config's value: the resolved value where another setting decides it, else the default.
const defaultOf = ({ value, node, resolved }: SettingField): JsonValue | undefined =>
  value === undefined ? (resolved ?? node.default) : node.default;

// What the user config holds of the setting, and its default.
const Held = ({ field }: { field: SettingField }): ReactNode => {
  const fallback = defaultOf(field);
  return (
    <Text size="sm" c="dimmed">
      {text('ui.settings.held', { held: heldAs(field), value: worded(field.value ?? null) })}
      {fallback !== undefined && ` ${text('ui.settings.default', { value: worded(fallback) })}`}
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
    void queries.invalidateQueries({ queryKey: ['overrides'] });
    if (path.join('.') === 'needsHuman') await queries.invalidateQueries({ queryKey: ['needsHumanNever'] });
    if (path[0] === 'models') await queries.invalidateQueries({ queryKey: ['agents'] });
    // A feature also switches by a key of another section, as alerts.enabled.
    else void queries.invalidateQueries({ queryKey: ['features'] });
    return null;
  });

// Save appears only when the value changed, the link that takes the value out for keys set in this config.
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
        <BackLink
          name={field.path.join('.')}
          back={{ origin: 'default', value: field.node.default }}
          disabled={sending}
          onClick={() => start(null)}
        />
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

// A setting of the user config: its typed control, what the config holds, who sets it for themselves, Save (when changed) and the link back to the default; security/merging asks first.
const Setting = ({ client, field }: SettingProps): ReactNode => {
  const [draft, setDraft] = useState<FieldDraft>(() => initialDraft(field));
  const queries = useQueryClient();
  const { saving, asked, start, send, cancel } = useSettingChange(
    field,
    (value) => saveSetting(client, queries, { path: field.path, scope: 'user', value }),
    (value) => value === null && setDraft(initialDraft({ ...field, value: undefined })),
  );
  const value = currentDraftValue(field, draft);
  const { sending } = saving;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={field.path.join('.')}>
      <SettingControl field={field} draft={draft} disabled={sending || asked !== null} onChange={setDraft} />
      <Held field={field} />
      <Overridden settingKey={field.path.join('.')} />
      {asked !== null ? (
        <Ask field={field} scope="user" value={asked.value} send={() => void send(asked.value)} cancel={cancel} />
      ) : (
        <Actions field={field} value={value} sending={sending} start={start} />
      )}
      <Outcome saved={saving.data} failed={saving.error} field={field} scope="user" />
    </Stack>
  );
};

interface SectionProps {
  client: Api;
  read: SettingsRead;
  name: string;
  fields: SettingField[];
  forceOpen: boolean;
}

// The Agents tab is the one editor of models.
const ModelsLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ tab: 'agents' }} {...props} />}>
    {text('ui.settings.models-link')}
  </Anchor>
);

// The Triggers page edits triggers.
const TriggersLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/triggers" {...props} />}>
    {text('ui.settings.triggers-link')}
  </Anchor>
);

// Whether the Triggers page edits the setting: each of a trigger's but waitHours, which its form does not hold.
const onTriggersPage = ({ path }: SettingField): boolean =>
  path[0] === 'flow' && path[1] === 'triggers' && path.at(-1) !== 'waitHours';

// How many of a section's rows are set, blank for one that shows only its link.
const countOf = (rows: readonly SettingField[]): string => {
  const [section] = settingSections(rows);
  return section === undefined ? '' : text('ui.settings.section-count', { set: section.setCount, total: rows.length });
};

// Collapsible section for one top-level key, with its count, effects, description and fields.
const Section = ({ client, read, name, fields, forceOpen }: SectionProps): ReactNode => {
  const id = `settings-${name}`;
  const top = settingSection(read.schema, name, 'user');
  const rows = fields.filter((field) => !onTriggersPage(field));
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
      note={countOf(rows)}
      forceOpen={forceOpen}
    >
      {top?.description !== undefined && fields.length > 1 && <Text size="sm">{top.description}</Text>}
      {name === 'models' ? (
        <ModelsLink />
      ) : (
        rows.map((field) => <Setting key={field.path.join('.')} client={client} field={field} />)
      )}
      {name === 'flow' && <TriggersLink />}
    </FoldSection>
  );
};

interface SettingsFormProps {
  client: Api;
  read: SettingsRead;
  /** The key the search starts filtered to. */
  field?: string | undefined;
}

/**
 * The All settings tab, every setting of the user config: schema-driven typed inputs (toggle, enum, number, text, list),
 * searchable and collapsible sections, a set-only filter, and Save shown only when changed, writing through
 * `cedarloom config set` with security/merge confirmations. A setting some project or organization sets itself names them.
 */
export const SettingsForm = ({ client, read, field }: SettingsFormProps): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  const [setOnly, setSetOnly] = useState(false);
  const visible = filterSettingFields(settingFields(read, 'user'), { query, setOnly });
  const sections = settingSections(visible);
  return (
    <Stack gap="md">
      <Text>{text('ui.settings.all')}</Text>
      <Group gap="md" align="flex-end" wrap="wrap">
        <SettingSearch query={query} search={setQuery} />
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
        sections.map(({ name, fields }) => (
          <Section key={name} client={client} read={read} name={name} fields={fields} forceOpen={query.trim() !== ''} />
        ))
      )}
    </Stack>
  );
};
