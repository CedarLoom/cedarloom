import type { BenchRunSummary } from '@cedarloom/core';
import { Anchor, Button, Stack, Text } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { nameOfRun, ofText, setupNames } from './bench-format.ts';
import { Empty, Listing, type Pick } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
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

// The ticked runs side by side: the newer one, read against the older.
const useComparePick = (runs: readonly BenchRunSummary[]): Pick => {
  const navigate = useNavigate();
  return {
    name: (key) => {
      const run = runs.find((one) => one.run === key);
      return run === undefined || run.tries === 0 ? null : nameOfRun(run);
    },
    actions: (keys) => {
      // The list holds the newest first.
      const [newer, older] = keys;
      return (
        <Button
          size="compact-sm"
          variant={keys.length === 2 ? 'filled' : 'default'}
          aria-disabled={keys.length !== 2}
          {...(keys.length !== 2 && { 'data-disabled': true })}
          onClick={() => {
            if (keys.length === 2 && newer !== undefined && older !== undefined)
              void navigate({ to: '/bench/$run', params: { run: newer }, search: { vs: older } });
          }}
        >
          {text('ui.bench.compare.picked')}
        </Button>
      );
    },
  };
};

/** Every bench run, the newest first, each with a link to its page, the way to start one and to compare two. */
export const RunsList = ({ runs }: { runs: readonly BenchRunSummary[] }): ReactNode => {
  const pick = useComparePick(runs);
  return (
    <Section title={text('ui.bench.section', { section: 'runs' })} aside={runs.length > 0 && <StartLink />}>
      {runs.length === 0 ? (
        <Empty below={<StartLink />}>{text('ui.bench.empty')}</Empty>
      ) : (
        <ShowMore items={runs} count={15}>
          {(shown) => (
            <Listing
              dense
              columns={COLUMNS}
              pick={pick}
              numbers={['solved', 'tries', 'duration', 'tokens', 'cost']}
              rows={shown.map(rowOf)}
            />
          )}
        </ShowMore>
      )}
    </Section>
  );
};
