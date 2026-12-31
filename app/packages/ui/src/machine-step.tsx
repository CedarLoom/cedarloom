import { AGENT_NAMES, KnownAgent } from '@cedarloom/core';
import { Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { type Outcome, outcomeOf, SentAnswer } from './action.tsx';
import { useReadOnly } from './client-context.ts';
import { CopyLine } from './copy-line.tsx';
import { dataOf, focusedInPlace, refusalOf, type Renewed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { QuestionBox } from './question.tsx';
import { InstallAgent, useSignIn } from './sign-in.tsx';
import { useAccounts } from './use-accounts.ts';
import { commandMissing, type WatchedRepos, watchesNone } from './watched-repos.ts';

type Setup = components['schemas']['MachineSetup'];
type Found = Setup['agents'][number];

// Also run in a terminal, where the app cannot tell what changed, so it asks again.
const REFRESH_MS = 60_000;

/** The computer's agents, read while `due`. Its key starts as the accounts' one, so a sign-in reads it anew. */
export const useMachineSetup = (client: Api, due: boolean): Renewed<Setup> =>
  useAnswer(['accounts', 'machine'], due ? () => client.GET('/api/setup/machine') : null, REFRESH_MS);

/** Whether Home shows the computer's agents: while the first steps do, and the command that reads them is there. */
export const machineDue = (watched: WatchedRepos, firstDue: boolean): boolean =>
  !commandMissing(watched) &&
  (firstDue || watchesNone(watched) || refusalOf(watched.answered)?.code === 'plugin.missing');

/** Whether an agent is there and each has the plugin and its sign-in, as far as the computer tells; null until read. */
export const machineDone = (setup: Setup | null): boolean | null =>
  setup === null
    ? null
    : setup.agents.length > 0 &&
      setup.hosts.length === 0 &&
      setup.codexHooks === null &&
      setup.agents.every(({ signedIn }) => signedIn !== false);

// The sign-in as Accounts has it, else the command to run. It stays once signed in, so its answer does too.
const SignIn = ({ client, found }: { client: Api; found: Found }): ReactNode => {
  const readOnly = useReadOnly();
  const account = dataOf(useAccounts(client).answered)?.agents.find(({ agent }) => agent === found.agent);
  const { button, question } = useSignIn(client, { agent: found.agent, signIn: account?.signIn ?? null });
  return (
    <>
      {found.signedIn === false && (readOnly || button === null ? <CopyLine line={found.signIn} /> : button)}
      {question}
    </>
  );
};

const AgentLine = ({ client, found, lacks }: { client: Api; found: Found; lacks: boolean }): ReactNode => {
  const signedOut = found.signedIn === false;
  const [asked, setAsked] = useState(signedOut);
  if (signedOut && !asked) setAsked(true);
  const states = [
    ...(lacks ? [found.plugin === null ? 'no_plugin' : 'old_plugin'] : []),
    // OpenCode takes the plugin by its own steps, which nothing checks.
    ...(found.agent === 'opencode' ? ['unchecked'] : []),
    ...(signedOut ? ['signed_out'] : []),
  ];
  return (
    <Stack gap={4} align="flex-start">
      <Text size="sm">
        {AGENT_NAMES[found.agent]}:{' '}
        {(states.length > 0 ? states : ['ready']).map((state) => text('ui.machine.state', { state })).join(', ')}
      </Text>
      {asked && <SignIn client={client} found={found} />}
    </Stack>
  );
};

// The install after a yes, and what it answered. `due` keeps the agents of one that failed, which may have the plugin but no models.
const useInstall = (client: Api, hosts: Setup['hosts']) => {
  const queries = useQueryClient();
  const [asked, setAsked] = useState<'no' | 'yes' | 'cancelled'>('no');
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [tried, setTried] = useState<Setup['hosts']>([]);
  const due = hosts.length > 0 ? hosts : tried;
  const install = async (): Promise<void> => {
    setSending(true);
    setOutcome(undefined);
    setTried(due);
    try {
      const done = await outcomeOf(
        () => client.POST('/api/setup/machine'),
        ({ output }) => output,
      );
      setOutcome(done);
      if ('shown' in done) setTried([]);
    } catch {
      setOutcome({ failed: text('ui.unreachable') });
    }
    setSending(false);
    setAsked('no');
    await queries.invalidateQueries();
  };
  return { asked, setAsked, sending, outcome, due, install };
};

// The button that installs the plugin after a yes, and what the install answered, which takes the focus.
const InstallPlugin = ({ client, hosts }: { client: Api; hosts: Setup['hosts'] }): ReactNode => {
  const readOnly = useReadOnly();
  const { asked, setAsked, sending, outcome, due, install } = useInstall(client, hosts);
  if (readOnly) return null;
  const agents = due.map((host) => AGENT_NAMES[host]).join(', ');
  return (
    <>
      {due.length > 0 &&
        (asked === 'yes' ? (
          <QuestionBox
            label={text('ui.machine.install')}
            prompt={text('ui.machine.ask', { agents })}
            sending={sending}
            confirmLabel={text('ui.machine.install')}
            onConfirm={() => void install()}
            onCancel={() => setAsked('cancelled')}
          >
            {null}
          </QuestionBox>
        ) : (
          <Button
            size="compact-sm"
            variant="default"
            // The button takes the focus back from Cancel.
            ref={asked === 'cancelled' ? focusedInPlace : undefined}
            onClick={() => setAsked('yes')}
          >
            {text('ui.machine.install')}
          </Button>
        ))}
      <SentAnswer {...outcome} focus />
    </>
  );
};

/** The agents found with their states, and what the computer lacks of them. */
export const MachineAgents = ({ client, machine }: { client: Api; machine: Renewed<Setup> }): ReactNode => (
  <Shown answered={machine.answered} again={machine.again} pending={null}>
    {({ agents, hosts, codexHooks }) => (
      <Stack gap="xs" align="flex-start">
        {agents.length === 0 && (
          <>
            <Text size="sm">{text('ui.machine.none')}</Text>
            <Group gap="sm">
              {KnownAgent.options.map((agent) => (
                <InstallAgent key={agent} agent={agent} />
              ))}
            </Group>
          </>
        )}
        {agents.map((found) => (
          <AgentLine key={found.agent} client={client} found={found} lacks={hosts.includes(found.agent)} />
        ))}
        {(hosts.length > 0 || agents.some(({ agent }) => agent === 'opencode')) && (
          <CopyLine line="cedarloom setup --machine" />
        )}
        <InstallPlugin client={client} hosts={hosts} />
        {codexHooks !== null && <Text size="sm">{text('ui.machine.codex-hooks', { fix: codexHooks })}</Text>}
      </Stack>
    )}
  </Shown>
);
