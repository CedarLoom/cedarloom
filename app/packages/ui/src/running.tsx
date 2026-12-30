import './running.css';
import './task-square.css';
import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import { StatusBadge } from './badge.tsx';
import { InNote, SidePane } from './frame.tsx';
import { Listing } from './listing.tsx';
import { LiveLog, openRunOf } from './live-log.tsx';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type Line, linesOf, openingOrder } from './running.ts';
import { stepText } from './run-progress.ts';
import { silenceText } from './silence-text.ts';
import { isStuck, longestSilence, type Silence } from './silence.ts';
import { type ItemKind, shortRepoOf, useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';
import { itemOf, jobKind, jobStatusText, workText } from './starts.tsx';
import { statusText } from './task.tsx';
import { OpenTaskButton } from './task-actions.tsx';
import { durationText, tokensText } from './task-format.ts';
import type { Task } from './task-measures.ts';
import { FilterSegments } from './task-square.tsx';
import { useNow, When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];
type Job = Watched['inProgress'][number];
type Journal = components['schemas']['RunList'];

const RUN_FILTERS = ['all', 'working', 'review', 'stuck'] as const;
type Filter = (typeof RUN_FILTERS)[number];

// How long before a job's start its worker may be recorded.
const SLACK_MS = 60_000;

// What a line shows of its job.
interface Shown {
  key: string;
  state: 'working' | 'review' | 'stuck' | 'finished' | 'other';
  badge: ReactNode;
  step: string;
  title: string;
  repo: string;
  numbers: readonly number[];
  kindAt: (index: number) => ItemKind;
  time: string;
  tokens: string | null;
  agent: string | null;
  model: string | null;
  silence: Silence;
  lastOutput: string | null;
  record: Task | undefined;
  live: ReturnType<typeof openRunOf>;
}

interface Sources {
  overview: Watched;
  tasks: readonly Task[] | null;
  journal: Journal | null;
  stuckMinutes: number | null;
  now: number;
}

// The newest task record of one of the job's issues or pull requests.
const recordOf = ({ repo, numbers }: Job, tasks: readonly Task[] | null): Task | undefined =>
  tasks
    ?.filter((task) => task.repo === repo && numbers.some((number) => number === task.issue || number === task.pr))
    .toSorted((a, b) => b.start.localeCompare(a.start))[0];

// The model that wrote the most of a worker's output.
const modelOf = (worker: Task['jobs'][number] | undefined): string | null =>
  worker?.tokens?.toSorted((a, b) => b.output_tokens - a.output_tokens)[0]?.model ?? null;

// The agent and model of the job's worker, as its task's record names them, else the agent of its run.
const workerOf = (job: Job, record: Task | undefined, run: Journal['runs'][number] | undefined) => {
  const worker = record?.jobs.findLast(({ start }) => Date.parse(start) >= Date.parse(job.started) - SLACK_MS);
  return { agent: worker?.agent ?? run?.agent ?? null, model: modelOf(worker) };
};

const tokensLine = ({ metrics: { tokens } }: Job): string | null =>
  tokens === undefined || tokens.used === null
    ? null
    : text('ui.home.tokens', {
        used: tokensText(tokens.used),
        limit: tokens.cap === null ? 'none' : tokensText(tokens.cap),
      });

const badgeOf = (state: Shown['state'], job: Job, silence: Silence): ReactNode => {
  if (state === 'finished') {
    return (
      <StatusBadge kind="live" status="shipped">
        {text('ui.home.state', { state })}
      </StatusBadge>
    );
  }
  if (state === 'other') {
    return (
      <StatusBadge kind="job" status={job.status}>
        {jobStatusText(job.status)}
      </StatusBadge>
    );
  }
  return (
    <StatusBadge kind="live" status={state}>
      {silenceText({ stuck: state === 'stuck', silence }) ?? text('ui.home.state', { state })}
    </StatusBadge>
  );
};

const stateOf = ({ job, ended }: Line, step: string, stuck: boolean): Shown['state'] => {
  if (ended) return 'finished';
  if (job.status !== 'running') return 'other';
  if (stuck) return 'stuck';
  return /review|recheck/.test(`${job.kind} ${step}`) ? 'review' : 'working';
};

// The open run whose output the side column follows, the job's own before its task has a record; none for an ended line.
const liveOf = ({ job, ended }: Line, record: Task | undefined, journal: Journal | null): Shown['live'] => {
  if (ended || journal === null) return null;
  const own = journal.runs.find(({ runId }) => runId === job.run);
  if (own !== undefined) return own.step === null ? null : { ...own, step: own.step };
  return record === undefined ? null : openRunOf(record, journal.runs);
};

const shownOf = (line: Line, { overview, tasks, journal, stuckMinutes, now }: Sources): Shown => {
  const { job } = line;
  const run = journal?.runs.find(({ runId }) => runId === job.run);
  const record = recordOf(job, tasks);
  const step = (run === undefined ? null : stepText(run)) ?? workText(job.kind);
  const silence = line.ended ? null : longestSilence(overview, [job], now);
  const state = stateOf(line, step, isStuck(silence, stuckMinutes));
  const [number] = job.numbers;
  return {
    key: job.job,
    state,
    badge: badgeOf(state, job, silence),
    step,
    title:
      job.titles.filter((title) => title !== '').join('; ') ||
      (record?.title ?? itemOf({ repo: job.repo, number: number ?? null })),
    repo: job.repo,
    numbers: job.numbers,
    kindAt: (index) => jobKind(job, index),
    time: durationText(Math.max(0, now - Date.parse(job.started))),
    tokens: tokensLine(job),
    ...workerOf(job, record, run),
    silence,
    lastOutput: job.lastOutput,
    record,
    live: liveOf(line, record, journal),
  };
};

// A project by its short name and each issue or pull request number, linked to its host, on one line where it fits.
export const ProjectLinks = ({
  repo,
  numbers,
  kindAt,
}: {
  repo: string;
  numbers: readonly number[];
  kindAt: (index: number) => ItemKind;
}): ReactNode => {
  const links = useLinks();
  return (
    <Text span size="sm" title={repo} className="home-target">
      <PageLink inherit href={links.page(repo, null)}>
        {shortRepoOf(repo)}
      </PageLink>
      {numbers.map((number, index) => (
        <span key={number}>
          {' '}
          <PageLink inherit href={links.page(repo, number, kindAt(index))}>{`#${String(number)}`}</PageLink>
        </span>
      ))}
    </Text>
  );
};

/** The title of a row, which opens its task in the side column. */
export const OpenTitle = ({ title, open }: { title: string; open: () => void }): ReactNode => (
  <Anchor component="button" type="button" className="home-open" size="sm" data-opens onClick={open}>
    {title}
  </Anchor>
);

/** A task beside its list: `children` say its state and facts, and the foot leads to its page. */
export const TaskPane = ({
  record,
  close,
  children,
}: {
  record: Task | undefined;
  close: () => void;
  children: ReactNode;
}): ReactNode => (
  <SidePane
    title={text('ui.home.task')}
    onClose={close}
    foot={record === undefined ? undefined : <OpenTaskButton record={record} />}
  >
    {/* The focus goes there, so Escape closes it. */}
    <Stack gap="sm" tabIndex={-1} ref={focusedInPlace}>
      {children}
    </Stack>
  </SidePane>
);

const silenceLine = ({ state, silence, lastOutput }: Shown): ReactNode => {
  if (state === 'finished') return null;
  if (state === 'stuck' && typeof silence === 'number') {
    return <Text size="sm">{text('ui.home.silent', { minutes: Math.floor(silence / 60_000) })}</Text>;
  }
  if (lastOutput === null) return <Text size="sm">{text('ui.factory.output-unknown')}</Text>;
  return (
    <Text size="sm">
      {text('ui.home.last-output')} <When time={lastOutput} />
    </Text>
  );
};

const Named = ({ column, value }: { column: 'tokens' | 'agent'; value: string | null }): ReactNode =>
  value === null ? null : (
    <Text size="sm">
      {text('ui.column', { column })}: {value}
    </Text>
  );

const RunPane = ({ shown, close }: { shown: Shown; close: () => void }): ReactNode => (
  <TaskPane record={shown.record} close={close}>
    <Group justify="space-between" gap="xs">
      {shown.badge}
      <Text size="sm" c="dimmed">
        {shown.step}, {shown.time}
      </Text>
    </Group>
    <div>
      <Text fw={600}>{shown.title}</Text>
      <Text size="sm">
        <ProjectLinks repo={shown.repo} numbers={shown.numbers} kindAt={shown.kindAt} />
      </Text>
    </div>
    {silenceLine(shown)}
    {shown.live !== null && <LiveLog runId={shown.live.runId} step={shown.live.step} />}
    <Named column="tokens" value={shown.tokens} />
    <Named
      column="agent"
      value={shown.agent === null ? null : [shown.agent, shown.model].filter((part) => part !== null).join(', ')}
    />
  </TaskPane>
);

// What started and ended since the list opened, in the line under the title, which moves nothing.
const Changes = ({ started, ended, show }: { started: number; ended: number; show: () => void }): ReactNode => (
  <InNote>
    <Group gap="xs" aria-live="polite">
      {started + ended > 0 && (
        <>
          <Text size="sm">{text('ui.home.changed', { started, ended })}</Text>
          <Button size="compact-sm" variant="default" onClick={show}>
            {text('ui.home.show-changed')}
          </Button>
        </>
      )}
    </Group>
  </InNote>
);

// The jobs in the order the list opened with, stuck first, kept once `settled`; `renew` opens it anew.
const useOpened = (overview: Watched, stuckMinutes: number | null, now: number, settled: boolean) => {
  const [opened, setOpened] = useState<readonly Job[] | null>(null);
  const stuck = (job: Job): boolean => isStuck(longestSilence(overview, [job], now), stuckMinutes);
  const order = (): Job[] => openingOrder(overview.inProgress, stuck);
  if (opened === null && settled) setOpened(order());
  return { ...linesOf(opened ?? order(), overview.inProgress), renew: () => setOpened(order()) };
};

// The table of the lines.
const Lines = ({
  shown,
  empty,
  pick,
}: {
  shown: readonly Shown[];
  empty: string;
  pick: (key: string) => void;
}): ReactNode => (
  <div className="home-running">
    <Listing
      dense
      columns={['state', 'step', 'task', 'repo', 'duration', 'tokens', 'agent', 'model']}
      wide={['agent', 'model']}
      empty={empty}
      rows={shown.map((line) => [
        line.key,
        line.badge,
        line.step,
        <OpenTitle title={line.title} open={() => pick(line.key)} />,
        <ProjectLinks repo={line.repo} numbers={line.numbers} kindAt={line.kindAt} />,
        line.time,
        line.tokens,
        line.agent,
        line.model,
      ])}
    />
  </div>
);

// Why the list is empty: its state filter, the project filter that hid every agent, or no agent at work.
const emptyOf = (filter: Filter, kept: number, every: number): Filter | 'scope' => {
  if (kept > 0) return filter;
  return every > 0 ? 'scope' : 'all';
};

/**
 * One line per agent at work, filtered by its state. The list opens with the stuck ones first, once `settled` says that
 * what makes one stuck is read; later no line moves by itself: an ended job keeps its line, and new ones are announced
 * until asked for.
 */
export const Running = ({
  keep,
  settled,
  ...sources
}: Omit<Sources, 'now'> & { keep: (ref: string) => boolean; settled: boolean }): ReactNode => {
  const now = useNow();
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { lines, started, renew } = useOpened(sources.overview, sources.stuckMinutes, now, settled);
  const from: Sources = { ...sources, now };
  const all = lines.filter(({ job }) => keep(job.repo)).map((line) => shownOf(line, from));
  const listed = all.filter(({ state }) => filter === 'all' || state === filter);
  const open = all.find(({ key }) => key === picked);
  const count = (state: Shown['state']): number => all.filter((shown) => shown.state === state).length;
  return (
    <Stack component="section" gap="xs" aria-labelledby="home-running">
      <Changes
        started={started.filter((job) => keep(job.repo)).length}
        ended={count('finished')}
        show={() => {
          renew();
          // The button goes, so the focus goes to the list it renewed.
          heading.current?.focus({ preventScroll: true });
        }}
      />
      <Group justify="space-between" gap="xs">
        <Title order={2} size="h4" id="home-running" tabIndex={-1} ref={heading}>
          {text('ui.home.running')}
        </Title>
        <FilterSegments
          options={RUN_FILTERS}
          value={filter}
          counts={{ all: all.length, working: count('working'), review: count('review'), stuck: count('stuck') }}
          className="home-filters"
          choose={setFilter}
        />
      </Group>
      <Lines
        shown={listed}
        empty={text('ui.home.none', { filter: emptyOf(filter, all.length, lines.length) })}
        pick={setPicked}
      />
      {open !== undefined && <RunPane key={open.key} shown={open} close={() => setPicked(null)} />}
    </Stack>
  );
};

/** The outcome of an ended task, as a badge. */
export const Outcome = ({ outcome }: { outcome: string }): ReactNode => (
  <StatusBadge kind="outcome" status={outcome}>
    {statusText(outcome)}
  </StatusBadge>
);
