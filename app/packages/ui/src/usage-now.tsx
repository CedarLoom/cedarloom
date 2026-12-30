import './usage-now.css';
import {
  type JsonValue,
  type SettingField,
  shownPct,
  usageMeters,
  type UsageShows,
  type WindowUse,
} from '@cedarloom/core';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { accountText, noWindows } from './account-text.ts';
import type { Api } from './api.ts';
import { dataOf, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { clockText } from './task-format.ts';
import { useAccounts } from './use-accounts.ts';
import { UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { useNow } from './when.tsx';

type Agent = components['schemas']['Accounts']['agents'][number];

/** The agent and the window whose line the setting is; null for any other setting. */
export const usageLineOf = ({ path }: Pick<SettingField, 'path'>): { agent: string; short: boolean } | null => {
  const [usage, lines, agent, window] = path;
  if (usage !== 'usage' || lines !== 'lines' || agent === undefined || window === undefined) return null;
  return { agent, short: window === 'fiveHour' };
};

const fullest = (windows: readonly WindowUse[], short: boolean): WindowUse | undefined =>
  windows.filter((window) => window.short === short).toSorted((a, b) => b.pct - a.pct)[0];

// The account in use, else the first, with its fullest window of the length: the one that stops new work first.
const readingOf = (agent: Agent, short: boolean, now: number) => {
  const rows = usageMeters({ agents: [{ ...agent, listed: true }] }, 0, now);
  const first = rows.find(({ active }) => active) ?? rows[0];
  if (first === undefined) return null;
  const [found] = rows
    .filter(({ account }) => account === first.account)
    .flatMap((row) => {
      const meter = fullest(row.windows, short);
      return meter === undefined ? [] : [{ row, meter }];
    })
    .toSorted((a, b) => b.meter.pct - a.meter.pct);
  const { lines } = agent.accounts.find(({ active }) => active) ?? agent.accounts[0] ?? {};
  return { row: found?.row ?? first, meter: found?.meter, own: lines?.from === 'account' };
};
type Reading = NonNullable<ReturnType<typeof readingOf>>;

// Whose use it is and when the window is full again, or why there is none to show.
const saidOf = (read: Agent | undefined, reading: Reading | null, shows: UsageShows, now: number): string => {
  if (read?.state === 'unknown') return text('ui.accounts.unknown', { why: read.why ?? '' });
  if (reading === null) return text('ui.accounts.none');
  const { row, meter, own } = reading;
  if (meter === undefined) return row.windows.length === 0 ? noWindows(row) : usageText(null, shows);
  return [
    text('ui.usage.series', { agent: row.agent, account: accountText(row) }),
    ...(meter.resetsAt === null ? [] : [text('ui.accounts.full-again', { at: clockText(meter.resetsAt, now) })]),
    ...(own ? [text('ui.usage.now-own')] : []),
  ].join(' · ');
};

// The use as a bar with a mark at `line`; without a reading the mark alone.
const Bar = ({ reading, line }: { reading: Reading | null; line: number }): ReactNode => {
  const shows = useUsageShows();
  const meter = reading?.meter;
  if (reading === null || meter === undefined)
    return (
      <div className="usage-bar" aria-hidden>
        <div className="usage-bar-line" style={{ left: `${String(shownPct(line, shows, 1))}%` }} />
      </div>
    );
  const { row, own } = reading;
  const mark = own ? meter.line : line;
  return (
    <>
      <UsageBar
        label={text('ui.usage.meter', { agent: row.agent, account: accountText(row), window: meter.window })}
        meter={{ ...meter, line: mark, near: meter.pct >= mark }}
      />
      <Text size="sm" className="usage-pct">
        {usageText(meter.pct, shows)}
      </Text>
    </>
  );
};

/** What is used now of the window whose line a setting is, as a bar with a mark at `line`, or at the account's own line; it holds its place while it reads. */
export const UsageNow = ({
  client,
  agent,
  short,
  line,
}: {
  client: Api;
  agent: string;
  short: boolean;
  line: JsonValue | undefined;
}): ReactNode => {
  const now = useNow();
  const shows = useUsageShows();
  const { answered } = useAccounts(client);
  const failure = useFailureOf()(answered);
  const read = dataOf(answered)?.agents.find((one) => one.agent === agent);
  const reading = read === undefined ? null : readingOf(read, short, now);
  const said = (): string => {
    if (answered === null) return text('ui.usage.now-reading');
    return failure === null ? saidOf(read, reading, shows, now) : text('ui.accounts.unknown', { why: failure });
  };
  return (
    <div className="usage-now">
      <div className="usage-now-bar">
        <Bar reading={reading} line={Number(line)} />
      </div>
      <Text size="xs" c="dimmed" className="usage-now-said">
        {said()}
      </Text>
    </div>
  );
};
