import { NativeSelect } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A select of `values`, each shown by `label`; it answers only a value of them. */
export const Choice = <T extends string>({
  filter,
  value,
  values,
  label,
  choose,
}: {
  filter: 'repo' | 'model' | 'status' | 'period' | 'sort' | 'window';
  value: T;
  values: readonly T[];
  label: (value: T) => string;
  choose: (value: T) => void;
}): ReactNode => (
  <NativeSelect
    label={text('ui.tasks.filter', { filter })}
    value={value}
    data={values.map((option) => ({ value: option, label: label(option) }))}
    onChange={(event) => {
      const picked = values.find((option) => option === event.currentTarget.value);
      if (picked !== undefined) choose(picked);
    }}
  />
);
