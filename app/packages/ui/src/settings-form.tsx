import {
  ConfigScope,
  isSecretSetting,
  type JsonValue,
  type SettingField,
  type SettingsRead,
  settingFields,
  settingSection,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink, valueText } from './back-link.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { StatusBadge } from './badge.tsx';
import { FoldSection } from './fold-section.tsx';
import { inTurn } from './in-turn.ts';
import { Failed, focused, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { SettingSearch } from './setting-search.tsx';
import { offOrOf, startOfValue, valueField } from './off-or-value.ts';
import { Refused, useRequest } from './request.ts';
import { Overridden } from './overridden.tsx';
import { type Ending, type FieldDraft, type OffOrDraft, SettingControl } from './setting-control.tsx';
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
import { tokenDraftOf, tokenDraftValue, tokenOf } from './token-source.ts';
import { SavedLine, useLastChange, useLastKey } from './undo.tsx';

/** A setting's control state from the value its scope holds. */
export const initialDraft = (field: SettingField): FieldDraft => {
  const map = mapOf(field.node);
  if (map !== null) return { kind: 'map', map, entries: mapDraftOf(map, field.value) };
  const form = offOrOf(field.node);
  if (form !== null) {
    const { on, value } = startOfValue(field, form);
    return { kind: 'offOr', form, on, inner: initialDraft({ ...valueField(field, form), value }), by: null };
  }
  const forms = tokenOf(field.node);
  const source = forms && tokenDraftOf(field.value);
  if (forms !== null && source !== null) return { kind: 'token', forms, source, touched: false };
  const kind = draftKind(field.node);
  if (kind === 'boolean') return { kind, value: booleanDraftOf(field.value) };
  if (kind === 'list') return { kind, items: listDraftOf(field.value) };
  if (kind === 'string') return { kind, text: field.value === undefined ? undefined : draftOf(kind, field.value) };
  return { kind, text: draftOf(kind, field.value) };
};

// The value of a setting that is off or a value: none while it is on without one, as with an emptied list that takes no empty one.
const offOrValue = (field: SettingField, { form, on, inner, by }: OffOrDraft): JsonValue | undefined => {
  if (by === null) return field.value;
  if (!on) return form.off;
  const value = currentDraftValue(valueField(field, form), inner);
  return Array.isArray(value) && value.length < (form.value.minItems ?? 0) ? undefined : value;
};

/** The value a setting's control holds, undefined while it holds none of its kind. */
export const currentDraftValue = (field: SettingField, draft: FieldDraft): JsonValue | undefined => {
  if (draft.kind === 'boolean') return draft.value;
  if (draft.kind === 'list') return draft.items;
  if (draft.kind === 'map') return mapDraftValue(draft.map, draft.entries);
  if (draft.kind === 'offOr') return offOrValue(field, draft);
  if (draft.kind === 'token') return draft.touched ? tokenDraftValue(draft.forms, draft.source) : field.value;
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
 * the read, in the order the saves ran. With `feature`, a switch of one, it is made once the features are read again.
 */
export const saveSetting = (
  client: Api,
  queries: QueryClient,
  { path, scope, value, feature = false }: { path: string[]; scope: ConfigScope; value: JsonValue; feature?: boolean },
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
    if (path.join('.') === 'needsHuman') void queries.invalidateQueries({ queryKey: ['needsHumanNever'] });
    if (path[0] === 'models') await queries.invalidateQueries({ queryKey: ['agents'] });
    // A feature also switches by a key of another section, as alerts.enabled.
    else {
      const reread = queries.invalidateQueries({ queryKey: ['features'] });
      if (feature) await reread;
    }
    return null;
  });

/** A change of a setting: its value, null to remove it, and whether it takes the change before it back. */
interface SettingChange {
  value: JsonValue;
  undo: boolean;
  /** Whether a button sends it that goes once it is made, and the focus with it. */
  byButton: boolean;
}

// Whether the line of the change `last` takes the focus, as what had it is gone; after a cancelled question only for one about Undo.
const lineTakesFocus = (
  { undo, value, byButton }: SettingChange,
  { cancelled, undoCancelled }: { cancelled: boolean; undoCancelled: boolean },
): boolean => (cancelled ? undoCancelled : undo || value === null || byButton);

/** The refusal of the last change, and the line that says the last one made is, with Undo while it is the page's last one. */
export const Outcome = ({
  change: { saving, last, undo, ...question },
  field,
  scope,
}: {
  change: Pick<ReturnType<typeof useSettingChange>, 'saving' | 'last' | 'undo' | 'cancelled' | 'undoCancelled'>;
  field: Pick<SettingField, 'path'>;
  scope: ConfigScope;
}): ReactNode => {
  const { error, sending } = saving;
  if (sending) return null;
  const key = field.path.join('.');
  return (
    <>
      {error !== null && <Failed message={error} focus />}
      {last !== null && (
        <SavedLine key={last.count} name={key} undo={undo} focus={error === null && lineTakesFocus(last, question)}>
          {last.undo
            ? text('ui.settings.undone', { key })
            : text('ui.settings.saved', { key, scope, removed: `${last.value === null}` })}
        </SavedLine>
      )}
    </>
  );
};

/**
 * A change of a setting through `save`, which gives its refusal or null once made: `start` sends a value, or null to remove
 * the setting, and asks first where the setting affects security or merging; `made` runs after each change made, `last`. `undo`
 * writes what the field held before the page's last change, or removes it where it held nothing; null for another change and
 * for a secret, whose value the page never gets. `cancelled`: a question was, so the button it came from takes the focus back.
 */
export const useSettingChange = (
  { path, effects, value: held, hidden }: Pick<SettingField, 'path' | 'effects' | 'value' | 'hidden'>,
  save: (value: JsonValue) => Promise<string | null>,
  made: (value: JsonValue) => void,
) => {
  // The change that affects security or merging and is asked about before it is sent.
  const [asked, setAsked] = useState<SettingChange | null>(null);
  const [cancelled, setCancelled] = useState<SettingChange | null>(null);
  const { isLast, mark } = useLastChange();
  // The last change made, which a later one that is refused or cancelled leaves, and what the scope held before it.
  const [last, setLast] = useState<(SettingChange & { before: JsonValue | undefined; count: number }) | null>(null);
  const saving = useRequest(async (change: SettingChange) => {
    const failed = await save(change.value);
    if (failed !== null) throw new Refused(failed);
    mark(path.join('.'));
    const before = hidden ? undefined : (held ?? null);
    setLast((now) => ({ ...change, before, count: (now?.count ?? 0) + 1 }));
    return change;
  });
  const send = async (change: SettingChange): Promise<void> => {
    setAsked(null);
    if (await saving.send(change)) made(change.value);
  };
  // Forgets the last refusal and cancelled question.
  const reset = (): void => {
    saving.reset();
    setCancelled(null);
  };
  const request = (change: SettingChange): void => {
    reset();
    if (effects.length === 0) void send(change);
    else setAsked(change);
  };
  const cancel = (): void => {
    setCancelled(asked);
    setAsked(null);
  };
  const before = isLast && asked === null && last?.undo === false ? last.before : undefined;
  return {
    saving,
    last,
    reset,
    asked,
    cancelled: cancelled !== null,
    undoCancelled: cancelled?.undo === true,
    start: (value: JsonValue, byButton = false) => request({ value, undo: false, byButton }),
    confirm: () => {
      if (asked !== null) void send({ ...asked, byButton: true });
    },
    cancel,
    undo: before === undefined ? null : () => request({ value: before, undo: true, byButton: false }),
  };
};

// How a kind of control saves: as it changes, as its field is left, or by its Save button.
const SAVES = {
  boolean: 'now',
  enum: 'now',
  list: 'now',
  string: 'left',
  integer: 'left',
  number: 'left',
  map: 'button',
  token: 'button',
  json: 'button',
} as const satisfies Record<Exclude<FieldDraft['kind'], 'offOr'>, 'now' | 'left' | 'button'>;

// How the setting's control saves: a secret list by its Save button, as the page never gets the items it would add one to; off or a
// value as its switch is flipped, else as the control of the value does, but a list by Save, as its items take effect together.
const savesAs = (field: SettingField, draft: FieldDraft): 'now' | 'left' | 'button' => {
  if (draft.kind === 'offOr' && draft.by === 'switch') return 'now';
  if (draft.kind === 'offOr') return draft.inner.kind === 'list' ? 'button' : savesAs(field, draft.inner);
  return draft.kind === 'list' && isSecretSetting(field.path[0] ?? '') ? 'button' : SAVES[draft.kind];
};

// The draft of what is typed: the value's, for a setting that is off or a value.
const typedIn = (draft: FieldDraft): FieldDraft => (draft.kind === 'offOr' ? draft.inner : draft);

// Whether a switch was turned on whose value is still to be entered, so there is nothing to save yet.
const isOpened = (field: SettingField, draft: FieldDraft): boolean =>
  draft.kind === 'offOr' && draft.by === 'switch' && currentDraftValue(field, draft) === undefined;

// Whether the setting is off or a value, and off.
const isOff = (field: SettingField): boolean => {
  const held = initialDraft(field);
  return held.kind === 'offOr' && !held.on;
};

// Gives the focus back to the control a change came from, which was disabled meanwhile, unless the focus moved on.
const useFocusBack = (busy: boolean) => {
  const from = useRef<Element | null>(null);
  useEffect(() => {
    if (busy) return;
    if (from.current instanceof HTMLElement && document.activeElement === document.body) from.current.focus();
    from.current = null;
  }, [busy]);
  return (element: Element | null): void => {
    from.current = element;
  };
};

// What a pick of a switch, a choice or a list sends: null where picking no value takes the held one out, undefined for no change.
const pickedValue = (field: SettingField, next: FieldDraft): JsonValue | undefined => {
  const picked = currentDraftValue(field, next);
  const { showSave, showRemove } = settingActions(field, picked);
  if (picked === undefined) return showRemove ? null : undefined;
  return showSave ? picked : undefined;
};

// Whether what is typed changes nothing: it is blank where that is no value or nothing is held, or what the scope holds.
const isNoChange = (field: SettingField, draft: FieldDraft, value: JsonValue | undefined): boolean => {
  if (value !== undefined && (value !== '' || field.value !== undefined)) return !settingActions(field, value).showSave;
  const typed = typedIn(draft);
  return 'text' in typed && (typed.text ?? '').trim() === '';
};

// What is typed and not saved; `tried`: it was sent or cannot be, so leaving the field again does not send it.
interface Typed {
  draft: FieldDraft;
  tried: boolean;
}

// How a setting's control saves what is picked or typed in it through `start`.
const useEditing = (
  field: SettingField,
  {
    draft,
    value,
    keepFocus,
  }: { draft: FieldDraft; value: JsonValue | undefined } & { keepFocus: ReturnType<typeof useFocusBack> },
  [typed, setTyped]: [Typed | null, (next: Typed | null) => void],
  start: (value: JsonValue) => void,
) => {
  const onChange = (next: FieldDraft): void => {
    if (isOpened(field, next) || savesAs(field, next) !== 'now') {
      setTyped({ draft: next, tried: false });
      return;
    }
    setTyped(null);
    const picked = pickedValue(field, next);
    if (picked === undefined) return;
    keepFocus(document.activeElement);
    start(picked);
  };
  const leave: Ending['leave'] = (from, entered) => {
    if (typed === null || (typed.tried && !entered)) return;
    if (isNoChange(field, draft, value)) {
      // A switch turned on stays so while its value is still to be entered.
      if (!isOff(field)) setTyped(null);
      return;
    }
    setTyped({ ...typed, tried: true });
    if (value === undefined) return;
    // Without a question, a field left for elsewhere stays left.
    if (field.effects.length > 0 || entered) keepFocus(from);
    start(value);
  };
  return { onChange, leave };
};

// The setting as a change that is asked about or sent leaves it, so its control shows that change meanwhile.
const changedBy = (
  shown: SettingField,
  { saving, asked }: Pick<ReturnType<typeof useSettingChange>, 'saving' | 'asked'>,
): SettingField => {
  const pending = asked ?? (saving.sending ? saving.variables : undefined);
  return pending === undefined ? shown : { ...shown, value: pending.value ?? undefined };
};

/**
 * A setting's control that saves by itself, and the change it makes: a switch, a choice and a list save at once, a text or
 * number as its field is left, a map, JSON, a token's source or a secret list by its Save button. `shown` is the setting with the value the control starts
 * from. What was typed stays after a refusal; a switch or choice shows what the scope holds.
 */
export const useSettingEdit = (
  field: SettingField,
  shown: SettingField,
  save: (value: JsonValue) => Promise<string | null>,
  made: () => void = () => undefined,
) => {
  const [typed, setTyped] = useState<Typed | null>(null);
  const drop = (): void => setTyped(null);
  const change = useSettingChange(field, save, () => {
    drop();
    made();
  });
  const { saving, asked } = change;
  const draft = typed?.draft ?? initialDraft(changedBy(shown, change));
  const value = currentDraftValue(field, draft);
  const busy = saving.sending || asked !== null;
  const keepFocus = useFocusBack(busy);
  const { onChange, leave } = useEditing(field, { draft, value, keepFocus }, [typed, setTyped], change.start);
  // A button that starts a change gets the focus back after a question that is cancelled.
  const start = (next: JsonValue, goes = false): void => {
    keepFocus(document.activeElement);
    change.start(next, goes);
  };
  const byButton = savesAs(field, draft) === 'button';
  const sends = byButton && !isNoChange(field, draft, value);
  return {
    ...change,
    start,
    cancel: () => {
      if (!byButton) drop();
      change.cancel();
    },
    drop,
    control: {
      field: shown,
      draft,
      disabled: busy,
      onChange,
      ending: { leave, drop },
      invalid: typed?.tried === true && value === undefined,
      save: sends && value !== undefined ? () => start(value, true) : null,
    },
  };
};

/** The control of a setting that saves by itself, with Save for one that has a button, and why what was typed is not sent. */
export const SavingControl = ({
  invalid,
  save,
  ...control
}: ReturnType<typeof useSettingEdit>['control']): ReactNode => (
  <>
    <SettingControl {...control} />
    {invalid && (
      <Failed
        focus={false}
        message={text('ui.settings.not-number', {
          key: control.field.path.join('.'),
          kind: typedIn(control.draft).kind,
        })}
      />
    )}
    {save !== null && (
      <Group>
        <Button size="xs" disabled={control.disabled} onClick={save}>
          {text('ui.settings.save')}
        </Button>
      </Group>
    )}
  </>
);

interface SettingProps {
  client: Api;
  field: SettingField;
}

// A setting of the user config: its typed control, what the config holds, who sets it for themselves and the link back to the default; security/merging asks first.
const Setting = ({ client, field }: SettingProps): ReactNode => {
  const queries = useQueryClient();
  const { control, ...change } = useSettingEdit(field, field, (value) =>
    saveSetting(client, queries, { path: field.path, scope: 'user', value }),
  );
  const { asked, saving, start, confirm, cancel } = change;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={field.path.join('.')}>
      <SavingControl {...control} />
      <Held field={field} />
      <Overridden settingKey={field.path.join('.')} />
      {asked !== null && <Ask field={field} scope="user" value={asked.value} send={confirm} cancel={cancel} />}
      {settingActions(field, undefined).showRemove && (
        <Group>
          <BackLink
            name={field.path.join('.')}
            back={{ origin: 'default', value: field.node.default }}
            disabled={saving.sending || asked !== null}
            onClick={() => start(null)}
          />
        </Group>
      )}
      {asked === null && <Outcome change={change} field={field} scope="user" />}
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
 * searchable and collapsible sections and a set-only filter, saving at once with Undo through `cedarloom config set`, with
 * security/merge confirmations. A setting some project or organization sets itself names them.
 */
export const SettingsForm = ({ client, read, field }: SettingsFormProps): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  const [setOnly, setSetOnly] = useState(false);
  const lastKey = useLastKey();
  const all = settingFields(read, 'user');
  const shown = new Set(filterSettingFields(all, { query, setOnly }));
  // The setting changed last stays with its Undo, also once it is no longer set.
  const visible = filterSettingFields(all, { query, setOnly: false }).filter(
    (one) => shown.has(one) || one.path.join('.') === lastKey,
  );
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
