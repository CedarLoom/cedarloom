import { Group, Paper, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import {
  AXES,
  type Axis,
  type BenchRun,
  type Cell,
  type Interval,
  matrixOf,
  pointsOf,
  recommendationsOf,
  suitesOf,
  summaryOf,
  type Total,
  totalsOf,
  type Unseparated,
} from './bench-measures.ts';
import { ChartCard } from './chart-card.tsx';
import { hostColor } from './chart-color.ts';
import { Choice } from './choice.tsx';
import { CopyLine } from './copy-line.tsx';
import { Empty, Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { durationText, percentText, tokensText } from './task-format.ts';

const WIDTH = 640;
const HEIGHT = 280;
const LEFT = 16;
const RIGHT = 16;
const TOP = 24;
const BOTTOM = 40;

// A value on an axis: the pass rates as shares, tokens compact, wall time in minutes or hours.
const axisText = (axis: Axis, value: number | null): string => {
  if (axis === 'tokensPerSolved') return tokensText(value);
  if (axis === 'wallMs') return durationText(value);
  return percentText(value);
};

const CARDS = ['pass', 'tokens', 'cost'] as const;

// The bounds of a 95% interval as shares, or none.
const intervalText = (interval: Interval | null): string =>
  interval === null
    ? text('ui.tasks.none')
    : text('ui.bench.interval', { low: percentText(interval.low), high: percentText(interval.high) });

const valueText = (card: (typeof CARDS)[number], total: Total): string =>
  text('ui.bench.value', {
    card,
    rate: percentText(total.solveRate),
    interval: intervalText(total.interval),
    tokens: tokensText(card === 'tokens' ? total.tokensPerSolved : total.tokensPerRun),
  });

// Why the solve rate card names no configuration: the interval of the paired difference of the top two does not lie above 0.
const unseparatedText = ({ first, second, lead, difference }: Unseparated): string =>
  text('ui.bench.unseparated', {
    part: difference === null ? 'few' : 'holds',
    first: first.label,
    second: second.label,
    difference: percentText(lead),
    interval: intervalText(difference),
  });

// The three configurations to pick, each with the value it leads on; the solve rate card says when the top two are not separable.
const Picks = ({ totals }: { totals: readonly Total[] }): ReactNode => {
  const { unseparated, ...picks } = recommendationsOf(totals);
  return (
    <Section title={text('ui.bench.section', { section: 'picks' })}>
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {CARDS.map((card) => {
          const total = picks[card];
          return (
            <Paper key={card} withBorder radius="md" p="md">
              <Text size="sm" c="dimmed">
                {text('ui.bench.card', { card })}
              </Text>
              <Text size="lg" fw={600} style={{ overflowWrap: 'anywhere' }}>
                {total?.label ??
                  (card === 'pass' && unseparated !== null
                    ? text('ui.bench.unseparated', { part: 'title' })
                    : text('ui.tasks.none'))}
              </Text>
              {total !== null && <Text size="sm">{valueText(card, total)}</Text>}
              {card === 'pass' && unseparated !== null && (
                <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
                  {unseparatedText(unseparated)}
                </Text>
              )}
            </Paper>
          );
        })}
      </SimpleGrid>
    </Section>
  );
};

// The top of an axis: a rate reaches 1, tokens and time the largest value.
const topOf = (axis: Axis, values: readonly number[]): number =>
  axis === 'passAtK' || axis === 'passHatK' ? 1 : Math.max(1, ...values);

/** A configuration's mark: its host's color, and its shape (0 the circle, then POLYGONS) among its host's configurations. */
type Look = { color: string; shape: number };

// The corners of the shapes after the circle, as offsets from the center at radius r: square, diamond, triangle.
const POLYGONS = [
  (r: number) => [-r, -r, r, -r, r, r, -r, r],
  (r: number) => [0, -r * 1.3, r * 1.3, 0, 0, r * 1.3, -r * 1.3, 0],
  (r: number) => [0, -r * 1.2, r * 1.2, r, -r * 1.2, r],
];

const Mark = ({
  x,
  y,
  r,
  look,
  children,
}: {
  x: number;
  y: number;
  r: number;
  look: Look;
  children?: ReactNode;
}): ReactNode => {
  const polygon = POLYGONS[look.shape - 1];
  const paint = { fill: look.color, stroke: 'var(--cl-page)', strokeWidth: 1.5 };
  return polygon === undefined ? (
    <circle cx={x} cy={y} r={r} {...paint}>
      {children}
    </circle>
  ) : (
    <polygon
      points={polygon(r)
        .map((offset, index) => offset + (index % 2 === 0 ? x : y))
        .join(' ')}
      {...paint}
    >
      {children}
    </polygon>
  );
};

type Looked = Total & { look: Look };

// Each configuration with its look: its host's color, and the shapes in turn among the configurations of one host.
const looksOf = (totals: readonly Total[]): Looked[] => {
  const seen = new Map<string, number>();
  return totals.map((total) => {
    const { host } = total.configuration;
    const shape = seen.get(host) ?? 0;
    seen.set(host, shape + 1);
    return { ...total, look: { color: hostColor(host), shape: shape % (POLYGONS.length + 1) } };
  });
};

type Point = Looked & { x: number; y: number };

// The points on the axes x and y, each axis from 0 to its top, marked as the legend names them; the totals table holds
// every value, so the chart is named only.
const Plot = ({ points, x, y }: { points: Point[]; x: Axis; y: Axis }): ReactNode => {
  const xTop = topOf(
    x,
    points.map((point) => point.x),
  );
  const yTop = topOf(
    y,
    points.map((point) => point.y),
  );
  const [xName, yName] = [text('ui.bench.axis', { axis: x }), text('ui.bench.axis', { axis: y })];
  const base = HEIGHT - BOTTOM;
  const border = 'var(--mantine-color-default-border)';
  const dimmed = 'var(--mantine-color-dimmed)';
  return (
    <svg
      viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      role="img"
      aria-label={text('ui.bench.chart', { x: xName, y: yName })}
    >
      <text x={LEFT} y={12} fontSize={11} fill={dimmed}>
        {`${yName}: ${axisText(y, yTop)}`}
      </text>
      <line x1={LEFT} x2={LEFT} y1={TOP} y2={base} stroke={border} />
      <line x1={LEFT} x2={WIDTH - RIGHT} y1={base} y2={base} stroke={border} />
      <line x1={LEFT} x2={WIDTH - RIGHT} y1={TOP} y2={TOP} stroke={border} strokeDasharray="2 4" />
      <text x={WIDTH - RIGHT} y={base + 16} fontSize={11} textAnchor="end" fill={dimmed}>
        {`${xName}: ${axisText(x, xTop)}`}
      </text>
      <text x={LEFT} y={base + 16} fontSize={11} fill={dimmed}>
        {axisText(x, 0)}
      </text>
      {points.map((point) => (
        <Mark
          key={point.key}
          x={LEFT + (point.x / xTop) * (WIDTH - LEFT - RIGHT)}
          y={TOP + (1 - point.y / yTop) * (base - TOP)}
          r={6}
          look={point.look}
        >
          <title>{`${point.label}: ${axisText(x, point.x)}, ${axisText(y, point.y)}`}</title>
        </Mark>
      ))}
    </svg>
  );
};

// One point per configuration on the axes chosen above the chart, and the legend of their marks.
const Chart = ({ totals }: { totals: readonly Total[] }): ReactNode => {
  const [x, setX] = useState<Axis>('tokensPerSolved');
  const [y, setY] = useState<Axis>('passAtK');
  const looked = looksOf(totals);
  return (
    <Section title={text('ui.bench.section', { section: 'chart' })}>
      <Group align="flex-end">
        {(['x', 'y'] as const).map((filter) => (
          <Choice
            key={filter}
            name={text('ui.bench.filter', { filter })}
            value={filter === 'x' ? x : y}
            values={AXES}
            label={(axis) => text('ui.bench.axis', { axis })}
            choose={filter === 'x' ? setX : setY}
          />
        ))}
      </Group>
      <ChartCard>
        <Plot points={pointsOf(looked, x, y)} x={x} y={y} />
        <Group gap="md" component="ul" aria-label={text('ui.bench.legend')} m={0} p={0} style={{ listStyle: 'none' }}>
          {looked.map(({ key, label, look }) => (
            <Group key={key} gap={6} component="li">
              <svg width={14} height={14} aria-hidden>
                <Mark x={7} y={7} r={5} look={look} />
              </svg>
              <Text size="sm">{label}</Text>
            </Group>
          ))}
        </Group>
      </ChartCard>
    </Section>
  );
};

// A cell's solved runs, pass@k and pass^k, tokens per solved task where it solved one, and wall time; none without a run that
// counts.
const CellText = ({ cell }: { cell: Cell }): ReactNode =>
  cell.k === 0 ? (
    text('ui.tasks.none')
  ) : (
    <Stack gap={0}>
      <span>{text('ui.bench.cell', { part: 'solved', solved: cell.solved, k: cell.k })}</span>
      <span>{text('ui.bench.cell', { part: 'pass', k: cell.k, passAtK: cell.passAtK, passHatK: cell.passHatK })}</span>
      {cell.tokensPerSolved !== null && (
        <span>{text('ui.bench.cell', { part: 'tokens', tokens: tokensText(cell.tokensPerSolved) })}</span>
      )}
      <span>{text('ui.bench.cell', { part: 'time', time: durationText(cell.wallMs) })}</span>
    </Stack>
  );

// The tasks by the configurations, a column per configuration.
const Matrix = ({ runs, totals }: { runs: readonly BenchRun[]; totals: readonly Total[] }): ReactNode => (
  <Section title={text('ui.bench.section', { section: 'matrix' })}>
    <Table.ScrollContainer minWidth={480}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{text('ui.column', { column: 'task' })}</Table.Th>
            {totals.map(({ key, label }) => (
              <Table.Th key={key} style={{ overflowWrap: 'anywhere' }}>
                {label}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {[...matrixOf(runs)].map(([task, cells]) => (
            <Table.Tr key={task}>
              <Table.Td>{task}</Table.Td>
              {[...cells].map(([key, cell]) => (
                <Table.Td key={key}>
                  <CellText cell={cell} />
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  </Section>
);

const none = text('ui.tasks.none');

// Each configuration by its parts, the CedarLoom version among them, and its totals.
const Totals = ({ totals }: { totals: readonly Total[] }): ReactNode => (
  <Section title={text('ui.bench.section', { section: 'totals' })}>
    <Listing
      columns={[
        'host',
        'model',
        'effort',
        'variant',
        'version',
        'solve_rate',
        'interval',
        'pass_at_k',
        'pass_hat_k',
        'per_solved',
        'per_run',
        'wall',
        'runs',
      ]}
      numbers={['solve_rate', 'pass_at_k', 'pass_hat_k', 'per_solved', 'per_run', 'wall', 'runs']}
      rows={totals.map(({ key, configuration: c, ...total }) => [
        key,
        c.host,
        c.model,
        c.effort ?? none,
        c.variant,
        c.version ?? none,
        percentText(total.solveRate),
        intervalText(total.interval),
        percentText(total.passAtK),
        percentText(total.passHatK),
        tokensText(total.tokensPerSolved),
        tokensText(total.tokensPerRun),
        durationText(total.wallMs),
        String(total.k),
      ])}
    />
  </Section>
);

// One suite's runs: what they cost, the picks, the chart, the matrix and the totals.
const Suite = ({ runs }: { runs: readonly BenchRun[] }): ReactNode => {
  const totals = totalsOf(runs);
  const { tokens, runs: done } = summaryOf(runs);
  return (
    <Stack gap="xl">
      <Text>{text('ui.bench.summary', { tokens: tokensText(tokens), runs: done })}</Text>
      <Picks totals={totals} />
      <Chart totals={totals} />
      <Matrix runs={runs} totals={totals} />
      <Totals totals={totals} />
    </Stack>
  );
};

// The suites of the runs, the latest run's shown first.
const Suites = ({ runs, latest }: { runs: readonly BenchRun[]; latest: string }): ReactNode => {
  const [suite, setSuite] = useState(latest);
  return (
    <Stack>
      <Group align="flex-end">
        <Choice
          name={text('ui.bench.filter', { filter: 'suite' })}
          value={suite}
          values={suitesOf(runs)}
          label={(name) => name}
          choose={setSuite}
        />
      </Group>
      <Suite key={suite} runs={runs.filter((run) => run.suite === suite)} />
    </Stack>
  );
};

/** The runs `cedarloom bench run` recorded in bench.jsonl, one suite at a time, from one read. */
export const Bench = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/bench')}>
    {({ runs }) => {
      const latest = runs.at(-1);
      return latest === undefined ? (
        <Empty below={<CopyLine line="cedarloom bench run" />}>{text('ui.bench.empty')}</Empty>
      ) : (
        <Suites runs={runs} latest={latest.suite} />
      );
    }}
  </Load>
);
