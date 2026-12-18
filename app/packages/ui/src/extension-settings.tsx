import { type JsonValue, type SettingField, standalone } from '@cedarloom/core';
import { Button, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { extensionField } from './extension-field.ts';
import { inTurn } from './in-turn.ts';
import { Empty } from './listing.tsx';
import { Failed, focused, Load, received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { settingActions } from './setting-draft.ts';
import { currentDraftValue, initialDraft } from './settings-form.tsx';

const listed = (client: Api) => client.GET('/api/extensions');
// An extension as the client reads it, whose schemas and values are any JSON.
type Extension = NonNullable<Awaited<ReturnType<typeof listed>>['data']>[number];
type Step = 'idle' | 'sending' | 'saved' | { failed: string };
type SettingProps = { client: Api; id: string; field: SettingField };

/**
 * A setting's typed control from its schema, and Save once the value changed; the extensions it answers replace the list,
 * in the order the saves ran.
 */
const ExtensionSetting = ({ client, id, field }: SettingProps): ReactNode => {
  const [draft, setDraft] = useState<FieldDraft>(() => initialDraft(field));
  const [step, setStep] = useState<Step>('idle');
  const queries = useQueryClient();
  const value = currentDraftValue(field, draft);
  const setting = field.path.join('.');
  const save = async (next: JsonValue): Promise<void> => {
    setStep('sending');
    await inTurn('extensions', async () => {
      try {
        const params = { path: { id, setting } };
        const answer = await client.POST('/api/extensions/{id}/settings/{setting}', { params, body: { value: next } });
        if (answer.data === undefined) {
          setStep({ failed: refusalText(answer.error) });
          return;
        }
        setStep('saved');
        // A read that started before the save would answer the settings before it.
        await queries.cancelQueries({ queryKey: ['extensions'], exact: true });
        queries.setQueryData(['extensions'], received(answer));
      } catch (error) {
        setStep({ failed: refusalText(undefined) });
        throw error;
      }
    });
  };
  return (
    <Stack gap={4} align="stretch" role="group" aria-label={setting}>
      <SettingControl field={field} draft={draft} knownModels={{}} disabled={step === 'sending'} onChange={setDraft} />
      {settingActions(field, value).showSave && value !== undefined && (
        <Group>
          <Button size="xs" loading={step === 'sending'} onClick={() => void save(value)}>
            {text('ui.settings.save')}
          </Button>
        </Group>
      )}
      {step === 'saved' && (
        <Text size="sm" role="status" tabIndex={-1} ref={focused}>
          {text('ui.extension.saved', { setting })}
        </Text>
      )}
      {typeof step === 'object' && <Failed message={step.failed} focus />}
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
    })}
  />
);

// The settings an extension shows here: all of an unapproved one, whose slots mount nothing, else those of no mounted slot.
const shownHere = ({ approved, settings }: Extension) => (approved ? settings.filter(standalone) : settings);

// An extension's settings shown here under its id, version and approval.
const ExtensionSection = ({ client, extension }: { client: Api; extension: Extension }): ReactNode => {
  const { id, version, approved } = extension;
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
            <StatusBadge kind="feature" status="security">
              {text('ui.extension.unapproved')}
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
 * The Extensions tab of Settings: each installed extension's settings outside the slots the app's pages mount as a form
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
