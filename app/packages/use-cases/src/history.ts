import { type History, HistoryDocument, type HistoryQuery, type HistoryRevert } from '@cedarloom/core';
import { printed, whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

/** What was done and what happened in a window, newest first, from `cedarloom history --json`. */
export const historyEntries = async (exec: Exec, { since }: HistoryQuery): Promise<Opened<History>> => {
  const read = await whole(exec, 'cedarloom', ['history', '--json', '--since', since], HistoryDocument);
  return read.ok ? { ok: true, value: { entries: read.value } } : read;
};

// Whether e is a config set that ended as `outcome` and wrote `key`.
const sets = (e: History['entries'][number], outcome: string, key: string | undefined): boolean =>
  e.command === 'config set' && e.outcome === outcome && e.config?.key === key;

/**
 * Reverts a config write by running the CLI's own config set with the value it replaced, so the loader checks it like
 * any edit. Only an action the history holds reverts: an ok write of the user config whose old value was set and not
 * redacted.
 */
export const historyRevert = async (exec: Exec, { at, target }: HistoryRevert): Promise<Opened<string>> => {
  const read = await whole(exec, 'cedarloom', ['history', '--json', '--since', at], HistoryDocument);
  if (!read.ok) return read;
  const entry = read.value.find((e) => e.kind === 'action' && e.at === at && e.target === target);
  if (entry === undefined) return { ok: false, refusal: { code: 'history.not-found', params: { target, at } } };
  const { config } = entry;
  // A later ok write of the same key would be replaced by the old value; the edit that follows it is the one to revert.
  const superseded = read.value.some((e) => e.kind === 'action' && e.at > at && sets(e, 'ok', config?.key));
  if (
    config === null ||
    !sets(entry, 'ok', config.key) ||
    config.scope !== 'user' ||
    config.redacted ||
    config.before == null ||
    superseded
  )
    return { ok: false, refusal: { code: 'history.not-revertable', params: { target } } };
  return printed(exec, 'cedarloom', ['config', 'set', config.key, JSON.stringify(config.before)]);
};
