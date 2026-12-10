import { SimpleGrid, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { numberText, percentText, tokensText } from './task-format.ts';
import type { Week } from './task-measures.ts';

type Trend = 'score' | 'green' | 'tokens';

// Each trend's text and its axis' top: a score reaches 100 and a rate 1; tokens reach the largest week.
const TRENDS: Record<Trend, { format: (value: number | null) => string; top: (weeks: Week[]) => number }> = {
  score: { format: numberText, top: () => 100 },
  green: { format: percentText, top: () => 1 },
  tokens: { format: tokensText, top: (weeks) => Math.max(1, ...weeks.map(({ tokens }) => tokens ?? 0)) },
};

const WIDTH = 320;
const BASE = 136;
const TOP = 20;
const BAR = 20;
// The least room a week label takes, so labels skip weeks rather than overlap.
const LABEL = 36;

// A bar from the baseline to its value, its top corners rounded.
const bar = (x: number, width: number, height: number): string => {
  const r = Math.min(4, height, width / 2);
  const y = BASE - height;
  return `M${x},${BASE}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${BASE}Z`;
};

// A week's column at `x`, its value's text when `labeled`, its week's text when `named`.
const Column = ({
  week,
  value,
  x,
  width,
  max,
  format,
  labeled,
  named,
}: {
  week: string;
  value: number | null;
  x: number;
  width: number;
  max: number;
  format: (value: number | null) => string;
  labeled: boolean;
  named: boolean;
}): ReactNode => {
  const height = value === null ? 0 : (value / max) * (BASE - TOP);
  return (
    <g>
      {value !== null && (
        <path d={bar(x, width, Math.max(1, height))} fill="var(--mantine-primary-color-filled)">
          <title>{`${week}: ${format(value)}`}</title>
        </path>
      )}
      {labeled && (
        <text
          x={x + width / 2}
          y={BASE - height - 6}
          fontSize={11}
          textAnchor="middle"
          fill="var(--mantine-color-text)"
        >
          {format(value)}
        </text>
      )}
      {named && (
        <text x={x + width / 2} y={152} fontSize={11} textAnchor="middle" fill="var(--mantine-color-dimmed)">
          {week.slice(5)}
        </text>
      )}
    </g>
  );
};

// A column chart of one trend per week; the table beside it holds every value, so the chart is named only.
const Chart = ({ trend, weeks }: { trend: Trend; weeks: Week[] }): ReactNode => {
  const { format, top } = TRENDS[trend];
  const max = top(weeks);
  const step = (WIDTH - 16) / Math.max(weeks.length, 1);
  const width = Math.min(BAR, step * 0.7);
  const every = Math.ceil(LABEL / step);
  const last = weeks.findLastIndex((week) => week[trend] !== null);
  return (
    <Stack gap={4}>
      <Text fw={600}>{text('ui.tasks.trend', { trend })}</Text>
      <svg viewBox={`0 0 ${String(WIDTH)} 160`} role="img" aria-label={text('ui.tasks.trend', { trend })}>
        <text x={0} y={12} fontSize={11} fill="var(--mantine-color-dimmed)">
          {format(max)}
        </text>
        <line x1={0} x2={WIDTH} y1={TOP} y2={TOP} stroke="var(--mantine-color-default-border)" strokeDasharray="2 4" />
        <line x1={0} x2={WIDTH} y1={BASE} y2={BASE} stroke="var(--mantine-color-default-border)" />
        {weeks.map((week, index) => (
          <Column
            key={week.week}
            week={week.week}
            value={week[trend]}
            x={8 + index * step + (step - width) / 2}
            width={width}
            max={max}
            format={format}
            labeled={index === last}
            named={(weeks.length - 1 - index) % every === 0}
          />
        ))}
      </svg>
    </Stack>
  );
};

/** The weekly score, first-time green rate and tokens per merged change of the shown tasks, as charts and a table. */
export const Trends = ({ weeks }: { weeks: Week[] }): ReactNode => (
  <Section title={text('ui.tasks.section', { section: 'trends' })}>
    {weeks.length > 0 && (
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {(['score', 'green', 'tokens'] as const).map((trend) => (
          <Chart key={trend} trend={trend} weeks={weeks} />
        ))}
      </SimpleGrid>
    )}
    <Listing
      columns={['week', 'score', 'green', 'per_merged']}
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
