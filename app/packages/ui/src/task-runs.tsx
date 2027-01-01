import { Group, Progress, Stack, Text } from '@mantine/core';
import { PageLink } from './page-link.tsx';
import { useLinks } from './github-page.ts';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { Empty, Listing } from './listing.tsx';
import { Load, useAnswer } from './load.tsx';
import { useRefresh, useSecond } from './refresh.tsx';
import { elapsedText, progressOf, runningSteps } from './run-progress.ts';
import { reviewRounds } from './review-rounds.ts';
import { findingsSum } from './score-parts.ts';
import { text } from './message.ts';
import type { OpenedRead } from './task-reads.ts';
import type { components } from './openapi.d.ts';
import { askedName, candidateName } from './override-names.ts';
import { Section } from './section.tsx';
import { durationText, tokensText } from './task-format.ts';
import { type FullTask, type Task, taskKey } from './task-measures.ts';
import { When } from './when.tsx';

type Run = components['schemas']['TaskRuns']['runs'][number];

/** The query key of a task's runs, which its end narrows; a `run.changed` event reads every task's runs again (watcher-events.tsx). */
export const taskRunsKey = (task: Parameters<typeof taskKey>[0] & Pick<Task, 'end'>): (string | null)[] => [
  'task-runs',
  taskKey(task),
  task.end,
];

// The query that names the task to the server: its repository, outside tracker, issue or pull request, start and end.
const queryOf = ({ repo, tracker, issue, pr, start, end }: Task) => ({
  repo,
  start,
  ...(tracker !== null && { tracker }),
  ...(issue !== null && { issue: String(issue) }),
  ...(pr !== null && { pr: String(pr) }),
  ...(end !== null && { end }),
});

// A pushed head turns a verdict stale without a journal write, so the runs are read again each minute unless a view says otherwise.
const REFRESH_MS = 60_000;

/** A task's runs, read again every `every` milliseconds (never for null) and on a `run.changed` event, as `children` shows them, with the findings of their read. */
export const LoadRuns = ({
  task,
  client,
  children,
  every = REFRESH_MS,
}: {
  task: Task;
  client: Api;
  children: (runs: Run[]) => ReactNode;
  every?: number | null;
}): ReactNode => (
  <Load
    queryKey={taskRunsKey(task)}
    request={() => client.GET('/api/task-runs', { params: { query: queryOf(task) } })}
    {...(every !== null && { every })}
  >
    {({ runs, findings }) => <WithFindings findings={findings}>{children(runs)}</WithFindings>}
  </Load>
);

type Counts = Parameters<typeof findingsSum>[0];
// The findings taken, of those raised where that is known.
const takenText = (taken: number, raised: number | null): string =>
  text('ui.runs.findings', { taken: String(taken), raised: raised === null ? 'none' : String(raised) });
// The findings a verdict's session took, of those its reviewers raised where the verdict says; empty for a verdict that counts none.
const findingsText = (findings: Counts | undefined, raised: Counts | undefined): string =>
  findings === undefined ? '' : takenText(findingsSum(findings), raised === undefined ? null : findingsSum(raised));

// How the run reads as a step does: running until it ends, then by its outcome.
const runStatus = ({ endedAt, outcome }: Pick<Run, 'endedAt' | 'outcome'>): string => {
  if (endedAt === null) return 'running';
  return outcome === null || outcome === 'done' ? 'ok' : outcome;
};

// A field of the summary, its name over its value.
const Field = ({ field, children }: { field: string; children: ReactNode }): ReactNode => (
  <Stack gap={0}>
    <Text size="xs" c="dimmed">
      {text('ui.runs.field', { field })}
    </Text>
    <Text component="div">{children ?? text('ui.tasks.none')}</Text>
  </Stack>
);

// The step of a run that is running: its elapsed time, counting up each second, and a bar of how far it is against the
// same step's mean time in the task's runs, a moving bar where none ended.
const RunningStep = ({ step, runs }: { step: Run['steps'][number]; runs: readonly Run[] }): ReactNode => {
  const now = useSecond();
  const progress = progressOf(step, runs, now);
  return (
    <Stack gap={4} w="100%" maw="30rem">
      <Group gap="xs">
        <Text size="sm">{text('ui.runs.running', { step: step.step })}</Text>
        <Text size="sm" ff="monospace">
          {elapsedText(now - Date.parse(step.startedAt))}
        </Text>
      </Group>
      <Progress
        aria-label={text('ui.runs.progress', { step: step.step })}
        value={progress === null ? 100 : progress * 100}
        animated={progress === null}
        striped={progress === null}
      />
    </Stack>
  );
};

// How a step or run stands, and why where the run recorded it.
const StepOutcome = ({ status, reason }: { status: string; reason: string | undefined }): ReactNode => (
  <Stack gap={2} align="flex-start">
    <StatusBadge kind="step" status={status}>
      {text('ui.runs.step-status', { status })}
    </StatusBadge>
    {reason !== undefined && (
      <Text size="xs" c="dimmed">
        {reason}
      </Text>
    )}
  </Stack>
);

// The total time of a run that still goes, counting up each second.
const GoingTime = ({ since }: { since: string }): ReactNode => durationText(useSecond() - Date.parse(since));

// A run's total time, none before it starts.
const totalTime = ({ startedAt, endedAt }: Pick<Run, 'startedAt' | 'endedAt'>): ReactNode => {
  if (startedAt === null) return null;
  if (endedAt === null) return <GoingTime since={startedAt} />;
  return durationText(Date.parse(endedAt) - Date.parse(startedAt));
};

// A run's trigger, agent, head commit, status, total time and artifacts, and each of its running steps.
const RunSummary = ({ run, runs }: { run: Run; runs: readonly Run[] }): ReactNode => {
  const links = useLinks();
  const running = run.endedAt === null ? runningSteps(run.steps) : [];
  const status = runStatus(run);
  return (
    <Stack gap="xs" mih="6rem">
      <Group gap="xl" align="flex-start">
        <Field field="trigger">{run.trigger}</Field>
        <Field field="agent">{run.agent}</Field>
        <Field field="commit">
          {run.headSha !== null && run.repo !== null ? (
            <PageLink href={links.commit(run.repo, run.headSha)}>{run.headSha.slice(0, 7)}</PageLink>
          ) : null}
        </Field>
        <Field field="status">
          <StepOutcome status={status} reason={run.reason ?? undefined} />
        </Field>
        <Field field="duration">{totalTime(run)}</Field>
        <Field field="artifacts">{tokensText(run.artifacts.length)}</Field>
      </Group>
      {running.map((step, index) => (
        <RunningStep key={`${step.step} ${String(index)}`} step={step} runs={runs} />
      ))}
    </Stack>
  );
};

const ROLES = ['build', 'review', 'verify'] as const;
// Each run's models per step role with their source (the risk class's where no override set them), then each override
// text it ignored with why.
const modelRows = ({ runId, models }: Run): [string, ...ReactNode[]][] => [
  ...ROLES.map((role): [string, ...ReactNode[]] => {
    const set = models?.[role];
    return [
      `${runId} ${role}`,
      role,
      set === undefined ? text('ui.model.class') : set.candidates.map(candidateName).join('; '),
      set === undefined
        ? text('ui.model.source', { from: 'class', by: '' })
        : `${text('ui.model.source', { from: set.from, by: set.by ?? '' })}: ${set.asked.map((asked) => askedName(asked, {})).join(', ')}`,
    ];
  }),
  ...(models?.ignored ?? []).map(({ what, why }, index): [string, ...ReactNode[]] => [
    `${runId} ignored ${String(index)}`,
    text('ui.model.ignored'),
    what,
    why,
  ]),
];

// Each finding of the verdicts, by file and line.
const FindingTable = ({ runs }: { runs: readonly Run[] }): ReactNode => (
  <Section title={text('ui.tasks.section', { section: 'findings' })}>
    <Listing
      columns={['reviewer', 'level', 'line', 'detail', 'outcome']}
      empty={text('ui.empty')}
      rows={runs.flatMap(({ runId, verdicts }) =>
        verdicts.flatMap(({ reviewer, items = [] }, verdict) =>
          items.map(({ severity, file, line, text: detail, taken }, index): [string, ...ReactNode[]] => [
            `${runId} ${String(verdict)} ${String(index)}`,
            reviewer,
            severity,
            line === null ? file : `${file}:${String(line)}`,
            detail,
            text('ui.runs.taken', { taken: String(taken) }),
          ]),
        ),
      )}
    />
  </Section>
);

// Runs, the workers of their task, and how to read the task again: every `every` milliseconds, never for null.
interface RunReads {
  runs: readonly Run[];
  jobs: FullTask['jobs'];
  read: OpenedRead;
  every: number | null;
}

// Each round of the review loops of the runs: what it found, its workers' tokens and its time; nothing for runs without one.
const RoundTable = ({ runs, jobs, read, every }: RunReads): ReactNode => {
  const rows = runs.flatMap((run) =>
    reviewRounds(run, jobs).map(({ round, start, end, found, tokens }): [string, ...ReactNode[]] => [
      `${run.runId} ${String(round)}`,
      String(round),
      <When key="started" time={start} />,
      durationText(end === null ? null : Date.parse(end) - Date.parse(start)),
      found === null ? '' : takenText(found.taken, found.raised),
      tokensText(tokens),
    ]),
  );
  // The read of the task lists a worker once it ended, so rounds need it as fresh as the runs.
  useAnswer(read.queryKey, rows.length === 0 ? null : read.request, every ?? undefined);
  if (rows.length === 0) return null;
  return (
    <Section title={text('ui.tasks.section', { section: 'rounds' })}>
      <Listing columns={['round', 'started', 'duration', 'findings', 'tokens']} numbers={['tokens']} rows={rows} />
    </Section>
  );
};

// The models of the runs, then the rounds of their review loops and their steps in the order they started, then their verdicts and
// findings.
const RunTables = ({ runs, ...reads }: RunReads): ReactNode => (
  <>
    <Section title={text('ui.tasks.section', { section: 'models' })}>
      <Listing columns={['step', 'model', 'source']} empty={text('ui.empty')} rows={runs.flatMap(modelRows)} />
    </Section>
    <RoundTable runs={runs} {...reads} />
    <Section title={text('ui.tasks.section', { section: 'steps' })}>
      <Listing
        columns={['step', 'model', 'started', 'duration', 'outcome']}
        empty={text('ui.empty')}
        rows={runs.flatMap(({ runId, steps }) =>
          steps.map(
            ({ step, status, startedAt, endedAt, agent, model, effort, reason }, index): [string, ...ReactNode[]] => [
              `${runId} ${String(index)}`,
              step,
              [agent, model, effort].filter(Boolean).join(' '),
              <When key="started" time={startedAt} />,
              durationText(endedAt === null ? null : Date.parse(endedAt) - Date.parse(startedAt)),
              <StepOutcome key="outcome" status={status} reason={reason} />,
            ],
          ),
        )}
      />
    </Section>
    <Section title={text('ui.tasks.section', { section: 'verdicts' })}>
      <Listing
        columns={['reviewer', 'step', 'verdict', 'findings', 'freshness']}
        empty={text('ui.empty')}
        rows={runs.flatMap(({ runId, verdicts }) =>
          verdicts.map(
            ({ step, reviewer, verdict, treeSha, current, findings, raised }, index): [string, ...ReactNode[]] => [
              `${runId} ${String(index)}`,
              reviewer,
              step,
              text('ui.runs.verdict', { verdict }),
              findingsText(findings, raised),
              text('ui.runs.freshness', { current: String(current), tree: treeSha.slice(0, 7) }),
            ],
          ),
        )}
      />
    </Section>
    <FindingTable runs={runs} />
  </>
);

/**
 * The steps of a task's runs in the order they started, each with its start, duration and outcome, then each verdict with its
 * findings and freshness, with the findings listed by file and line; a task of no issue or pull request has no runs to name.
 */
export const TaskRuns = ({ task, read, client }: { task: FullTask; read: OpenedRead; client: Api }): ReactNode => {
  const { every, control } = useRefresh();
  if (task.issue === null && task.pr === null) return <Empty>{text('ui.empty')}</Empty>;
  return (
    <Stack align="flex-start">
      {control}
      <LoadRuns task={task} client={client} every={every}>
        {(runs) => (
          <>
            {runs.map((run) => (
              <RunSummary key={run.runId} run={run} runs={runs} />
            ))}
            <RunTables runs={runs} jobs={task.jobs} read={read} every={every} />
          </>
        )}
      </LoadRuns>
    </Stack>
  );
};
