import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { measureOf, valueText } from './bench-format.ts';
import { text } from './message.ts';
import { Section } from './section.tsx';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

type Setup = BenchShow['setups'][number];

// The models run at two efforts or more, plain: with nothing else different.
const rowsOf = (setups: readonly Setup[]) => {
  const plain = setups.filter(
    ({ configuration: c }) =>
      c.effort !== undefined &&
      c.variant === 'full' &&
      [c.flow, c.review, c.tokenCap, c.settings, c.version].every((one) => one === undefined),
  );
  const models = Map.groupBy(plain, ({ configuration: c }) => `${c.agent} ${c.model}`);
  return [...models].filter(([, own]) => own.length > 1);
};

type Value = (key: string, setup: Setup) => number | null;

// A model at each effort, then whether more paid off.
const Row = ({
  model,
  own,
  show,
  value,
}: {
  model: string;
  own: readonly Setup[];
  show: BenchShow;
  value: Value;
}): ReactNode => {
  const running = show.run.state === 'running';
  const upTo = show.efforts.find((one) => `${one.agent} ${one.model}` === model)?.upTo;
  const known = upTo === undefined ? 'open' : 'upto';
  return (
    <div role="row">
      <strong role="rowheader">{model}</strong>
      {EFFORTS.map((effort) => {
        const setup = own.find(({ configuration }) => configuration.effort === effort);
        return (
          <div role="cell" key={effort} data-label={effort} data-enough={!running && upTo === effort}>
            {setup !== undefined && (
              <>
                <b>{valueText(value('score', setup), 'score')}</b>
                <span>{valueText(value('usdPerSolved', setup), 'usd')}</span>
              </>
            )}
          </div>
        );
      })}
      <p role="cell">{text('ui.bench.effort.verdict', { verdict: running ? 'running' : known, effort: upTo ?? '' })}</p>
    </div>
  );
};

/** Did more effort pay off: each model's score and cost at each effort, and past which one more did not. */
export const Effort = ({ show }: { show: BenchShow }): ReactNode => {
  const rows = rowsOf(show.setups);
  if (rows.length === 0) return null;
  const value: Value = (key, { setup }) =>
    measureOf(show, key)?.setups.find((one) => one.setup === setup)?.value ?? null;
  return (
    <Section title={text('ui.bench.effort')}>
      <Text size="sm" c="dimmed">
        {text('ui.bench.effort.about')}
      </Text>
      <div className="bench-efforts" role="table" aria-label={text('ui.bench.effort')}>
        <div role="row">
          <span role="columnheader">{text('ui.column', { column: 'model' })}</span>
          {EFFORTS.map((effort) => (
            <span role="columnheader" key={effort}>
              {effort}
            </span>
          ))}
          <span role="columnheader">{text('ui.bench.effort.paid')}</span>
        </div>
        {rows.map(([model, own]) => (
          <Row key={model} model={model} own={own} show={show} value={value} />
        ))}
      </div>
    </Section>
  );
};
