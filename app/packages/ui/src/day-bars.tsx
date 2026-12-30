import type { ReactNode } from 'react';
import { ChartFrame, type Place } from './chart-frame.tsx';
import { ticks } from './chart-ticks.ts';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import { dayText, numberText, shortDayText } from './task-format.ts';
import { mondayOf } from './task-measures.ts';

/** A series of counts: its name, its color and its count on each day. */
export type Series = { name: string; color: string; counts: readonly number[] };

// The widest a band's bars get, so a few days do not draw slabs.
const WIDEST = 48;

// The days' counts summed per week, each week by its Monday.
const weeksOf = (days: readonly string[], series: readonly Series[]): { bands: string[]; series: Series[] } => {
  const mondays = days.map(mondayOf);
  const bands = [...new Set(mondays)];
  return {
    bands,
    series: series.map((one) => ({
      ...one,
      counts: bands.map((week) =>
        mondays.reduce((sum, monday, day) => sum + (monday === week ? (one.counts[day] ?? 0) : 0), 0),
      ),
    })),
  };
};

// Each band's bars of a count above 0, stacked or side by side.
const Bars = ({
  place: { xOf, band: room, yOf },
  bands,
  counts,
  series,
  stacked,
}: {
  place: Place;
  bands: readonly string[];
  counts: readonly (readonly number[])[];
  series: readonly Series[];
  stacked: boolean;
}): ReactNode => {
  const wide = Math.min(room * 0.7, WIDEST);
  const width = stacked ? wide : wide / series.length;
  return counts.map((band, index) => {
    // The top of the bars stacked so far.
    let below = 0;
    return (
      <g key={bands[index]}>
        {series.map(({ name, color }, place) => {
          const count = band[place] ?? 0;
          if (count === 0) return null;
          const from = stacked ? below : 0;
          below = from + count;
          return (
            <rect
              key={name}
              x={xOf(index) - wide / 2 + (stacked ? 0 : place * width)}
              y={yOf(from + count)}
              width={width}
              height={yOf(from) - yOf(from + count)}
              fill={color}
              stroke="var(--cl-page)"
              strokeWidth={Math.min(1, width / 4)}
            />
          );
        })}
      </g>
    );
  });
};

/**
 * A bar per day (or per hour, as `2026-12-14 09:00`) and series, stacked or side by side, or per week when `weekly`, in the chart frame; each band's tooltip
 * names every series' count, each count written by `format`.
 * With a `summary`, it shows that sentence and the counts in a table, and says so instead where every count is 0.
 */
export const DayBars = ({
  label,
  days,
  series: daily,
  stacked,
  weekly,
  whole = true,
  format = numberText,
  numbers = false,
  summary,
}: {
  summary?: string;
  label: string;
  days: readonly string[];
  series: readonly Series[];
  stacked: boolean;
  weekly: boolean;
  whole?: boolean;
  format?: (count: number) => string;
  /** The counts also stand in a table folded under the chart. */
  numbers?: boolean;
}): ReactNode => {
  const { bands, series } = weekly ? weeksOf(days, daily) : { bands: days, series: daily };
  const counts = bands.map((_, index) => series.map((one) => one.counts[index] ?? 0));
  // Each band's height: its counts' sum when stacked, else its largest count.
  const heights = counts.map((band) => (stacked ? band.reduce((sum, n) => sum + n, 0) : Math.max(0, ...band)));
  if (summary !== undefined && heights.every((height) => height === 0)) return <Empty>{text('ui.chart.none')}</Empty>;
  return (
    <ChartFrame
      numbers={numbers}
      summary={summary}
      label={label}
      legend={series}
      x={{ bands: bands.map(shortDayText) }}
      y={{ ticks: ticks(Math.max(0, ...heights), whole), text: format }}
      tips={bands.map((band, index) => ({
        title: weekly ? text('ui.chart.week', { week: dayText(band) }) : dayText(band),
        x: index,
        y: heights[index] ?? 0,
        values: series.map(({ name, color }, place) => ({
          name,
          color,
          value: format(counts[index]?.[place] ?? 0),
        })),
      }))}
      marks={(place) => <Bars place={place} bands={bands} counts={counts} series={series} stacked={stacked} />}
    />
  );
};
