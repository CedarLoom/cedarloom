import type { SetupChecks } from '@cedarloom/core';
import { Anchor, Box, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { CapBar } from './cap-bar.tsx';
import { chartColor } from './chart-color.ts';
import { DayBars } from './day-bars.tsx';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { FactoryMap } from './factory-map.tsx';
import { WithFindings } from './findings.tsx';
import { checkList } from './health-measures.ts';
import { endedWithin, type Trends, trendsOf } from './home-trends.ts';
import { Empty, Listing } from './listing.tsx';
import { AttentionSummary, useAttention } from './attention.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { Sparkline } from './spark-line.tsx';
import { ShowAll } from './show-all.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { RowAction } from './row-action.tsx';
import { checkFix, pullFix } from './row-actions.ts';
import { ItemLink, itemOf, jobStatusText, START_COLUMNS, startCells, workText } from './starts.tsx';
import { statusText } from './task.tsx';
import { numberText, timeText } from './task-format.ts';
import type { Task } from './task-measures.ts';
import { endOf } from './watcher-end.ts';
import { LastPoll, WatcherState } from './watcher-state.tsx';
import { useNow, When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// Merged in green and failed in orange, in the tiles and the chart; the other outcomes take the other colors in turn.
const MERGED = chartColor(0);
const FAILED = chartColor(2);
const OUTCOME_COLORS = new Map([
  ['merged', MERGED],
  ['failed', FAILED],
]);
const OTHER_COLORS = [1, 3, 4, 5].map(chartColor);

// The rows of the merged and held lists before Show all.
const FIRST = 10;
const REFRESH_MS = 60_000;

// A tile: its count, a dash until it is known, what it compares the count with, and the section it leads to.
const Tile = ({
  tile,
  section,
  value,
  children,
}: {
  tile: 'progress' | 'waits' | 'merged' | 'failed';
  section: string;
  value: number | null;
  children?: ReactNode;
}): ReactNode => (
  <Paper
    component="a"
    href={`#overview-${section}`}
    withBorder
    radius="lg"
    p="md"
    c="inherit"
    style={{ textDecoration: 'none' }}
  >
    <Text size="sm" c="dimmed" fw={500}>
      {text('ui.home.tile', { tile })}
    </Text>
    <Text fz={32} fw={500} lh={1.2} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {value === null ? '–' : numberText(value)}
    </Text>
    <Group justify="space-between" gap="xs" mih={24}>
      {children}
    </Group>
  </Paper>
);

// The jobs in progress against the cap.
const ProgressTile = ({ overview }: { overview: Watched | null }): ReactNode => {
  if (overview === null) return <Tile tile="progress" section="progress" value={null} />;
  // A set-aside job holds no worker slot, so it does not count against the cap.
  const progress = overview.inProgress.filter(({ status }) => status !== 'waited out').length;
  const cap = overview.health.maxWorkers;
  return (
    <Tile tile="progress" section="progress" value={progress}>
      <Text size="sm" c="dimmed">
        {text('ui.home.cap', { cap: String(cap) })}
      </Text>
      {typeof cap === 'number' && (
        <CapBar
          used={progress}
          cap={cap}
          label={text('ui.home.tile', { tile: 'progress' })}
          value={text('ui.health.cap', { used: progress, cap })}
        />
      )}
    </Tile>
  );
};

// The overview and the trends stay null until their reads answer, so their tiles show no count rather than 0.
const Tiles = ({ overview, trends }: { overview: Watched | null; trends: Trends | null }): ReactNode => {
  const waits = overview?.pullRequests.filter(({ needsOwner }) => needsOwner !== null).length ?? null;
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }}>
      <ProgressTile overview={overview} />
      <Tile tile="waits" section="pulls" value={waits} />
      <Tile tile="merged" section="merged" value={trends?.merged.count ?? null}>
        {trends !== null && <Sparkline days={trends.merged.days} color={MERGED} />}
      </Tile>
      <Tile tile="failed" section="tasks" value={trends?.failed.count ?? null}>
        {trends !== null && (
          <>
            <Text size="sm" c="dimmed">
              {text('ui.home.before', { count: trends.failed.before })}
            </Text>
            <Sparkline days={trends.failed.days} color={FAILED} />
          </>
        )}
      </Tile>
    </SimpleGrid>
  );
};

const Item = ({ item, children }: { item: string; children: ReactNode }): ReactNode => (
  <Stack gap={2}>
    <Text size="sm" c="dimmed">
      {text('ui.overview.health', { item })}
    </Text>
    <Text component="div" fw={600}>
      {children}
    </Text>
  </Stack>
);

// The watcher's last end as its time, and its reason below, red when the line's level is error; a line without a time as itself.
const Ended = ({ line }: { line: string }): ReactNode => {
  const end = endOf(line);
  if (end === null) return line;
  return (
    <>
      <When time={end.time} />
      {end.reason !== '' && (
        <Text size="sm" fw={400} c={end.level === 'error' ? 'var(--cl-danger-text)' : 'dimmed'}>
          {end.reason}
        </Text>
      )}
    </>
  );
};

// Skipped checks and advice neither pass nor fail. The line below stays while all pass, so the card keeps its height.
const Checks = ({ checks, client }: { checks: SetupChecks['checks']; client: Api }): ReactNode => {
  const { problems, passed, ran } = checkList(checks);
  const [first] = problems;
  return (
    <Stack gap={4} align="flex-start">
      <StatusBadge kind="doctor" status={first?.status ?? (passed > 0 ? 'pass' : 'skipped')}>
        {text('ui.home.checks', { passed, total: ran })}
      </StatusBadge>
      <Group gap="xs" wrap="nowrap" fw={400} className="watcher-check">
        {first !== undefined && (
          <>
            <Text size="sm" truncate="end" maw="32rem" title={`${first.id}: ${first.text}`}>
              {`${first.id}: ${first.text}`}
            </Text>
            {/* Keyed by the check, so a refresh that puts another check first never shows this one's run. */}
            <RowAction
              key={first.id}
              client={client}
              fix={checkFix({ id: first.id, status: first.status, detail: first.text })}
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

// The watcher's health; `started` is when its run started, null while it does not run or before the status answers.
const Health = ({
  client,
  health,
  checks,
  started,
}: {
  client: Api;
  health: Watched['health'];
  checks: SetupChecks | null;
  started: string | null;
}): ReactNode => (
  <Paper id="overview-watcher" withBorder radius="lg" px="md" py="sm">
    <Group gap="xl" align="flex-start">
      <Item item="watcher">
        <WatcherState running={health.running} pid={health.pid} />
      </Item>
      {health.running && started !== null && (
        <Item item="since">
          <When time={started} />
        </Item>
      )}
      <Item item="polled">
        <LastPoll polled={health.polled} />
      </Item>
      <Item item="session">{health.sessionProvider}</Item>
      <Item item="workers">{String(health.maxWorkers)}</Item>
      {checks !== null && (
        <Item item="checks">
          <Checks checks={checks.checks} client={client} />
        </Item>
      )}
      {health.ended !== null && (
        <Item item="ended">
          <Ended line={health.ended} />
        </Item>
      )}
    </Group>
  </Paper>
);

// A running job's repository and each issue or pull request number linked to GitHub.
const JobTarget = ({
  repo,
  numbers,
  schedule,
}: {
  repo: string;
  numbers: readonly number[];
  schedule?: string | undefined;
}): ReactNode => (
  <>
    <ItemLink item={repo} />
    {numbers.map((number) => (
      <span key={number}>
        {' '}
        <ItemLink item={`${repo}#${String(number)}`}>{`#${String(number)}`}</ItemLink>
      </span>
    ))}
    {schedule === undefined ? '' : ` ${schedule}`}
  </>
);

const InProgress = ({ jobs }: { jobs: Watched['inProgress'] }): ReactNode => (
  <Section id="overview-progress" title={text('ui.overview.section', { section: 'progress' })}>
    <Listing
      columns={['kind', 'what', 'title', 'status', 'started']}
      empty={text('ui.empty')}
      rows={jobs.map((job) => [
        job.job,
        workText(job.kind),
        <JobTarget repo={job.repo} numbers={job.numbers} schedule={job.schedule} />,
        job.titles.join('; '),
        <StatusBadge kind="job" status={job.status}>
          {jobStatusText(job.status)}
        </StatusBadge>,
        <When time={job.started} />,
      ])}
    />
  </Section>
);

// A pull request's row key, its link and its title.
const pullCells = (pull: { repo: string; number: number; url: string; title: string }): [string, ReactNode, string] => [
  itemOf(pull),
  <Anchor href={pull.url}>{itemOf(pull)}</Anchor>,
  pull.title,
];

const PullRequests = ({ pulls, client }: { pulls: Watched['pullRequests']; client: Api }): ReactNode => (
  <Section id="overview-pulls" title={text('ui.overview.section', { section: 'pulls' })}>
    <Listing
      columns={['what', 'title', 'checks', 'merge', 'note', 'action']}
      empty={text('ui.empty')}
      rows={pulls.map((pull) => [
        ...pullCells(pull),
        <Stack gap={2}>
          <StatusBadge kind="checks" status={pull.checks}>
            {text('ui.checks', { checks: pull.checks })}
          </StatusBadge>
          {pull.botChecks.length > 0 && (
            <Text size="xs" c="dimmed">
              {text('ui.checks.bots', { checks: pull.botChecks.join(', ') })}
            </Text>
          )}
        </Stack>,
        <StatusBadge kind="merge" status={pull.mergeState}>
          {text('ui.merge-state', { state: pull.mergeState })}
        </StatusBadge>,
        pull.needsOwner ?? pull.watcher ?? '',
        <RowAction client={client} fix={pullFix(pull)} />,
      ])}
    />
  </Section>
);

const Merged = ({ since, pulls }: { since: string; pulls: Watched['merged'] }): ReactNode => (
  <Section
    id="overview-merged"
    title={text('ui.overview.merged', { since: Number.isNaN(Date.parse(since)) ? since : timeText(since) })}
  >
    <ShowAll items={pulls} count={FIRST}>
      {(first) => (
        <Listing
          columns={['what', 'title', 'merged']}
          empty={text('ui.empty')}
          rows={first.map((pull) => [...pullCells(pull), <When time={pull.mergedAt} />])}
        />
      )}
    </ShowAll>
  </Section>
);

/** The overview's items of the repositories in scope, but its start order; its health is the host's. */
const scopedOverview = (overview: Watched, keep: (ref: string) => boolean): Watched => ({
  ...overview,
  inProgress: overview.inProgress.filter(({ repo }) => keep(repo)),
  pullRequests: overview.pullRequests.filter(({ repo }) => keep(repo)),
  merged: overview.merged.filter(({ repo }) => keep(repo)),
  held: overview.held.filter(({ at }) => keep(at)),
  ready: overview.ready.filter(({ repo }) => keep(repo)),
});

/** The references of the items the overview lists. */
const overviewRefs = (overview: Watched): string[] => [
  ...overview.inProgress.map(({ repo }) => repo),
  ...overview.pullRequests.map(({ repo }) => repo),
  ...overview.merged.map(({ repo }) => repo),
  ...overview.held.map(({ at }) => at),
  ...overview.next.map(({ repo }) => repo),
];

/**
 * What needs the owner, from each read as it answers, as chips that open the Inbox; then tiles that count, each once its
 * read answers, and lead to the overview's sections, which show once the overview answers: the watcher's health with the
 * setup checks, its work in progress, the owner's open and merged pull requests, the tasks that ended per day by
 * outcome, held and next starts.
 */
export const Home = ({ client }: { client: Api }): ReactNode => {
  const attention = useAttention(client, true);
  const { answers } = attention;
  const { overview } = answers;
  const now = useNow();
  const tasks = dataOf(answers.tasks.answered);
  const journal = dataOf(useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS).answered);
  // The filter offers and counts the repositories of the tasks the tiles and the chart count.
  const ended = tasks === null ? null : endedWithin(tasks.tasks, now);
  const watched = dataOf(overview.answered);
  const refs = [...(watched === null ? [] : overviewRefs(watched)), ...(ended ?? []).map(({ repo }) => repo)];
  return (
    <Stack>
      <Paper withBorder radius="lg" p="md">
        <AttentionSummary client={client} attention={attention} excludeOverview />
      </Paper>
      <Scoped refs={watched === null && ended === null ? null : refs}>
        {(keep) => {
          const trends =
            ended === null
              ? null
              : trendsOf(
                  ended.filter(({ repo }) => keep(repo)),
                  now,
                );
          return (
            <>
              <Tiles overview={watched === null ? null : scopedOverview(watched, keep)} trends={trends} />
              <Shown {...overview} reads="pulls">
                {(answer) => (
                  <Watcher
                    client={client}
                    overview={scopedOverview(answer, keep)}
                    keep={keep}
                    trends={trends}
                    allTasks={tasks?.tasks.filter(({ repo }) => keep(repo)) ?? null}
                    checks={dataOf(answers.setup.answered)}
                    started={dataOf(answers.runs.answered)?.started ?? null}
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
  // The chart shows once the tasks answer, which may be after the tiles scrolled to the address's section.
  useEffect(() => {
    if (location.hash === '#overview-tasks') document.getElementById('overview-tasks')?.scrollIntoView();
  }, []);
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
    <ShowAll items={starts} count={FIRST}>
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
    </ShowAll>
  </Section>
);

// The next starts in scope keep their positions in the whole start order.
const Watcher = ({
  client,
  overview,
  keep,
  trends,
  allTasks,
  checks,
  started,
  journal,
}: {
  client: Api;
  overview: Watched;
  keep: (ref: string) => boolean;
  trends: Trends | null;
  allTasks: Task[] | null;
  checks: SetupChecks | null;
  started: string | null;
  journal: components['schemas']['RunList'] | null;
}): ReactNode => {
  const { since, health, inProgress, pullRequests, merged, held, next, findings } = overview;
  // The sections show only after the data loads, so a link to one scrolls there once, when they first show.
  useEffect(() => {
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <WithFindings findings={[...findings, ...(journal?.findings ?? [])]}>
      <FactoryMap overview={overview} tasks={allTasks} journal={journal} />
      <Health client={client} health={health} checks={checks} started={started} />
      <InProgress jobs={inProgress} />
      <PullRequests pulls={pullRequests} client={client} />
      <Merged since={since} pulls={merged} />
      {trends !== null && <TasksPerDay trends={trends} />}
      <Held starts={held} />
      <Section title={text('ui.overview.section', { section: 'next' })}>
        <Listing
          columns={START_COLUMNS}
          numbers={['position']}
          empty={text('ui.empty')}
          rows={next.flatMap((start, index) =>
            keep(start.repo) ? [[String(index), ...startCells(start, index)]] : [],
          )}
        />
      </Section>
    </WithFindings>
  );
};
