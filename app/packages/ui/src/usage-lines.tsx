import './usage-lines.css';
import {
  type AccountUsage,
  shownPct,
  type UsageMeter,
  type UsageResult,
  type UsageShows,
  usageMeters,
  type WindowUse,
} from '@cedarloom/core';
import { Group, Stack, Text, Tooltip, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { accountText, noWindows } from './account-text.ts';
import type { Api } from './api.ts';
import { ChartFrame, type Place } from './chart-frame.tsx';
import { chartColor } from './chart-color.ts';
import { ticks } from './chart-ticks.ts';
import { Empty, Listing } from './listing.tsx';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { percentText, timeText, HOUR_MS } from './task-format.ts';
import { useAccounts } from './use-accounts.ts';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { relativeText, useNow } from './when.tsx';

const HOURS = 24;
/** Readings further apart than this many hours left a gap nobody read, where a chart's line breaks. */
export const GAP_HOURS = 0.5;

/** When a window resets, as how long until then, with the time itself on hover and for screen readers. */
export const Resets = ({ at }: { at: string | null }): ReactNode => {
  const now = useNow();
  if (at === null) return text('ui.usage.resets', { when: null });
  const absolute = timeText(at);
  return (
    <time dateTime={at} title={absolute}>
      {text('ui.usage.resets', { when: relativeText(Date.parse(at), now) })}
      <VisuallyHidden>{` (${absolute})`}</VisuallyHidden>
    </time>
  );
};

/** Tooltips show on keyboard focus as on hover. */
export const FOCUS_TOO = { hover: true, focus: true, touch: false };

/**
 * A bar filled with `used` of `cap`, with a tick at `line` percent where there is one, amber where `near`, which by
 * default is a full one: a meter named `label` that says `value`, or hidden from readers without a `reading`.
 */
export const Meter = ({
  reading,
  line,
}: {
  reading?: { used: number; cap: number; near?: boolean; label: string; value: string } | undefined;
  line?: number;
}): ReactNode => (
  <div
    className="usage-bar"
    {...(reading === undefined
      ? { 'aria-hidden': true }
      : {
          role: 'meter',
          'aria-label': reading.label,
          'aria-valuemin': 0,
          'aria-valuemax': reading.cap,
          'aria-valuenow': Math.min(reading.used, reading.cap),
          'aria-valuetext': reading.value,
          'data-near': reading.near ?? reading.used >= reading.cap,
        })}
  >
    {reading !== undefined && (
      <div
        className="usage-bar-fill"
        style={{ width: `${String(reading.cap > 0 ? Math.min(reading.used / reading.cap, 1) * 100 : 100)}%` }}
      />
    )}
    {line !== undefined && <div className="usage-bar-line" style={{ left: `${String(Math.min(line, 100))}%` }} />}
  </div>
);

/**
 * An account's window as a meter of the used or left part, with a tick at its line, amber once the use is near it.
 */
export const UsageBar = ({ label, meter: { pct, line, near } }: { label: string; meter: UsageMeter }): ReactNode => {
  const shows = useUsageShows();
  return (
    <Meter
      reading={{
        used: shownPct(pct, shows),
        cap: 100,
        near,
        label,
        value: text('ui.usage.value', { use: usageText(pct, shows), line: usageText(line, shows, 1) }),
      }}
      line={shownPct(line, shows, 1)}
    />
  );
};

/**
 * An account's meter of a window with its whole-number use beside it, then its reset and its line as a label whose tooltip
 * says what the line stops and what it does not.
 */
const UsageWindow = ({ label, meter }: { label: string; meter: WindowUse }): ReactNode => {
  const { pct, line, resetsAt } = meter;
  const shows = useUsageShows();
  const stop = usageText(line, shows, 1);
  const tip = text('ui.usage.stop-tip', { line: stop, end: usageText(100, shows) });
  return (
    <Stack gap={0}>
      <Group gap="xs" wrap="nowrap">
        {!['fiveHour', 'sevenDay'].includes(meter.window) && <Text size="xs">{meter.window}</Text>}
        <UsageBar label={label} meter={meter} />
        <Text size="sm" className="usage-pct">
          {usageText(pct, shows)}
        </Text>
      </Group>
      <Text size="xs" c="dimmed">
        <Resets at={resetsAt} />
      </Text>
      <Tooltip label={tip} multiline w={280} events={FOCUS_TOO}>
        <Text size="xs" c="dimmed" className="usage-tip" tabIndex={0}>
          {text('ui.usage.stop', { line: stop })}
          <VisuallyHidden>{` ${tip}`}</VisuallyHidden>
        </Text>
      </Tooltip>
    </Stack>
  );
};

// A row per agent and account, or model group of one: its windows shorter than a day, then the longer ones.
const Meters = ({ accounts }: { accounts: readonly AccountUsage[] }): ReactNode => (
  <Listing
    columns={['agent', 'account', 'five_hour', 'seven_day']}
    dense
    rows={accounts.map((usage) => {
      const account = accountText(usage);
      const windows = (short: boolean) =>
        usage.windows
          .filter((meter) => meter.short === short)
          .map((meter) => (
            <UsageWindow
              key={meter.window}
              label={text('ui.usage.meter', { agent: usage.agent, account, window: meter.window })}
              meter={meter}
            />
          ));
      return [
        `${usage.agent} ${account}`,
        usage.agent,
        account,
        usage.windows.length === 0 ? noWindows(usage) : windows(true),
        windows(false),
      ];
    })}
  />
);

/**
 * An account's 5-hour use now and at each reading of the last 24 hours, by the hours before `now` counted from the
 * left.
 */
interface Series {
  name: string;
  color: string;
  pct: number;
  points: { at: string; x: number; pct: number }[];
}

// The use now as the meters show it, 0 for a window whose reset passed; how near the line it is plays no part.
const seriesOf = (usage: UsageResult, now: number): Series[] =>
  usageMeters(usage, 0, now)
    .flatMap(({ agent, account, group, windows }) => {
      const own = group === null ? windows.find(({ window }) => window === 'fiveHour') : undefined;
      return own === undefined ? [] : [{ agent, account, pct: own.pct }];
    })
    .map(({ agent, account, pct: current }, index) => ({
      name: text('ui.usage.series', { agent, account }),
      color: chartColor(index),
      pct: current,
      points: usage.past.flatMap(({ agent: read, at, fiveHour }) => {
        const pct = read === agent ? fiveHour.find((one) => one.account === account)?.pct : undefined;
        // The clock reads up to a minute late, so a reading after it shows at now.
        const x = Math.min(HOURS, HOURS - (now - Date.parse(at)) / HOUR_MS);
        return pct === undefined || x < 0 ? [] : [{ at, x, pct }];
      }),
    }));

// Each account's line through its readings, and a dashed rule at each 5-hour line, as `shows` plots their used percent.
const Lines = ({
  place,
  series,
  lines,
  shows,
}: {
  place: Place;
  series: Series[];
  lines: number[];
  shows: UsageShows;
}): ReactNode => (
  <>
    {lines.map((line) => (
      <line
        key={line}
        x1={place.left}
        x2={place.left + place.plot}
        y1={place.yOf(shownPct(line, shows, 1))}
        y2={place.yOf(shownPct(line, shows, 1))}
        stroke="var(--cl-warn-line)"
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
    ))}
    {series.map(({ name, color, points }) => (
      <g key={name}>
        <path
          d={points
            .map(({ x, pct }, at) => {
              const joined = at > 0 && x - (points[at - 1]?.x ?? x) <= GAP_HOURS;
              return `${joined ? 'L' : 'M'}${String(place.xOf(x))},${String(place.yOf(shownPct(pct, shows, 1)))}`;
            })
            .join('')}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {points.map(({ at, x, pct }) => (
          <circle key={at} cx={place.xOf(x)} cy={place.yOf(shownPct(pct, shows, 1))} r={3} fill={color} />
        ))}
      </g>
    ))}
  </>
);

const LineSwatch = (): ReactNode => (
  <svg width={14} height={10} aria-hidden style={{ flex: 'none' }}>
    <line x1={0} x2={14} y1={5} y2={5} stroke="var(--cl-warn-line)" strokeWidth={2} strokeDasharray="4 2" />
  </svg>
);

// The 5-hour window of each account over the last 24 hours, against its line; the chart's name holds each value now.
const PastDay = ({ usage }: { usage: UsageResult }): ReactNode => {
  const now = useNow();
  const shows = useUsageShows();
  const title = text('ui.usage.chart', { shows });
  const series = seriesOf(usage, now);
  const lines = [...new Set(usage.agents.flatMap(({ accounts }) => accounts.map((one) => one.lines.fiveHour)))];
  const top = Math.max(100, ...series.flatMap(({ points }) => points.map(({ pct }) => shownPct(pct, shows, 1))));
  const last = series.map(({ name, pct }) => `${name} ${usageText(pct, shows)}`);
  return (
    <Stack gap={4}>
      <Text fw={600}>{title}</Text>
      <ChartFrame
        numbers
        label={[title, ...last].join('; ')}
        legend={[
          ...series.map(({ name, color }) => ({ name, color })),
          ...lines.map((line) => ({
            name: text('ui.usage.line', { line: usageText(line, shows, 1) }),
            color: '',
            swatch: <LineSwatch />,
          })),
        ]}
        x={{ ticks: [0, 6, 12, 18, 24], text: (x) => text('ui.usage.ago', { hours: HOURS - x }) }}
        y={{ ticks: ticks(top), text: (pct) => percentText(pct / 100) }}
        tips={series
          .flatMap(({ name, color, points }) =>
            points.map(({ at, x, pct }) => ({
              title: timeText(at),
              x,
              y: shownPct(pct, shows, 1),
              values: [{ name, color, value: usageText(pct, shows) }],
            })),
          )
          .toSorted((a, b) => a.x - b.x)}
        marks={(place) => <Lines place={place} series={series} lines={lines} shows={shows} />}
      />
      <Text size="sm" c="dimmed">
        {text('ui.usage.since')}
      </Text>
    </Stack>
  );
};

/**
 * Each agent's accounts against their usage lines from `cedarloom accounts`: the use of each window as meters with a tick
 * at the line and when the window resets, amber within `app.usageNearPoints` of the line; then the 5-hour use of the
 * last 24 hours as a line chart.
 */
export const UsageLines = ({ client }: { client: Api }): ReactNode => {
  const now = useNow();
  const usage = useAccounts(client);
  const thresholds = useAnswer(['thresholds'], () => client.GET('/api/thresholds'));
  return (
    <Section title={text('ui.usage.title')}>
      <Shown {...usage}>
        {(report) =>
          report.agents.length === 0 ? (
            <Empty>{text('ui.usage.none')}</Empty>
          ) : (
            <Shown {...thresholds}>
              {({ usageNearPoints }) => (
                <>
                  <Meters accounts={usageMeters(report, usageNearPoints, now)} />
                  <PastDay usage={report} />
                </>
              )}
            </Shown>
          )
        }
      </Shown>
    </Section>
  );
};
