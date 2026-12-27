import './inbox.css';
import type { Finding } from '@cedarloom/core';
import { Button, Loader, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { type Attention, AttentionFailures, ItemText, Problems, useAttention } from './attention.tsx';
import { type AttentionLayout, GROUP_ORDER } from './attention-groups.ts';
import { BulkMarks, MarkButtons, PickBox, type Picked, usePicked } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { type Links, useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';
import { type Ask, inGroup, isStepRow, picksAsk } from './inbox-asks.ts';
import { type Answers, takes, useSentAnswers } from './inbox-answers.ts';
import { InboxDecisions } from './inbox-decisions.tsx';
import { Reference } from './inbox-reference.tsx';
import {
  ASK_PICKS,
  byAge,
  type InboxGroup,
  type InboxOrder,
  type InboxPick,
  type InboxRow,
  inboxRows,
} from './inbox-rows.ts';
import { LatestLogLines } from './latest-logs.tsx';
import { CopyLine } from './copy-line.tsx';
import { useInboxJournal } from './inbox-gates.tsx';
import { FailedAnswer, focusedInPlace, useOnceTrue } from './load.tsx';
import { Empty, Listing } from './listing.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import { ProposalsWaiting } from './proposals-waiting.tsx';
import { Scoped } from './repo-scope.tsx';
import { RowAction } from './row-action.tsx';
import { attentionFix } from './row-actions.ts';
import { useAsks } from './use-asks.ts';
import { Section } from './section.tsx';
import { type AgentStop, useAgentStop } from './stop-agent.tsx';
import { itemOf } from './starts.tsx';
import { type WatchedRepos, watchesNone } from './watched-repos.ts';
import { When } from './when.tsx';

const OWN_GROUPS: ReadonlySet<InboxPick> = new Set([...ASK_PICKS, 'problems', 'logs', 'dismissed']);
const groupText = (group: InboxPick): string =>
  OWN_GROUPS.has(group)
    ? text('ui.inbox.group', { group })
    : text('ui.attention.group', { kind: group.replaceAll('-', '_') });

const SCRIPT = 'cedarloom todo --script owner-steps.sh';

// What a group's rows need beyond themselves: the attention they mark, the pick for bulk marks, and the client.
interface RowsOf {
  links: Links;
  attention: Attention;
  picked: Picked;
  client: Api;
}

// The cells of a row no card answers: what waits and why, its issue or pull request, how long it waits where the read
// gives a time, and its action and marks.
const cellsOf = (key: string, row: InboxRow, { attention, client, links }: RowsOf): [string, ...ReactNode[]] => [
  key,
  <div key="what">
    <div className="inbox-ask-title">{row.row?.title == null ? <ItemText item={row.item} /> : row.row.title}</div>
    {row.row !== null && (
      <div className="inbox-ask-line inbox-ask-why">
        <StatusBadge kind="attention" status={row.row.pill}>
          {text('ui.attention.pill', { pill: row.row.pill.replaceAll('-', '_') })}
        </StatusBadge>
        {row.row.detail !== null && <span title={row.row.detail}>{row.row.detail}</span>}
      </div>
    )}
  </div>,
  row.repo === null ? null : (
    <PageLink key="repo" href={links.page(row.repo, row.number)} target="_blank" rel="noreferrer" data-opens>
      <Reference item={itemOf({ repo: row.repo, number: row.number })} />
    </PageLink>
  ),
  row.time === null ? null : <When key="age" time={row.time} />,
  <div key="action" className="inbox-actions">
    <RowAction client={client} fix={attentionFix(row.item, attention.reads, links)} />
    <MarkButtons marks={attention} item={row.item} />
  </div>,
];

// Stable row keys so sort toggles keep each row's action state attached to the same finding.
const keyedRows = (rows: readonly InboxRow[]): readonly (readonly [string, InboxRow])[] => {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = `${row.group}:${row.item.code}:${JSON.stringify(row.item.params)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return [`${base}#${String(count)}`, row] as const;
  });
};

// The rows of the other groups in one table under their headings, each group by age, which the head turns round.
const Notices = ({ groups, of }: { groups: ReturnType<typeof shownOf>['groups']; of: RowsOf }): ReactNode => {
  const [order, setOrder] = useState<InboxOrder>('oldest');
  const rows = new Map(groups.flatMap(({ kept }) => keyedRows(kept.toSorted(byAge(order)))));
  if (rows.size === 0) return null;
  return (
    <div className="inbox-list inbox-notices">
      <Listing
        columns={['what', 'repo', 'age', 'action']}
        rows={[...rows].map(([key, row]) => cellsOf(key, row, of))}
        sortable={['age']}
        sort={{ column: 'age', direction: order === 'oldest' ? 'asc' : 'desc' }}
        onSort={() => setOrder(order === 'oldest' ? 'newest' : 'oldest')}
        tick={(key) => {
          const item = rows.get(key)?.item;
          return item !== undefined && <PickBox marks={of.attention} item={item} picked={of.picked} />;
        }}
        group={(key) => groupText(rows.get(key)?.group ?? 'other')}
      />
    </div>
  );
};

// The groups as filters in one line, each with its count, the current one marked; keeps any active repository scope.
const GroupList = ({ counts }: { counts: readonly (readonly [InboxPick | undefined, number | null])[] }): ReactNode => (
  <nav className="inbox-groups" aria-label={text('ui.inbox.groups')}>
    <ul>
      {counts.map(([group, count]) => (
        <li key={group ?? 'all'}>
          {/* Without it the link of no group also counts as current beside every group. */}
          <Link to="/inbox" search={{ group }} activeOptions={{ explicitUndefined: true }}>
            <span>{group === undefined ? text('ui.inbox.all') : groupText(group)}</span>{' '}
            {/* A new box for each number, as one of another width would move in its own. */}
            <span key={count} className="inbox-count">
              {count === null ? '' : String(count)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  </nav>
);

// The problems and the groups with rows that `picked` shows; the dismissed items show every group of theirs.
const shownOf = (
  { groups }: AttentionLayout,
  rows: readonly InboxRow[],
  picked: InboxPick | undefined,
): { problems: Finding[]; groups: { kind: InboxGroup; kept: InboxRow[] }[] } => {
  const shows = (group: InboxPick): boolean => picked === undefined || picked === 'dismissed' || picked === group;
  return {
    problems: shows('problems') ? rows.filter(({ group }) => group === 'problems').map(({ item }) => item) : [],
    groups: groups
      .map(({ kind }) => ({ kind, kept: rows.filter(({ group }) => group === kind) }))
      .filter(({ kind, kept }) => shows(kind) && kept.length > 0),
  };
};

// Which empty line a pick shows: the whole Inbox's, a group's or the dismissed items'.
const noneOf = (picked: InboxPick | undefined): string => {
  if (picked === undefined) return 'all';
  return picked === 'dismissed' ? picked : 'group';
};

// The loader below what shows until the Inbox's reads arrive, then, where nothing shows, that nothing waits, or how to add the
// first project.
const Waiting = ({
  loading,
  shown,
  picked,
  watched,
}: {
  loading: boolean;
  shown: number;
  picked: InboxPick | undefined;
  watched: WatchedRepos;
}): ReactNode => {
  if (loading) return <Loader role="status" aria-label={text('ui.loading')} />;
  if (picked === 'logs' || shown > 0) return null;
  if (picked === undefined && watchesNone(watched)) return <NoProject link />;
  return <Empty>{text('ui.inbox.none', { picked: noneOf(picked) })}</Empty>;
};

// The problems as cards, then the other groups' rows.
const Sections = ({
  problems,
  groups,
  of,
  stop,
}: ReturnType<typeof shownOf> & { of: RowsOf; stop: AgentStop }): ReactNode => (
  <>
    {problems.length > 0 && (
      <Section title={groupText('problems')}>
        <Problems items={problems} stop={stop} {...of} />
      </Section>
    )}
    <Notices groups={groups} of={of} />
  </>
);

// The command that writes the steps as one script.
const StepsScript = (): ReactNode => (
  <div>
    <Text size="sm">{text('ui.steps.script')}</Text>
    <CopyLine line={SCRIPT} />
  </div>
);

// How the keyboard moves along the rows, where there are any.
const KeysHint = ({ shows }: { shows: boolean }): ReactNode =>
  shows && (
    <Text size="sm" c="dimmed">
      {text('ui.inbox.keys')}
    </Text>
  );

// What a read could not read, where anything.
const Unread = ({ findings }: { findings: readonly Finding[] }): ReactNode =>
  findings.length > 0 && <WithFindings findings={findings}>{null}</WithFindings>;

// The items the bulk marks take, in the order they show.
const itemsOf = (asks: readonly Ask[], problems: readonly Finding[], groups: ReturnType<typeof shownOf>['groups']) => [
  ...asks.flatMap(({ row }) => (row === null ? [] : [row.item])),
  ...problems,
  ...groups.flatMap(({ kept }) => kept.map(({ item }) => item)),
];

// Approves the picked approvals of low and medium risk in one press, which one Undo takes back.
const ApprovePicked = ({
  asks,
  answers,
  pick,
  picked,
}: {
  asks: readonly Ask[];
  answers: Answers;
  pick: ReturnType<typeof usePicked>;
  picked: InboxPick | undefined;
}): ReactNode => {
  if (picked === 'dismissed') return null;
  const chosen = asks.filter((ask) => inGroup(ask) && pick.keys.has(ask.key) && takes({ ask, gone: false }, answers));
  return (
    <Button
      size="compact-sm"
      variant="default"
      disabled={chosen.length === 0}
      onClick={({ currentTarget }) => {
        // The button switches off, so the focus waits in the main content.
        focusedInPlace(currentTarget.closest('main'));
        void answers.give(chosen, 'approve').then((given) => given !== null && pick.clear());
      }}
    >
      {text('ui.attention.resolve-picked', { count: String(chosen.length), approve: 'true' })}
    </Button>
  );
};

// The bulk marks over what shows; the log's lines take none.
const Bulk = ({
  marks,
  items,
  pick,
  picked,
  children,
}: {
  marks: Attention;
  items: readonly Finding[];
  pick: ReturnType<typeof usePicked>;
  picked: InboxPick | undefined;
  children: ReactNode;
}): ReactNode =>
  picked !== 'logs' && (
    <BulkMarks marks={marks} items={items} picked={pick} approves={false} resolved={picked === 'dismissed'}>
      {children}
    </BulkMarks>
  );

interface GroupsProps {
  attention: Attention;
  layout: AttentionLayout;
  rows: readonly InboxRow[];
  /** What waits for the owner's answer that the filter shows. */
  asks: readonly Ask[];
  answers: Answers;
  picked: InboxPick | undefined;
  client: Api;
  watched: WatchedRepos;
  journal: ReturnType<typeof useInboxJournal>;
  /** What `cedarloom todo` could not read. */
  findings: readonly Finding[];
  keep: (repo: string | null) => boolean;
}

// What asks for the owner first, then the problems as cards, the other groups' sections and the log's warnings where asked.
const Groups = (props: GroupsProps): ReactNode => {
  const { attention, layout, asks, answers, picked, client, watched, journal, keep } = props;
  const links = useLinks();
  const pick = usePicked();
  const stop = useAgentStop(client);
  const { problems, groups } = shownOf(layout, props.rows, picked);
  const kept = asks.filter(({ repo }) => keep(repo));
  return (
    // Takes the focus once a stopped agent's button is gone.
    <div className="inbox-rows" tabIndex={-1} ref={(node) => void (stop.home.current = node)}>
      {stop.dialog}
      {picked !== 'dismissed' && <ProposalsWaiting client={client} />}
      <Bulk marks={attention} items={itemsOf(kept, problems, groups)} pick={pick} picked={picked}>
        <ApprovePicked asks={kept} answers={answers} pick={pick} picked={picked} />
      </Bulk>
      <FailedAnswer {...journal} />
      <InboxDecisions client={client} asks={asks} keep={keep} answers={answers} attention={attention} picked={pick} />
      <KeysHint shows={kept.length + groups.length > 0} />
      {picked === 'steps' && <StepsScript />}
      <Sections problems={problems} groups={groups} of={{ attention, picked: pick, client, links }} stop={stop} />
      <Waiting
        loading={attention.loading}
        shown={kept.length + problems.length + groups.length}
        picked={picked}
        watched={watched}
      />
      {(picked === undefined || picked === 'logs') && <LatestLogLines client={client} />}
      <Unread findings={[...journal.findings, ...props.findings]} />
      <AttentionFailures asked={Object.values(attention.answers)} />
    </div>
  );
};

// Each filter with how many entries it shows, those answered here left out; `waiting` is null until the asks are read.
const countsOf = ({
  listed,
  waiting,
  kinds,
  dismissed,
}: {
  /** Empty until the rows show. */
  listed: readonly InboxRow[];
  waiting: readonly Ask[] | null;
  kinds: readonly InboxGroup[];
  dismissed: number;
}): (readonly [InboxPick | undefined, number | null])[] => {
  const count = (group: InboxGroup): number => listed.filter((row) => row.group === group).length;
  return [
    [undefined, listed.filter((row) => !isStepRow(row)).length + (waiting?.length ?? 0)],
    ...ASK_PICKS.map((pick) => [pick, waiting?.filter((ask) => picksAsk(pick, ask)).length ?? null] as const),
    ['problems', count('problems')],
    // The kinds come with the rows: what stands after them waits, so none of them moves it.
    ...(waiting === null
      ? []
      : [
          ...kinds.map((kind) => [kind, count(kind)] as const),
          ['logs', null] as const,
          ['dismissed', dismissed] as const,
        ]),
  ];
};

// The rows that wait, the steps as the list has them: their filters stand from its first row on, so none wraps the line over it later.
const waitsOf = (listed: readonly InboxRow[], asks: readonly Ask[]): InboxRow[] => [
  ...listed.filter((row) => !isStepRow(row)),
  ...asks.flatMap(({ row }) => (row === null ? [] : [row])),
];

// How many lines the filters take is known once the reads answered, so the rows wait for them. GitHub's steps alone come
// later, as this machine's rows stand in for them.
const useRowsReady = ({ answers }: Attention, asked: boolean): boolean => {
  const { steps: _steps, ...reads } = answers;
  return useOnceTrue(asked && Object.values(reads).every(({ answered }) => answered !== null));
};

/**
 * Everything that waits for the owner in the repositories the filter keeps: the groups with their counts as filters in one
 * line, then what asks for an answer in one table, the critical approvals first, the problems and a table of the other
 * groups, oldest first; the dismissed items on their own.
 */
export const InboxView = ({
  client,
  watched,
  picked,
}: Pick<GroupsProps, 'client' | 'watched' | 'picked'>): ReactNode => {
  const attention = useAttention(client, true);
  const resolves = picked === 'dismissed';
  const listedAll = inboxRows(attention.listed, attention.reads);
  const dismissedAll = inboxRows(attention.resolved, attention.reads);
  const journal = useInboxJournal(client);
  const answers = useSentAnswers(client);
  const asked = useAsks(client, { attention, listed: listedAll, dismissed: dismissedAll }, journal);
  const asks = (resolves ? asked.dismissed : asked.listed).filter((ask) => picksAsk(picked, ask));
  const waits = waitsOf(listedAll, asked.listed);
  const ready = useRowsReady(attention, asked.read);
  const shared = { attention, answers, picked, client, watched, journal, asks, findings: asked.findings };
  return (
    <Scoped refs={[...listedAll, ...dismissedAll, ...asked.listed].map(({ repo }) => repo)}>
      {(keep) => {
        const listed = waits.filter(({ repo }) => keep(repo));
        const dismissed = dismissedAll.filter(({ repo }) => keep(repo));
        const rows = resolves ? dismissed : listed;
        return (
          <div className="inbox">
            <GroupList
              counts={countsOf({
                listed,
                waiting: ready ? asked.listed.filter((ask) => keep(ask.repo) && !answers.isDone(ask)) : null,
                kinds: GROUP_ORDER.filter((kind) => waits.some(({ group }) => group === kind)),
                dismissed: dismissed.filter(({ item }) => attention.stateOf(item) === 'resolved').length,
              })}
            />
            {ready ? (
              <Groups
                {...shared}
                layout={resolves ? attention.resolved : attention.listed}
                rows={rows.filter((row) => !isStepRow(row))}
                keep={keep}
              />
            ) : (
              <Loader role="status" aria-label={text('ui.loading')} />
            )}
          </div>
        );
      }}
    </Scoped>
  );
};
