import { Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import type { FieldsDraft } from './setting-cells.ts';
import { RowInputs, type RowsProps } from './setting-cells-control.tsx';
import { FieldHeading } from './setting-simple-control.tsx';

/** A setting of several fixed fields: an input for each. */
export const FieldsControl = ({ field, draft, disabled, onChange }: RowsProps<FieldsDraft>): ReactNode => (
  <Stack gap="xs">
    <FieldHeading
      keyName={field.path.join('.')}
      description={field.node.description}
      headed={field.headedBy !== undefined}
    />
    <RowInputs shape={draft.shape} row={draft.row} disabled={disabled} edit={(row) => onChange({ ...draft, row })} />
  </Stack>
);
