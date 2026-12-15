import './resources.css';
import './segment-bar.css';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ChartFrame, type Place } from './chart-frame.tsx';
import { chartColor } from './chart-color.ts';
import { Empty, Listing } from './listing.tsx';
import { Load, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { ticks } from './chart-ticks.ts';
import type { components } from './openapi.d.ts';
import { byComponent, type DayPoint, memoryBar, memoryDay, type Part } from './resources-measures.ts';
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

// Each run's stacked parts and the machine's used memory as a line above them.
const DayMarks = ({ place, runs }: { place: Place; runs: DayPoint[][] }): ReactNode =>
  runs.map((run) => (
    <g key={run[0]?.at}>
      {STACK.map((part, index) => (
        <path key={part} d={band(place, run, index)} fill={FILL[part]} />
      ))}
      <path
        d={run
          .map(({ x, used }, at) => `${at === 0 ? 'M' : 'L'}${String(place.xOf(x))},${String(place.yOf(used / GIB))}`)
          .join('')}
        fill="none"
        stroke="var(--cl-ink)"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {/* A reading alone between gaps draws no line or area: a dot shows it. */}
      {run.length === 1 &&
        run.map(({ at, x, used }) => (
          <circle key={at} cx={place.xOf(x)} cy={place.yOf(used / GIB)} r={3} fill="var(--cl-ink)" />
        ))}
    </g>
  ));

// Round ticks up to the machine's memory, which is the top; a round tick near it would crowd its label.
const ramTicks = (ram: number): number[] => [...ticks(ram).filter((tick) => tick <= ram * 0.85), ram];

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
  const name = (part: (typeof STACK)[number] | 'used'): string =>
    part === 'used' ? text('ui.resources.used') : text('ui.resources.part', { part });
  const parts = memoryBar(day).filter(({ part }) => part !== 'others' && part !== 'free');
  const now = [
    ...parts.map(({ part, bytes }) => `${text('ui.resources.part', { part })} ${gib(bytes)}`),
    `${name('used')} ${gib(machine.usedBytes)}`,
  ];
  return (
    <ChartFrame
      label={[text('ui.resources.section', { section: 'day' }), ...now].join('; ')}
      legend={[
        ...STACK.map((part) => ({ name: name(part), color: FILL[part] })),
        { name: name('used'), color: '', swatch: <UsedSwatch /> },
      ]}
      x={{ ticks: [0, 6, 12, 18, 24], text: (x) => text('ui.usage.ago', { hours: 24 - x }) }}
      y={{
        ticks: ramTicks(machine.totalBytes / GIB),
        text: (amount) => text('ui.resources.gib', { amount: numberText(amount) }),
      }}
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
      marks={(place) => <DayMarks place={place} runs={runs} />}
    />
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
            <Section title={text('ui.resources.section', { section: 'day' })}>
              <Load
                queryKey={['resources', 'past']}
                request={() => client.GET('/api/resources/past')}
                every={REFRESH_MS}
              >
                {(day) => <MemoryDay day={day} />}
              </Load>
            </Section>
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
