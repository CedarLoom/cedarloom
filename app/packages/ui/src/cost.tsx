import type { CostWindow } from '@cedarloom/core';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { ChartCard } from './chart-card.tsx';
import { hostColor } from './chart-color.ts';
import { Choice } from './choice.tsx';
import { type JobRow, type Period, perKind, perModel, periodsOf, topMerged } from './cost-measures.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { ServerScoped, useMeasureQuery } from './repo-scope.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { itemOf, workText } from './starts.tsx';
import { numberText, percentText, tokensText } from './task-format.ts';
import { When } from './when.tsx';

type Report = components['schemas']['CostReport'];

const WIDTH = 640;
const BASE = 156;
const TOP = 20;
// The least room a period label takes, so labels skip periods rather than overlap.
const LABEL = 44;

// A period by its start's UTC date, as measures names it.
const dayOf = (period: Period): string => period.since.slice(0, 10);

// A period's bar: its hosts' tokens per merged change stacked from the base, and its label below when `named`.
const Bar = ({
  period,
  x,
  width,
  scale,
  named,
}: {
  period: Period;
  x: number;
  width: number;
  scale: number;
  named: boolean;
}): ReactNode => {
  let top = BASE;
  return (
    <g>
      <title>{`${dayOf(period)}: ${tokensText(period.tokensPerMerge)}`}</title>
      {period.hosts.map(([host, tokens]) => {
        const height = tokens * scale;
        top -= height;
        return <rect key={host} x={x} y={top} width={width} height={height} fill={hostColor(host)} />;
      })}
      {named && (
        <text x={x + width / 2} y={BASE + 16} fontSize={11} textAnchor="middle" fill="var(--mantine-color-dimmed)">
          {dayOf(period).slice(5)}
        </text>
      )}
    </g>
  );
};

// The table below the chart holds every value, so the chart is named only; the legend names each host's color.
const Chart = ({ periods, by }: { periods: Period[]; by: CostWindow['by'] }): ReactNode => {
  const hosts = [...new Set(periods.flatMap((period) => period.hosts.map(([host]) => host)))].toSorted();
  const max = Math.max(1, ...periods.map((period) => period.tokensPerMerge));
  const step = (WIDTH - 16) / Math.max(periods.length, 1);
  const every = Math.ceil(LABEL / step);
  return (
    <ChartCard>
      <svg viewBox={`0 0 ${String(WIDTH)} 180`} role="img" aria-label={text('ui.cost.chart', { by })}>
        <text x={0} y={12} fontSize={11} fill="var(--mantine-color-dimmed)">
          {tokensText(max)}
        </text>
        <line x1={0} x2={WIDTH} y1={TOP} y2={TOP} stroke="var(--mantine-color-default-border)" strokeDasharray="2 4" />
        <line x1={0} x2={WIDTH} y1={BASE} y2={BASE} stroke="var(--mantine-color-default-border)" />
        {periods.map((period, index) => (
          <Bar
            key={period.since}
            period={period}
            x={8 + index * step + step * 0.2}
            width={step * 0.6}
            scale={(BASE - TOP) / max}
            named={(periods.length - 1 - index) % every === 0}
          />
        ))}
      </svg>
      <Group gap="md" component="ul" aria-label={text('ui.cost.legend')} m={0} p={0} style={{ listStyle: 'none' }}>
        {hosts.map((host) => (
          <Group key={host} gap={6} component="li">
            <svg width={10} height={10} aria-hidden>
              <rect width={10} height={10} rx={2} fill={hostColor(host)} />
            </svg>
            <Text size="sm">{host}</Text>
          </Group>
        ))}
      </Group>
    </ChartCard>
  );
};

// A count of tool calls, or none where no job of the period counted them.
const callsText = (period: Period, kind: 'failed' | 'repeated'): string =>
  period.calls === null ? text('ui.tasks.none') : String(period.calls[kind]);

// A period's row: its button opens or closes its jobs.
const periodRow = (period: Period, open: string | null, toggle: (since: string) => void): [string, ...ReactNode[]] => [
  period.since,
  <Anchor component="button" type="button" aria-expanded={open === period.since} onClick={() => toggle(period.since)}>
    {dayOf(period)}
  </Anchor>,
  String(period.merges),
  percentText(period.firstTryRate),
  tokensText(period.tokensPerMerge),
  <Stack gap={0}>
    {period.hosts.map(([host, tokens]) => (
      <span key={host}>{`${host} ${tokensText(tokens)}`}</span>
    ))}
  </Stack>,
  callsText(period, 'failed'),
  callsText(period, 'repeated'),
];

const jobRow = (job: JobRow): [string, ...ReactNode[]] => [
  job.job,
  itemOf({ repo: job.repo, number: job.issue ?? job.pr }),
  workText(job.kind),
  job.host ?? text('ui.tasks.none'),
  job.outcome ?? text('ui.tasks.none'),
  tokensText(job.tokens),
  job.calls === null ? text('ui.tasks.none') : String(job.calls.failed),
  job.calls === null ? text('ui.tasks.none') : String(job.calls.repeated),
];

// The periods as a chart and a table, and the jobs of the period opened in it, most tokens first.
const Periods = ({ periods, by }: { periods: Period[]; by: CostWindow['by'] }): ReactNode => {
  const [open, setOpen] = useState<string | null>(null);
  const opened = periods.find((period) => period.since === open);
  return (
    <Section title={text('ui.cost.section', { section: 'periods' })}>
      {periods.length > 0 && <Chart periods={periods} by={by} />}
      <Listing
        columns={['period', 'merges', 'first_try', 'per_merged', 'hosts', 'failed_calls', 'repeated_calls']}
        numbers={['merges', 'first_try', 'per_merged', 'failed_calls', 'repeated_calls']}
        empty={text('ui.empty')}
        rows={periods.map((period) => periodRow(period, open, (since) => setOpen(since === open ? null : since)))}
      />
      {opened !== undefined && (
        <Section title={text('ui.cost.section', { section: 'jobs', period: dayOf(opened) })}>
          <Listing
            columns={['task', 'kind', 'host', 'outcome', 'tokens', 'failed_calls', 'repeated_calls']}
            numbers={['tokens', 'failed_calls', 'repeated_calls']}
            empty={text('ui.empty')}
            rows={opened.jobs.map(jobRow)}
          />
        </Section>
      )}
    </Section>
  );
};

// The measures of one read: per period, per model, per job kind and the merged changes with the most tokens.
const Measures = ({ report, by }: { report: Report; by: CostWindow['by'] }): ReactNode => {
  return (
    <Stack gap="xl">
      <Periods periods={periodsOf(report)} by={by} />
      <Section title={text('ui.cost.section', { section: 'models' })}>
        <Listing
          columns={['model', 'per_merged']}
          numbers={['per_merged']}
          empty={text('ui.empty')}
          rows={perModel(report.tasks).map(({ model, tokens }) => [model, model, tokensText(tokens)])}
        />
      </Section>
      <Section title={text('ui.cost.section', { section: 'kinds' })}>
        <Listing
          columns={['kind', 'jobs', 'tokens']}
          numbers={['jobs', 'tokens']}
          empty={text('ui.empty')}
          rows={perKind(report.rows).map(({ kind, jobs, tokens }) => [
            kind,
            workText(kind),
            numberText(jobs),
            tokensText(tokens),
          ])}
        />
      </Section>
      <Section title={text('ui.cost.section', { section: 'top' })}>
        <Listing
          columns={['task', 'tokens', 'merged']}
          numbers={['tokens']}
          empty={text('ui.empty')}
          rows={topMerged(report.tasks, 20).map(({ task, tokens }) => [
            `${itemOf({ repo: task.repo, number: task.issue ?? task.pr })} ${task.start}`,
            itemOf({ repo: task.repo, number: task.issue ?? task.pr }),
            tokensText(tokens),
            task.end === null ? text('ui.tasks.none') : <When time={task.end} />,
          ])}
        />
      </Section>
    </Stack>
  );
};

/**
 * Tokens per merged change over a chosen window, from `cedarloom measures --json` per period and per job and from
 * `cedarloom tasks --json`, of the filter's repositories; another window or filter reads the commands again.
 */
export const Cost = ({ client }: { client: Api }): ReactNode => {
  const [shown, setShown] = useState<CostWindow>({ since: '7d', by: 'day' });
  const scope = useMeasureQuery();
  return (
    <Stack>
      <Group align="flex-end">
        <Choice
          name={text('ui.cost.filter', { filter: 'since' })}
          value={shown.since}
          values={['7d', '30d', '90d'] as const}
          label={(since) => text('ui.cost.since', { since })}
          choose={(since) => setShown({ ...shown, since })}
        />
        <Choice
          name={text('ui.cost.filter', { filter: 'by' })}
          value={shown.by}
          values={['day', 'week'] as const}
          label={(by) => text('ui.cost.by', { by })}
          choose={(by) => setShown({ ...shown, by })}
        />
      </Group>
      <Load
        key={JSON.stringify([shown, scope])}
        request={() => client.GET('/api/cost', { params: { query: { ...shown, ...scope } } })}
      >
        {(report) => (
          <ServerScoped names={report.repos} refs={report.tasks.map(({ repo }) => repo)}>
            <Measures report={report} by={shown.by} />
          </ServerScoped>
        )}
      </Load>
    </Stack>
  );
};
