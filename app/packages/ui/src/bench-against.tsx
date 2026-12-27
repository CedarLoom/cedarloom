import './bench.css';
import type { BenchRunSummary, BenchShow } from '@cedarloom/core';
import { Anchor, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type Measure, nameOfRun, setupText, valueText } from './bench-format.ts';
import { Choice } from './choice.tsx';
import { Listing } from './listing.tsx';
import { dataOf, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';

// The same setup in the other run, by its key, else by its name, as the key also names the model an alias ran.
const sameSetup = (other: BenchShow, show: BenchShow, setup: string): string | undefined => {
  const own = show.setups.find((one) => one.setup === setup);
  if (own === undefined) return undefined;
  const name = setupText(own.configuration);
  return (
    other.setups.find((one) => one.setup === setup) ?? other.setups.find((one) => setupText(one.configuration) === name)
  )?.setup;
};

/** The score of a task at a setup in the run read against; undefined while there is none. */
export const scoreBefore = (
  before: BenchShow | null,
  show: BenchShow,
  task: string,
  setup: string,
): number | null | undefined => {
  if (before === null) return undefined;
  const same = sameSetup(before, show, setup);
  return before.tasks.find((one) => one.task === task)?.cells.find((cell) => cell.setup === same)?.score;
};

// The same as shown is the same.
const wayOf = (value: number, was: number, better: Measure['better'], unit: Measure['unit']): string => {
  if (valueText(value, unit) === valueText(was, unit)) return 'same';
  return value > was === (better === 'high') ? 'better' : 'worse';
};

type Compared = {
  value: number | null;
  was: number | null | undefined;
  better: Measure['better'];
  unit: Measure['unit'];
};

/** Whether a value got better or worse than in the run read against, and by how much; null without one. */
export const deltaOf = ({ value, was, better, unit }: Compared): { way: string; said: string } | null => {
  if (value === null || was === null || was === undefined) return null;
  const by = value - was;
  const way = wayOf(value, was, better, unit);
  return { way, said: text('ui.bench.delta', { way, sign: by > 0 ? '+' : '−', by: valueText(Math.abs(by), unit) }) };
};

/** The line that says it; empty without one. */
export const Delta = (compared: Compared): ReactNode => {
  const delta = deltaOf(compared);
  return (
    <small className="bench-delta" data-way={delta?.way}>
      {delta?.said}
    </small>
  );
};

const AGAINST = [
  ['solved', 'solved'],
  ['score', 'score'],
  ['time', 'time'],
  ['per_solved', 'usdPerSolved'],
] as const;

const measureOf = (of: BenchShow, key: string) => of.parts[0]?.measures.find((one) => one.key === key);

// Each setup by what it solved, scored, took and cost, and how that differs from the run read against.
const AgainstTable = ({
  show,
  before,
  nameOf,
}: {
  show: BenchShow;
  before: BenchShow | null;
  nameOf: (setup: string) => string;
}): ReactNode => {
  return (
    <Listing
      columns={['setup', ...AGAINST.map(([column]) => column)]}
      numbers={AGAINST.map(([column]) => column)}
      rows={show.setups.map(({ setup }) => [
        setup,
        nameOf(setup),
        ...AGAINST.map(([column, key]) => {
          const measure = measureOf(show, key);
          if (measure === undefined) return '';
          const value = measure.setups.find((one) => one.setup === setup)?.value ?? null;
          const same = before === null ? undefined : sameSetup(before, show, setup);
          const was = before === null ? undefined : measureOf(before, key)?.setups.find((one) => one.setup === same);
          const added = before !== null && same === undefined;
          return (
            <span key={column} className="bench-against">
              <span>{valueText(value, measure.unit)}</span>
              {added ? (
                <small className="bench-delta">{text('ui.bench.delta', { way: 'new', sign: '', by: '' })}</small>
              ) : (
                <Delta value={value} was={was?.value} better={measure.better} unit={measure.unit} />
              )}
            </span>
          );
        }),
      ])}
    />
  );
};

/**
 * The run that `run` is read against: the one `picked`, else the next older ended one of its suite and project; null before
 * the runs are read or where there is none. `others` are those to pick from.
 */
export const useRunBefore = (client: Api, run: BenchRunSummary, picked: string | undefined) => {
  const list = useAnswer(['bench', 'runs'], () => client.GET('/api/bench/runs'));
  const others = (dataOf(list.answered)?.runs ?? []).filter((one) => one.run !== run.run && one.tries > 0);
  const id =
    others.find((one) => one.run === picked)?.run ??
    others.find((one) => one.suite === run.suite && one.repo === run.repo && one.started < run.started)?.run ??
    null;
  const read = useAnswer(
    ['bench', 'run', id],
    id === null ? null : () => client.GET('/api/bench/runs/{run}', { params: { path: { run: id } } }),
  );
  return { others, id, before: id === null ? null : dataOf(read.answered), failure: useFailureOf()(read.answered) };
};

/** The setups against the run before, or another one picked. */
export const Against = ({
  show,
  nameOf,
  against: { others, id, before, failure },
  choose,
}: {
  show: BenchShow;
  nameOf: (setup: string) => string;
  against: ReturnType<typeof useRunBefore>;
  choose: (run: string) => void;
}): ReactNode => (
  <Section
    title={text('ui.bench.section', { section: 'against' })}
    aside={
      <Choice
        name={text('ui.bench.against')}
        value={id ?? ''}
        values={id === null ? [''] : others.map((one) => one.run)}
        label={(run) => {
          const other = others.find((one) => one.run === run);
          return other === undefined ? text('ui.tasks.none') : nameOfRun(other);
        }}
        choose={choose}
        disabled={id === null}
      />
    }
  >
    <AgainstTable show={show} before={before} nameOf={nameOf} />
    <Text size="sm" c="dimmed" mih="1.5rem">
      {failure ?? text('ui.bench.against.note', { has: id === null ? 'no' : 'yes' })}
    </Text>
  </Section>
);

// Each task and setup whose score fell, with its first try.
const fallen = (show: BenchShow, before: BenchShow | null) =>
  show.tasks.flatMap(({ task, heading, cells }) =>
    cells.flatMap(({ setup, score, tries: [first] }) => {
      const was = scoreBefore(before, show, task, setup);
      if (score === null || was === null || was === undefined || first === undefined) return [];
      return wayOf(score, was, 'high', 'score') === 'worse'
        ? [{ task, name: heading ?? task, setup, score, was, first }]
        : [];
    }),
  );

/** The tasks and setups whose score fell from the run read against, each with a link to its try. */
export const Worse = ({
  show,
  before,
  nameOf,
}: {
  show: BenchShow;
  before: BenchShow | null;
  nameOf: (setup: string) => string;
}): ReactNode => {
  const fell = fallen(show, before);
  return (
    fell.length > 0 && (
      <Section title={text('ui.bench.section', { section: 'worse' })}>
        <Listing
          columns={['task', 'setup', 'score']}
          numbers={['score']}
          rows={fell.map(({ task, name, setup, score, was, first }) => [
            `${task} ${setup}`,
            <Anchor
              inherit
              renderRoot={(props) => (
                <Link
                  from="/bench/$run"
                  to="/bench/$run/$try"
                  params={{ run: show.run.run, try: String(first) }}
                  search={(prev) => prev}
                  resetScroll={false}
                  {...props}
                />
              )}
            >
              {name}
            </Anchor>,
            nameOf(setup),
            <span className="bench-against">
              <span>{valueText(score, 'score')}</span>
              <Delta value={score} was={was} better="high" unit="score" />
            </span>,
          ])}
        />
      </Section>
    )
  );
};
