import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Paper, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { measureText, valueText } from './bench-format.ts';
import { text } from './message.ts';

// Why it advises that, from its numbers.
const whyText = ({ advice, parts }: BenchShow, nameOf: (setup: string) => string): string => {
  const { kind, setup, reason, measure, value, other } = advice;
  const unit = parts[0]?.measures.find(({ key }) => key === measure)?.unit ?? 'count';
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

/** What the numbers of a run advise, in one box: the setup to use, or to keep what you have, and why. */
export const AdviceBox = ({ show, nameOf }: { show: BenchShow; nameOf: (setup: string) => string }): ReactNode => {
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
      <Text>{whyText(show, nameOf)}</Text>
      {/* The line stays when the run ends, so nothing below moves. */}
      <Text size="sm" c="dimmed" mih="1.25rem">
        {show.run.state === 'running' && text('ui.bench.advice.running')}
      </Text>
    </Paper>
  );
};
