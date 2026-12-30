import { TASK_FILTERS, type TaskFilter } from '@cedarloom/core';
import { Button, Group, NativeSelect, Popover, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { Choice } from './choice.tsx';
import { FilterChips } from './filter-chips.tsx';
import { text } from './message.ts';
import { filtered, ORDER_NAMES, type Period, PERIOD_NAMES, type Task, valueCounts } from './task-measures.ts';
import { statusText } from './task.tsx';
import type { TasksSearch } from './view-search.ts';

// The statuses with a chip; every other one, and every other filter, is under More filters.
const CHIPS = ['all', 'running', 'merged', 'failed'] as const;

// A message key holds no hyphen.
const keyOf = (name: string): string => name.replaceAll('-', '_');

/** A filter's value as its select shows it; a model, an agent, a priority or a flow under its own name. */
export const valueText = (filter: TaskFilter, value: string): string => {
  if (filter === 'status') return statusText(value);
  // A flow may be named as a kind of work or a risk class is, which have translations.
  if (filter === 'flow' && value !== 'none') return value;
  return value.startsWith('@') ? value.slice(1) : text('ui.tasks.value', { key: keyOf(value), value });
};

type Props = { tasks: readonly Task[]; search: TasksSearch; show: (change: TasksSearch) => void };

// A login is a value of Created by with an @, which keeps it apart from a group of that name.
const isPerson = ({ value }: { value: string }): boolean => value.startsWith('@');

// A filter's select: all, then each value with the number of tasks that have it, whatever else is picked, so no label changes with
// another filter. The people of Created by follow its groups under a heading.
const Pick = ({ filter, tasks, search, show }: Props & { filter: TaskFilter }): ReactNode => {
  const picked = search[filter] ?? '';
  const counts = valueCounts(tasks, filter);
  // A value of the address that no task has, as in an old link.
  if (picked !== '' && !counts.has(picked)) counts.set(picked, 0);
  const options = [...counts].map(([value, count]) => ({
    value,
    label: text('ui.tasks.option', { value: valueText(filter, value), count: String(count) }),
  }));
  const all = { value: '', label: text('ui.tasks.all', { filter }) };
  const groups = [
    { group: text('ui.tasks.authors', { kind: 'groups' }), items: options.filter((option) => !isPerson(option)) },
    { group: text('ui.tasks.authors', { kind: 'people' }), items: options.filter(isPerson) },
  ];
  return (
    <NativeSelect
      label={text('ui.tasks.filter', { filter: keyOf(filter) })}
      value={picked}
      data={[all, ...(filter === 'created-by' ? groups.filter(({ items }) => items.length > 0) : options)]}
      onChange={({ currentTarget: { value } }) => show({ [filter]: value || undefined })}
    />
  );
};

// The other filters in a popover over the page, so opening them moves nothing; its button counts those in use.
const More = (props: Props): ReactNode => {
  // A status its chip shows is not counted a second time.
  const chip = CHIPS.some((status) => status === props.search.status);
  const used = TASK_FILTERS.filter((filter) => props.search[filter] !== undefined).length - Number(chip);
  const label = text('ui.tasks.more', { count: used });
  return (
    <Popover
      position="bottom-end"
      withArrow
      shadow="md"
      trapFocus
      width="min(26rem, 92vw)"
      transitionProps={{ duration: 0 }}
    >
      <Popover.Target>
        <Button variant="default" style={{ alignSelf: 'end' }}>
          {label}
        </Button>
      </Popover.Target>
      <Popover.Dropdown role="dialog" aria-label={label}>
        <SimpleGrid cols={2} spacing="sm">
          {TASK_FILTERS.map((filter) => (
            <Pick key={filter} filter={filter} {...props} />
          ))}
        </SimpleGrid>
      </Popover.Dropdown>
    </Popover>
  );
};

// Clears every filter, but not the order. It stays in place without one, and keeps the focus as it clears the last.
const Clear = ({ search, clear }: { search: TasksSearch; clear: (change: TasksSearch) => void }): ReactNode => {
  const inUse = (['search', 'period', ...TASK_FILTERS] as const).filter((name) => search[name] !== undefined);
  return (
    <Button
      variant="subtle"
      style={{ alignSelf: 'end' }}
      {...(inUse.length === 0 && { 'data-disabled': true })}
      aria-disabled={inUse.length === 0}
      onClick={() => clear(Object.fromEntries(inUse.map((name) => [name, undefined])))}
    >
      {text('ui.tasks.clear')}
    </Button>
  );
};

// A period with the number of tasks in it, whatever else is picked; all time counts none, as the All of the other filters.
const periodText = (tasks: readonly Task[], period: Period, now: number): string => {
  const value = text('ui.tasks.period', { period });
  if (period === 'all') return value;
  return text('ui.tasks.option', { value, count: String(filtered(tasks, {}, period, now).length) });
};

// The statuses most asked for, each with its number of tasks, whatever else is picked.
const StatusChips = ({ tasks, search, show }: Props): ReactNode => {
  const counts = valueCounts(tasks, 'status');
  return (
    <FilterChips
      name={text('ui.tasks.filter', { filter: 'status' })}
      values={CHIPS}
      picked={search.status ?? 'all'}
      label={(status) =>
        status === 'all'
          ? `${text('ui.tasks.all', { filter: 'chip' })} ${String(tasks.length)}`
          : `${statusText(status)} ${String(counts.get(status) ?? 0)}`
      }
      pick={(status) => show({ status: status === 'all' ? undefined : status })}
    />
  );
};

/** The search and status chips, then the other filters and the order in a grid of fixed cells, then how many of all `tasks` are `shown`. */
export const TaskFilters = ({ shown, now, ...props }: Props & { shown: number; now: number }): ReactNode => {
  const { tasks, search, show } = props;
  // The address follows the field, which keeps what is typed.
  const [typed, setTyped] = useState(search.search ?? '');
  return (
    <Stack maw="48rem">
      <Group align="flex-end" gap="sm">
        <TextInput
          type="search"
          w={{ base: '100%', xs: '16rem' }}
          label={text('ui.tasks.filter', { filter: 'search' })}
          placeholder={text('ui.tasks.search')}
          value={typed}
          onChange={({ currentTarget: { value } }) => {
            setTyped(value);
            show({ search: value.trim() || undefined });
          }}
        />
        <StatusChips {...props} />
      </Group>
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <Choice
          name={text('ui.tasks.filter', { filter: 'period' })}
          value={search.period ?? 'all'}
          values={PERIOD_NAMES}
          label={(period) => periodText(tasks, period, now)}
          // All is the default, which the address leaves out.
          choose={(period) => show({ period: period === 'all' ? undefined : period })}
        />
        <Choice
          name={text('ui.tasks.filter', { filter: 'sort' })}
          value={search.order ?? 'newest'}
          values={ORDER_NAMES}
          label={(sort) => text('ui.tasks.sort', { sort })}
          choose={(order) => show({ order })}
        />
        <More {...props} />
        <Clear
          search={search}
          clear={(change) => {
            setTyped('');
            show(change);
          }}
        />
      </SimpleGrid>
      {/* No status role, which marks a view that still loads. */}
      <Text aria-live="polite" size="sm" c="dimmed">
        {text('ui.tasks.shown', { shown, all: tasks.length })}
      </Text>
    </Stack>
  );
};
