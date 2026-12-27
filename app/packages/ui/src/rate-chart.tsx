import type { ReactNode } from 'react';
import { ChartFrame } from './chart-frame.tsx';
import { ChartLine } from './chart-line.tsx';
import { ticks } from './chart-ticks.ts';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import { percentText } from './task-format.ts';

/**
 * A share per band, each band a date of `bands` titled by its `titles` entry, as a line from 0 to 100 percent named `name`,
 * broken at a band without a share.
 */
export const RateChart = ({
  label,
  name,
  color,
  bands,
  titles,
  rates,
  summary,
}: {
  summary?: string;
  label: string;
  name: string;
  color: string;
  bands: readonly string[];
  titles: readonly string[];
  rates: readonly (number | null)[];
}): ReactNode =>
  summary !== undefined && rates.every((rate) => rate === null) ? (
    <Empty>{text('ui.chart.none')}</Empty>
  ) : (
    <ChartFrame
      summary={summary}
      label={label}
      legend={[]}
      x={{ bands: bands.map((band) => band.slice(5)) }}
      y={{ ticks: ticks(1), text: percentText }}
      tips={titles.map((title, index) => ({
        title,
        x: index,
        y: rates[index] ?? 0,
        values: [{ name, color, value: percentText(rates[index] ?? null) }],
      }))}
      marks={(place) => <ChartLine place={place} values={rates} color={color} format={percentText} />}
    />
  );
