import './resources.css';
import './segment-bar.css';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useId } from 'react';
import type { Api } from './api.ts';
import { ChartFrame, type Place } from './chart-frame.tsx';
import { chartColor } from './chart-color.ts';
import { Empty, Listing } from './listing.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { ticks } from './chart-ticks.ts';
import type { components } from './openapi.d.ts';
import {
  byComponent,
  type DayPoint,
  type GapSpan,
  gateDay,
  type GatePoint,
  historyGaps,
  memoryBar,
  memoryDay,
  type Part,
} from './resources-measures.ts';
import { Section } from './section.tsx';
import { durationText, numberText, percentText, timeText } from './task-format.ts';
import { TaskLink } from './task-link.tsx';
import { Tiles } from './tiles.tsx';
import { GAP_HOURS } from './usage-lines.tsx';
import { useNow } from './when.tsx';

type Resources = components['schemas']['Resources'];
type Component = Resources['components'][number];
type Workers = Extract<Component, { id: 'workers' }>;
type ResourcesPast = components['schemas']['ResourcesPast'];

// cedarloom resources reads the process table afresh on each request.
const REFRESH_MS = 60_000;

const gib = (bytes: number): string => text('ui.resources.gib', { amount: numberText(bytes / 2 ** 30) });
const cpu = (cpuPercent: number): string => percentText(cpuPercent / 100);

// Each component's and bar part's fill, the same in the bar and the tables: the rest of CedarLoom shares the app's color,
// the other apps are grey and the free memory hatched.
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

const ResourceTiles = ({ resources: { machine, total } }: { resources: Resources }): ReactNode => (
  <Tiles
    tiles={[
      {
        name: text('ui.resources.tile', { tile: 'cedarloom_memory' }),
        value: gib(total.rssBytes),
        detail: text('ui.resources.memory', {
          ram: percentText(total.rssBytes / machine.totalBytes),
          used: percentText(machine.usedBytes === 0 ? null : total.rssBytes / machine.usedBytes),
        }),
      },
      {
        name: text('ui.resources.tile', { tile: 'cedarloom_cpu' }),
        value: text('ui.resources.cores', { used: numberText(total.cpuPercent / 100), cores: machine.cores }),
      },
      {
        name: text('ui.resources.tile', { tile: 'machine_memory' }),
        value: text('ui.resources.of', { used: gib(machine.usedBytes), total: gib(machine.totalBytes) }),
        detail: [
          machine.pressure === null ? null : text('ui.resources.pressure', { pressure: machine.pressure }),
          machine.compressedBytes === null
            ? null
            : text('ui.resources.compressed', { amount: gib(machine.compressedBytes) }),
        ]
          .filter((part) => part !== null)
          .join(', '),
      },
      {
        name: text('ui.resources.tile', { tile: 'machine_load' }),
        value: numberText(machine.load),
        detail: text('ui.resources.on', { cores: machine.cores }),
      },
    ]}
  />
);

// The chart's stacked parts, bottom first, and the GiB of a point up to the top of its part at `index`.
const STACK = ['sandbox', 'workers', 'cedarloom'] as const;
const GIB = 2 ** 30;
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
 * CedarLoom's memory of the last 24 hours, stacked by part with the bar's colors, under the machine's used memory, on a
 * GiB axis up to the machine's memory; the chart's name holds the reading now, as the bar shows it.
 */
const MemoryDay = ({ day }: { day: ResourcesPast }): ReactNode => {
  const { at, machine, past } = day;
  const runs = memoryDay(past, Date.parse(at), GAP_HOURS);
  if (runs.length === 0) return <Empty>{text('ui.resources.no-past')}</Empty>;
  const { startedAt, gaps } = historyGaps(runs, GAP_HOURS);
  const ram = machine.totalBytes / GIB;
  const name = (part: (typeof STACK)[number] | 'used'): string =>
    part === 'used' ? text('ui.resources.used') : text('ui.resources.part', { part });
  const parts = memoryBar(day).filter(({ part }) => part !== 'others' && part !== 'free');
  const now = [
    ...parts.map(({ part, bytes }) => `${text('ui.resources.part', { part })} ${gib(bytes)}`),
    `${name('used')} ${gib(machine.usedBytes)}`,
  ];
  return (
    <Stack gap={4}>
      <ChartFrame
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
    holds === null || holds === undefined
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
    ...(freeRuns.length > 0 && machine.freeBytes !== undefined
      ? [`${gateName('free')} ${gib(machine.freeBytes)}`]
      : []),
    ...rules.map(({ name }) => name),
  ];
  return { series, rules, top, now };
};

/**
 * The VM compressor and free memory of the last 24 hours in GiB, each with its gate hold threshold as a dashed rule;
 * omitted when the readings carry neither figure.
 */
const GateSection = ({ day }: { day: ResourcesPast }): ReactNode => {
  const runs = gateDay(day.past, Date.parse(day.at), GAP_HOURS);
  if (runs.length === 0) return null;
  const { startedAt, gaps } = historyGaps(runs, GAP_HOURS);
  const { series, rules, top, now } = gateChart(day, runs);
  const yTicks = ticks(top);
  const topY = yTicks.at(-1) ?? top;
  return (
    <Section title={text('ui.resources.section', { section: 'gate' })}>
      <ChartFrame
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
          y: Math.max(point.compressed ?? 0, point.free ?? 0) / GIB,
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

// The 24-hour memory chart and, when its readings carry compressor or free memory, the gate chart under it.
const PastCharts = ({ client }: { client: Api }): ReactNode => {
  const past = useAnswer(['resources', 'past'], () => client.GET('/api/resources/past'), REFRESH_MS);
  const day = dataOf(past.answered);
  return (
    <>
      <Section title={text('ui.resources.section', { section: 'day' })}>
        <Shown {...past}>{(loaded) => <MemoryDay day={loaded} />}</Shown>
      </Section>
      {day !== null && <GateSection day={day} />}
    </>
  );
};

// The machine's memory as one bar, named in words for screen readers, with its legend below.
const MemoryBar = ({ resources }: { resources: Resources }): ReactNode => {
  const parts = memoryBar(resources);
  const named = parts.map(({ part, bytes }) => `${text('ui.resources.part', { part })} ${gib(bytes)}`);
  return (
    <Stack gap={4}>
      <div
        className="segment-bar"
        role="img"
        aria-label={text('ui.resources.bar', { total: gib(resources.machine.totalBytes), parts: named.join(', ') })}
      >
        {parts.map(({ part, width }) => (
          <span key={part} style={{ width: `${String(width)}%`, background: FILL[part] }} />
        ))}
      </div>
      <Group gap="md" component="ul" m={0} p={0} style={{ listStyle: 'none' }} aria-hidden>
        {parts.map(({ part }, index) => (
          <Group key={part} gap={6} component="li" wrap="nowrap">
            <Key part={part} />
            <Text size="sm">{named[index]}</Text>
          </Group>
        ))}
      </Group>
    </Stack>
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
            <div className="resources-share" style={{ width: `${String(share * 6)}rem` }} aria-hidden />
            <Text size="sm">{percentText(share)}</Text>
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
  );
};

const WorkerJobs = ({ workers }: { workers: Workers }): ReactNode => {
  const now = useNow();
  return (
    <Listing
      columns={['task', 'agent', 'running', 'memory', 'cpu']}
      numbers={['running', 'memory', 'cpu']}
      empty={text('ui.resources.idle')}
      rows={
        workers.children.length === 0
          ? []
          : [
              ...workers.children.map(
                ({ job, repo, number, agent, model, started, rssBytes, cpuPercent }): [string, ...ReactNode[]] => [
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
  );
};

/**
 * What CedarLoom uses on the machine, from `cedarloom resources`: tiles of its memory and CPU beside the machine's memory
 * and load, a bar of where the machine's memory goes, each component with its share of CedarLoom's memory, then each
 * worker the watcher started with its job.
 */
export const ResourcesView = ({ client }: { client: Api }): ReactNode => {
  const read = useAnswer(['resources'], () => client.GET('/api/resources'), REFRESH_MS);
  return (
    <Shown {...read}>
      {(resources) => {
        const workers = resources.components.find((component): component is Workers => component.id === 'workers');
        return (
          <Stack gap="xl">
            <ResourceTiles resources={resources} />
            <Section title={text('ui.resources.section', { section: 'bar' })}>
              <MemoryBar resources={resources} />
            </Section>
            <PastCharts client={client} />
            <Section title={text('ui.resources.section', { section: 'components' })}>
              <Components resources={resources} />
            </Section>
            {workers !== undefined && (
              <Section title={text('ui.resources.section', { section: 'workers' })} id="resources-workers">
                <WorkerJobs workers={workers} />
              </Section>
            )}
          </Stack>
        );
      }}
    </Shown>
  );
};
