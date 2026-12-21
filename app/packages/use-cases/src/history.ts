import { type History, HistoryDocument, type HistoryQuery, type HistoryRevert, revertable } from '@cedarloom/core';
import { printed, whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

/** What was done and what happened in a window, newest first, from `cedarloom history --json`. */
export const historyEntries = async (exec: Exec, { since }: HistoryQuery): Promise<Opened<History>> => {
  const read = await whole(exec, 'cedarloom', ['history', '--json', '--since', since], HistoryDocument);
  return read.ok ? { ok: true, value: { entries: read.value } } : read;
};

/**
 * Reverts a config write by running the CLI's own config set with the value it replaced, so the loader checks it like
 * any edit. Only an action the history holds reverts, and only a `revertable` one.
 */
export const historyRevert = async (exec: Exec, { at, target }: HistoryRevert): Promise<Opened<string>> => {
  const read = await whole(exec, 'cedarloom', ['history', '--json', '--since', at], HistoryDocument);
  if (!read.ok) return read;
  const entry = read.value.find((e) => e.kind === 'action' && e.at === at && e.target === target);
  if (entry === undefined) return { ok: false, refusal: { code: 'history.not-found', params: { target, at } } };
  const { config } = entry;
  if (config === null || !revertable(entry, read.value))
    return { ok: false, refusal: { code: 'history.not-revertable', params: { target } } };
  return printed(exec, 'cedarloom', ['config', 'set', config.key, JSON.stringify(config.before)]);
};
