import type { SettingField, SettingsRead } from '@cedarloom/core';
import { Button, Group, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import type { Api } from './api.ts';
import { useAskedChange } from './asked-change.tsx';
import { PlaceActions } from './autonomy-actions.tsx';
import { BackLink, settingText } from './back-link.tsx';
import { text } from './message.ts';
import { SettingName } from './setting-name.tsx';
import { valueAt } from './setting-rows.ts';
import { saveSetting } from './setting-change.tsx';
import { SettingLine, SettingParts } from './setting-line.tsx';
import { OriginText } from './setting-origin.tsx';

// The names of the actions the entry sets, and the button that opens their table.
const Opener = ({
  name,
  value,
  open,
  toggle,
}: {
  name: string;
  value: SettingField['value'];
  open: boolean;
  toggle: () => void;
}): ReactNode => (
  <Group justify="space-between" gap="xs">
    {value !== undefined && (
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        {settingText(name, value)}
      </Text>
    )}
    <Button
      size="compact-sm"
      variant="default"
      aria-expanded={open}
      aria-label={text('ui.project.change', { name })}
      onClick={toggle}
    >
      {text('ui.project.change', { name: 'none' })}
    </Button>
  </Group>
);

/** The actions of an owners or repos entry in All settings: the names of those it sets, and Change, which opens their table. */
export const EntryActions = ({
  client,
  read,
  field,
}: {
  client: Api;
  read: SettingsRead;
  field: SettingField;
}): ReactNode => {
  const queries = useQueryClient();
  const [open, setOpen] = useState(false);
  const id = useId();
  const { path, node, value } = field;
  const key = path.join('.');
  const change = useAskedChange(client, field, {
    heldIn: ({ user }) => valueAt(user, path),
    write: (_over, next) => saveSetting(client, queries, { path, value: next, scope: 'user' }),
  });
  const reset = (): void => {
    setOpen(true);
    change.start(null);
  };
  return (
    <SettingLine label={key}>
      <SettingParts
        wide
        name={<SettingName id={id} title={node.title} settingKey={key} />}
        about={node.description}
        state={<OriginText from={value === undefined ? 'level' : 'here'} />}
        back={
          value !== undefined && (
            <BackLink name={key} back={{ origin: 'level', value: undefined }} disabled={change.busy} onClick={reset} />
          )
        }
      >
        <Opener name={key} value={value} open={open} toggle={() => setOpen((now) => !now)} />
      </SettingParts>
      {open && (
        <PlaceActions
          read={read}
          field={field}
          of={{ kind: 'entry', path: path.slice(0, -2) }}
          keyName={key}
          headedBy={`${id}-title`}
          change={change}
        />
      )}
    </SettingLine>
  );
};
