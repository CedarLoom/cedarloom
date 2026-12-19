import { Anchor, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { type BoardMatrixData, type MatrixTask, matrixTaskOf } from './board-matrix.ts';
import { Tokens } from './board-matrix.tsx';
import { ageText } from './factory-map.ts';
import { text } from './message.ts';

// A task's state on the board: blocked while an open issue blocks it, else its board state.
const liveState = (task: MatrixTask): string => (task.blockers.length > 0 ? 'blocked' : task.state);

// A task's board state as a badge.
const LiveBadge = ({ task }: { task: MatrixTask }): ReactNode => (
  <StatusBadge kind="live" status={liveState(task)}>
    {text('ui.task.live.state', { state: liveState(task) })}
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
        <Anchor href={blocker.url} size="sm">
          {blocker.ref}
        </Anchor>
      ) : (
        <Anchor size="sm" renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId }} {...props} />}>
          {blocker.ref}
        </Anchor>
      )}
      {found !== undefined && <LiveBadge task={found} />}
    </Group>
  );
};

// The task's rank, size, the open issues it blocks and its place in the start order, where known.
const tagsOf = (task: MatrixTask): string[] => [
  ...(task.priority === null ? [] : [text('ui.task.live.priority', { priority: task.priority })]),
  ...(task.size === null ? [] : [text('ui.task.live.size', { size: task.size })]),
  ...(task.unblocks === null || task.unblocks === 0 ? [] : [text('ui.board.unblocks', { count: task.unblocks })]),
  ...(task.position === null ? [] : [text('ui.task.live.position', { position: task.position })]),
];

const States = ({ task }: { task: MatrixTask }): ReactNode => {
  const risk = task.run?.risk ?? null;
  return (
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
  );
};

// What keeps a ready task from starting: the issues that block it, each with its state, or the hold of its start.
const NotStarted = ({ task, data }: { task: MatrixTask; data: BoardMatrixData }): ReactNode => {
  if (task.blockers.length > 0) {
    return (
      <Group gap="sm">
        <Text size="sm" fw={600}>
          {text('ui.task.live.blockers')}
        </Text>
        {task.blockers.map((blocker) => (
          <Blocker key={blocker.ref} blocker={blocker} task={task} data={data} />
        ))}
      </Group>
    );
  }
  return task.state === 'queued' && task.detail !== null ? (
    <Text size="sm">{text('ui.task.live.hold', { reason: task.detail })}</Text>
  ) : null;
};

// The worker at work on the task and for how long, while one works or waits for the owner, and its open run's flow and step.
const workOf = (task: MatrixTask): string[] => {
  const age = task.state === 'working' || task.state === 'needs' ? ageText(task.ageMs) : null;
  const flow = task.run?.template ?? null;
  return [
    ...(task.agent === null || age === null ? [] : [text('ui.task.live.worker', { agent: task.agent, age })]),
    ...(flow === null ? [] : [text('ui.task.live.flow', { flow, step: task.run?.step ?? 'null' })]),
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
  </Group>
);

/**
 * A task as the board shows it now: its state, risk, rank and size, what keeps it from starting (its blockers with their
 * state, a hold, its place in the start order), its worker and flow step, its pull request's checks and merge state, and
 * its tokens against the cap.
 */
export const TaskLive = ({ task, data }: { task: MatrixTask; data: BoardMatrixData }): ReactNode => (
  <Stack gap="xs">
    <States task={task} />
    <NotStarted task={task} data={data} />
    <Work task={task} />
    {task.pull !== null && <Pull pull={task.pull} />}
    {task.tokens !== null && <Tokens job={task.jobLabel ?? task.ref} tokens={task.tokens} />}
  </Stack>
);
