import './bench.css';
import type { BenchRunSummary, BenchShow } from '@cedarloom/core';
import { Button, Group, Stack, Title } from '@mantine/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { RunActions } from './bench-actions.tsx';
import { AdviceBox, NamedSetups } from './bench-advice.tsx';
import { SetupChart } from './bench-chart.tsx';
import { Facts, Path } from './bench-facts.tsx';
import { EVERY_MS, nameOfRun, ofText, setupNames } from './bench-format.ts';
import { RunState } from './bench-runs.tsx';
import { MeasureTable, SetupMarks } from './bench-table.tsx';
import { SetupList, TaskGrid, TriesList } from './bench-tries.tsx';
import { UseForBuilds } from './bench-use.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { costText, durationText, timeText } from './task-format.ts';
import type { BenchRunSearch } from './view-search.ts';
import { ViewTabs } from './view-tabs.tsx';

const factsOf = (run: BenchRunSummary): { name: string; value: string }[] => [
  { name: text('ui.bench.fact', { fact: 'start' }), value: timeText(run.started) },
  {
    name: text('ui.bench.fact', { fact: 'end' }),
    value: run.ended === null ? text('ui.tasks.none') : timeText(run.ended),
  },
  { name: text('ui.bench.fact', { fact: 'duration' }), value: durationText(run.ms) },
  { name: text('ui.bench.fact', { fact: 'cost' }), value: costText(run.usd) },
  { name: text('ui.bench.fact', { fact: 'tasks' }), value: String(run.tasks) },
  { name: text('ui.bench.fact', { fact: 'tries' }), value: ofText(run.tries, run.planned) },
];

// The result of a run: its facts, what they advise and the table that shows how clear each measure is.
const Result = ({ show }: { show: BenchShow }): ReactNode => {
  const nameOf = setupNames(show.setups);
  const setups = new Map(show.setups.map((setup) => [setup.setup, setup]));
  return (
    <Stack gap="lg">
      <Facts facts={factsOf(show.run)} />
      <AdviceBox show={show} nameOf={nameOf} />
      <NamedSetups show={show} nameOf={nameOf} />
      <MeasureTable
        title={text('ui.bench.section', { section: 'setups' })}
        part={show.parts[0]}
        setups={[...setups.keys()]}
        nameOf={nameOf}
        marks={(key) => {
          const setup = setups.get(key);
          return setup !== undefined && <SetupMarks setup={setup} advice={show.advice} />;
        }}
      />
    </Stack>
  );
};

// Leads to the comparison of runs and files with this run picked, once it has something to compare.
const CompareLink = ({ run: { run, state, tries } }: { run: BenchRunSummary }): ReactNode => {
  const label = text('ui.bench.with');
  if (state === 'running' || tries === 0)
    return (
      <Button size="xs" variant="default" disabled>
        {label}
      </Button>
    );
  return (
    <Button size="xs" variant="default" renderRoot={(props) => <Link to="/bench" search={{ with: run }} {...props} />}>
      {label}
    </Button>
  );
};

// The chart, then the tasks, the tries and the setups of the run.
const Details = ({
  show,
  search,
  choose,
}: {
  show: BenchShow;
  search: BenchRunSearch;
  choose: (next: BenchRunSearch) => void;
}): ReactNode => {
  const nameOf = setupNames(show.setups);
  return (
    <>
      <SetupChart show={show} nameOf={nameOf} axis={search.x} choose={(x) => choose({ x })} />
      <ViewTabs
        tabs={['tasks', 'tries', 'setup']}
        tab={search.tab}
        name={(tab) => text('ui.bench.tab', { tab })}
        panels={{
          tasks: <TaskGrid show={show} nameOf={nameOf} />,
          tries: <TriesList show={show} nameOf={nameOf} task={search.task} setup={search.setup} />,
          setup: <SetupList show={show} />,
        }}
      />
    </>
  );
};

/**
 * One bench run, from `cedarloom bench show <run> --json`, read again while the page shows: what it advises and how clear that is, then
 * its chart, tasks, tries and setups.
 */
export const BenchRunPage = ({ client, run }: { client: Api; run: string }): ReactNode => {
  const search = useSearch({ from: '/bench/$run' });
  const navigate = useNavigate({ from: '/bench/$run' });
  const choose = (next: BenchRunSearch): void =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true });
  return (
    <Load
      queryKey={['bench', 'run', run]}
      request={() => client.GET('/api/bench/runs/{run}', { params: { path: { run } } })}
      every={EVERY_MS}
    >
      {(show) => (
        <Stack gap="lg">
          <Path here={nameOfRun(show.run)} />
          <Group justify="space-between" align="flex-start">
            <Group gap="sm">
              <Title order={2}>{nameOfRun(show.run)}</Title>
              <RunState state={show.run.state} />
            </Group>
            <Group gap="xs" align="flex-start">
              <CompareLink run={show.run} />
              <UseForBuilds client={client} run={show.run} />
              <RunActions client={client} run={show.run} />
            </Group>
          </Group>
          <Result show={show} />
          <Details show={show} search={search} choose={choose} />
        </Stack>
      )}
    </Load>
  );
};
