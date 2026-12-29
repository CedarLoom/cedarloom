import { type JsonValue, sameSaved, type SettingField, type SettingsRead } from '@cedarloom/core';
import { Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { refusalText } from './load.tsx';
import { text } from './message.ts';
import { RefusedLine, SavedLine } from './said.tsx';
import { lineTakesFocus, type Rate, useFocusBack, useSettingChange } from './setting-change.tsx';
import { SettingQuestion } from './setting-question.tsx';
import { changedBy } from './settings-form.tsx';

/** Where a setting that is asked about is kept: what a new read holds of it, in `clone` where one is named, and its write, which gets the values just read and gives the refusal or null. */
export interface Kept {
  clone?: string | undefined;
  heldIn: (values: SettingsRead['values']) => JsonValue | undefined;
  write: (over: JsonValue | undefined, value: JsonValue, values: SettingsRead['values']) => Promise<string | null>;
  /** What a change loosens, where the setting alone does not tell. */
  rate?: Rate;
}

/**
 * A change of a setting that is asked about first where it is looser, and the value the page shows meanwhile. It is written as it was made, by
 * `write`: `over` is what the config held then, and `stale` that it holds something else since. The config is read once more before the
 * write, which a change this page has not seen yet refuses.
 */
export const useAskedChange = (client: Api, field: SettingField, { clone, heldIn, write, rate }: Kept) => {
  const queries = useQueryClient();
  const [over, setOver] = useState(field.value);
  const change = useSettingChange(
    { ...field, ...(rate !== undefined && { rate }) },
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
    /** `stays`: the control it comes from is still there once it is made, so the focus stays on it. */
    start: (value: JsonValue, stays = false) => from(() => start(value, !stays)),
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
  /** What shows under the control. */
  hint: string;
}

/** The question before a looser change that `words` puts in words, null for none; it stands in the `.asked-at` of the row it is about. */
export const AskedChangeQuestion = ({
  change: { asked, over, stale, confirm, cancel },
  words,
  values,
  staysOut,
  children,
}: Pick<BarProps, 'change' | 'words'> &
  Pick<Parameters<typeof SettingQuestion>[0], 'values' | 'staysOut' | 'children'>): ReactNode => {
  if (asked === null) return null;
  const { why, critical } = asked.loosens;
  return (
    <SettingQuestion
      title={words({ ...asked, before: over, isAsked: true })}
      values={values}
      about={text('ui.settings.ask.about', { why, critical: String(critical) })}
      critical={critical}
      problem={stale ? text('ui.autonomy.stale') : null}
      confirmLabel={text('ui.settings.ask.confirm', { does: 'change', value: '' })}
      keepLabel={text('ui.settings.ask.keep', { does: 'change', value: '' })}
      staysOut={staysOut === true && !asked.undo}
      confirm={confirm}
      keep={cancel}
    >
      {children}
    </SettingQuestion>
  );
};

// What the change came to, in the line under the title.
const ChangeSaid = ({ change, name, words }: Omit<BarProps, 'hint'>): ReactNode => {
  const { saving, last, isLast, undo, moved } = change;
  const { error } = saving;
  return (
    <>
      {last !== null && isLast && (
        <SavedLine key={last.count} name={name} undo={undo} focus={error === null && lineTakesFocus(last, change)}>
          {moved === null
            ? `${words({ ...last, isAsked: false })} ${text('ui.settings.holds', { from: 'now' })}`
            : text('ui.autonomy.moved')}
        </SavedLine>
      )}
      {error !== null && <RefusedLine message={error} focus />}
    </>
  );
};

/** What the last change came to, nothing while one is asked about or sent. */
export const ChangeNote = (said: Omit<BarProps, 'hint'>): ReactNode => {
  const { asked, saving } = said.change;
  return asked === null && !saving.sending && <ChangeSaid {...said} />;
};

/** The hint under a control, and what its last change came to. */
export const ChangeBar = ({ hint, ...said }: BarProps): ReactNode => (
  <>
    <Text size="sm" c="dimmed">
      {hint}
    </Text>
    <ChangeNote {...said} />
  </>
);
