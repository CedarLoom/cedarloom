import './accounts.css';
import { type AccountRole, type Slotted, slotted, usageMeter, windowsOf } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Switch, Text, Title, Tooltip, VisuallyHidden } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { ActionColumn, useColumn } from './extension-actions.tsx';
import { contextOf, rowContexts, sectionParts } from './accounts-slot.tsx';
import { ExtensionSlotSection, ON_SCREEN, SectionControls } from './extension-slot.tsx';
import { SidePane } from './frame.tsx';
import { Empty, Listing, ListingSkeleton } from './listing.tsx';
import { dataOf, focusedInPlace, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { SignInState, useSignIn } from './sign-in.tsx';
import { clockText, timeText } from './task-format.ts';
import { useAccounts } from './use-accounts.ts';
import { FOCUS_TOO, UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { useNow } from './when.tsx';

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

// When a window is full again, as its clock time, with the whole time on hover and for screen readers.
const FullAgain = ({ at, now }: { at: string; now: number }): ReactNode => {
  const absolute = timeText(at);
  return (
    <time dateTime={at} title={absolute}>
      {text('ui.accounts.full-again', { at: clockText(at, now) })}
      <VisuallyHidden>{` (${absolute})`}</VisuallyHidden>
    </time>
  );
};

// A window's meter: the bar with its line's tick beside the use, and below when it is full again; `name` labels a model or group.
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
          <Text span size="sm" c="dimmed" className="account-meter-name">
            {name}
          </Text>
        )}
        <UsageBar label={label} meter={meter} />
        <Text span size="sm" className="usage-pct">
          {usageText(meter.pct, shows)}
        </Text>
        <Text span size="sm" c="dimmed" className="account-full">
          {meter.resetsAt !== null && <FullAgain at={meter.resetsAt} now={now} />}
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

// Until when an account that may take work is held at the line of one of its own windows; null where none holds it.
const heldUntil = (account: Account, now: number): string | null => {
  if (account.disabled) return null;
  const held = windowsOf(account, account.lines)
    .map((use) => usageMeter(use, use.line, 0, now))
    .flatMap(({ near, resetsAt }) => (near && resetsAt !== null ? [resetsAt] : []));
  return held.toSorted((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
};

// The account's state as a dot and in words, until when its line holds new work, and its provider's status where that is not ok.
const StateLine = ({ account }: { account: Account }): ReactNode => {
  const now = useNow();
  const until = heldUntil(account, now);
  return (
    <>
      <Group gap={6} wrap="nowrap">
        <span className="account-dot" data-state={stateOf(account)} aria-hidden />
        <Text size="sm" c="dimmed">
          {text('ui.accounts.state', { state: stateOf(account) })}
        </Text>
        {account.status !== 'ok' && <Code fz="sm">{account.status}</Code>}
      </Group>
      {until !== null && <Text size="sm">{text('ui.accounts.held', { until: clockText(until, now) })}</Text>}
    </>
  );
};

// The account by its provider's name and id, which opens it in the side column, its state, and each quota group of several
// models, the models on hover.
const AccountCell = ({
  account,
  buckets,
  show,
}: {
  account: Account;
  buckets: Bucket[];
  show: () => void;
}): ReactNode => (
  <Stack gap={2}>
    <Anchor component="button" type="button" size="sm" className="account-name" data-opens onClick={show}>
      {account.name !== null && `${account.name} `}
      <Code fz="sm">{account.id}</Code>
    </Anchor>
    <StateLine account={account} />
    {buckets
      .filter(({ models }) => models.length > 1)
      .map(({ name, models }) => (
        <Tooltip key={name} label={models.join(', ')} multiline w={280} events={FOCUS_TOO}>
          <Text size="sm" c="dimmed" className="usage-tip" tabIndex={0}>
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

// The roles whose actions stand in the row; the others stand in the side column.
const INLINE: readonly AccountRole[] = ['use', 'turn-on', 'turn-off'];

const actionsOf = (parts: Parts) => {
  const found = parts.flatMap(({ id, actions }) => actions.map((action) => ({ id, action })));
  const [use, on, off] = INLINE.map((role) => found.find(({ action }) => action.role === role));
  const inline = new Set([use, on, off]);
  return { use, on, off, rest: found.filter((one) => !inline.has(one)) };
};

type ActionsProps = Open & { parts: Parts };

/** An account's actions in its row: use as its button, turn-on and turn-off as one switch; an action that is off says why. */
const RowActions = ({ parts, ...props }: ActionsProps): ReactNode => {
  const { use, on, off } = actionsOf(parts);
  return (
    <Group gap="xs" wrap="nowrap">
      {(on ?? off) && <OnSwitch {...props} on={on} off={off} />}
      {use && <UseButton {...props} use={use} />}
    </Group>
  );
};

// The other actions, each beside what it does or why it is off, remove in the danger color.
const FootActions = ({ rest, account, onOpen }: Open & { rest: Found[] }): ReactNode => (
  <div className="account-actions">
    {rest.map((one) => {
      const why = whyOff(one.action.role, account);
      return (
        <div key={`${one.id}:${one.action.name}`}>
          <Text size="sm" c="dimmed">
            {why ?? one.action.description}
          </Text>
          <Button
            size="xs"
            variant="default"
            {...(one.action.role === 'remove' && why === null && { c: 'var(--cl-danger-text)' })}
            disabled={why !== null}
            aria-label={named(one.action, account)}
            onClick={() => onOpen(one)}
          >
            {one.action.name}
          </Button>
        </div>
      );
    })}
  </div>
);

type TableProps = {
  /** Asks to run an action on an account. */
  ask: (account: Account, found: Found) => void;
  parts: Parts;
  agent: Agent;
  near: number;
  /** The account in the side column, as `keyOf` names it. */
  opened: string | null;
  show: (key: string | null) => void;
};

const keyOf = (agent: Agent, account: Account): string => `${agent.agent} ${account.id}`;

// An account in the side column: where new work stops, each window with its models' own, and the actions its row leaves out.
const AccountPane = ({
  ask,
  parts,
  agent: { agent },
  near,
  account,
  close,
}: Omit<TableProps, 'opened' | 'show'> & { account: Account; close: () => void }): ReactNode => {
  const shows = useUsageShows();
  const { rest } = actionsOf(parts);
  const windows = [
    ['fiveHour', 'five_hour', account.lines.fiveHour],
    ['sevenDay', 'seven_day', account.lines.weekly],
  ] as const;
  return (
    <SidePane
      title={`${agent} ${account.name ?? account.id}`}
      onClose={close}
      foot={
        rest.length > 0 ? <FootActions rest={rest} account={account} onOpen={(one) => ask(account, one)} /> : undefined
      }
    >
      {/* The focus goes there, so Escape closes it. */}
      <Stack gap="md" tabIndex={-1} ref={focusedInPlace} className="account-pane">
        <div>
          <Code fz="sm">{account.id}</Code>
          <StateLine account={account} />
        </div>
        {windows.map(([span, column, line]) => (
          <Stack key={span} gap={4}>
            <Title order={3} size="h6">
              {text('ui.column', { column })}
            </Title>
            <WindowCell agent={agent} account={account} buckets={bucketsOf(account)} span={span} near={near} />
            <Text size="sm">{text('ui.accounts.limit-line', { window: span, line: usageText(line, shows, 1) })}</Text>
          </Stack>
        ))}
      </Stack>
    </SidePane>
  );
};

const COLUMNS = ['account', 'five_hour', 'seven_day', 'action'] as const;

// The table of an agent's accounts in the provider's order, a row per account; the Action column only where `parts` holds an action.
const AccountsTable = ({ opened, show, ...shown }: TableProps): ReactNode => {
  const { ask, parts, agent, near } = shown;
  const open = agent.accounts.find((account) => keyOf(agent, account) === opened);
  const rowOf = (account: Account): [string, ...ReactNode[]] => {
    const buckets = bucketsOf(account);
    const windowOf = (span: Span): ReactNode => (
      <WindowCell key={span} agent={agent.agent} account={account} buckets={buckets} span={span} near={near} />
    );
    const actions =
      parts.length > 0
        ? [<RowActions key="action" parts={parts} account={account} onOpen={(one) => ask(account, one)} />]
        : [];
    return [
      account.id,
      <AccountCell key="account" account={account} buckets={buckets} show={() => show(keyOf(agent, account))} />,
      windowOf('fiveHour'),
      windowOf('sevenDay'),
      ...actions,
    ];
  };
  return (
    <div className="accounts-table">
      <Listing
        columns={COLUMNS.filter((column) => column !== 'action' || parts.length > 0)}
        rows={agent.accounts.map(rowOf)}
      />
      {open !== undefined && <AccountPane key={opened} {...shown} account={open} close={() => show(null)} />}
    </div>
  );
};

// Whether any of the accounts has a window, its own or a bucket's.
const meteredOf = (accounts: Account[]): boolean =>
  accounts.some((account) =>
    [account, ...Object.values(account.models)].some((windows) => windowsOf(windows, account.lines).length > 0),
  );

// Where an agent's reading comes from, where its lines come from and what a bar's tick marks, above its accounts as a table.
const Reading = ({ parts, ...shown }: TableProps): ReactNode => {
  const { reader, accounts } = shown.agent;
  const metered = meteredOf(accounts);
  // Where the lines come from, only where a window has one.
  const from = metered ? accounts[0]?.lines.from : undefined;
  const shows = useUsageShows();
  return (
    <>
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
      {accounts.length === 0 ? <Empty>{text('ui.accounts.none')}</Empty> : <AccountsTable parts={parts} {...shown} />}
    </>
  );
};

// Whether why an agent's usage is unread says more than its sign-in: not where it is signed out, not installed or unread for the same reason.
const ownWhy = ({ signIn, why }: Agent): boolean =>
  signIn === null || signIn.state === 'signed-in' || (signIn.state === 'unread' && signIn.why !== why);

// An agent's section: the state of its own account, with its sign-in, where no extension provides its accounts, then its accounts,
// or why its reading is unknown.
const AgentAccounts = ({
  client,
  listed,
  header,
  ...shown
}: Omit<TableProps, 'parts'> & { client: Api; listed: Listed; header: Parts }) => {
  const { agent } = shown;
  const parts = slotted(listed, 'accounts.row', [contextOf(agent)]).filter((part) => part.actions.length > 0);
  const { button, question } = useSignIn(client, agent);
  const aside = (
    <Group gap="xs">
      <SectionControls client={client} parts={header} />
      {button}
    </Group>
  );
  return (
    <>
      <Section title={agent.agent} aside={aside}>
        {agent.signIn !== null && <SignInState signIn={agent.signIn} />}
        {agent.state === 'read' && agent.signIn?.state !== 'not-installed' && <Reading parts={parts} {...shown} />}
        {agent.state === 'unknown' && ownWhy(agent) && (
          <Text size="sm">{text('ui.accounts.unknown', { why: agent.why ?? '' })}</Text>
        )}
      </Section>
      {question}
    </>
  );
};

// What the side column holds: the opened account, and above it the page's one question, an action on an account to confirm.
const useSideColumn = (client: Api) => {
  const [opened, setOpened] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ account: Account; found: Found } | null>(null);
  const column = useColumn();
  const ask = (account: Account, found: Found): void => {
    if (column.ask()) setAsked({ account, found });
  };
  // Another account would cover the question, so it opens only where the question can close.
  const show = (key: string | null): void => {
    if (column.leave()) setOpened(key);
  };
  const question = asked && (
    <ActionColumn
      client={client}
      id={asked.found.id}
      refresh={ON_SCREEN}
      action={asked.found.action}
      row={asked.account.id}
      initial={asked.found.action.role === 'set-limit' ? asked.account.lines.fiveHour : undefined}
      column={column}
    />
  );
  return { opened, show, ask, question };
};

/**
 * Each agent's accounts as its accounts provider last read them, with where the reading comes from: a row per account with
 * its name, opaque id and state, its use of each window against its lines (amber within `app.usageNearPoints`) and when it is
 * full again, with a meter per quota bucket of its models, and the row actions of approved extensions; an account opens in the
 * side column with its lines and its other actions. Then the `accounts.section` slot.
 */
export const Accounts = ({ client }: { client: Api }): ReactNode => {
  const accounts = useAccounts(client);
  const { opened, show, ask, question } = useSideColumn(client);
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
        opened={opened}
        show={show}
        ask={ask}
        header={header.get(agent.agent) ?? []}
      />
    ));
  };
  // The tables wait for the extension list, so the Action column never appears after them; without the list they have none,
  // below why it failed.
  return (
    <Stack gap="xl">
      <Shown {...accounts} pending={<ListingSkeleton columns={COLUMNS} lines={3} />}>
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
      {/* Beside the account's own column, not in it, so Escape closes the question alone. */}
      {question}
    </Stack>
  );
};
