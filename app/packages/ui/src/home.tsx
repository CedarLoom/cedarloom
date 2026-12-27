import './running.css';
import { endedInQueue, type Report, type SetupChecks, type WatcherRuns } from '@cedarloom/core';
import { Anchor, Box, Group, Paper, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { chartColor } from './chart-color.ts';
import { DayBars } from './day-bars.tsx';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { WithFindings } from './findings.tsx';
import { checkList } from './health-measures.ts';
import { type Trends, trendsOf } from './home-trends.ts';
import { shortRepoOf, useLinks } from './github-page.ts';
import { Empty, Listing } from './listing.tsx';
import { AttentionFailures, useAttentionAnswers } from './attention.tsx';
import { dataOf, Pending, Shown, useAnswer, useOnceTrue } from './load.tsx';
import { Scoped } from './repo-scope.tsx';
import { PullRequests } from './open-work.tsx';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { RowAction } from './row-action.tsx';
import { checkFix } from './row-actions.ts';
import { OpenTitle, Outcome, ProjectLinks, Running, TaskPane } from './running.tsx';
import { itemOf, START_COLUMNS, startCells } from './starts.tsx';
import { statusText } from './task.tsx';
import { costText, durationText, numberText } from './task-format.ts';
import { type Task, taskKey } from './task-measures.ts';
import { endOf } from './watcher-end.ts';
import { firstRound } from './watcher-light.ts';
import { LastPoll } from './watcher-state.tsx';
import { useWatcherLight, watcherWord } from './use-watcher.ts';
import { type WatchedRepos, watchesNone } from './watched-repos.ts';
import { useNow, When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// Merged in green and failed in orange in the chart; the other outcomes take the other colors in turn.
const MERGED = chartColor(0);
const FAILED = chartColor(2);
const OUTCOME_COLORS = new Map([
  ['merged', MERGED],
  ['failed', FAILED],
]);
const OTHER_COLORS = [1, 3, 4, 5].map(chartColor);

// The rows of the finished and held lists before Show all.
const FIRST = 10;
const REFRESH_MS = 60_000;

// A number on top of the page over what it counts, a dash until it is read, so a longer one moves no other.
const Fact = ({ value, label }: { value: string | null; label: string }): ReactNode => (
  <Text size="sm" span className="home-fact">
    <b>{value ?? '–'}</b> <span>{label}</span>
  </Text>
);

// What the tokens of `rows` cost, null before they are read or with no price among them.
const costOf = (rows: Report['tokens'] | null): number | null => {
  if (rows === null) return null;
  const costs = rows.flatMap(({ costUsd }) => (costUsd === null ? [] : [costUsd]));
  return rows.length > 0 && costs.length === 0 ? null : costs.reduce((sum, usd) => sum + usd, 0);
};

const money = (usd: number | null): string | null => (usd === null ? null : costText(usd));

// What ended in the last 24 hours, and what the tokens cost today, a day of UTC, and in the 7 days of the report.
const Facts = ({
  trends,
  spent,
  now,
}: {
  trends: Trends | null;
  spent: Report['tokens'] | null;
  now: number;
}): ReactNode => {
  const last = (outcome: string): string | null =>
    trends === null ? null : numberText(trends.outcomes.find((one) => one.outcome === outcome)?.days.at(-1) ?? 0);
  const today = new Date(now).toISOString().slice(0, 10);
  const [most = { repo: '', usd: 0 }] = [...Map.groupBy(spent ?? [], ({ repo }) => repo)]
    .flatMap(([repo, rows]) => (repo === null ? [] : [{ repo, usd: costOf(rows) ?? 0 }]))
    .toSorted((a, b) => b.usd - a.usd);
  return (
    <div id="overview-facts" className="home-facts">
      <Fact value={last('merged')} label={text('ui.home.fact', { fact: 'merged' })} />
      <Fact value={last('failed')} label={text('ui.home.fact', { fact: 'failed' })} />
      <Fact
        value={money(costOf(spent?.filter(({ day }) => day === today) ?? null))}
        label={text('ui.home.fact', { fact: 'today' })}
      />
      <Anchor
        c="inherit"
        underline="always"
        renderRoot={(props) => <Link to="/cost" search={{ tab: 'groups' }} {...props} />}
      >
        <Fact value={money(costOf(spent))} label={text('ui.home.fact', { fact: 'week' })} />
      </Anchor>
      {/* Its place is there before it is known, so a row it takes on a phone moves nothing. */}
      <div title={most.repo} style={{ visibility: most.usd === 0 ? 'hidden' : undefined }}>
        <Fact value={costText(most.usd)} label={text('ui.home.most', { repo: shortRepoOf(most.repo) })} />
      </div>
    </div>
  );
};

const titleOf = ({ title, repo, issue, pr }: Task): string => title ?? itemOf({ repo, number: issue ?? pr });

const Target = ({ task: { repo, issue, pr } }: { task: Task }): ReactNode => {
  const number = pr ?? issue;
  const kind = pr === null ? 'issue' : 'pullRequest';
  return <ProjectLinks repo={repo} numbers={number === null ? [] : [number]} kindAt={() => kind} />;
};

// The tasks that ended, newest first; a row opens its task in the side column.
const Finished = ({ tasks }: { tasks: readonly Task[] }): ReactNode => {
  const [picked, setPicked] = useState<string | null>(null);
  const ended = tasks
    .flatMap((task) =>
      task.outcome === null || task.end === null || endedInQueue(task)
        ? []
        : [{ task, key: taskKey(task), outcome: task.outcome, end: task.end }],
    )
    .toSorted((a, b) => b.end.localeCompare(a.end));
  const open = ended.find(({ key }) => key === picked);
  return (
    <Section id="overview-finished" title={text('ui.overview.section', { section: 'finished' })}>
      <ShowMore items={ended} count={FIRST}>
        {(first) => (
          <Listing
            columns={['outcome', 'task', 'repo', 'time']}
            empty={text('ui.empty')}
            rows={first.map(({ task, key, outcome, end }) => [
              key,
              <Outcome outcome={outcome} />,
              <OpenTitle title={titleOf(task)} open={() => setPicked(key)} />,
              <Target task={task} />,
              <When time={end} />,
            ])}
          />
        )}
      </ShowMore>
      <Anchor size="sm" renderRoot={(props) => <Link to="/tasks" {...props} />}>
        {text('ui.home.all-tasks')}
      </Anchor>
      {open !== undefined && (
        <TaskPane key={open.key} record={open.task} close={() => setPicked(null)}>
          <Group justify="space-between" gap="xs">
            <Outcome outcome={open.outcome} />
            <When time={open.end} />
          </Group>
          <div>
            <Text fw={600}>{titleOf(open.task)}</Text>
            <Text size="sm">
              <Target task={open.task} />
            </Text>
          </div>
        </TaskPane>
      )}
    </Section>
  );
};

const Item = ({ item, children }: { item: string; children: ReactNode }): ReactNode => (
  <Stack gap={2} miw={0} maw="100%">
    <Text size="sm" c="dimmed">
      {text('ui.overview.health', { item })}
    </Text>
    <Text component="div" fw={600}>
      {children}
    </Text>
  </Stack>
);

// The watcher's last end as its time, and below it the reason of one nobody planned, red when the line's level is error; a
// line without a time as itself.
const Ended = ({ line, planned }: { line: string; planned: boolean }): ReactNode => {
  const end = endOf(line);
  if (end === null) return line;
  return (
    <>
      <When time={end.time} />
      {!planned && end.reason !== '' && (
        <Text size="sm" fw={400} c={end.level === 'error' ? 'var(--cl-danger-text)' : 'dimmed'}>
          {end.reason}
        </Text>
      )}
    </>
  );
};

// When the watcher last looked for work, or for how long its first round after a start has, as the poll before says nothing of it.
const Looked = ({ runs, polled }: { runs: WatcherRuns | null; polled: string | null }): ReactNode => {
  const now = useNow();
  const since = runs?.running === true && firstRound(runs) ? (runs.began ?? runs.started) : null;
  return since === null ? (
    <Item item="polled">
      <LastPoll polled={polled} />
    </Item>
  ) : (
    <Item item="first">{text('ui.home.first', { duration: durationText(Math.max(0, now - Date.parse(since))) })}</Item>
  );
};

// Skipped checks and advice neither pass nor fail. The line below stays while all pass, so the card keeps its height.
const Checks = ({ checks, client }: { checks: SetupChecks['checks']; client: Api }): ReactNode => {
  const { problems, passed, ran } = checkList(checks);
  const [first] = problems;
  const links = useLinks();
  return (
    <Stack gap={4} align="flex-start">
      <StatusBadge kind="doctor" status={first?.status ?? (passed > 0 ? 'pass' : 'skipped')}>
        {text('ui.home.checks', { passed, total: ran })}
      </StatusBadge>
      <Group gap="xs" wrap="nowrap" maw="100%" fw={400} className="watcher-check">
        {first !== undefined && (
          <>
            <Text size="sm" truncate="end" maw="32rem" title={`${first.id}: ${first.text}`}>
              {`${first.id}: ${first.text}`}
            </Text>
            {/* Keyed by the check, so a refresh that puts another check first never shows this one's run. */}
            <RowAction
              key={first.id}
              client={client}
              fix={checkFix({ id: first.id, status: first.status, detail: first.text }, links)}
            />
          </>
        )}
        {problems.length > 1 && (
          <Anchor size="sm" renderRoot={(props) => <Link to="/health" {...props} />}>
            {text('ui.home.checks-more', { count: problems.length - 1 })}
          </Anchor>
        )}
      </Group>
    </Stack>
  );
};

// The watcher in the word and tone of its chip, from the same reads; a dash before the first.
const State = ({ watched, runs }: { watched: WatchedRepos; runs: WatcherRuns | null }): ReactNode => {
  const light = useWatcherLight(watched, useNow());
  if (light === null) return '–';
  return (
    <StatusBadge kind="light" status={light}>
      {watcherWord(light, runs)}
    </StatusBadge>
  );
};

// The watcher's state, then what the overview says of it; the rest stands on Health.
const Health = ({
  client,
  watched,
  health,
  checks,
  runs,
}: {
  client: Api;
  watched: WatchedRepos;
  health: Watched['health'];
  checks: SetupChecks | null;
  runs: WatcherRuns | null;
}): ReactNode => {
  const ended = runs?.runs.findLast(({ end }) => end !== null);
  return (
    <Paper id="overview-watcher" withBorder radius="lg" px="md" py="sm">
      <Group gap="xl" align="flex-start">
        <Item item="watcher">
          <State watched={watched} runs={runs} />
        </Item>
        {runs?.running === true && runs.started !== null && (
          <Item item="since">
            <When time={runs.started} />
          </Item>
        )}
        <Looked runs={runs} polled={runs?.polled ?? health.polled} />
        <Item item="workers">{String(health.maxWorkers)}</Item>
        {checks !== null && (
          <Item item="checks">
            <Checks checks={checks.checks} client={client} />
          </Item>
        )}
        {health.ended !== null && (
          <Item item="ended">
            <Ended line={health.ended} planned={ended?.planned === true} />
          </Item>
        )}
      </Group>
    </Paper>
  );
};

/** The overview's lists of the repositories in scope, but its start order; its health is the host's. */
const scopedOverview = (overview: Watched, keep: (ref: string) => boolean): Watched => ({
  ...overview,
  pullRequests: overview.pullRequests.filter(({ repo }) => keep(repo)),
  held: overview.held.filter(({ at }) => keep(at)),
});

/** The references of the items the overview lists. */
const overviewRefs = (overview: Watched): string[] => [
  ...overview.inProgress.map(({ repo }) => repo),
  ...overview.pullRequests.map(({ repo }) => repo),
  ...overview.held.map(({ at }) => at),
  ...overview.next.map(({ repo }) => repo),
];

// The lists under the counts, each of the repositories in scope.
const Lists = ({
  client,
  overview,
  keep,
  trends,
  answers: { tasks, thresholds, setup, runs },
  watched,
  journal,
}: {
  client: Api;
  overview: Watched;
  keep: (ref: string) => boolean;
  trends: Trends | null;
  answers: ReturnType<typeof useAttentionAnswers>;
  watched: WatchedRepos;
  journal: components['schemas']['RunList'] | null;
}): ReactNode => {
  const records = dataOf(tasks.answered)?.tasks ?? null;
  // The finished tasks stand above the watcher's lists, so both wait for them: nothing moves down once they are read.
  const read = useOnceTrue(tasks.answered !== null);
  return (
    <>
      <Running
        overview={overview}
        keep={keep}
        tasks={records}
        journal={journal}
        stuckMinutes={dataOf(thresholds.answered)?.stuckMinutes ?? null}
        settled={thresholds.answered !== null}
      />
      {read ? (
        <>
          {records !== null && <Finished tasks={records.filter(({ repo }) => keep(repo))} />}
          <Watcher
            client={client}
            overview={scopedOverview(overview, keep)}
            keep={keep}
            trends={trends}
            checks={dataOf(setup.answered)}
            runs={dataOf(runs.answered)}
            watched={watched}
            journal={journal}
          />
        </>
      ) : (
        <Pending reads={undefined} />
      )}
    </>
  );
};

/**
 * Why a read of its own failed, the command that adds a project where none is watched, the counts of what ended and what it
 * cost, then, once the overview answers, a line per agent at work, the tasks that ended, the owner's open pull requests, held
 * and next starts, the tasks that ended per day by outcome, and the watcher's health with the setup checks.
 */
export const Home = ({ client, watched: repos }: { client: Api; watched: WatchedRepos }): ReactNode => {
  // Also asks for the owner steps, which Home does not show, so the top bar counts them.
  const answers = useAttentionAnswers(client, true);
  const { overview, setup, runs } = answers;
  const journalRead = useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS);
  // Slow: the server answers with its last report while it reads a new one.
  const reportRead = useAnswer(['report', { since: '7d' }], () =>
    client.GET('/api/report', { params: { query: { since: '7d' } } }),
  );
  const now = useNow();
  const tasks = dataOf(answers.tasks.answered);
  const journal = dataOf(journalRead.answered);
  // The filter offers and counts the repositories of the tasks the counts and the chart count.
  const ended = tasks?.tasks.filter((task) => task.end !== null && !endedInQueue(task)) ?? null;
  const watched = dataOf(overview.answered);
  const refs = watched === null ? null : [...overviewRefs(watched), ...(ended ?? []).map(({ repo }) => repo)];
  return (
    <Stack>
      <AttentionFailures asked={[setup, answers.tasks, runs, journalRead, reportRead]} />
      {watchesNone(repos) && <NoProject link />}
      <Scoped refs={refs}>
        {(keep) => {
          const kept = ended?.filter(({ repo }) => keep(repo));
          const trends = kept === undefined ? null : trendsOf(kept, now);
          const spent = dataOf(reportRead.answered)?.tokens.filter(({ repo }) => keep(repo)) ?? null;
          return (
            <>
              <Facts trends={trends} spent={spent} now={now} />
              <Shown {...overview} reads="pulls">
                {(answer) => (
                  <Lists
                    client={client}
                    overview={answer}
                    keep={keep}
                    trends={trends}
                    answers={answers}
                    watched={repos}
                    journal={journal}
                  />
                )}
              </Shown>
            </>
          );
        }}
      </Scoped>
      <ExtensionSlotSection client={client} slot="home.widgets" contexts={[{}]} />
    </Stack>
  );
};

// The tasks that ended per day of the last 7, stacked by outcome; the chart's name holds each count.
const TasksPerDay = ({ trends: { days, outcomes } }: { trends: Trends }): ReactNode => {
  const title = text('ui.overview.section', { section: 'tasks' });
  const others = outcomes.map(({ outcome }) => outcome).filter((outcome) => !OUTCOME_COLORS.has(outcome));
  const series = outcomes.map(({ outcome, days: counts }) => ({
    name: statusText(outcome),
    color: OUTCOME_COLORS.get(outcome) ?? OTHER_COLORS[others.indexOf(outcome) % OTHER_COLORS.length] ?? MERGED,
    counts,
  }));
  const counted = days.map(
    (day, index) => `${day}: ${series.map(({ name, counts }) => `${name} ${String(counts[index])}`).join(', ')}`,
  );
  return (
    <Section id="overview-tasks" title={title}>
      {series.length === 0 ? (
        <Empty>{text('ui.empty')}</Empty>
      ) : (
        <Box maw={480}>
          <DayBars label={[title, ...counted].join('; ')} days={days} series={series} stacked weekly={false} />
        </Box>
      )}
    </Section>
  );
};

const Held = ({ starts }: { starts: Watched['held'] }): ReactNode => (
  <Section id="overview-held" title={text('ui.overview.section', { section: 'held' })}>
    <ShowMore items={starts} count={FIRST}>
      {(first) => (
        <Listing
          columns={['what', 'reason', 'time']}
          empty={text('ui.empty')}
          rows={first.map(({ at, reason, time }) => [
            `${at} ${time}`,
            <Anchor renderRoot={(props) => <Link to="/health/held" search={{ at, time, reason }} {...props} />}>
              {at}
            </Anchor>,
            <StatusBadge kind="start" status="held">
              {reason}
            </StatusBadge>,
            <When time={time} />,
          ])}
        />
      )}
    </ShowMore>
  </Section>
);

/** The next starts in scope, which keep their positions in the whole start order. */
export const Next = ({ starts, keep }: { starts: Watched['next']; keep: (ref: string) => boolean }): ReactNode => (
  <Section title={text('ui.overview.section', { section: 'next' })}>
    <ShowMore items={starts.flatMap((start, index) => (keep(start.repo) ? [{ start, index }] : []))} count={FIRST}>
      {(first) => (
        <Listing
          columns={START_COLUMNS}
          numbers={['position']}
          empty={text('ui.empty')}
          rows={first.map(({ start, index }) => [String(index), ...startCells(start, index)])}
        />
      )}
    </ShowMore>
  </Section>
);

const Watcher = ({
  client,
  overview,
  keep,
  trends,
  checks,
  runs,
  watched,
  journal,
}: {
  client: Api;
  overview: Watched;
  keep: (ref: string) => boolean;
  trends: Trends | null;
  checks: SetupChecks | null;
  runs: WatcherRuns | null;
  watched: WatchedRepos;
  journal: components['schemas']['RunList'] | null;
}): ReactNode => {
  const { health, pullRequests, held, next, findings } = overview;
  // The sections show only after the data loads, so a link to one scrolls there once, when they first show.
  useEffect(() => {
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <WithFindings findings={[...findings, ...(journal?.findings ?? [])]}>
      <PullRequests pulls={pullRequests} client={client} />
      <Held starts={held} />
      <Next starts={next} keep={keep} />
      {trends !== null && <TasksPerDay trends={trends} />}
      <Health client={client} watched={watched} health={health} checks={checks} runs={runs} />
    </WithFindings>
  );
};
