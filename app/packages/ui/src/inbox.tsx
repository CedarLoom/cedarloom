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
import { pageOf, shortRepoOf } from './github-page.ts';
import {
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
import { InboxGates, useInboxJournal } from './inbox-gates.tsx';
import { Empty, HeaderCell, None } from './listing.tsx';
import { text } from './message.ts';
import { OwnerHeader, OwnerRepoList, useClosedOwners } from './owner-list.tsx';
import { ProposalsWaiting } from './proposals-waiting.tsx';
import { Scoped } from './repo-scope.tsx';
import { RowAction } from './row-action.tsx';
import { attentionFix } from './row-actions.ts';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { typingIn } from './typing.ts';
import { When } from './when.tsx';

const COLUMNS = ['pick', 'what', 'repo', 'age', 'state', 'action'] as const;

const groupText = (group: InboxPick): string =>
  group === 'problems' || group === 'logs' || group === 'dismissed'
    ? text('ui.inbox.group', { group })
    : text('ui.attention.group', { kind: group.replaceAll('-', '_') });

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
    <Table.Td>
      <PickBox marks={attention} item={row.item} picked={picked} />
    </Table.Td>
    <Table.Td>
      {row.row?.title == null ? <ItemText item={row.item} /> : row.row.title}
      {row.row?.detail != null && (
        <Text size="xs" c="dimmed" lineClamp={1} title={row.row.detail}>
          {row.row.detail}
        </Text>
      )}
    </Table.Td>
    <Table.Td>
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
    <Table.Td>{row.time === null ? <None /> : <When time={row.time} />}</Table.Td>
    <Table.Td>
      {row.row !== null && (
        <StatusBadge kind="attention" status={row.row.pill}>
          {text('ui.attention.pill', { pill: row.row.pill.replaceAll('-', '_') })}
        </StatusBadge>
      )}
    </Table.Td>
    <Table.Td>
      <div className="inbox-actions">
        <RowAction client={client} fix={attentionFix(row.item, attention.reads)} />
        <MarkButtons marks={attention} item={row.item} lists />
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
    <Table.ScrollContainer minWidth={640}>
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
            <span className="inbox-count">{count === null ? '' : String(count)}</span>
          </Link>
        </li>
      ))}
    </ul>
  </nav>
);

const STEPS: Record<string, number> = { j: 1, k: -1 };

// The row j or k moves the focus to, from the row that holds it or else onto the first.
const nextRow = (rows: readonly HTMLElement[], key: string): HTMLElement | undefined => {
  const step = STEPS[key];
  if (step === undefined) return undefined;
  const at = rows.findIndex((row) => row.contains(document.activeElement));
  return rows[at === -1 ? 0 : Math.min(Math.max(at + step, 0), rows.length - 1)];
};

// A key pressed alone, outside a field.
const plainKey = (event: KeyboardEvent): boolean =>
  !typingIn(event.target) && !event.altKey && !event.ctrlKey && !event.metaKey;

// j and k move the focus down and up the rows, Enter on a row opens its first link.
const useRowKeys = (): RefObject<HTMLDivElement | null> => {
  const area = useRef<HTMLDivElement>(null);
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (!plainKey(event) || area.current === null || document.querySelector('[aria-modal="true"]') !== null) return;
    const rows = [...area.current.querySelectorAll<HTMLElement>('[data-inbox-row]')];
    const focused = rows.find((row) => row === document.activeElement);
    const next = event.key === 'Enter' ? focused?.querySelector('a') : nextRow(rows, event.key);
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

// The loader until the Inbox's reads arrive, then that nothing waits where nothing shows.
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

// The shown groups' sections, the problems as cards on top, the log's warnings where asked.
interface GroupsProps {
  attention: Attention;
  layout: AttentionLayout;
  rows: readonly InboxRow[];
  picked: InboxPick | undefined;
  client: Api;
  journal: ReturnType<typeof useInboxJournal>;
  keep: (repo: string | null) => boolean;
}

const Groups = ({ attention, layout, rows, picked, client, journal, keep }: GroupsProps): ReactNode => {
  const [order, setOrder] = useState<InboxOrder>('oldest');
  const reorder = (): void => setOrder(order === 'oldest' ? 'newest' : 'oldest');
  const area = useRowKeys();
  const pick = usePicked();
  const of = { attention, picked: pick, client };
  const { problems, groups } = shownOf(layout, journal.held ? [] : rows, picked);
  const gated = journal.gated(keep);
  const shown = problems.length + groups.length + Number(gated);
  return (
    <div className="inbox-rows" ref={area}>
      {picked !== 'dismissed' && <ProposalsWaiting client={client} />}
      {gated && <InboxGates client={client} answered={journal.answered} keep={keep} />}
      {picked !== 'logs' && (
        <BulkMarks
          marks={attention}
          items={[...problems, ...groups.flatMap(({ kept }) => kept.map(({ item }) => item))]}
          picked={pick}
          approves={false}
          resolved={picked === 'dismissed'}
        />
      )}
      <Waiting loading={attention.verdict === null || journal.held} shown={shown} picked={picked} />
      {problems.length > 0 && (
        <Section title={groupText('problems')}>
          <Problems items={problems} attention={attention} client={client} lists picked={pick} />
        </Section>
      )}
      {groups.length > 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.inbox.keys')}
        </Text>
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
      {(picked === undefined || picked === 'logs') && <LatestLogLines client={client} />}
      <AttentionFailures answers={attention.answers} />
    </div>
  );
};

/**
 * Everything that waits for the owner in the repositories the filter keeps: the groups with their counts as filters, then
 * the problems and a table per group, by owner and repository, oldest first; the dismissed items on their own.
 */
export const InboxView = ({ client, picked }: { client: Api; picked: InboxPick | undefined }): ReactNode => {
  const attention = useAttention(client, true);
  const resolves = picked === 'dismissed';
  const listedAll = inboxRows(attention.listed, attention.reads);
  const dismissedAll = inboxRows(attention.resolved, attention.reads);
  const journal = useInboxJournal(client, picked === undefined);
  return (
    <Scoped refs={[...listedAll, ...dismissedAll].map(({ repo }) => repo).concat(journal.repos)}>
      {(keep) => {
        const listed = listedAll.filter(({ repo }) => keep(repo));
        const dismissed = dismissedAll.filter(({ repo }) => keep(repo));
        const rows = resolves ? dismissed : listed;
        const count = (group: InboxGroup): number => listed.filter((row) => row.group === group).length;
        return (
          <div className="inbox">
            <div className="inbox-rail">
              <GroupList
                picked={picked}
                counts={[
                  [undefined, listed.length],
                  ['problems', count('problems')],
                  ...attention.listed.groups.map(({ kind }) => [kind, count(kind)] as const),
                  ['logs', null],
                  ['dismissed', dismissed.filter(({ item }) => attention.stateOf(item) === 'resolved').length],
                ]}
              />
              <OwnerRepoList owners={ownerRepoGroups(rows)} />
            </div>
            <Groups
              attention={attention}
              layout={resolves ? attention.resolved : attention.listed}
              rows={rows}
              picked={picked}
              client={client}
              journal={journal}
              keep={keep}
            />
          </div>
        );
      }}
    </Scoped>
  );
};
