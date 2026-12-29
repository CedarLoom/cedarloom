import './usage-now.css';
import { type JsonValue, type SettingField, shownPct, usageMeters } from '@cedarloom/core';
import { Group, Text } from '@mantine/core';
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

// The account in use, else the first, with its fullest window of the length: the one that stops new work first.
const readingOf = (agent: Agent, short: boolean, now: number) => {
  const rows = usageMeters({ agents: [{ ...agent, listed: true }] }, 0, now);
  const first = rows.find(({ active }) => active) ?? rows[0];
  if (first === undefined) return null;
  const [row = first] = rows
    .filter(({ account }) => account === first.account)
    .toSorted((a, b) => fullest(b.windows, short) - fullest(a.windows, short));
  const meter = row.windows.filter((window) => window.short === short).toSorted((a, b) => b.pct - a.pct)[0];
  const from = (agent.accounts.find(({ active }) => active) ?? agent.accounts[0])?.lines.from;
  return { row, meter, own: from === 'account' };
};

const fullest = (windows: readonly { pct: number; short: boolean }[], short: boolean): number =>
  Math.max(-1, ...windows.filter((window) => window.short === short).map(({ pct }) => pct));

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
  const meter = reading?.meter;
  const mark = reading?.own === true && meter !== undefined ? meter.line : Number(line);
  const said = (): string => {
    if (answered === null) return text('ui.usage.now-reading');
    if (failure !== null) return text('ui.accounts.unknown', { why: failure });
    if (read?.state === 'unknown') return text('ui.accounts.unknown', { why: read.why ?? '' });
    if (reading === null) return text('ui.accounts.none');
    if (meter === undefined) return reading.row.windows.length === 0 ? noWindows(reading.row) : usageText(null, shows);
    return [
      text('ui.usage.series', { agent, account: accountText(reading.row) }),
      ...(meter.resetsAt === null
        ? []
        : [text('ui.accounts.full-again', { at: clockText(meter.resetsAt, now) })]),
      ...(reading.own ? [text('ui.usage.now-own')] : []),
    ].join(' · ');
  };
  return (
    <div className="usage-now">
      <Group gap="xs" wrap="nowrap">
        {meter === undefined ? (
          <div className="usage-bar" aria-hidden>
            <div className="usage-bar-line" style={{ left: `${String(shownPct(mark, shows, 1))}%` }} />
          </div>
        ) : (
          <UsageBar
            label={text('ui.usage.meter', {
              agent,
              account: reading === null ? '' : accountText(reading.row),
              window: meter.window,
            })}
            meter={{ ...meter, line: mark, near: meter.pct >= mark }}
          />
        )}
        <Text size="sm" className="usage-pct">
          {meter === undefined ? '' : usageText(meter.pct, shows)}
        </Text>
      </Group>
      <Text size="xs" c="dimmed" className="usage-now-said">
        {said()}
      </Text>
    </div>
  );
};
