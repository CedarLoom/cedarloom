import type { MeasureWindow } from '@cedarloom/core';
import { Anchor, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { chartColor } from './chart-color.ts';
import { ChecksView } from './checks.tsx';
import { ChoicesView } from './choices.tsx';
import { DayBars } from './day-bars.tsx';
import { InNote } from './frame.tsx';
import { useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';
import { KaizenAuto } from './kaizen-auto.tsx';
import { KaizenCards } from './kaizen-cards.tsx';
import { proposalCounts, scoreTimelines, scoreTokens, type Timeline, type TokenFigure } from './kaizen-measures.ts';
import { Empty, Listing } from './listing.tsx';
import { dataOf, Load, Shown, useAnswer, useOnceTrue } from './load.tsx';
import { text } from './message.ts';
import { Mishaps } from './mishaps.tsx';
import { judgeWrong } from './owner-score.tsx';
import { ProposalsView } from './proposals.tsx';
import type { components } from './openapi.d.ts';
import { ServerScoped, useMeasureQuery } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { numberText, percentText, timeText, tokensText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import { TriageView } from './triage.tsx';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { WindowPicker } from './window-picker.tsx';

type Scores = components['schemas']['RubricScores'];
type Improvements = components['schemas']['Improvements'];

// A scorer's passed and failed runs per day, stacked.
const ScorerChart = ({ days, timeline }: { days: string[]; timeline: Timeline }): ReactNode => {
  const series = [
    { name: text('ui.kaizen.result', { result: 'passed' }), color: chartColor(0), counts: timeline.perDay.passed },
    { name: text('ui.kaizen.result', { result: 'failed' }), color: chartColor(2), counts: timeline.perDay.failed },
  ];
  return (
    <Stack gap={4}>
      <Text fw={600}>{timeline.scorer}</Text>
      <DayBars
        summary={text('ui.kaizen.summary', {
          scorer: timeline.scorer,
          passed: timeline.passed,
          graded: timeline.graded,
        })}
        label={text('ui.kaizen.chart', { scorer: timeline.scorer })}
        days={days}
        series={series}
        stacked
        weekly={false}
      />
    </Stack>
  );
};

// Each scorer's passed and failed runs per day, then its graded and passed runs of the window.
const PassRates = ({ scores }: { scores: Scores }): ReactNode => {
  const { days, timelines } = scoreTimelines(scores);
  if (timelines.length === 0) return <Empty>{text('ui.kaizen.empty', { section: 'rates' })}</Empty>;
  return (
    <Stack>
      <SimpleGrid cols={{ base: 1, xl: 2 }}>
        {timelines.map((timeline) => (
          <ScorerChart key={timeline.scorer} days={days} timeline={timeline} />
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

// A run's issue, else its pull request, linked on its host; its repository alone without either, a local session without one.
const RunPlace = ({ repo, issue, pr }: Pick<Scores['failed'][number], 'repo' | 'issue' | 'pr'>): ReactNode => {
  const links = useLinks();
  if (repo === null) return text('ui.kaizen.local');
  const number = issue ?? pr;
  const name = number === null ? repo : `${repo}#${String(number)}`;
  return <PageLink href={links.page(repo, number, issue === null ? 'pullRequest' : 'issue')}>{name}</PageLink>;
};

// The failed runs, newest first, each with the judge's label, score and reason.
const FailedRuns = ({ client, failed }: { client: Api; failed: Scores['failed'] }): ReactNode => (
  <Listing
    dense
    columns={['time', 'scorer', 'task', 'label', 'score', 'reason', 'action']}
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
      judgeWrong(client, run),
    ])}
  />
);

// Each judge with the tasks both it and the owner scored, of all time, and how often the owner agrees with its verdicts.
const Judges = ({ judges }: { judges: Scores['judges'] }): ReactNode => (
  <Section title={text('ui.kaizen.section', { section: 'judges' })}>
    <Listing
      columns={['judge', 'shared_tasks', 'agreement']}
      numbers={['shared_tasks', 'agreement']}
      empty={text('ui.kaizen.empty', { section: 'judges' })}
      rows={judges.map(({ judge, tasks, agreement }) => [
        judge,
        judge,
        String(tasks),
        agreement === null ? text('ui.kaizen.too-few') : percentText(agreement),
      ])}
    />
  </Section>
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
        dense
        columns={['cause', 'repo', 'surface', 'runs', 'score', 'issue', 'reason']}
        numbers={['runs', 'score']}
        empty={text('ui.kaizen.empty', { section: 'causes' })}
        rows={report.causes.map(({ repo, cause, surface, runs, score, issue, reason }) => [
          `${repo ?? ''} ${cause}`,
          cause,
          repo,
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

const RankedCauses = ({ client, since }: { client: Api; since: MeasureWindow }): ReactNode => (
  <Section title={text('ui.kaizen.section', { section: 'causes' })}>
    <Load
      key={`improvements ${since}`}
      queryKey={['improvements', { since }]}
      request={() => client.GET('/api/improvements', { params: { query: { since } } })}
    >
      {(report) => <Causes report={report} />}
    </Load>
  </Section>
);

// The picked window's rubric scores of the scope, then the ranked causes of every project, which wait for the scores above.
const Graded = ({
  client,
  since,
  scope,
  watched,
}: {
  client: Api;
  since: MeasureWindow;
  scope: ReturnType<typeof useMeasureQuery>;
  watched: string[];
}): ReactNode => {
  const read = useAnswer(['scores', { since, ...scope }], () =>
    client.GET('/api/scores', { params: { query: { since, ...scope } } }),
  );
  const scored = useOnceTrue(read.answered !== null);
  return (
    <>
      <Shown key={JSON.stringify(['scores', since, scope])} {...read}>
        {(scores) => (
          <ServerScoped
            names={[...new Set([...watched, ...scores.failed.flatMap(({ repo }) => (repo === null ? [] : [repo]))])]}
            refs={null}
            matched={scores.scorers.some(({ days }) => days.length > 0) || scores.failed.length > 0}
          >
            <Stack gap="xl">
              <RunTokens scores={scores} />
              <Section title={text('ui.kaizen.section', { section: 'rates' })}>
                <PassRates scores={scores} />
              </Section>
              <Section title={text('ui.kaizen.section', { section: 'failed' })}>
                <FailedRuns client={client} failed={scores.failed} />
              </Section>
              <Judges judges={scores.judges} />
            </Stack>
          </ServerScoped>
        )}
      </Shown>
      {scored && <RankedCauses client={client} since={since} />}
    </>
  );
};

// What the owner can do, then for the picked window and scope the rubric scores, plus the ranked causes of every project.
const Scores = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const [since, setSince] = useState<MeasureWindow>('7d');
  const scope = useMeasureQuery();
  const watchedNames = dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [];
  // The switch's height is its state's, so what stands below waits for it.
  const auto = useAnswer(['kaizen-auto'], () => client.GET('/api/kaizen-auto'));
  const switched = useOnceTrue(auto.answered !== null);
  return (
    <Stack gap="xl">
      <Group align="flex-end">
        <WindowPicker value={since} choose={setSince} />
      </Group>
      <KaizenCards client={client} since={since} />
      <KaizenAuto client={client} repos={watchedNames} />
      {switched && <Graded client={client} since={since} scope={scope} watched={watchedNames} />}
    </Stack>
  );
};

/**
 * Kaizen, on the tab the address names. Scores: the four things the owner can do, the switch that lets Kaizen work by itself, then for the picked window and filter scope each
 * rubric scorer's passed and failed runs per UTC day from `cedarloom scores`, the failed runs with the judge's reason and how often each judge agrees with the
 * owner; plus the unfiltered
 * ranked causes for the picked window with their proposal issues from `cedarloom improvements` (`cedarloom improvements`
 * takes no repository filter). Each read loads on its own and another window or filter asks the server again. Checks: the
 * scorers, to add, try and switch. Mishaps:
 * the causes of `cedarloom mishaps` of the filter's repositories, named as `watched` names them. Proposals: the
 * watcher's local proposals, to file, dismiss or restore. Choices made for you:
 * the defaults CedarLoom took in place of asking the owner. Triage: each repository's last triage of its open tickets. Only
 * the open tab reads.
 */
export const Kaizen = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const tab = useSearch({ from: '/kaizen', select: (search) => search.tab });
  return (
    <>
      <InNote>
        <Text size="sm">{text('ui.note.kaizen', { tab: tab ?? 'scores' })}</Text>
      </InNote>
      <ViewTabs
        tabs={['scores', 'checks', 'mishaps', 'proposals', 'choices', 'triage']}
        tab={tab}
        name={(one) => text('ui.kaizen.tab', { tab: one })}
        panels={{
          scores: <Scores client={client} watched={watched} />,
          checks: <ChecksView client={client} />,
          mishaps: <Mishaps client={client} watched={watched} />,
          proposals: <ProposalsView client={client} />,
          choices: <ChoicesView client={client} />,
          triage: <TriageView client={client} watched={watched} />,
        }}
      />
    </>
  );
};
