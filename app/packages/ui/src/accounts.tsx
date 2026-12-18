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
import { UsageWindow } from './usage-lines.tsx';
import { useNow } from './when.tsx';

type Agent = components['schemas']['Accounts']['agents'][number];
type Account = Agent['accounts'][number];
type Window = Account['fiveHour'];
type UsageWindowOf = NonNullable<Window>;
type Listed = components['schemas']['ExtensionList'];
type Parts = Slotted<Listed[number]>[];

// Tooltips show on keyboard focus as on hover.
const FOCUS_TOO = { hover: true, focus: true, touch: false };

// A window's meter against its line.
const WindowCell = ({
  label,
  window,
  line,
  near,
}: {
  label: string;
  window: UsageWindowOf;
  line: number;
  near: number;
}) => <UsageWindow label={label} meter={usageMeter(window, line, near, useNow())} />;

// Whether the account is the one in use, held out by the switcher, or neither.
const stateOf = ({ active, disabled }: Account): 'active' | 'off' | 'idle' => {
  if (active) return 'active';
  return disabled ? 'off' : 'idle';
};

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
  const groups = Map.groupBy(Object.keys(account.models), (model) => account.models[model]?.group ?? model);
  const own = account.fiveHour !== null || account.sevenDay !== null || groups.size === 0;
  const rows: Omit<Row, 'first'>[] = [
    ...(own
      ? [{ key: account.id, account, bucket: null, fiveHour: account.fiveHour, sevenDay: account.sevenDay }]
      : []),
    ...[...groups].map(([name, models]) => {
      const windows = account.models[models[0] ?? ''];
      return {
        key: `${account.id} ${name}`,
        account,
        bucket: { name, models },
        fiveHour: windows?.fiveHour ?? null,
        sevenDay: windows?.sevenDay ?? null,
      };
    }),
  ];
  return rows.map((row, index) => ({ ...row, first: index === 0 }));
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

// An agent's accounts as a table, a row per account and quota bucket, or why its reading is unknown. Detail holds a status
// other than ok, and shows, as Action does, only where a row has one.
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
  const rows = accounts.flatMap(rowsOf);
  const detail = accounts.some(({ status }) => status !== 'ok');
  const label = ({ account, bucket }: Row, window: 'fiveHour' | 'sevenDay') =>
    text('ui.usage.meter', {
      agent: name,
      account: bucket === null ? account.id : `${account.id} ${bucket.name}`,
      window,
    });
  const from = accounts[0]?.lines.from;
  return (
    <Section title={name}>
      {state === 'unknown' ? (
        <Text size="sm">{text('ui.accounts.unknown', { why: why ?? '' })}</Text>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            {text('ui.accounts.source', { reader })}
            {from !== undefined && ` ${text('ui.accounts.lines', { from })}`}
          </Text>
          <Listing
            columns={[
              'account',
              'state',
              'five_hour',
              'seven_day',
              ...(detail ? (['detail'] as const) : []),
              ...(parts.length > 0 ? (['action'] as const) : []),
            ]}
            empty={text('ui.accounts.none')}
            rows={rows.map((row) => {
              const { account, first } = row;
              return [
                row.key,
                <AccountCell {...row} />,
                text('ui.accounts.state', { state: stateOf(account) }),
                // A dash where the reading has no such window.
                row.fiveHour && (
                  <WindowCell
                    label={label(row, 'fiveHour')}
                    window={row.fiveHour}
                    line={account.lines.fiveHour}
                    near={near}
                  />
                ),
                row.sevenDay && (
                  <WindowCell
                    label={label(row, 'sevenDay')}
                    window={row.sevenDay}
                    line={account.lines.weekly}
                    near={near}
                  />
                ),
                ...(detail ? [first && account.status !== 'ok' ? <Code fz="xs">{account.status}</Code> : null] : []),
                ...(parts.length > 0
                  ? [first ? <RowActions client={client} parts={parts} id={account.id} /> : null]
                  : []),
              ];
            })}
          />
        </>
      )}
    </Section>
  );
};

/**
 * Each agent's accounts as its accounts provider reads them now, with the command it reads from: a row per account and quota
 * bucket with its name and opaque id, state, 5-hour and 7-day use against its lines (amber within `app.usageNearPoints`) and
 * the row actions of approved extensions; then the `accounts.section` slot.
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
