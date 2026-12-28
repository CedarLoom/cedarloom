import type { Api } from './api.ts';
import { Button, Group, List, Stack, Text, Title } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import { FilterChips } from './filter-chips.tsx';
import { Empty } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { ShowMore } from './show-more.tsx';
import { costText, timeText } from './task-format.ts';
import type { Task } from './task-measures.ts';
import { When } from './when.tsx';

type Events = components['schemas']['TaskEvents'];
type Line = Events['events'][number];
const FILTERS = ['all', 'step', 'push', 'ci', 'review', 'refusal', 'question', 'answer', 'approval', 'merge'] as const;
// The lines of a group before the rest folds.
const FOLDED = 8;

// A step's outcome, cost and agent arrive after its line, so they are no part of what the line is.
// A waiting worker's question names its step only once its job ends.
const keyOf = ({ kind, at, step, detail }: Line): string =>
  `${kind} ${at} ${kind === 'question' ? '' : (step ?? '')} ${kind === 'step' ? '' : detail}`;

interface StepGroup {
  id: string;
  step: string | null;
  lines: Line[];
}
// A group starts where a line names another step; a line that names none stays with the step before it.
const groupsOf = (lines: readonly Line[]): StepGroup[] => {
  const groups: StepGroup[] = [];
  for (const line of lines) {
    const last = groups.at(-1);
    if (last === undefined || (line.step !== null && line.step !== last.step))
      groups.push({ id: keyOf(line), step: line.step, lines: [line] });
    else last.lines.push(line);
  }
  return groups;
};

const EventLine = ({ line }: { line: Line }): ReactNode => (
  <Group gap="xs" wrap="wrap">
    <Text size="sm" c="dimmed">
      <When time={line.at} />
    </Text>
    <Text size="sm" fw={600}>
      {text('ui.task.events.kind', { kind: line.kind })}
    </Text>
    <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
      {line.detail}
    </Text>
    <Text size="sm" c="dimmed">
      {line.by ?? text('ui.tasks.none')}
    </Text>
    {line.kind === 'step' && <Text size="sm">{costText(line.cost_usd ?? null)}</Text>}
  </Group>
);

// The lines to show: one that arrives among those already shown waits for a press, so no line moves under the reader;
// newer ones go below.
const useHeld = (events: readonly Line[]): { shown: Line[]; late: number; show: () => void } => {
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(() => new Set(events.map(keyOf)));
  const last = events.findLastIndex((line) => accepted.has(keyOf(line)));
  const appended = events.filter((line, index) => index > last && !accepted.has(keyOf(line)));
  if (appended.length > 0) setAccepted(new Set([...accepted, ...appended.map(keyOf)]));
  const shown = events.filter((line) => accepted.has(keyOf(line)) || appended.includes(line));
  return { shown, late: events.length - shown.length, show: () => setAccepted(new Set(events.map(keyOf))) };
};

const Retention = ({ goneBefore, goneFrom }: Pick<Events, 'goneBefore' | 'goneFrom'>): ReactNode => (
  <>
    {goneBefore !== null && <Text size="sm">{text('ui.task.events.gone', { time: timeText(goneBefore) })}</Text>}
    {goneFrom !== null && (
      <Text size="sm" c="dimmed">
        {text('ui.task.events.kept', { time: timeText(goneFrom) })}
      </Text>
    )}
  </>
);

const StepLines = ({ step, lines }: Omit<StepGroup, 'id'>): ReactNode => (
  <Stack gap="xs" w="100%" role="group" aria-label={step ?? text('ui.task.events.no-step')}>
    <Title order={3} size="h5">
      {step ?? text('ui.task.events.no-step')}
    </Title>
    <ShowMore items={lines} count={FOLDED}>
      {(visible) => (
        <List listStyleType="none" spacing={4}>
          {visible.map((line, index) => (
            <List.Item key={`${keyOf(line)} ${String(index)}`}>
              <EventLine line={line} />
            </List.Item>
          ))}
        </List>
      )}
    </ShowMore>
  </Stack>
);

// The events of a task by step, filtered by kind.
const EventGroups = ({ events, goneBefore, goneFrom, unread }: Events): ReactNode => {
  const timeline = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const { shown, late, show } = useHeld(events);
  const missed = unread > 0 && <Text size="sm">{text('ui.task.events.unread', { count: unread })}</Text>;
  if (events.length === 0) {
    if (goneBefore === null && goneFrom === null && unread === 0) return null;
    return (
      <Stack align="flex-start" w="100%">
        {missed}
        <Retention goneBefore={goneBefore} goneFrom={goneFrom} />
      </Stack>
    );
  }
  const groups = groupsOf(shown).flatMap((group) => {
    const lines = group.lines.filter((line) => filter === 'all' || line.kind === filter);
    return lines.length === 0 ? [] : [{ ...group, lines }];
  });
  return (
    <Stack ref={timeline} tabIndex={-1} align="flex-start" w="100%">
      {missed}
      <Retention goneBefore={goneBefore} goneFrom={goneFrom} />
      <FilterChips
        name={text('ui.task.events.filter')}
        values={FILTERS}
        picked={filter}
        label={(kind) => text('ui.task.events.kind', { kind })}
        pick={setFilter}
      />
      {groups.length === 0 && <Empty>{text('ui.empty')}</Empty>}
      {groups.map(({ id, step, lines }) => (
        <StepLines key={id} step={step} lines={lines} />
      ))}
      {late > 0 && (
        <Button
          variant="default"
          size="compact-sm"
          onClick={() => {
            show();
            // The button goes with the press, so the focus moves to the timeline.
            timeline.current?.focus({ preventScroll: true });
          }}
        >
          {text('ui.task.events.late', { count: late })}
        </Button>
      )}
    </Stack>
  );
};

// A step that runs gains its cost and outcome without a journal write, so the events are read again each minute.
const REFRESH_MS = 60_000;

/** What happened in the task of an issue or pull request, from `cedarloom task --events`. */
export const TaskEvents = ({ task, client }: { task: Task; client: Api }): ReactNode => {
  const number = task.pr ?? task.issue;
  if (number === null) return null;
  const query = { repo: task.repo, number: String(number) };
  return (
    <Load
      // Under the runs' key, so a `run.changed` event reads the events again.
      queryKey={['task-runs', 'events', query]}
      request={() => client.GET('/api/task-events', { params: { query } })}
      every={REFRESH_MS}
    >
      {(found) => <EventGroups key={`${query.repo}#${query.number}`} {...found} />}
    </Load>
  );
};
