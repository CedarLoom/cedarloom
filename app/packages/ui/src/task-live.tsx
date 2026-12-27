import { Anchor, Group, List, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { Square } from 'lucide-react';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { type BoardMatrixData, type MatrixTask, matrixTaskOf } from './board-matrix.ts';
import { Tokens } from './board-matrix.tsx';
import { ageText } from './factory-map.ts';
import { text } from './message.ts';
import { PageLink } from './page-link.tsx';
import { RiskMeaning } from './risk-meaning.tsx';
import { silenceText, unknownOutput } from './silence-text.ts';

// A task's state on the board: blocked while an open issue blocks it, stuck while its agent is silent, else its board state.
const liveState = (task: MatrixTask): string => {
  if (task.blockers.length > 0) return 'blocked';
  return task.stuck ? 'stuck' : task.state;
};

// A task's board state as a badge.
const LiveBadge = ({ task }: { task: MatrixTask }): ReactNode => (
  <StatusBadge kind="live" status={liveState(task)}>
    {silenceText(task) ?? text('ui.task.live.state', { state: liveState(task) })}
  </StatusBadge>
);

// A blocker: its task's page and state where the board holds it, else its GitHub page.
const Blocker = ({
  blocker,
  task,
  data,
}: {
  blocker: MatrixTask['blockers'][number];
  task: MatrixTask;
  data: BoardMatrixData;
}): ReactNode => {
  const [named = '', number = ''] = blocker.ref.split('#');
  const found = matrixTaskOf(data, named === '' ? task.repo : named, Number(number));
  const taskId = found?.taskId ?? null;
  return (
    <Group gap={4} wrap="nowrap">
      {taskId === null ? (
        <PageLink href={blocker.url} size="sm">
          {blocker.ref}
        </PageLink>
      ) : (
        <Anchor size="sm" renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId }} {...props} />}>
          {blocker.ref}
        </Anchor>
      )}
      {found !== undefined && <LiveBadge task={found} />}
    </Group>
  );
};

// The task's rank, size, how many open issues it blocks where they are not listed, its place in the start order and its
// labels, where known.
const tagsOf = (task: MatrixTask): string[] => [
  ...(task.priority === null ? [] : [text('ui.task.live.priority', { priority: task.priority })]),
  ...(task.size === null ? [] : [text('ui.task.live.size', { size: task.size })]),
  ...(task.unblocks === null || task.unblocks === 0 || task.blocking.length > 0
    ? []
    : [text('ui.board.unblocks', { count: task.unblocks })]),
  ...(task.position === null ? [] : [text('ui.task.live.position', { position: task.position })]),
  ...(task.assignees.length === 0 ? [] : [text('ui.task.live.assignees', { assignees: task.assignees.join(', ') })]),
  ...task.labels.filter((label) => label !== task.priority),
];

// The task's board state, risk class (its open run's, else its issue's), and its tags.
const States = ({ task }: { task: MatrixTask }): ReactNode => {
  const risk = task.run?.risk ?? task.risk;
  return (
    <Stack gap={4}>
      <Group gap="xs">
        <LiveBadge task={task} />
        {risk !== null && (
          <StatusBadge kind="risk" status={risk}>
            {text('ui.choices.risk', { risk })}
          </StatusBadge>
        )}
        {tagsOf(task).map((tag) => (
          <span key={tag} className="badge" data-tone="neutral">
            {tag}
          </span>
        ))}
      </Group>
      {risk !== null && <RiskMeaning risk={risk} />}
    </Stack>
  );
};

// Issues under a label: each linked, with its state where the board holds it.
const Refs = ({
  label,
  refs,
  task,
  data,
}: {
  label: string;
  refs: MatrixTask['blockers'];
  task: MatrixTask;
  data: BoardMatrixData;
}): ReactNode =>
  refs.length === 0 ? null : (
    <Group gap="sm">
      <Text size="sm" fw={600}>
        {label}
      </Text>
      {refs.map((blocker) => (
        <Blocker key={blocker.ref} blocker={blocker} task={task} data={data} />
      ))}
    </Group>
  );

// What keeps a ready task from starting: the issues that block it, each with its state, or the hold of its start; then the
// open issues it blocks.
const Dependencies = ({ task, data }: { task: MatrixTask; data: BoardMatrixData }): ReactNode => (
  <>
    <Refs label={text('ui.task.live.blockers')} refs={task.blockers} task={task} data={data} />
    {task.blockers.length === 0 && task.state === 'queued' && task.detail !== null && (
      <Text size="sm">{text('ui.task.live.hold', { reason: task.detail })}</Text>
    )}
    <Refs label={text('ui.task.live.blocks')} refs={task.blocking} task={task} data={data} />
  </>
);

// The flow chain an open run is a link of, with the flows it still runs, and the run it follows.
const chainLines = (run: MatrixTask['run']): string[] => [
  ...(run?.chainOf ? [text('ui.task.live.chain', { chain: run.chainOf, next: run.next.join(', ') || 'none' })] : []),
  ...(run?.parentRunId ? [text('ui.task.live.after', { run: run.parentRunId })] : []),
];

// The worker at work on the task and for how long, while one works or waits for the owner, and its open run's flow and step.
const workOf = (task: MatrixTask): string[] => {
  const age = task.state === 'working' || task.state === 'needs' ? ageText(task.ageMs) : null;
  const flow = task.run?.template ?? null;
  return [
    ...(task.agent === null || age === null ? [] : [text('ui.task.live.worker', { agent: task.agent, age })]),
    ...unknownOutput(task),
    ...(flow === null ? [] : [text('ui.task.live.flow', { flow, step: task.run?.step ?? 'null' })]),
    ...chainLines(task.run),
  ];
};

const Work = ({ task }: { task: MatrixTask }): ReactNode => {
  const lines = workOf(task);
  return lines.length === 0 ? null : (
    <Group gap="md">
      {lines.map((line) => (
        <Text key={line} size="sm">
          {line}
        </Text>
      ))}
    </Group>
  );
};

const Pull = ({ pull }: { pull: NonNullable<MatrixTask['pull']> }): ReactNode => (
  <Group gap="xs">
    <StatusBadge kind="checks" status={pull.checks}>
      {text('ui.checks', { checks: pull.checks })}
    </StatusBadge>
    <StatusBadge kind="merge" status={pull.mergeState}>
      {text('ui.merge-state', { state: pull.mergeState })}
    </StatusBadge>
    {pull.review !== null && (
      <StatusBadge kind="review" status={pull.review}>
        {text('ui.task.live.review', { review: pull.review })}
      </StatusBadge>
    )}
  </Group>
);

/** A ready issue's Goal line and its Done when items as a checklist; nothing where its read recorded neither. */
export const TaskSpec = ({ task }: { task: MatrixTask }): ReactNode =>
  task.goal === null && task.done.length === 0 ? null : (
    <Stack gap={4}>
      {task.goal !== null && <Text size="sm">{text('ui.task.live.goal', { goal: task.goal })}</Text>}
      {task.done.length > 0 && (
        <>
          <Text size="sm" fw={600} id="task-done">
            {text('ui.task.live.done')}
          </Text>
          <List size="sm" spacing={2} icon={<Square size={14} aria-hidden />} aria-labelledby="task-done">
            {task.done.map((item) => (
              <List.Item key={item}>{item}</List.Item>
            ))}
          </List>
        </>
      )}
    </Stack>
  );

/**
 * A task as the board shows it now: its state, risk, rank, size and labels, what keeps it from starting (its blockers with
 * their state, a hold, its place in the start order) and the issues it blocks, its worker and flow step, its pull request's
 * checks, merge state and review, and its tokens against the cap.
 */
export const TaskLive = ({ task, data }: { task: MatrixTask; data: BoardMatrixData }): ReactNode => (
  <Stack gap="xs">
    <States task={task} />
    <Dependencies task={task} data={data} />
    <Work task={task} />
    {task.pull !== null && <Pull pull={task.pull} />}
    {task.tokens !== null && <Tokens job={task.jobLabel ?? task.ref} tokens={task.tokens} />}
  </Stack>
);
