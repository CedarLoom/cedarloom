import {
  isSecretSetting,
  type JsonValue,
  type SettingField,
  type SettingScope,
  type SettingsRead,
  settingFields,
  settingSection,
  sameSaved,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Fragment, type ReactNode, use, useEffect, useId, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink, guardRulesText, valueText } from './back-link.tsx';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import { StatusBadge } from './badge.tsx';
import { FoldSection } from './fold-section.tsx';
import { HostSection, UserWins } from './host-settings.tsx';
import { inTurn } from './in-turn.ts';
import { Failed, focused, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import { offOrOf, startOfValue, valueField } from './off-or-value.ts';
import { Refused, useRequest } from './request.ts';
import { Overridden } from './overridden.tsx';
import { type FieldDraft, type OffOrDraft, SettingControl } from './setting-control.tsx';
import { fieldsDraftOf, fieldsValue, type RowChange, tableDraftOf, tableValue } from './setting-cells.ts';
import { filterSettingFields, settingActions, settingSections, simpleDraft, simpleValue } from './setting-draft.ts';
import { holdsEntries, mapDraftOf, mapDraftValue, mapOf, settingWrite, settingWrites } from './setting-map.ts';
import { riskDraftOf, riskValue } from './setting-risk.ts';
import { onTriggersPage } from './setting-rows.ts';
import type { Ending } from './setting-simple-control.tsx';
import { tokenDraftOf, tokenDraftValue, tokenOf } from './token-source.ts';
import { SavedLine, useIsLast, useLastChange } from './undo.tsx';

// The state of a setting that is off or a value, null for any other.
const offOrDraft = (field: SettingField): OffOrDraft | null => {
  const form = offOrOf(field.node);
  if (form === null) return null;
  const { on, value } = startOfValue(field, form);
  return { kind: 'offOr', form, on, inner: initialDraft({ ...valueField(field, form), value }), by: null };
};

// The state of a token or key, null for any other setting and for a source its fields cannot hold.
const sourceDraft = ({ node, value }: SettingField): FieldDraft | null => {
  const forms = tokenOf(node);
  const source = tokenDraftOf(value);
  return forms === null || source === null ? null : { kind: 'token', forms, source, touched: false };
};

/** A setting's control state from the value its scope holds. */
export const initialDraft = (field: SettingField): FieldDraft => {
  const map = mapOf(field.node);
  if (map !== null) return { kind: 'map', map, entries: mapDraftOf(map, field.value) };
  return (
    offOrDraft(field) ??
    sourceDraft(field) ??
    tableDraftOf(field.node, field.value) ??
    riskDraftOf(field.node, field.value ?? field.resolved ?? field.node.default) ??
    fieldsDraftOf(field.node, field.value) ??
    simpleDraft(field.node, field.value)
  );
};

/** Whether a setting is the actions of autonomy of a config or a `watch` entry, which a table of their own edits. */
export const isActions = ({ path }: Pick<SettingField, 'path'>): boolean =>
  path.at(-2) === 'autonomy' && path.at(-1) === 'actions';

/** The command that sets the setting `key` in `scope`, for a value whose form has no control. */
export const setCommand = (scope: SettingScope, key: string): string =>
  `cedarloom config set --scope ${scope} ${key} '<value as JSON>'`;

// Whether the last row of a table went that takes no empty list.
const isEmptied = ({ node }: SettingField, draft: FieldDraft): boolean =>
  draft.kind === 'table' && draft.rows?.length === 0 && (node.minItems ?? 0) > 0;

// The value of a setting that is off or a value: none while it is on without one, as with an emptied list that takes no empty one.
const offOrValue = (field: SettingField, { form, on, inner, by }: OffOrDraft): JsonValue | undefined => {
  if (by === null) return field.value;
  if (!on) return form.off;
  const value = currentDraftValue(valueField(field, form), inner);
  return Array.isArray(value) && value.length < (form.value.minItems ?? 0) ? undefined : value;
};

/** The value a setting's control holds, undefined while it holds none of its kind. */
export const currentDraftValue = (field: SettingField, draft: FieldDraft): JsonValue | undefined => {
  if (draft.kind === 'map') return mapDraftValue(draft.map, draft.entries);
  if (draft.kind === 'table') return isEmptied(field, draft) ? undefined : tableValue(draft);
  if (draft.kind === 'risk') return riskValue(draft);
  if (draft.kind === 'fields') return fieldsValue(draft);
  if (draft.kind === 'offOr') return offOrValue(field, draft);
  if (draft.kind === 'token') return draft.touched ? tokenDraftValue(draft.forms, draft.source) : field.value;
  return simpleValue(field.node, draft);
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
    // A default of several parts has no space to break at.
    <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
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
  scope: SettingScope;
  value: JsonValue;
  send: () => void;
  cancel: () => void;
}): ReactNode => (
  <Paper withBorder p="sm" role="group" aria-label={text('ui.settings.ask.label')}>
    <Stack gap="xs" align="flex-start">
      <Text tabIndex={-1} ref={focused} style={{ overflowWrap: 'anywhere' }}>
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

/** The confirmation of a change of `field` by the write that makes it, which of a map names the one entry that changes. */
export const AskWrite = ({
  field,
  write: { path, value },
  ...ask
}: Omit<Parameters<typeof Ask>[0], 'value'> & { write: ReturnType<typeof settingWrite> }): ReactNode => (
  <Ask field={{ path, effects: field.effects }} value={value} {...ask} />
);

/**
 * Sends a setting's value, or null to remove it, and gives what the server refused it with, or null once made; the settings it
 * answers replace the read, in the order the saves ran. With `feature`, a switch of one, it is made once the features are read again.
 */
export const sendSetting = (
  client: Api,
  queries: QueryClient,
  { path, scope, value, feature = false }: { path: string[]; scope: SettingScope; value: JsonValue; feature?: boolean },
  clone?: string,
): Promise<unknown> =>
  inTurn('settings', async () => {
    const query = cloneQuery(clone);
    const { data, error, response } = await client.POST('/api/settings', {
      params: { query },
      body: { path, scope, value },
    });
    if (data === undefined) return error;
    const key = configKey('settings', clone);
    await queries.cancelQueries({ queryKey: key });
    queries.setQueryData<Received<SettingsRead>>(key, { answer: { data, response }, kept: null });
    void queries.invalidateQueries({ queryKey: ['overrides'] });
    if (path.join('.') === 'autonomy.level') void queries.invalidateQueries({ queryKey: ['autonomyFull'] });
    if (path[0] === 'models') await queries.invalidateQueries({ queryKey: ['agents'] });
    // A feature also switches by a key of another section, as alerts.enabled.
    else {
      const reread = queries.invalidateQueries({ queryKey: ['features'] });
      if (feature) await reread;
    }
    return null;
  });

/** Sends a setting as `sendSetting` does, and gives the text of its refusal, or null once made. */
export const saveSetting = async (...sent: Parameters<typeof sendSetting>): Promise<string | null> => {
  const refused = await sendSetting(...sent);
  return refused === null ? null : refusalText(refused);
};

/** Makes `writes` one after the other; the refusal of the first that is refused, or null once all are made. */
export const inOrder = <W,>(writes: readonly W[], make: (write: W) => Promise<string | null>): Promise<string | null> =>
  writes.reduce<Promise<string | null>>(async (before, write) => (await before) ?? make(write), Promise.resolve(null));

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

/** The line under an unsaved draft once the saved value changed under it: the draft stays. */
export const ChangedUnder = ({ value }: { value: JsonValue | undefined }): ReactNode => (
  <Text size="sm" c="dimmed" role="status" style={{ overflowWrap: 'anywhere' }}>
    {text('ui.settings.changed-under', { removed: String(value === undefined), value: worded(value ?? null) })}
  </Text>
);

/** The refusal of the last change, and the line that says the last one made is, with Undo while it is the page's last one. */
export const Outcome = ({
  change: { saving, last, undo, moved, ...question },
  field,
  scope,
}: {
  change: Pick<
    ReturnType<typeof useSettingChange>,
    'saving' | 'last' | 'undo' | 'moved' | 'cancelled' | 'undoCancelled'
  >;
  field: Pick<SettingField, 'path'>;
  scope: SettingScope;
}): ReactNode => {
  const { error, sending } = saving;
  if (sending) return null;
  const key = field.path.join('.');
  return (
    <>
      {error !== null && <Failed message={error} focus />}
      {last !== null && (
        <SavedLine key={last.count} name={key} undo={undo} focus={error === null && lineTakesFocus(last, question)}>
          {moved !== null && text('ui.settings.undo-changed', { key, ...moved })}
          {moved === null &&
            (last.undo
              ? text('ui.settings.undone', { key })
              : text('ui.settings.saved', { key, scope, removed: `${last.value === null}` }))}
        </SavedLine>
      )}
    </>
  );
};

// What Undo of the last change `last` writes while the scope holds `held`, or why there is none once the value changed
// since: Undo would overwrite that change. Until the read after the save arrives, the scope still holds what was before.
const undoOf = (held: JsonValue | undefined, last: (SettingChange & { before: JsonValue | undefined }) | null) => {
  const before = last?.undo === false ? last.before : undefined;
  if (before === undefined || sameSaved(held, last?.value) || sameSaved(held, before)) return { before, moved: null };
  return { before: undefined, moved: { removed: String(held === undefined), value: worded(held ?? null) } };
};

// Sends a change through `save`, and keeps the last one made with what the scope held before it, and whether it is the
// page's last one.
const useSentChange = (
  { path, scope, value: held, hidden }: Pick<SettingField, 'path' | 'scope' | 'value' | 'hidden'>,
  save: (value: JsonValue) => Promise<string | null>,
) => {
  const { isLast, mark } = useLastChange();
  // The last change made, which a later one that is refused or cancelled leaves, and what the scope held before it.
  const [last, setLast] = useState<(SettingChange & { before: JsonValue | undefined; count: number }) | null>(null);
  const saving = useRequest(async (change: SettingChange) => {
    const failed = await save(change.value);
    if (failed !== null) throw new Refused(failed);
    mark({ path, scope });
    const before = hidden ? undefined : (held ?? null);
    setLast((now) => ({ ...change, before, count: (now?.count ?? 0) + 1 }));
    return change;
  });
  return { isLast, last, saving };
};

/**
 * A change of a setting through `save`, which gives its refusal or null once made: `start` sends a value, or null to remove
 * the setting, and asks first where the setting affects security or merging; `made` runs after each change made, `last`. `undo`
 * writes what the field held before the page's last change, or removes it where it held nothing; null for another change and
 * for a secret, whose value the page never gets, and once the value changed since, which `moved` then words. `cancelled`: a question was, so the button it came from takes the focus back.
 */
export const useSettingChange = (
  { path, scope, effects, value: held, hidden }: Pick<SettingField, 'path' | 'scope' | 'effects' | 'value' | 'hidden'>,
  save: (value: JsonValue) => Promise<string | null>,
  made: (value: JsonValue) => void,
) => {
  // The change that affects security or merging and is asked about before it is sent.
  const [asked, setAsked] = useState<SettingChange | null>(null);
  const [cancelled, setCancelled] = useState<SettingChange | null>(null);
  const { isLast, last, saving } = useSentChange({ path, scope, value: held, hidden }, save);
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
  const { before, moved } = undoOf(held, isLast && asked === null && !saving.sending ? last : null);
  return {
    saving,
    last,
    reset,
    asked,
    moved,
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
  risk: 'now',
  map: 'button',
  table: 'button',
  fields: 'button',
  token: 'button',
  none: 'button',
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

// Whether a switch is on whose value is still to be entered, so there is nothing to save yet.
const isOpened = (field: SettingField, draft: FieldDraft): boolean =>
  draft.kind === 'offOr' && currentDraftValue(field, draft) === undefined;

// Whether the setting is off or a value, and off.
const isOff = (field: SettingField): boolean => {
  const held = initialDraft(field);
  return held.kind === 'offOr' && !held.on;
};

/** Gives the focus back to the control a change came from, which was disabled meanwhile, unless the focus moved on. */
export const useFocusBack = (busy: boolean) => {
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

// What rows send once one was added or removed: null where that takes the setting out, undefined while another row is not complete.
const rowsValue = (field: SettingField, next: FieldDraft): JsonValue | undefined =>
  isEmptied(field, next) ? null : currentDraftValue(field, next);

// Whether rows are as the scope holds them, none where it holds no value.
const areHeld = ({ value: held }: SettingField, rows: JsonValue): boolean =>
  held === undefined ? Object.keys(rows ?? {}).length === 0 : JSON.stringify(rows) === JSON.stringify(held);

// Whether what is typed changes nothing: it is blank where that is no value or nothing is held, or what the scope holds.
const isNoChange = (field: SettingField, draft: FieldDraft, value: JsonValue | undefined): boolean => {
  if (value !== undefined && (value !== '' || field.value !== undefined)) return !settingActions(field, value).showSave;
  const typed = typedIn(draft);
  return 'text' in typed && (typed.text ?? '').trim() === '';
};

// What is typed and not saved, over the value the scope held as the typing began; `tried`: it was sent or cannot be, so
// leaving the field again does not send it.
interface Typed {
  draft: FieldDraft;
  over: JsonValue | undefined;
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
  start: (value: JsonValue, byButton?: boolean) => void,
) => {
  const keep = (next: FieldDraft): void =>
    setTyped({ draft: next, tried: false, over: typed === null ? field.value : typed.over });
  // Sends rows of which one was added or removed; what else is typed in them stays until that is made.
  const sendRows = (next: FieldDraft, change: RowChange): void => {
    const rows = rowsValue(field, next);
    const held = rows !== undefined && areHeld(field, rows);
    if (held) setTyped(null);
    else if (typed !== null || rows === undefined) keep(next);
    if (held || rows === undefined) return;
    keepFocus(document.activeElement);
    start(rows, change === 'removed');
  };
  const onChange = (next: FieldDraft, change?: RowChange): void => {
    if (change !== undefined) {
      sendRows(next, change);
      return;
    }
    if (isOpened(field, next) || savesAs(field, next) !== 'now') {
      keep(next);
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

// Whether the scope's value changed under what is typed, to another than it: not by the control's own save.
const changedUnder = (field: SettingField, typed: Typed | null, value: JsonValue | undefined): boolean =>
  typed !== null && !field.hidden && !sameSaved(typed.over, field.value) && !sameSaved(value, field.value);

/** The setting as a change that is asked about or sent leaves it, so its control shows that change meanwhile. */
export const changedBy = (
  shown: SettingField,
  { saving, asked }: Pick<ReturnType<typeof useSettingChange>, 'saving' | 'asked'>,
): SettingField => {
  const pending = asked ?? (saving.sending ? saving.variables : undefined);
  return pending === undefined ? shown : { ...shown, value: pending.value ?? undefined };
};

// What is typed and not saved: whether it was left as no value of its kind, is rows of which one is not complete, or waits for Save.
const typedState = (field: SettingField, typed: Typed | null, value: JsonValue | undefined) => {
  if (typed === null) return { invalid: false, unfinished: false, waits: false };
  const { kind } = typedIn(typed.draft);
  const rows = kind === 'map' || kind === 'table';
  return {
    invalid: typed.tried && value === undefined,
    unfinished: rows && value === undefined,
    waits: savesAs(field, typed.draft) === 'button' && !isNoChange(field, typed.draft, value),
  };
};

/**
 * A setting's control that saves by itself, and the change it makes: a switch, a choice and a list save at once, a text or
 * number as its field is left, rows, a token's source or a secret list by its Save button, and a row that is removed or only a key at once.
 * `shown` is the setting with the value the control starts from. What was typed stays after a refusal; a switch or choice shows
 * what the scope holds.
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
  const { waits, ...problems } = typedState(field, typed, value);
  return {
    ...change,
    start,
    cancel: () => {
      if (savesAs(field, draft) !== 'button') drop();
      change.cancel();
    },
    drop,
    control: {
      field: shown,
      draft,
      disabled: busy,
      onChange,
      ending: { leave, drop },
      ...problems,
      under: !saving.sending && changedUnder(field, typed, value) ? { value: field.value } : null,
      save: waits && value !== undefined ? () => start(value, true) : null,
    },
  };
};

/** The control of a setting that saves by itself, with Save for one that has a button, and why what was typed is not sent. */
export const SavingControl = ({
  invalid,
  unfinished,
  save,
  under,
  ...control
}: Omit<ReturnType<typeof useSettingEdit>['control'], 'field'> &
  Pick<Parameters<typeof SettingControl>[0], 'field'>): ReactNode => (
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
    {unfinished && (
      <Text size="sm" c="dimmed" role="status">
        {text('ui.settings.unfinished')}
      </Text>
    )}
    {under !== null && <ChangedUnder value={under.value} />}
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
  read: SettingsRead;
  field: SettingField;
  scope: 'user' | 'host';
}

// A setting of the user config or of host.json: its typed control, what the file holds, what sets it over that and the link back to the default; security/merging asks first.
const Setting = ({ client, read, field, scope }: SettingProps): ReactNode => {
  const queries = useQueryClient();
  const write = (value: JsonValue) => settingWrite(read, scope, field, value);
  const { control, ...change } = useSettingEdit(field, field, (value) =>
    inOrder(settingWrites(read, scope, field, value), (one) => saveSetting(client, queries, { ...one, scope })),
  );
  const { asked, saving, start, confirm, cancel } = change;
  const id = useId();
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={field.path.join('.')}>
      <SettingName id={id} title={field.node.title} settingKey={field.path.join('.')} />
      <SavingControl
        {...control}
        field={{ ...control.field, headedBy: namedBy(id), command: setCommand(scope, field.path.join('.')) }}
      />
      <Held field={field} />
      {scope === 'user' ? <Overridden settingKey={field.path.join('.')} /> : <UserWins read={read} field={field} />}
      {asked !== null && (
        <AskWrite field={field} write={write(asked.value)} scope={scope} send={confirm} cancel={cancel} />
      )}
      {settingActions(field, undefined).showRemove && !holdsEntries(field) && (
        <Group>
          <BackLink
            name={field.path.join('.')}
            back={{ origin: 'default', value: field.node.default }}
            disabled={saving.sending || asked !== null}
            onClick={() => start(null)}
          />
        </Group>
      )}
      {asked === null && <Outcome change={change} field={field} scope={scope} />}
    </Stack>
  );
};

interface SectionProps {
  client: Api;
  read: SettingsRead;
  name: string;
  fields: SettingField[];
  forceOpen: boolean;
  /** What edits the group in place of a control per setting. */
  block?: ReactNode;
  actionsOf: (field: SettingField) => ReactNode;
}

// The Agents tab is the one editor of models.
const ModelsLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ tab: 'agents' }} {...props} />}>
    {text('ui.settings.models-link')}
  </Anchor>
);

// The Guards tab edits the guard's rules, so their row only counts those the config sets.
const GuardRules = ({ read }: { read: SettingsRead }): ReactNode => {
  const id = useId();
  const field = settingFields(read, 'user').find((one) => isOfGuardRules(one));
  if (field === undefined) return null;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label="guard.rules">
      <SettingName id={id} title={field.node.title} settingKey="guard.rules" />
      <Text size="sm" c="dimmed">
        {guardRulesText(field.value)}
      </Text>
      <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ tab: 'guards' }} {...props} />}>
        {text('ui.settings.guards-link')}
      </Anchor>
    </Stack>
  );
};

/** The link to the Triggers page, which edits the triggers, of the picked clone. */
export const TriggersLink = (): ReactNode => {
  const search = cloneQuery(use(CloneContext));
  return (
    <Anchor size="sm" renderRoot={(props) => <Link to="/triggers" search={search} {...props} />}>
      {text('ui.settings.triggers-link')}
    </Anchor>
  );
};

/** Whether the setting is the guard rules or of one of them, which the Guards tab edits. */
export const isOfGuardRules = ({ path }: SettingField): boolean => path[0] === 'guard' && path[1] === 'rules';

// What leads from a section to the page or tab that edits the settings it leaves out.
const OtherEditor = ({ name, read }: { name: string; read: SettingsRead }): ReactNode => {
  if (name === 'flow') return <TriggersLink />;
  return name === 'guard' && <GuardRules read={read} />;
};

// How many of a section's rows are set, blank for one that shows only its link.
const countOf = (rows: readonly SettingField[]): string => {
  const [section] = settingSections(rows);
  return section === undefined ? '' : text('ui.settings.section-count', { set: section.setCount, total: rows.length });
};

// Collapsible section for one top-level key, with its count, effects, description and fields.
const Section = ({ client, read, name, fields, forceOpen, block, actionsOf }: SectionProps): ReactNode => {
  const id = `settings-${name}`;
  const top = settingSection(read.schema, name, 'user');
  const rows = fields.filter((field) => !onTriggersPage(field) && !isOfGuardRules(field));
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
      {name === 'models' ? <ModelsLink /> : block}
      {name !== 'models' &&
        block === undefined &&
        rows.map((field) => {
          const key = field.path.join('.');
          if (isActions(field)) return <Fragment key={key}>{actionsOf(field)}</Fragment>;
          return <Setting key={key} client={client} read={read} field={field} scope="user" />;
        })}
      <OtherEditor name={name} read={read} />
    </FoldSection>
  );
};

interface SettingsFormProps {
  client: Api;
  read: SettingsRead;
  /** The key the search starts filtered to. */
  field?: string | undefined;
  /** What edits a whole group, by its top-level key. */
  blocks: Partial<Record<string, ReactNode>>;
  /** What edits the actions of a `watch` entry. */
  actionsOf: (field: SettingField) => ReactNode;
}

/**
 * The All settings tab, every setting of the user config: schema-driven typed inputs (toggle, enum, number, text, list),
 * searchable and collapsible sections and a set-only filter, saving at once with Undo through `cedarloom config set`, with
 * security/merge confirmations. A setting some project or organization sets itself names them. The limits of this computer,
 * which host.json holds, come last.
 */
export const SettingsForm = ({ client, read, field, blocks, actionsOf }: SettingsFormProps): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  const [setOnly, setSetOnly] = useState(false);
  const isLast = useIsLast();
  const visible = (scope: SettingScope): SettingField[] => {
    const all = settingFields(read, scope);
    const shown = new Set(filterSettingFields(all, { query, setOnly }));
    // The setting changed last stays with its Undo, also once it is no longer set.
    return filterSettingFields(all, { query, setOnly: false }).filter((one) => shown.has(one) || isLast(one));
  };
  const sections = settingSections(visible('user'));
  const host = visible('host');
  const forceOpen = query.trim() !== '';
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
      {sections.length + host.length === 0 && <Text c="dimmed">{text('ui.settings.no-matches')}</Text>}
      {sections.map(({ name, fields }) => (
        <Section
          key={name}
          client={client}
          read={read}
          name={name}
          fields={fields}
          forceOpen={forceOpen}
          block={blocks[name]}
          actionsOf={actionsOf}
        />
      ))}
      {(host.length > 0 || read.host.error !== null) && (
        <HostSection read={read} fields={host} forceOpen={forceOpen}>
          {(limit) => <Setting key={limit.path.join('.')} client={client} read={read} field={limit} scope="host" />}
        </HostSection>
      )}
    </Stack>
  );
};
