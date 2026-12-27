import './board-matrix.css';
import { Anchor, Button, Group, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import {
  type BoardMatrixData,
  type BoardMatrixRow,
  defaultMatrixSelection,
  MATRIX_FILTERS,
  type MatrixFilter,
  type MatrixSelection,
  type MatrixTask,
  matchesMatrixFilter,
} from './board-matrix.ts';
import { CapBar } from './cap-bar.tsx';
import { CapChange } from './cap-change.tsx';
import { ageText, TASK_STATES, type TaskState } from './factory-map.ts';
import { groupByOwner, pageOf } from './github-page.ts';
import { HoldTask } from './hold-task.tsx';
import { text } from './message.ts';
import { OwnerHeader, useClosedOwners } from './owner-list.tsx';
import { ShowMore } from './show-more.tsx';
import { silenceText, unknownOutput } from './silence-text.ts';
import { type AgentStop, StopAgent, useAgentStop } from './stop-agent.tsx';
import { tokensText } from './task-format.ts';
import { FilterSegments, TaskSquare } from './task-square.tsx';
import type { Usage } from './work-board.ts';

// Panel items shown before Show all when a single cell holds many tasks.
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

// A total, a dash until it is known.
const countText = (count: number | null): string => (count === null ? '–' : String(count));

const MatrixTotals = ({ totals }: Pick<BoardMatrixData, 'totals'>): ReactNode => (
  <ul className="matrix-totals" aria-label={text('ui.factory.legend')}>
    {TASK_STATES.map((state) => (
      <li key={state}>
        <TaskSquare state={state} size="sm" still />
        <span>{text('ui.board.matrix.state', { state })}</span>
        <span className="matrix-total-count" data-warn={state === 'needs' && totals.needs > 0 ? 'true' : undefined}>
          {countText(totals[state])}
        </span>
      </li>
    ))}
  </ul>
);

const MatrixFilters = ({
  filter,
  needsTotal,
  choose,
}: {
  filter: MatrixFilter;
  needsTotal: number;
  choose: (next: MatrixFilter) => void;
}): ReactNode => (
  <FilterSegments
    options={MATRIX_FILTERS}
    value={filter}
    needsCount={needsTotal}
    className="matrix-filters"
    choose={choose}
  />
);

const MatrixCell = ({
  row,
  state,
  filter,
  selected,
  pick,
}: {
  row: BoardMatrixRow;
  state: TaskState;
  filter: MatrixFilter;
  selected: boolean;
  pick: () => void;
}): ReactNode => {
  const tasks = row.cells[state];
  const count = tasks.length;
  const stateLabel = text('ui.board.matrix.state', { state });
  return (
    <div role="cell" className="matrix-cell" data-highlight={state === 'needs' ? 'true' : undefined}>
      <button type="button" className="matrix-cell-btn" aria-pressed={selected} onClick={pick}>
        <span
          className="matrix-cell-count"
          data-empty={count === 0 ? 'true' : undefined}
          data-warn={state === 'needs' && count > 0 ? 'true' : undefined}
        >
          {count > 0 ? String(count) : '–'}
        </span>
        <VisuallyHidden>{` ${row.repo}, ${stateLabel}: ${String(count)}`}</VisuallyHidden>
        {count > 0 && (
          <span className="matrix-dots">
            {tasks.map((task) => (
              <TaskSquare
                key={task.key}
                state={task.state}
                size="sm"
                stuck={task.stuck}
                dim={!matchesMatrixFilter(task, filter)}
              />
            ))}
          </span>
        )}
      </button>
    </div>
  );
};

const MatrixRow = ({
  row,
  filter,
  selection,
  onPick,
}: {
  row: BoardMatrixRow;
  filter: MatrixFilter;
  selection: MatrixSelection | null;
  onPick: (next: MatrixSelection) => void;
}): ReactNode => (
  <div role="row" className="matrix-row">
    <div role="rowheader" className="matrix-rowhead">
      <a href={pageOf(row.repo, null)} target="_blank" rel="noreferrer" className="matrix-repo-name" title={row.repo}>
        {row.shortRepo}
      </a>
      <span className="matrix-repo-meta">{`${row.code} · ${String(row.total)}`}</span>
    </div>
    {TASK_STATES.map((state) => (
      <MatrixCell
        key={state}
        row={row}
        state={state}
        filter={filter}
        selected={selection?.repo === row.repo && selection.state === state}
        pick={() => onPick({ repo: row.repo, state })}
      />
    ))}
  </div>
);

const MatrixFooter = ({ totals }: Pick<BoardMatrixData, 'totals'>): ReactNode => (
  <div role="row" className="matrix-row matrix-foot">
    <span role="rowheader" className="matrix-foot-label">
      {text('ui.board.matrix.all')}
    </span>
    {TASK_STATES.map((state) => (
      <span
        key={state}
        role="cell"
        className="matrix-foot-cell"
        data-highlight={state === 'needs' ? 'true' : undefined}
      >
        {countText(totals[state])}
      </span>
    ))}
  </div>
);

const MatrixOwnerSection = ({
  owner,
  count,
  items,
  open,
  onToggle,
  filter,
  selection,
  onPick,
}: {
  owner: string;
  count: number;
  items: readonly BoardMatrixRow[];
  open: boolean;
  onToggle: () => void;
  filter: MatrixFilter;
  selection: MatrixSelection | null;
  onPick: (next: MatrixSelection) => void;
}): ReactNode => (
  <>
    <div role="row" className="matrix-row matrix-owner">
      <div role="rowheader" aria-colspan={TASK_STATES.length + 1} className="matrix-owner-cell">
        <OwnerHeader owner={owner} count={count} open={open} onToggle={onToggle} />
      </div>
    </div>
    {open &&
      items.map((row) => <MatrixRow key={row.repo} row={row} filter={filter} selection={selection} onPick={onPick} />)}
  </>
);

const MatrixHeaderRow = (): ReactNode => (
  <div role="row" className="matrix-row matrix-head">
    <span role="columnheader" className="matrix-colhead">
      {text('ui.board.matrix.repo')}
    </span>
    {TASK_STATES.map((state) => (
      <span
        key={state}
        role="columnheader"
        className="matrix-colhead"
        data-highlight={state === 'needs' ? 'true' : undefined}
      >
        {text('ui.board.matrix.state', { state })}
      </span>
    ))}
  </div>
);

const MatrixTable = ({
  rows,
  totals,
  filter,
  selection,
  onPick,
}: {
  rows: readonly BoardMatrixRow[];
  totals: BoardMatrixData['totals'];
  filter: MatrixFilter;
  selection: MatrixSelection | null;
  onPick: (next: MatrixSelection) => void;
}): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  const owners = groupByOwner(
    rows,
    (row) => row.repo,
    (row) => row.total,
  );
  return (
    <section className="matrix-wrap" aria-label={text('ui.board.matrix.table')}>
      <div role="table" className="matrix-table" aria-label={text('ui.board.matrix.table')}>
        <MatrixHeaderRow />
        {owners.map(({ owner, count, items }) => (
          <MatrixOwnerSection
            key={owner}
            owner={owner}
            count={count}
            items={items}
            open={!closed.has(owner)}
            onToggle={() => toggle(owner)}
            filter={filter}
            selection={selection}
            onPick={onPick}
          />
        ))}
        <MatrixFooter totals={totals} />
      </div>
    </section>
  );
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

/** A task's next step by its state: Start now leads to the start order, the others to its GitHub page. */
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
    <li className="matrix-panel-item">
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

const MatrixPanel = ({
  row,
  state,
  client,
}: {
  row: BoardMatrixRow | null;
  state: TaskState;
  client: Api;
}): ReactNode => {
  const stop = useAgentStop(client);
  const items = row === null ? [] : row.cells[state];
  const stateLabel = text('ui.board.matrix.state', { state });
  const heading = row === null ? stateLabel : `${row.shortRepo} · ${stateLabel}`;
  return (
    <aside className="matrix-panel" aria-labelledby="board-panel-heading" tabIndex={-1} ref={stop.home}>
      {stop.dialog}
      <Group justify="space-between" align="baseline" gap="xs" wrap="nowrap">
        <Title order={2} size="h5" id="board-panel-heading">
          {heading}
        </Title>
        <Text size="xs" c="dimmed">
          {text('ui.board.matrix.tasks', { count: items.length })}
        </Text>
      </Group>
      {items.length > 0 && (
        <ShowMore key={`${row?.repo ?? ''}:${state}`} items={items} count={FIRST}>
          {(shown) => (
            <ul className="matrix-panel-list">
              {shown.map((task) => (
                <PanelItem key={task.key} task={task} client={client} stop={stop} />
              ))}
            </ul>
          )}
        </ShowMore>
      )}
      <Text size="xs" c="dimmed">
        {items.length > 0 ? text('ui.board.matrix.hint') : text('ui.board.matrix.empty-cell')}
      </Text>
    </aside>
  );
};

interface BoardMatrixProps {
  data: BoardMatrixData;
  client: Api;
  initialSelection?: MatrixSelection | null;
}

/** Repository-by-state task matrix for the Board, with legend totals, filters and a detail side panel. */
export const BoardMatrix = ({ data, client, initialSelection = null }: BoardMatrixProps): ReactNode => {
  const [filter, setFilter] = useState<MatrixFilter>('all');
  const [picked, setPicked] = useState<MatrixSelection | null>(initialSelection);
  const fallback = defaultMatrixSelection(data.rows);
  const active = picked !== null && data.rows.some((row) => row.repo === picked.repo) ? picked : fallback;
  const activeRow = active === null ? null : (data.rows.find((row) => row.repo === active.repo) ?? null);
  return (
    <Stack gap="md">
      <div className="matrix-bar">
        <MatrixTotals totals={data.totals} />
        <MatrixFilters filter={filter} needsTotal={data.needsTotal} choose={setFilter} />
      </div>
      <div className="matrix-layout">
        <MatrixTable rows={data.rows} totals={data.totals} filter={filter} selection={active} onPick={setPicked} />
        <MatrixPanel row={activeRow} state={active?.state ?? 'queued'} client={client} />
      </div>
      {data.doneOlder > 0 && (
        <Anchor
          size="sm"
          w="fit-content"
          renderRoot={(props) => <Link to="/tasks" search={{ status: 'merged' }} {...props} />}
        >
          {text('ui.board.done-more', { count: data.doneOlder })}
        </Anchor>
      )}
    </Stack>
  );
};
