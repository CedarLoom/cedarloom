import type { ReactNode } from 'react';
import type { Place } from './chart-frame.tsx';

// The line through the points, broken at a band without a value.
const lineOf = (points: readonly ({ x: number; y: number } | null)[]): string =>
  points
    .map((point, index) => {
      if (point === null) return '';
      const joined = index > 0 && (points[index - 1] ?? null) !== null;
      return `${joined ? 'L' : 'M'}${String(point.x)},${String(point.y)}`;
    })
    .join('');

// A dot on each point.
const Dots = ({ points, color }: { points: readonly ({ x: number; y: number } | null)[]; color: string }): ReactNode =>
  points.map(
    (point, index) =>
      point !== null && (
        <circle key={index} cx={point.x} cy={point.y} r={3.5} fill={color} stroke="var(--cl-page)" strokeWidth={1.5} />
      ),
  );

/**
 * A line in `color` through the value of each band, a dot on each, broken at a band without a value, and the last value's
 * text.
 */
export const ChartLine = ({
  place: { xOf, yOf },
  values,
  color,
  format,
}: {
  place: Place;
  values: readonly (number | null)[];
  color: string;
  format: (value: number) => string;
}): ReactNode => {
  const last = values.findLastIndex((value) => value !== null);
  const points = values.map((value, index) => (value === null ? null : { x: xOf(index), y: yOf(value) }));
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
      <Dots points={points} color={color} />
      {end !== null && end !== undefined && (
        // Above the point, or below it where the text of the caption size would cross the top of the chart.
        <text
          x={end.x}
          y={end.y < 20 ? end.y + 8 : end.y - 8}
          dominantBaseline={end.y < 20 ? 'hanging' : undefined}
          textAnchor="middle"
          style={{ fill: 'var(--cl-ink)' }}
        >
          {format(values[last] ?? 0)}
        </text>
      )}
    </>
  );
};
