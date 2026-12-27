import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Paper, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { measureText, valueText } from './bench-format.ts';
import { text } from './message.ts';

type Names = { show: BenchShow; nameOf: (setup: string) => string };
const unitOf = ({ parts }: BenchShow, measure: string) =>
  parts[0]?.measures.find(({ key }) => key === measure)?.unit ?? 'count';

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

/** The best setup of a run, and the cheapest and the fastest that are as good, each in its place before it is known. */
export const NamedSetups = ({ show, nameOf }: Names): ReactNode => (
  <dl className="bench-named">
    {(['best', 'cheapest', 'fastest'] as const).map((as) => {
      const named = show.named.find((one) => one.as === as);
      const setup = named === undefined ? text('ui.tasks.none') : nameOf(named.setup);
      return (
        <div key={as}>
          <dt>{text('ui.bench.named', { as })}</dt>
          <dd title={setup}>{setup}</dd>
          <dd>
            {named !== undefined &&
              text('ui.bench.named.by', {
                measure: measureText(named.measure),
                value: valueText(named.value, unitOf(show, named.measure)),
                clear: String(named.clear),
              })}
          </dd>
        </div>
      );
    })}
  </dl>
);

/** What the numbers of a run advise, in one box: the setup to use, or to keep what you have, and why. */
export const AdviceBox = ({ show, nameOf }: Names): ReactNode => {
  const { kind, setup } = show.advice;
  return (
    <Paper
      component="section"
      withBorder
      radius="md"
      p="md"
      className="bench-advice"
      data-kind={kind}
      aria-label={text('ui.bench.advice.label')}
    >
      <Title order={3} size="h4">
        {text('ui.bench.advice', { kind, setup: setup === null ? '' : nameOf(setup) })}
      </Title>
      <Text>{whyText({ show, nameOf })}</Text>
      {/* How far a run that still runs or stopped came; the line stays when the run ends, so nothing below moves. */}
      <Text size="sm" c="dimmed" mih="1.5rem">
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
