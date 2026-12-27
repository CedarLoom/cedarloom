import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { type ItemKind, useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';

import { text } from './message.ts';
import type { components } from './openapi.d.ts';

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

/** Whether a start is an outside tracker's: its issue reference is not the repository and number it works in. */
export const isOutside = (start: { repo: string; number: number | null; issue: string | null }): boolean =>
  start.issue !== null && start.issue.toLowerCase() !== itemOf(start).toLowerCase();

/** A reference `owner/repo#12` or a repository as a link to its page on its host, its text `children` or itself; other text as itself. */
export const ItemLink = ({
  item,
  kind,
  children = item,
}: {
  item: string;
  kind?: ItemKind;
  children?: ReactNode;
}): ReactNode => <PageLink href={useLinks().reference(item, kind)}>{children}</PageLink>;

/** The columns of a start order table and a start's cells in them, at its 0-based index. */
export const START_COLUMNS = ['position', 'what', 'title', 'class', 'source', 'priority', 'note'] as const;
export const startCells = (start: Start, index: number): ReactNode[] => [
  String(index + 1),
  <ItemLink item={itemOf(start)} kind={isTicket(start) ? 'issue' : 'item'} />,
  start.title,
  workText(start.class),
  workText(start.source),
  text('ui.priority', { priority: start.priority }),
  <StatusBadge kind="start" status={start.held === null ? 'started' : 'held'}>
    {start.held ?? text('ui.start.started')}
  </StatusBadge>,
];
