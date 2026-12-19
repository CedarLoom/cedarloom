import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { Empty, Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { findingsSum } from './score-parts.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { durationText } from './task-format.ts';
import { type Task, taskKey } from './task-measures.ts';
import { When } from './when.tsx';

type Run = components['schemas']['TaskRuns']['runs'][number];

// A pushed head turns a verdict stale without a journal write, so the runs are read again each minute as well.
const REFRESH_MS = 60_000;

/** The query key of a task's runs, which its end narrows; a `run.changed` event reads every task's runs again (watcher-events.tsx). */
export const taskRunsKey = (task: Task): (string | null)[] => ['task-runs', taskKey(task), task.end];

// The query that names the task to the server: its repository, issue or pull request, start and end.
const queryOf = ({ repo, issue, pr, start, end }: Task) => ({
  repo,
  start,
  ...(issue !== null && { issue: String(issue) }),
  ...(pr !== null && { pr: String(pr) }),
  ...(end !== null && { end }),
});

/** A task's runs, read again each minute and on a `run.changed` event, as `children` shows them, with the findings of their read. */
export const LoadRuns = ({
  task,
  client,
  children,
}: {
  task: Task;
  client: Api;
  children: (runs: Run[]) => ReactNode;
}): ReactNode => (
  <Load
    queryKey={taskRunsKey(task)}
    request={() => client.GET('/api/task-runs', { params: { query: queryOf(task) } })}
    every={REFRESH_MS}
  >
    {({ runs, findings }) => <WithFindings findings={findings}>{children(runs)}</WithFindings>}
  </Load>
);

type Counts = Parameters<typeof findingsSum>[0];
// The findings a verdict's session took, of those its reviewers raised where the verdict says; empty for a verdict that counts none.
const findingsText = (findings: Counts | undefined, raised: Counts | undefined): string =>
  findings === undefined
    ? ''
    : text('ui.runs.findings', {
        taken: String(findingsSum(findings)),
        raised: raised === undefined ? 'none' : String(findingsSum(raised)),
      });

/**
 * The steps of a task's runs in the order they started, each with its start, duration and outcome, then each verdict with its
 * findings and freshness; a task of no issue or pull request has no runs to name.
 */
export const TaskRuns = ({ task, client }: { task: Task; client: Api }): ReactNode =>
  task.issue === null && task.pr === null ? (
    <Empty>{text('ui.empty')}</Empty>
  ) : (
    <LoadRuns task={task} client={client}>
      {(runs) => (
        <>
          <Section title={text('ui.tasks.section', { section: 'steps' })}>
            <Listing
              columns={['step', 'started', 'duration', 'outcome']}
              empty={text('ui.empty')}
              rows={runs.flatMap(({ runId, steps }) =>
                steps.map(({ step, status, startedAt, endedAt }, index): [string, ...ReactNode[]] => [
                  `${runId} ${String(index)}`,
                  step,
                  <When key="started" time={startedAt} />,
                  durationText(endedAt === null ? null : Date.parse(endedAt) - Date.parse(startedAt)),
                  <StatusBadge key="outcome" kind="step" status={status}>
                    {text('ui.runs.step-status', { status })}
                  </StatusBadge>,
                ]),
              )}
            />
          </Section>
          <Section title={text('ui.tasks.section', { section: 'verdicts' })}>
            <Listing
              columns={['reviewer', 'step', 'verdict', 'findings', 'freshness']}
              empty={text('ui.empty')}
              rows={runs.flatMap(({ runId, verdicts }) =>
                verdicts.map(
                  (
                    { step, reviewer, verdict, treeSha, current, findings, raised },
                    index,
                  ): [string, ...ReactNode[]] => [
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
        </>
      )}
    </LoadRuns>
  );
