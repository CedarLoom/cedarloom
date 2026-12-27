import './accounts.css';
import { type AccountRole, type Slotted, slotted, usageMeter, windowsOf } from '@cedarloom/core';
import {
  ActionIcon,
  Button,
  Code,
  Group,
  Menu,
  Popover,
  Stack,
  Switch,
  Table,
  Text,
  Tooltip,
  VisuallyHidden,
} from '@mantine/core';
import { Ellipsis } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { ActionColumn, useColumn } from './extension-actions.tsx';
import { contextOf, rowContexts, sectionParts } from './accounts-slot.tsx';
import { ExtensionSlotSection, ON_SCREEN, SectionControls } from './extension-slot.tsx';
import { Empty } from './listing.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { language, text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { timeText } from './task-format.ts';
import { useAccounts } from './use-accounts.ts';
import { FOCUS_TOO, UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { relativeText, useNow } from './when.tsx';

type Report = components['schemas']['Accounts'];
type Agent = Report['agents'][number];
type Account = Agent['accounts'][number];
type Windows = Pick<Account, 'fiveHour' | 'sevenDay' | 'others'>;
type Listed = components['schemas']['ExtensionList'];
type Action = Listed[number]['actions'][number];
type Parts = Slotted<Listed[number]>[];
type Span = 'fiveHour' | 'sevenDay';
/** A row action with the extension that declares it. */
type Found = { id: string; action: Action };

const MINUTE = 60_000;
const units = Object.fromEntries(
  (['minute', 'hour', 'day'] as const).map((unit) => [
    unit,
    new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'narrow' }),
  ]),
);

// How long until `at`, short: minutes below an hour, hours below a day, else days.
const shortUntil = (at: number, now: number): string => {
  const minutes = Math.max(0, Math.round((at - now) / MINUTE));
  if (minutes < 60) return units['minute']?.format(minutes) ?? '';
  const hours = Math.round(minutes / 60);
  return hours < 24 ? (units['hour']?.format(hours) ?? '') : (units['day']?.format(Math.round(hours / 24)) ?? '');
};

// When a window resets, as a short span with the time itself on hover and in full for screen readers.
const ResetsShort = ({ at, now }: { at: string; now: number }): ReactNode => {
  const absolute = timeText(at);
  return (
    <time dateTime={at} title={absolute} className="account-resets">
      <span aria-hidden>{shortUntil(Date.parse(at), now)}</span>
      <VisuallyHidden>{`${text('ui.usage.resets', { when: relativeText(Date.parse(at), now) })} (${absolute})`}</VisuallyHidden>
    </time>
  );
};

// A window's meter on one line: the bar with its line's tick, the use and the reset; `name` labels a model or group.
const Meter = ({
  label,
  name,
  window,
  line,
  near,
  unstarted,
}: {
  label: string;
  unstarted: boolean;
  name: string | null;
  window: { pct: number; resetsAt: string | null };
  line: number;
  near: number;
}): ReactNode => {
  const now = useNow();
  const shows = useUsageShows();
  const meter = usageMeter(window, line, near, now);
  // The line on hover and on focus; screen readers read it in the meter's value.
  return (
    <Tooltip label={text('ui.usage.stop', { line: usageText(line, shows, 1) })} events={FOCUS_TOO}>
      <div className="account-meter" data-sub={name !== null} tabIndex={0}>
        {name !== null && (
          <Text span size="xs" c="dimmed" className="account-meter-name">
            {name}
          </Text>
        )}
        <UsageBar label={label} meter={meter} />
        <Text span size={name === null ? 'sm' : 'xs'} className="usage-pct">
          {usageText(meter.pct, shows)}
        </Text>
        <Text span size="xs" c="dimmed">
          {meter.resetsAt !== null && <ResetsShort at={meter.resetsAt} now={now} />}
          {unstarted && text('ui.usage.not-started')}
        </Text>
      </div>
    </Tooltip>
  );
};

/** A quota bucket an account's models share: its group, or the model where the reader names none (such as the accounts provider's Fable). */
interface Bucket {
  name: string;
  models: string[];
  windows: Windows;
}

const bucketsOf = (account: Account): Bucket[] =>
  [...Map.groupBy(Object.keys(account.models), (model) => account.models[model]?.group ?? model)].map(
    ([name, models]) => {
      const windows = account.models[models[0] ?? ''] ?? { fiveHour: null, sevenDay: null, others: [] };
      return { name, models, windows };
    },
  );

// An account's use of its windows shorter than a day, or of the longer ones: its own meters, one of another length than the
// column's by its length, then a smaller one per bucket with such a window; unknown where it has none.
const WindowCell = ({
  agent,
  account,
  buckets,
  span,
  near,
}: {
  agent: string;
  account: Account;
  buckets: Bucket[];
  span: Span;
  near: number;
}): ReactNode => {
  const shows = useUsageShows();
  const inSpan = (windows: Windows) =>
    windowsOf(windows, account.lines).filter(({ short }) => short === (span === 'fiveHour'));
  const named = (window: string) => (window === span ? [] : [window]);
  const shown = [
    ...inSpan(account).map((use) => ({ use, name: named(use.window) })),
    ...buckets.flatMap(({ name, windows }) =>
      inSpan(windows).map((use) => ({ use, name: [name, ...named(use.window)] })),
    ),
  ];
  if (shown.length === 0)
    return (
      <Text span size="sm" c="dimmed">
        {usageText(null, shows)}
      </Text>
    );
  return (
    <Stack gap={4}>
      {shown.map(({ name, use }) => {
        const shownName = name.length === 0 ? null : name.join(' ');
        const of = name.filter((part) => part !== use.window);
        return (
          <Meter
            key={shownName}
            label={text('ui.usage.meter', { agent, account: [account.id, ...of].join(' '), window: use.window })}
            name={shownName}
            window={use}
            line={use.line}
            near={near}
            unstarted={use.window === 'fiveHour' && use.pct === 0 && use.resetsAt === null}
          />
        );
      })}
    </Stack>
  );
};

// Whether the account is the one in use, held out by the switcher, or neither.
const stateOf = ({ active, disabled }: Account): 'active' | 'off' | 'idle' => {
  if (active) return 'active';
  return disabled ? 'off' : 'idle';
};

// The account by its provider's name and id, its state as a dot and a label, its provider's status where that is not ok, and
// each quota group of several models, the models on hover.
const AccountCell = ({ account, buckets }: { account: Account; buckets: Bucket[] }): ReactNode => (
  <Stack gap={2}>
    <Group gap="xs" wrap="nowrap">
      {account.name !== null && <Text size="sm">{account.name}</Text>}
      <Code fz="xs">{account.id}</Code>
    </Group>
    <Group gap={6} wrap="nowrap">
      <span className="account-dot" data-state={stateOf(account)} aria-hidden />
      <Text size="xs" c="dimmed">
        {text('ui.accounts.state', { state: stateOf(account) })}
      </Text>
      {account.status !== 'ok' && <Code fz="xs">{account.status}</Code>}
    </Group>
    {buckets
      .filter(({ models }) => models.length > 1)
      .map(({ name, models }) => (
        <Tooltip key={name} label={models.join(', ')} multiline w={280} events={FOCUS_TOO}>
          <Text size="xs" c="dimmed" className="usage-tip" tabIndex={0}>
            {text('ui.accounts.group', { name, count: models.length })}
            <VisuallyHidden>{`: ${models.join(', ')}`}</VisuallyHidden>
          </Text>
        </Tooltip>
      ))}
  </Stack>
);

// Why an action is off for the account now, or null where it may run.
const whyOff = (role: AccountRole | undefined, account: Account): string | null => {
  if (role === 'use' && account.active) return text('ui.accounts.why', { why: 'active' });
  if (role === 'use' && account.disabled) return text('ui.accounts.why', { why: 'off' });
  if (role === 'remove' && account.active) return text('ui.accounts.why', { why: 'remove-active' });
  return null;
};

// What a row's action control gets: the account, and the action to confirm next.
type Open = { account: Account; onOpen: (found: Found) => void };

// The account's lines now, then its set-limit and reset-limit actions.
const LimitsBody = ({
  account,
  label,
  set,
  reset,
  onOpen,
}: Open & { label: string; set: Found | undefined; reset: Found | undefined }): ReactNode => {
  const shows = useUsageShows();
  const stops = [
    ['fiveHour', account.lines.fiveHour],
    ['sevenDay', account.lines.weekly],
  ] as const;
  return (
    <Stack gap="xs" maw={280}>
      <Text size="sm" fw={600}>
        {label}
      </Text>
      {stops.map(([window, line]) => (
        <Text key={window} size="sm">
          {text('ui.accounts.limit-line', { window, line: usageText(line, shows, 1) })}
        </Text>
      ))}
      <Group gap="xs">
        {[set, reset].map(
          (found) =>
            found && (
              <Button
                key={found.action.name}
                size="xs"
                variant={found === set ? 'filled' : 'default'}
                title={found.action.description}
                onClick={() => onOpen(found)}
              >
                {found.action.name}
              </Button>
            ),
        )}
      </Group>
    </Stack>
  );
};

// The account's limits in a popover, which closes as one of its actions opens.
const Limits = ({ account, set, reset, onOpen }: Open & { set: Found | undefined; reset: Found | undefined }) => {
  const [opened, setOpened] = useState(false);
  const label = text('ui.accounts.limits-of', { id: account.id });
  const target = useRef<HTMLButtonElement>(null);
  const open = (found: Found): void => {
    setOpened(false);
    // The focus comes back there from the side column, as the popover's own button is gone.
    target.current?.focus();
    onOpen(found);
  };
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-end" withArrow shadow="md" trapFocus>
      <Popover.Target>
        <Button ref={target} variant="default" size="xs" aria-label={label} onClick={() => setOpened((now) => !now)}>
          {text('ui.accounts.limits')}
        </Button>
      </Popover.Target>
      <Popover.Dropdown role="dialog" aria-label={label}>
        <LimitsBody account={account} label={label} set={set} reset={reset} onOpen={open} />
      </Popover.Dropdown>
    </Popover>
  );
};

const named = (action: Action, account: Account): string =>
  text('ui.extension.row-action', { action: action.name, row: account.id });

// The use button, which says on hover what it does, or why it is off.
const UseButton = ({ account, use, onOpen }: Open & { use: Found }): ReactNode => {
  const why = whyOff('use', account);
  return (
    <Tooltip label={why ?? use.action.description} multiline w={260} events={FOCUS_TOO}>
      <Button
        variant="default"
        size="xs"
        aria-label={named(use.action, account)}
        {...(why !== null && { 'data-disabled': true })}
        aria-disabled={why !== null}
        onClick={() => why === null && onOpen(use)}
      >
        {use.action.name}
      </Button>
    </Tooltip>
  );
};

// The switch, on while the account is; it asks to run turn-off or turn-on, and is off where that one is missing.
const OnSwitch = ({ account, on, off, onOpen }: Open & { on: Found | undefined; off: Found | undefined }) => {
  const toggle = account.disabled ? on : off;
  return (
    <Tooltip label={toggle?.action.description ?? ''} multiline w={260} events={FOCUS_TOO} disabled={!toggle}>
      <Switch
        size="sm"
        checked={!account.disabled}
        disabled={!toggle}
        aria-label={text('ui.accounts.switch', { id: account.id })}
        onChange={() => toggle && onOpen(toggle)}
      />
    </Tooltip>
  );
};

// A menu entry: the action's name, remove's in the danger color, over what it does or why it is off.
const MenuEntry = ({ account, one, onOpen }: Open & { one: Found }): ReactNode => {
  const why = whyOff(one.action.role, account);
  const danger = one.action.role === 'remove';
  return (
    <Menu.Item
      {...(danger && { color: 'red' })}
      disabled={why !== null}
      aria-label={named(one.action, account)}
      onClick={() => onOpen(one)}
    >
      <Text size="sm" {...(danger && why === null && { c: 'var(--cl-danger-text)' })}>
        {one.action.name}
      </Text>
      <Text size="xs" c="dimmed" maw={240}>
        {why ?? one.action.description}
      </Text>
    </Menu.Item>
  );
};

// The row's menu, for sign-in, remove and each action without a role.
const RowMenu = ({ account, menu, onOpen }: Open & { menu: Found[] }): ReactNode => {
  const target = useRef<HTMLButtonElement>(null);
  const open = (found: Found): void => {
    target.current?.focus();
    onOpen(found);
  };
  return (
    // Its own return of the focus comes after the question opened, and would take the focus from it.
    <Menu position="bottom-end" withinPortal returnFocus={false}>
      <Menu.Target>
        <ActionIcon ref={target} variant="subtle" aria-label={text('ui.accounts.more', { id: account.id })}>
          <Ellipsis size={16} aria-hidden />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {menu.map((one) => (
          <MenuEntry key={`${one.id}:${one.action.name}`} account={account} one={one} onOpen={open} />
        ))}
      </Menu.Dropdown>
    </Menu>
  );
};

// A role's action that the row places inline; the others go to its menu.
const INLINE: readonly AccountRole[] = ['use', 'turn-on', 'turn-off', 'set-limit', 'reset-limit'];

/**
 * An account's actions: use as its button, turn-on and turn-off as one switch, set-limit and reset-limit in a limits popover,
 * and the rest in a menu, remove marked; each opens its confirmation in the side column, and an action that is off says why.
 */
const AccountActions = ({ client, parts, account }: { client: Api; parts: Parts; account: Account }): ReactNode => {
  const [open, setOpen] = useState<Found | null>(null);
  const column = useColumn();
  const found = parts.flatMap(({ id, actions }) => actions.map((action) => ({ id, action })));
  const [use, on, off, set, reset] = INLINE.map((role) => found.find(({ action }) => action.role === role));
  const inline = new Set([use, on, off, set, reset]);
  const menu = found.filter((one) => !inline.has(one));
  const onOpen = (one: Found): void => {
    if (column.ask()) setOpen(one);
  };
  const props = { account, onOpen };
  return (
    <Group gap="xs" wrap="nowrap" justify="flex-end">
      {use && <UseButton {...props} use={use} />}
      {(on ?? off) && <OnSwitch {...props} on={on} off={off} />}
      {(set ?? reset) && <Limits {...props} set={set} reset={reset} />}
      {menu.length > 0 && <RowMenu {...props} menu={menu} />}
      {open && (
        <ActionColumn
          client={client}
          id={open.id}
          refresh={ON_SCREEN}
          action={open.action}
          row={account.id}
          initial={open.action.role === 'set-limit' ? account.lines.fiveHour : undefined}
          column={column}
        />
      )}
    </Group>
  );
};

const COLUMNS = ['account', 'five_hour', 'seven_day', 'action'] as const;

// The table of an agent's accounts, a row per account; the Action column only where `parts` holds an action.
const AccountsTable = ({
  client,
  parts,
  agent,
  near,
}: {
  client: Api;
  parts: Parts;
  agent: Agent;
  near: number;
}): ReactNode => (
  <Table className="accounts-table" style={{ fontVariantNumeric: 'tabular-nums' }}>
    <Table.Thead>
      <Table.Tr>
        {COLUMNS.filter((column) => column !== 'action' || parts.length > 0).map((column) => (
          <Table.Th key={column} ta={column === 'action' ? 'right' : undefined}>
            {text('ui.column', { column })}
          </Table.Th>
        ))}
      </Table.Tr>
    </Table.Thead>
    <Table.Tbody>
      {agent.accounts.map((account) => {
        const buckets = bucketsOf(account);
        return (
          <Table.Tr key={account.id}>
            <Table.Td>
              <AccountCell account={account} buckets={buckets} />
            </Table.Td>
            {(['fiveHour', 'sevenDay'] as const).map((span) => (
              <Table.Td
                key={span}
                data-label={text('ui.column', { column: span === 'fiveHour' ? 'five_hour' : 'seven_day' })}
              >
                <WindowCell agent={agent.agent} account={account} buckets={buckets} span={span} near={near} />
              </Table.Td>
            ))}
            {parts.length > 0 && (
              <Table.Td>
                <AccountActions client={client} parts={parts} account={account} />
              </Table.Td>
            )}
          </Table.Tr>
        );
      })}
    </Table.Tbody>
  </Table>
);

// Whether any of the accounts has a window, its own or a bucket's.
const meteredOf = (accounts: Account[]): boolean =>
  accounts.some((account) =>
    [account, ...Object.values(account.models)].some((windows) => windowsOf(windows, account.lines).length > 0),
  );

// An agent's accounts as a table under where its reading comes from, where its lines come from and what a bar's tick marks;
// or why its reading is unknown.
const AgentAccounts = ({
  client,
  listed,
  agent,
  near,
  header,
}: {
  client: Api;
  listed: Listed;
  agent: Agent;
  near: number;
  header: Parts;
}) => {
  const { agent: name, reader, state, why, accounts } = agent;
  const parts = slotted(listed, 'accounts.row', [contextOf(agent)]).filter((part) => part.actions.length > 0);
  const metered = meteredOf(accounts);
  // Where the lines come from, only where a window has one.
  const from = metered ? accounts[0]?.lines.from : undefined;
  const shows = useUsageShows();
  const controls = <SectionControls client={client} parts={header} />;
  if (state === 'unknown') {
    return (
      <Section title={name} aside={controls}>
        <Text size="sm">{text('ui.accounts.unknown', { why: why ?? '' })}</Text>
      </Section>
    );
  }
  return (
    <Section title={name} aside={controls}>
      <Text size="sm" c="dimmed">
        {text('ui.accounts.source', { reader })}
        {from !== undefined && ` ${text('ui.accounts.lines', { from })}`}
      </Text>
      {metered && (
        <Text size="xs" c="dimmed" className="account-legend">
          <span className="account-legend-tick" aria-hidden />
          {text('ui.accounts.legend', { end: usageText(100, shows) })}
        </Text>
      )}
      {accounts.length === 0 ? (
        <Empty>{text('ui.accounts.none')}</Empty>
      ) : (
        <AccountsTable client={client} parts={parts} agent={agent} near={near} />
      )}
    </Section>
  );
};

/**
 * Each agent's accounts as its accounts provider reads them now, with where the reading comes from: a row per account with
 * its name, opaque id and state, its use of each window against its lines (amber within `app.usageNearPoints`) with a smaller
 * meter per quota bucket of its models, and the row actions of approved extensions; then the `accounts.section` slot.
 */
export const Accounts = ({ client }: { client: Api }): ReactNode => {
  const accounts = useAccounts(client);
  const thresholds = useAnswer(['thresholds'], () => client.GET('/api/thresholds'));
  const extensions = useAnswer(['extensions'], () => client.GET('/api/extensions'));
  const tables = ({ agents }: Report, near: number, listed: Listed) => {
    const header = sectionParts(listed, agents);
    return agents.map((agent) => (
      <AgentAccounts
        key={agent.agent}
        client={client}
        listed={listed}
        agent={agent}
        near={near}
        header={header.get(agent.agent) ?? []}
      />
    ));
  };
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
