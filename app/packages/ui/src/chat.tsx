import type { ChatServiceName, SettingsRead } from '@cedarloom/core';
import { Badge, Button, Code, Group, List, Stack, Text, TextInput, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { CopyLine } from './copy-line.tsx';
import { NotifyTest } from './deliveries.tsx';
import { Answers, type Answer, dataOf, focused, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { valueAt } from './setting-rows.ts';

type Pairing = components['schemas']['ChatPairing'];

const SERVICES: readonly (readonly [ChatServiceName, string])[] = [
  ['telegram', 'Telegram'],
  ['discord', 'Discord'],
  ['slack', 'Slack'],
];

// How often the page reads a connect that still waits for its code.
const READ_MS = 1000;
const FOLDER = '~/.local/share/cedarloom-secrets';
// What `cedarloom chat connect` takes: an absolute path, which no token is.
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/])/;

// The app's latest connect of a chat service and the requests that start and cancel one; the settings are read again once one connected.
const usePairing = (client: Api, readOnly: boolean) => {
  const queries = useQueryClient();
  const queryKey = ['chat-pairing'];
  const state = useQuery({
    queryKey,
    queryFn: async () => {
      const answer = accepted(await client.GET('/api/chat/pairing'));
      // The command wrote the config before it said so.
      if (answer.connected) void queries.invalidateQueries({ queryKey: ['settings'] });
      return answer;
    },
    enabled: !readOnly,
    refetchInterval: ({ state: { data } }) => (data?.running === true ? READ_MS : false),
  }).data;
  const request = useRequest(async (send: () => Promise<Answer<Pairing>>) => {
    const answer = accepted(await send());
    // A read that started before the request answered the connect as it was before it.
    await queries.cancelQueries({ queryKey });
    queries.setQueryData(queryKey, answer);
    // A cancel that came after the command wrote the config shows the service as connected.
    if (!answer.running) await queries.invalidateQueries({ queryKey: ['settings'] });
  });
  return {
    state,
    sending: request.sending,
    refused: request.error,
    start: (service: ChatServiceName, tokenFile: string) =>
      request.send(() => client.POST('/api/chat/pairing', { body: { service, tokenFile } })),
    stop: () => request.send(() => client.POST('/api/chat/pairing/stop')),
  };
};

const SlackApp = ({ client }: { client: Api }): ReactNode => {
  const app = useAnswer(['chat-slack-app'], () => client.GET('/api/chat/slack-app'));
  const description = dataOf(app.answered)?.app;
  return <Answers asked={[app]}>{description !== undefined && <CopyLine line={description} />}</Answers>;
};

// The steps that make the bot and put its token in a file.
const Steps = ({ client, service, name }: { client: Api; service: ChatServiceName; name: string }): ReactNode => (
  <List type="ordered" size="sm" spacing="xs">
    {service === 'slack' ? (
      <>
        <List.Item>
          {text('ui.chat.slack-app')}
          <SlackApp client={client} />
        </List.Item>
        <List.Item>{text('ui.chat.slack-tokens')}</List.Item>
      </>
    ) : (
      <List.Item>{text(service === 'telegram' ? 'ui.chat.telegram-bot' : 'ui.chat.discord-bot')}</List.Item>
    )}
    <List.Item>
      {text(service === 'slack' ? 'ui.chat.files' : 'ui.chat.file')}
      <CopyLine line={`mkdir -p -m 700 ${FOLDER} && (umask 077; cat > ${FOLDER}/${service})`} />
    </List.Item>
    <List.Item>{text('ui.chat.path-step', { service: name })}</List.Item>
  </List>
);

interface Service {
  client: Api;
  service: ChatServiceName;
  name: string;
  pairing: ReturnType<typeof usePairing>;
}

const Cancel = ({ cancel }: { cancel: () => void }): ReactNode => (
  <Button size="xs" variant="default" onClick={cancel}>
    {text('ui.feature.cancel')}
  </Button>
);

// The code to send to the bot, once the command shows it.
const Waiting = ({ name, said }: { name: string; said: Pairing['said'] }): ReactNode => (
  <div role="status">
    {said === undefined ? (
      <Text size="sm">{text('ui.chat.starting')}</Text>
    ) : (
      <Stack gap={4}>
        <Text size="sm">{text('ui.chat.send-code', { bot: said.bot, service: name })}</Text>
        <CopyLine line={said.code} />
        {said.reach !== null && <Text size="sm">{said.reach}</Text>}
        <Text size="sm" c="dimmed">
          {text('ui.chat.waiting')}
        </Text>
      </Stack>
    )}
  </div>
);

// Why the connect, or the request for it, failed.
const Failure = ({ refusal, refused }: { refusal: Pairing['refusal']; refused: string | null }): ReactNode => {
  const failed = refused ?? (refusal === undefined ? null : refusalText(refusal));
  return (
    <div role="status">
      <SentAnswer {...(failed === null ? {} : { failed })} />
    </div>
  );
};

// The steps and the path of the token's file, which starts the connect.
const TokenForm = ({ client, service, name, pairing, close }: Service & { close: () => void }): ReactNode => {
  const [path, setPath] = useState('');
  const absolute = ABSOLUTE.test(path);
  const mine = pairing.state?.service === service ? pairing.state : undefined;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (absolute) void pairing.start(service, path);
      }}
    >
      <Stack gap="xs">
        <Text size="sm">{text('ui.chat.seen', { service: name })}</Text>
        <Steps client={client} service={service} name={name} />
        <TextInput
          label={text('ui.chat.path')}
          value={path}
          onChange={(event) => setPath(event.currentTarget.value)}
          error={path !== '' && !absolute && text('ui.chat.path-wrong')}
          spellCheck={false}
          autoComplete="off"
        />
        <Group gap="xs">
          <Button type="submit" size="xs" loading={pairing.sending} disabled={!absolute}>
            {text('ui.chat.connect')}
          </Button>
          <Cancel cancel={close} />
        </Group>
        <Failure refusal={mine?.refusal} refused={pairing.refused} />
      </Stack>
    </form>
  );
};

// The form and, once the command runs, the code to send to the bot; Cancel stops it.
const Connect = (props: Service & { close: () => void }): ReactNode => {
  const { service, name, pairing, close } = props;
  const { state } = pairing;
  if (state?.running !== true || state.service !== service) return <TokenForm {...props} />;
  return (
    <Stack gap="xs" align="flex-start">
      <Waiting name={name} said={state.said} />
      <Failure refusal={undefined} refused={pairing.refused} />
      <Cancel cancel={() => void pairing.stop().then(close)} />
    </Stack>
  );
};

// Disconnect, which asks before it writes.
const Disconnect = ({
  client,
  service,
  name,
  done,
}: {
  client: Api;
  service: ChatServiceName;
  name: string;
  done: () => void;
}): ReactNode => {
  const queries = useQueryClient();
  const [asking, setAsking] = useState(false);
  const request = useRequest(async () => {
    accepted(await client.POST('/api/chat/disconnect', { body: { service } }));
    // The form of the connect before stays shut.
    done();
    await queries.invalidateQueries({ queryKey: ['settings'] });
  });
  if (!asking) {
    return (
      <Button
        size="xs"
        variant="default"
        aria-label={text('ui.chat.disconnect-service', { service: name })}
        onClick={() => setAsking(true)}
      >
        {text('ui.chat.disconnect')}
      </Button>
    );
  }
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" tabIndex={-1} ref={focused}>
        {text('ui.chat.disconnect-ask', { service: name })}
      </Text>
      <Group gap="xs">
        <Button size="xs" color="red" loading={request.sending} onClick={() => void request.send()}>
          {text('ui.chat.disconnect')}
        </Button>
        <Button size="xs" variant="default" disabled={request.sending} onClick={() => setAsking(false)}>
          {text('ui.feature.cancel')}
        </Button>
      </Group>
      <SentAnswer {...(request.error === null ? {} : { failed: request.error })} />
    </Stack>
  );
};

const State = ({ connected }: { connected: boolean }): ReactNode => (
  <Badge size="lg" variant="light" color={connected ? 'green' : 'gray'}>
    {text(connected ? 'ui.chat.connected' : 'ui.chat.not-connected')}
  </Badge>
);

// One service: its state and, unless the app only reads, what changes it.
const Row = ({
  connected,
  open,
  setOpen,
  ...props
}: Service & {
  connected: boolean;
  open: ChatServiceName | null;
  setOpen: (service: ChatServiceName | null) => void;
}): ReactNode => {
  const readOnly = useReadOnly();
  const { client, service, name, pairing } = props;
  const running = pairing.state?.running === true ? pairing.state.service : undefined;
  const connecting = (running ?? open) === service;
  // The test is offered after the connect that this page shows.
  const justConnected = pairing.state?.service === service && pairing.state.connected;
  const change = (): ReactNode => {
    if (connected) {
      return (
        <>
          <Disconnect client={client} service={service} name={name} done={() => setOpen(null)} />
          {justConnected && <NotifyTest client={client} />}
        </>
      );
    }
    if (connecting) return <Connect {...props} close={() => setOpen(null)} />;
    return (
      <Button
        size="xs"
        variant="default"
        disabled={running !== undefined}
        aria-label={text('ui.chat.connect-service', { service: name })}
        onClick={() => setOpen(service)}
      >
        {text('ui.chat.connect')}
      </Button>
    );
  };
  return (
    <Stack gap="xs" align="flex-start" role="group" aria-label={name}>
      <Group gap="xs">
        <Text size="sm" fw={600}>
          {name}
        </Text>
        <State connected={connected} />
        <Code>{`chat.${service}`}</Code>
      </Group>
      {!readOnly && change()}
    </Stack>
  );
};

/** Each chat service: whether it is connected and, unless the app only reads, Connect or Disconnect. */
export const Chat = ({ client, read }: { client: Api; read: SettingsRead }): ReactNode => {
  const pairing = usePairing(client, useReadOnly());
  const [open, setOpen] = useState<ChatServiceName | null>(null);
  const linked = Object.keys(valueAt(read.values.user, ['chat']) ?? {});
  return (
    <Stack gap="sm">
      <Title order={2} size="h4">
        {text('ui.chat.title')}
      </Title>
      {SERVICES.map(([service, name]) => (
        <Row
          key={service}
          client={client}
          service={service}
          name={name}
          pairing={pairing}
          connected={linked.includes(service)}
          open={open}
          setOpen={setOpen}
        />
      ))}
    </Stack>
  );
};
