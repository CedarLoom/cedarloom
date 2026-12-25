import type { JsonValue } from '@cedarloom/core';
import { Button, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { extensionField } from './extension-field.ts';
import { inTurn } from './in-turn.ts';
import { Empty } from './listing.tsx';
import { Failed, focused, Load, received } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { settingActions } from './setting-draft.ts';
import { currentDraftValue, initialDraft } from './settings-form.tsx';

const listed = (client: Api) => client.GET('/api/extensions');
// An extension as the client reads it, whose schemas and values are any JSON.
type Extension = NonNullable<Awaited<ReturnType<typeof listed>>['data']>[number];
type SettingProps = { client: Api; id: string; field: ReturnType<typeof extensionField> };

/**
 * A setting's typed control from its schema, and Save once the value changed; the extensions it answers replace the list,
 * in the order the saves ran.
 */
const ExtensionSetting = ({ client, id, field }: SettingProps): ReactNode => {
  const [draft, setDraft] = useState<FieldDraft>(() => initialDraft(field));
  const queries = useQueryClient();
  const value = currentDraftValue(field, draft);
  const setting = field.path.join('.');
  const saving = useRequest((next: JsonValue) =>
    inTurn('extensions', async () => {
      const params = { path: { id, setting } };
      const answer = await client.POST('/api/extensions/{id}/settings/{setting}', { params, body: { value: next } });
      accepted(answer);
      // A read that started before the save would answer the settings before it.
      await queries.cancelQueries({ queryKey: ['extensions'], exact: true });
      queries.setQueryData(['extensions'], received(answer));
      return true;
    }),
  );
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={setting}>
      <SettingControl field={field} draft={draft} disabled={saving.sending} onChange={setDraft} />
      {settingActions(field, value).showSave && value !== undefined && (
        <Group>
          <Button size="xs" loading={saving.sending} onClick={() => void saving.send(value)}>
            {text('ui.settings.save')}
          </Button>
        </Group>
      )}
      {saving.data === true && (
        <Text size="sm" role="status" tabIndex={-1} ref={focused}>
          {text('ui.extension.saved', { setting })}
        </Text>
      )}
      {saving.error !== null && <Failed message={saving.error} focus />}
    </Stack>
  );
};

/** A setting as the extension list gives it, as its typed control. */
export const ListedSetting = ({
  client,
  id,
  setting,
}: {
  client: Api;
  id: string;
  setting: Extension['settings'][number];
}): ReactNode => (
  <ExtensionSetting
    client={client}
    id={id}
    field={extensionField({
      name: setting.name,
      description: setting.description,
      schema: setting['schema'],
      value: setting['value'],
      command: `cedarloom ext set ${id} ${setting.name} '<value as JSON>'`,
    })}
  />
);

// The settings an extension shows here: all of an unapproved one, whose slots mount nothing, else those without a slot.
const shownHere = ({ approved, settings }: Extension) =>
  approved ? settings.filter(({ slot }) => slot === undefined) : settings;

// An extension's settings shown here under its id, version and approval.
const ExtensionSection = ({ client, extension }: { client: Api; extension: Extension }): ReactNode => {
  const { id, version, approved, builtIn } = extension;
  const settings = shownHere(extension);
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={`extension-${id}`}>
      <Stack gap="md">
        <Group gap="sm">
          <Title order={2} size="h4" id={`extension-${id}`}>
            <Code fz="inherit">{id}</Code>
          </Title>
          <Text size="sm" c="dimmed">
            {version}
          </Text>
          {!approved && (
            <StatusBadge kind="feature" status={builtIn === true ? 'off' : 'security'}>
              {text('ui.extension.unapproved', { builtIn: String(builtIn === true) })}
            </StatusBadge>
          )}
        </Group>
        {settings.map((setting) => (
          <ListedSetting key={setting.name} client={client} id={id} setting={setting} />
        ))}
      </Stack>
    </Paper>
  );
};

/**
 * The Extensions tab of Settings: each installed extension's settings without a slot as a form
 * from the JSON Schema its manifest gives them, saved through `cedarloom ext set`, which checks the value against that schema. No
 * extension code runs.
 */
export const ExtensionSettings = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['extensions']} request={() => listed(client)}>
    {(extensions) => {
      const withSettings = extensions.filter((extension) => shownHere(extension).length > 0);
      return withSettings.length === 0 ? (
        <Empty>{text('ui.extension.no-settings')}</Empty>
      ) : (
        <Stack gap="md">
          <Text>{text('ui.extension.settings')}</Text>
          {withSettings.map((extension) => (
            <ExtensionSection key={extension.id} client={client} extension={extension} />
          ))}
        </Stack>
      );
    }}
  </Load>
);
