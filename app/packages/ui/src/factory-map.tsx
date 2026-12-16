import './factory-map.css';
import { Button, Group, Paper, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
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
} from './factory-map.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import type { Task } from './task-measures.ts';
import { TaskSquare } from './task-square.tsx';
import { useNow } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

const stateLabel = (task: Pick<FactoryTask, 'state' | 'stuck'>): string => {
  const base = text('ui.factory.state', { state: task.state });
  return task.stuck ? `${base} · ${text('ui.factory.stuck')}` : base;
};

const metaLine = (task: FactoryTask): string => {
  const parts: string[] = [];
  if (task.agent !== null) parts.push(task.agent);
  const age = ageText(task.ageMs);
  if (age !== null) {
    parts.push(task.state === 'queued' ? text('ui.factory.queued-for', { age }) : text('ui.factory.for', { age }));
  }
  return parts.join(' · ');
};

const FactoryFilters = ({
  filter,
  needsCount,
  choose,
}: {
  filter: FactoryFilter;
  needsCount: number;
  choose: (next: FactoryFilter) => void;
}): ReactNode => (
  <div className="factory-filters" role="group" aria-label={text('ui.factory.show')}>
    {FACTORY_FILTERS.map((option) => {
      const label = text('ui.factory.filter', { filter: option });
      const shown = option === 'needs' && needsCount > 0 ? `${label} ${String(needsCount)}` : label;
      return (
        <button
          key={option}
          type="button"
          className="factory-seg"
          aria-pressed={filter === option}
          onClick={() => choose(option)}
        >
          {shown}
        </button>
      );
    })}
  </div>
);

const FactoryLegend = (): ReactNode => (
  <ul className="factory-legend" aria-label={text('ui.factory.legend')}>
    {TASK_STATES.map((state) => (
      <li key={state}>
        <TaskSquare state={state} size="xs" still />
        <span>{text('ui.factory.legend-item', { item: state })}</span>
      </li>
    ))}
    <li>
      <TaskSquare state="working" size="xs" stuck still />
      <span>{text('ui.factory.legend-item', { item: 'stuck' })}</span>
    </li>
  </ul>
);

const RepoKey = ({
  repos,
  pin,
  toggle,
}: {
  repos: readonly RepoKeyItem[];
  pin: string | null;
  toggle: (repo: string) => void;
}): ReactNode => (
  <Stack gap="xs">
    <span className="factory-repos-label">{text('ui.factory.repos')}</span>
    <Group gap={6}>
      {repos.map((item) => (
        <button
          key={item.repo}
          type="button"
          className="factory-chip"
          aria-pressed={pin === item.repo}
          onClick={() => toggle(item.repo)}
        >
          <span className="factory-chip-code">{item.code}</span>
          <span>{item.shortRepo}</span>
          <Text span size="xs" c="dimmed">
            {String(item.count)}
          </Text>
        </button>
      ))}
    </Group>
  </Stack>
);

const TaskCard = ({ task }: { task: FactoryTask }): ReactNode => {
  const meta = metaLine(task);
  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <span className="factory-ref">{task.ref}</span>
        <span className="badge" data-tone={task.state === 'needs' ? 'warn' : 'neutral'}>
          {stateLabel(task)}
        </span>
      </Group>
      <Text size="sm" fw={500}>
        {task.title}
      </Text>
      {meta !== '' && (
        <Text size="xs" c="dimmed">
          {meta}
        </Text>
      )}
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
          <Button size="compact-sm" variant="filled" component="a" href={task.url}>
            {text('ui.factory.open-details')}
          </Button>
        )}
        <Button size="compact-sm" variant="default" component="a" href={task.url}>
          {text('ui.factory.github')}
        </Button>
      </Group>
    </Stack>
  );
};

const SummaryTotals = ({ totals, pin }: { totals: FactoryTotals; pin: string | null }): ReactNode => (
  <Stack gap="sm">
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
    <FactoryFilters filter={filter} needsCount={needsCount} choose={choose} />
  </Group>
);

const FactoryGrid = ({
  tasks,
  focusedRepo,
  filter,
  onHover,
  onOpen,
}: {
  tasks: readonly FactoryTask[];
  focusedRepo: string | null;
  filter: FactoryFilter;
  onHover: (task: FactoryTask | null) => void;
  onOpen: (task: FactoryTask) => void;
}): ReactNode =>
  tasks.length === 0 ? (
    <Text size="sm" c="dimmed">
      {text('ui.empty')}
    </Text>
  ) : (
    <div className="factory-grid" role="group" aria-label={text('ui.factory.grid')} onMouseLeave={() => onHover(null)}>
      {tasks.map((task) => {
        const dim = (focusedRepo !== null && task.repo !== focusedRepo) || !matchesFactoryFilter(task, filter);
        return (
          <button
            key={task.key}
            type="button"
            className="factory-cell"
            data-dim={dim ? 'true' : undefined}
            onMouseEnter={() => onHover(task)}
            onFocus={() => onHover(task)}
            onBlur={() => onHover(null)}
            onClick={() => onOpen(task)}
          >
            <TaskSquare state={task.state} stuck={task.stuck} dim={dim} />
            <span className="factory-code">{task.code}</span>
            <VisuallyHidden>{` ${task.ref}, ${stateLabel(task)}`}</VisuallyHidden>
          </button>
        );
      })}
    </div>
  );

interface FactoryMapProps {
  overview: Watched;
  tasks: readonly Task[] | null;
  initialActive?: FactoryTask | null;
}

const useOpenTask = () => {
  const navigate = useNavigate();
  return (task: FactoryTask): void => {
    if (task.taskId !== null) void navigate({ to: '/tasks/$taskId', params: { taskId: task.taskId } });
    else window.location.assign(task.url);
  };
};

/**
 * Factory map of every task on Home: one square per task with its two-letter monospace repository code, state
 * filters, legend, repository key, totals and hover/focus task card.
 */
export const FactoryMap = ({ overview, tasks, initialActive = null }: FactoryMapProps): ReactNode => {
  const now = useNow();
  const open = useOpenTask();
  const [filter, setFilter] = useState<FactoryFilter>('all');
  const [pin, setPin] = useState<string | null>(null);
  const [hover, setHover] = useState<FactoryTask | null>(initialActive);
  const all = factoryTasks(overview, { tasks, now });
  const repos = factoryRepoKeys(all);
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
      <FactoryGrid tasks={all} focusedRepo={hover?.repo ?? pin} filter={filter} onHover={setHover} onOpen={open} />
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
