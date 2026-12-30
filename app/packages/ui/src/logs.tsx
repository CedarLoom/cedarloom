import { LogQuery } from '@cedarloom/core';
import { Box, Group, Stack, Text, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { chartColor } from './chart-color.ts';
import { Choice } from './choice.tsx';
import { DayBars } from './day-bars.tsx';
import { Empty, Listing } from './listing.tsx';
import { type Renewed, Shown, useAnswer } from './load.tsx';
import { countedLines, type Folded, hourlyCounts, type LogLevel, type LogLine, searched } from './log-lines.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { ItemLink } from './starts.tsx';
import { dayText, numberText } from './task-format.ts';
import { When } from './when.tsx';

type LogRead = components['schemas']['LogRead'];

// The levels, most severe first, and the windows a read of the log takes.
const LEVELS = LogQuery.shape.level.options;
const WINDOWS = LogQuery.shape.since.options;
type Window = (typeof WINDOWS)[number];

// The watcher writes to its log while the view shows; a minute keeps it current.
const REFRESH_MS = 60_000;

// The rows before Show all.
const FIRST = 50;

const LEVEL_COLORS: Record<LogLevel, string> = {
  error: chartColor(2),
  warn: chartColor(4),
  info: chartColor(1),
  debug: chartColor(3),
};

const levelText = (level: LogLevel): string => text('ui.logs.level', { level });

/** The log lines of a window and least level, asked again every minute; views that ask for the same share one answer. */
export const useLogLines = (client: Api, since: Window, level: LogLevel): Renewed<LogRead> =>
  useAnswer(
    ['logs', { since, level }],
    () => client.GET('/api/logs', { params: { query: { since, level } } }),
    REFRESH_MS,
  );

/** Rows of log lines: the time of the newest, its level, task or repository and text, and how many lines it folds. */
export const LogRows = ({ rows }: { rows: readonly Folded[] }): ReactNode => (
  <Listing
    columns={['time', 'level', 'repo', 'line', 'repeats']}
    numbers={['repeats']}
    rows={rows.map(({ key, line: { time, level, ref, text: line }, count }) => [
      key,
      <Box component="span" style={{ whiteSpace: 'nowrap' }}>
        <When time={time} />
      </Box>,
      <StatusBadge kind="level" status={level}>
        {levelText(level)}
      </StatusBadge>,
      ref === null ? null : <ItemLink item={ref} />,
      line,
      numberText(count),
    ])}
  />
);

// The lines per hour stacked by level; the chart's name holds each hour's counts.
const Hours = ({ lines }: { lines: readonly LogLine[] }): ReactNode => {
  const title = text('ui.logs.hours');
  const { hours, levels } = hourlyCounts(lines);
  const series = levels.map(({ level, counts }) => ({ name: levelText(level), color: LEVEL_COLORS[level], counts }));
  const counted = hours.flatMap((hour, index) => {
    const named = series.filter(({ counts }) => (counts[index] ?? 0) > 0);
    return named.length === 0
      ? []
      : [`${dayText(hour)}: ${named.map(({ name, counts }) => `${name} ${String(counts[index])}`).join(', ')}`];
  });
  return (
    <Section title={title}>
      <DayBars label={[title, ...counted].join('; ')} days={hours} series={series} stacked weekly={false} numbers />
    </Section>
  );
};

// The lines the filter and the search keep, as rows with their repeats folded, then per hour; `filtered` where the read
// held lines.
const KeptLines = ({ lines, filtered }: { lines: readonly LogLine[]; filtered: boolean }): ReactNode =>
  lines.length === 0 ? (
    <Empty>{text('ui.logs.none', { filtered: filtered ? 'yes' : 'no' })}</Empty>
  ) : (
    <>
      <Section title={text('ui.logs.lines')}>
        <ShowMore items={countedLines(lines)} count={FIRST}>
          {(first) => <LogRows rows={first} />}
        </ShowMore>
      </Section>
      <Hours lines={lines} />
    </>
  );

// The lines of a read that the filter and the search keep, under a note when the read left older lines out; the
// watcher's own lines, of no repository, stay under any filter.
const ReadLines = ({ read: { lines, cut }, search }: { read: LogRead; search: string }): ReactNode => (
  <Scoped
    refs={lines.flatMap(({ ref }) => (ref === null ? [] : [ref]))}
    always={lines.filter(({ ref }) => ref === null).length}
  >
    {(keep) => (
      <>
        {cut && (
          <Text size="sm" c="dimmed">
            {text('ui.logs.cut', { count: lines.length })}
          </Text>
        )}
        <KeptLines
          filtered={lines.length > 0}
          lines={searched(
            lines.filter(({ ref }) => ref === null || keep(ref)),
            search,
          )}
        />
      </>
    )}
  </Scoped>
);

/**
 * The watcher's log lines from `cedarloom logs --json` of a window and its levels, by default the warnings and errors of
 * the last 24 hours: those of the repositories the filter keeps and the watcher's own, that hold the search, newest first
 * with their repeats folded, then per hour by level.
 */
export const Logs = ({ client }: { client: Api }): ReactNode => {
  const [level, setLevel] = useState<LogLevel>('warn');
  const [since, setSince] = useState<Window>('24h');
  const [search, setSearch] = useState('');
  return (
    <Stack gap="xl">
      <Group align="flex-end">
        <Choice
          name={text('ui.logs.filter', { filter: 'level' })}
          value={level}
          values={LEVELS}
          label={(value) => text('ui.logs.levels', { level: value })}
          choose={setLevel}
        />
        <Choice
          name={text('ui.logs.filter', { filter: 'since' })}
          value={since}
          values={WINDOWS}
          label={(value) => text('ui.logs.since', { since: value })}
          choose={setSince}
        />
        <TextInput
          type="search"
          label={text('ui.logs.filter', { filter: 'search' })}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </Group>
      <Shown {...useLogLines(client, since, level)} reads="logs">
        {(read) => <ReadLines read={read} search={search} />}
      </Shown>
    </Stack>
  );
};
