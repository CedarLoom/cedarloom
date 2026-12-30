import './factory-map.css';
import { Button, Group, Paper, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import {
  ageText,
  FACTORY_FILTERS,
  type FactoryFilter,
  type FactoryTask,
  type FactoryTotals,
  factoryRepoKeys,
  factoryTasks,
  factoryTotals,
  matchesFactoryFilter,
  type RepoKeyItem,
  TASK_STATES,
  type TaskState,
} from './factory-map.ts';
import { ownerOf, useLinks } from './github-page.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerHeader, useClosedOwners } from './owner-list.tsx';
import type { Task } from './task-measures.ts';
import { StatusBadge } from './badge.tsx';
import { silenceText, unknownOutput } from './silence-text.ts';
import { FilterSegments } from './task-square.tsx';
import { useNow } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// Above this many tasks the squares stand closer, without their letters, so the lists below stay near.
const DENSE = 200;

const stateLabel = (task: FactoryTask): string => silenceText(task) ?? text('ui.factory.state', { state: task.state });

const metaLine = (task: FactoryTask): string => {
  const parts: string[] = [];
  if (task.agent !== null) parts.push(task.agent);
  const age = ageText(task.ageMs);
  if (age !== null) {
    parts.push(task.state === 'queued' ? text('ui.factory.queued-for', { age }) : text('ui.factory.for', { age }));
  }
  return [...parts, ...unknownOutput(task)].join(' · ');
};

// A task keeps its square from one state to the next; a job without a number has only its key.
const idOf = ({ number, key, ref }: FactoryTask): string => (number === null ? key : ref);

// The squares keep the places they took once `settled`, so a new state moves none; a new task goes last.
const usePlaces = (tasks: readonly FactoryTask[], settled: boolean): readonly FactoryTask[] => {
  const [places, setPlaces] = useState<readonly string[]>([]);
  const at = new Map(places.map((id, index) => [id, index]));
  const added = tasks.map(idOf).filter((id) => !at.has(id));
  if (settled && added.length > 0) setPlaces([...places, ...added]);
  const placeOf = (task: FactoryTask): number => at.get(idOf(task)) ?? places.length;
  return tasks.toSorted((a, b) => placeOf(a) - placeOf(b));
};

// The mark of a state: its own fill or pattern as well as its color, with a ring around a stuck one.
const FactorySquare = ({
  state,
  stuck = false,
  dim = false,
  still = false,
}: {
  state: TaskState;
  stuck?: boolean;
  dim?: boolean;
  still?: boolean;
}): ReactNode => (
  <span
    aria-hidden="true"
    className="factory-square"
    data-state={state}
    data-stuck={stuck ? 'true' : undefined}
    data-dim={dim ? 'true' : undefined}
    data-static={still ? 'true' : undefined}
  />
);

const FactoryLegend = (): ReactNode => (
  <ul className="factory-legend" aria-label={text('ui.factory.legend')}>
    {TASK_STATES.map((state) => (
      <li key={state}>
        <FactorySquare state={state} still />
        <span>{text('ui.factory.legend-item', { item: state })}</span>
      </li>
    ))}
    <li>
      <FactorySquare state="working" stuck still />
      <span>{text('ui.factory.legend-item', { item: 'stuck' })}</span>
    </li>
  </ul>
);

const RepoChip = ({
  item,
  pinned,
  toggle,
}: {
  item: RepoKeyItem;
  pinned: boolean;
  toggle: (repo: string) => void;
}): ReactNode => {
  const page = useLinks().page(item.repo, null);
  return (
    <span className="factory-repo-pill">
      <button type="button" className="factory-chip" aria-pressed={pinned} onClick={() => toggle(item.repo)}>
        <span className="factory-chip-code">{item.code}</span>
        <span className="factory-chip-name">{item.shortRepo}</span>
        <Text span size="xs" c="dimmed">
          {String(item.count)}
        </Text>
      </button>
      {page !== null && (
        <a
          href={page}
          target="_blank"
          rel="noreferrer"
          className="factory-repo-link"
          aria-label={text('ui.repo.github', { repo: item.repo })}
          title={text('ui.repo.github', { repo: item.repo })}
        >
          <ExternalLink size={12} aria-hidden />
        </a>
      )}
    </span>
  );
};

const RepoKey = ({
  repos,
  pin,
  toggle,
}: {
  repos: readonly RepoKeyItem[];
  pin: string | null;
  toggle: (repo: string) => void;
}): ReactNode => {
  const { closed, toggle: toggleOwner } = useClosedOwners();
  const owners = [...Map.groupBy(repos, ({ repo }) => ownerOf(repo))].toSorted(([a], [b]) => a.localeCompare(b));
  return (
    <Stack gap="xs">
      <span className="factory-repos-label">{text('ui.factory.repos')}</span>
      <Stack gap="xs" className="factory-owner-list">
        {owners.map(([owner, items]) => {
          const open = !closed.has(owner);
          return (
            <div key={owner} className="factory-owner-group">
              <OwnerHeader
                owner={owner}
                count={items.reduce((sum, item) => sum + item.count, 0)}
                open={open}
                onToggle={() => toggleOwner(owner)}
                compact
              />
              {open && (
                <Group gap={6}>
                  {items.map((item) => (
                    <RepoChip key={item.repo} item={item} pinned={pin === item.repo} toggle={toggle} />
                  ))}
                </Group>
              )}
            </div>
          );
        })}
      </Stack>
    </Stack>
  );
};

const TaskCard = ({ task }: { task: FactoryTask }): ReactNode => {
  const meta = metaLine(task);
  return (
    <Stack gap="xs" justify="space-between">
      <Stack gap={4}>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <a href={task.url ?? undefined} target="_blank" rel="noreferrer" className="factory-ref" title={task.ref}>
            {task.ref}
          </a>
          <StatusBadge kind="live" status={task.stuck ? 'stuck' : task.state}>
            {stateLabel(task)}
          </StatusBadge>
        </Group>
        <Text size="sm" fw={500} lineClamp={2} title={task.title}>
          {task.title}
        </Text>
        <Text size="xs" c="dimmed" truncate="end" title={meta || undefined} aria-hidden={meta === '' || undefined}>
          {meta || '\u00a0'}
        </Text>
      </Stack>
      <Group gap="xs">
        {task.taskId !== null ? (
          <Button
            size="compact-sm"
            variant="filled"
            renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId: task.taskId ?? '' }} {...props} />}
          >
            {text('ui.factory.open-details')}
          </Button>
        ) : (
          task.url !== null && (
            <Button size="compact-sm" variant="filled" component="a" href={task.url}>
              {text('ui.factory.open-details')}
            </Button>
          )
        )}
        {task.url !== null && (
          <Button size="compact-sm" variant="default" component="a" href={task.url}>
            {text('ui.factory.github')}
          </Button>
        )}
      </Group>
    </Stack>
  );
};

const SummaryTotals = ({ totals, pin }: { totals: FactoryTotals; pin: string | null }): ReactNode => (
  <Stack gap="sm" justify="space-between">
    <div className="factory-totals">
      {(
        [
          ['active', totals.active, false],
          ['needs', totals.needs, totals.needs > 0],
          ['stuck', totals.stuck, false],
          ['shipped', totals.shipped, false],
        ] as const
      ).map(([stat, count, warn]) => (
        <Stack key={stat} gap={2}>
          <span className="factory-stat-value" data-warn={warn ? 'true' : undefined}>
            {String(count)}
          </span>
          <Text size="xs" c="dimmed">
            {text('ui.factory.stat', { stat })}
          </Text>
        </Stack>
      ))}
    </div>
    <Text size="xs" c="dimmed">
      {pin === null ? text('ui.factory.scope-all') : text('ui.factory.scope-repo', { repo: pin })}
    </Text>
  </Stack>
);

const FactoryHeader = ({
  running,
  total,
  repoCount,
  filter,
  needsCount,
  choose,
}: {
  running: boolean;
  total: number;
  repoCount: number;
  filter: FactoryFilter;
  needsCount: number;
  choose: (next: FactoryFilter) => void;
}): ReactNode => (
  <Group justify="space-between" align="center" gap="md">
    <Stack gap={4}>
      <Group gap="xs" align="center">
        <Title order={2} size="h4" id="factory-heading">
          {text('ui.factory.title')}
        </Title>
        {running && (
          <span className="factory-live">
            <span className="live-dot" aria-hidden="true" />
            {text('ui.factory.live')}
          </span>
        )}
      </Group>
      <Text size="sm" c="dimmed">
        {text('ui.factory.summary', { count: total, repos: repoCount })}
      </Text>
    </Stack>
    <FilterSegments
      options={FACTORY_FILTERS}
      value={filter}
      counts={{ needs: needsCount }}
      className="factory-filters"
      choose={choose}
    />
  </Group>
);

const FactoryGrid = ({
  tasks,
  focusedRepo,
  filter,
  onHover,
  onOpen,
  hidden,
}: {
  /** Whether the project filter left tasks out. */
  hidden: boolean;
  tasks: readonly FactoryTask[];
  focusedRepo: string | null;
  filter: FactoryFilter;
  onHover: (task: FactoryTask | null) => void;
  onOpen: (task: FactoryTask) => void;
}): ReactNode =>
  tasks.length === 0 ? (
    <Text size="sm" c="dimmed">
      {text('ui.factory.empty', { filtered: hidden ? 'yes' : 'no' })}
    </Text>
  ) : (
    <div
      className="factory-grid"
      data-dense={tasks.length > DENSE ? 'true' : undefined}
      role="group"
      aria-label={text('ui.factory.grid')}
      onMouseLeave={() => onHover(null)}
    >
      {tasks.map((task) => {
        const dim = (focusedRepo !== null && task.repo !== focusedRepo) || !matchesFactoryFilter(task, filter);
        return (
          <button
            key={idOf(task)}
            type="button"
            className="factory-cell"
            data-dim={dim ? 'true' : undefined}
            onMouseEnter={() => onHover(task)}
            onFocus={() => onHover(task)}
            onBlur={() => onHover(null)}
            onClick={() => onOpen(task)}
          >
            <FactorySquare state={task.state} stuck={task.stuck} dim={dim} />
            <span className="factory-code">{task.code}</span>
            <VisuallyHidden>{` ${task.ref}, ${stateLabel(task)}`}</VisuallyHidden>
          </button>
        );
      })}
    </div>
  );

interface FactoryMapProps {
  overview: Watched;
  keep: (ref: string) => boolean;
  tasks: readonly Task[] | null;
  journal: components['schemas']['RunList'] | null;
  stuckMinutes: number | null;
  /** Whether the read of the runs, which say what is at work, has ended, failed or not: the squares take their places then. */
  settled: boolean;
}

const useOpenTask = () => {
  const navigate = useNavigate();
  return ({ taskId, url }: FactoryTask): void => {
    if (taskId !== null) void navigate({ to: '/tasks/$taskId', params: { taskId } });
    else if (url !== null) window.location.assign(url);
  };
};

/**
 * Factory map of every task on Home: one square per task with its two-letter monospace repository code, state
 * filters, legend, repository key, totals and hover/focus task card.
 */
export const FactoryMap = ({ overview, keep, settled, ...reads }: FactoryMapProps): ReactNode => {
  const now = useNow();
  const links = useLinks();
  const open = useOpenTask();
  const [filter, setFilter] = useState<FactoryFilter>('all');
  const [pin, setPin] = useState<string | null>(null);
  // The card reads the hovered task from the current tasks, so a run that moves it moves the card's state too.
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const every = factoryTasks(overview, { ...reads, now, links });
  const scoped = every.filter(({ repo }) => keep(repo));
  const all = usePlaces(scoped, settled);
  const hover = all.find((task) => idOf(task) === hoverKey) ?? null;
  // Clear the key when its task leaves, so the card does not reopen if the task returns.
  if (hoverKey !== null && hover === null) setHoverKey(null);
  const repos = factoryRepoKeys(all);
  // A pin ends with its repository, so a change of project scope never leaves every square dimmed.
  if (pin !== null && !repos.some(({ repo }) => repo === pin)) setPin(null);
  const totals = factoryTotals(all, pin);
  const needsAll = all.filter(({ state }) => state === 'needs').length;
  return (
    <Paper
      component="section"
      aria-labelledby="factory-heading"
      withBorder
      radius="lg"
      p="lg"
      className="factory-section"
    >
      <FactoryHeader
        running={overview.health.running}
        total={all.length}
        repoCount={repos.length}
        filter={filter}
        needsCount={needsAll}
        choose={setFilter}
      />
      <FactoryGrid
        tasks={all}
        hidden={every.length > scoped.length}
        focusedRepo={hover?.repo ?? pin}
        filter={filter}
        onHover={(task) => setHoverKey(task === null ? null : idOf(task))}
        onOpen={open}
      />
      <FactoryLegend />
      <div className="factory-footer">
        <RepoKey repos={repos} pin={pin} toggle={(repo) => setPin((current) => (current === repo ? null : repo))} />
        <div className="factory-card" aria-live="polite">
          {hover !== null ? <TaskCard task={hover} /> : <SummaryTotals totals={totals} pin={pin} />}
        </div>
      </div>
    </Paper>
  );
};
