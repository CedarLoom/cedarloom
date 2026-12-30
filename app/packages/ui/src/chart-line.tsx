import type { ReactNode } from 'react';
import type { Place } from './chart-frame.tsx';
import { fitting } from './chart-labels.ts';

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

type Line = { values: readonly (number | null)[]; color: string };

// The text of a line's last value, above its point, or below it where that would cross the top of the chart.
const lastOf = ({ xOf, yOf, em }: Place, values: Line['values'], format: (value: number) => string) => {
  const index = values.findLastIndex((value) => value !== null);
  const value = values[index];
  if (value === null || value === undefined) return [];
  const y = yOf(value);
  return [{ x: xOf(index), y: y < 1.7 * em ? y + 8 + em : y - 8, text: format(value) }];
};

/**
 * A line per series through the value of each band, a dot on each, broken at a band without a value, and the text of each
 * last value that fits.
 */
export const ChartLines = ({
  place,
  lines,
  format,
}: {
  place: Place;
  lines: readonly Line[];
  format: (value: number) => string;
}): ReactNode => {
  const { xOf, yOf, left, width } = place;
  const ends = lines.flatMap(({ values }) => lastOf(place, values, format));
  return (
    <>
      {lines.map(({ values, color }, line) => {
        const points = values.map((value, index) => (value === null ? null : { x: xOf(index), y: yOf(value) }));
        return (
          <g key={line}>
            <path
              d={lineOf(points)}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <Dots points={points} color={color} />
          </g>
        );
      })}
      {fitting(ends, place, [left, width]).map(({ x, y, text: value }, at) => (
        <text key={at} x={x} y={y} textAnchor="middle" style={{ fill: 'var(--cl-ink)' }}>
          {value}
        </text>
      ))}
    </>
  );
};
