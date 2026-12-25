import type { SettingField } from '@cedarloom/core';
import { Stack, Switch } from '@mantine/core';
import type { ReactNode } from 'react';
import { type Entered, naming } from './setting-simple-control.tsx';

/** The switch of a setting that is off or a value, and while on the control of its value, `children`. */
export const OffOrValue = ({
  field,
  on,
  disabled,
  flip,
  children,
}: {
  field: SettingField & Pick<Entered, 'headedBy'>;
  on: boolean;
  disabled: boolean;
  flip: (on: boolean) => void;
  children: ReactNode;
}): ReactNode => (
  <Stack gap="xs">
    <Switch
      {...naming(field)}
      description={field.node.description}
      disabled={disabled}
      checked={on}
      onChange={(event) => flip(event.currentTarget.checked)}
    />
    {on && children}
  </Stack>
);
