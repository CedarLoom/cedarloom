import { type JsonValue, type SettingField, type SettingScope, type SettingsRead, sameSaved } from '@cedarloom/core';
import { Text } from '@mantine/core';
import { type QueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { valueText } from './back-link.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { inTurn } from './in-turn.ts';
import { type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { Refused, useRequest } from './request.ts';
import { settingWrite } from './setting-map.ts';
import { Question } from './question.tsx';
import { RefusedLine, SavedLine, useLastChange } from './said.tsx';

/** A switch as the messages choose its word, any other value as a reader reads it. */
export const worded = (value: JsonValue): string => (typeof value === 'boolean' ? String(value) : valueText(value));

/** The question before a change that affects security or merging, in the side column: what it sets where, what it affects, and `children` below. */
export const Ask = ({
  field,
  scope,
  value,
  send,
  cancel,
  children,
}: {
  field: Pick<SettingField, 'path' | 'effects'>;
  scope: SettingScope;
  value: JsonValue;
  send: () => void;
  cancel: () => void;
  children?: ReactNode;
}): ReactNode => (
  <Question
    label={text('ui.settings.ask.label')}
    prompt={text('ui.settings.ask', {
      key: field.path.join('.'),
      value: JSON.stringify(value),
      removed: String(value === null),
      scope,
      effects: field.effects.join(' '),
    })}
    sending={false}
    confirmLabel={text('ui.settings.confirm')}
    onConfirm={send}
    onCancel={cancel}
  >
    {children}
  </Question>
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

// The settings a task reads as it starts.
const READ_AT_START: ReadonlySet<string> = new Set(['models', 'grades', 'workers', 'workerPermissionMode']);

/** From when a change of the setting `path` holds. */
export const holdsFrom = ([top = '']: readonly string[]): string =>
  text('ui.settings.holds', { from: READ_AT_START.has(top) ? 'tasks' : 'now' });

/** The refusal of the last change, and that the page's last one is made and from when it holds, with Undo, both in the line under the title. */
export const Outcome = ({
  change: { saving, last, isLast, undo, moved, ...question },
  name,
  words,
  field,
  scope,
}: {
  change: Pick<
    ReturnType<typeof useSettingChange>,
    'saving' | 'last' | 'isLast' | 'undo' | 'moved' | 'cancelled' | 'undoCancelled'
  >;
  /** What the lines call the setting, its key without one. */
  name?: string;
  /** What says that a value is saved, in place of the config it is saved in. */
  words?: string;
  field: Pick<SettingField, 'path'>;
  scope: SettingScope;
}): ReactNode => {
  const { error, sending } = saving;
  if (sending) return null;
  const key = name ?? field.path.join('.');
  const line = (): string => {
    if (last === null) return '';
    if (moved !== null) return text('ui.settings.undo-changed', { key, ...moved });
    if (last.undo) return text('ui.settings.undone', { key });
    const saved = words ?? text('ui.settings.saved', { key, scope, removed: `${last.value === null}` });
    return `${saved} ${holdsFrom(field.path)}`;
  };
  return (
    <>
      {last !== null && isLast && (
        <SavedLine key={last.count} name={key} undo={undo} focus={error === null && lineTakesFocus(last, question)}>
          {line()}
        </SavedLine>
      )}
      {error !== null && <RefusedLine message={error} focus />}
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
    isLast,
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
