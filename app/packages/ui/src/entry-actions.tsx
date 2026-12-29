import type { SettingField, SettingsRead } from '@cedarloom/core';
import { Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import type { Api } from './api.ts';
import { useAskedChange } from './asked-change.tsx';
import { PlaceActions } from './autonomy-actions.tsx';
import { settingText } from './back-link.tsx';
import { text } from './message.ts';
import { SettingName } from './setting-name.tsx';
import { valueAt } from './setting-rows.ts';
import { saveSetting } from './setting-change.tsx';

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
  return (
    <Stack gap="xs" role="group" aria-label={key}>
      <SettingName id={id} title={node.title} settingKey={key} />
      <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
        {value === undefined ? text('ui.project.unset') : settingText(key, value)}
      </Text>
      <Group>
        <Button
          size="xs"
          variant="default"
          aria-expanded={open}
          aria-label={text('ui.project.change', { name: key })}
          onClick={() => setOpen((now) => !now)}
        >
          {text('ui.project.change', { name: 'none' })}
        </Button>
      </Group>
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
    </Stack>
  );
};
