import { SimpleGrid, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ChartFrame } from './chart-frame.tsx';
import { ChartLines } from './chart-line.tsx';
import { ticks } from './chart-ticks.ts';
import { Listing, None } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { dayText, numberText, percentText, shortDayText, tokensText } from './task-format.ts';
import type { Week } from './task-measures.ts';

type Trend = 'score' | 'green' | 'tokens';

// Each trend's text, its axis' top and its series color: a score reaches 100 and a rate 1; tokens reach the largest week.
const TRENDS: Record<
  Trend,
  { format: (value: number | null) => string; top: (weeks: Week[]) => number; color: string }
> = {
  score: { format: numberText, top: () => 100, color: 'var(--cl-chart-1)' },
  green: { format: percentText, top: () => 1, color: 'var(--cl-chart-2)' },
  tokens: {
    format: tokensText,
    top: (weeks) => Math.max(1, ...weeks.map(({ tokens }) => tokens ?? 0)),
    color: 'var(--cl-chart-3)',
  },
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// Every calendar week from the first to the last, a week without finished tasks without values, so the line breaks there.
const calendarOf = (weeks: readonly Week[]): Week[] => {
  const known = new Map(weeks.map((week) => [week.week, week]));
  const first = Date.parse(weeks[0]?.week ?? '');
  const count = (Date.parse(weeks.at(-1)?.week ?? '') - first) / WEEK_MS + 1;
  return Array.from({ length: count }, (_, index) => {
    const week = new Date(first + index * WEEK_MS).toISOString().slice(0, 10);
    return known.get(week) ?? { week, score: null, green: null, tokens: null };
  });
};

// A line through each week's point, labeled with its last value; each week's tooltip names its value.
const Chart = ({ trend, weeks }: { trend: Trend; weeks: Week[] }): ReactNode => {
  const { format, top, color } = TRENDS[trend];
  const name = text('ui.tasks.trend', { trend });
  return (
    <Stack gap={4}>
      <Text fw={600}>{name}</Text>
      <ChartFrame
        label={name}
        legend={[]}
        x={{ bands: weeks.map(({ week }) => shortDayText(week)) }}
        y={{ ticks: ticks(top(weeks)), text: format }}
        tips={weeks.map((week, index) => ({
          title: text('ui.chart.week', { week: dayText(week.week) }),
          x: index,
          y: week[trend] ?? 0,
          values: [{ name, color, value: format(week[trend]) }],
        }))}
        marks={(place) => (
          <ChartLines place={place} lines={[{ values: weeks.map((week) => week[trend]), color }]} format={format} />
        )}
      />
    </Stack>
  );
};

/** The weekly score, first-time green rate and tokens per merged change of the shown tasks, as charts and a table. */
export const Trends = ({ weeks, empty }: { weeks: Week[]; empty: string }): ReactNode => (
  <Section title={text('ui.tasks.section', { section: 'trends' })}>
    {weeks.length > 0 && (
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {(['score', 'green', 'tokens'] as const).map((trend) => (
          <Chart key={trend} trend={trend} weeks={calendarOf(weeks)} />
        ))}
      </SimpleGrid>
    )}
    <Listing
      columns={['week', 'score', 'green', 'per_merged']}
      numbers={['score', 'green', 'per_merged']}
      empty={empty}
      rows={weeks.map(({ week, score, green, tokens }) => [
        week,
        dayText(week),
        // A week whose tasks a filter leaves out keeps its row's height.
        score === null ? <None inherit /> : numberText(score),
        green === null ? <None inherit /> : percentText(green),
        tokens === null ? <None inherit /> : tokensText(tokens),
      ])}
    />
  </Section>
);
