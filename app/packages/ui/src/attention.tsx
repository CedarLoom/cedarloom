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
import { Anchor, Group, List, Loader, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type AttentionLayout, attentionLayout } from './attention-groups.ts';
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

/** An item's message, as a link to the page of the task it names or to the choices it counts. */
export const ItemText = ({ item: { code, params } }: { item: Finding }): ReactNode => {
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
  const ref = typeof params['task'] === 'string' ? params['task'] : params['at'];
  return typeof ref === 'string' ? (
    <ItemLink item={ref.replace(/\s+#(\d+).*$/, '#$1')}>{text(code, params)}</ItemLink>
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

/** The problems as a strip above the warning groups: tone badge, message, any failure reason and fix action. */
export const Problems = ({
  items,
  reads,
  client,
}: {
  items: readonly Finding[];
  reads: Pick<AttentionReads, 'overview' | 'steps'>;
  client: Api;
}): ReactNode => (
  <List listStyleType="none" spacing="xs" className="problem-strip">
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

/** The attention reads; overview, doctor and todo read GitHub, so only where `lists` asks, else they show an earlier read. */
const useAttentionAnswers = (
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

// Reads that failed for one cause say it once; Try again asks each failed read again. Home passes `excludeOverview`
// because its `<Shown>` shows the overview's refusal below.
const failuresOf = (answers: AttentionAnswers, excludeOverview: boolean): Map<string, (() => void)[]> => {
  const failures = new Map<string, (() => void)[]>();
  const checked: Asked<unknown>[] = Object.values(answers).filter(
    (asked) => !excludeOverview || asked !== answers.overview,
  );
  for (const { answered, again } of checked) {
    const failure = problemOf(answered);
    const asks = failureOf(answered) === null ? [] : [again];
    if (failure !== null) failures.set(failure, [...(failures.get(failure) ?? []), ...asks]);
  }
  return failures;
};

/** What waits for the owner: the answers, their reads and items, the items as problems and groups, and the verdict. */
export interface Attention {
  answers: ReturnType<typeof useAttentionAnswers>;
  reads: AttentionReads;
  layout: AttentionLayout;
  /** The verdict over every read, or null while one has yet to answer. */
  verdict: ReturnType<typeof attentionVerdict> | null;
}

/** What waits for the owner, reading GitHub only where `lists` asks, as `useAttentionAnswers` does. */
export const useAttention = (client: Api, lists: boolean): Attention => {
  const answers = useAttentionAnswers(client, lists);
  const reads = readsOf(answers);
  const items = attentionItems(reads, useNow());
  const asked: Asked<unknown>[] = Object.values(answers);
  return {
    answers,
    reads,
    layout: attentionLayout(items, reads),
    verdict: asked.some(({ answered }) => answered === null)
      ? null
      : attentionVerdict(reads, items, anyFailed(answers)),
  };
};

/**
 * How many problems and items wait for the owner in the reads that answered, without reading GitHub anew; complete
 * once every read answered and none failed, as Home's verdict counts it.
 */
export const useAttentionCount = (client: Api): { count: number; complete: boolean } => {
  const { answers, reads, layout } = useAttention(client, false);
  return {
    count: layout.groups.reduce((sum, { rows }) => sum + rows.length, layout.problems.length),
    complete: !anyFailed(answers) && !Object.values(reads).includes(null),
  };
};

/** Why a read failed, each cause once, with Try again; Home omits the overview, which its own part shows. */
export const AttentionFailures = ({
  answers,
  excludeOverview = false,
}: {
  answers: AttentionAnswers;
  excludeOverview?: boolean;
}): ReactNode =>
  [...failuresOf(answers, excludeOverview)].map(([message, asks]) => (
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
  ));

// One chip per warning group, with its count, each opening the Inbox at its group while keeping any repo filter.
const GroupChips = ({ groups }: { groups: AttentionLayout['groups'] }): ReactNode => (
  <ul className="attention-chips">
    {groups.map(({ kind, rows }) => (
      <li key={kind}>
        <Link to="/inbox" search={{ group: kind }} className="attention-chip">
          {text('ui.attention.group', { kind: kind.replaceAll('-', '_') })}{' '}
          <span className="attention-chip-count">{String(rows.length)}</span>
        </Link>
      </li>
    ))}
  </ul>
);

/**
 * The verdict once every read answered, the problems as a strip, then one chip per warning group that opens the Inbox at
 * it, and why a read failed.
 */
export const AttentionSummary = ({
  client,
  attention,
  excludeOverview = false,
}: {
  client: Api;
  attention: Attention;
  excludeOverview?: boolean;
}): ReactNode => {
  const { answers, reads, layout, verdict } = attention;
  return (
    <Stack gap="sm">
      <div className="attention-verdict">
        {verdict === null ? (
          <Loader size="sm" role="status" aria-label={text('ui.loading')} />
        ) : (
          <Title order={2} size="h3">
            {text(verdict.code, verdict.params)}
          </Title>
        )}
      </div>
      {layout.problems.length > 0 && <Problems items={layout.problems} reads={reads} client={client} />}
      {layout.groups.length > 0 && <GroupChips groups={layout.groups} />}
      <AttentionFailures answers={answers} excludeOverview={excludeOverview} />
    </Stack>
  );
};
