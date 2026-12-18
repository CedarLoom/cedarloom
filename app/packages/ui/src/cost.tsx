import type { CostWindow } from '@cedarloom/core';
import { Anchor, Button, Group, Stack } from '@mantine/core';
import { ChevronRight } from 'lucide-react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { agentColor } from './chart-color.ts';
import { ChartFrame } from './chart-frame.tsx';
import { ticks } from './chart-ticks.ts';
import { Choice } from './choice.tsx';
import {
  byActivity,
  costTiles,
  type JobRow,
  type Period,
  perKind,
  perModel,
  periodsOf,
  topMerged,
} from './cost-measures.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import type { ScopeSearch } from './repo-filter.ts';
import { ServerScoped, useMeasureQuery } from './repo-scope.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { ItemLink, itemOf, workText } from './starts.tsx';
import { numberText, percentText, tokensText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import type { CostSearch } from './view-search.ts';
import { When } from './when.tsx';

type Report = components['schemas']['CostReport'];

// The widest a period's bar gets, so a few periods do not draw slabs.
const WIDEST = 48;

// A period by its start's UTC date, as measures names it.
const dayOf = (period: Period): string => period.since.slice(0, 10);

// A period's height: its agents' tokens per merged change stacked.
const heightOf = (period: Period): number => period.agents.reduce((sum, [, tokens]) => sum + tokens, 0);

// A bar per period, its agents' tokens per merged change stacked; each period's tooltip names every agent's.
const Chart = ({ periods, by }: { periods: Period[]; by: CostWindow['by'] }): ReactNode => {
  const agents = [...new Set(periods.flatMap((period) => period.agents.map(([agent]) => agent)))].toSorted();
  const keys = agents.map((agent) => ({ name: agent, color: agentColor(agent) }));
  return (
    <ChartFrame
      label={text('ui.cost.chart', { by })}
      legend={keys}
      legendLabel={text('ui.cost.legend')}
      x={{ bands: periods.map((period) => dayOf(period).slice(5)) }}
      y={{ ticks: ticks(Math.max(0, ...periods.map(heightOf))), text: tokensText }}
      tips={periods.map((period, index) => {
        const spent = new Map(period.agents);
        return {
          title: by === 'day' ? dayOf(period) : text('ui.chart.week', { week: dayOf(period) }),
          x: index,
          y: heightOf(period),
          values: keys.map(({ name, color }) => ({ name, color, value: tokensText(spent.get(name) ?? 0) })),
        };
      })}
      marks={({ xOf, band, yOf }) => {
        const width = Math.min(band * 0.6, WIDEST);
        return periods.map((period, index) => {
          // The top of the agents stacked so far.
          let below = 0;
          return (
            <g key={period.since}>
              {period.agents.map(([agent, tokens]) => {
                const from = below;
                below += tokens;
                return (
                  <rect
                    key={agent}
                    x={xOf(index) - width / 2}
                    y={yOf(below)}
                    width={width}
                    height={yOf(from) - yOf(below)}
                    fill={agentColor(agent)}
                  />
                );
              })}
            </g>
          );
        });
      }}
    />
  );
};

// A count of tool calls, or none where no job of the period counted them.
const callsText = (period: Period, kind: 'failed' | 'repeated'): string =>
  period.calls === null ? text('ui.tasks.none') : String(period.calls[kind]);

// A period's row: its button opens or closes its jobs under it, its chevron pointing down while they show.
const periodRow = (period: Period, open: string | null, toggle: (since: string) => void): [string, ...ReactNode[]] => [
  period.since,
  <Anchor
    component="button"
    type="button"
    aria-expanded={open === period.since}
    onClick={() => toggle(period.since)}
    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}
  >
    <ChevronRight
      size={14}
      aria-hidden
      style={{ flex: 'none', transform: open === period.since ? 'rotate(90deg)' : undefined }}
    />
    {dayOf(period)}
  </Anchor>,
  String(period.merges),
  percentText(period.firstTryRate),
  tokensText(period.tokensPerMerge),
  <Stack gap={0}>
    {period.agents.map(([agent, tokens]) => (
      <span key={agent}>{`${agent} ${tokensText(tokens)}`}</span>
    ))}
  </Stack>,
  callsText(period, 'failed'),
  callsText(period, 'repeated'),
];

const jobRow = (job: JobRow): [string, ...ReactNode[]] => [
  job.job,
  <ItemLink item={itemOf({ repo: job.repo, number: job.issue ?? job.pr })} />,
  workText(job.kind),
  job.agent ?? text('ui.tasks.none'),
  job.outcome ?? text('ui.tasks.none'),
  tokensText(job.tokens),
  job.calls === null ? text('ui.tasks.none') : String(job.calls.failed),
  job.calls === null ? text('ui.tasks.none') : String(job.calls.repeated),
];

// The periods as a chart and a newest-first table that folds the empty ones and opens a period's jobs under its row.
const Periods = ({ periods, by }: { periods: Period[]; by: CostWindow['by'] }): ReactNode => {
  const [open, setOpen] = useState<string | null>(null);
  const [empties, setEmpties] = useState(false);
  const { active, empty } = byActivity(periods);
  const listed = empties ? periods.toReversed() : active;
  const opened = listed.find((period) => period.since === open);
  return (
    <Section title={text('ui.cost.section', { section: 'periods' })}>
      {periods.length > 0 && <Chart periods={periods} by={by} />}
      <Listing
        columns={['period', 'merges', 'first_try', 'per_merged', 'agents', 'failed_calls', 'repeated_calls']}
        numbers={['merges', 'first_try', 'per_merged', 'failed_calls', 'repeated_calls']}
        empty={text('ui.empty')}
        rows={listed.map((period) => periodRow(period, open, (since) => setOpen(since === open ? null : since)))}
        open={
          opened && {
            key: opened.since,
            detail: (
              <Section title={text('ui.cost.section', { section: 'jobs', period: dayOf(opened) })}>
                <Listing
                  columns={['task', 'kind', 'agent', 'outcome', 'tokens', 'failed_calls', 'repeated_calls']}
                  numbers={['tokens', 'failed_calls', 'repeated_calls']}
                  empty={text('ui.empty')}
                  rows={opened.jobs.map(jobRow)}
                />
              </Section>
            ),
          }
        }
      />
      {empty.length > 0 && (
        <Group>
          <Button size="compact-sm" variant="default" onClick={() => setEmpties(!empties)}>
            {text('ui.cost.empty', { shown: empties ? 'yes' : 'no', count: empty.length })}
          </Button>
        </Group>
      )}
    </Section>
  );
};

const tileName = (tile: 'tokens' | 'merges' | 'per_merged' | 'first_try'): string => text('ui.cost.tile', { tile });

// The window's key numbers.
const CostTotals = ({ report }: { report: Report }): ReactNode => {
  const { tokens, merges, perMerge, firstTry } = costTiles(report);
  return (
    <Tiles
      tiles={[
        { name: tileName('tokens'), value: tokensText(tokens) },
        { name: tileName('merges'), value: String(merges) },
        { name: tileName('per_merged'), value: tokensText(perMerge) },
        { name: tileName('first_try'), value: percentText(firstTry) },
      ]}
    />
  );
};

// The measures of one read: the window's key numbers, then per period, per model, per job kind and the merged changes
// with the most tokens.
const Measures = ({ report, by }: { report: Report; by: CostWindow['by'] }): ReactNode => {
  return (
    <Stack gap="xl">
      <CostTotals report={report} />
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
            <ItemLink item={itemOf({ repo: task.repo, number: task.issue ?? task.pr })} />,
            tokensText(tokens),
            task.end === null ? text('ui.tasks.none') : <When time={task.end} />,
          ])}
        />
      </Section>
    </Stack>
  );
};

// A 90-day window draws weeks, and leaving it goes back to days.
const windowed = (since: CostWindow['since'], shown: CostWindow): CostWindow => {
  if (since === '90d') return { since, by: 'week' };
  return { since, by: shown.since === '90d' ? 'day' : shown.by };
};

/**
 * Tokens per merged change over a chosen window, from `cedarloom measures --json` per period and per job and from
 * `cedarloom tasks --json`, of the filter's repositories; another window or filter reads the commands again.
 */
export const Cost = ({ client }: { client: Api }): ReactNode => {
  const search = useSearch({ from: '/cost' });
  const shown: CostWindow = { since: search.since ?? '7d', by: search.by ?? 'day' };
  const navigate = useNavigate();
  const setShown = (next: CostWindow): void =>
    void navigate({ to: '/cost', search: (prev: ScopeSearch & CostSearch) => ({ ...prev, ...next }), replace: true });
  const scope = useMeasureQuery();
  return (
    <Stack>
      <Group align="flex-end">
        <Choice
          name={text('ui.cost.filter', { filter: 'since' })}
          value={shown.since}
          values={['7d', '30d', '90d'] as const}
          label={(since) => text('ui.cost.since', { since })}
          choose={(since) => setShown(windowed(since, shown))}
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
        queryKey={['cost', { ...shown, ...scope }]}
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
