import { SimpleGrid, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ChartCard } from './chart-card.tsx';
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

const WIDTH = 320;
const BASE = 136;
const TOP = 20;
// The least room a week label takes, so labels skip weeks rather than overlap.
const LABEL = 36;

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

// A week's point at `point`, with its value's text when `labeled`, and its week's text under `x` when `named`.
const Point = ({
  week,
  x,
  point,
  value,
  color,
  labeled,
  named,
}: {
  week: string;
  x: number;
  point: { x: number; y: number } | null;
  value: string;
  color: string;
  labeled: boolean;
  named: boolean;
}): ReactNode => (
  <g>
    {point !== null && (
      <circle cx={point.x} cy={point.y} r={3.5} fill={color} stroke="var(--cl-page)" strokeWidth={1.5}>
        <title>{`${week}: ${value}`}</title>
      </circle>
    )}
    {labeled && point !== null && (
      <text x={point.x} y={point.y - 8} fontSize={11} textAnchor="middle" fill="var(--mantine-color-text)">
        {value}
      </text>
    )}
    {named && (
      <text x={x} y={152} fontSize={11} textAnchor="middle" fill="var(--mantine-color-dimmed)">
        {week.slice(5)}
      </text>
    )}
  </g>
);

// The table beside the chart holds every value, so the chart is named only.
const Chart = ({ trend, weeks }: { trend: Trend; weeks: Week[] }): ReactNode => {
  const { format, top, color } = TRENDS[trend];
  const max = top(weeks);
  const step = (WIDTH - 16) / Math.max(weeks.length, 1);
  const every = Math.ceil(LABEL / step);
  const last = weeks.findLastIndex((week) => week[trend] !== null);
  const xOf = (index: number): number => 8 + index * step + step / 2;
  const yOf = (value: number): number => BASE - (value / max) * (BASE - TOP);
  const points = weeks.map((week, index) => {
    const value = week[trend];
    return value === null ? null : { x: xOf(index), y: yOf(value) };
  });
  return (
    <ChartCard>
      <Text fw={600}>{text('ui.tasks.trend', { trend })}</Text>
      <svg viewBox={`0 0 ${String(WIDTH)} 160`} role="img" aria-label={text('ui.tasks.trend', { trend })}>
        <text x={0} y={12} fontSize={11} fill="var(--mantine-color-dimmed)">
          {format(max)}
        </text>
        <line x1={0} x2={WIDTH} y1={TOP} y2={TOP} stroke="var(--mantine-color-default-border)" strokeDasharray="2 4" />
        <line x1={0} x2={WIDTH} y1={BASE} y2={BASE} stroke="var(--mantine-color-default-border)" />
        <path
          d={lineOf(points)}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {weeks.map((week, index) => (
          <Point
            key={week.week}
            week={week.week}
            x={xOf(index)}
            point={points[index] ?? null}
            value={format(week[trend])}
            color={color}
            labeled={index === last}
            named={(weeks.length - 1 - index) % every === 0}
          />
        ))}
      </svg>
    </ChartCard>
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
