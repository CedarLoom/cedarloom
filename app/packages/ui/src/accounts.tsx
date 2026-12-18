import { slotted, usageMeter } from '@cedarloom/core';
import { Code, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ExtensionAction } from './extension-actions.tsx';
import { contextOf, rowContexts, useAccounts } from './accounts-slot.tsx';
import { ExtensionSlotSection, ON_SCREEN } from './extension-slot.tsx';
import { Listing } from './listing.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { UsageWindow } from './usage-lines.tsx';
import { useNow } from './when.tsx';

type Agent = components['schemas']['Accounts']['agents'][number];
type Account = Agent['accounts'][number];
type Window = Account['fiveHour'];
type Listed = components['schemas']['ExtensionList'];

// A window's meter against its line, or a dash where the reading has no such window.
const WindowCell = ({ label, window, line, near }: { label: string; window: Window; line: number; near: number }) => {
  const now = useNow();
  return window === null ? '–' : <UsageWindow label={label} meter={usageMeter(window, line, near, now)} />;
};

// Whether the account is the one in use, held out by the switcher, or neither.
const stateOf = ({ active, disabled }: Account): 'active' | 'off' | 'idle' => {
  if (active) return 'active';
  return disabled ? 'off' : 'idle';
};

// The account's state with the provider's status beside it.
const State = (account: Account): ReactNode => (
  <Group gap="xs" wrap="nowrap">
    <Text size="sm">{text('ui.accounts.state', { state: stateOf(account) })}</Text>
    <Code fz="xs">{account.status}</Code>
  </Group>
);

// Each model's own 5-hour and 7-day meters against the account's lines, as Antigravity's model groups give them.
const Models = ({ agent, account, near }: { agent: string; account: Account; near: number }): ReactNode =>
  Object.entries(account.models).map(([model, { fiveHour, sevenDay }]) => {
    const label = (window: 'fiveHour' | 'sevenDay') =>
      text('ui.usage.meter', { agent, account: `${account.id} ${model}`, window });
    return (
      <Stack key={model} gap={2}>
        <Text size="xs" c="dimmed">
          {model}
        </Text>
        <WindowCell label={label('fiveHour')} window={fiveHour} line={account.lines.fiveHour} near={near} />
        <WindowCell label={label('sevenDay')} window={sevenDay} line={account.lines.weekly} near={near} />
      </Stack>
    );
  });

// The `accounts.row` actions of approved extensions whose `when` matches the agent's rows, each keyed by the account's id.
const RowActions = ({ client, listed, agent, id }: { client: Api; listed: Listed; agent: Agent; id: string }) =>
  slotted(listed, 'accounts.row', [contextOf(agent)]).map((part) =>
    part.actions.map((action) => (
      <ExtensionAction
        key={`${part.id}:${action.name}`}
        client={client}
        id={part.id}
        refresh={ON_SCREEN}
        action={action}
        row={id}
      />
    )),
  );

// An agent's accounts as a table, or why its reading is unknown.
const AgentAccounts = ({
  client,
  listed,
  agent,
  near,
}: {
  client: Api;
  listed: Listed;
  agent: Agent;
  near: number;
}) => {
  const { agent: name, provider, state, why, accounts } = agent;
  const label = (id: string, window: 'fiveHour' | 'sevenDay') =>
    text('ui.usage.meter', { agent: name, account: id, window });
  return (
    <Section title={name}>
      <Text size="sm" c="dimmed">
        {text('ui.accounts.provider', { provider })}
      </Text>
      {state === 'unknown' ? (
        <Text size="sm">{text('ui.accounts.unknown', { why: why ?? '' })}</Text>
      ) : (
        <Listing
          columns={['account', 'state', 'five_hour', 'seven_day', 'detail', 'action']}
          empty={text('ui.accounts.none')}
          rows={accounts.map((account) => [
            account.id,
            <Code>{account.id}</Code>,
            <State {...account} />,
            <WindowCell
              label={label(account.id, 'fiveHour')}
              window={account.fiveHour}
              line={account.lines.fiveHour}
              near={near}
            />,
            <WindowCell
              label={label(account.id, 'sevenDay')}
              window={account.sevenDay}
              line={account.lines.weekly}
              near={near}
            />,
            <Models agent={name} account={account} near={near} />,
            <RowActions client={client} listed={listed} agent={agent} id={account.id} />,
          ])}
        />
      )}
    </Section>
  );
};

/**
 * Each agent's accounts as its accounts provider reads them now: per account its opaque id, state, 5-hour and 7-day use
 * against its lines (amber within `app.usageNearPoints`), each model's own use and the row actions of approved extensions;
 * then the `accounts.section` slot.
 */
export const Accounts = ({ client }: { client: Api }): ReactNode => {
  const accounts = useAccounts(client);
  const thresholds = useAnswer(['thresholds'], () => client.GET('/api/thresholds'));
  const listed = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered) ?? [];
  return (
    <Stack gap="xl">
      <Shown {...accounts}>
        {(report) => (
          <Shown {...thresholds}>
            {({ usageNearPoints }) =>
              report.agents.map((agent) => (
                <AgentAccounts key={agent.agent} client={client} listed={listed} agent={agent} near={usageNearPoints} />
              ))
            }
          </Shown>
        )}
      </Shown>
      <ExtensionSlotSection client={client} slot="accounts.section" contexts={rowContexts(dataOf(accounts.answered))} />
    </Stack>
  );
};
