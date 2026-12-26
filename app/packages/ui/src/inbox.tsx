import './inbox.css';
import type { Finding } from '@cedarloom/core';
import { Anchor, Loader, Table, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { type Attention, AttentionFailures, ItemText, Problems, useAttention } from './attention.tsx';
import type { AttentionLayout } from './attention-groups.ts';
import { BulkMarks, MarkButtons, PickBox, type Picked, usePicked } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { pageOf, shortRepoOf } from './github-page.ts';
import { type Ask, asksOf, isStepRow, picksAsk, rowsOfSteps } from './inbox-asks.ts';
import { useSentAnswers } from './inbox-answers.ts';
import { InboxDecisions } from './inbox-decisions.tsx';
import {
  ASK_PICKS,
  byAge,
  byOwner,
  type InboxGroup,
  type InboxOrder,
  type InboxPick,
  type InboxRow,
  inboxRows,
  ownerRepoGroups,
} from './inbox-rows.ts';
import { LatestLogLines } from './latest-logs.tsx';
import { CopyLine } from './copy-line.tsx';
import { useInboxJournal } from './inbox-gates.tsx';
import { dataOf, FailedAnswer, useRowsFirst } from './load.tsx';
import { Empty, HeaderCell, None } from './listing.tsx';
import { text } from './message.ts';
import { OwnerHeader, OwnerRepoList, useClosedOwners } from './owner-list.tsx';
import { useOverview } from './overview-read.ts';
import { ProposalsWaiting } from './proposals-waiting.tsx';
import { Scoped } from './repo-scope.tsx';
import { RowAction } from './row-action.tsx';
import { attentionFix } from './row-actions.ts';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { singleKeys } from './single-keys.ts';
import { typingIn } from './typing.ts';
import { When } from './when.tsx';

const COLUMNS = ['pick', 'what', 'repo', 'age', 'state', 'action'] as const;

const OWN_GROUPS: ReadonlySet<InboxPick> = new Set([...ASK_PICKS, 'problems', 'logs', 'dismissed']);
const groupText = (group: InboxPick): string =>
  OWN_GROUPS.has(group)
    ? text('ui.inbox.group', { group })
    : text('ui.attention.group', { kind: group.replaceAll('-', '_') });

const SCRIPT = 'cedarloom todo --script owner-steps.sh';

// A GitHub page, opened beside the app.
const External = ({ href, children }: { href: string; children: ReactNode }): ReactNode => (
  <Anchor href={href} target="_blank" rel="noreferrer">
    {children}
  </Anchor>
);

// What a group's rows need beyond themselves: the attention they mark, the pick for bulk marks, and the client.
interface RowsOf {
  attention: Attention;
  picked: Picked;
  client: Api;
}

// One row: its pick, the item, its issue or pull request, how long it waits where the read gives a time, its state,
// action and marks.
const Row = ({ row, of: { attention, picked, client } }: { row: InboxRow; of: RowsOf }): ReactNode => (
  <Table.Tr data-inbox-row tabIndex={-1}>
    <Table.Td data-label={text('ui.column', { column: 'pick' })}>
      <PickBox marks={attention} item={row.item} picked={picked} />
    </Table.Td>
    <Table.Td data-label={text('ui.column', { column: 'what' })}>
      {row.row?.title == null ? <ItemText item={row.item} /> : row.row.title}
      {row.row?.detail != null && (
        <Text size="xs" c="dimmed" lineClamp={1} title={row.row.detail}>
          {row.row.detail}
        </Text>
      )}
    </Table.Td>
    <Table.Td data-label={text('ui.column', { column: 'repo' })}>
      {row.repo === null ? (
        <None />
      ) : (
        // The owner's header names the owner, so the reference starts at the repository.
        <Anchor
          href={pageOf(row.repo, row.number)}
          target="_blank"
          rel="noreferrer"
          title={itemOf({ repo: row.repo, number: row.number })}
          className="inbox-ref"
        >
          <span>{shortRepoOf(row.repo)}</span>
          {row.number !== null && `#${String(row.number)}`}
        </Anchor>
      )}
    </Table.Td>
    <Table.Td data-label={text('ui.column', { column: 'age' })}>
      {row.time === null ? <None /> : <When time={row.time} />}
    </Table.Td>
    <Table.Td data-label={text('ui.column', { column: 'state' })}>
      {row.row !== null && (
        <StatusBadge kind="attention" status={row.row.pill}>
          {text('ui.attention.pill', { pill: row.row.pill.replaceAll('-', '_') })}
        </StatusBadge>
      )}
    </Table.Td>
    <Table.Td data-label={text('ui.column', { column: 'action' })}>
      <div className="inbox-actions">
        <RowAction client={client} fix={attentionFix(row.item, attention.reads)} />
        <MarkButtons marks={attention} item={row.item} />
      </div>
    </Table.Td>
  </Table.Tr>
);

// A header row across the table: an owner's or a repository's.
const Header = ({ className, children }: { className: string; children: ReactNode }): ReactNode => (
  <Table.Tr className={className}>
    <Table.Th colSpan={COLUMNS.length}>
      <div className="inbox-header">{children}</div>
    </Table.Th>
  </Table.Tr>
);

// The columns, Age sorting oldest or newest first.
const Head = ({ order, reorder }: { order: InboxOrder; reorder: () => void }): ReactNode => (
  <Table.Thead>
    <Table.Tr>
      {COLUMNS.map((column) => (
        <HeaderCell
          key={column}
          column={column}
          align={{}}
          sortable={column === 'age'}
          sort={{ column: 'age', direction: order === 'oldest' ? 'asc' : 'desc' }}
          onSort={reorder}
        />
      ))}
    </Table.Tr>
  </Table.Thead>
);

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

// A group's rows: those of no repository first, then by owner, each collapsible with its count, then by repository.
const GroupTable = ({
  rows,
  order,
  reorder,
  of,
}: {
  rows: readonly InboxRow[];
  order: InboxOrder;
  reorder: () => void;
  of: RowsOf;
}): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  const ungrouped = keyedRows(rows.filter(({ repo }) => repo === null).toSorted(byAge(order)));
  return (
    <Table.ScrollContainer minWidth={0}>
      <Table className="inbox-table">
        <Head order={order} reorder={reorder} />
        <Table.Tbody>
          {ungrouped.map(([key, row]) => (
            <Row key={key} row={row} of={of} />
          ))}
          {byOwner(rows, order).map(({ owner, count, repos }) => (
            <OwnerRows key={owner} owner={owner} count={count} open={!closed.has(owner)} toggle={() => toggle(owner)}>
              {repos.map(({ repo, rows: kept }) => [
                <Header key={repo} className="inbox-repo">
                  <External href={pageOf(repo, null)}>{shortRepoOf(repo)}</External>
                  <span className="inbox-count">{String(kept.length)}</span>
                </Header>,
                ...keyedRows(kept).map(([key, row]) => <Row key={key} row={row} of={of} />),
              ])}
            </OwnerRows>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
};

// An owner's header, which folds its repositories, and its link to the owner's page; then its rows while open.
const OwnerRows = ({
  owner,
  count,
  open,
  toggle,
  children,
}: {
  owner: string;
  count: number;
  open: boolean;
  toggle: () => void;
  children: ReactNode;
}): ReactNode => (
  <>
    <Table.Tr className="inbox-owner">
      <Table.Th colSpan={COLUMNS.length}>
        <OwnerHeader owner={owner} count={count} open={open} onToggle={toggle} />
      </Table.Th>
    </Table.Tr>
    {open && children}
  </>
);

// The groups as filters, each with its count, the current one marked; keeps any active repository scope.
const GroupList = ({
  picked,
  counts,
}: {
  picked: InboxPick | undefined;
  counts: readonly (readonly [InboxPick | undefined, number | null])[];
}): ReactNode => (
  <nav className="inbox-groups" aria-label={text('ui.inbox.groups')}>
    <ul>
      {counts.map(([group, count]) => (
        <li key={group ?? 'all'}>
          <Link
            to="/inbox"
            search={{ group }}
            className="rail-link"
            aria-current={picked === group ? 'page' : undefined}
          >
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

const STEPS: Record<string, number> = { j: 1, k: -1 };

// The row j or k moves the focus to, from the row that holds it or else onto the first.
const nextRow = (rows: readonly HTMLElement[], key: string): HTMLElement | undefined => {
  const step = singleKeys() ? STEPS[key] : undefined;
  if (step === undefined) return undefined;
  const at = rows.findIndex((row) => row.contains(document.activeElement));
  return rows[at === -1 ? 0 : Math.min(Math.max(at + step, 0), rows.length - 1)];
};

// A key pressed alone, outside a field.
const plainKey = (event: KeyboardEvent): boolean =>
  !typingIn(event.target) && !event.altKey && !event.ctrlKey && !event.metaKey;

// j and k move the focus down and up the rows, Enter on a row opens its card or its first link.
const useRowKeys = (): RefObject<HTMLDivElement | null> => {
  const area = useRef<HTMLDivElement>(null);
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (!plainKey(event) || area.current === null || document.querySelector('[aria-modal="true"]') !== null) return;
    const rows = [...area.current.querySelectorAll<HTMLElement>('[data-inbox-row]')];
    const focused = rows.find((row) => row === document.activeElement);
    const next =
      event.key === 'Enter' ? focused?.querySelector<HTMLElement>('.inbox-ask-open, a') : nextRow(rows, event.key);
    if (next === undefined || next === null) return;
    event.preventDefault();
    if (event.key === 'Enter') next.click();
    else next.focus();
  });
  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return area;
};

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

// The loader below what shows until the Inbox's reads arrive, then that nothing waits where nothing shows.
const Waiting = ({
  loading,
  shown,
  picked,
}: {
  loading: boolean;
  shown: number;
  picked: InboxPick | undefined;
}): ReactNode =>
  loading ? (
    <Loader role="status" aria-label={text('ui.loading')} />
  ) : (
    picked !== 'logs' && shown === 0 && <Empty>{text('ui.inbox.none', { picked: noneOf(picked) })}</Empty>
  );

// The problems as cards, then each other group's rows in a table.
const Sections = ({ problems, groups, of }: ReturnType<typeof shownOf> & { of: RowsOf }): ReactNode => {
  const [order, setOrder] = useState<InboxOrder>('oldest');
  const reorder = (): void => setOrder(order === 'oldest' ? 'newest' : 'oldest');
  return (
    <>
      {problems.length > 0 && (
        <Section title={groupText('problems')}>
          <Problems items={problems} {...of} />
        </Section>
      )}
      {groups.map(({ kind, kept }) => (
        <section key={kind} aria-labelledby={`inbox-${kind}`}>
          <Title order={2} size="h4" id={`inbox-${kind}`} mb="xs">
            {groupText(kind)}{' '}
            <Text span inherit c="dimmed">
              {String(kept.length)}
            </Text>
          </Title>
          <GroupTable rows={kept} order={order} reorder={reorder} of={of} />
        </section>
      ))}
    </>
  );
};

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

// The bulk marks over what shows; the log's lines take none.
const Bulk = ({
  marks,
  items,
  pick,
  picked,
}: {
  marks: Attention;
  items: readonly Finding[];
  pick: ReturnType<typeof usePicked>;
  picked: InboxPick | undefined;
}): ReactNode =>
  picked !== 'logs' && (
    <BulkMarks marks={marks} items={items} picked={pick} approves={false} resolved={picked === 'dismissed'} />
  );

interface GroupsProps {
  attention: Attention;
  layout: AttentionLayout;
  rows: readonly InboxRow[];
  /** What waits for the owner's answer that the filter shows, null until the reads it rests on answered. */
  asks: readonly Ask[] | null;
  answers: ReturnType<typeof useSentAnswers>;
  picked: InboxPick | undefined;
  client: Api;
  journal: ReturnType<typeof useInboxJournal>;
  /** What `cedarloom todo` could not read. */
  findings: readonly Finding[];
  keep: (repo: string | null) => boolean;
}

// What asks for the owner first, then the problems as cards, the other groups' sections and the log's warnings where asked.
const Groups = (props: GroupsProps): ReactNode => {
  const { attention, layout, asks, answers, picked, client, journal, keep } = props;
  const area = useRowKeys();
  const pick = usePicked();
  // The rows below wait for the asks above them, so those never push them down.
  const { problems, groups } = shownOf(layout, asks === null ? [] : props.rows, picked);
  const kept = asks?.filter(({ repo }) => keep(repo)) ?? [];
  return (
    <div className="inbox-rows" ref={area}>
      {picked !== 'dismissed' && <ProposalsWaiting client={client} />}
      <Bulk marks={attention} items={itemsOf(kept, problems, groups)} pick={pick} picked={picked} />
      <FailedAnswer {...journal} />
      {asks !== null && (
        <InboxDecisions client={client} asks={asks} keep={keep} answers={answers} attention={attention} picked={pick} />
      )}
      <KeysHint shows={kept.length + groups.length > 0} />
      {picked === 'steps' && <StepsScript />}
      <Sections problems={problems} groups={groups} of={{ attention, picked: pick, client }} />
      <Waiting
        loading={attention.loading || asks === null}
        shown={kept.length + problems.length + groups.length}
        picked={picked}
      />
      {(picked === undefined || picked === 'logs') && <LatestLogLines client={client} />}
      <Unread findings={[...journal.findings, ...props.findings]} />
      <AttentionFailures asked={Object.values(attention.answers)} />
    </div>
  );
};

// What waits for the owner's answer among the attention rows and the open gates, the dismissed steps apart, and what todo
// could not read; `read` once the journal, the marks, the steps and the pull requests are, of the last two the rows this
// machine's files give.
const useAsks = (
  client: Api,
  {
    attention,
    listed,
    dismissed,
  }: { attention: Attention; listed: readonly InboxRow[]; dismissed: readonly InboxRow[] },
  journal: ReturnType<typeof useInboxJournal>,
) => {
  const overviewRead = useOverview(client);
  const todoRead = useRowsFirst(['todo'], {
    request: () => client.GET('/api/todo'),
    rows: () => client.GET('/api/todo/rows'),
    some: ({ steps }) => steps.length > 0,
  });
  const todo = dataOf(todoRead.answered);
  const overview = dataOf(overviewRead.answered);
  // Until GitHub is read the attention list holds no step, so this machine's rows stand in for it.
  const early =
    attention.reads.steps === null && todo !== null
      ? Map.groupBy(rowsOfSteps(todo, { ...attention.reads, overview, steps: todo }), ({ item }) =>
          attention.stateOf(item) === 'resolved' ? 'dismissed' : 'listed',
        )
      : new Map<string, InboxRow[]>();
  const source = { steps: todo?.steps ?? [], overview };
  return {
    read: [journal, attention.answers.marks, overviewRead, todoRead].every(({ answered }) => answered !== null),
    findings: todo?.findings ?? [],
    listed: asksOf(journal.gates, [...listed, ...(early.get('listed') ?? [])], source),
    dismissed: asksOf([], [...dismissed, ...(early.get('dismissed') ?? [])], source),
  };
};

// Each filter with how many entries it shows, those answered here left out; `waiting` is null until the asks are read.
const countsOf = ({
  listed,
  waiting,
  kinds,
  dismissed,
}: {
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
    ...kinds.map((kind) => [kind, count(kind)] as const),
    ['logs', null],
    ['dismissed', dismissed],
  ];
};

/**
 * Everything that waits for the owner in the repositories the filter keeps: the groups with their counts as filters, then
 * what asks for an answer, the critical approvals first, the problems and a table per other group, by owner and repository,
 * oldest first; the dismissed items on their own.
 */
export const InboxView = ({ client, picked }: { client: Api; picked: InboxPick | undefined }): ReactNode => {
  const attention = useAttention(client, true);
  const resolves = picked === 'dismissed';
  const listedAll = inboxRows(attention.listed, attention.reads);
  const dismissedAll = inboxRows(attention.resolved, attention.reads);
  const journal = useInboxJournal(client);
  const answers = useSentAnswers();
  const asked = useAsks(client, { attention, listed: listedAll, dismissed: dismissedAll }, journal);
  const asks = (resolves ? asked.dismissed : asked.listed).filter((ask) => picksAsk(picked, ask));
  return (
    <Scoped refs={[...listedAll, ...dismissedAll, ...asked.listed].map(({ repo }) => repo)}>
      {(keep) => {
        const listed = listedAll.filter(({ repo }) => keep(repo));
        const dismissed = dismissedAll.filter(({ repo }) => keep(repo));
        const rows = resolves ? dismissed : listed;
        return (
          <div className="inbox">
            <GroupList
              picked={picked}
              counts={countsOf({
                listed,
                waiting: asked.read ? asked.listed.filter((ask) => keep(ask.repo) && !answers.isDone(ask)) : null,
                kinds: attention.listed.groups.map(({ kind }) => kind),
                dismissed: dismissed.filter(({ item }) => attention.stateOf(item) === 'resolved').length,
              })}
            />
            <Groups
              attention={attention}
              layout={resolves ? attention.resolved : attention.listed}
              rows={rows.filter((row) => !isStepRow(row))}
              asks={asked.read ? asks : null}
              answers={answers}
              picked={picked}
              client={client}
              journal={journal}
              findings={asked.findings}
              keep={keep}
            />
            <OwnerRepoList owners={ownerRepoGroups(rows)} />
          </div>
        );
      }}
    </Scoped>
  );
};
