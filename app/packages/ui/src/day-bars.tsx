import { Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ChartCard } from './chart-card.tsx';

/** A series of counts: its name, its color and its count on each day. */
export type Series = { name: string; color: string; counts: readonly number[] };

const WIDTH = 480;
const BASE = 148;
const TOP = 20;
// The least room a day label takes, so labels skip days rather than overlap.
const LABEL = 44;

// Each series by its color and name, so no series is told by color alone.
const Legend = ({ series }: { series: readonly Series[] }): ReactNode => (
  <Group gap="md">
    {series.map(({ name, color }) => (
      <Group key={name} gap={6} wrap="nowrap">
        <svg width={10} height={10} aria-hidden>
          <rect width={10} height={10} rx={2} fill={color} />
        </svg>
        <Text size="sm">{name}</Text>
      </Group>
    ))}
  </Group>
);

type Bar = { name: string; color: string; count: number; x: number; y: number; height: number };

// A day's bars of a count above 0, stacked or side by side from `left`, each `width` wide and `unit` tall per count.
const barsOf = (
  series: readonly Series[],
  counts: readonly number[],
  { left, width, unit, stacked }: { left: number; width: number; unit: number; stacked: boolean },
): Bar[] => {
  let below = BASE;
  return series.flatMap(({ name, color }, place) => {
    const count = counts[place] ?? 0;
    if (count === 0) return [];
    const y = (stacked ? below : BASE) - count * unit;
    below = y;
    return [{ name, color, count, x: stacked ? left : left + place * width, y, height: count * unit }];
  });
};

// A day's bars, and its label under `middle` when `named`.
const Day = ({
  day,
  bars,
  width,
  middle,
  named,
}: {
  day: string;
  bars: readonly Bar[];
  width: number;
  middle: number;
  named: boolean;
}): ReactNode => (
  <g>
    {bars.map(({ name, color, count, x, y, height }) => (
      <rect
        key={name}
        x={x}
        y={y}
        width={width}
        height={height}
        fill={color}
        stroke="var(--cl-page)"
        strokeWidth={Math.min(1, width / 4)}
      >
        <title>{`${day}: ${name} ${String(count)}`}</title>
      </rect>
    ))}
    {named && (
      <text x={middle} y={166} fontSize={11} textAnchor="middle" fill="var(--mantine-color-dimmed)">
        {day.slice(5)}
      </text>
    )}
  </g>
);

/**
 * A bar per day and series, stacked or side by side, under the legend; the table beside it holds every count, so the
 * chart is named only.
 */
export const DayBars = ({
  label,
  days,
  series,
  stacked,
}: {
  label: string;
  days: readonly string[];
  series: readonly Series[];
  stacked: boolean;
}): ReactNode => {
  const step = (WIDTH - 16) / Math.max(days.length, 1);
  const band = step * 0.7;
  const counts = days.map((_, day) => series.map((one) => one.counts[day] ?? 0));
  const top = Math.max(1, ...counts.map((day) => (stacked ? day.reduce((sum, n) => sum + n, 0) : Math.max(...day))));
  const every = Math.ceil(LABEL / step);
  const width = stacked ? band : band / series.length;
  const unit = (BASE - TOP) / top;
  return (
    <ChartCard>
      <Legend series={series} />
      <svg viewBox={`0 0 ${String(WIDTH)} 172`} role="img" aria-label={label}>
        <text x={0} y={12} fontSize={11} fill="var(--mantine-color-dimmed)">
          {String(top)}
        </text>
        <line x1={0} x2={WIDTH} y1={TOP} y2={TOP} stroke="var(--mantine-color-default-border)" strokeDasharray="2 4" />
        {days.map((day, index) => (
          <Day
            key={day}
            day={day}
            bars={barsOf(series, counts[index] ?? [], {
              left: 8 + index * step + (step - band) / 2,
              width,
              unit,
              stacked,
            })}
            width={width}
            middle={8 + index * step + step / 2}
            named={(days.length - 1 - index) % every === 0}
          />
        ))}
        <line x1={0} x2={WIDTH} y1={BASE} y2={BASE} stroke="var(--mantine-color-default-border)" />
      </svg>
    </ChartCard>
  );
};
