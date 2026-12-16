import { Button, Code, Group, Paper, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { SentAnswer, useSent } from './action.tsx';
import type { Api } from './api.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';

type Action = components['schemas']['ExtensionList'][number]['actions'][number];

// An action's button, which asks first: the confirmation names the action, its extension and what it does, and only its
// Run sends the request; the view reads its data again after an answer.
const ExtensionAction = ({ client, id, view, action }: { client: Api; id: string; view: string; action: Action }) => {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { sent, send } = useSent();
  const queries = useQueryClient();
  const run = async (): Promise<void> => {
    const params = { path: { id, action: action.name } };
    const answered = await send(
      () => client.POST('/api/extensions/{id}/actions/{action}', { params, body: { confirm: true } }),
      ({ output }) => output,
    );
    setAsking(false);
    if (answered) await queries.invalidateQueries({ queryKey: ['extensions', id, view] });
  };
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="sm" wrap="nowrap">
        <Button ref={trigger} variant="default" size="xs" onClick={() => setAsking(true)}>
          {action.name}
        </Button>
        <Text size="sm" c="dimmed">
          {action.description}
        </Text>
      </Group>
      {asking && (
        <ConfirmBox
          label={text('ui.extension.ask.label', { action: action.name })}
          prompt={text('ui.extension.ask', { id, action: action.name })}
          sending={sent === 'sending'}
          confirmLabel={text('ui.extension.run')}
          onConfirm={() => void run()}
          onCancel={() => {
            setAsking(false);
            trigger.current?.focus();
          }}
        >
          <Code fz="xs">{`cedarloom ext run ${id} ${action.name} --json`}</Code>
        </ConfirmBox>
      )}
      <SentAnswer sent={sent} focus />
    </Stack>
  );
};

/** The actions an extension declares for a view, each run only after the owner confirms it. */
export const ExtensionActions = ({
  client,
  id,
  view,
  actions,
}: {
  client: Api;
  id: string;
  view: string;
  actions: readonly Action[];
}): ReactNode =>
  actions.length > 0 && (
    <Section title={text('ui.extension.actions')}>
      <Paper withBorder radius="md" p="md">
        <Stack gap="md">
          {actions.map((action) => (
            <ExtensionAction key={action.name} client={client} id={id} view={view} action={action} />
          ))}
        </Stack>
      </Paper>
    </Section>
  );
