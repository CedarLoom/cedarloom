import './running.css';
import { endedInQueue, loginCommand, type OwnerSteps, type Report, shellLine } from '@cedarloom/core';
import { Anchor, Group, List, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { FactoryMap } from './factory-map.tsx';
import { factoryTasks } from './factory-map.ts';
import { WithFindings } from './findings.tsx';
import { endedToday, spentText, type Today } from './home-trends.ts';
import { type Links, shortRepoOf, useLinks } from './github-page.ts';
import { Listing } from './listing.tsx';
import { AttentionFailures, useAttentionAnswers } from './attention.tsx';
import { Pending, Shown, dataOf, refusalOf, useAnswer, useOnceTrue } from './load.tsx';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { text } from './message.ts';
import { CopyLine } from './copy-line.tsx';
import { SETUP_PROJECT } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { OpenTitle, Outcome, ProjectLinks, Running, TaskPane } from './running.tsx';
import { itemOf } from './starts.tsx';
import { numberText } from './task-format.ts';
import { type Task, taskKey } from './task-measures.ts';
import { type WatchedRepos, watchesNone } from './watched-repos.ts';
import { useNow, When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// The rows of the finished list before Show all.
const FIRST = 10;
const REFRESH_MS = 60_000;
// The refusals under which no read answers.
const UNREADABLE = new Set<string | undefined>(['command.missing', 'plugin.missing']);

// A number on top of the page over what it counts, a dash until it is read, so a longer one moves no other.
const Fact = ({ value, label }: { value: string | null; label: string }): ReactNode => (
  <Text size="sm" span className="home-fact">
    <b>{value ?? '–'}</b> <span>{label}</span>
  </Text>
);

// The dollars of the rows that have a price, what the repositories are ranked by.
const pricedUsd = (rows: Report['tokens']): number => rows.reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0);

// What ended in the last 24 hours, and what the tokens cost today, a day of UTC, and in the 7 days of the report.
const Facts = ({
  ended,
  spent,
  now,
}: {
  ended: Today | null;
  spent: Report['tokens'] | null;
  now: number;
}): ReactNode => {
  const today = new Date(now).toISOString().slice(0, 10);
  const [most = { repo: '', rows: [], usd: 0 }] = [...Map.groupBy(spent ?? [], ({ repo }) => repo)]
    .flatMap(([repo, rows]) => (repo === null ? [] : [{ repo, rows, usd: pricedUsd(rows) }]))
    .toSorted((a, b) => b.usd - a.usd);
  return (
    <div id="overview-facts" className="home-facts">
      <Fact value={ended === null ? null : numberText(ended.merged)} label={text('ui.home.fact', { fact: 'merged' })} />
      <Fact value={ended === null ? null : numberText(ended.failed)} label={text('ui.home.fact', { fact: 'failed' })} />
      <Fact
        value={spentText(spent?.filter(({ day }) => day === today) ?? null)}
        label={text('ui.home.fact', { fact: 'today' })}
      />
      <Anchor
        c="inherit"
        underline="always"
        renderRoot={(props) => <Link to="/cost" search={{ tab: 'groups' }} {...props} />}
      >
        <Fact value={spentText(spent)} label={text('ui.home.fact', { fact: 'week' })} />
      </Anchor>
      {/* Its place is there before it is known, so a row it takes on a phone moves nothing. */}
      <div title={most.repo} style={{ visibility: most.usd === 0 ? 'hidden' : undefined }}>
        <Fact value={spentText(most.rows)} label={text('ui.home.most', { repo: shortRepoOf(most.repo) })} />
      </div>
    </div>
  );
};

const titleOf = ({ title, repo, issue, pr }: Task): string => title ?? itemOf({ repo, number: issue ?? pr });

const Target = ({ task: { repo, issue, pr } }: { task: Task }): ReactNode => {
  const number = issue ?? pr;
  const kind = issue === null ? 'pullRequest' : 'issue';
  return <ProjectLinks repo={repo} numbers={number === null ? [] : [number]} kindAt={() => kind} />;
};

// The tasks that ended, newest first; a row opens its task in the side column.
const Finished = ({ tasks, keep }: { tasks: readonly Task[]; keep: (ref: string) => boolean }): ReactNode => {
  const [picked, setPicked] = useState<string | null>(null);
  const every = tasks
    .flatMap((task) =>
      task.outcome === null || task.end === null || endedInQueue(task)
        ? []
        : [{ task, key: taskKey(task), outcome: task.outcome, end: task.end }],
    )
    .toSorted((a, b) => b.end.localeCompare(a.end));
  const ended = every.filter(({ task }) => keep(task.repo));
  const open = ended.find(({ key }) => key === picked);
  return (
    <Section id="overview-finished" title={text('ui.overview.section', { section: 'finished' })}>
      <ShowMore items={ended} count={FIRST}>
        {(first) => (
          <Listing
            columns={['outcome', 'task', 'repo', 'time']}
            empty={text('ui.home.finished-empty', { filtered: every.length > 0 ? 'yes' : 'no' })}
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
      <Anchor className="lone-link" size="sm" renderRoot={(props) => <Link to="/tasks" {...props} />}>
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

// The factory map, the counts and the lists, each of the repositories in scope; the tasks that ended stand last.
const Lists = ({
  facts,
  overview,
  keep,
  answers: { tasks, thresholds },
  journal,
  journalRead,
}: {
  facts: ReactNode;
  overview: Watched;
  keep: (ref: string) => boolean;
  answers: ReturnType<typeof useAttentionAnswers>;
  journal: components['schemas']['RunList'] | null;
  journalRead: boolean;
}): ReactNode => {
  const records = dataOf(tasks.answered)?.tasks ?? null;
  // What follows waits for the finished tasks, so nothing moves down once they are read.
  const read = useOnceTrue(tasks.answered !== null);
  const stuckMinutes = dataOf(thresholds.answered)?.stuckMinutes ?? null;
  return (
    <WithFindings findings={[...overview.findings, ...(journal?.findings ?? [])]}>
      <FactoryMap
        overview={overview}
        keep={keep}
        tasks={records}
        journal={journal}
        stuckMinutes={stuckMinutes}
        settled={journalRead}
      />
      {facts}
      <Running
        overview={overview}
        keep={keep}
        tasks={records}
        journal={journal}
        stuckMinutes={stuckMinutes}
        settled={thresholds.answered !== null}
      />
      {read ? records !== null && <Finished tasks={records} keep={keep} /> : <Pending reads={undefined} />}
    </WithFindings>
  );
};

// gh's command where its words ask for it, else the step's page, which says how for each host.
const LoginWay = ({ step }: { step: OwnerSteps['steps'][number] }): ReactNode => {
  const command = loginCommand(step.reason);
  if (command !== null) return <CopyLine line={command} />;
  return 'page' in step ? (
    <Text size="sm">
      <Anchor inherit href={step.page}>
        {step.page}
      </Anchor>
    </Text>
  ) : (
    <CopyLine line={shellLine(step.command)} />
  );
};

// What to do while no project is watched, in order; the login and the command's install only while each is missing.
const FirstSteps = ({
  login,
  install = false,
}: {
  login: OwnerSteps['steps'][number] | undefined;
  install?: boolean;
}): ReactNode => (
  <Stack align="center">
    <Text>{text('ui.projects.none')}</Text>
    <List type="ordered" size="sm" spacing="sm">
      {login !== undefined && (
        <List.Item>
          {text('ui.home.step', { step: 'login' })}
          <LoginWay step={login} />
        </List.Item>
      )}
      {install && (
        <List.Item>
          {text('ui.home.step', { step: 'install' })}
          <CopyLine line="npm install --global @cedarloom/cli" />
        </List.Item>
      )}
      <List.Item>
        {text('ui.home.step', { step: 'setup' })}
        <CopyLine line={SETUP_PROJECT} />
      </List.Item>
      <List.Item>
        {text('ui.home.step', { step: 'start' })}
        <CopyLine line="cedarloom start" />
      </List.Item>
      <List.Item>
        {text('ui.home.step', { step: 'ready' })}
        <CopyLine line="cedarloom ready <owner/repo#n>" />
      </List.Item>
    </List>
  </Stack>
);

// The map and what stands below it, once the overview answers. The counts wait for it too, so the map pushes nothing
// down; where it failed they stand alone.
const Watching = ({
  keep,
  ended,
  spent,
  now,
  answers,
  journal,
  journalRead,
}: {
  keep: (ref: string) => boolean;
  ended: readonly Task[] | null;
  spent: Report['tokens'] | null;
  now: number;
  answers: ReturnType<typeof useAttentionAnswers>;
  journal: components['schemas']['RunList'] | null;
  journalRead: boolean;
}): ReactNode => {
  const facts = <Facts ended={ended === null ? null : endedToday(ended, now)} spent={spent} now={now} />;
  return (
    <Shown
      {...answers.overview}
      reads="pulls"
      failed={(alert) => (
        <>
          {alert}
          {facts}
        </>
      )}
    >
      {(answer) => (
        <Lists
          facts={facts}
          overview={answer}
          keep={keep}
          answers={answers}
          journal={journal}
          journalRead={journalRead}
        />
      )}
    </Shown>
  );
};

// The repositories the filter offers and counts: those of the map's tasks and of the tasks the counts count.
const refsOf = (watched: Watched, ended: readonly Task[] | null, at: { now: number; links: Links }): string[] =>
  [...factoryTasks(watched, { ...at, stuckMinutes: null }), ...(ended ?? [])].map(({ repo }) => repo);

/**
 * While no project is watched or the command or plugin is missing, the first steps. Else why a read of its own failed, then, once
 * the overview answers, the factory map, the counts of what ended and what it cost, a line per agent at work and the
 * tasks that ended.
 */
export const Home = ({ client, watched: repos }: { client: Api; watched: WatchedRepos }): ReactNode => {
  // Also asks for the owner steps, which Home does not show, so the top bar counts them.
  const answers = useAttentionAnswers(client, true);
  const { overview } = answers;
  const journalRead = useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS);
  // Slow: the server answers with its last report while it reads a new one.
  const reportRead = useAnswer(['report', { since: '7d' }], () =>
    client.GET('/api/report', { params: { query: { since: '7d' } } }),
  );
  const now = useNow();
  const links = useLinks();
  const tasks = dataOf(answers.tasks.answered);
  const journal = dataOf(journalRead.answered);
  // Whether a project is watched decides the whole page, so it waits for that list rather than change under the reader.
  if (repos.answered === null) return <Pending reads="repos" />;
  // Without the command or the plugin no read answers, the login's among them, so the steps stand without it and without
  // their errors.
  const refused = refusalOf(repos.answered)?.code;
  if (UNREADABLE.has(refused)) {
    return <FirstSteps login={undefined} install={refused === 'command.missing'} />;
  }
  if (watchesNone(repos)) {
    // The list waits for the owner steps, so its first one does not push the others down.
    if (answers.steps.answered === null) return <Pending reads={undefined} />;
    return (
      <Stack>
        <AttentionFailures asked={[answers.steps]} />
        <FirstSteps login={dataOf(answers.steps.answered)?.steps.find(({ kind }) => kind === 'login')} />
      </Stack>
    );
  }
  const ended = tasks?.tasks.filter((task) => task.end !== null && !endedInQueue(task)) ?? null;
  const watched = dataOf(overview.answered);
  const refs = watched === null ? null : refsOf(watched, ended, { now, links });
  return (
    <Stack>
      <AttentionFailures asked={[answers.tasks, journalRead, reportRead]} />
      <Scoped refs={refs}>
        {(keep) => (
          <Watching
            keep={keep}
            ended={ended?.filter(({ repo }) => keep(repo)) ?? null}
            spent={dataOf(reportRead.answered)?.tokens.filter(({ repo }) => keep(repo)) ?? null}
            now={now}
            answers={answers}
            journal={journal}
            journalRead={journalRead.answered !== null}
          />
        )}
      </Scoped>
      <ExtensionSlotSection client={client} slot="home.widgets" contexts={[{}]} />
    </Stack>
  );
};
