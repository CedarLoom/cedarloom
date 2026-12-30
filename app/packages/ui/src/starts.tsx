import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { type ItemKind, useLinks } from './github-page.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { PageLink } from './page-link.tsx';

/** A start of the watcher's start order. */
export type Start = components['schemas']['StartQueue']['starts'][number];

/** A kind of work (a start's class or source, a job's kind) as its text; a kind this app does not know shows as itself. */
export const workText = (work: string): string => text('ui.work', { key: work.replaceAll('-', '_'), work });

/** A job's status as its text, such as Set aside for waited out; a status this app does not know shows as itself. */
export const jobStatusText = (status: string): string =>
  text('ui.job.status', { key: status.replaceAll(/[- ]/g, '_'), status });

/** A repository with the issue or pull request number, when it has one. */
export const itemOf = ({ repo, number }: { repo: string; number: number | null }): string =>
  number === null ? repo : `${repo}#${String(number)}`;

/** Whether a start is a ticket, which a person orders and only a project with new work starts. */
export const isTicket = ({ source }: Pick<Start, 'source'>): boolean => source === 'queue' || source === 'label';

/** What a start's number names. */
export const startKind = (start: Pick<Start, 'source'>): ItemKind => {
  if (isTicket(start)) return 'issue';
  return start.source === 'follow-up' ? 'pullRequest' : 'item';
};

/** What the number at `index` of a running job names: its issue goes before its pull request, and a follow-up has the latter alone. */
export const jobKind = (
  { kind, numbers }: Pick<components['schemas']['WatcherOverview']['inProgress'][number], 'kind' | 'numbers'>,
  index: number,
): ItemKind => {
  if (numbers.length > 1) return index === 0 ? 'issue' : 'pullRequest';
  return kind === 'follow-up' ? 'pullRequest' : 'item';
};

/** Whether a start is an outside tracker's: its issue reference is not the repository and number it works in. */
export const isOutside = (start: { repo: string; number: number | null; issue: string | null }): boolean =>
  start.issue !== null && start.issue.toLowerCase() !== itemOf(start).toLowerCase();

/** A reference `owner/repo#12` or `KEY-12`, or a repository, as a link to its page on its host, its text `children` or itself; other text as itself. */
export const ItemLink = ({
  item,
  kind,
  children = item,
}: {
  item: string;
  kind?: ItemKind;
  children?: ReactNode;
}): ReactNode => <PageLink href={useLinks().reference(item, kind)}>{children}</PageLink>;

/** On the page of its project, a reference `owner/repo#12` as `#12`, which a screen reader hears whole; other text as it is. */
export const ShortRef = ({ item }: { item: string }): ReactNode => {
  const at = item.indexOf('#');
  return at === -1 ? (
    item
  ) : (
    <>
      <span aria-hidden>{item.slice(at)}</span>
      <VisuallyHidden>{item}</VisuallyHidden>
    </>
  );
};

/** The columns of a start order table and a start's cells in them, at its 0-based index; `short` on a project's page. */
export const START_COLUMNS = ['position', 'what', 'title', 'class', 'source', 'priority', 'note'] as const;
export const startCells = (start: Start, index: number, short = false): ReactNode[] => [
  String(index + 1),
  <ItemLink item={itemOf(start)} kind={startKind(start)}>
    {short ? <ShortRef item={itemOf(start)} /> : itemOf(start)}
  </ItemLink>,
  start.title,
  workText(start.class),
  workText(start.source),
  text('ui.priority', { priority: start.priority }),
  <StatusBadge kind="start" status={start.held === null ? 'started' : 'held'}>
    {start.held ?? text('ui.start.started')}
  </StatusBadge>,
];
