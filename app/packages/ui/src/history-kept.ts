import type { components } from './openapi.d.ts';

export type HistoryEntry = components['schemas']['History']['entries'][number];

/** The entries of the actor, kind and task picked, every one where none is, whose repository the filter keeps. */
export const entriesOf = (
  entries: readonly HistoryEntry[],
  {
    actor,
    kind,
    task,
  }: { actor: HistoryEntry['actor'] | undefined; kind: HistoryEntry['kind'] | undefined; task: string | undefined },
  keep: (repo: string | null) => boolean,
): HistoryEntry[] =>
  entries.filter(
    (e) =>
      keep(e.repo) &&
      (actor === undefined || e.actor === actor) &&
      (kind === undefined || e.kind === kind) &&
      (task === undefined || e.task?.toLowerCase() === task.toLowerCase()),
  );
