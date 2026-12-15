import {
  type AttentionReads,
  type AttentionThresholds,
  attentionItems,
  attentionVerdict,
  type ChoicesMade,
  type Finding,
  type OwnerSteps,
  type SetupChecks,
  type TaskList,
  type UsageReport,
  type WatcherRuns,
} from '@cedarloom/core';
import { Anchor, Group, List, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { type Answered, type Asked, dataOf, Failed, failureOf } from './load.tsx';
import { text } from './message.ts';
import { ItemLink } from './starts.tsx';
import { useNow } from './when.tsx';

/** The answers Home's attention list rests on, each as it arrived so far. */
export interface AttentionAnswers {
  overview: Asked<NonNullable<AttentionReads['overview']>>;
  setup: Asked<SetupChecks>;
  tasks: Asked<TaskList>;
  steps: Asked<OwnerSteps>;
  thresholds: Asked<AttentionThresholds>;
  usage: Asked<UsageReport>;
  runs: Asked<WatcherRuns>;
  choices: Asked<ChoicesMade>;
}

// The rows that count the last day's choices made for the owner, each with the risk Choices made for you keeps.
const CHOICE_ROWS: Partial<Record<Finding['code'], 'critical' | undefined>> = {
  'attention.choices-critical': 'critical',
  'attention.choices-made': undefined,
};

// An item's message, as a link to the page of the task it names or to the choices it counts.
const ItemText = ({ item: { code, params } }: { item: Finding }): ReactNode => {
  if (Object.hasOwn(CHOICE_ROWS, code))
    return (
      <Anchor
        renderRoot={(props) => (
          <Link to="/kaizen" search={{ tab: 'choices', since: '24h', risk: CHOICE_ROWS[code] }} {...props} />
        )}
      >
        {text(code, params)}
      </Anchor>
    );
  return typeof params['task'] === 'string' ? (
    <ItemLink item={params['task']}>{text(code, params)}</ItemLink>
  ) : (
    <Text span>{text(code, params)}</Text>
  );
};

// The reason a failed task's last job gave, which cedarloom's worker or watcher wrote; blank without one.
const ItemReason = ({ item: { code, params } }: { item: Finding }): ReactNode =>
  code === 'attention.task-gave-up' && typeof params['reason'] === 'string' ? (
    <Text span size="sm" c="dimmed">
      {params['reason']}
    </Text>
  ) : null;

// Each item as a row: its tone as a badge, then its message and a failed task's reason.
const Items = ({ items }: { items: readonly Finding[] }): ReactNode => (
  <List listStyleType="none" spacing="xs">
    {items.map((item, index) => (
      // Items carry no id, and two owner steps may read the same.
      <List.Item key={index}>
        <Group gap="xs" wrap="nowrap" align="baseline">
          <StatusBadge kind="attention" status={item.severity}>
            {text('ui.attention.severity', { severity: item.severity })}
          </StatusBadge>
          <ItemText item={item} />
          <ItemReason item={item} />
        </Group>
      </List.Item>
    ))}
  </List>
);

// Why a read failed, or why the read after a remembered answer did, which leaves its items as they were.
const problemOf = <T,>(answered: Answered<T>): string | null =>
  failureOf(answered) ?? (answered === null || answered === 'unreachable' ? null : (answered.kept?.failure ?? null));

// The data of each answer that arrived without a refusal.
const readsOf = (answers: AttentionAnswers): AttentionReads => {
  const tasks = dataOf(answers.tasks.answered);
  return {
    overview: dataOf(answers.overview.answered),
    setup: dataOf(answers.setup.answered),
    tasks: tasks === null ? null : tasks.tasks,
    steps: dataOf(answers.steps.answered),
    thresholds: dataOf(answers.thresholds.answered),
    usage: dataOf(answers.usage.answered),
    runs: dataOf(answers.runs.answered),
    choices: dataOf(answers.choices.answered)?.choices ?? null,
  };
};

/**
 * The verdict, once every read answered, over the problems and waiting items of the reads that answered so far, each a
 * row; then why a read other than the overview failed, which the overview's own part shows, each cause once, with Try
 * again for the reads it failed.
 */
export const Attention = ({ answers }: { answers: AttentionAnswers }): ReactNode => {
  const now = useNow();
  const reads = readsOf(answers);
  const items = attentionItems(reads, now);
  const verdict = attentionVerdict(
    reads,
    items,
    Object.values(answers).some(({ answered }) => problemOf(answered) !== null),
  );
  // Reads that fail for one cause, such as a missing command, say it once, and Try again asks each of them again; a
  // remembered answer whose next read failed keeps its items, so it is not asked again.
  const failures = new Map<string, (() => void)[]>();
  const others: Asked<unknown>[] = Object.values(answers).filter((asked) => asked !== answers.overview);
  for (const { answered, again } of others) {
    const failure = problemOf(answered);
    const asks = failureOf(answered) === null ? [] : [again];
    if (failure !== null) failures.set(failure, [...(failures.get(failure) ?? []), ...asks]);
  }
  return (
    <Paper withBorder radius="lg" p="md">
      <Stack gap="sm">
        {Object.values(answers).some(({ answered }) => answered === null) ? (
          <Loader role="status" aria-label={text('ui.loading')} />
        ) : (
          <Title order={2} size="h3">
            {text(verdict.code, verdict.params)}
          </Title>
        )}
        {items.length > 0 && <Items items={items} />}
        {[...failures].map(([message, asks]) => (
          <Failed
            key={message}
            message={message}
            focus={false}
            {...(asks.length > 0 && {
              again: () => {
                for (const ask of asks) ask();
              },
            })}
          />
        ))}
      </Stack>
    </Paper>
  );
};
