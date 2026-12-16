import './attention.css';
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
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { attentionLayout, type WarningGroup, type WarningRow } from './attention-groups.ts';
import { StatusBadge } from './badge.tsx';
import { useChoices } from './choices.tsx';
import { type Answered, type Asked, dataOf, Failed, failureOf, type Renewed, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { RowAction } from './row-action.tsx';
import { attentionFix } from './row-actions.ts';
import { ItemLink } from './starts.tsx';
import { useUsage } from './usage-lines.tsx';
import { useNow } from './when.tsx';

// cedarloom overview reads GitHub once per run, so a minute keeps it current without spending the API quota.
const REFRESH_MS = 60_000;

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

// Problems stay expanded above the warning groups: tone badge, message, any failure reason and fix action.
const Problems = ({
  items,
  reads,
  client,
}: {
  items: readonly Finding[];
  reads: Pick<AttentionReads, 'overview' | 'steps'>;
  client: Api;
}): ReactNode => (
  <List listStyleType="none" spacing="xs">
    {items.map((item, index) => (
      <List.Item key={index}>
        <Group gap="xs" wrap="wrap" align="baseline">
          <StatusBadge kind="attention" status={item.severity}>
            {text('ui.attention.severity', { severity: item.severity })}
          </StatusBadge>
          <ItemText item={item} />
          <ItemReason item={item} />
          <RowAction client={client} fix={attentionFix(item, reads)} />
        </Group>
      </List.Item>
    ))}
  </List>
);

// One warning row: its state pill, its title or finding text, optional muted reference and detail, and fix action.
const WarningItem = ({
  row,
  reads,
  client,
}: {
  row: WarningRow;
  reads: Pick<AttentionReads, 'overview' | 'steps'>;
  client: Api;
}): ReactNode => (
  <Group gap="xs" wrap="wrap" align="baseline">
    <StatusBadge kind="attention" status={row.pill}>
      {text('ui.attention.pill', { pill: row.pill.replaceAll('-', '_') })}
    </StatusBadge>
    {row.title === null ? <ItemText item={row.item} /> : <Text span>{row.title}</Text>}
    {row.ref !== null && (
      <Text span size="xs" c="dimmed">
        {row.ref}
      </Text>
    )}
    {row.detail !== null && (
      <Text span size="sm" c="dimmed">
        {row.detail}
      </Text>
    )}
    <RowAction client={client} fix={attentionFix(row.item, reads)} />
  </Group>
);

// One collapsible warning group: summary with kind and count, then its rows; user toggle wins over default collapse.
const WarningGroupPanel = ({
  group,
  reads,
  client,
}: {
  group: WarningGroup;
  reads: Pick<AttentionReads, 'overview' | 'steps'>;
  client: Api;
}): ReactNode => {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? !group.collapsed;
  return (
    <details
      className="attention-group"
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== open) setToggled(next);
      }}
    >
      <summary className="attention-summary">
        <ChevronRight className="attention-chevron" size={14} aria-hidden />
        <Text span size="sm" fw={600}>
          {text('ui.attention.group', { kind: group.kind.replaceAll('-', '_') })}
        </Text>
        <span className="badge" data-tone="neutral">
          {String(group.rows.length)}
        </span>
      </summary>
      <List listStyleType="none" spacing="xs" mt="xs">
        {group.rows.map((row, index) => (
          // Rows carry no unique id across refreshes when two owner steps read the same.
          <List.Item key={index}>
            <WarningItem row={row} reads={reads} client={client} />
          </List.Item>
        ))}
      </List>
    </details>
  );
};

/** The attention reads; overview, doctor and todo read GitHub, so only where `lists` asks, else they show an earlier read. */
export const useAttentionAnswers = (
  client: Api,
  lists: boolean,
): Omit<AttentionAnswers, 'overview'> & { overview: Renewed<components['schemas']['WatcherOverview']> } => ({
  overview: useAnswer(['overview'], lists ? () => client.GET('/api/overview') : null, REFRESH_MS),
  setup: useAnswer(['setup'], lists ? () => client.GET('/api/setup') : null),
  tasks: useAnswer(['tasks'], () => client.GET('/api/tasks'), REFRESH_MS),
  steps: useAnswer(['todo'], lists ? () => client.GET('/api/todo') : null),
  thresholds: useAnswer(['thresholds'], () => client.GET('/api/thresholds')),
  usage: useUsage(client),
  runs: useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS),
  choices: useChoices(client, '24h'),
});

/**
 * How many problems and items wait for the owner in the reads that answered, without reading GitHub anew; complete
 * once every read answered and none failed, as Home's verdict counts it.
 */
export const useAttentionCount = (client: Api): { count: number; complete: boolean } => {
  const answers = useAttentionAnswers(client, false);
  const reads = readsOf(answers);
  return {
    count: attentionItems(reads, useNow()).length,
    complete: !anyFailed(answers) && !Object.values(reads).includes(null),
  };
};

// Why a read failed, or why the read after a remembered answer did, which leaves its items as they were.
const problemOf = <T,>(answered: Answered<T>): string | null =>
  failureOf(answered) ?? (answered === null || answered === 'unreachable' ? null : (answered.kept?.failure ?? null));

// Whether a read failed, or the read after a remembered answer did.
const anyFailed = (answers: AttentionAnswers): boolean =>
  Object.values(answers).some(({ answered }) => problemOf(answered) !== null);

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

// Reads other than the overview that failed for one cause say it once; Try again asks each failed read again.
const failuresOf = (answers: AttentionAnswers): Map<string, (() => void)[]> => {
  const failures = new Map<string, (() => void)[]>();
  const others: Asked<unknown>[] = Object.values(answers).filter((asked) => asked !== answers.overview);
  for (const { answered, again } of others) {
    const failure = problemOf(answered);
    const asks = failureOf(answered) === null ? [] : [again];
    if (failure !== null) failures.set(failure, [...(failures.get(failure) ?? []), ...asks]);
  }
  return failures;
};

/**
 * The verdict, once every read answered, over the problems (expanded at the top) and collapsible warning groups of the
 * reads that answered so far; then why a read other than the overview failed, which the overview's own part shows, each
 * cause once, with Try again for the reads it failed.
 */
export const Attention = ({ client, answers }: { client: Api; answers: AttentionAnswers }): ReactNode => {
  const now = useNow();
  const reads = readsOf(answers);
  const items = attentionItems(reads, now);
  const verdict = attentionVerdict(reads, items, anyFailed(answers));
  const { problems, groups } = attentionLayout(items, reads);
  const failures = failuresOf(answers);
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
        {problems.length > 0 && <Problems items={problems} reads={reads} client={client} />}
        {groups.length > 0 && (
          <Stack gap="xs">
            {groups.map((group) => (
              <WarningGroupPanel key={group.kind} group={group} reads={reads} client={client} />
            ))}
          </Stack>
        )}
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
