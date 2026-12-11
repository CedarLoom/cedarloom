import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

/** A start of the watcher's start order. */
export type Start = components['schemas']['StartQueue']['starts'][number];

/** A kind of work (a start's class or source, a job's kind) as its text; a kind this app does not know shows as itself. */
export const workText = (work: string): string => text('ui.work', { key: work.replaceAll('-', '_'), work });

/** A repository with the issue or pull request number, when it has one. */
export const itemOf = ({ repo, number }: { repo: string; number: number | null }): string =>
  number === null ? repo : `${repo}#${String(number)}`;

/** The columns of a start order table and a start's cells in them, at its 0-based index. */
export const START_COLUMNS = ['position', 'what', 'title', 'class', 'source', 'priority', 'note'] as const;
export const startCells = (start: Start, index: number): ReactNode[] => [
  String(index + 1),
  itemOf(start),
  start.title,
  workText(start.class),
  workText(start.source),
  text('ui.priority', { priority: start.priority }),
  <StatusBadge kind="start" status={start.held === null ? 'started' : 'held'}>
    {start.held ?? text('ui.start.started')}
  </StatusBadge>,
];
