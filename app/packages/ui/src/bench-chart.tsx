import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Text } from '@mantine/core';
import { type KeyboardEvent, type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { measureOf, measureText, rangeText, valueText } from './bench-format.ts';
import { ticks } from './chart-ticks.ts';
import { text } from './message.ts';
import { Section } from './section.tsx';

type Setup = BenchShow['setups'][number];
type Point = { setup: Setup; score: number; cost: number; letter: string; advised: boolean; x: number; y: number };

const valueOf = (show: BenchShow, key: string, setup: string): number | null =>
  measureOf(show, key)?.setups.find((one) => one.setup === setup)?.value ?? null;

// Where a score and a cost stand, in percent: the score between the tenths around all of them, the cost on a doubling scale.
const scaleOf = (found: readonly { score: number; cost: number }[]) => {
  const scores = found.map(({ score }) => score);
  const bottom = Math.max(0, Math.floor(Math.min(...scores, 1) * 10 - 0.5) / 10);
  const top = Math.min(1, Math.ceil(Math.max(...scores, bottom) * 10 + 0.5) / 10);
  const costs = found.map(({ cost }) => cost);
  const low = 2 ** Math.floor(Math.log2(Math.min(...costs, 1)));
  const high = Math.max(low * 2, 2 ** Math.ceil(Math.log2(Math.max(...costs, 1))));
  return {
    low,
    high,
    scores: [0, 1, 2, 3, 4].map((step) => bottom + ((top - bottom) * step) / 4),
    xOf: (cost: number): number => 4 + (Math.log2(cost / low) / Math.log2(high / low)) * 92,
    yOf: (score: number): number => 6 + ((score - bottom) / (top - bottom)) * 88,
  };
};

// The setups with a score and a cost, the cheapest first, placed.
const pointsOf = (show: BenchShow) => {
  const found = show.setups
    .flatMap((setup) => {
      const score = valueOf(show, 'score', setup.setup);
      const cost = valueOf(show, 'usdPerSolved', setup.setup);
      return score === null || cost === null || cost <= 0 ? [] : [{ setup, score, cost }];
    })
    .toSorted((a, b) => a.cost - b.cost);
  const scale = scaleOf(found);
  const done = show.run.state !== 'running';
  let letter = 0;
  const points = found.map(
    ({ setup, score, cost }): Point => ({
      setup,
      score,
      cost,
      letter: done && setup.unbeaten ? String.fromCodePoint(65 + letter++) : '',
      advised: done && show.advice.reason !== null && show.advice.setup === setup.setup,
      x: scale.xOf(cost),
      y: scale.yOf(score),
    }),
  );
  return { points, ...scale };
};

const STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

// The nearest dot to the pointer, as dots may lie on each other.
const nearest = (event: MouseEvent<HTMLElement>, points: readonly Point[]): Point | undefined => {
  const box = event.currentTarget.getBoundingClientRect();
  const away = ({ x, y }: Point): number =>
    Math.hypot(box.left + (box.width * x) / 100 - event.clientX, box.bottom - (box.height * y) / 100 - event.clientY);
  return points.toSorted((a, b) => away(a) - away(b))[0];
};

type Names = { show: BenchShow; nameOf: (setup: string) => string };
type Scale = ReturnType<typeof scaleOf>;

// The lines of the scores and the marks of the costs.
const Axes = ({ low, high, scores, xOf, yOf }: Scale): ReactNode => (
  <>
    {scores.map((score) => (
      <span key={score} className="bench-gridline" style={{ bottom: `${yOf(score)}%` }}>
        {valueText(score, 'score')}
      </span>
    ))}
    {/* Round ticks may reach past the last doubling. */}
    {ticks(Math.log2(high / low), true)
      .filter((power) => power <= Math.log2(high / low))
      .map((power) => low * 2 ** power)
      .map((cost) => (
        <span key={cost} className="bench-tick" style={{ left: `${xOf(cost)}%` }}>
          {valueText(cost, 'usd')}
        </span>
      ))}
  </>
);

const Unbeaten = ({ points, nameOf }: { points: readonly Point[]; nameOf: Names['nameOf'] }): ReactNode => (
  <div>
    <Text size="sm" fw={600}>
      {text('ui.bench.chart.unbeaten')}
    </Text>
    {/* Of one height, so the letters of an ended run move nothing; reached by Tab to scroll it. */}
    <ol className="bench-unbeaten" aria-label={text('ui.bench.chart.unbeaten')} tabIndex={0}>
      {points
        .filter(({ letter }) => letter !== '')
        .map((point) => (
          <li key={point.setup.setup} data-advised={point.advised}>
            <i>{point.letter}</i>
            <span>{nameOf(point.setup.setup)}</span>
          </li>
        ))}
    </ol>
  </div>
);

// The setups the chart leaves out, in the room all of them would take, so it moves nothing as their values arrive.
const Absent = ({ show, nameOf, points }: Names & { points: readonly Point[] }): ReactNode => {
  const line = (setups: readonly Setup[]) =>
    setups.length > 0 && text('ui.bench.absent', { setups: setups.map(({ setup }) => nameOf(setup)).join(', ') });
  return (
    <Text size="sm" c="dimmed" component="div" className="bench-absent">
      <span aria-hidden>{line(show.setups)}</span>
      <span>{line(show.setups.filter((setup) => !points.some((point) => point.setup === setup)))}</span>
    </Text>
  );
};

type Plot = {
  points: readonly Point[];
  scale: Scale;
  on: string | null;
  setOn: (setup: string | null) => void;
  said: (point: Point) => string;
  open: (setup: string) => void;
};

// The dots over their axes, one Tab stop that the arrow keys step through.
const Dots = ({ points, scale, on, setOn, said, open }: Plot): ReactNode => {
  const [at, setAt] = useState(0);
  const dots = useRef<(HTMLButtonElement | null)[]>([]);
  const step = (event: KeyboardEvent): void => {
    const by = STEPS[event.key];
    if (by === undefined) return;
    event.preventDefault();
    dots.current[Math.min(points.length - 1, Math.max(0, at + by))]?.focus();
  };
  return (
    // The pointer's way to a dot; keys reach the dots themselves.
    <div
      className="bench-plot"
      role="group"
      aria-label={text('ui.bench.chart', { x: measureText('usdPerSolved'), y: measureText('score') })}
      onKeyDown={step}
      onMouseMove={(event) => setOn(nearest(event, points)?.setup.setup ?? null)}
      onClick={(event) => {
        const found = nearest(event, points);
        if (event.target === event.currentTarget && found !== undefined) open(found.setup.setup);
      }}
    >
      <Axes {...scale} />
      {points.map((point, index) => (
        <button
          key={point.setup.setup}
          ref={(node) => {
            dots.current[index] = node;
          }}
          type="button"
          className="bench-dot"
          data-unbeaten={point.letter !== ''}
          data-advised={point.advised}
          data-on={point.setup.setup === on}
          tabIndex={index === Math.min(at, points.length - 1) ? 0 : -1}
          aria-label={said(point)}
          style={{ left: `${point.x}%`, bottom: `${point.y}%` }}
          onFocus={() => {
            setAt(index);
            setOn(point.setup.setup);
          }}
          onClick={() => open(point.setup.setup)}
        >
          <i>{point.letter}</i>
        </button>
      ))}
    </div>
  );
};

/**
 * Score against cost: a dot per setup, one that no other beats with a letter and the advised one ringed twice. A dot opens the
 * tries of its setup.
 */
export const CostChart = ({ show, nameOf, open }: Names & { open: (setup: string) => void }): ReactNode => {
  const { points, ...scale } = pointsOf(show);
  const [on, setOn] = useState<string | null>(null);
  const said = ({ setup, score, cost }: Point): string => {
    const range = measureOf(show, 'score')?.setups.find((one) => one.setup === setup.setup);
    return text('ui.bench.chart.dot', {
      setup: nameOf(setup.setup),
      score: [valueText(score, 'score'), range === undefined ? '' : rangeText(range, 'score')].join(' ').trim(),
      cost: valueText(cost, 'usd'),
    });
  };
  const read = points.find(({ setup }) => setup.setup === on);
  return (
    <Section title={text('ui.bench.section', { section: 'chart' })}>
      <Text size="sm" c="dimmed">
        {text('ui.bench.chart.about')}
      </Text>
      <div className="bench-figure">
        <div>
          <Text size="sm">{measureText('score')}</Text>
          <Dots {...{ points, scale, on, setOn, said, open }} />
          <Text size="sm" ta="right">
            {measureText('usdPerSolved')}
          </Text>
        </div>
        <Unbeaten points={points} nameOf={nameOf} />
      </div>
      <Text size="sm" mih="3lh" className="bench-readout">
        {read === undefined ? text('ui.bench.chart.hint') : said(read)}
      </Text>
      <Absent show={show} nameOf={nameOf} points={points} />
    </Section>
  );
};
