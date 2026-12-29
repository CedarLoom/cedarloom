import { type JsonValue, sameSaved, type SettingField, type SettingsRead } from '@cedarloom/core';
import { Button, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { focused, refusalText } from './load.tsx';
import { text } from './message.ts';
import { Question } from './question.tsx';
import { RefusedLine, SavedLine } from './said.tsx';
import { useFocusBack, useSettingChange } from './setting-change.tsx';
import { changedBy } from './settings-form.tsx';

/** Where a setting that is asked about is kept: what a new read holds of it, in `clone` where one is named, and its write, which gets the values just read and gives the refusal or null. */
export interface Kept {
  clone?: string | undefined;
  heldIn: (values: SettingsRead['values']) => JsonValue | undefined;
  write: (over: JsonValue | undefined, value: JsonValue, values: SettingsRead['values']) => Promise<string | null>;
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
    async (value, made) => {
      const { data, error } = await client.GET('/api/settings', { params: { query: cloneQuery(clone) } });
      if (data === undefined) return refusalText(error);
      const now = heldIn(data.values);
      if (!sameSaved(made ?? over, now)) {
        void queries.invalidateQueries({ queryKey: ['settings'] });
        return text('ui.autonomy.stale');
      }
      return write(now, value, data.values);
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
  /** Whether a question stands under the control and leaves the focus there, as the next pick may follow; its place then announces it. */
  isQuiet?: boolean;
}

const AskedChangeQuestion = ({
  change: { over, stale, confirm, cancel },
  asked,
  words,
  blocked,
  isQuiet,
}: Pick<BarProps, 'change' | 'words' | 'blocked' | 'isQuiet'> & {
  asked: NonNullable<AskedChange['asked']>;
}): ReactNode => {
  const problem = stale ? text('ui.autonomy.stale') : (blocked ?? null);
  const prompt = problem ?? words({ ...asked, before: over, isAsked: true });
  if (isQuiet !== true)
    return (
      <Question
        label={text('ui.settings.ask.label')}
        prompt={prompt}
        sending={false}
        disabled={problem !== null}
        confirmLabel={text('ui.settings.confirm')}
        onConfirm={confirm}
        onCancel={cancel}
      >
        {null}
      </Question>
    );
  return (
    <div className="autonomy-said" role="group" aria-label={text('ui.settings.ask.label')}>
      <Text size="sm" tabIndex={-1} ref={asked.undo ? focused : undefined}>
        {prompt}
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

// What the change came to, in the line under the title.
const ChangeSaid = ({ change, name, words }: Pick<BarProps, 'change' | 'name' | 'words'>): ReactNode => {
  const { saving, last, isLast, undo, moved, cancelled, undoCancelled } = change;
  const { error } = saving;
  return (
    <>
      {last !== null && isLast && (
        <SavedLine key={last.count} name={name} undo={undo} focus={error === null && (!cancelled || undoCancelled)}>
          {moved === null
            ? `${words({ ...last, isAsked: false })} ${text('ui.settings.holds', { from: 'now' })}`
            : text('ui.autonomy.moved')}
        </SavedLine>
      )}
      {error !== null && <RefusedLine message={error} focus />}
    </>
  );
};

/** The place under a control: a hint, or its question where the next pick may follow; else that stands in the side column. Nothing moves. */
export const ChangeBar = ({ hint, name, ...question }: BarProps): ReactNode => {
  const { change, words, isQuiet } = question;
  const { asked, saving } = change;
  return (
    <>
      {asked !== null && <AskedChangeQuestion asked={asked} {...question} />}
      {(asked === null || isQuiet !== true) && (
        <Text size="sm" c="dimmed">
          {hint}
        </Text>
      )}
      {asked === null && !saving.sending && <ChangeSaid change={change} name={name} words={words} />}
    </>
  );
};
