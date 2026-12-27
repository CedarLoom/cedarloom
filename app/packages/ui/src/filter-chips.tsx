import './filter-chips.css';
import { Chip, Group } from '@mantine/core';
import type { ReactNode } from 'react';

/** One filter as chips named `name`, each value as `label` writes it; none is on where `picked` is not among them. */
export const FilterChips = <T extends string>({
  name,
  values,
  picked,
  label,
  pick,
}: {
  name: string;
  values: readonly T[];
  picked: string;
  label: (value: T) => string;
  pick: (value: T) => void;
}): ReactNode => (
  <Chip.Group
    value={picked}
    onChange={(value) => {
      const found = values.find((one) => one === value);
      if (found !== undefined) pick(found);
    }}
  >
    <Group gap="xs" className="filter-chips" role="radiogroup" aria-label={name}>
      {values.map((value) => (
        <Chip key={value} value={value} size="sm" variant="outline">
          {label(value)}
        </Chip>
      ))}
    </Group>
  </Chip.Group>
);
