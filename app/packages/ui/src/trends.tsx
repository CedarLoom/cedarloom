import { SimpleGrid, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ChartFrame, type Place } from './chart-frame.tsx';
import { ticks } from './chart-ticks.ts';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { numberText, percentText, tokensText } from './task-format.ts';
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

// The line through the points, broken at a week without a value.
const lineOf = (points: readonly ({ x: number; y: number } | null)[]): string =>
  points
    .map((point, index) => {
      if (point === null) return '';
      const joined = index > 0 && (points[index - 1] ?? null) !== null;
      return `${joined ? 'L' : 'M'}${String(point.x)},${String(point.y)}`;
    })
    .join('');

// The line through each week's point, broken at a week without a value, and the last value's text.
const Line = ({ place: { xOf, yOf }, trend, weeks }: { place: Place; trend: Trend; weeks: Week[] }): ReactNode => {
  const { format, color } = TRENDS[trend];
  const last = weeks.findLastIndex((week) => week[trend] !== null);
  const points = weeks.map((week, index) => {
    const value = week[trend];
    return value === null ? null : { x: xOf(index), y: yOf(value) };
  });
  const end = points[last];
  return (
    <>
      <path
        d={lineOf(points)}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {points.map(
        (point, index) =>
          point !== null && (
            <circle
              key={weeks[index]?.week}
              cx={point.x}
              cy={point.y}
              r={3.5}
              fill={color}
              stroke="var(--cl-page)"
              strokeWidth={1.5}
            />
          ),
      )}
      {end !== null && end !== undefined && (
        // Above the point, or below it where the text of the caption size would cross the top of the chart.
        <text
          x={end.x}
          y={end.y < 20 ? end.y + 8 : end.y - 8}
          dominantBaseline={end.y < 20 ? 'hanging' : undefined}
          textAnchor="middle"
          style={{ fill: 'var(--cl-ink)' }}
        >
          {format(weeks[last]?.[trend] ?? null)}
        </text>
      )}
    </>
  );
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
        x={{ bands: weeks.map(({ week }) => week.slice(5)) }}
        y={{ ticks: ticks(top(weeks)), text: format }}
        tips={weeks.map((week, index) => ({
          title: text('ui.chart.week', { week: week.week }),
          x: index,
          y: week[trend] ?? 0,
          values: [{ name, color, value: format(week[trend]) }],
        }))}
        marks={(place) => <Line place={place} trend={trend} weeks={weeks} />}
      />
    </Stack>
  );
};

/** The weekly score, first-time green rate and tokens per merged change of the shown tasks, as charts and a table. */
export const Trends = ({ weeks }: { weeks: Week[] }): ReactNode => (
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
      empty={text('ui.empty')}
      rows={weeks.map(({ week, score, green, tokens }) => [
        week,
        week,
        numberText(score),
        percentText(green),
        tokensText(tokens),
      ])}
    />
  </Section>
);
