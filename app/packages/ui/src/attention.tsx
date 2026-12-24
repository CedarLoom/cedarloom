import './attention.css';
import {
  type AccountsReport,
  type AttentionMarks,
  type AttentionReads,
  type AttentionThresholds,
  attentionItems,
  attentionVerdict,
  type ChoicesMade,
  choiceEntry,
  type Entry,
  type EntryState,
  entryState,
  type Finding,
  itemEntry,
  itemShowing,
  newChoices,
  type OwnerSteps,
  type HealthReport,
  type KaizenAutoState,
  type SetupChecks,
  type TaskList,
  type UsageShows,
  type WatcherRuns,
} from '@cedarloom/core';
import { Anchor, Button, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { CircleX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { healthText } from './attention-health.ts';
import { type AttentionLayout, attentionLayout } from './attention-groups.ts';
import {
  approvesItem,
  MarkButtons,
  type Marks,
  PickBox,
  type Picked,
  useHeld,
  useMarksAnswer,
} from './attention-marks.tsx';
import { useChoices } from './choices.tsx';
import { referencePage } from './github-page.ts';
import { useInboxJournal } from './inbox-gates.tsx';
import { type Answered, type Asked, dataOf, Failed, failureOf, type Renewed, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { GuideButton, RowAction } from './row-action.tsx';
import { attentionFix } from './row-actions.ts';
import { useAccounts } from './use-accounts.ts';
import { useUsageShows } from './usage-shows.tsx';
import { useNow } from './when.tsx';

// cedarloom overview reads GitHub once per run, so a minute keeps it current without spending the API quota.
const REFRESH_MS = 60_000;

/** The answers Home's attention list rests on, each as it arrived so far. */
export interface AttentionAnswers {
  overview: Asked<NonNullable<AttentionReads['overview']>>;
  setup: Asked<SetupChecks>;
  health: Asked<HealthReport>;
  tasks: Asked<TaskList>;
  steps: Asked<OwnerSteps>;
  thresholds: Asked<AttentionThresholds>;
  usage: Asked<AccountsReport>;
  runs: Asked<WatcherRuns>;
  choices: Asked<ChoicesMade>;
  kaizen: Asked<KaizenAutoState>;
  marks: Asked<AttentionMarks>;
}

// The rows that count the last day's choices made for the owner, each with the risk Choices made for you keeps.
const CHOICE_ROWS: Partial<Record<Finding['code'], 'critical' | undefined>> = {
  'attention.choices-critical': 'critical',
  'attention.choices-made': undefined,
};

// Where an item leads: a tab of Kaizen, as for the choices it counts, or the GitHub page of the task it names; null for neither.
type Target = { link: (props: Record<string, unknown>) => ReactNode } | { page: string } | null;

// The router link to the last day's choices of a risk, for an Anchor's or a Button's renderRoot.
const choicesLink =
  (risk: 'critical' | undefined) =>
  (props: Record<string, unknown>): ReactNode => (
    <Link to="/kaizen" search={{ tab: 'choices', since: '24h', risk }} {...props} />
  );
const kaizenLink = (props: Record<string, unknown>): ReactNode => <Link to="/kaizen" {...props} />;

const targetOf = ({ code, params }: Finding): Target => {
  if (Object.hasOwn(CHOICE_ROWS, code)) return { link: choicesLink(CHOICE_ROWS[code]) };
  if (code === 'attention.kaizen-waits') return { link: kaizenLink };
  const ref = typeof params['task'] === 'string' ? params['task'] : params['at'];
  const page = typeof ref === 'string' ? referencePage(ref.replace(/\s+#(\d+).*$/, '#$1')) : null;
  return page === null ? null : { page };
};

/** An item's message, as a link to the page of the task it names or to the choices it counts. */
export const ItemText = ({ item }: { item: Finding }): ReactNode => {
  const target = targetOf(item);
  const message = text(item.code, item.params);
  if (target === null) return <Text span>{message}</Text>;
  return 'page' in target ? (
    <Anchor href={target.page}>{message}</Anchor>
  ) : (
    <Anchor renderRoot={target.link}>{message}</Anchor>
  );
};

// A problem's link as a button beside its fix, so every card reads alike.
const OpenButton = ({ target }: { target: NonNullable<Target> }): ReactNode =>
  'page' in target ? (
    <Button component="a" href={target.page} target="_blank" rel="noreferrer" size="compact-xs" variant="default">
      {text('ui.fix.owner', { label: 'open' })}
    </Button>
  ) : (
    <Button renderRoot={target.link} size="compact-xs" variant="default">
      {text('ui.attention.choices')}
    </Button>
  );

// The reason a failed task's last job gave, which cedarloom's worker or watcher wrote; blank without one.
const ItemReason = ({ item: { code, params } }: { item: Finding }): ReactNode =>
  code === 'attention.task-gave-up' && typeof params['reason'] === 'string' ? (
    <Text size="xs" c="dimmed">
      {params['reason']}
    </Text>
  ) : null;

// A failed check reads as its name alone; its raw output waits behind Details unless the fix already shows it.
const isCheck = (item: Finding): boolean => item.code === 'attention.check-failed';

const problemText = (item: Finding): { title: string; detail: string } =>
  item.code === 'attention.health'
    ? healthText(item)
    : {
        title: text('ui.attention.problem', { code: item.code.slice('attention.'.length).replaceAll('-', '_') }),
        detail: isCheck(item) ? text('ui.attention.check', item.params) : text(item.code, item.params),
      };

/**
 * The problems as cards: icon, short title, readable message, any failure reason, then its link, details, fix and marks;
 * with `picked`, a box that picks each for a bulk action. `lists` as for MarkButtons.
 */
export const Problems = ({
  items,
  attention,
  client,
  lists = false,
  picked,
}: {
  items: readonly Finding[];
  attention: Attention;
  client: Api;
  lists?: boolean;
  picked?: Picked;
}): ReactNode => (
  <ul className="problem-cards">
    {items.map((item, index) => {
      const fix = attentionFix(item, attention.reads);
      const target = targetOf(item);
      const key = attention.keyOf(item);
      const { title, detail } = problemText(item);
      // Keyed by the entry, so an open Details stays with its card when a refresh reorders them or changes their text;
      // two items of one entry, such as two give-ups of a task, keep apart by how often it came before.
      const seen = items.slice(0, index).filter((before) => attention.keyOf(before) === key).length;
      return (
        <li key={`${key}#${String(seen)}`} className="problem-card" data-picks={picked !== undefined || undefined}>
          {picked === undefined ? null : <PickBox marks={attention} item={item} picked={picked} />}
          <CircleX className="problem-icon" size={18} role="img" aria-label={text('ui.attention.problem-icon')} />
          <Stack gap={4} miw={0}>
            <Text size="sm" fw={600}>
              {title}
            </Text>
            <Text size="sm" c="dimmed">
              {detail}
            </Text>
            <ItemReason item={item} />
            <Group gap="xs" align="flex-start" className="problem-actions">
              {target !== null && <OpenButton target={target} />}
              {isCheck(item) && fix?.kind !== 'guide' && (
                <GuideButton guide={String(item.params['detail'])} label={text('ui.attention.details')} />
              )}
              <RowAction client={client} fix={fix} />
              <MarkButtons marks={attention} item={item} lists={lists} />
            </Group>
          </Stack>
        </li>
      );
    })}
  </ul>
);

/**
 * The attention reads; overview, doctor and todo read GitHub and kaizen reads every finished task, so only where `lists` asks,
 * else they show an earlier read.
 */
const useAttentionAnswers = (
  client: Api,
  lists: boolean,
): Omit<AttentionAnswers, 'overview'> & { overview: Renewed<components['schemas']['WatcherOverview']> } => ({
  overview: useAnswer(['overview'], lists ? () => client.GET('/api/overview') : null, REFRESH_MS),
  setup: useAnswer(['setup'], lists ? () => client.GET('/api/setup') : null),
  health: useAnswer(['health'], () => client.GET('/api/health'), REFRESH_MS),
  tasks: useAnswer(['tasks'], () => client.GET('/api/tasks'), REFRESH_MS),
  steps: useAnswer(['todo'], lists ? () => client.GET('/api/todo') : null),
  thresholds: useAnswer(['thresholds'], () => client.GET('/api/thresholds')),
  usage: useAccounts(client),
  runs: useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS),
  choices: useChoices(client, '24h'),
  kaizen: useAnswer(['kaizen-auto'], lists ? () => client.GET('/api/kaizen-auto') : null),
  marks: useMarksAnswer(client),
});

// Why a read failed, or why the read after a remembered answer did, which leaves its items as they were.
const problemOf = <T,>(answered: Answered<T>): string | null =>
  failureOf(answered) ?? (answered === null || answered === 'unreachable' ? null : (answered.kept?.failure ?? null));

// Whether a read failed, or the read after a remembered answer did.
const anyFailed = (answers: AttentionAnswers): boolean =>
  Object.values(answers).some(({ answered }) => problemOf(answered) !== null);

// The data of each answer that arrived without a refusal.
const readsOf = (answers: AttentionAnswers, usageShows: UsageShows): AttentionReads => {
  const tasks = dataOf(answers.tasks.answered);
  return {
    overview: dataOf(answers.overview.answered),
    setup: dataOf(answers.setup.answered),
    health: dataOf(answers.health.answered),
    tasks: tasks === null ? null : tasks.tasks,
    steps: dataOf(answers.steps.answered),
    thresholds: dataOf(answers.thresholds.answered),
    usage: dataOf(answers.usage.answered),
    usageShows,
    runs: dataOf(answers.runs.answered),
    choices: dataOf(answers.choices.answered)?.choices ?? null,
    kaizen: dataOf(answers.kaizen.answered),
    marks: dataOf(answers.marks.answered)?.marks ?? null,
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

/**
 * What waits for the owner: the answers, their reads and items, the items as problems and groups, and the verdict. Each
 * item has a state (docs/decisions/0021-attention-states.md); an item the owner marks here keeps its slot until the view
 * opens again.
 */
export interface Attention extends Marks<Finding> {
  answers: ReturnType<typeof useAttentionAnswers>;
  reads: AttentionReads;
  /** The new items, for Home, the bell and its drawer. */
  layout: AttentionLayout;
  /** The new and seen items, for the Inbox. */
  listed: AttentionLayout;
  /** The resolved items, which the Inbox shows on their own. */
  resolved: AttentionLayout;
  /** The verdict over every read and the new items, or null while one has yet to answer. */
  verdict: ReturnType<typeof attentionVerdict> | null;
}

// The entries an item stands for: its own, or for a choices row each new choice it counts.
const entriesOf = (item: Finding, reads: AttentionReads, now: number): Entry[] => {
  if (approvesItem(item)) {
    return newChoices(reads, now, item.code === 'attention.choices-critical').map(choiceEntry);
  }
  const entry = itemEntry(item, reads);
  return entry === null ? [] : [entry];
};

// An item's state by the owner's marks; a choices row stands for no entry of its own, so it is new while it shows.
const markedState = (item: Finding, reads: AttentionReads): EntryState => {
  const entry = itemEntry(item, reads);
  return entry === null ? 'new' : entryState(entry, reads.marks);
};

/** What waits for the owner, reading GitHub only where `lists` asks, as `useAttentionAnswers` does. */
export const useAttention = (client: Api, lists: boolean): Attention => {
  const answers = useAttentionAnswers(client, lists);
  const reads = readsOf(answers, useUsageShows());
  const now = useNow();
  const items = attentionItems(reads, now);
  const keyOf = (item: Finding): string => itemEntry(item, reads)?.id ?? item.code;
  const { held, mark } = useHeld(client, keyOf, (item) => entriesOf(item, reads, now));
  // A held choices row counting a choice its mark did not send is new again, as is a held item whose event is a later one.
  const stateOf = (item: Finding): EntryState => {
    const hold = held.get(keyOf(item));
    return hold !== undefined &&
      entriesOf(item, reads, now).every(({ id, event }) =>
        hold.entries.some((sent) => sent.id === id && sent.event === event),
      )
      ? hold.state
      : markedState(item, reads);
  };
  // A held item a refresh dropped, such as a choices row once its choices are seen, keeps its slot at the end.
  const dropped = [...held.values()]
    .filter(({ item }) => !items.some((one) => keyOf(one) === keyOf(item)))
    .map(({ item }) => itemShowing(item, reads.usageShows));
  const shown = (keep: (state: EntryState) => boolean): AttentionLayout =>
    attentionLayout(
      [...items, ...dropped].filter((item) => keep(stateOf(item)) || held.has(keyOf(item))),
      reads,
    );
  const asked: Asked<unknown>[] = Object.values(answers);
  return {
    answers,
    reads,
    layout: shown((state) => state === 'new'),
    listed: shown((state) => state !== 'resolved'),
    resolved: shown((state) => state === 'resolved'),
    stateOf,
    keyOf,
    nameOf: (item) => text(item.code, item.params),
    approves: approvesItem,
    holds: (item) => held.has(keyOf(item)),
    resolves: true,
    restores: () => true,
    mark,
    verdict: asked.some(({ answered }) => answered === null)
      ? null
      : attentionVerdict(
          reads,
          items.filter((item) => markedState(item, reads) === 'new'),
          anyFailed(answers),
        ),
  };
};

/**
 * How many problems, items and open owner gates wait for the owner in the reads that answered, without reading GitHub
 * anew, for the Inbox link and the bell; complete once every attention read answered and none failed, as Home's verdict
 * counts it.
 */
export const useAttentionCount = (client: Api): { count: number; complete: boolean } => {
  const { answers, reads, layout } = useAttention(client, false);
  const { open } = useInboxJournal(client, true);
  return {
    count: layout.groups.reduce((sum, { rows }) => sum + rows.length, layout.problems.length) + open,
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

/** One tile per warning group, with its count, each opening the Inbox at its group while keeping any repo filter. */
export const GroupChips = ({ groups }: { groups: AttentionLayout['groups'] }): ReactNode => (
  <ul className="attention-chips">
    {groups.map(({ kind, rows }) => (
      <li key={kind}>
        <Link to="/inbox" search={{ group: kind }} className="attention-chip">
          <span className="attention-chip-label">
            {text('ui.attention.group', { kind: kind.replaceAll('-', '_') })}
          </span>{' '}
          <span className="attention-chip-count">{String(rows.length)}</span>
        </Link>
      </li>
    ))}
  </ul>
);

/**
 * The verdict once every read answered, the problems as cards, then one tile per warning group that opens the Inbox at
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
  const { answers, layout, verdict } = attention;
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
      {layout.problems.length > 0 && <Problems items={layout.problems} attention={attention} client={client} />}
      {layout.groups.length > 0 && <GroupChips groups={layout.groups} />}
      <AttentionFailures answers={answers} excludeOverview={excludeOverview} />
    </Stack>
  );
};
