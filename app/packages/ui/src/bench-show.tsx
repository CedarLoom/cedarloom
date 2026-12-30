import './bench.css';
import { BenchRunId, type BenchRunSummary, type BenchShow } from '@cedarloom/core';
import { Button, Group, Stack, Title } from '@mantine/core';
import { Link, Outlet, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { RunActions } from './bench-actions.tsx';
import { AdviceBox, NamedSetups } from './bench-advice.tsx';
import { Against, useRunBefore, Worse } from './bench-against.tsx';
import { SetupChart } from './bench-chart.tsx';
import { Facts, Path } from './bench-facts.tsx';
import { EVERY_MS, nameOfRun, ofText, setupNames } from './bench-format.ts';
import { RunState } from './bench-runs.tsx';
import { MeasureTable, SetupMarks } from './bench-table.tsx';
import { SetupList, TaskGrid, TriesList } from './bench-tries.tsx';
import { UseForBuilds } from './bench-use.tsx';
import { Empty } from './listing.tsx';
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

type AgainstRun = ReturnType<typeof useRunBefore>;

// The result of a run: what it advises in words, its setups against the run before, then each measure and its facts.
const Result = ({
  show,
  against,
  choose,
}: {
  show: BenchShow;
  against: AgainstRun;
  choose: (next: BenchRunSearch) => void;
}): ReactNode => {
  const nameOf = setupNames(show.setups);
  const setups = new Map(show.setups.map((setup) => [setup.setup, setup]));
  return (
    <Stack gap="lg">
      <AdviceBox show={show} nameOf={nameOf} />
      <Against show={show} nameOf={nameOf} against={against} choose={(vs) => choose({ vs })} />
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
      <Facts facts={factsOf(show.run)} />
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
  before,
  search,
  choose,
}: {
  show: BenchShow;
  before: BenchShow | null;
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
          tasks: (
            <Stack gap="lg">
              <TaskGrid show={show} nameOf={nameOf} before={before} />
              {/* Last, so nothing moves when the run before arrives. */}
              <Worse show={show} before={before} nameOf={nameOf} />
            </Stack>
          ),
          tries: <TriesList show={show} nameOf={nameOf} task={search.task} setup={search.setup} />,
          setup: <SetupList show={show} />,
        }}
      />
    </>
  );
};

// The page of a run that is read, with the try the address names in the side column.
const Run = ({ client, show }: { client: Api; show: BenchShow }): ReactNode => {
  const search = useSearch({ from: '/bench/$run' });
  const navigate = useNavigate({ from: '/bench/$run' });
  const choose = (next: BenchRunSearch): void =>
    void navigate({ to: '.', search: (prev) => ({ ...prev, ...next }), replace: true, resetScroll: false });
  const against = useRunBefore(client, show.run, search.vs);
  return (
    <Stack gap="lg">
      <Path here={nameOfRun(show.run)} />
      <Group justify="space-between" align="flex-start">
        <Group gap="sm">
          <Title order={2}>{nameOfRun(show.run)}</Title>
          <RunState state={show.run.state} />
        </Group>
        <Group gap="xs" align="flex-start" className="bench-run-actions">
          <CompareLink run={show.run} />
          <UseForBuilds client={client} run={show.run} />
          <RunActions client={client} run={show.run} />
        </Group>
      </Group>
      <Result show={show} against={against} choose={choose} />
      <Details show={show} before={against.before} search={search} choose={choose} />
      <Outlet />
    </Stack>
  );
};

/**
 * One bench run, from `cedarloom bench show <run> --json`, read again while the page shows: what it advises in words, its setups
 * against the run before, then its chart, tasks, tries and setups; a try opens in the side column.
 */
export const BenchRunPage = ({ client, run }: { client: Api; run: string }): ReactNode =>
  BenchRunId.safeParse(run).success ? (
    <Load
      queryKey={['bench', 'run', run]}
      request={() => client.GET('/api/bench/runs/{run}', { params: { path: { run } } })}
      every={EVERY_MS}
    >
      {(show) => <Run client={client} show={show} />}
    </Load>
  ) : (
    <Empty>{text('ui.bench.run-unknown')}</Empty>
  );
