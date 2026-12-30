import './board-matrix.css';
import { Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import type { MatrixTask } from './board-matrix.ts';
import { CapBar } from './cap-bar.tsx';
import { CapChange } from './cap-change.tsx';
import { ageText } from './factory-map.ts';
import { SidePane } from './frame.tsx';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { PageLink } from './page-link.tsx';
import { ShowMore } from './show-more.tsx';
import { silenceText, unknownOutput } from './silence-text.ts';
import type { AgentStop } from './stop-agent.tsx';
import { PanelActions } from './task-actions.tsx';
import { tokensText } from './task-format.ts';
import { TaskSquare } from './task-square.tsx';
import type { Usage } from './work-board.ts';

// Tasks shown before Show all when a single cell holds many.
const FIRST = 10;

const metaOf = (task: MatrixTask): string => {
  const parts: string[] = [];
  if (task.agent !== null) parts.push(task.agent);
  const age = ageText(task.ageMs);
  if (age !== null) parts.push(age);
  const stuck = silenceText(task);
  if (stuck !== null) parts.push(stuck);
  return [...parts, ...unknownOutput(task)].join(' · ');
};

/** A job's tokens against its cap: a meter where both are known, else the tokens and the cap in words. */
export const Tokens = ({ job, tokens: { used, cap } }: { job: string; tokens: Usage }): ReactNode => {
  const value = text('ui.board.tokens', { used: tokensText(used), cap: cap === null ? null : tokensText(cap) });
  return (
    <Group gap="xs" wrap="nowrap">
      {used !== null && cap !== null && (
        <CapBar used={used} cap={cap} label={text('ui.board.tokens-meter', { job })} value={value} />
      )}
      <Text size="xs">{value}</Text>
    </Group>
  );
};

const ReadyBadges = ({ task }: { task: MatrixTask }): ReactNode => {
  if (task.state !== 'queued') return null;
  const hasUnblocks = task.unblocks !== null && task.unblocks > 0;
  // One line high also without a badge, as what the task unblocks can load after its row.
  return (
    <Group gap={4} mih={22}>
      {hasUnblocks && (
        <span className="badge" data-tone="neutral">
          {text('ui.board.unblocks', { count: task.unblocks })}
        </span>
      )}
      {task.blockers.map(({ ref: blockerRef, url }) => (
        <StatusBadge key={blockerRef} kind="start" status="held">
          <PageLink href={url} c="inherit" size="xs" fw={600}>
            {text('ui.board.blocked-by', { blocker: blockerRef })}
          </PageLink>
        </StatusBadge>
      ))}
    </Group>
  );
};

const PanelItem = ({
  task,
  client,
  stop,
  named,
}: {
  task: MatrixTask;
  client: Api;
  stop: AgentStop;
  /** Says the project, as in the list of an organization. */
  named: boolean;
}): ReactNode => {
  const meta = metaOf(task);
  const ref = task.number === null ? task.shortRepo : `#${String(task.number)}`;
  return (
    <li className="board-task">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Group gap="xs" wrap="nowrap">
          <TaskSquare state={task.state} stuck={task.stuck} />
          <PageLink href={task.url} target="_blank" rel="noreferrer" ff="monospace" fw={600}>
            {ref}
          </PageLink>
          {named && task.number !== null && <Text size="xs">{task.shortRepo}</Text>}
        </Group>
        {meta !== '' && (
          <Text size="xs" c="dimmed">
            {meta}
          </Text>
        )}
      </Group>
      <Text fw={500}>{task.title}</Text>
      {task.detail !== null && (
        <Text size="xs" c="dimmed">
          {task.detail}
        </Text>
      )}
      <ReadyBadges task={task} />
      {task.tokens !== null && <Tokens job={task.jobLabel ?? task.ref} tokens={task.tokens} />}
      <CapChange client={client} task={task} />
      <PanelActions task={task} client={client} stop={stop} />
    </li>
  );
};

/** The tasks of one number in the side column, each with what it can do. */
export const CellPane = ({
  title,
  tasks,
  named,
  client,
  stop,
  close,
}: {
  title: string;
  tasks: readonly MatrixTask[];
  named: boolean;
  client: Api;
  stop: AgentStop;
  close: () => void;
}): ReactNode => (
  <SidePane title={title} onClose={close}>
    <div tabIndex={-1} ref={(node) => void (stop.home.current = node)}>
      {/* The focus goes there, so Escape closes it. */}
      <div tabIndex={-1} ref={focusedInPlace}>
        {tasks.length === 0 ? (
          <Text c="dimmed">{text('ui.board.matrix.empty-cell')}</Text>
        ) : (
          <ShowMore items={tasks} count={FIRST}>
            {(shown) => (
              <ul className="board-tasks">
                {shown.map((task) => (
                  <PanelItem key={task.key} task={task} client={client} stop={stop} named={named} />
                ))}
              </ul>
            )}
          </ShowMore>
        )}
      </div>
    </div>
  </SidePane>
);
