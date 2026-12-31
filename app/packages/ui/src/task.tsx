import { isRunOf, type Phase, PHASES, phaseTime, roundsOf, statusOf, type TaskOpened } from '@cedarloom/core';
import { PageLink } from './page-link.tsx';
import { useLinks } from './github-page.ts';
import { Anchor, Box, Button, Group, Stack, Tabs, Text, Title } from '@mantine/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, type RefObject, useRef } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { AddToBench } from './bench-add.tsx';
import { useProjectMatrix } from './project-read.ts';
import { type ProjectMatrixData, type MatrixTask, matrixTaskOf, type RunningJob } from './project-matrix.ts';
import { TaskAction } from './task-actions.tsx';
import { HoldTask } from './hold-task.tsx';
import { ModelOverride } from './model-override.tsx';
import { CapChange } from './cap-change.tsx';
import { chartColor } from './chart-color.ts';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { Empty, Listing } from './listing.tsx';
import { dataOf, Failed, focused, useAnswer, useFailureOf } from './load.tsx';
import { language, text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerScoreMenu, scoredRef, useRecentScores } from './owner-score.tsx';
import { PullLink } from './pull-link.tsx';
import { ScoreBreakdown } from './score-breakdown.tsx';
import { taskPageLinks } from './score-parts.ts';
import { ScoreTask } from './score-task.tsx';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { costSumText, durationText, numberText, percentText, tokensText } from './task-format.ts';
import {
  hoursToMerge,
  jobCosts,
  jobTokens,
  outliersOf,
  phaseTokens,
  scoreCosts,
  stepSpend,
  type FullTask,
  type Task,
  taskKey,
  tokensOf,
} from './task-measures.ts';
import { TaskArtifacts } from './task-artifacts.tsx';
import { TaskEvents } from './task-events.tsx';
import { LiveLog, openRunOf } from './live-log.tsx';
import { RetryTask } from './retry-task.tsx';
import { TaskLive, TaskSpec } from './task-live.tsx';
import { type OpenedRead, useRecentTasks } from './task-reads.ts';
import { LoadRuns, TaskRuns } from './task-runs.tsx';
import { type AgentStop, StopAgent, useAgentStop } from './stop-agent.tsx';
import { TellAgent } from './tell-agent.tsx';
import { TakenNotice, TakeTask } from './take-task.tsx';
import { TryChange } from './try-change.tsx';
import { type Bar, spansOf, timelineOf } from './task-timeline.ts';
import { Answer, LastOutput } from './task-verdict.tsx';
import { TASK_TABS, type TaskTab } from './view-search.ts';

/** A task's status: its outcome, or Running or Waiting for you while it has none. */
export const statusText = (status: string): string =>
  text('ui.tasks.outcome', { key: status.replaceAll(' ', '_'), outcome: status });

const percent = (fraction: number): string => `${String(fraction * 100)}%`;

// Bars on a track of the task's time, filled in `color` without labels; a bar with a label shows it, and the track without
// labels is hidden from readers.
const Track = ({
  bars,
  color,
  label,
}: {
  bars: readonly Bar[];
  color?: string;
  label?: (bar: Bar) => string;
}): ReactNode => (
  <Box
    pos="relative"
    // Each labeled bar gets its own row, so the labels of close gaps never overlap.
    h={label === undefined ? 12 : 20 * bars.length}
    w="100%"
    miw={{ base: 0, md: 240 }}
    // A label may run past its bar, so a short gap still shows its length.
    style={{ overflow: label === undefined ? 'hidden' : 'visible' }}
    bg={label === undefined ? 'var(--cl-line)' : 'transparent'}
    aria-hidden={label === undefined}
  >
    {bars.map((bar, index) => (
      <Box
        // Two reviews after one CI round share their start.
        key={index}
        pos="absolute"
        top={label === undefined ? 0 : 20 * index}
        h={label === undefined ? '100%' : 20}
        bg={color ?? 'transparent'}
        style={{
          left: percent(bar.from),
          width: `max(2px, ${percent(bar.to - bar.from)})`,
          border: label === undefined ? undefined : '1px dashed var(--mantine-color-dimmed)',
        }}
      >
        {label !== undefined && (
          // A label runs away from the nearer end of the track, so it stays inside the chart.
          <Text
            size="xs"
            px={4}
            pos="absolute"
            style={{ whiteSpace: 'nowrap', ...(bar.from > 1 - bar.to ? { right: 0 } : { left: 0 }) }}
          >
            {label(bar)}
          </Text>
        )}
      </Box>
    ))}
  </Box>
);

const idleText = (bar: Bar): string => text('ui.tasks.idle', { time: durationText(bar.ms) });

const timeOf = (bars: readonly Bar[]): string => durationText(bars.reduce((sum, { ms }) => sum + ms, 0));

// Why a task has no phase yet: the issues that block it, its hold, or its wait in the start order.
const noPhaseText = (task: Task, card: MatrixTask | undefined): string => {
  if (card !== undefined && card.blockers.length > 0) {
    const blockers = new Intl.ListFormat(language).format(card.blockers.map(({ ref }) => ref));
    return text('ui.task.timeline.empty', { why: 'blocked', blockers });
  }
  if (card?.state === 'queued' && card.detail !== null) {
    return text('ui.task.timeline.empty', { why: 'held', reason: card.detail });
  }
  return text('ui.task.timeline.empty', { why: statusOf(task) === 'queued' ? 'queued' : 'none' });
};

// A lane per role that has a phase, with its time and its bars, then the gaps in which the task sat idle; a task without
// a phase says why instead.
const Lanes = ({ task, card, now }: { task: FullTask; card: MatrixTask | undefined; now: number }): ReactNode => {
  const { lanes, idle } = timelineOf(task, now);
  if (lanes.every(({ bars }) => bars.length === 0)) return <Empty>{noPhaseText(task, card)}</Empty>;
  return (
    <Listing
      columns={['phase', 'time', 'timeline']}
      numbers={['time']}
      rows={[
        // A lane keeps its color when another has no bar.
        ...lanes.flatMap(({ lane, bars }, index): [string, ...ReactNode[]][] =>
          bars.length === 0
            ? []
            : [
                [
                  lane,
                  text('ui.tasks.phase', { phase: lane }),
                  timeOf(bars),
                  <Track bars={bars} color={chartColor(index)} />,
                ],
              ],
        ),
        ...(idle.length === 0
          ? []
          : [
              [
                'wait',
                text('ui.tasks.phase', { phase: 'wait' }),
                timeOf(idle),
                <Track bars={idle} label={idleText} />,
              ] as const,
            ]),
      ]}
    />
  );
};

// Each phase the task spent time in: its time, marked when over twice its typical time in the repository, that typical
// time, its share of time and tokens, then the phases that cost the score's time part its points; the owner's wait apart,
// as owner time, not agent time.
const Phases = ({ task, typical, now }: Pick<Detail, 'task' | 'typical' | 'now'>): ReactNode => {
  const tokens = phaseTokens(task);
  const slow = outliersOf(task, typical, now);
  const shown = PHASES.filter((phase) => (task.shares.time[phase] ?? 0) > 0 || spansOf(task, phase).length > 0);
  const costs = scoreCosts(task);
  const row = (phase: Phase): [string, ...ReactNode[]] => {
    const spent = tokens[phase];
    return [
      phase,
      text('ui.tasks.phase', { phase }),
      <Group gap="xs" wrap="nowrap">
        {durationText(phaseTime(task, phase, now))}
        {slow.includes(phase) && (
          <StatusBadge kind="phase" status="slow">
            {text('ui.tasks.slow')}
          </StatusBadge>
        )}
      </Group>,
      durationText(typical[phase] ?? null),
      percentText(task.shares.time[phase] ?? 0),
      spent === undefined ? '' : tokensText(spent),
    ];
  };
  const columns = ['phase', 'time', 'typical', 'share', 'tokens'] as const;
  const numbers = ['time', 'typical', 'share', 'tokens'] as const;
  return (
    <>
      <Section title={text('ui.tasks.section', { section: 'phases' })}>
        <Listing columns={columns} numbers={numbers} rows={shown.filter((phase) => phase !== 'owner').map(row)} />
        {costs.length > 0 && (
          <Text>
            {text('ui.tasks.costs', {
              phases: new Intl.ListFormat(language).format(costs.map((phase) => text('ui.tasks.phase', { phase }))),
            })}
          </Text>
        )}
      </Section>
      {shown.includes('owner') && (
        <Section title={text('ui.tasks.section', { section: 'owner' })}>
          <Listing columns={columns} numbers={numbers} rows={[row('owner')]} />
        </Section>
      )}
    </>
  );
};

// The issue and the pull request of the task, then the files its runs recorded.
const Artifacts = ({ task, client }: { task: Task; client: Api }): ReactNode => {
  const links = useLinks();
  return task.issue === null && task.pr === null ? (
    <Empty>{text('ui.empty')}</Empty>
  ) : (
    <Stack gap="lg">
      <Group>
        {task.issue !== null && (
          <PageLink href={links.page(task.repo, task.issue, 'issue')}>
            {text('ui.tasks.link', { kind: 'issue', item: itemOf({ repo: task.repo, number: task.issue }) })}
          </PageLink>
        )}
        {task.pr !== null && (
          <PageLink href={links.page(task.repo, task.pr, 'pullRequest')}>
            {text('ui.tasks.link', { kind: 'pr', item: itemOf({ repo: task.repo, number: task.pr }) })}
          </PageLink>
        )}
      </Group>
      {/* The Runs tab stays mounted and reads the runs as its Refresh select says. */}
      <LoadRuns task={task} client={client} every={null}>
        {(runs) => <TaskArtifacts runs={runs} client={client} />}
      </LoadRuns>
    </Stack>
  );
};

// Each worker of the task: its agent, the models and hashed accounts its tokens went to, its tokens and cost; then each step's.
const Metadata = ({ task }: { task: FullTask }): ReactNode => (
  <Stack gap="lg">
    <Listing
      columns={['kind', 'agent', 'model', 'account', 'tokens', 'cost']}
      numbers={['tokens', 'cost']}
      empty={text('ui.empty')}
      rows={task.jobs.map((job, index): [string, ...ReactNode[]] => [
        String(index),
        job.kind,
        job.agent ?? text('ui.tasks.none'),
        [...new Set(job.tokens?.map(({ model }) => model))].join(', ') || text('ui.tasks.none'),
        [...new Set(job.tokens?.flatMap(({ account }) => (account === null ? [] : [account])))].join(', ') ||
          text('ui.tasks.none'),
        tokensText(jobTokens(job)),
        costSumText(jobCosts(job)),
      ])}
    />
    <Section title={text('ui.tasks.section', { section: 'step_costs' })}>
      <Listing
        columns={['step', 'tokens', 'cost']}
        numbers={['tokens', 'cost']}
        empty={text('ui.empty')}
        rows={stepSpend(task).map(([step, tokens, costs]): [string, ...ReactNode[]] => [
          step,
          step,
          tokensText(tokens),
          costSumText(costs),
        ])}
      />
    </Section>
  </Stack>
);

type RubricFailure = components['schemas']['RubricScores']['failed'][number];

type Detail = {
  task: FullTask;
  typical: TaskOpened['typical'];
  read: OpenedRead;
  now: number;
  back: () => void;
  client: Api;
  defaultTab?: TaskTab;
  rubricFailed?: readonly RubricFailure[];
};

// The actions on a task's page: adding an issue to a bench suite, scoring an issue or pull request, and the owner's own score.
const TaskActions = ({ task, client }: { task: Task; client: Api }): ReactNode => {
  const scores = useRecentScores(client);
  const target = task.issue ?? task.pr;
  if (target === null) return null;
  const ref = `${task.repo}#${String(target)}`;
  return (
    <>
      {task.issue !== null && <AddToBench client={client} issue={`${task.repo}#${String(task.issue)}`} />}
      <ScoreTask key={ref} client={client} task={ref} />
      {scoredRef(task) !== null && (
        <OwnerScoreMenu key={`mine ${ref}`} client={client} task={ref} scores={scores} size="compact-sm" />
      )}
    </>
  );
};

// The history of the task, over the longest window History reads, which names no issue of an outside tracker.
const HistoryLink = ({ task }: { task: Task }): ReactNode => {
  const number = (task.tracker === null ? task.issue : null) ?? task.pr;
  if (number === null) return null;
  const search = { task: itemOf({ repo: task.repo, number }), since: '90d' } as const;
  return (
    <Anchor className="lone-link" renderRoot={(props) => <Link to="/history" search={search} {...props} />}>
      {text('ui.view', { view: 'history' })}
    </Anchor>
  );
};

// The issue's title over its reference, or the reference alone, and its GitHub page.
const TaskTitle = ({
  task,
  title,
  heading,
}: {
  task: Task;
  title: string | null;
  heading: RefObject<HTMLElement | null>;
}): ReactNode => {
  const links = taskPageLinks(useLinks(), task);
  const primaryGithub = links.pr ?? links.issue ?? links.repo;
  const ref = itemOf({ repo: task.repo, number: task.issue ?? task.pr });
  return (
    <Stack gap={4}>
      <Title order={2} tabIndex={-1} ref={(node) => void (heading.current = node)}>
        {title ?? ref}
      </Title>
      <Group gap="md">
        {title !== null && <Text c="dimmed">{ref}</Text>}
        {primaryGithub !== null && (
          <Anchor className="lone-link" href={primaryGithub}>
            {text('ui.details.github')}
          </Anchor>
        )}
        <HistoryLink task={task} />
        {task.pr !== null && links.pr !== null && (
          <PullLink className="lone-link" repo={task.repo} number={task.pr}>
            {text('ui.pull.page')}
          </PullLink>
        )}
      </Group>
    </Stack>
  );
};

// The agent at work on the task, else the one stopped here: its button stays and says so once the matrix holds it no more.
export const agentOf = (task: Task, card: MatrixTask | undefined, { stopped }: AgentStop): RunningJob | null => {
  const refs = new Set([task.issue, task.pr].map((number) => `${task.repo}#${String(number)}`.toLowerCase()));
  return card?.running ?? stopped.findLast((job) => refs.has(job.task.toLowerCase())) ?? null;
};

// What can be done with the task: its token limit and next step where the matrix holds it, its scores, its retry, a note to
// its agent, its take over or give back, and the stop of it.
const HeaderActions = ({
  task,
  card,
  client,
  stop,
}: {
  task: Task;
  card: MatrixTask | undefined;
  client: Api;
  stop: AgentStop;
}): ReactNode => (
  <>
    {card !== undefined && <CapChange client={client} task={card} />}
    <Group align="flex-start" gap="xs" className="task-actions">
      {card !== undefined && <TaskAction task={card} />}
      {card !== undefined && <HoldTask client={client} task={card} />}
      <TaskActions task={task} client={client} />
      {/* No merge or close ended its pull request. */}
      {task.pr !== null && task.outcome !== 'merged' && task.outcome !== 'closed' && (
        <TryChange pull={itemOf({ repo: task.repo, number: task.pr })} />
      )}
      <RetryTask
        key={`${task.repo}#${task.issue ?? task.pr}`}
        task={task}
        card={card}
        client={client}
        home={stop.home}
      />
      <TellAgent job={card?.running ?? null} client={client} home={stop.home} />
      <TakeTask task={task} client={client} home={stop.home} />
      <StopAgent job={agentOf(task, card, stop)} stop={stop} />
    </Group>
  </>
);

/** The task's state as the matrix holds it, or its record's status where it does not. */
export const TaskState = ({ task, matrix }: { task: Task; matrix: InMatrix }): ReactNode =>
  matrix?.card === undefined ? (
    <StatusBadge kind="outcome" status={statusOf(task)}>
      {statusText(statusOf(task))}
    </StatusBadge>
  ) : (
    <TaskLive task={matrix.card} data={matrix.data} />
  );

// The task's title, reference and GitHub page; then its state as the matrix holds it, or its record's status where it
// does not; then its actions, and its issue's Goal and Done when items.
const TaskHeader = ({
  task,
  matrix,
  back,
  client,
}: {
  task: Task;
  matrix: InMatrix;
  back: () => void;
  client: Api;
}): ReactNode => {
  const card = matrix?.card;
  const stop = useAgentStop(client);
  return (
    <>
      {stop.dialog}
      {/* The button that opened the task is gone: focus moves into the task. */}
      <Button variant="subtle" onClick={back} ref={focused}>
        {text('ui.tasks.back')}
      </Button>
      <TaskTitle task={task} title={card?.title ?? task.title} heading={stop.home} />
      <Answer task={task} state={<TaskState task={task} matrix={matrix} />} />
      <TakenNotice task={task} client={client} />
      <HeaderActions task={task} card={card} client={client} stop={stop} />
      {task.issue !== null && task.end === null && (
        <Box mih={56}>
          <TaskModel task={task} issue={task.issue} client={client} />
        </Box>
      )}
      {card !== undefined && <TaskSpec task={card} />}
    </>
  );
};

// The issue as the watcher keys it where it is the one start of the task's issue, else null.
const startRef = (starts: readonly { issue?: string | null }[], task: Task, issue: number): string | null => {
  const own = `${task.repo}#${String(issue)}`.toLowerCase();
  const matched = starts.filter((start) => start.issue?.toLowerCase() === own);
  return (matched.length === 1 ? matched[0]?.issue : null) ?? null;
};

// The Model control of a task's issue, as the watcher keys it: the owner/repo#n of its one start in the start order. A
// task that waits for no such start has none: its override is set in the queue or with `cedarloom model set`.
const TaskModel = ({ task, issue, client }: { task: Task; issue: number; client: Api }): ReactNode => {
  const { answered } = useAnswer(['queue'], () => client.GET('/api/queue'));
  // A failed refresh keeps the last read, so the form's unsent picks stay mounted.
  const read = dataOf(answered)?.starts;
  const last = useRef(read);
  const starts = read ?? last.current;
  last.current = starts;
  const failure = useFailureOf()(answered);
  if (failure !== null && starts === undefined) return <Failed message={failure} focus={false} />;
  if (starts === undefined)
    return (
      <Text size="sm" c="dimmed">
        {text('ui.model.reading')}
      </Text>
    );
  const ref = startRef(starts, task, issue);
  if (ref === null)
    return (
      <Text size="sm" c="dimmed">
        {text('ui.model.not-waiting')}
      </Text>
    );
  return (
    <>
      {failure !== null && <Failed message={failure} focus={false} />}
      <ModelOverride client={client} issue={ref} />
    </>
  );
};

// The matrix and its card of this task, by its issue or its pull request; null while it loads, card
// undefined where it holds none, or only one of a newer task of the same issue or pull request.
type InMatrix = { data: ProjectMatrixData; card: MatrixTask | undefined } | null;

export const useMatrixTask = (task: Task, tasks: readonly Task[], client: Api): InMatrix => {
  const data = useProjectMatrix(client, tasks);
  if (data === null) return null;
  const card = [task.issue, task.pr]
    .flatMap((number) => (number === null ? [] : [matrixTaskOf(data, task.repo, number)]))
    .find((found) => found?.taskId === taskKey(task));
  return { data, card };
};

// The matrix card of a task its page read alone: the recent tasks need not hold it, as it can have ended earlier.
const useOpenedMatrix = (task: Task, client: Api): InMatrix => {
  const recent = dataOf(useRecentTasks(client).answered)?.tasks ?? [];
  return useMatrixTask(task, [task, ...recent], client);
};

// A task's score, time to merge, rounds, tokens and cost in a line; a running worker's cost is not known yet.
const TaskSummary = ({ task, running }: { task: FullTask; running: boolean }): ReactNode => {
  const hours = hoursToMerge(task);
  const costs = [...task.jobs.flatMap(jobCosts), ...(running ? [null] : [])];
  return (
    <Text size="sm">
      {text('ui.tasks.summary', {
        score: numberText(task.score),
        toMerge: durationText(hours === null ? null : hours * 3_600_000),
        rounds: String(roundsOf(task)),
        tokens: tokensText(tokensOf(task)),
        cost: costSumText(costs),
      })}
    </Text>
  );
};

// A task's score, time to merge, rounds, tokens and cost, its score's parts, and its time per phase against the typical one.
const Scores = ({
  task,
  typical,
  now,
  client,
  matrix,
  rubricFailed,
}: Pick<Detail, 'task' | 'typical' | 'now' | 'client'> & {
  matrix: InMatrix;
  rubricFailed: readonly RubricFailure[];
}): ReactNode => (
  <Stack gap="lg">
    <TaskSummary task={task} running={(matrix?.card?.running ?? null) !== null} />
    <ScoreBreakdown client={client} task={task} rubricFailed={rubricFailed} />
    <Phases task={task} typical={typical} now={now} />
  </Stack>
);

// How often the Task detail page reads the open runs for the risk class its slot matches.
const RUNS_MS = 60_000;

// The `task.detail` slot, matched against the task's repository, status and, while a run of the watcher's journal is
// open for its issue or pull request, that run's risk class.
type JournalRun = components['schemas']['RunList']['runs'][number];

const TaskSlot = ({ task, runs, client }: { task: Task; runs: readonly JournalRun[]; client: Api }): ReactNode => {
  const run = runs.find((one) => isRunOf(task, one));
  const status = statusOf(task).replaceAll(' ', '-');
  const context = run?.risk == null ? { repo: task.repo, status } : { repo: task.repo, status, risk: run.risk };
  return <ExtensionSlotSection client={client} slot="task.detail" contexts={[context]} />;
};

// The open tab, kept in the address, the view's first one as none, and how to pick another.
const useTaskTab = (first: TaskTab): [TaskTab, (value: string | null) => void] => {
  const tab = useSearch({ strict: false, select: (search) => ('tab' in search ? search.tab : undefined) });
  const navigate = useNavigate();
  const pick = (value: string | null): void => {
    const picked = TASK_TABS.find((one) => one === value);
    void navigate({
      to: '.',
      search: (prev) => ({ ...prev, tab: picked === first ? undefined : picked }),
      replace: true,
      resetScroll: false,
    });
  };
  return [TASK_TABS.find((one) => one === tab) ?? first, pick];
};

// What the open run of the task puts out now.
const RunningLog = ({ task, runs }: { task: Task; runs: readonly JournalRun[] }): ReactNode => {
  const running = openRunOf(task, runs);
  return (
    running !== null && (
      <Box w="100%">
        <LiveLog runId={running.runId} step={running.step} />
      </Box>
    )
  );
};

/**
 * A task's outcome and, for a task of an issue or pull request, the actions to add it to a bench suite or score it,
 * then tabs of its timeline, runs, scores, artifacts and metadata; its phase times compare with the
 * `typical` ones of its repository; `read` asks for it again, and `back` returns to the list.
 */
export const TaskDetail = ({
  task,
  typical,
  read,
  now,
  back,
  client,
  defaultTab = 'timeline',
  rubricFailed = [],
}: Detail): ReactNode => {
  const matrix = useOpenedMatrix(task, client);
  const journalRuns = dataOf(useAnswer(['journal'], () => client.GET('/api/journal'), RUNS_MS).answered)?.runs ?? [];
  const [tab, pick] = useTaskTab(defaultTab);
  return (
    <Stack align="flex-start">
      <TaskHeader task={task} matrix={matrix} back={back} client={client} />
      <LastOutput task={task} client={client} />
      <RunningLog task={task} runs={journalRuns} />
      <Tabs value={tab} onChange={pick} w="100%">
        <Tabs.List>
          {TASK_TABS.map((one) => (
            <Tabs.Tab key={one} value={one}>
              {text('ui.tasks.tab', { tab: one })}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="timeline" pt="md">
          <Stack gap="lg">
            <Lanes task={task} card={matrix?.card} now={now} />
            <TaskEvents task={task} client={client} />
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="runs" pt="md">
          <TaskRuns task={task} read={read} client={client} />
        </Tabs.Panel>
        <Tabs.Panel value="scores" pt="md">
          <Scores {...{ task, typical, now, client, matrix, rubricFailed }} />
        </Tabs.Panel>
        <Tabs.Panel value="artifacts" pt="md">
          <Artifacts task={task} client={client} />
        </Tabs.Panel>
        <Tabs.Panel value="metadata" pt="md">
          <Metadata task={task} />
        </Tabs.Panel>
      </Tabs>
      <TaskSlot task={task} runs={journalRuns} client={client} />
    </Stack>
  );
};
