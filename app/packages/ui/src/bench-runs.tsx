import type { BenchRunSummary } from '@cedarloom/core';
import { Anchor, Button, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { ofText, setupNames } from './bench-format.ts';
import { Empty, Listing } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { ShowAll } from './show-all.tsx';
import { costText, durationText, timeText, tokensText } from './task-format.ts';

/** Whether a run still runs, ended as planned or stopped before that. */
export const RunState = ({ state }: { state: BenchRunSummary['state'] }): ReactNode => (
  <StatusBadge kind="benchRun" status={state}>
    {text('ui.bench.state', { state })}
  </StatusBadge>
);

const COLUMNS = ['started', 'bench', 'state', 'setups', 'solved', 'tries', 'duration', 'tokens', 'cost'] as const;

const rowOf = (run: BenchRunSummary): [string, ...ReactNode[]] => {
  const nameOf = setupNames(run.setups);
  return [
    run.run,
    <Anchor inherit renderRoot={(props) => <Link to="/bench/$run" params={{ run: run.run }} {...props} />}>
      {timeText(run.started)}
    </Anchor>,
    run.suite,
    <RunState state={run.state} />,
    <Stack gap={0}>
      {run.setups.map(({ setup }) => (
        <Text key={setup} span inherit>
          {nameOf(setup)}
        </Text>
      ))}
    </Stack>,
    ofText(run.solved, run.tries),
    ofText(run.tries, run.planned),
    durationText(run.ms),
    tokensText(run.tokens),
    costText(run.usd),
  ];
};

const StartLink = (): ReactNode => (
  <Button size="xs" renderRoot={(props) => <Link to="/bench/start" {...props} />}>
    {text('ui.bench.start')}
  </Button>
);

/** Every bench run, the newest first, each with a link to its page, and the way to start one. */
export const RunsList = ({ runs }: { runs: readonly BenchRunSummary[] }): ReactNode => (
  <Section title={text('ui.bench.section', { section: 'runs' })} aside={runs.length > 0 && <StartLink />}>
    {runs.length === 0 ? (
      <Empty below={<StartLink />}>{text('ui.bench.empty')}</Empty>
    ) : (
      <ShowAll items={runs} count={15}>
        {(shown) => (
          <Listing
            columns={COLUMNS}
            numbers={['solved', 'tries', 'duration', 'tokens', 'cost']}
            rows={shown.map(rowOf)}
            cards
          />
        )}
      </ShowAll>
    )}
  </Section>
);
