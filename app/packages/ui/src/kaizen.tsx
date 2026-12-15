import type { MeasureWindow } from '@cedarloom/core';
import { Anchor, Group, SimpleGrid, Stack, Tabs, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { ChartFrame } from './chart-frame.tsx';
import { ChartLine } from './chart-line.tsx';
import { chartColor } from './chart-color.ts';
import { ticks } from './chart-ticks.ts';
import { pageOf } from './github-page.ts';
import { proposalCounts, scoreTimelines, scoreTokens, type Timeline, type TokenFigure } from './kaizen-measures.ts';
import { Empty, Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { Mishaps } from './mishaps.tsx';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { numberText, percentText, timeText, tokensText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { WindowPicker } from './window-picker.tsx';

type Scores = components['schemas']['RubricScores'];
type Improvements = components['schemas']['Improvements'];

// A scorer's pass rate per day as a line from 0 to 100 percent, broken on a day without a graded run.
const ScorerChart = ({ days, timeline, color }: { days: string[]; timeline: Timeline; color: string }): ReactNode => {
  const name = text('ui.kaizen.chart', { scorer: timeline.scorer });
  return (
    <Stack gap={4}>
      <Text fw={600}>{timeline.scorer}</Text>
      <ChartFrame
        label={name}
        legend={[]}
        x={{ bands: days.map((day) => day.slice(5)) }}
        y={{ ticks: ticks(1), text: percentText }}
        tips={days.map((day, index) => ({
          title: day,
          x: index,
          y: timeline.rates[index] ?? 0,
          values: [{ name: timeline.scorer, color, value: percentText(timeline.rates[index] ?? null) }],
        }))}
        marks={(place) => <ChartLine place={place} values={timeline.rates} color={color} format={percentText} />}
      />
    </Stack>
  );
};

// Each scorer's pass rate per day, then its graded and passed runs of the window.
const PassRates = ({ scores }: { scores: Scores }): ReactNode => {
  const { days, timelines } = scoreTimelines(scores);
  if (timelines.length === 0) return <Empty>{text('ui.kaizen.empty', { section: 'rates' })}</Empty>;
  return (
    <Stack>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {timelines.map((timeline, index) => (
          <ScorerChart key={timeline.scorer} days={days} timeline={timeline} color={chartColor(index)} />
        ))}
      </SimpleGrid>
      <Listing
        columns={['scorer', 'graded', 'passed', 'rate']}
        numbers={['graded', 'passed', 'rate']}
        rows={timelines.map(({ scorer, graded, passed }) => [
          scorer,
          scorer,
          String(graded),
          String(passed),
          percentText(passed / graded),
        ])}
      />
    </Stack>
  );
};

// A run's issue, else its pull request, linked on GitHub; its repository alone without either, a local session without one.
const RunPlace = ({ repo, issue, pr }: Pick<Scores['failed'][number], 'repo' | 'issue' | 'pr'>): ReactNode => {
  if (repo === null) return text('ui.kaizen.local');
  const number = issue ?? pr;
  const name = number === null ? repo : `${repo}#${String(number)}`;
  return <Anchor href={pageOf(repo, number)}>{name}</Anchor>;
};

// The failed runs, newest first, each with the judge's label, score and reason.
const FailedRuns = ({ failed }: { failed: Scores['failed'] }): ReactNode => (
  <Listing
    columns={['time', 'scorer', 'task', 'label', 'score', 'reason']}
    numbers={['score']}
    empty={text('ui.kaizen.empty', { section: 'failed' })}
    rows={failed.map((run, index) => [
      String(index),
      timeText(run.at),
      run.scorer,
      <RunPlace repo={run.repo} issue={run.issue} pr={run.pr} />,
      run.label,
      numberText(run.score),
      run.reason,
    ])}
  />
);

// The causes that yield a proposal and their issues by state, then each cause in the order of its rank.
const Causes = ({ report }: { report: Improvements }): ReactNode => {
  const counts = proposalCounts(report);
  return (
    <Stack>
      <Tiles
        tiles={(['proposals', 'open', 'closed'] as const).map((tile) => ({
          name: text('ui.kaizen.tile', { tile }),
          value: String(counts[tile]),
        }))}
      />
      <Listing
        columns={['cause', 'surface', 'runs', 'score', 'issue', 'reason']}
        numbers={['runs', 'score']}
        empty={text('ui.kaizen.empty', { section: 'causes' })}
        rows={report.causes.map(({ cause, surface, runs, score, issue, reason }) => [
          cause,
          cause,
          surface,
          String(runs),
          numberText(score),
          issue === null ? null : (
            <Anchor href={issue.url}>{text('ui.kaizen.issue', { number: issue.number, state: issue.state })}</Anchor>
          ),
          reason,
        ])}
      />
    </Stack>
  );
};

// Breakdown of a bucket's tokens: input, output and cache write, plus any runs whose tokens could not be read.
const tokenDetail = ({ input, output, cacheWrite, unread }: TokenFigure): string => {
  const parts = text('ui.kaizen.tokens-parts', {
    input: tokensText(input),
    output: tokensText(output),
    cacheWrite: tokensText(cacheWrite),
  });
  return unread === 0 ? parts : text('ui.kaizen.tokens-unread', { parts, unread });
};

// Scorer (judge) and tune (kaizen) run tokens as their own figure, separate from task tokens.
const RunTokens = ({ scores }: { scores: Scores }): ReactNode => {
  const figures = scoreTokens(scores);
  if (figures === null) return null;
  return (
    <Section title={text('ui.kaizen.section', { section: 'tokens' })}>
      <Tiles
        tiles={(['scorer', 'tune'] as const).map((tile) => ({
          name: text('ui.kaizen.tile', { tile }),
          value: tokensText(figures[tile].total),
          detail: tokenDetail(figures[tile]),
        }))}
      />
    </Section>
  );
};

// For the picked window, the rubric scores and the ranked causes, which name no repository the filter could narrow to.
const Scores = ({ client }: { client: Api }): ReactNode => {
  const [since, setSince] = useState<MeasureWindow>('7d');
  const query = { params: { query: { since } } };
  return (
    <Stack gap="xl">
      <Group align="flex-end">
        <WindowPicker value={since} choose={setSince} />
      </Group>
      <Load key={`scores ${since}`} queryKey={['scores', { since }]} request={() => client.GET('/api/scores', query)}>
        {(scores) => (
          <Stack gap="xl">
            <RunTokens scores={scores} />
            <Section title={text('ui.kaizen.section', { section: 'rates' })}>
              <PassRates scores={scores} />
            </Section>
            <Section title={text('ui.kaizen.section', { section: 'failed' })}>
              <FailedRuns failed={scores.failed} />
            </Section>
          </Stack>
        )}
      </Load>
      <Section title={text('ui.kaizen.section', { section: 'causes' })}>
        <Load
          key={`improvements ${since}`}
          queryKey={['improvements', { since }]}
          request={() => client.GET('/api/improvements', query)}
        >
          {(report) => <Causes report={report} />}
        </Load>
      </Section>
    </Stack>
  );
};

// The tabs of Kaizen, the first one by default.
const KAIZEN_TABS = ['scores', 'mishaps'] as const;
type KaizenTab = (typeof KAIZEN_TABS)[number];

/**
 * Kaizen, on the tab `tab`, which `choose` changes. Scores: for the picked window, each rubric scorer's pass rate per UTC
 * day from `cedarloom scores`, the failed runs with the judge's reason, and the kaizen skill's ranked causes with their
 * proposal issues from `cedarloom improvements`; each read loads on its own and another window asks the server again.
 * Mishaps: the causes of `cedarloom mishaps` of the filter's repositories, named as `watched` names them. Only the open
 * tab reads.
 */
export const Kaizen = ({
  client,
  watched,
  tab,
  choose,
}: {
  client: Api;
  watched: WatchedRepos;
  tab: KaizenTab;
  choose: (tab: KaizenTab) => void;
}): ReactNode => (
  <Tabs
    value={tab}
    onChange={(value) => {
      const picked = KAIZEN_TABS.find((one) => one === value);
      if (picked !== undefined) choose(picked);
    }}
    keepMounted={false}
  >
    <Tabs.List mb="md">
      {KAIZEN_TABS.map((one) => (
        <Tabs.Tab key={one} value={one}>
          {text('ui.kaizen.tab', { tab: one })}
        </Tabs.Tab>
      ))}
    </Tabs.List>
    <Tabs.Panel value="scores">
      <Scores client={client} />
    </Tabs.Panel>
    <Tabs.Panel value="mishaps">
      <Mishaps client={client} watched={watched} />
    </Tabs.Panel>
  </Tabs>
);
