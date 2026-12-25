import type { SettingField } from '@cedarloom/core';
import { Code, Stack, Switch } from '@mantine/core';
import type { ReactNode } from 'react';

/** The switch of a setting that is off or a value, and while on the control of its value, `children`. */
export const OffOrValue = ({
  field,
  on,
  disabled,
  flip,
  children,
}: {
  field: SettingField;
  on: boolean;
  disabled: boolean;
  flip: (on: boolean) => void;
  children: ReactNode;
}): ReactNode => (
  <Stack gap="xs">
    <Switch
      label={<Code fz="inherit">{field.path.join('.')}</Code>}
      description={field.node.description}
      disabled={disabled}
      checked={on}
      onChange={(event) => flip(event.currentTarget.checked)}
    />
    {on && children}
  </Stack>
);
