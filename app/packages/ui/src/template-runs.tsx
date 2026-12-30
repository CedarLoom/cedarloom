import type { TaskTokenList } from '@cedarloom/core';
import { Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice } from './choice.tsx';
import { Listing } from './listing.tsx';
import { dataOf, Failed, Load, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import { useRefresh } from './refresh.tsx';
import { stepText } from './run-progress.ts';
import { type Run, recentRuns, runTokens } from './run-rows.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ItemLink } from './starts.tsx';
import { durationText, percentText, tokensText } from './task-format.ts';
import { sortedTemplates, type TemplateColumn, type TemplateSort, templateRows } from './template-stats.ts';
import { When } from './when.tsx';

const WINDOWS = { week: '7d', month: '30d', quarter: '90d' } as const;
type Window = keyof typeof WINDOWS;
const NAMES = ['week', 'month', 'quarter'] as const;
const RUN_COLUMNS = ['run', 'template', 'started', 'step', 'outcome', 'tokens'] as const;
const COLUMNS = ['template', 'failure_rate', 'average', 'runs'] as const satisfies readonly TemplateColumn[];

const cells = (row: ReturnType<typeof templateRows>[number]): [string, ...ReactNode[]] => [
  row.template,
  row.template,
  percentText(row.failureRate),
  durationText(row.averageMs),
  String(row.runs),
];

// A run by its ticket, linked, else by its project and the short number that ends its id.
const RunName = ({ run: { runId, repo, tracker, issue } }: { run: Run }): ReactNode => {
  const of = repo ?? text('ui.flows.local');
  if (issue === null) return `${of} · ${runId.slice(-8)}`;
  return <ItemLink item={tracker === null ? `${of}#${String(issue)}` : `${tracker}-${String(issue)}`} kind="issue" />;
};

const runCells =
  (tasks: TaskTokenList['tasks']) =>
  (run: Run): [string, ...ReactNode[]] => [
    run.runId,
    <RunName key="run" run={run} />,
    run.template,
    run.startedAt == null ? text('ui.tasks.none') : <When key="started" time={run.startedAt} />,
    stepText(run) ?? run.steps?.at(-1)?.step ?? text('ui.tasks.none'),
    run.outcome == null ? (
      text('ui.tasks.outcome', { key: 'running' })
    ) : (
      <StatusBadge key="outcome" kind="history" status={run.outcome}>
        {text('ui.history.outcome', { outcome: run.outcome.replace(' ', '_') })}
      </StatusBadge>
    ),
    tokensText(runTokens(run, tasks)),
  ];

// How each flow did, then the newest runs, each with its flow, start, step, result and cost.
const RunListings = ({
  runs,
  tasks,
  sort,
  onSort,
  hidden,
}: {
  /** Whether the project filter left every run out. */
  hidden: boolean;
  runs: readonly Run[];
  tasks: TaskTokenList['tasks'];
  sort: TemplateSort;
  onSort: (column: TemplateColumn) => void;
}): ReactNode => (
  <Stack>
    <Listing
      columns={COLUMNS}
      numbers={['failure_rate', 'average', 'runs']}
      sortable={COLUMNS}
      sort={sort}
      onSort={onSort}
      empty={text('ui.flows.runs-empty', { list: hidden ? 'filtered' : 'ended' })}
      rows={sortedTemplates(templateRows(runs), sort).map(cells)}
    />
    <Section title={text('ui.tasks.section', { section: 'runs' })}>
      <Listing
        columns={RUN_COLUMNS}
        numbers={['tokens']}
        empty={text('ui.flows.runs-empty', { list: hidden ? 'filtered' : 'all' })}
        rows={recentRuns(runs).map(runCells(tasks))}
      />
    </Section>
  </Stack>
);

/**
 * The Runs tab of Flows: each flow template's ended runs of a period: its failure rate, mean run time and run count, sorted by a column; the
 * runs are read again as the refresh select says, and a row updates in place.
 */
export const TemplateRuns = ({ client }: { client: Api }): ReactNode => {
  const [period, setPeriod] = useState<Window>('week');
  const [sort, setSort] = useState<TemplateSort>({ column: 'template', direction: 'asc' });
  const { every, control } = useRefresh();
  const since = WINDOWS[period];
  const { answered } = useAnswer(['tasks', 'tokens', { since }], () =>
    client.GET('/api/tasks/tokens', { params: { query: { since } } }),
  );
  const tasks = dataOf(answered)?.tasks ?? [];
  const failed = useFailureOf()(answered);
  const sortBy = (column: TemplateColumn): void =>
    setSort((was) => ({ column, direction: was.column === column && was.direction === 'asc' ? 'desc' : 'asc' }));
  return (
    <Section title={text('ui.tasks.section', { section: 'templates' })}>
      <Stack>
        <Stack gap="xs" align="flex-start">
          <Choice
            name={text('ui.tasks.filter', { filter: 'window' })}
            value={period}
            values={NAMES}
            label={(name) => text('ui.tasks.period', { period: name })}
            choose={setPeriod}
          />
          {control}
        </Stack>
        {failed !== null && <Failed message={failed} focus={false} />}
        <Load
          queryKey={['runs', since]}
          request={() => client.GET('/api/runs', { params: { query: { since } } })}
          {...(every !== null && { every })}
        >
          {({ runs }) => (
            <Scoped refs={runs.map(({ repo }) => repo)}>
              {(keep) => {
                const kept = runs.filter(({ repo }) => keep(repo));
                const hidden = kept.length === 0 && runs.length > 0;
                return <RunListings runs={kept} hidden={hidden} tasks={tasks} sort={sort} onSort={sortBy} />;
              }}
            </Scoped>
          )}
        </Load>
      </Stack>
    </Section>
  );
};
