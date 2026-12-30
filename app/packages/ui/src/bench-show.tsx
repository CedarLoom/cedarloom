import './bench.css';
import { BenchRunId, type BenchRunSummary, type BenchShow } from '@cedarloom/core';
import { Button, Group, Stack, Title } from '@mantine/core';
import { Link, Outlet, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { RunActions } from './bench-actions.tsx';
import { Answer } from './bench-advice.tsx';
import { Aside, useNextRun } from './bench-aside.tsx';
import { Against, useRunBefore, Worse } from './bench-against.tsx';
import { CostChart } from './bench-chart.tsx';
import { Effort } from './bench-effort.tsx';
import { Facts, Path } from './bench-facts.tsx';
import { EVERY_MS, nameOfRun, ofText, setupNames } from './bench-format.ts';
import { MANY, SetupRows } from './bench-rows.tsx';
import { RunState } from './bench-runs.tsx';
import { MeasureTable, SetupMarks } from './bench-table.tsx';
import { SetupList, TaskGrid, TriesList } from './bench-tries.tsx';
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

// The result of a run: the answer, then its setups, from seven on with the chart and what more effort bought; below what the
// runs before and each measure say, and its facts.
const Result = ({
  show,
  against,
  choose,
  opened,
}: {
  show: BenchShow;
  against: AgainstRun;
  choose: (next: BenchRunSearch) => void;
  opened: string | undefined;
}): ReactNode => {
  const nameOf = setupNames(show.setups);
  const setups = new Map(show.setups.map((setup) => [setup.setup, setup]));
  const next = useNextRun(show);
  const open = (setup: string): void => choose({ open: setup });
  return (
    <Stack gap="lg">
      <Answer show={show} nameOf={nameOf} settle={(tries) => next({ tries })} />
      {show.setups.length >= MANY && (
        <>
          <CostChart show={show} nameOf={nameOf} open={open} />
          <Effort show={show} />
        </>
      )}
      <SetupRows show={show} nameOf={nameOf} opened={opened} open={open} />
      <Against show={show} nameOf={nameOf} against={against} choose={(vs) => choose({ vs })} />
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

// The tasks, the tries and the setups of the run.
const Details = ({
  show,
  before,
  search,
}: {
  show: BenchShow;
  before: BenchShow | null;
  search: BenchRunSearch;
}): ReactNode => {
  const nameOf = setupNames(show.setups);
  return (
    <>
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
      {/* Two lines at every width: whether they fit on one changes as a run ends, which would move the page. */}
      <Stack gap="xs">
        <Group gap="sm">
          <Title order={2}>{nameOfRun(show.run)}</Title>
          <RunState state={show.run.state} />
        </Group>
        <Group gap="xs" justify="flex-end" align="flex-start" className="bench-run-actions">
          <CompareLink run={show.run} />
          <RunActions client={client} run={show.run} />
        </Group>
      </Stack>
      <div className="bench-two">
        <Stack gap="lg">
          <Result show={show} against={against} choose={choose} opened={search.open} />
          <Details show={show} before={against.before} search={search} />
        </Stack>
        <Aside
          client={client}
          show={show}
          nameOf={setupNames(show.setups)}
          opened={search.open}
          close={() => choose({ open: undefined })}
        />
      </div>
      <Outlet />
    </Stack>
  );
};

/**
 * One bench run, from `cedarloom bench show <run> --json`, read again while the page shows: what it advises in words, its setups
 * with its setups and chart, against the run before, then its tasks, tries and setups; a try opens in the side column.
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
