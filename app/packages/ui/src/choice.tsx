import { NativeSelect } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A select named `name` of `values`, each shown by `label`; it answers only a value of them. */
export const Choice = <T extends string>({
  name,
  value,
  values,
  label,
  choose,
  disabled = false,
}: {
  name: string;
  value: T;
  values: readonly T[];
  label: (value: T) => string;
  choose: (value: T) => void;
  disabled?: boolean;
}): ReactNode => (
  <NativeSelect
    label={name}
    value={value}
    disabled={disabled}
    data={values.map((option) => ({ value: option, label: label(option) }))}
    onChange={(event) => {
      const picked = values.find((option) => option === event.currentTarget.value);
      if (picked !== undefined) choose(picked);
    }}
  />
);

/** The window select of a view: one of `windows`, each shown as its span. */
export const WindowChoice = <T extends string>({
  name,
  since,
  windows,
  choose,
}: {
  name: string;
  since: T;
  windows: readonly T[];
  choose: (value: T) => void;
}): ReactNode => (
  <Choice
    name={name}
    value={since}
    values={windows}
    label={(value) => text('ui.choices.since', { since: value })}
    choose={choose}
  />
);
