import { type JsonValue, sameSaved, type SettingField, type SettingsRead } from '@cedarloom/core';
import { Button, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { Failed, focused, refusalText } from './load.tsx';
import { text } from './message.ts';
import { changedBy, useFocusBack, useSettingChange } from './settings-form.tsx';
import { SavedLine } from './undo.tsx';

/** Where a setting that is asked about is kept: what a new read holds of it, in `clone` where one is named, and its write, which gives the refusal or null. */
export interface Kept {
  clone?: string | undefined;
  heldIn: (values: SettingsRead['values']) => JsonValue | undefined;
  write: (over: JsonValue | undefined, value: JsonValue) => Promise<string | null>;
}

/**
 * A change of a setting that is asked about first, and the value the page shows meanwhile. It is written as it was asked about, by
 * `write`: `over` is what the config held then, and `stale` that it holds something else since. The config is read once more before the
 * write, which a change this page has not seen yet refuses.
 */
export const useAskedChange = (client: Api, field: SettingField, { clone, heldIn, write }: Kept) => {
  const queries = useQueryClient();
  const [over, setOver] = useState(field.value);
  const change = useSettingChange(
    field,
    async (value) => {
      const { data, error } = await client.GET('/api/settings', { params: { query: cloneQuery(clone) } });
      if (data === undefined) return refusalText(error);
      const now = heldIn(data.values);
      if (!sameSaved(over, now)) {
        void queries.invalidateQueries({ queryKey: ['settings'] });
        return text('ui.autonomy.stale');
      }
      return write(now, value);
    },
    () => undefined,
  );
  const { asked, saving, start, undo } = change;
  const busy = saving.sending || asked !== null;
  const keepFocus = useFocusBack(busy);
  const from = (run: () => void): void => {
    setOver(field.value);
    keepFocus(document.activeElement);
    run();
  };
  return {
    ...change,
    busy,
    over,
    stale: asked !== null && !sameSaved(over, field.value),
    value: changedBy(field, change).value,
    start: (value: JsonValue) => from(() => start(value)),
    undo: undo === null ? null : () => from(undo),
  };
};
export type AskedChange = ReturnType<typeof useAskedChange>;

/** A change to put in words: from what to what, whether it takes the last one back, and whether it is only asked about. */
export interface Said {
  before: JsonValue | undefined;
  value: JsonValue;
  undo: boolean;
  isAsked: boolean;
}

interface BarProps {
  change: AskedChange;
  /** The setting, as Undo names it. */
  name: string;
  words: (said: Said) => string;
  /** Why the change cannot be made, null where it can. */
  blocked?: string | null;
  /** What shows while there is no change. */
  hint: string;
  /** Whether a question leaves the focus where it is, as the next pick may follow; its place then announces it. */
  isQuiet?: boolean;
}

const Question = ({
  change: { over, stale, confirm, cancel },
  asked,
  words,
  blocked,
  isQuiet,
}: Pick<BarProps, 'change' | 'words' | 'blocked' | 'isQuiet'> & {
  asked: NonNullable<AskedChange['asked']>;
}): ReactNode => {
  const problem = stale ? text('ui.autonomy.stale') : (blocked ?? null);
  return (
    <div className="autonomy-said" role="group" aria-label={text('ui.settings.ask.label')}>
      <Text
        size="sm"
        role={isQuiet === true ? undefined : 'status'}
        tabIndex={-1}
        ref={isQuiet === true && !asked.undo ? undefined : focused}
      >
        {problem ?? words({ ...asked, before: over, isAsked: true })}
      </Text>
      <Button
        size="compact-sm"
        aria-disabled={problem !== null}
        {...(problem === null ? { onClick: confirm } : { 'data-disabled': true })}
      >
        {text('ui.settings.confirm')}
      </Button>
      <Button size="compact-sm" variant="default" onClick={cancel}>
        {text('ui.feature.cancel')}
      </Button>
    </div>
  );
};

/** The place under a control that asks about its change, then says it is saved, with Undo, or why not. It lies over the page, so nothing moves. */
export const ChangeBar = ({ hint, name, ...question }: BarProps): ReactNode => {
  const { change, words } = question;
  const { asked, saving, last, undo, moved, cancelled, undoCancelled } = change;
  if (asked !== null) return <Question asked={asked} {...question} />;
  if (saving.sending || (saving.error === null && last === null))
    return (
      <Text size="sm" c="dimmed">
        {hint}
      </Text>
    );
  return (
    <div className="autonomy-said">
      {saving.error !== null && <Failed message={saving.error} focus />}
      {last !== null && (
        <SavedLine
          key={last.count}
          name={name}
          undo={undo}
          focus={saving.error === null && (!cancelled || undoCancelled)}
        >
          {moved === null ? words({ ...last, isAsked: false }) : text('ui.autonomy.moved')}
        </SavedLine>
      )}
    </div>
  );
};
