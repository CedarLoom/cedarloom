import { type Slotted, slotted, usageMeter } from '@cedarloom/core';
import { Code, Group, Stack, Text, Tooltip, VisuallyHidden } from '@mantine/core';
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
import { FOCUS_TOO, UsageWindow } from './usage-lines.tsx';
import { useNow } from './when.tsx';

type Report = components['schemas']['Accounts'];
type Agent = Report['agents'][number];
type Account = Agent['accounts'][number];
type Window = Account['fiveHour'];
type Listed = components['schemas']['ExtensionList'];
type Parts = Slotted<Listed[number]>[];

// A window's meter against its line.
const WindowCell = ({
  label,
  window,
  line,
  near,
}: {
  label: string;
  window: NonNullable<Window>;
  line: number;
  near: number;
}) => <UsageWindow label={label} meter={usageMeter(window, line, near, useNow())} />;

// Whether the account is the one in use, held out by the switcher, or neither.
const stateOf = ({ active, disabled }: Account): 'active' | 'off' | 'idle' => {
  if (active) return 'active';
  return disabled ? 'off' : 'idle';
};

// The account's state, with its provider's status below it where that is not ok, on its first row.
const StateCell = ({ account, first }: Row): ReactNode => (
  <Stack gap={0} align="flex-start">
    <Text size="sm">{text('ui.accounts.state', { state: stateOf(account) })}</Text>
    {first && account.status !== 'ok' && <Code fz="xs">{account.status}</Code>}
  </Stack>
);

/** A row of an account's table: the account's own windows (no bucket), or one quota bucket its models share. */
interface Row {
  key: string;
  account: Account;
  first: boolean;
  bucket: { name: string; models: string[] } | null;
  fiveHour: Window;
  sevenDay: Window;
}

// The account's own row where it has windows of its own or no models, then a row per quota group of its models, or per model
// where the reader names no group (such as cswap's Fable).
const rowsOf = (account: Account): Row[] => {
  const groups = [...Map.groupBy(Object.keys(account.models), (model) => account.models[model]?.group ?? model)];
  const own = account.fiveHour !== null || account.sevenDay !== null || groups.length === 0;
  const buckets: Row[] = groups.map(([name, models], index) => {
    const windows = account.models[models[0] ?? ''];
    return {
      key: `${account.id} ${name}`,
      account,
      first: !own && index === 0,
      bucket: { name, models },
      fiveHour: windows?.fiveHour ?? null,
      sevenDay: windows?.sevenDay ?? null,
    };
  });
  const self = {
    key: account.id,
    account,
    first: true,
    bucket: null,
    fiveHour: account.fiveHour,
    sevenDay: account.sevenDay,
  };
  return own ? [self, ...buckets] : buckets;
};

// The account by its provider's name and id, and the bucket a row shows: its group with its model count, the models on hover.
const AccountCell = ({ account: { id, name }, bucket }: Row): ReactNode => (
  <Stack gap={0}>
    <Group gap="xs" wrap="nowrap">
      {name !== null && <Text size="sm">{name}</Text>}
      <Code fz="xs">{id}</Code>
    </Group>
    {bucket !== null &&
      (bucket.models.length > 1 ? (
        <Tooltip label={bucket.models.join(', ')} multiline w={280} events={FOCUS_TOO}>
          <Text size="xs" c="dimmed" className="usage-tip" tabIndex={0}>
            {text('ui.accounts.group', { name: bucket.name, count: bucket.models.length })}
            <VisuallyHidden>{`: ${bucket.models.join(', ')}`}</VisuallyHidden>
          </Text>
        </Tooltip>
      ) : (
        <Text size="xs" c="dimmed">
          {bucket.name}
        </Text>
      ))}
  </Stack>
);

// The `accounts.row` actions of approved extensions whose `when` matches the agent's rows, each keyed by the account's id.
const RowActions = ({ client, parts, id }: { client: Api; parts: Parts; id: string }) =>
  parts.map((part) =>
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

// A row's key and cells: its account and bucket, state, 5-hour and 7-day meters (a dash where the reading has no such window), and
// the row actions on the account's first row where any action matches.
const cellsOf = (
  row: Row,
  agent: string,
  near: number,
  actions: ((id: string) => ReactNode) | null,
): [string, ...ReactNode[]] => {
  const { account, bucket } = row;
  const meter = (window: 'fiveHour' | 'sevenDay', line: number) => {
    const reading = row[window];
    const name = bucket === null ? account.id : `${account.id} ${bucket.name}`;
    const label = text('ui.usage.meter', { agent, account: name, window });
    return reading && <WindowCell label={label} window={reading} line={line} near={near} />;
  };
  return [
    row.key,
    <AccountCell {...row} />,
    <StateCell {...row} />,
    meter('fiveHour', account.lines.fiveHour),
    meter('sevenDay', account.lines.weekly),
    ...(actions === null ? [] : [row.first ? actions(account.id) : null]),
  ];
};

// An agent's accounts as a table, a row per account and quota bucket, under where its reading comes from and where its lines
// come from; or why its reading is unknown. The Action column shows only where an action matches the agent's rows.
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
  const { agent: name, reader, state, why, accounts } = agent;
  const parts = slotted(listed, 'accounts.row', [contextOf(agent)]).filter((part) => part.actions.length > 0);
  const actions = parts.length === 0 ? null : (id: string) => <RowActions client={client} parts={parts} id={id} />;
  const rows = accounts.flatMap(rowsOf);
  // Where the lines come from, only where a window has one.
  const from = rows.some(({ fiveHour, sevenDay }) => fiveHour ?? sevenDay) ? accounts[0]?.lines.from : undefined;
  if (state === 'unknown') {
    return (
      <Section title={name}>
        <Text size="sm">{text('ui.accounts.unknown', { why: why ?? '' })}</Text>
      </Section>
    );
  }
  return (
    <Section title={name}>
      <Text size="sm" c="dimmed">
        {text('ui.accounts.source', { reader })}
        {from !== undefined && ` ${text('ui.accounts.lines', { from })}`}
      </Text>
      <Listing
        columns={['account', 'state', 'five_hour', 'seven_day', ...(parts.length > 0 ? (['action'] as const) : [])]}
        empty={text('ui.accounts.none')}
        rows={rows.map((row) => cellsOf(row, name, near, actions))}
      />
    </Section>
  );
};

/**
 * Each agent's accounts as its accounts provider reads them now, with where the reading comes from: a row per account and quota
 * bucket with its name and opaque id, state, 5-hour and 7-day use against its lines (amber within `app.usageNearPoints`) and
 * the row actions of approved extensions; then the `accounts.section` slot.
 */
export const Accounts = ({ client }: { client: Api }): ReactNode => {
  const accounts = useAccounts(client);
  const thresholds = useAnswer(['thresholds'], () => client.GET('/api/thresholds'));
  const extensions = useAnswer(['extensions'], () => client.GET('/api/extensions'));
  const tables = ({ agents }: Report, near: number, listed: Listed) =>
    agents.map((agent) => (
      <AgentAccounts key={agent.agent} client={client} listed={listed} agent={agent} near={near} />
    ));
  // The tables wait for the extension list, so the Action column never appears after them; without the list they have none,
  // below why it failed.
  return (
    <Stack gap="xl">
      <Shown {...accounts}>
        {(report) => (
          <Shown {...thresholds}>
            {({ usageNearPoints }) => (
              <Shown
                {...extensions}
                failed={(alert) => (
                  <>
                    {alert}
                    {tables(report, usageNearPoints, [])}
                  </>
                )}
              >
                {(listed) => tables(report, usageNearPoints, listed)}
              </Shown>
            )}
          </Shown>
        )}
      </Shown>
      <ExtensionSlotSection client={client} slot="accounts.section" contexts={rowContexts(dataOf(accounts.answered))} />
    </Stack>
  );
};
