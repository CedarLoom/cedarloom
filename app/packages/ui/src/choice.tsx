import { NativeSelect } from '@mantine/core';
import type { ReactNode } from 'react';

/** A select named `name` of `values`, each shown by `label`; it answers only a value of them. */
export const Choice = <T extends string>({
  name,
  value,
  values,
  label,
  choose,
}: {
  name: string;
  value: T;
  values: readonly T[];
  label: (value: T) => string;
  choose: (value: T) => void;
}): ReactNode => (
  <NativeSelect
    label={name}
    value={value}
    data={values.map((option) => ({ value: option, label: label(option) }))}
    onChange={(event) => {
      const picked = values.find((option) => option === event.currentTarget.value);
      if (picked !== undefined) choose(picked);
    }}
  />
);
