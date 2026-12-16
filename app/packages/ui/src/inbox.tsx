import './inbox.css';
import type { AttentionReads, Finding } from '@cedarloom/core';
import { Anchor, Loader, Table, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { type Attention, AttentionFailures, ItemText, Problems, useAttention } from './attention.tsx';
import { StatusBadge } from './badge.tsx';
import { GITHUB, pageOf } from './github-page.ts';
import {
  byAge,
  byOwner,
  type InboxGroup,
  type InboxOrder,
  type InboxPick,
  type InboxRow,
  inboxRows,
  type OwnerRows as OwnerGroup,
} from './inbox-rows.ts';
import { LatestLogLines } from './latest-logs.tsx';
import { Empty, HeaderCell, None } from './listing.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import { RowAction } from './row-action.tsx';
import { attentionFix } from './row-actions.ts';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { typingIn } from './typing.ts';
import { When } from './when.tsx';

const COLUMNS = ['what', 'repo', 'age', 'state', 'action'] as const;

const groupText = (group: InboxPick): string =>
  group === 'problems' || group === 'logs'
    ? text('ui.inbox.group', { group })
    : text('ui.attention.group', { kind: group.replaceAll('-', '_') });

// A GitHub page, opened beside the app.
const External = ({ href, children }: { href: string; children: ReactNode }): ReactNode => (
  <Anchor href={href} target="_blank" rel="noreferrer">
    {children}
  </Anchor>
);

// One row: the item, its issue or pull request, how long it waits where the read gives a time, its state and action.
const Row = ({ row, reads, client }: { row: InboxRow; reads: AttentionReads; client: Api }): ReactNode => (
  <Table.Tr data-inbox-row tabIndex={-1}>
    <Table.Td>
      {row.row?.title == null ? <ItemText item={row.item} /> : row.row.title}
      {row.row?.detail != null && (
        <Text size="xs" c="dimmed" lineClamp={1}>
          {row.row.detail}
        </Text>
      )}
    </Table.Td>
    <Table.Td>
      {row.repo === null ? (
        <None />
      ) : (
        // The owner's header names the owner, so the reference starts at the repository.
        <External href={pageOf(row.repo, row.number)}>
          {itemOf({ repo: row.repo.slice(row.repo.indexOf('/') + 1), number: row.number })}
        </External>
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
      <RowAction client={client} fix={attentionFix(row.item, reads)} />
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
  reads,
  client,
}: {
  rows: readonly InboxRow[];
  order: InboxOrder;
  reorder: () => void;
  reads: AttentionReads;
  client: Api;
}): ReactNode => {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (owner: string): void =>
    setClosed((before) => new Set(before.has(owner) ? [...before].filter((one) => one !== owner) : [...before, owner]));
  const ungrouped = keyedRows(rows.filter(({ repo }) => repo === null).toSorted(byAge(order)));
  return (
    <Table.ScrollContainer minWidth={760}>
      <Table className="inbox-table">
        <Head order={order} reorder={reorder} />
        <Table.Tbody>
          {ungrouped.map(([key, row]) => (
            <Row key={key} row={row} reads={reads} client={client} />
          ))}
          {byOwner(rows, order).map(({ owner, count, repos }) => (
            <OwnerRows key={owner} owner={owner} count={count} open={!closed.has(owner)} toggle={() => toggle(owner)}>
              {repos.map(({ repo, rows: kept }) => [
                <Header key={repo} className="inbox-repo">
                  <External href={pageOf(repo, null)}>{repo.slice(owner.length + 1)}</External>
                  <span className="inbox-count">{String(kept.length)}</span>
                </Header>,
                ...keyedRows(kept).map(([key, row]) => <Row key={key} row={row} reads={reads} client={client} />),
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
    <Header className="inbox-owner">
      <button type="button" className="inbox-fold" aria-expanded={open} onClick={toggle}>
        <ChevronRight className="inbox-chevron" size={14} aria-hidden />
        {owner} <span className="inbox-count">{String(count)}</span>
      </button>
      <External href={`${GITHUB}/${owner}`}>{text('ui.inbox.owner', { owner })}</External>
    </Header>
    {open && children}
  </>
);

// The repositories that hold waiting items, grouped by owner, each linking to GitHub with its count.
const RepoLinks = ({ owners }: { owners: readonly OwnerGroup[] }): ReactNode =>
  owners.length === 0 ? null : (
    <nav className="inbox-repos" aria-label={text('ui.filter.by', { filter: 'repo' })}>
      <span className="nav-label">{text('ui.filter.by', { filter: 'repo' })}</span>
      {owners.map(({ owner, repos }) => (
        <div key={owner} className="inbox-repo-owner">
          <External href={`${GITHUB}/${owner}`}>{owner}</External>
          <ul>
            {repos.map(({ repo, rows: kept }) => (
              <li key={repo}>
                <a href={pageOf(repo, null)} target="_blank" rel="noreferrer">
                  <span className="inbox-repo-name">{repo.slice(owner.length + 1)}</span>
                  <span className="inbox-count">{String(kept.length)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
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
          <Link to="/inbox" search={{ group }} aria-current={picked === group ? 'page' : undefined}>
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

// The problems and the groups with rows that `picked` shows.
const shownOf = (
  { layout }: Attention,
  rows: readonly InboxRow[],
  picked: InboxPick | undefined,
): { problems: Finding[]; groups: { kind: InboxGroup; kept: InboxRow[] }[] } => {
  const shows = (group: InboxPick): boolean => picked === undefined || picked === group;
  return {
    problems: shows('problems') ? rows.filter(({ group }) => group === 'problems').map(({ item }) => item) : [],
    groups: layout.groups
      .map(({ kind }) => ({ kind, kept: rows.filter(({ group }) => group === kind) }))
      .filter(({ kind, kept }) => shows(kind) && kept.length > 0),
  };
};

// The shown groups' sections, the problems as a strip on top, the log's warnings where asked.
const Groups = ({
  attention,
  rows,
  picked,
  client,
}: {
  attention: Attention;
  rows: readonly InboxRow[];
  picked: InboxPick | undefined;
  client: Api;
}): ReactNode => {
  const [order, setOrder] = useState<InboxOrder>('oldest');
  const reorder = (): void => setOrder(order === 'oldest' ? 'newest' : 'oldest');
  const area = useRowKeys();
  const { problems, groups } = shownOf(attention, rows, picked);
  const none = picked !== 'logs' && problems.length === 0 && groups.length === 0;
  return (
    <div className="inbox-rows" ref={area}>
      {attention.verdict === null ? (
        <Loader role="status" aria-label={text('ui.loading')} />
      ) : (
        none && <Empty>{text('ui.inbox.none', { picked: picked === undefined ? 'all' : 'group' })}</Empty>
      )}
      {problems.length > 0 && (
        <Section title={groupText('problems')}>
          <Problems items={problems} reads={attention.reads} client={client} />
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
          <GroupTable rows={kept} order={order} reorder={reorder} reads={attention.reads} client={client} />
        </section>
      ))}
      {(picked === undefined || picked === 'logs') && <LatestLogLines client={client} />}
      <AttentionFailures answers={attention.answers} />
    </div>
  );
};

/**
 * Everything that waits for the owner in the repositories the filter keeps: the groups with their counts as filters, then
 * the problems and a table per group, by owner and repository, oldest first.
 */
export const InboxView = ({ client, picked }: { client: Api; picked: InboxPick | undefined }): ReactNode => {
  const attention = useAttention(client, true);
  const all = inboxRows(attention.layout, attention.reads);
  return (
    <Scoped refs={all.map(({ repo }) => repo)}>
      {(keep) => {
        const rows = all.filter(({ repo }) => keep(repo));
        const count = (group: InboxGroup): number => rows.filter((row) => row.group === group).length;
        return (
          <div className="inbox">
            <div className="inbox-rail">
              <GroupList
                picked={picked}
                counts={[
                  [undefined, rows.length],
                  ['problems', count('problems')],
                  ...attention.layout.groups.map(({ kind }) => [kind, count(kind)] as const),
                  ['logs', null],
                ]}
              />
              <RepoLinks owners={byOwner(rows, 'oldest')} />
            </div>
            <Groups attention={attention} rows={rows} picked={picked} client={client} />
          </div>
        );
      }}
    </Scoped>
  );
};
