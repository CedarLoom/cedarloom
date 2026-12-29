import type { ActionsOf, JsonValue, SettingField, SettingsRead } from '@cedarloom/core';
import { Button, Group, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import type { Api } from './api.ts';
import { PlaceActions, usePlaceActions } from './autonomy-actions.tsx';
import { repoIn } from './autonomy-replay.tsx';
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

const useEntryActions = (client: Api, read: SettingsRead, field: SettingField, open: boolean) => {
  const queries = useQueryClient();
  const { path } = field;
  const of: ActionsOf = { kind: 'entry', path: path.slice(0, -2) };
  const place = { field, user: read.values.user, of, repo: repoIn(path), open };
  const kept = {
    heldIn: ({ user }: SettingsRead['values']) => valueAt(user, path),
    write: (_over: unknown, value: JsonValue) => saveSetting(client, queries, { path, value, scope: 'user' }),
  };
  return { of, ...usePlaceActions(client, place, kept) };
};

/** The actions of an owners or repos entry in Settings: the names of those it sets, and Change, which opens their table. */
export const EntryActions = ({
  client,
  read,
  field,
}: {
  client: Api;
  read: SettingsRead;
  field: SettingField;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { path, node, value } = field;
  const key = path.join('.');
  const { of, change, asked, question } = useEntryActions(client, read, field, open);
  return (
    <SettingLine label={key}>
      <SettingParts
        wide
        name={<SettingName id={id} title={node.title} settingKey={key} />}
        about={node.description}
        state={<OriginText from={value === undefined ? 'level' : 'here'} />}
        back={
          value !== undefined && (
            <BackLink
              name={key}
              back={{ origin: 'level', value: undefined }}
              disabled={change.busy}
              onClick={() => change.start(null)}
            />
          )
        }
        question={question}
      >
        <Opener name={key} value={value} open={open} toggle={() => setOpen((now) => !now)} />
      </SettingParts>
      {open && (
        <PlaceActions
          read={read}
          field={field}
          of={of}
          keyName={key}
          headedBy={`${id}-title`}
          change={change}
          asked={asked}
        />
      )}
    </SettingLine>
  );
};
