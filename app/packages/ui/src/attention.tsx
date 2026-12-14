import {
  type AttentionReads,
  type AttentionThresholds,
  attentionItems,
  attentionVerdict,
  type Finding,
  type OwnerSteps,
  type SetupChecks,
  type TaskList,
} from '@cedarloom/core';
import { Group, List, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { type Answered, dataOf, Failed, failureOf } from './load.tsx';
import { text } from './message.ts';
import { useNow } from './when.tsx';

/** The answers Home's attention list rests on, each as it arrived so far. */
export interface AttentionAnswers {
  overview: Answered<NonNullable<AttentionReads['overview']>>;
  setup: Answered<SetupChecks>;
  tasks: Answered<TaskList>;
  steps: Answered<OwnerSteps>;
  thresholds: Answered<AttentionThresholds>;
}

// Each item as a row: its tone as a badge, then its message.
const Items = ({ items }: { items: readonly Finding[] }): ReactNode => (
  <List listStyleType="none" spacing="xs">
    {items.map((item, index) => (
      // Items carry no id, and two owner steps may read the same.
      <List.Item key={index}>
        <Group gap="xs" wrap="nowrap" align="baseline">
          <StatusBadge kind="attention" status={item.severity}>
            {text('ui.attention.severity', { severity: item.severity })}
          </StatusBadge>
          <Text span>{text(item.code, item.params)}</Text>
        </Group>
      </List.Item>
    ))}
  </List>
);

// Why a read failed, or why the read after a remembered answer did, which leaves its items as they were.
const problemOf = <T,>(answered: Answered<T>): string | null =>
  failureOf(answered) ?? (answered === null || answered === 'unreachable' ? null : (answered.kept?.failure ?? null));

/**
 * The verdict, once every read answered, over the problems and waiting items of the reads that answered so far, each a
 * row; then why a read other than the overview failed, which the overview's own part shows, each cause once.
 */
export const Attention = ({ answers }: { answers: AttentionAnswers }): ReactNode => {
  const now = useNow();
  const tasks = dataOf(answers.tasks);
  const reads: AttentionReads = {
    overview: dataOf(answers.overview),
    setup: dataOf(answers.setup),
    tasks: tasks === null ? null : tasks.tasks,
    steps: dataOf(answers.steps),
    thresholds: dataOf(answers.thresholds),
  };
  const items = attentionItems(reads, now);
  const verdict = attentionVerdict(
    reads,
    items,
    Object.values(answers).some((answered) => problemOf(answered) !== null),
  );
  // Reads that fail for one cause, such as a missing command, say it once.
  const failures = new Set(
    [
      problemOf(answers.setup),
      problemOf(answers.tasks),
      problemOf(answers.steps),
      problemOf(answers.thresholds),
    ].filter((failure) => failure !== null),
  );
  return (
    <Paper withBorder radius="lg" p="md">
      <Stack gap="sm">
        {Object.values(answers).includes(null) ? (
          <Loader role="status" aria-label={text('ui.loading')} />
        ) : (
          <Title order={2} size="h3">
            {text(verdict.code, verdict.params)}
          </Title>
        )}
        {items.length > 0 && <Items items={items} />}
        {[...failures].map((message) => (
          <Failed key={message} message={message} focus={false} />
        ))}
      </Stack>
    </Paper>
  );
};
