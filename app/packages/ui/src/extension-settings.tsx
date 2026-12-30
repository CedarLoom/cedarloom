import type { JsonValue } from '@cedarloom/core';
import { Code, Group, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { StatusBadge } from './badge.tsx';
import { extensionField, takesNull } from './extension-field.ts';
import { inTurn } from './in-turn.ts';
import { Empty } from './listing.tsx';
import { Load, received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { namedBy, SettingName } from './setting-name.tsx';
import { changedSince, Outcome } from './setting-change.tsx';
import { OriginText } from './setting-origin.tsx';
import { isWide, SavingControl, useSettingEdit } from './settings-form.tsx';

const listed = (client: Api) => client.GET('/api/extensions');
// An extension as the client reads it, whose schemas and values are any JSON.
type Extension = NonNullable<Awaited<ReturnType<typeof listed>>['data']>[number];
type SettingProps = { client: Api; id: string; field: ReturnType<typeof extensionField>; stays: boolean };

// The link that takes a stored value out.
const BackToDefault = ({
  field,
  change,
}: {
  field: SettingProps['field'];
  change: Pick<ReturnType<typeof useSettingEdit>, 'saving' | 'asked' | 'start'>;
}): ReactNode => (
  <BackLink
    name={field.path.join('.')}
    back={{ origin: 'default', value: field.node.default }}
    disabled={change.saving.sending || change.asked !== null}
    onClick={() => change.start(null)}
  />
);

/**
 * A setting in one row: what it does and its typed control from its schema, which saves by itself, with Undo; the extensions it answers replace the list,
 * in the order the saves ran. A stored value has the link back to the default, which sends null. Where null `stays`, as the schema takes it,
 * `cedarloom ext set` stores it: no way back to the default, and no Undo of the first value.
 */
const ExtensionSetting = ({ client, id, field, stays }: SettingProps): ReactNode => {
  const queries = useQueryClient();
  const setting = field.path.join('.');
  const saved = {
    ...field,
    hidden: stays && field.value === undefined,
    words: (value: JsonValue) => text('ui.extension.saved', { setting, removed: String(!stays && value === null) }),
    // Its names are the extension's own, none a setting of CedarLoom that has a looser value.
    rate: () => null,
  };
  const shown = { ...field, value: field.value ?? field.node.default };
  const { control, ...change } = useSettingEdit(saved, shown, (value, over) =>
    inTurn('extensions', async () => {
      if (over !== undefined) {
        const { data, error } = await listed(client);
        if (data === undefined) return refusalText(error);
        const held = data.find((one) => one.id === id)?.settings.find(({ name }) => name === setting);
        const changed = changedSince(setting, held?.['value'], over);
        if (changed !== null) return changed;
      }
      const params = { path: { id, setting } };
      const answer = await client.POST('/api/extensions/{id}/settings/{setting}', { params, body: { value } });
      if (answer.data === undefined) return refusalText(answer.error);
      // A read that started before the save would answer the settings before it.
      await queries.cancelQueries({ queryKey: ['extensions'], exact: true });
      queries.setQueryData(['extensions'], received(answer));
      return null;
    }),
  );
  const headed = useId();
  const { description, ...node } = field.node;
  return (
    <SettingLine label={setting}>
      <SettingParts
        // Without a title the key is the heading, so it is not said twice.
        name={
          <SettingName
            id={headed}
            title={field.node.title ?? setting}
            settingKey={field.node.title === undefined ? null : setting}
          />
        }
        about={description}
        wide={isWide(control.draft)}
        state={<OriginText from={field.value === undefined ? 'default' : 'here'} />}
        back={!stays && field.value !== undefined && <BackToDefault field={field} change={change} />}
      >
        <SavingControl {...control} field={{ ...shown, node, headedBy: namedBy(headed) }} />
      </SettingParts>
      <Outcome change={change} field={saved} scope="user" />
    </SettingLine>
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
    stays={takesNull(setting['schema'] ?? {})}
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

type SectionSettings = { client: Api; id: string; settings: Extension['settings'] };

// An extension's settings shown here under its id, version and approval.
const ExtensionSection = ({ client, extension }: { client: Api; extension: Extension }): ReactNode => {
  const { id, version, approved, builtIn } = extension;
  const settings = shownHere(extension);
  return (
    <Stack gap="xs" role="group" aria-labelledby={`extension-${id}`}>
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
      <ListedSettings client={client} id={id} settings={settings} />
    </Stack>
  );
};

// An extension's settings, one line each.
const ListedSettings = ({ client, id, settings }: SectionSettings): ReactNode => (
  <SettingLines>
    {settings.map((setting) => (
      <ListedSetting key={setting.name} client={client} id={id} setting={setting} />
    ))}
  </SettingLines>
);

/** An extension's settings under its name. */
export const NamedSettings = (props: SectionSettings): ReactNode => {
  const headed = useId();
  return (
    <Stack gap="xs" role="group" aria-labelledby={headed}>
      <Title order={2} size="h4" id={headed}>
        <Code fz="inherit">{props.id}</Code>
      </Title>
      <ListedSettings {...props} />
    </Stack>
  );
};

/**
 * Under Settings' connections: each installed extension's settings without a slot as a form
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
