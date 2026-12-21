import type { components } from './openapi.d.ts';

export type HistoryEntry = components['schemas']['History']['entries'][number];

/** The entries of the actor and kind picked, every one where none is, whose repository the filter keeps. */
export const entriesOf = (
  entries: readonly HistoryEntry[],
  { actor, kind }: { actor: HistoryEntry['actor'] | undefined; kind: HistoryEntry['kind'] | undefined },
  keep: (repo: string | null) => boolean,
): HistoryEntry[] =>
  entries.filter(
    (e) => keep(e.repo) && (actor === undefined || e.actor === actor) && (kind === undefined || e.kind === kind),
  );

/** Whether the server reverts an entry: an ok write of the user config whose old value was set and not a secret. */
export const revertable = ({ kind, command, outcome, config }: HistoryEntry): boolean =>
  kind === 'action' &&
  command === 'config set' &&
  outcome === 'ok' &&
  config !== null &&
  config.scope === 'user' &&
  !config.redacted &&
  config.before !== null &&
  config.before !== undefined;
