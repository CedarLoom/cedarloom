import './machine-chip.css';
import type { Resources, WatcherRuns } from '@cedarloom/core';
import { VisuallyHidden } from '@mantine/core';
import { Fragment, type ReactNode } from 'react';
import type { Api } from './api.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { numberText, percentText } from './task-format.ts';
import { type Tone, TopChip } from './top-chip.tsx';

const REFRESH_MS = 60_000;
const GIB = 2 ** 30;
const RADIUS = 6;
const AROUND = 2 * Math.PI * RADIUS;

type Gate = NonNullable<Resources['gates']>[number];

const GATE_TONE: Record<Gate['state'], Tone> = { ok: 'ok', hold: 'warn', hard: 'bad' };
// The parts of CedarLoom the card names, by their component.
const PARTS = ['workers', 'watcher', 'sandbox'] as const;

const gib = (bytes: number): string => text('ui.resources.gib', { amount: numberText(bytes / GIB) });
const share = (percent: number): number => Math.min(1, Math.max(0, percent / 100));

const percentWidth = (percent: number): string => `${String(share(percent) * 100)}%`;

// The ring fills clockwise from the top with the use, in the chip's own color.
const Ring = ({ percent }: { percent: number }): ReactNode => (
  <svg width={16} height={16} viewBox="0 0 16 16" fill="none" strokeWidth={3} aria-hidden>
    <circle cx={8} cy={8} r={RADIUS} stroke="currentcolor" opacity={0.25} />
    <circle
      cx={8}
      cy={8}
      r={RADIUS}
      stroke="currentcolor"
      strokeDasharray={`${String(share(percent) * AROUND)} ${String(AROUND)}`}
      transform="rotate(-90 8 8)"
    />
  </svg>
);

/** A row of the card: what it names, how full its bar is, and its value. */
interface Row {
  name: string;
  percent: number;
  tone: Tone;
  value: string;
}

const gateValue = ({ id, percent }: Gate, { cores, ...machine }: Resources['machine']): string => {
  if (id === 'cpu') return text('ui.resources.cores', { used: numberText((percent / 100) * cores), cores });
  if (id === 'disk') return text('ui.resources.disk-free', { amount: gib(machine.diskFreeBytes) });
  return text('ui.resources.of', { used: numberText(machine.usedBytes / GIB), total: gib(machine.totalBytes) });
};

// What the card says about the leading resource's limit.
const limitKey = ({ state, by }: Gate): string => {
  if (state === 'hard') return 'hard';
  if (state === 'hold') return by === 'use' ? 'hold' : by;
  if (by === 'compressor') return 'compressed';
  return by === 'alone' ? 'alone' : 'ok';
};

const gateRow = (gate: Gate, machine: Resources['machine']): Row => ({
  name: text('ui.machine.gate', { id: gate.id }),
  percent: gate.percent,
  tone: GATE_TONE[gate.state],
  value: gateValue(gate, machine),
});

// What a part of CedarLoom uses: its memory as the bar, and its cores beside it.
const partRows = ({ components, machine }: Resources): Row[] =>
  PARTS.flatMap((id) => {
    const part = components.find((component) => component.id === id);
    if (part === undefined) return [];
    const cores = numberText(part.cpuPercent / 100);
    return [
      {
        name: text('ui.resources.component', { id }),
        percent: (part.rssBytes / machine.totalBytes) * 100,
        tone: 'neutral' as const,
        value: text('ui.machine.use', { memory: gib(part.rssBytes), cores }),
      },
    ];
  });

// How many tasks run, and why new ones wait or how many more fit, as the last start check found it.
const notes = (runs: WatcherRuns | null): string[] => {
  // A stopped watcher keeps the counts of its last poll.
  const host = runs?.running === true ? runs.scopes.find(({ name }) => name === 'host') : undefined;
  if (host === undefined) return [];
  const { workers, room } = host;
  const running = text('ui.top.now', { workers, waiting: 0 });
  if (room == null) return [running];
  const more = room.limit - workers;
  return [running, more > 0 ? text('ui.machine.room', { more }) : text('ui.top.why', { limitedBy: room.limitedBy })];
};

const Rows = ({ title, rows }: { title: string; rows: readonly Row[] }): ReactNode => (
  <>
    <span className="machine-title">{title}</span>
    {rows.map(({ name, percent, tone, value }) => (
      <Fragment key={name}>
        <span>{name}</span>
        <div className="machine-bar">
          <div className="machine-fill" data-tone={tone} style={{ width: percentWidth(percent) }} />
        </div>
        <span className="machine-value">{value}</span>
      </Fragment>
    ))}
  </>
);

// The order of the card, which stays while another resource takes the lead.
const ORDER = ['cpu', 'memory', 'disk'] as const;

/**
 * How busy this computer is: a ring, a name and a percent of the resource nearest to the limit from which the watcher holds
 * new starts, amber once it holds them and red once it also pauses follow-ups. Its tooltip shows all three, what
 * CedarLoom uses and why new work waits; a click opens Health, Resources.
 */
export const MachineChip = ({ client }: { client: Api }): ReactNode => {
  const read = dataOf(useAnswer(['resources'], () => client.GET('/api/resources'), REFRESH_MS).answered);
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const gates = read?.gates ?? [];
  const [tight] = gates;
  if (read === null || tight === undefined) return <span className="top-machine" aria-hidden />;
  const label = `${text('ui.machine.gate', { id: tight.id })} ${percentText(tight.percent / 100)}`;
  const limit = text('ui.machine.limit', { state: limitKey(tight), limit: percentText(tight.limit / 100) });
  const uses = ORDER.flatMap((id) => gates.filter((gate) => gate.id === id)).map((gate) => gateRow(gate, read.machine));
  const parts = partRows(read);
  const lines = [limit, ...notes(runs)];
  return (
    <TopChip
      tone={GATE_TONE[tight.state]}
      mark={<Ring percent={tight.percent} />}
      label={label}
      tip={
        <div className="machine-rows">
          <Rows title={text('ui.machine.title')} rows={uses} />
          <Rows title={text('ui.machine.uses')} rows={parts} />
          {lines.map((line) => (
            <span key={line} className="machine-note">
              {line}
            </span>
          ))}
        </div>
      }
      tipWidth={400}
      position="bottom-end"
      tipClass="machine-card"
      link={{ to: '/health', search: { tab: 'resources' } }}
      className="top-machine"
    >
      <VisuallyHidden>
        {[...[...uses, ...parts].map(({ name, value }) => `${name}: ${value}`), ...lines].join('. ')}
      </VisuallyHidden>
    </TopChip>
  );
};
