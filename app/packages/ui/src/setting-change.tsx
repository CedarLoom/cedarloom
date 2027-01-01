import {
  type Finding,
  type JsonValue,
  type SettingField,
  type SettingScope,
  type SettingsRead,
  sameSaved,
} from '@cedarloom/core';
import { Text } from '@mantine/core';
import { type QueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { valueText } from './back-link.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { inTurn } from './in-turn.ts';
import { type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { errorText, Refused, useRequest } from './request.ts';
import { type Carried, RefusedLine, SavedLine, useCarry, useLastChange } from './said.tsx';
import { LooserQuestion } from './setting-question.tsx';
import { type Loosening, loosening } from './setting-rank.ts';
import { valueAt } from './setting-rows.ts';

/** Whether a write still holds as its turn comes, after every save before it. */
export type When = () => Promise<boolean>;

/**
 * Sends a setting's value, or null to remove it, and gives what the server refused it with, or null once made; the settings it
 * answers replace the read, in the order the saves ran. With `feature`, a switch of one, it is made once the features are read again.
 * With `when`, asked in its turn, it is sent only where that holds.
 */
export const sendSetting = (
  client: Api,
  queries: QueryClient,
  {
    path,
    scope,
    value,
    feature = false,
    when,
  }: { path: string[]; scope: SettingScope; value: JsonValue; feature?: boolean; when?: When | undefined },
  clone?: string,
): Promise<unknown> =>
  inTurn('settings', async () => {
    if (when !== undefined && !(await when())) return null;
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

/**
 * Whether the line of the change `last` takes the focus, as what had it is gone; after a cancelled question only for one about
 * Undo. With `controlStays`, as a switch does, a removed value takes no control away.
 */
export const lineTakesFocus = (
  { undo, value, byButton }: SettingChange,
  { cancelled, undoCancelled }: { cancelled: boolean; undoCancelled: boolean },
  controlStays = false,
): boolean => (cancelled ? undoCancelled : undo || (value === null && !controlStays) || byButton);

/** The line under an unsaved draft once the saved value changed under it: the draft stays. */
export const ChangedUnder = ({ value }: { value: JsonValue | undefined }): ReactNode => (
  <Text size="sm" c="dimmed" role="status" style={{ overflowWrap: 'anywhere' }}>
    {text('ui.settings.changed-under', { removed: String(value === undefined), value: valueText(value ?? null) })}
  </Text>
);

// The settings a task reads as it starts.
const READ_AT_START: ReadonlySet<string> = new Set(['models', 'grades', 'workers', 'workerPermissionMode']);

/** From when a change of the setting `path` holds. */
export const holdsFrom = ([top = '']: readonly string[]): string =>
  text('ui.settings.holds', { from: READ_AT_START.has(top) ? 'tasks' : 'now' });

/** The refusal of a change, null once made, and what a made one left to look at. */
type Answer = string | null | { refused: string | null; findings?: readonly Finding[] };

/**
 * Makes a change of a setting by its `save`. With `over`, the setting must hold that still, as for an Undo on another page,
 * which no longer follows what the setting holds.
 */
export type Save = (value: JsonValue, over?: JsonValue) => Promise<Answer>;

const answered = (answer: Answer): Exclude<Answer, string | null> =>
  answer === null || typeof answer === 'string' ? { refused: answer } : answer;

/** Why an Undo that would write over `over` is none, as the setting `key` holds `held` by now; null where it is one. */
export const changedSince = (key: string, held: JsonValue | undefined, over: JsonValue): string | null =>
  sameSaved(held, over)
    ? null
    : text('ui.settings.undo-changed', { key, removed: String(held === undefined), value: valueText(held ?? null) });

/** Runs `write` where the config still holds `over` at `path`, asked anew; at once without `over`. */
export const whileHeld = async (
  client: Api,
  { path, scope, clone }: { path: readonly string[]; scope: SettingScope; clone: string | undefined },
  over: JsonValue | undefined,
  write: () => Promise<string | null>,
): Promise<string | null> => {
  if (over === undefined) return write();
  const { data, error } = await client.GET('/api/settings', { params: { query: cloneQuery(clone) } });
  if (data === undefined) return refusalText(error);
  const held = valueAt(scope === 'host' ? data.host.values : data.values[scope], path);
  return changedSince(path.join('.'), held, over) ?? write();
};

/** What the lines call a setting, its key without one, and what says that a value is saved, in place of the config it is saved in. */
export interface Wording {
  name?: string;
  words?: (value: JsonValue) => string;
}

// That the setting is saved with `value`, or removed, and from when that holds.
const savedText = (
  { path, scope }: Pick<SettingField, 'path' | 'scope'>,
  value: JsonValue,
  { name, words }: Wording,
): string => {
  const key = name ?? path.join('.');
  const saved =
    words?.(value) ?? text('ui.settings.saved', { key, scope: scope ?? 'user', removed: `${value === null}` });
  return `${saved} ${holdsFrom(path)}`;
};

/** The refusal of the last change, and that the page's last one is made and from when it holds, with Undo, both in the line under the title. */
export const Outcome = ({
  change: { saving, last, isLast, undo, moved, ...question },
  field,
  scope,
}: {
  change: Pick<
    ReturnType<typeof useSettingChange>,
    'saving' | 'last' | 'isLast' | 'undo' | 'moved' | 'cancelled' | 'undoCancelled'
  >;
  field: Pick<SettingField, 'path'> & Wording & { controlStays?: boolean };
  scope: SettingScope;
}): ReactNode => {
  const { error, sending } = saving;
  if (sending) return null;
  const key = field.name ?? field.path.join('.');
  const line = (): string => {
    if (last === null) return '';
    if (moved !== null) return text('ui.settings.undo-changed', { key, ...moved });
    // The row names the setting already.
    if (last.undo) return text('ui.settings.undone-here');
    const saved =
      field.words?.(last.value) ?? text('ui.settings.saved-here', { scope, removed: `${last.value === null}` });
    return `${saved} ${holdsFrom(field.path)}`;
  };
  return (
    <>
      {last !== null && isLast && (
        <SavedLine
          key={last.count}
          name={key}
          undo={undo}
          findings={last.findings ?? []}
          focus={error === null && lineTakesFocus(last, question, field.controlStays)}
        >
          {line()}
        </SavedLine>
      )}
      {error !== null && <RefusedLine message={error} focus />}
    </>
  );
};

// What Undo of the last change `last` writes while the scope holds `held`, or why there is none once the value changed
// since: Undo would overwrite that change. Until the read after the save arrives, the scope still holds what was before.
const undoOf = (
  { value: held, unknown }: Pick<Changing, 'value' | 'unknown'>,
  last: (SettingChange & { before: JsonValue | undefined }) | null,
) => {
  const before = last?.undo === false ? last.before : undefined;
  if (before === undefined || unknown || sameSaved(held, last?.value) || sameSaved(held, before))
    return { before, moved: null };
  return { before: undefined, moved: { removed: String(held === undefined), value: valueText(held ?? null) } };
};

// A setting that changes, and what the lines about it say.
type Changing = Pick<SettingField, 'path' | 'scope' | 'effects' | 'value' | 'hidden'> &
  Wording & {
    /** The value that applies without the scope's own: a value equal to it is not stored. */
    inherited?: JsonValue | undefined;
    /** What applies without the scope's own value, where that is not `inherited`. */
    applies?: JsonValue | undefined;
    /** What the question calls it, its key without one. */
    title?: string | undefined;
    /** The user's own levels of autonomy, for a setting that names one. */
    levels?: JsonValue | undefined;
    rate?: Rate;
    /** Whether the page cannot tell what the scope holds, so a change has no Undo. */
    unknown?: boolean;
  };

/** What a change of the scope's own value from `from` to `to`, null for none, loosens; null where it asks nothing. */
export type Rate = (from: JsonValue, to: JsonValue) => Loosening | null;

/** A change that is asked about: what applies before and after it and what that loosens. */
interface AskedChange extends SettingChange {
  from: JsonValue;
  to: JsonValue;
  loosens: Loosening;
}

// The change from the own value `from` to `to` as the question names it, null where it asks nothing. A hidden value counts as one.
const askedOf = (
  { inherited = null, applies = inherited, hidden, levels, rate, ...field }: Changing,
  from: JsonValue | undefined,
  to: JsonValue,
): Pick<AskedChange, 'from' | 'to' | 'loosens'> | null => {
  const [before, after] = [from ?? (hidden ? true : applies), to ?? applies];
  const loosens = rate === undefined ? loosening(field, before, after, levels) : rate(from ?? null, to);
  return loosens && { from: before, to: after, loosens };
};

/** The question before the change `asked` of a setting, at its row; `children` stand below its words. */
export const Ask = ({
  field: { path, title, name = path.join('.') },
  children,
  ...asked
}: {
  field: Pick<Changing, 'path' | 'title' | 'name'>;
  children?: ReactNode;
} & Omit<Parameters<typeof LooserQuestion>[0], 'field'>): ReactNode => (
  <LooserQuestion field={{ path, name: title ?? name }} {...asked}>
    {children}
  </LooserQuestion>
);

// What a change to `value` writes: null, which removes the own value, where it is the inherited one; undefined for
// nothing, as where the scope holds no value to remove.
const stored = ({ inherited, value: held, hidden }: Changing, value: JsonValue): JsonValue | undefined => {
  if (inherited === undefined || !sameSaved(value, inherited)) return value;
  return held === undefined && !hidden ? undefined : null;
};

// Whether a change took the one before it back, as by an Undo that writes what its field already names as the value.
const isBack = ({ undo, value }: SettingChange, before: JsonValue | undefined): boolean =>
  undo || (before !== undefined && sameSaved(before, value));

// The change of `field` to `value` as the next page says it, with an Undo that asks as one by hand does.
const carriedOf = (
  field: Changing,
  change: SettingChange & { findings?: readonly Finding[] | undefined },
  before: JsonValue | undefined,
  save: Save,
): Carried => {
  const { path, scope = 'user', name = path.join('.') } = field;
  if (isBack(change, before)) return { name, words: text('ui.settings.undone', { key: name }), undo: null };
  const asked = before === undefined ? null : askedOf(field, change.value ?? undefined, before);
  return {
    name,
    words: savedText(field, change.value, field),
    ...(change.findings && { findings: change.findings }),
    undo:
      before === undefined
        ? null
        : {
            run: async () => answered(await save(before, change.value)).refused,
            ask:
              asked &&
              ((send, cancel) => <Ask field={field} scope={scope} asked={asked} confirm={send} cancel={cancel} />),
          },
  };
};

// Sends a change through `save`, and keeps the last one made with what the scope held before it, and whether it is the
// page's last one. A page that is left hands it, or why it failed, to the next.
const useSentChange = (field: Changing, save: Save) => {
  const { path, scope, value: held, hidden, unknown, name = path.join('.') } = field;
  const { isLast, mark } = useLastChange();
  // The last change made, which a later one that is refused or cancelled leaves, and what the scope held before it.
  const [last, setLast] = useState<
    (SettingChange & { before: JsonValue | undefined; findings?: readonly Finding[] | undefined; count: number }) | null
  >(null);
  const carry = useCarry(
    last !== null && isLast && !isBack(last, last.before) ? carriedOf(field, last, last.before, save) : null,
  );
  const fail = (why: string): void => carry({ name, words: `${name}: ${why}`, failed: true, undo: null });
  const saving = useRequest(async (change: SettingChange) => {
    const { refused, findings } = answered(
      await save(change.value).catch((error: unknown) => {
        fail(error instanceof Error ? errorText(error) : refusalText(undefined));
        throw error;
      }),
    );
    if (refused !== null) {
      fail(refused);
      throw new Refused(refused);
    }
    mark({ path, scope });
    const before = hidden || unknown ? undefined : (held ?? null);
    const made = { ...change, findings };
    carry(carriedOf(field, made, before, save));
    setLast((now) => ({ ...made, before, count: (now?.count ?? 0) + 1 }));
    return change;
  });
  return { isLast, last, saving };
};

/**
 * A change of a setting through `save`: `start` sends a value, or null to remove
 * the setting, and asks first where that is looser; `made` runs after each change made, `last`. `undo`
 * writes what the field held before the page's last change, or removes it where it held nothing; null for another change and
 * for a secret, whose value the page never gets, and once the value changed since, which `moved` then words. `cancelled`: a question was, so the button it came from takes the focus back.
 */
export const useSettingChange = (field: Changing, save: Save, made: (value: JsonValue) => void) => {
  const { value: held } = field;
  // The looser change that is asked about before it is sent.
  const [asked, setAsked] = useState<AskedChange | null>(null);
  const [cancelled, setCancelled] = useState<SettingChange | null>(null);
  const { isLast, last, saving } = useSentChange(field, save);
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
    const looser = askedOf(field, held, change.value);
    if (looser === null) void send(change);
    else setAsked({ ...change, ...looser });
  };
  const cancel = (): void => {
    setCancelled(asked);
    setAsked(null);
  };
  const { before, moved } = undoOf(field, isLast && asked === null && !saving.sending ? last : null);
  return {
    saving,
    last,
    isLast,
    reset,
    asked,
    moved,
    cancelled: cancelled !== null,
    undoCancelled: cancelled?.undo === true,
    start: (value: JsonValue, byButton = false) => {
      const written = stored(field, value);
      if (written !== undefined) {
        request({ value: written, undo: false, byButton });
        return;
      }
      // Nothing to write is a change made: what was typed or opened goes.
      reset();
      made(value);
    },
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
