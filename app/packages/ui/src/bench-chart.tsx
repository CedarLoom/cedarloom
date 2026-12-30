import type { BenchShow } from '@cedarloom/core';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { type Measure, measureText, rangeText, valueText } from './bench-format.ts';
import { agentColor } from './chart-color.ts';
import { ChartFrame, type Place, type Ticks } from './chart-frame.tsx';
import { fitting } from './chart-labels.ts';
import { ticks } from './chart-ticks.ts';
import { Choice } from './choice.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { BENCH_AXES, type BenchAxis } from './view-search.ts';

/** A setup's mark: its agent's color, and its shape (0 the circle, then POLYGONS) among its agent's setups. */
type Look = { color: string; shape: number };

// The corners of the shapes after the circle, as offsets from the center at radius r: square, diamond, triangle.
const POLYGONS = [
  (r: number) => [-r, -r, r, -r, r, r, -r, r],
  (r: number) => [0, -r * 1.3, r * 1.3, 0, 0, r * 1.3, -r * 1.3, 0],
  (r: number) => [0, -r * 1.2, r * 1.2, r, -r * 1.2, r],
];

const Mark = ({ x, y, r, look }: { x: number; y: number; r: number; look: Look }): ReactNode => {
  const polygon = POLYGONS[look.shape - 1];
  const paint = { fill: look.color, stroke: 'var(--cl-page)', strokeWidth: 1.5 };
  return polygon === undefined ? (
    <circle cx={x} cy={y} r={r} {...paint} />
  ) : (
    <polygon
      points={polygon(r)
        .map((offset, index) => offset + (index % 2 === 0 ? x : y))
        .join(' ')}
      {...paint}
    />
  );
};

const swatchOf = (look: Look): ReactNode => (
  <svg width={14} height={14} aria-hidden style={{ flex: 'none' }}>
    <Mark x={7} y={7} r={5} look={look} />
  </svg>
);

type Setup = BenchShow['setups'][number];

// Each setup with its look: its agent's color, and the shapes in turn among the setups of one agent.
const looksOf = (setups: readonly Setup[]): Look[] =>
  setups.map(({ configuration: { agent } }, index) => ({
    color: agentColor(agent),
    shape: setups.slice(0, index).filter((one) => one.configuration.agent === agent).length % (POLYGONS.length + 1),
  }));

type Value = { value: number; low: number | null; high: number | null };
const valueOf = (measure: Measure, setup: string): Value | null => {
  const found = measure.setups.find((one) => one.setup === setup);
  return found === undefined || found.value === null ? null : { ...found, value: found.value };
};

// An axis from 0: a share or a score reaches 1; any other the largest value and its range, but at most twice the value, so one wide
// range does not press the points together.
const ticksFor = (unit: Measure['unit'], values: readonly Value[]): Ticks => {
  const named = (value: number): string => valueText(value, unit);
  if (unit === 'share' || unit === 'score') return { ticks: ticks(1), text: named };
  const most = Math.max(0, ...values.map(({ value }) => value));
  const top = Math.min(most * 2, Math.max(most, ...values.map(({ high }) => high ?? 0)));
  if (unit !== 'ms') return { ticks: ticks(top), text: named };
  // durationText shows an hour or more in hours.
  const step = top >= 3_600_000 ? 3_600_000 : 60_000;
  return { ticks: ticks(top / step, step === 60_000).map((count) => count * step), text: named };
};

const withRange = (value: Value, unit: Measure['unit']): string =>
  [valueText(value.value, unit), rangeText(value, unit)].filter((part) => part !== '').join(', ');

type Point = { setup: Setup; name: string; mark: string; look: Look; x: Value; y: Value };

// The likely range of a point along both axes, cut at the chart's edge.
const Ranges = ({
  point: { x, y, look },
  xOf,
  yOf,
  top,
}: {
  point: Point;
  xOf: (x: number) => number;
  yOf: (y: number) => number;
  top: number;
}): ReactNode => (
  <g stroke={look.color} strokeWidth={1.5} opacity={0.45}>
    {x.low !== null && x.high !== null && (
      <line x1={xOf(Math.min(x.low, top))} x2={xOf(Math.min(x.high, top))} y1={yOf(y.value)} y2={yOf(y.value)} />
    )}
    {y.low !== null && y.high !== null && <line x1={xOf(x.value)} x2={xOf(x.value)} y1={yOf(y.low)} y2={yOf(y.high)} />}
  </g>
);

const markOf = ({ today, setup }: Setup, advice: BenchShow['advice']): string => {
  const marks = [
    ...(today ? [text('ui.bench.mark', { mark: 'today' })] : []),
    ...(advice.reason !== null && advice.setup === setup ? [text('ui.bench.mark', { mark: 'recommended' })] : []),
  ];
  return marks.join(', ');
};

type Named = Pick<Point, 'setup' | 'mark' | 'name' | 'look'>;

// Every setup by its name, mark and look, and a point for each that has both values.
const plotted = (
  { setups, advice }: BenchShow,
  nameOf: (setup: string) => string,
  x: Measure,
  y: Measure,
): { looked: Named[]; points: Point[] } => {
  const looks = looksOf(setups);
  const looked = setups.map((setup, index) => {
    const mark = markOf(setup, advice);
    const name = nameOf(setup.setup);
    const look = looks[index] ?? { color: '', shape: 0 };
    return { setup, mark, name: mark === '' ? name : `${name}: ${mark}`, look };
  });
  const points = looked.flatMap((one): Point[] => {
    const [at, to] = [valueOf(x, one.setup.setup), valueOf(y, one.setup.setup)];
    return at === null || to === null ? [] : [{ ...one, x: at, y: to }];
  });
  // From left to right, as the arrow keys step through them.
  return { looked, points: points.toSorted((a, b) => a.x.value - b.x.value) };
};

const tipOf = (point: Point, x: Measure, y: Measure) => {
  const own = { color: point.look.color, swatch: swatchOf(point.look) };
  return {
    title: point.name,
    x: point.x.value,
    y: point.y.value,
    values: [
      { ...own, name: measureText(y.key), value: withRange(point.y, y.unit) },
      { ...own, name: measureText(x.key), value: withRange(point.x, x.unit) },
    ],
  };
};

// Each point with its ranges, then the marks that fit, above their range's line yet inside the chart.
const Plotted = ({ points, place, top }: { points: readonly Point[]; place: Place; top: number }): ReactNode => {
  const { xOf, yOf, em, left, width, widthOf } = place;
  const marks = points
    .filter(({ mark }) => mark !== '')
    .map(({ mark, x, y }) => ({
      x: xOf(x.value) + 10 + widthOf(mark) / 2,
      y: Math.max(yOf(y.value) - 8, em),
      text: mark,
    }));
  return (
    <>
      {points.map((point) => (
        <g key={point.setup.setup}>
          <Ranges point={point} xOf={xOf} yOf={yOf} top={top} />
          <Mark x={xOf(point.x.value)} y={yOf(point.y.value)} r={6} look={point.look} />
        </g>
      ))}
      {fitting(marks, place, [left, width]).map(({ x, y, text: mark }, at) => (
        <text key={at} x={x} y={y} textAnchor="middle">
          {mark}
        </text>
      ))}
    </>
  );
};

// The setups the chart leaves out, in the room all of them would take, so it moves nothing as their values arrive.
const Absent = ({
  looked,
  points,
  nameOf,
}: {
  looked: readonly Named[];
  points: readonly Point[];
  nameOf: (setup: string) => string;
}): ReactNode => {
  const absent = looked.filter(({ setup }) => !points.some((point) => point.setup === setup));
  const line = (named: readonly Named[]) =>
    named.length > 0 && text('ui.bench.absent', { setups: named.map(({ setup }) => nameOf(setup.setup)).join(', ') });
  return (
    <Text size="sm" c="dimmed" component="div" className="bench-absent">
      <span aria-hidden>{line(looked)}</span>
      <span>{line(absent)}</span>
    </Text>
  );
};

/** The setups by their score against cost, tokens or time, each with its likely ranges, the one of today and the recommended one named. */
export const SetupChart = ({
  show,
  nameOf,
  axis,
  choose,
}: {
  show: BenchShow;
  nameOf: (setup: string) => string;
  axis: BenchAxis | undefined;
  choose: (axis: BenchAxis) => void;
}): ReactNode => {
  const { groups = [], measures = [] } = show.parts[0] ?? {};
  const shown = axis ?? BENCH_AXES.find((one) => groups.some(({ key }) => key === one)) ?? 'time';
  const x = measures.find(({ key }) => key === shown);
  const y = measures.find(({ key }) => key === groups.find(({ group }) => group === 'quality')?.key);
  if (x === undefined || y === undefined) return null;
  const { looked, points } = plotted(show, nameOf, x, y);
  const across = ticksFor(
    x.unit,
    points.map((point) => point.x),
  );
  return (
    <Section
      title={text('ui.bench.section', { section: 'chart' })}
      aside={
        <Choice name={text('ui.bench.axis')} value={shown} values={BENCH_AXES} label={measureText} choose={choose} />
      }
    >
      <ChartFrame
        label={text('ui.bench.chart', { x: measureText(x.key), y: measureText(y.key) })}
        legend={looked.map(({ name, look }) => ({ name, color: look.color, swatch: swatchOf(look) }))}
        legendLabel={text('ui.bench.legend')}
        height={260}
        x={across}
        y={ticksFor(y.unit, [])}
        tips={points.map((point) => tipOf(point, x, y))}
        marks={(place) => <Plotted points={points} place={place} top={across.ticks.at(-1) ?? 0} />}
      />
      <Absent looked={looked} points={points} nameOf={nameOf} />
    </Section>
  );
};
