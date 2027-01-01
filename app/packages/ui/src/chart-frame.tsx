import { Group, Paper, Stack, Text } from '@mantine/core';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useId, useState } from 'react';
import { fitting, type Type } from './chart-labels.ts';
import { ChartNumbers } from './chart-numbers.tsx';
import { text } from './message.ts';

/** A series by its name and color, as the legend and the tooltip name it, and its swatch where a square of its color is not. */
export type Key = { name: string; color: string; swatch?: ReactNode };

/** An axis: the values of its ticks from 0, the last one its top, and the text of a value. */
export type Ticks = { ticks: readonly number[]; text: (value: number) => string };

/** An x axis of bands, each by its label, or a linear one. */
type XAxis = { bands: readonly string[] } | Ticks;

/**
 * A band or point as its tooltip shows it: its title and each series' value; `x` is its band's index or its value on a
 * linear axis, `y` the value its tooltip points at, `dx` the pixels its mark sits beside that place.
 */
export type Tip = { title: string; x: number; y: number; dx?: number; values: readonly (Key & { value: string })[] };

/**
 * Where the marks go: the middle of a band (by its index) or a value of a linear axis, a band's width, and a value's
 * height; and the room of the whole chart and of its text.
 */
export type Place = Type & {
  width: number;
  top: number;
  left: number;
  plot: number;
  band: number;
  base: number;
  xOf: (x: number) => number;
  yOf: (y: number) => number;
};

const HEIGHT = 200;
const RIGHT = 12;
// The least room above the plot, and, in the text's size, the room below it and the x labels' baseline there.
const TOP = 8;
const BOTTOM = 2;
const BASELINE = 1.65;

/** The width of the chart and the size and font of its text, as laid out. */
type Box = { width: number; em: number; font: string };

let canvas: CanvasRenderingContext2D | null = null;
const widthIn =
  (font: string) =>
  (value: string): number => {
    canvas ??= document.createElement('canvas').getContext('2d');
    if (canvas === null) return 0;
    canvas.font = font;
    return canvas.measureText(value).width;
  };

// The keys that step through the tips, from the open one to the one they name; Escape closes it.
const STEPS: Record<string, (at: number | null, last: number) => number | null> = {
  ArrowLeft: (at, last) => (at === null ? last : Math.max(0, at - 1)),
  ArrowRight: (at, last) => (at === null ? last : Math.min(last, at + 1)),
  Home: () => 0,
  End: (_, last) => last,
  Escape: () => null,
};

// The plot of a chart `height` tall: the y labels' room on its left, then the bands or the linear x axis.
const placeOf = ({ width, em, font }: Box, x: XAxis, y: Ticks, height: number): Place => {
  const widthOf = widthIn(font);
  const left = Math.max(...y.ticks.map((tick) => widthOf(y.text(tick)))) + 12;
  const plot = Math.max(0, width - left - RIGHT);
  // Half a line, for the label of the top tick.
  const top = Math.max(TOP, 0.65 * em);
  const base = height - BOTTOM * em;
  const yTop = y.ticks.at(-1) ?? 1;
  const yOf = (value: number): number => base - (value / yTop) * (base - top);
  const shared = { width, em, widthOf, top, left, base, yOf };
  if ('bands' in x) {
    const band = plot / Math.max(x.bands.length, 1);
    return { ...shared, plot, band, xOf: (index) => left + band * (index + 0.5) };
  }
  const xTop = x.ticks.at(-1) ?? 1;
  // The label of the last tick sits centered under the right end, so the plot leaves it half its room.
  const room = Math.max(0, plot - widthOf(x.text(xTop)) / 2);
  return { ...shared, plot: room, band: 0, xOf: (value) => left + (value / xTop) * room };
};

// Where a tip's mark sits along x.
const tipX = (place: Place, { x, dx = 0 }: Tip): number => place.xOf(x) + dx;

// The index of the tip nearest a point of the plot: along x for bands, in both directions for points.
const nearestOf = (
  tips: readonly Tip[],
  place: Place,
  banded: boolean,
  [px, py]: readonly [number, number],
): number | null => {
  const distances = tips.map((tip) =>
    banded ? Math.abs(tipX(place, tip) - px) : Math.hypot(tipX(place, tip) - px, place.yOf(tip.y) - py),
  );
  const nearest = distances.indexOf(Math.min(...distances));
  return nearest < 0 ? null : nearest;
};

// The box of the element `ref` is set on, its width 0 until it is laid out. Its first child is 1em of the text wide, so a
// changed text size is seen too.
const useBox = (): [Box, (node: HTMLDivElement | null) => (() => void) | undefined] => {
  const [box, setBox] = useState<Box>({ width: 0, em: 12, font: '' });
  const ref = useCallback((node: HTMLDivElement | null) => {
    const probe = node?.firstElementChild;
    if (!node || !probe) return undefined;
    const observer = new ResizeObserver(() => {
      const { fontWeight, fontSize, fontFamily } = getComputedStyle(probe);
      setBox({
        width: node.getBoundingClientRect().width,
        em: Number.parseFloat(fontSize),
        font: `${fontWeight} ${fontSize} ${fontFamily}`,
      });
    });
    observer.observe(node);
    observer.observe(probe);
    return () => observer.disconnect();
  }, []);
  return [box, ref];
};

const Swatch = ({ color }: { color: string }): ReactNode => (
  <svg width={10} height={10} aria-hidden style={{ flex: 'none' }}>
    <rect width={10} height={10} rx={2} fill={color} />
  </svg>
);

// Each series by its color and name, so no series is told by color alone; two series may share a name, so the place keys
// each.
const Legend = ({ keys, label }: { keys: readonly Key[]; label: string | undefined }): ReactNode => (
  <Group gap="md" component="ul" aria-label={label} m={0} p={0} style={{ listStyle: 'none' }}>
    {keys.map(({ name, color, swatch }, index) => (
      <Group key={index} gap={6} component="li" wrap="nowrap">
        {swatch ?? <Swatch color={color} />}
        <Text size="sm">{name}</Text>
      </Group>
    ))}
  </Group>
);

// A gridline per y tick, the one of 0 the baseline, and a label on every one that leaves the label below room.
const Grid = ({ place: { left, plot, yOf, em }, y }: { place: Place; y: Ticks }): ReactNode => {
  const every = Math.ceil((1.3 * em) / Math.max(yOf(0) - yOf(y.ticks[1] ?? 0), 1));
  return y.ticks.map((tick, index) => (
    <g key={tick}>
      <line
        x1={left}
        x2={left + plot}
        y1={yOf(tick)}
        y2={yOf(tick)}
        stroke={tick === 0 ? 'var(--cl-ink-2)' : 'var(--cl-line)'}
        strokeDasharray={tick === 0 ? undefined : '2 4'}
      />
      {index % every === 0 && (
        <text x={left - 8} y={yOf(tick)} textAnchor="end" dominantBaseline="middle">
          {y.text(tick)}
        </text>
      )}
    </g>
  ));
};

// The x labels under the bands or the ticks of a linear axis, from the last one back every one that fits.
const XLabels = ({ place, x }: { place: Place; x: XAxis }): ReactNode => {
  const labels =
    'bands' in x ? x.bands.map((name, at) => ({ at, name })) : x.ticks.map((at) => ({ at, name: x.text(at) }));
  const apart = 'bands' in x ? place.band : place.plot / Math.max(labels.length - 1, 1);
  const widest = Math.max(0, ...labels.map(({ name }) => place.widthOf(name)));
  const every = Math.ceil((widest + 8) / Math.max(apart, 1));
  const spread = labels
    .filter((_, index) => (labels.length - 1 - index) % every === 0)
    .map(({ at, name }) => ({ at, text: name, x: place.xOf(at), y: place.base + BASELINE * place.em }));
  return fitting(spread.toReversed(), place, [0, place.width]).map(({ at, text: name, x: middle, y }) => (
    <text key={at} x={middle} y={y} textAnchor="middle">
      {name}
    </text>
  ));
};

// The tooltip beside the band or point at `at`, growing away from the nearer edge of a chart `width` wide.
const TipBox = ({ id, tip, at, width }: { id: string; tip: Tip; at: number; width: number }): ReactNode => (
  <div
    id={id}
    role="tooltip"
    className="chart-tip"
    style={at < width / 2 ? { left: at + 16 } : { right: width - at + 16 }}
  >
    <Text size="xs" fw={600}>
      {tip.title}
    </Text>
    {tip.values.map(({ name, color, swatch, value }, index) => (
      <Group key={index} gap={6} wrap="nowrap">
        {swatch ?? <Swatch color={color} />}
        <Text size="xs">{name}</Text>
        <Text size="xs" fw={600} ml="auto">
          {value}
        </Text>
      </Group>
    ))}
  </div>
);

// The open tip, and the handlers that open, step through and close it: focus opens the last, the pointer the nearest.
const useTip = (tips: readonly Tip[], place: Place, banded: boolean) => {
  const [active, setActive] = useState<number | null>(null);
  const close = (): void => setActive(null);
  return {
    tip: active === null ? undefined : tips[active],
    handlers: {
      onKeyDown: (event: KeyboardEvent<SVGSVGElement>): void => {
        const next = STEPS[event.key];
        if (next === undefined || tips.length === 0) return;
        event.preventDefault();
        setActive(next(active, tips.length - 1));
      },
      onFocus: () => setActive((at) => at ?? (tips.length > 0 ? tips.length - 1 : null)),
      onBlur: close,
      onPointerMove: (event: PointerEvent<SVGSVGElement>): void => {
        const box = event.currentTarget.getBoundingClientRect();
        setActive(nearestOf(tips, place, banded, [event.clientX - box.left, event.clientY - box.top]));
      },
      onPointerLeave: close,
    },
  };
};

// The plot: the open band's shade, the grid and labels, the marks, and the ring of the open point.
const Plot = ({
  place,
  x,
  y,
  tip,
  marks,
}: {
  place: Place;
  x: XAxis;
  y: Ticks;
  tip: Tip | undefined;
  marks: (place: Place) => ReactNode;
}): ReactNode => (
  <>
    {tip && 'bands' in x && (
      <rect
        x={place.xOf(tip.x) - place.band / 2}
        y={place.top}
        width={place.band}
        height={place.base - place.top}
        fill="var(--cl-raised)"
      />
    )}
    <Grid place={place} y={y} />
    <XLabels place={place} x={x} />
    {marks(place)}
    {tip && 'ticks' in x && (
      <circle cx={tipX(place, tip)} cy={place.yOf(tip.y)} r={9} fill="none" stroke="var(--cl-ink)" strokeWidth={1.5} />
    )}
  </>
);

// The tips as a table: a row per tip, a column per series. Two series of one name keep a column each.
const Numbers = ({ label, tips }: { label: string; tips: readonly Tip[] }): ReactNode => {
  const rows = tips.map(({ title, values }) => {
    const seen = new Map<string, number>();
    const cells = values.map(({ name, value }) => {
      const nth = seen.get(name) ?? 0;
      seen.set(name, nth + 1);
      return [JSON.stringify([name, nth]), { name, value }] as const;
    });
    return { title, cells: new Map(cells) };
  });
  const columns = new Map(rows.flatMap(({ cells }) => [...cells].map(([key, { name }]) => [key, name])));
  return (
    <ChartNumbers
      label={label}
      columns={[text('ui.chart.point'), ...columns.values()]}
      rows={rows.map(({ title, cells }) =>
        [title].concat(Array.from(columns.keys(), (key) => cells.get(key)?.value ?? '–')),
      )}
    />
  );
};

// A chart under its sentence, or alone where it has none.
const Summed = ({ summary, children }: { summary: string | undefined; children: ReactNode }): ReactNode =>
  summary === undefined ? (
    children
  ) : (
    <Stack gap="xs">
      <Text>{summary}</Text>
      {children}
    </Stack>
  );

// A chart and its legend in one raised card.
const ChartCard = ({ children }: { children: ReactNode }): ReactNode => (
  <Paper withBorder radius="md" p="md">
    <Stack gap={4}>{children}</Stack>
  </Paper>
);

/**
 * A chart in one frame: the legend above it, y ticks with gridlines from a 0 baseline, x labels under the bands or the
 * ticks of a linear axis, all at the caption size whatever the width, and the marks `marks` draws. A band or point shows
 * its tooltip on hover and on keyboard focus, where the arrow keys, Home and End step through them and Escape closes it.
 * With `numbers` or a `summary` above it, the tips also stand in a table folded under the chart.
 */
export const ChartFrame = ({
  label,
  legend,
  legendLabel,
  x,
  y,
  tips,
  marks,
  height = HEIGHT,
  numbers = false,
  summary,
}: {
  summary?: string | undefined;
  label: string;
  legend: readonly Key[];
  legendLabel?: string;
  x: XAxis;
  y: Ticks;
  tips: readonly Tip[];
  marks: (place: Place) => ReactNode;
  height?: number;
  numbers?: boolean;
}): ReactNode => {
  const [box, measured] = useBox();
  const [id, place] = [useId(), placeOf(box, x, y, height)];
  const { tip, handlers } = useTip(tips, place, 'bands' in x);
  return (
    <Summed summary={summary}>
      <ChartCard>
        {legend.length > 0 && <Legend keys={legend} label={legendLabel} />}
        <div ref={measured} className="chart">
          <span className="chart-em" aria-hidden />
          <svg
            width={place.width}
            height={height}
            role="img"
            aria-label={label}
            aria-describedby={tip && id}
            tabIndex={0}
            {...handlers}
          >
            {place.plot > 0 && <Plot place={place} x={x} y={y} tip={tip} marks={marks} />}
          </svg>
          {tip && <TipBox id={id} tip={tip} at={tipX(place, tip)} width={place.width} />}
        </div>
        {(numbers || summary !== undefined) && <Numbers label={label} tips={tips} />}
      </ChartCard>
    </Summed>
  );
};
