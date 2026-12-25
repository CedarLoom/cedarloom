import { Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { useRefresh } from './refresh.tsx';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { durationText, percentText } from './task-format.ts';
import { sortedTemplates, type TemplateColumn, type TemplateSort, templateRows } from './template-stats.ts';

const WINDOWS = { week: '7d', month: '30d', quarter: '90d' } as const;
type Window = keyof typeof WINDOWS;
const NAMES = ['week', 'month', 'quarter'] as const;
const COLUMNS = ['template', 'failure_rate', 'average', 'runs'] as const satisfies readonly TemplateColumn[];

const cells = (row: ReturnType<typeof templateRows>[number]): [string, ...ReactNode[]] => [
  row.template,
  row.template,
  percentText(row.failureRate),
  durationText(row.averageMs),
  String(row.runs),
];

/**
 * The Runs tab of Flows: each flow template's ended runs of a period: its failure rate, mean run time and run count, sorted by a column; the
 * runs are read again as the refresh select says, and a row updates in place.
 */
export const TemplateRuns = ({ client }: { client: Api }): ReactNode => {
  const [period, setPeriod] = useState<Window>('week');
  const [sort, setSort] = useState<TemplateSort>({ column: 'template', direction: 'asc' });
  const { every, control } = useRefresh();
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
        <Load
          queryKey={['runs', WINDOWS[period]]}
          request={() => client.GET('/api/runs', { params: { query: { since: WINDOWS[period] } } })}
          {...(every !== null && { every })}
        >
          {({ runs }) => (
            <Scoped refs={runs.map(({ repo }) => repo)}>
              {(keep) => (
                <Listing
                  columns={COLUMNS}
                  numbers={['failure_rate', 'average', 'runs']}
                  sortable={COLUMNS}
                  sort={sort}
                  onSort={sortBy}
                  empty={text('ui.empty')}
                  rows={sortedTemplates(templateRows(runs.filter(({ repo }) => keep(repo))), sort).map(cells)}
                />
              )}
            </Scoped>
          )}
        </Load>
      </Stack>
    </Section>
  );
};
