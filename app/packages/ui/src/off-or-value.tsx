import './off-or-value.css';
import type { SettingField } from '@cedarloom/core';
import { NativeSelect, Stack, Switch, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import type { OffOr } from './off-or-value.ts';
import { type Entered, naming } from './setting-simple-control.tsx';

interface OffOrProps {
  field: SettingField & Pick<Entered, 'headedBy'>;
  /** Null where neither the scope nor a default says so. */
  on: boolean | null;
  disabled: boolean;
  flip: (on: boolean) => void;
  children: ReactNode;
}

/** The switch of a setting that is off or a value, and while on the control of its value, `children`. */
export const OffOrValue = ({ field, on, disabled, flip, children }: OffOrProps): ReactNode => (
  <Stack gap="xs">
    <Switch
      {...naming(field)}
      description={field.node.description}
      disabled={disabled}
      checked={on === true}
      onChange={(event) => flip(event.currentTarget.checked)}
    />
    {on === true && children}
  </Stack>
);

// What the setting without a number is: automatic, a limit there is none of, or a check that is off.
const kindOf = ({ path }: SettingField, { off }: OffOr): 'auto' | 'check' | 'limit' => {
  if (off === 'auto') return 'auto';
  return path.includes('branchRules') ? 'check' : 'limit';
};

/** A setting that is a number or none as one control: the word for none or "At most", and beside it the number's input, `children`, which stays in its place. */
export const OffOrNumber = ({ field, form, on, disabled, flip, children }: OffOrProps & { form: OffOr }): ReactNode => {
  const kind = kindOf(field, form);
  const { description: unit } = form.value;
  return (
    <div className="off-or-number">
      <NativeSelect
        {...naming(field)}
        description={field.node.description}
        disabled={disabled}
        value={on === null ? '' : String(on)}
        data={[
          ...(on === null ? [{ value: '', label: text('ui.settings.none') }] : []),
          ...['false', 'true'].map((value) => ({ value, label: text('ui.settings.number', { on: value, kind }) })),
        ]}
        onChange={(event) => flip(event.currentTarget.value === 'true')}
      />
      {children}
      {unit !== undefined && (
        <Text size="sm" component="span">
          {unit}
        </Text>
      )}
    </div>
  );
};
