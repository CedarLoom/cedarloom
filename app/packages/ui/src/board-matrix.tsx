import './board-matrix.css';
import { Anchor, Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import type { BoardMatrixData, BoardMatrixRow, MatrixSelection, MatrixTask } from './board-matrix.ts';
import { CapBar } from './cap-bar.tsx';
import { CapChange } from './cap-change.tsx';
import { ageText, TASK_STATES, type TaskState } from './factory-map.ts';
import { SidePane } from './frame.tsx';
import { ownerOf } from './github-page.ts';
import { HoldTask } from './hold-task.tsx';
import { Listing } from './listing.tsx';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { ShowMore } from './show-more.tsx';
import { silenceText, unknownOutput } from './silence-text.ts';
import { type AgentStop, StopAgent, useAgentStop } from './stop-agent.tsx';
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

/** The columns of the Board's list, also while it loads. */
export const BOARD_COLUMNS = ['repo', ...TASK_STATES, 'new_work'] as const;

// The number of tasks of a project in a state, the stuck ones apart: it lists them in the side column.
const Cell = ({
  row,
  state,
  picked,
  pick,
}: {
  row: BoardMatrixRow;
  state: TaskState;
  picked: boolean;
  pick: () => void;
}): ReactNode => {
  const tasks = row.cells[state];
  const stuck = state === 'working' ? tasks.filter((task) => task.stuck).length : 0;
  const count = tasks.length - stuck;
  return (
    <button
      type="button"
      className="board-cell"
      data-zero={tasks.length === 0 || undefined}
      aria-pressed={picked}
      onClick={pick}
    >
      <VisuallyHidden>{`${row.repo}, ${text('ui.column', { column: state })}: `}</VisuallyHidden>
      {state === 'needs' && count > 0 && <TaskSquare state="needs" size="sm" still />}
      {count}
      {stuck > 0 && (
        <span className="board-stuck">
          <VisuallyHidden>{`, ${text('ui.board.stuck')} `}</VisuallyHidden>
          <TaskSquare state={state} size="sm" stuck still />
          {stuck}
        </span>
      )}
    </button>
  );
};

// The total of a column, a dash until it is known.
const Total = ({ data: { totals, stuckTotal }, state }: { data: BoardMatrixData; state: TaskState }): ReactNode => {
  const total = totals[state];
  if (state !== 'working' || stuckTotal === 0 || total === null) return <b> {total ?? '–'}</b>;
  return (
    <>
      <b> {total - stuckTotal}</b>, {text('ui.board.stuck')} <b>{stuckTotal}</b>
    </>
  );
};

const ProjectName = ({ repo, shortRepo }: BoardMatrixRow): ReactNode => (
  <Stack gap={0}>
    <Anchor
      fw={600}
      renderRoot={(props) => (
        <Link to="/projects/$owner/$repo" params={{ owner: ownerOf(repo), repo: shortRepo }} data-opens {...props} />
      )}
    >
      {shortRepo}
    </Anchor>
    <Text size="sm" c="dimmed">
      {ownerOf(repo)}
    </Text>
  </Stack>
);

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

/** A task's next step by its state: a ready one's place in the start order, the others to its GitHub page. */
export const TaskAction = ({ task }: { task: MatrixTask }): ReactNode => {
  const actionLabel = text('ui.board.matrix.action', { state: task.state });
  return task.state === 'queued' ? (
    <Button
      size="compact-sm"
      variant="filled"
      renderRoot={(props) => <Link to="/board" search={{ tab: 'queue' }} {...props} />}
    >
      {actionLabel}
    </Button>
  ) : (
    <Button size="compact-sm" variant="filled" component="a" href={task.url}>
      {actionLabel}
    </Button>
  );
};

const PanelActions = ({ task, client, stop }: { task: MatrixTask; client: Api; stop: AgentStop }): ReactNode => {
  const detailsLabel = text('ui.board.matrix.details');
  return (
    <Group gap="xs">
      <TaskAction task={task} />
      <HoldTask client={client} task={task} />
      {task.taskId !== null ? (
        <Button
          size="compact-sm"
          variant="default"
          renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId: task.taskId ?? '' }} {...props} />}
        >
          {detailsLabel}
        </Button>
      ) : (
        <Button size="compact-sm" variant="default" component="a" href={task.url}>
          {detailsLabel}
        </Button>
      )}
      <StopAgent job={task.running} stop={stop} />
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
          <Anchor href={url} c="inherit" size="xs" fw={600}>
            {text('ui.board.blocked-by', { blocker: blockerRef })}
          </Anchor>
        </StatusBadge>
      ))}
    </Group>
  );
};

const PanelItem = ({ task, client, stop }: { task: MatrixTask; client: Api; stop: AgentStop }): ReactNode => {
  const meta = metaOf(task);
  const ref = task.number === null ? task.shortRepo : `#${String(task.number)}`;
  return (
    <li className="board-task">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Group gap="xs" wrap="nowrap">
          <TaskSquare state={task.state} size="sm" stuck={task.stuck} still />
          <Anchor href={task.url} target="_blank" rel="noreferrer" ff="monospace" size="sm" fw={600}>
            {ref}
          </Anchor>
        </Group>
        {meta !== '' && (
          <Text size="xs" c="dimmed">
            {meta}
          </Text>
        )}
      </Group>
      <Text size="sm" fw={500}>
        {task.title}
      </Text>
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

// The tasks of one cell in the side column, each with what it can do.
const CellPane = ({
  row,
  state,
  client,
  stop,
  close,
}: {
  row: BoardMatrixRow;
  state: TaskState;
  client: Api;
  stop: AgentStop;
  close: () => void;
}): ReactNode => (
  <SidePane title={`${row.shortRepo}: ${text('ui.column', { column: state })}`} onClose={close}>
    <div tabIndex={-1} ref={(node) => void (stop.home.current = node)}>
      {/* The focus goes there, so Escape closes it. */}
      <div tabIndex={-1} ref={focusedInPlace}>
        {row.cells[state].length === 0 ? (
          <Text c="dimmed">{text('ui.board.matrix.empty-cell')}</Text>
        ) : (
          <ShowMore items={row.cells[state]} count={FIRST}>
            {(shown) => (
              <ul className="board-tasks">
                {shown.map((task) => (
                  <PanelItem key={task.key} task={task} client={client} stop={stop} />
                ))}
              </ul>
            )}
          </ShowMore>
        )}
      </div>
    </div>
  </SidePane>
);

// The merged ones older than the list counts.
const DoneOlder = ({ count }: { count: number }): ReactNode =>
  count > 0 && (
    <Anchor
      size="sm"
      w="fit-content"
      renderRoot={(props) => <Link to="/tasks" search={{ status: 'merged' }} {...props} />}
    >
      {text('ui.board.done-more', { count })}
    </Anchor>
  );

/** The Board's list: a row per project, its number of tasks in each state and its `newWork` switch; a number lists its tasks in the side column. */
export const BoardMatrix = ({
  data,
  client,
  newWork,
}: {
  data: BoardMatrixData;
  client: Api;
  newWork: (repo: string) => ReactNode;
}): ReactNode => {
  const [picked, setPicked] = useState<MatrixSelection | null>(null);
  const stop = useAgentStop(client);
  const open = data.rows.find(({ repo }) => repo === picked?.repo);
  return (
    <div className="board-list">
      <Listing
        columns={BOARD_COLUMNS}
        heads={Object.fromEntries(TASK_STATES.map((state) => [state, <Total key={state} data={data} state={state} />]))}
        empty={text('ui.board.none')}
        rows={data.rows.map((row) => [
          row.repo,
          <ProjectName {...row} />,
          ...TASK_STATES.map((state) => (
            <Cell
              key={state}
              row={row}
              state={state}
              picked={picked?.repo === row.repo && picked.state === state}
              pick={() => setPicked({ repo: row.repo, state })}
            />
          )),
          newWork(row.repo),
        ])}
      />
      {open !== undefined && picked !== null && (
        <CellPane
          key={`${picked.repo} ${picked.state}`}
          row={open}
          state={picked.state}
          client={client}
          stop={stop}
          close={() => setPicked(null)}
        />
      )}
      {stop.dialog}
      <DoneOlder count={data.doneOlder} />
    </div>
  );
};
