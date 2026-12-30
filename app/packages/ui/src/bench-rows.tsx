import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Button, Group, NativeSelect, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { measureOf, measureText, perSetup, rangeText, valueText } from './bench-format.ts';
import { text } from './message.ts';
import { Section } from './section.tsx';

type Setup = BenchShow['setups'][number];
type Props = {
  show: BenchShow;
  nameOf: (setup: string) => string;
  opened: string | undefined;
  open: (setup: string) => void;
};

const COLUMNS = ['score', 'usdPerSolved', 'time', 'tokensPerSolved'] as const;
type Order = (typeof COLUMNS)[number] | 'run';
const ORDERS: readonly Order[] = [...COLUMNS, 'run'];
// From how many setups on the result has a chart, an order and filters.
export const MANY = 7;

const foundOf = (show: BenchShow, key: string, setup: string) =>
  measureOf(show, key)?.setups.find((one) => one.setup === setup);

// The order asked for; a setup without the value comes last.
const ordered = (show: BenchShow, setups: readonly Setup[], order: Order): readonly Setup[] => {
  if (order === 'run') return setups;
  const worst = order === 'score' ? -1 : Number.MAX_VALUE;
  const at = ({ setup }: Setup): number => foundOf(show, order, setup)?.value ?? worst;
  return setups.toSorted((a, b) => (order === 'score' ? at(b) - at(a) : at(a) - at(b)));
};

// What a setup is marked with, and how far it is while the run goes on.
const notesOf = (show: BenchShow, setup: Setup): string => {
  const running = show.run.state === 'running';
  const named = (as: string): boolean =>
    !running && show.named.some((one) => one.as === as && one.setup === setup.setup);
  return [
    setup.today ? text('ui.bench.mark', { mark: 'today' }) : '',
    !running && show.advice.reason !== null && show.advice.setup === setup.setup
      ? text('ui.bench.mark', { mark: 'recommended' })
      : '',
    named('best') ? text('ui.bench.mark', { mark: 'best' }) : '',
    running && setup.state !== 'ended'
      ? text('ui.bench.row.state', {
          state: setup.state,
          tried: setup.tries + 1,
          tries: perSetup(show) * show.tasks.length,
        })
      : '',
  ]
    .filter(Boolean)
    .join(', ');
};

const Bar = ({ low, high }: { low: number | null; high: number | null }): ReactNode => (
  <span className="bench-bar" aria-hidden>
    {low !== null && high !== null && <i style={{ left: `${low * 100}%`, width: `${(high - low) * 100}%` }} />}
  </span>
);

const unitOf = (show: BenchShow, column: string) => measureOf(show, column)?.unit ?? 'count';

// A value with its likely range, and under the score the range as a bar; each line stays before the value is known.
const Value = ({ show, setup, column }: { show: BenchShow; setup: string; column: string }): ReactNode => {
  const found = foundOf(show, column, setup);
  const unit = unitOf(show, column);
  return (
    <div role="cell" data-label={measureText(column)}>
      <span>{valueText(found?.value ?? null, unit)}</span>
      <small>{found === undefined ? '' : rangeText(found, unit)}</small>
      {column === 'score' && <Bar low={found?.low ?? null} high={found?.high ?? null} />}
    </div>
  );
};

type Filter = { agent: string; effort: string };

const every = (part: string) => ({ value: '', label: text('ui.bench.row.every', { part }) });

const Controls = ({
  setups,
  order,
  sort,
  filter,
  set,
  running,
  shown,
}: {
  setups: readonly Setup[];
  order: Order;
  sort: (order: Order) => void;
  filter: Filter;
  set: (filter: Filter) => void;
  running: boolean;
  shown: number;
}): ReactNode => {
  const agents = [...new Set(setups.map(({ configuration }) => configuration.agent))];
  const efforts = [...new Set(setups.flatMap(({ configuration }) => configuration.effort ?? []))];
  return (
    <Group gap="xs">
      <NativeSelect
        aria-label={text('ui.bench.row.order')}
        value={order}
        disabled={running}
        data={ORDERS.map((value) => ({
          value,
          label: value === 'run' ? text('ui.bench.row.by-run') : measureText(value),
        }))}
        onChange={({ currentTarget: { value } }) => sort(ORDERS.find((one) => one === value) ?? 'run')}
      />
      <NativeSelect
        aria-label={text('ui.bench.row.filter', { part: 'agent' })}
        value={filter.agent}
        data={[every('agent'), ...agents]}
        onChange={({ currentTarget: { value } }) => set({ ...filter, agent: value })}
      />
      <NativeSelect
        aria-label={text('ui.bench.row.filter', { part: 'effort' })}
        value={filter.effort}
        data={[every('effort'), ...efforts]}
        onChange={({ currentTarget: { value } }) => set({ ...filter, effort: value })}
      />
      <Text size="sm" aria-live="polite">
        {text('ui.bench.row.shown', { shown, all: setups.length })}
      </Text>
    </Group>
  );
};

type Row = Props & { setup: Setup; many: boolean; rank: number | null };

const SetupRow = ({ show, nameOf, opened, open, setup, many, rank }: Row): ReactNode => {
  const name = nameOf(setup.setup);
  const notes = notesOf(show, setup);
  return (
    <div role="row">
      {many && (
        <span role="cell" className="bench-rank">
          {rank}
        </span>
      )}
      <div role="rowheader">
        <button
          type="button"
          className="bench-name"
          title={name}
          aria-expanded={opened === setup.setup}
          onClick={() => open(setup.setup)}
        >
          {name}
        </button>
        <small title={notes}>{notes}</small>
      </div>
      {COLUMNS.map((column) => (
        <Value key={column} show={show} setup={setup.setup} column={column} />
      ))}
    </div>
  );
};

// The one line the clearly worse setups are folded into.
const Fold = ({
  worse,
  nameOf,
  unfolded,
  toggle,
}: {
  worse: readonly Setup[];
  nameOf: Props['nameOf'];
  unfolded: boolean;
  toggle: () => void;
}): ReactNode => (
  <Group gap="xs" mih="2.5rem">
    {worse.length > 0 && (
      <>
        <Text size="sm" className="bench-fold">
          {text('ui.bench.row.worse', { count: worse.length })}
          {!unfolded && ` ${worse.map(({ setup }) => nameOf(setup)).join('; ')}`}
        </Text>
        <Button size="compact-sm" variant="default" aria-expanded={unfolded} onClick={toggle}>
          {text('ui.bench.row.fold', { open: String(unfolded) })}
        </Button>
      </>
    )}
  </Group>
);

// The setups a filter keeps, in the order asked for, and those of them that fold away: never the one used today.
const useRows = (show: BenchShow) => {
  const running = show.run.state === 'running';
  const many = show.setups.length >= MANY;
  const [live] = useState(running);
  const [picked, sort] = useState<Order>(live || !many ? 'run' : 'score');
  const [filter, set] = useState<Filter>({ agent: '', effort: '' });
  const [unfolded, unfold] = useState(live);
  const order = running ? 'run' : picked;
  const fits = show.setups.filter(
    ({ configuration: { agent, effort } }) =>
      (filter.agent === '' || agent === filter.agent) && (filter.effort === '' || effort === filter.effort),
  );
  const worse = !running && many ? fits.filter((setup) => setup.worse && !setup.today) : [];
  const rows = ordered(show, unfolded ? fits : fits.filter((setup) => !worse.includes(setup)), order);
  return { running, many, order, sort, filter, set, unfolded, unfold, shown: fits.length, worse, rows };
};

/**
 * The setups with their numbers, a name opening its tries; from seven on ranked, with an order and filters, and the clearly
 * worse ones folded into one line. A page opened on a running run keeps the run's order until one asks for another.
 */
export const SetupRows = (props: Props): ReactNode => {
  const { show, nameOf } = props;
  const { running, many, order, sort, filter, set, unfolded, unfold, shown, worse, rows } = useRows(show);
  const ranks = ordered(show, show.setups, 'score').map(({ setup }) => setup);
  const rankOf = ({ setup }: Setup): number | null =>
    running || (foundOf(show, 'score', setup)?.value ?? null) === null ? null : ranks.indexOf(setup) + 1;
  const title = text('ui.bench.row.title', { many: String(many) });
  return (
    <Section title={title}>
      {many && <Controls {...{ setups: show.setups, order, sort, filter, set, running, shown }} />}
      <div className="bench-rows" role="table" aria-label={title} data-ranked={many}>
        <div role="row" className="bench-rows-head">
          {many && <span role="columnheader">{text('ui.bench.row.rank')}</span>}
          <span role="columnheader">{text('ui.column', { column: 'setup' })}</span>
          {COLUMNS.map((column) => (
            <span role="columnheader" key={column}>
              {measureText(column)}
            </span>
          ))}
        </div>
        {rows.map((setup) => (
          <SetupRow key={setup.setup} {...props} setup={setup} many={many} rank={rankOf(setup)} />
        ))}
      </div>
      {many && <Fold worse={worse} nameOf={nameOf} unfolded={unfolded} toggle={() => unfold(!unfolded)} />}
      <Text size="sm" c="dimmed">
        {text('ui.bench.row.note')}
      </Text>
    </Section>
  );
};
