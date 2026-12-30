import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Button, Paper, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { measureOf, measureText, perSetup, settleTries, valueText } from './bench-format.ts';
import { text } from './message.ts';
import { costText, durationText } from './task-format.ts';

type Names = { show: BenchShow; nameOf: (setup: string) => string };
type Cell = { name: string; value: ReactNode; fact: string };

const unitOf = (show: BenchShow, measure: string) => measureOf(show, measure)?.unit ?? 'count';

// Why it advises that, from its numbers.
const whyText = ({ show, nameOf }: Names): string => {
  const { kind, setup, reason, measure, value, other } = show.advice;
  const unit = measure === null ? 'count' : unitOf(show, measure);
  const about = kind === 'close' && setup !== null ? 'today' : (reason ?? 'none');
  const compared =
    measure === null || other === null
      ? { measure: '', value: '', other: '', against: '' }
      : {
          measure: measureText(measure),
          value: valueText(value, unit),
          other: nameOf(other.setup),
          against: valueText(other.value, unit),
        };
  return text('ui.bench.advice.why', {
    part: `${kind}_${about}`,
    setup: setup === null ? '' : nameOf(setup),
    ...compared,
  });
};

// Which setup, for tickets of which risk where all tasks of the run are of one.
const headText = ({ show, nameOf }: Names): string => {
  const { kind, setup } = show.advice;
  const risks = [...new Set(show.tasks.map(({ risk }) => risk))];
  return text('ui.bench.advice', {
    kind: show.run.state === 'running' ? 'running' : kind,
    setup: setup === null ? '' : nameOf(setup),
    risk: (risks.length === 1 ? risks[0] : null) ?? 'none',
  });
};

const bodyText = (names: Names): string => {
  const { show } = names;
  if (show.run.state !== 'running') return whyText(names);
  const ended = show.setups.filter(({ state }) => state === 'ended').length;
  return text('ui.bench.answer.running', { ended, setups: show.setups.length });
};

const namedCells = ({ show, nameOf }: Names): Cell[] =>
  (['best', 'cheapest', 'fastest'] as const).map((as) => {
    const named = show.run.state === 'running' ? undefined : show.named.find((one) => one.as === as);
    return {
      name: text('ui.bench.named', { as }),
      value: named === undefined ? text('ui.tasks.none') : nameOf(named.setup),
      fact:
        named === undefined
          ? ''
          : text('ui.bench.named.by', {
              measure: measureText(named.measure),
              value: valueText(named.value, unitOf(show, named.measure)),
              clear: String(named.clear),
            }),
    };
  });

// Which tries would settle a run that concludes nothing, at what cost, and the way to set them up.
const settleCells = (show: BenchShow, settle: (tries: number) => void): Cell[] => {
  const more = measureOf(show, 'score')?.more ?? null;
  const tries = settleTries(show);
  return [
    {
      name: text('ui.bench.settle', { part: 'tries' }),
      value: tries === null ? text('ui.tasks.none') : text('ui.bench.settle.each', { tries: tries - perSetup(show) }),
      fact:
        more === null
          ? text('ui.bench.more', { part: 'unknown', tries: 0, cost: '', time: '' })
          : text('ui.bench.settle.all', { tries: more.tries }),
    },
    {
      name: text('ui.bench.settle', { part: 'cost' }),
      value: more === null ? text('ui.tasks.none') : costText(more.usd),
      fact: more === null ? '' : durationText(more.ms),
    },
    {
      name: text('ui.bench.settle', { part: 'nothing' }),
      value: tries !== null && (
        <Button size="compact-sm" variant="default" onClick={() => settle(tries)}>
          {text('ui.bench.settle.go', { tries })}
        </Button>
      ),
      fact: '',
    },
  ];
};

/**
 * The answer first: which setup to use for which risk and why, or that nothing can be concluded yet and which tries would
 * settle it. It keeps its size from a running run to an ended one, so nothing below moves.
 */
export const Answer = ({ show, nameOf, settle }: Names & { settle: (tries: number) => void }): ReactNode => {
  const running = show.run.state === 'running';
  const { kind } = show.advice;
  const cells = !running && kind === 'close' ? settleCells(show, settle) : namedCells({ show, nameOf });
  return (
    <Paper
      component="section"
      withBorder
      radius="md"
      p="md"
      className="bench-advice"
      data-kind={running ? 'running' : kind}
      aria-live="polite"
      aria-label={text('ui.bench.advice.label')}
    >
      <Title order={3} size="h4" className="bench-head">
        {headText({ show, nameOf })}
      </Title>
      <Text className="bench-why">{bodyText({ show, nameOf })}</Text>
      <dl className="bench-named">
        {cells.map((cell) => (
          <div key={cell.name}>
            <dt>{cell.name}</dt>
            <dd title={typeof cell.value === 'string' ? cell.value : undefined}>{cell.value}</dd>
            <dd>{cell.fact}</dd>
          </div>
        ))}
      </dl>
      {/* How far a run that still runs or stopped came; the line stays when the run ends, so nothing below moves. */}
      <Text size="sm" c="dimmed" className="bench-reached">
        {show.run.state !== 'done' &&
          text('ui.bench.reached', {
            state: show.run.planned === null ? `${show.run.state}_open` : show.run.state,
            tries: show.run.tries,
            planned: show.run.planned ?? 0,
          })}
      </Text>
    </Paper>
  );
};
