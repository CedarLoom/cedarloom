import { Group, Paper, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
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
  tieShifts,
  type Total,
  totalsOf,
  type Unseparated,
} from './bench-measures.ts';
import { agentColor } from './chart-color.ts';
import { ChartFrame, type Ticks } from './chart-frame.tsx';
import { ticks } from './chart-ticks.ts';
import { Choice } from './choice.tsx';
import { CopyLine } from './copy-line.tsx';
import { ItemLink } from './starts.tsx';
import { FeatureGate } from './feature-notice.tsx';
import { WithFindings } from './findings.tsx';
import { Empty, Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { ScopeSearch } from './repo-filter.ts';
import { Scoped } from './repo-scope.tsx';
import type { BenchSearch } from './view-search.ts';
import { Section } from './section.tsx';
import { durationText, percentText, tokensText } from './task-format.ts';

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

// An axis from 0: a rate reaches 1, tokens the largest value, wall time the largest in whole minutes, or hours from one.
const ticksFor = (axis: Axis, values: readonly number[]): Ticks => {
  const named = (value: number): string => axisText(axis, value);
  const top = Math.max(0, ...values);
  if (axis === 'passAtK' || axis === 'passHatK') return { ticks: ticks(1), text: named };
  if (axis === 'wallMs') {
    // durationText shows an hour or more in hours.
    const unit = top >= 3_600_000 ? 3_600_000 : 60_000;
    return { ticks: ticks(top / unit, unit === 60_000).map((count) => count * unit), text: named };
  }
  return { ticks: ticks(top), text: named };
};

/** A configuration's mark: its agent's color, and its shape (0 the circle, then POLYGONS) among its agent's configurations. */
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

// Each configuration with its look: its agent's color, and the shapes in turn among the configurations of one agent.
const looksOf = (totals: readonly Total[]): Looked[] => {
  const seen = new Map<string, number>();
  return totals.map((total) => {
    const { agent } = total.configuration;
    const shape = seen.get(agent) ?? 0;
    seen.set(agent, shape + 1);
    return { ...total, look: { color: agentColor(agent), shape: shape % (POLYGONS.length + 1) } };
  });
};

type Point = Looked & { x: number; y: number };

// The pixels between tied points: a mark's width and a gap.
const TIED = 13;

// A configuration's mark at the size of a legend swatch.
const swatchOf = ({ look }: Looked): ReactNode => (
  <svg width={14} height={14} aria-hidden style={{ flex: 'none' }}>
    <Mark x={7} y={7} r={5} look={look} />
  </svg>
);

// The points on the axes x and y, marked as the legend names them; each point's tooltip names its values.
const Plot = ({
  points,
  looked,
  x,
  y,
}: {
  points: Point[];
  looked: readonly Looked[];
  x: Axis;
  y: Axis;
}): ReactNode => {
  const [xName, yName] = [text('ui.bench.axis', { axis: x }), text('ui.bench.axis', { axis: y })];
  const shifted = tieShifts(points);
  return (
    <ChartFrame
      label={text('ui.bench.chart', { x: xName, y: yName })}
      legend={looked.map((total) => ({ name: total.label, color: total.look.color, swatch: swatchOf(total) }))}
      legendLabel={text('ui.bench.legend')}
      x={ticksFor(
        x,
        points.map(({ x: at }) => at),
      )}
      y={ticksFor(
        y,
        points.map(({ y: at }) => at),
      )}
      tips={shifted.map((point) => {
        const { color } = point.look;
        const swatch = swatchOf(point);
        return {
          title: point.label,
          x: point.x,
          y: point.y,
          dx: point.shift * TIED,
          values: [
            { name: xName, color, swatch, value: axisText(x, point.x) },
            { name: yName, color, swatch, value: axisText(y, point.y) },
          ],
        };
      })}
      marks={({ xOf, yOf }) =>
        shifted.map((point) => (
          <Mark key={point.key} x={xOf(point.x) + point.shift * TIED} y={yOf(point.y)} r={6} look={point.look} />
        ))
      }
    />
  );
};

// A change of the suite or the chart's axes, kept in the address.
const useChoose = (): ((change: BenchSearch) => void) => {
  const navigate = useNavigate();
  return (change) =>
    void navigate({
      to: '/bench',
      search: (prev: ScopeSearch & BenchSearch) => ({ ...prev, ...change }),
      replace: true,
    });
};

// One point per configuration on the axes chosen above the chart, and the legend of their marks.
const Chart = ({ totals }: { totals: readonly Total[] }): ReactNode => {
  const { x = 'tokensPerSolved', y = 'passAtK' } = useSearch({ from: '/bench' });
  const choose = useChoose();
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
            choose={(axis) => choose({ [filter]: axis })}
          />
        ))}
      </Group>
      <Plot points={pointsOf(looked, x, y)} looked={looked} x={x} y={y} />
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
              <Table.Td>
                <ItemLink item={task} />
              </Table.Td>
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
        'agent',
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
        c.agent,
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

// The suites of the runs, the latest run's shown first, and again when the filter leaves the chosen one no run.
const Suites = ({ runs, latest }: { runs: readonly BenchRun[]; latest: string }): ReactNode => {
  const { suite: chosen = latest } = useSearch({ from: '/bench' });
  const choose = useChoose();
  const suite = suitesOf(runs).includes(chosen) ? chosen : latest;
  return (
    <Stack>
      <Group align="flex-end">
        <Choice
          name={text('ui.bench.filter', { filter: 'suite' })}
          value={suite}
          values={suitesOf(runs)}
          label={(name) => name}
          choose={(name) => choose({ suite: name })}
        />
      </Group>
      <Suite key={suite} runs={runs.filter((run) => run.suite === suite)} />
    </Stack>
  );
};

/**
 * The runs `cedarloom bench run` recorded in bench.jsonl, one suite at a time, from one read, under the filter by each run's
 * repository; only a notice while the feature is off.
 */
export const Bench = ({ client }: { client: Api }): ReactNode => (
  <FeatureGate client={client} feature="bench">
    <Load queryKey={['bench']} request={() => client.GET('/api/bench')}>
      {({ runs, findings }) =>
        runs.length === 0 ? (
          <WithFindings findings={findings}>
            <Empty below={<CopyLine line="cedarloom bench run" />}>{text('ui.bench.empty')}</Empty>
          </WithFindings>
        ) : (
          <Scoped refs={runs.map(({ repo }) => repo)}>
            {(keep) => {
              const kept = runs.filter(({ repo }) => keep(repo));
              const latest = kept.at(-1);
              return (
                <WithFindings findings={findings}>
                  {latest !== undefined && <Suites runs={kept} latest={latest.suite} />}
                </WithFindings>
              );
            }}
          </Scoped>
        )
      }
    </Load>
  </FeatureGate>
);
