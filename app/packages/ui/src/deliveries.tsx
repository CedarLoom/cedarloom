import type { SettingsRead } from '@cedarloom/core';
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { outcomeOf } from './action.tsx';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { CopyLine } from './copy-line.tsx';
import { Answers, dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { useRequest } from './request.ts';
import { type CallResult, ResultLine } from './said.tsx';

const resultOf = (answered: Awaited<ReturnType<typeof outcomeOf>> | undefined): CallResult => {
  if (answered === undefined) return null;
  return 'failed' in answered ? { tone: 'bad', message: answered.failed } : { tone: 'info', message: answered.shown };
};

// The button of a test and what it answered.
const Test = ({
  label,
  name,
  run,
}: {
  label: string;
  name?: string;
  run: () => ReturnType<typeof outcomeOf>;
}): ReactNode => {
  const { send, sending, data, error } = useRequest(run);
  return (
    <Stack gap="xs" align="flex-start">
      <Button size="xs" variant="default" loading={sending} aria-label={name} onClick={() => void send()}>
        {label}
      </Button>
      <ResultLine result={resultOf(error === null ? data : { failed: error })} />
    </Stack>
  );
};

/** Sends a test notice to every place notifications go and shows for each whether it was sent; none in a read-only app. */
export const NotifyTest = ({ client }: { client: Api }): ReactNode => {
  const readOnly = useReadOnly();
  if (readOnly) return null;
  return (
    <Test
      label={text('ui.delivery.notify-test')}
      run={() =>
        outcomeOf(
          () => client.POST('/api/notify/test'),
          ({ places }) =>
            places.length === 0
              ? text('ui.delivery.no-place')
              : places
                  .map(({ to, failed }) =>
                    failed === null
                      ? text('ui.delivery.sent', { place: to })
                      : text('ui.delivery.not-sent', { place: to, why: failed }),
                  )
                  .join('\n'),
        )
      }
    />
  );
};

/** Each sender of incoming webhooks with its address and, unless the app only reads, its test; nothing without a sender. */
export const Webhooks = ({ client, read }: { client: Api; read: SettingsRead }): ReactNode => {
  const readOnly = useReadOnly();
  // Read again once the settings of the senders change.
  const hooks = useAnswer(['hooks', JSON.stringify(read.values.user['hooks'] ?? null)], () => client.GET('/api/hooks'));
  const senders = dataOf(hooks.answered)?.senders ?? [];
  return (
    <Answers asked={[hooks]}>
      {senders.length > 0 && (
        <Stack gap="sm">
          <Title order={2} size="h4">
            {text('ui.delivery.webhooks')}
          </Title>
          {senders.map(({ name, url, repo }) => (
            <Stack key={name} gap={4}>
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  {name}
                </Text>
                <Text size="sm" c="dimmed">
                  {repo}
                </Text>
              </Group>
              <CopyLine line={url} />
              {!readOnly && (
                <Test
                  label={text('ui.delivery.test')}
                  name={text('ui.delivery.test-sender', { name })}
                  run={() =>
                    outcomeOf(
                      () => client.POST('/api/hooks/{name}/test', { params: { path: { name } } }),
                      ({ failed }) =>
                        failed === null
                          ? text('ui.delivery.passed', { name })
                          : text('ui.delivery.failed', { name, why: failed }),
                    )
                  }
                />
              )}
            </Stack>
          ))}
        </Stack>
      )}
    </Answers>
  );
};

/** How to remove CedarLoom from this computer: the command to copy; the app runs none. */
export const RemoveLine = (): ReactNode => (
  <Stack gap={4}>
    <Text size="sm">{text('ui.delivery.uninstall')}</Text>
    <CopyLine line="cedarloom uninstall" />
  </Stack>
);
