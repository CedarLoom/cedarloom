import type { MeasureWindow } from '@cedarloom/core';
import { Anchor, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { chartColor } from './chart-color.ts';
import { Choice } from './choice.tsx';
import { DayBars } from './day-bars.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ItemLink, itemOf } from './starts.tsx';
import { statusText } from './task.tsx';
import { dayText, numberText, percentText, timeText, tokensText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import { type Call, type CallSort, summarizeCalls } from './usage-calls.ts';
import { WindowPicker } from './window-picker.tsx';

type Usage = components['schemas']['Report'];
type Task = Usage['tasks'][number];

const CALL_SORTS: readonly CallSort[] = ['calls', 'tokens'];

// The rows of each table: the calls of each kind, the lowest scored tasks.
const TOP = 10;

// The server reads the report anew at most once a minute, so the view asks as often for the read that ended.
const REFRESH_MS = 60_000;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

const repoText = (repo: string | null): string => repo ?? text('ui.usage.no-repo');

const tileName = (tile: string): string => text('ui.usage.tile', { tile });

const UsageTiles = ({ usage }: { usage: Usage }): ReactNode => {
  const tools = usage.calls.filter(({ kind }) => kind === 'tool');
  const toolCalls = sum(tools.map(({ count }) => count));
  const scores = usage.tasks.map(({ score }) => score);
  return (
    <Section title={text('ui.usage.section', { section: 'tiles' })}>
      <Tiles
        tiles={[
          { name: tileName('sessions'), value: numberText(sum(usage.sessions.map(({ sessions }) => sessions))) },
          { name: tileName('calls'), value: numberText(toolCalls) },
          {
            name: tileName('errors'),
            value: percentText(toolCalls === 0 ? null : sum(tools.map(({ errors }) => errors)) / toolCalls),
          },
          { name: tileName('tokens'), value: tokensText(sum(usage.tokens.map(({ tokens }) => tokens))) },
          {
            name: tileName('merges'),
            value: numberText(usage.tasks.filter(({ outcome }) => outcome === 'merged').length),
          },
          { name: tileName('score'), value: numberText(scores.length === 0 ? null : sum(scores) / scores.length) },
        ]}
      />
    </Section>
  );
};

// Tokens per day by model, most tokens first, and the repositories by tokens.
const Tokens = ({ usage }: { usage: Usage }): ReactNode => {
  const days = [...new Set(usage.tokens.map(({ day }) => day))].toSorted();
  const of = (pick: (row: Usage['tokens'][number]) => boolean): number =>
    sum(usage.tokens.filter(pick).map(({ tokens }) => tokens));
  const models = [...new Set(usage.tokens.map(({ model }) => model))].toSorted(
    (a, b) => of(({ model }) => model === b) - of(({ model }) => model === a),
  );
  const series = models.map((model, index) => ({
    name: model,
    color: chartColor(index),
    counts: days.map((day) => of((row) => row.day === day && row.model === model)),
  }));
  const repos = usage.sessions
    .map(({ repo, sessions }) => ({ repo, sessions, tokens: of((row) => row.repo === repo) }))
    .toSorted((a, b) => b.tokens - a.tokens);
  const label = text('ui.usage.section', { section: 'tokens' });
  return (
    <Stack gap="xl">
      <Section title={label}>
        <DayBars
          summary={text('ui.usage.summary', { tokens: tokensText(sum(usage.tokens.map(({ tokens }) => tokens))) })}
          label={label}
          days={days}
          series={series}
          stacked
          weekly={false}
          format={tokensText}
        />
      </Section>
      <Section title={text('ui.usage.section', { section: 'repos' })}>
        <Listing
          columns={['repo', 'sessions', 'tokens']}
          empty={text('ui.empty')}
          rows={repos.map(({ repo, sessions, tokens }) => [
            repoText(repo),
            repo === null ? repoText(repo) : <ItemLink item={repo} />,
            numberText(sessions),
            tokensText(tokens),
          ])}
        />
      </Section>
    </Stack>
  );
};

// Each tool, skill and subagent summed over the repositories, ranked by calls or by attributed tokens per kind.
const Calls = ({ calls, since }: { calls: readonly Call[]; since: MeasureWindow }): ReactNode => {
  const [sort, setSort] = useState<CallSort>('calls');
  const rows = summarizeCalls(calls, sort, TOP);
  return (
    <Section title={text('ui.usage.section', { section: 'calls' })}>
      <Group align="flex-end">
        <Choice
          name={text('ui.tasks.filter', { filter: 'sort' })}
          value={sort}
          values={CALL_SORTS}
          label={(option) => text('ui.usage.calls-sort', { sort: option })}
          choose={setSort}
        />
      </Group>
      <Listing
        dense
        columns={['kind', 'name', 'agent', 'calls', 'errors', 'error_rate', 'tokens', 'sessions', 'last_used']}
        numbers={['calls', 'errors', 'error_rate', 'tokens', 'sessions']}
        empty={text('ui.empty')}
        rows={rows.map(({ key, kind, name, agent, count, errors, errorRate, tokens, sessions, lastUsed }) => [
          key,
          kind,
          <Anchor
            key="name"
            renderRoot={(props) => <Link to="/cost/usage/call" search={{ kind, name, agent, since }} {...props} />}
          >
            {name}
          </Anchor>,
          agent,
          numberText(count),
          numberText(errors),
          percentText(errorRate),
          tokensText(tokens),
          numberText(sessions),
          lastUsed === null ? null : timeText(lastUsed),
        ])}
      />
    </Section>
  );
};

const ScoredTaskLink = ({ task }: { task: Task }): ReactNode => {
  const number = task.pr ?? task.issue;
  if (task.repo === null || number === null) return repoText(task.repo);
  const label = itemOf({ repo: task.repo, number });
  return (
    <Anchor
      renderRoot={(props) => (
        <Link
          to="/tasks/scored"
          search={{
            repo: task.repo ?? undefined,
            issue: task.issue ?? undefined,
            pr: task.pr ?? undefined,
            day: task.day,
            outcome: task.outcome,
            score: task.score,
          }}
          {...props}
        />
      )}
    >
      {label}
    </Anchor>
  );
};

const Lowest = ({ tasks }: { tasks: readonly Task[] }): ReactNode => (
  <Section title={text('ui.usage.section', { section: 'lowest' })}>
    <Listing
      columns={['task', 'day', 'outcome', 'score']}
      empty={text('ui.empty')}
      rows={tasks
        .toSorted((a, b) => a.score - b.score)
        .slice(0, TOP)
        .map((task, index) => [
          String(index),
          <ScoredTaskLink key="task" task={task} />,
          dayText(task.day),
          statusText(task.outcome),
          numberText(task.score),
        ])}
    />
  </Section>
);

// The held starts and the mishaps seen most in the window, which name no repository.
const Unscoped = ({ held, mishaps }: Pick<Usage, 'held' | 'mishaps'>): ReactNode => (
  <SimpleGrid type="container" cols={{ base: 1, '62rem': 2 }} spacing="xl">
    <Section title={text('ui.usage.section', { section: 'held' })}>
      <Listing
        columns={['reason', 'count']}
        empty={text('ui.empty')}
        rows={held.map(({ reason, count }) => [
          reason,
          <Anchor key="reason" renderRoot={(props) => <Link to="/health/held" search={{ reason }} {...props} />}>
            {reason}
          </Anchor>,
          numberText(count),
        ])}
      />
    </Section>
    <Section title={text('ui.usage.section', { section: 'mishaps' })}>
      <Listing
        columns={['cause', 'kind', 'status', 'sightings']}
        empty={text('ui.empty')}
        rows={mishaps
          .filter(({ seen }) => seen > 0)
          .toSorted((a, b) => b.seen - a.seen)
          .slice(0, TOP)
          .map(({ cause, kind, status, seen }) => [
            cause,
            <Anchor
              key="cause"
              renderRoot={(props) => <Link to="/kaizen/mishaps/$slug" params={{ slug: cause }} {...props} />}
            >
              {cause}
            </Anchor>,
            kind,
            status,
            numberText(seen),
          ])}
      />
    </Section>
  </SimpleGrid>
);

// The window's figures of the kept repositories; rows without a repository count only while no filter is on.
const Measured = ({
  usage,
  since,
  kept,
}: {
  usage: Usage;
  since: MeasureWindow;
  kept: (repo: string | null) => boolean;
}): ReactNode => {
  const scoped = {
    ...usage,
    sessions: usage.sessions.filter(({ repo }) => kept(repo)),
    tokens: usage.tokens.filter(({ repo }) => kept(repo)),
    calls: usage.calls.filter(({ repo }) => kept(repo)),
    tasks: usage.tasks.filter(({ repo }) => kept(repo)),
  };
  return (
    <Stack gap="xl">
      <UsageTiles usage={scoped} />
      <Tokens usage={scoped} />
      <Calls calls={scoped.calls} since={since} />
      <Lowest tasks={scoped.tasks} />
      <Unscoped held={usage.held} mishaps={usage.mishaps} />
    </Stack>
  );
};

// Each repository the window's sessions and tasks name, null for those without one, which the filter offers.
const refsOf = ({ sessions, tasks }: Usage): (string | null)[] => [
  ...new Set([...sessions, ...tasks].map(({ repo }) => repo)),
];

/**
 * The usage report of the picked window from `cedarloom report --json`: sessions, tool calls and their errors, tokens
 * per day and model, repositories by tokens, the most used tools, skills and subagents, the lowest scored tasks, held
 * starts and mishaps. The filter narrows all but the held starts and mishaps, which name no repository.
 */
export const UsageView = ({ client }: { client: Api }): ReactNode => {
  const [since, setSince] = useState<MeasureWindow>('7d');
  return (
    <Stack>
      <Text>{text('ui.usage.intro')}</Text>
      <Group align="flex-end">
        <WindowPicker value={since} choose={setSince} />
      </Group>
      <Load
        key={since}
        queryKey={['report', { since }]}
        request={() => client.GET('/api/report', { params: { query: { since } } })}
        every={REFRESH_MS}
      >
        {(usage) => (
          <Scoped refs={refsOf(usage)}>{(keep) => <Measured usage={usage} since={since} kept={keep} />}</Scoped>
        )}
      </Load>
    </Stack>
  );
};
