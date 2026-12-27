import './resources.css';
import './segment-bar.css';
import { Anchor, Group, Paper, Stack, Text, VisuallyHidden } from '@mantine/core';
import { type ReactNode, useId } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { ChartFrame, type Place } from './chart-frame.tsx';
import { chartColor } from './chart-color.ts';
import { Empty, Listing } from './listing.tsx';
import { dataOf, Shown, useAnswer, useOnceTrue } from './load.tsx';
import { text } from './message.ts';
import { ticks } from './chart-ticks.ts';
import type { components } from './openapi.d.ts';
import {
  byComponent,
  type DayPoint,
  type DiskReading,
  type GapSpan,
  gateDay,
  type GatePoint,
  historyGaps,
  memoryDay,
  memoryRing,
  overviewSizing,
  type Part,
  type ResourceTileData,
  resourceTiles,
  type RingSegment,
} from './resources-measures.ts';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { durationText, numberText, percentText, timeText } from './task-format.ts';
import { TaskLink } from './task-link.tsx';
import { type Tile, Tiles } from './tiles.tsx';
import { GAP_HOURS } from './usage-lines.tsx';
import { useNow } from './when.tsx';

type Resources = components['schemas']['Resources'];
type Component = Resources['components'][number];
type Workers = Extract<Component, { id: 'workers' }>;
type ResourcesPast = components['schemas']['ResourcesPast'];
type SetupChecks = components['schemas']['SetupChecks'];

// cedarloom resources reads the process table afresh on each request.
const REFRESH_MS = 60_000;
const GIB = 2 ** 30;
const RING_STROKE = 11;
// The height of the line that folds a chart's numbers.
const NUMBERS_LINE = 28;

const gib = (bytes: number): string => text('ui.resources.gib', { amount: numberText(bytes / GIB) });
const cpu = (cpuPercent: number): string => percentText(cpuPercent / 100);

// Each component's and ring part's fill, shared across the ring, 24 h chart and tables; all meet WCAG 1.4.11 contrast.
const FILL: Record<Component['id'] | Part, string> = {
  sandbox: chartColor(2),
  workers: chartColor(1),
  app: chartColor(3),
  other: chartColor(3),
  cedarloom: chartColor(3),
  watcher: chartColor(0),
  others: 'var(--cl-control-line)',
  free: 'repeating-linear-gradient(-45deg, transparent 0 4px, var(--cl-control-line) 4px 5px)',
};

const Key = ({ part }: { part: Component['id'] | Part }): ReactNode => (
  <span className="segment-key" style={{ background: FILL[part] }} aria-hidden />
);

const DiskValue = ({ disk }: { disk: DiskReading | null }): ReactNode => {
  if (disk === null) {
    return (
      <Text span c="dimmed">
        <span aria-hidden>–</span>
        <VisuallyHidden>{text('ui.tasks.none')}</VisuallyHidden>
      </Text>
    );
  }
  const badge =
    disk.status === 'warn' || disk.status === 'fail' ? (
      <StatusBadge kind="doctor" status={disk.status}>
        {text('ui.doctor.status', { status: disk.status })}
      </StatusBadge>
    ) : null;
  if (disk.free === null) return badge ?? text('ui.doctor.status', { status: disk.status });
  return (
    <Group gap="xs" wrap="nowrap">
      <span>{text('ui.resources.disk-free', { amount: disk.free })}</span>
      {badge}
    </Group>
  );
};

const toTile = (item: ResourceTileData): Tile => {
  if (item.id === 'cedarloom') {
    return {
      name: text('ui.resources.tile', { tile: 'cedarloom' }),
      value: gib(item.rssBytes),
      detail: text('ui.resources.memory', {
        ram: percentText(item.ramShare),
        used: percentText(item.usedShare),
      }),
    };
  }
  if (item.id === 'cpu') {
    return {
      name: text('ui.resources.tile', { tile: 'cpu' }),
      value: text('ui.resources.cores', { used: numberText(item.usedCores), cores: item.cores }),
      detail: text('ui.resources.load', { load: numberText(item.load) }),
    };
  }
  return {
    name: text('ui.resources.tile', { tile: 'disk' }),
    value: <DiskValue disk={item.disk} />,
    // Its line is there before cedarloom doctor answers.
    detail: item.disk?.detail || '\u00a0',
  };
};

const ResourceTiles = ({ resources, setup }: { resources: Resources; setup: SetupChecks | null }): ReactNode => (
  <div className="resources-tiles">
    <Tiles tiles={resourceTiles(resources, setup).map(toTile)} />
  </div>
);

// Hatched ring track with crisp inner and outer borders so free memory keeps WCAG 1.4.11 contrast in both schemes.
const RingTrack = ({ half, radius, hatchId }: { half: number; radius: number; hatchId: string }): ReactNode => (
  <>
    <defs>
      <pattern id={hatchId} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
        <line x1={0} y1={0} x2={0} y2={6} stroke="var(--cl-control-line)" strokeWidth={1.5} />
      </pattern>
    </defs>
    <circle cx={half} cy={half} r={radius} fill="none" stroke={`url(#${hatchId})`} strokeWidth={RING_STROKE} />
    {[radius + RING_STROKE / 2, radius - RING_STROKE / 2].map((edge) => (
      <circle key={edge} cx={half} cy={half} r={edge} fill="none" stroke="var(--cl-control-line)" strokeWidth={0.75} />
    ))}
  </>
);

// Clockwise SVG arcs for the used segments over the hatched free track, separated by a 1.5 px gap when multiple show.
const RingSvg = ({
  size,
  label,
  segments,
}: {
  size: number;
  label: string;
  segments: readonly RingSegment[];
}): ReactNode => {
  const hatchId = useId();
  const half = size / 2;
  const radius = half - RING_STROKE / 2 - 2;
  const circumference = 2 * Math.PI * radius;
  const used = segments.filter(({ part, percent }) => part !== 'free' && percent > 0);
  const gap = used.length > 1 ? 1.5 : 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${String(size)} ${String(size)}`} role="img" aria-label={label}>
      <RingTrack half={half} radius={radius} hatchId={hatchId} />
      <g transform={`rotate(-90 ${String(half)} ${String(half)})`}>
        {used.map(({ part, percent, offset }) => {
          const arc = Math.max(2, (percent / 100) * circumference - gap);
          return (
            <circle
              key={part}
              cx={half}
              cy={half}
              r={radius}
              fill="none"
              stroke={FILL[part]}
              strokeWidth={RING_STROKE}
              strokeDasharray={`${String(arc)} ${String(circumference - arc)}`}
              strokeDashoffset={-((offset / 100) * circumference)}
            />
          );
        })}
      </g>
    </svg>
  );
};

// The ring's numbers, beside it.
const RingLegend = ({ segments }: { segments: readonly RingSegment[] }): ReactNode => (
  <table className="resources-ring-legend" aria-label={text('ui.resources.section', { section: 'memory' })}>
    <tbody>
      {segments.map(({ part, bytes }) => (
        <tr key={part}>
          <th scope="row">
            <Key part={part} />
            <span className="resources-ring-name">{text('ui.resources.part', { part })}</span>
          </th>
          <td className="resources-ring-value">{gib(bytes)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

// Machine memory as a ring gauge with center text value, screen-reader summary and compact segment breakdown beside it.
const MemoryRing = ({ resources, size }: { resources: Resources; size: number }): ReactNode => {
  const ring = memoryRing(resources);
  const { machine } = resources;
  const parts = ring.segments.map(({ part, bytes }) => `${text('ui.resources.part', { part })} ${gib(bytes)}`);
  const label = text('ui.resources.ring', {
    total: gib(ring.totalBytes),
    used: gib(ring.usedBytes),
    usedPercent: percentText(ring.usedShare),
    free: gib(ring.freeBytes),
    cedarloom: gib(ring.cedarloomBytes),
    cedarloomPercent: percentText(ring.cedarloomShare),
    parts: parts.join(', '),
  });
  const note = [
    machine.pressure === null ? null : text('ui.resources.pressure', { pressure: machine.pressure }),
    machine.compressedBytes === null ? null : text('ui.resources.compressed', { amount: gib(machine.compressedBytes) }),
  ]
    .filter((item) => item !== null)
    .join(', ');
  return (
    <Paper withBorder radius="md" className="resources-ring-card">
      <div className="resources-ring-body">
        <div className="resources-ring-wrap">
          <RingSvg size={size} label={label} segments={ring.segments} />
          <div className="resources-ring-center">
            <span className="resources-ring-pct">{percentText(ring.usedShare)}</span>
            <span className="resources-ring-sub">
              {text('ui.resources.of', { used: numberText(ring.usedBytes / GIB), total: gib(ring.totalBytes) })}
            </span>
          </div>
        </div>
        <RingLegend segments={ring.segments} />
      </div>
      {note !== '' && (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </Paper>
  );
};

// The chart's stacked parts, bottom first, and the GiB of a point up to the top of its part at `index`.
const STACK = ['sandbox', 'workers', 'cedarloom'] as const;
const below = (point: DayPoint, index: number): number =>
  STACK.slice(0, index).reduce((sum, part) => sum + point[part], 0) / GIB;

// The area of a run between two edges, the upper one forward and the lower one back.
const band = (place: Place, run: DayPoint[], index: number): string =>
  [
    ...run.map(
      (point, at) =>
        `${at === 0 ? 'M' : 'L'}${String(place.xOf(point.x))},${String(place.yOf(below(point, index + 1)))}`,
    ),
    ...run.toReversed().map((point) => `L${String(place.xOf(point.x))},${String(place.yOf(below(point, index)))}`),
    'Z',
  ].join('');

// Shaded bands marking hours without samples so unrecorded spans are never mistaken for 0 GiB.
const GapBands = ({ place, gaps, topY }: { place: Place; gaps: readonly GapSpan[]; topY: number }): ReactNode => {
  const hatchId = useId();
  if (gaps.length === 0) return null;
  const y = place.yOf(topY);
  const height = Math.max(0, place.yOf(0) - y);
  return (
    <g aria-hidden>
      <defs>
        <pattern id={hatchId} width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <rect width={8} height={8} fill="var(--cl-raised)" />
          <line x1={0} y1={0} x2={0} y2={8} stroke="var(--cl-line)" strokeWidth={1} />
        </pattern>
      </defs>
      {gaps.map(({ from, to }) => (
        <rect
          key={`${String(from)}-${String(to)}`}
          x={place.xOf(from)}
          y={y}
          width={Math.max(1, place.xOf(to) - place.xOf(from))}
          height={height}
          fill={`url(#${hatchId})`}
          data-gap="true"
        />
      ))}
    </g>
  );
};

const RecordingNote = ({ startedAt, gaps }: { startedAt: string | null; gaps: readonly GapSpan[] }): ReactNode =>
  gaps.length === 0 || startedAt === null ? null : (
    <Text size="xs" c="dimmed">
      {text('ui.resources.started', { at: timeText(startedAt) })}
    </Text>
  );

// Unrecorded gap bands, then each run's stacked parts and the machine's used memory line (or dot for a lone sample).
const DayMarks = ({
  place,
  runs,
  gaps,
  topY,
}: {
  place: Place;
  runs: DayPoint[][];
  gaps: readonly GapSpan[];
  topY: number;
}): ReactNode => (
  <>
    <GapBands place={place} gaps={gaps} topY={topY} />
    {runs.map((run) => (
      <g key={run[0]?.at}>
        {run.length > 1 ? (
          <>
            {STACK.map((part, index) => (
              <path key={part} d={band(place, run, index)} fill={FILL[part]} />
            ))}
            <path
              d={run
                .map(
                  ({ x, used }, at) =>
                    `${at === 0 ? 'M' : 'L'}${String(place.xOf(x))},${String(place.yOf(used / GIB))}`,
                )
                .join('')}
              fill="none"
              stroke="var(--cl-ink)"
              strokeWidth={2}
              strokeLinejoin="round"
            />
          </>
        ) : (
          run.map(({ at, x, used }) => (
            <circle key={at} cx={place.xOf(x)} cy={place.yOf(used / GIB)} r={3.5} fill="var(--cl-ink)" />
          ))
        )}
      </g>
    ))}
  </>
);

// Round ticks up to the machine's memory, which is the top; a round tick near it would crowd its label.
const ramTicks = (ram: number): number[] => [...ticks(ram).filter((tick) => tick <= ram * 0.85), ram];

const DAY_X = { ticks: [0, 6, 12, 18, 24], text: (x: number) => text('ui.usage.ago', { hours: 24 - x }) };
const gibAxis = (values: readonly number[]) => ({
  ticks: values,
  text: (amount: number) => text('ui.resources.gib', { amount: numberText(amount) }),
});

const UsedSwatch = (): ReactNode => (
  <svg width={14} height={10} aria-hidden style={{ flex: 'none' }}>
    <line x1={0} x2={14} y1={5} y2={5} stroke="var(--cl-ink)" strokeWidth={2} />
  </svg>
);

/**
 * CedarLoom's memory of the last 24 hours, stacked by part with the ring's colors, under the machine's used memory, on a
 * GiB axis up to the machine's memory; the chart's name holds the reading now, as the ring shows it.
 */
const MemoryDay = ({ day, height }: { day: ResourcesPast; height: number }): ReactNode => {
  const { at, machine, past } = day;
  const runs = memoryDay(past, Date.parse(at), GAP_HOURS);
  if (runs.length === 0) return <Empty>{text('ui.resources.no-past')}</Empty>;
  const { startedAt, gaps } = historyGaps(runs, GAP_HOURS);
  const ram = machine.totalBytes / GIB;
  const name = (part: (typeof STACK)[number] | 'used'): string =>
    part === 'used' ? text('ui.resources.used') : text('ui.resources.part', { part });
  const parts = memoryRing(day).segments.filter(({ part }) => part !== 'others' && part !== 'free');
  const now = [
    ...parts.map(({ part, bytes }) => `${text('ui.resources.part', { part })} ${gib(bytes)}`),
    `${name('used')} ${gib(machine.usedBytes)}`,
  ];
  return (
    <Stack gap={4}>
      <ChartFrame
        numbers
        height={height}
        label={[text('ui.resources.section', { section: 'day' }), ...now].join('; ')}
        legend={[
          ...STACK.map((part) => ({ name: name(part), color: FILL[part] })),
          { name: name('used'), color: '', swatch: <UsedSwatch /> },
        ]}
        x={DAY_X}
        y={gibAxis(ramTicks(ram))}
        tips={runs.flat().map((point) => ({
          title: timeText(point.at),
          x: point.x,
          y: point.used / GIB,
          values: [...STACK, 'used' as const].map((part) => ({
            name: name(part),
            color: part === 'used' ? 'var(--cl-ink)' : FILL[part],
            value: gib(point[part]),
          })),
        }))}
        marks={(place) => <DayMarks place={place} runs={runs} gaps={gaps} topY={ram} />}
      />
      <RecordingNote startedAt={startedAt} gaps={gaps} />
    </Stack>
  );
};

type GatePart = 'compressed' | 'free';
type GateSeries = { key: GatePart; runs: { at: string; x: number; bytes: number }[][] };
type HoldRule = { key: GatePart; bytes: number; color: string; name: string };

const GATE_COLOR: Record<GatePart, string> = { compressed: chartColor(0), free: chartColor(1) };
const gateName = (part: GatePart): string => text('ui.resources.gate', { part });

// Contiguous runs of one series within the chart's time runs, skipping points where that series is absent.
const seriesRuns = (runs: GatePoint[][], key: GatePart): { at: string; x: number; bytes: number }[][] =>
  runs.flatMap((run) =>
    run
      .reduce<{ at: string; x: number; bytes: number }[][]>((parts, point) => {
        const bytes = point[key];
        if (bytes === null) {
          if (parts.at(-1)?.length) parts.push([]);
          return parts;
        }
        const part = parts.at(-1);
        if (part === undefined) parts.push([{ at: point.at, x: point.x, bytes }]);
        else part.push({ at: point.at, x: point.x, bytes });
        return parts;
      }, [])
      .filter((part) => part.length > 0),
  );

const RuleSwatch = ({ color }: { color: string }): ReactNode => (
  <svg width={14} height={10} aria-hidden style={{ flex: 'none' }}>
    <line x1={0} x2={14} y1={5} y2={5} stroke={color} strokeWidth={2} strokeDasharray="4 2" />
  </svg>
);

// Dashed rules at the memory gate's hold thresholds, then each series' line across its runs.
const GateMarks = ({
  place,
  series,
  rules,
}: {
  place: Place;
  series: readonly GateSeries[];
  rules: readonly HoldRule[];
}): ReactNode => (
  <>
    {rules.map(({ key, bytes, color }) => (
      <line
        key={key}
        x1={place.left}
        x2={place.left + place.plot}
        y1={place.yOf(bytes / GIB)}
        y2={place.yOf(bytes / GIB)}
        stroke={color}
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
    ))}
    {series.map(({ key, runs }) => (
      <g key={key}>
        {runs.map((run) => (
          <g key={run[0]?.at}>
            {run.length > 1 ? (
              <path
                d={run
                  .map(
                    ({ x, bytes }, at) =>
                      `${at === 0 ? 'M' : 'L'}${String(place.xOf(x))},${String(place.yOf(bytes / GIB))}`,
                  )
                  .join('')}
                fill="none"
                stroke={GATE_COLOR[key]}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : (
              run.map(({ at, x, bytes }) => (
                <circle key={at} cx={place.xOf(x)} cy={place.yOf(bytes / GIB)} r={3} fill={GATE_COLOR[key]} />
              ))
            )}
          </g>
        ))}
      </g>
    ))}
  </>
);

// The series, hold threshold rules, top y value in GiB and summary labels of the compressor and free memory chart.
const gateChart = ({ machine, holds }: ResourcesPast, runs: GatePoint[][]) => {
  const compressedRuns = seriesRuns(runs, 'compressed');
  const freeRuns = seriesRuns(runs, 'free');
  const series: GateSeries[] = [
    ...(compressedRuns.length > 0 ? [{ key: 'compressed' as const, runs: compressedRuns }] : []),
    ...(freeRuns.length > 0 ? [{ key: 'free' as const, runs: freeRuns }] : []),
  ];
  const rules: HoldRule[] =
    holds === null
      ? []
      : series.map(({ key }) => {
          const bytes = key === 'compressed' ? holds.compressedBytes : holds.freeBytes;
          return {
            key,
            bytes,
            color: GATE_COLOR[key],
            name: text('ui.resources.hold', { part: key, amount: gib(bytes) }),
          };
        });
  const top = Math.max(
    0,
    ...series.flatMap(({ runs: list }) => list.flatMap((run) => run.map(({ bytes }) => bytes / GIB))),
    ...rules.map(({ bytes }) => bytes / GIB),
  );
  const now = [
    ...(compressedRuns.length > 0 && machine.compressedBytes !== null
      ? [`${gateName('compressed')} ${gib(machine.compressedBytes)}`]
      : []),
    ...(freeRuns.length > 0 ? [`${gateName('free')} ${gib(machine.freeBytes)}`] : []),
    ...rules.map(({ name }) => name),
  ];
  return { series, rules, top, now };
};

/**
 * The VM compressor and free memory of the last 24 hours in GiB, each with its gate hold threshold as a dashed rule;
 * omitted when the readings carry neither figure.
 */
const GateSection = ({ day, height }: { day: ResourcesPast; height: number }): ReactNode => {
  const runs = gateDay(day.past, Date.parse(day.at), GAP_HOURS);
  if (runs.length === 0) return null;
  const { startedAt, gaps } = historyGaps(runs, GAP_HOURS);
  const { series, rules, top, now } = gateChart(day, runs);
  const yTicks = ticks(top);
  const topY = yTicks.at(-1) ?? top;
  return (
    <Section title={text('ui.resources.section', { section: 'gate' })}>
      <ChartFrame
        numbers
        height={height}
        label={[text('ui.resources.section', { section: 'gate' }), ...now].join('; ')}
        legend={[
          ...series.map(({ key }) => ({ name: gateName(key), color: GATE_COLOR[key] })),
          ...rules.map(({ name, color }) => ({ name, color: '', swatch: <RuleSwatch color={color} /> })),
        ]}
        x={DAY_X}
        y={gibAxis(yTicks)}
        tips={runs.flat().map((point) => ({
          title: timeText(point.at),
          x: point.x,
          y: Math.max(point.compressed ?? 0, point.free) / GIB,
          values: [
            ...(point.compressed === null
              ? []
              : [{ name: gateName('compressed'), color: GATE_COLOR.compressed, value: gib(point.compressed) }]),
            ...(point.free === null
              ? []
              : [{ name: gateName('free'), color: GATE_COLOR.free, value: gib(point.free) }]),
          ],
        }))}
        marks={(place) => (
          <>
            <GapBands place={place} gaps={gaps} topY={topY} />
            <GateMarks place={place} series={series} rules={rules} />
          </>
        )}
      />
      <RecordingNote startedAt={startedAt} gaps={gaps} />
    </Section>
  );
};

// What a component's row notes: the watcher's parts, the sandbox's VM and whether other containers share it, the jobs.
const noteOf = (component: Component): string => {
  if (component.id === 'watcher') {
    const part = (id: string): string => gib(component.children.find((child) => child.id === id)?.rssBytes ?? 0);
    return text('ui.resources.watcher', {
      supervisor: part('supervisor'),
      run: part('run'),
      children: part('children'),
    });
  }
  if (component.id === 'sandbox') {
    return [
      component.vmBytes === null ? null : text('ui.resources.vm', { amount: gib(component.vmBytes) }),
      component.shared === true ? text('ui.resources.shared') : null,
    ]
      .filter((part) => part !== null)
      .join(', ');
  }
  return component.id === 'workers' ? text('ui.resources.jobs', { count: component.children.length }) : '';
};

const ComponentName = ({ id }: { id: Component['id'] }): ReactNode => {
  const name = text('ui.resources.component', { id });
  return (
    <Group gap={6} wrap="nowrap">
      <Key part={id} />
      {id === 'workers' ? <Anchor href="#resources-workers">{name}</Anchor> : name}
    </Group>
  );
};

const Components = ({ resources }: { resources: Resources }): ReactNode => {
  const { total } = resources;
  return (
    <div className="resources-table">
      <Listing
        columns={['component', 'processes', 'memory', 'cedarloom_share', 'cpu', 'note']}
        numbers={['processes', 'memory', 'cpu']}
        rows={[
          ...byComponent(resources).map(({ component, share }): [string, ...ReactNode[]] => [
            component.id,
            <ComponentName id={component.id} />,
            String(component.processes),
            gib(component.rssBytes),
            <Group gap="xs" wrap="nowrap">
              <div
                className="resources-share"
                style={{ width: `${String(share * 5)}rem`, background: FILL[component.id] }}
                aria-hidden
              />
              <Text size="xs">{percentText(share)}</Text>
            </Group>,
            cpu(component.cpuPercent),
            noteOf(component),
          ]),
          [
            'total',
            text('ui.resources.total'),
            String(total.processes),
            gib(total.rssBytes),
            '',
            cpu(total.cpuPercent),
            '',
          ],
        ]}
      />
    </div>
  );
};

// How many jobs show before Show all.
const FIRST = 10;

/** The running jobs, the largest first, over their total. */
export const WorkerJobs = ({ workers }: { workers: Workers }): ReactNode => {
  const now = useNow();
  const sorted = workers.children.toSorted((a, b) => b.rssBytes - a.rssBytes || b.cpuPercent - a.cpuPercent);
  return (
    <ShowMore items={sorted} count={FIRST}>
      {(first) => (
        <div className="resources-table">
          <Listing
            columns={['task', 'agent', 'running', 'memory', 'cpu']}
            numbers={['running', 'memory', 'cpu']}
            empty={text('ui.resources.idle')}
            rows={
              sorted.length === 0
                ? []
                : [
                    ...first.map(
                      ({
                        job,
                        repo,
                        number,
                        agent,
                        model,
                        started,
                        rssBytes,
                        cpuPercent,
                      }): [string, ...ReactNode[]] => [
                        job,
                        <TaskLink repo={repo} issue={number} pr={null} />,
                        [agent, model].filter((part) => part !== null).join(' · '),
                        durationText(Math.max(0, now - Date.parse(started))),
                        gib(rssBytes),
                        cpu(cpuPercent),
                      ],
                    ),
                    ['total', text('ui.resources.total'), '', '', gib(workers.rssBytes), cpu(workers.cpuPercent)],
                  ]
            }
          />
        </div>
      )}
    </ShowMore>
  );
};

const ResourcesOverview = ({
  resources,
  setup,
  past,
}: {
  resources: Resources;
  setup: SetupChecks | null;
  past: ReturnType<typeof useAnswer<ResourcesPast>>;
}): ReactNode => {
  const workers = resources.components.find((component): component is Workers => component.id === 'workers');
  const day = dataOf(past.answered);
  const read = useOnceTrue(past.answered !== null);
  const { chartHeight, ringSize } = overviewSizing(resources.components.length);
  return (
    <Stack gap="xs" className="resources-stack">
      <ResourceTiles resources={resources} setup={setup} />
      <div className="resources-overview">
        <Section title={text('ui.resources.section', { section: 'memory' })}>
          <MemoryRing resources={resources} size={ringSize} />
        </Section>
        <Section title={text('ui.resources.section', { section: 'day' })}>
          <Shown {...past}>{(loaded) => <MemoryDay day={loaded} height={chartHeight - NUMBERS_LINE} />}</Shown>
        </Section>
      </div>
      {/* The day's chart grows as it arrives and the compressor chart comes with it, so what stands below waits. */}
      {read && (
        <>
          <Section title={text('ui.resources.section', { section: 'components' })}>
            <Components resources={resources} />
          </Section>
          {day !== null && <GateSection day={day} height={chartHeight} />}
          {workers !== undefined && (
            <Section title={text('ui.resources.section', { section: 'workers' })} id="resources-workers">
              <WorkerJobs workers={workers} />
            </Section>
          )}
        </>
      )}
    </Stack>
  );
};

/**
 * Dense Health Resources overview from `cedarloom resources` and the disk check of `cedarloom doctor`: one compact row
 * of CedarLoom total, CPU and disk tiles above a memory ring gauge beside the 24-hour memory chart, then the component
 * breakdown sorted by memory use, followed by the compressor/free chart and active watcher workers.
 */
export const ResourcesView = ({ client }: { client: Api }): ReactNode => {
  const read = useAnswer(['resources'], () => client.GET('/api/resources'), REFRESH_MS);
  const past = useAnswer(['resources', 'past'], () => client.GET('/api/resources/past'), REFRESH_MS);
  const setup = useAnswer(['setup'], () => client.GET('/api/setup'));
  return (
    <Shown {...read}>
      {(resources) => <ResourcesOverview resources={resources} setup={dataOf(setup.answered)} past={past} />}
    </Shown>
  );
};
