// The start order of the watcher's last poll.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateFolder } from './plugin.mts';
import { table } from './table.mts';

// A row of order.json, which the watcher writes on each poll (startAll in the plugin's packages/watcher/src/starts.mts): its starts in the start
// order, each held with its reason or null when it started; source queue marks the local queue's entries; issue, a ready start's issue
// as the queue writes it (owner/repo#12, PROJ-12), else null.
export type StartRow = { class: string; source: string; repo: string; number: number | null; issue: string | null; title: string; priority: string; held: string | null };
const orderFile = () => join(stateFolder(), 'order.json');
// Whether a poll wrote a start order yet: without one, how many starts wait is unknown, not none.
export const startOrderWritten = () => existsSync(orderFile());
export function startOrder(): StartRow[] {
  const file = orderFile();
  let rows: unknown = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const isRow = (r: Record<string, unknown> | null) => r !== null && typeof r === 'object' && ['class', 'source', 'repo', 'title', 'priority'].every((k) => text(r[k]))
    && (r['number'] === null || Number.isInteger(r['number'])) && (r['issue'] === null || text(r['issue'])) && (r['held'] === null || text(r['held']));
  if (!(Array.isArray(rows) && rows.every(isRow))) throw new Error(`${file}: not a list of starts; the watcher writes it again on its next poll`);
  return rows as StartRow[];
}

// The owner's queue (the plugin's packages/watcher/src/queue.mts reads it): queue.json in the watcher's state folder, a list of issues as
// owner/repo#number or KEY-number, the first to start first.
export function queuedIssues(): string[] {
  const file = join(stateFolder(), 'queue.json');
  let list: unknown = [];
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read, fix or remove it first: ${(e as Error).message}`); }
  if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${file}: not a list of issues, fix or remove it first`);
  return list;
}

// What a row starts: its issue, else its repository and number.
export const whatOf = (r: StartRow) => r.issue ?? `${r.repo}${r.number === null ? '' : `#${r.number}`}`;
// The rows as a table, each start's hold on the line under it.
export const startTable = (rows: StartRow[]) => table(['#', 'CLASS', 'SOURCE', 'PRIORITY', 'WHAT', 'TITLE'],
  rows.map((r, i) => [String(i + 1), r.class, r.source, r.priority, whatOf(r), r.title]), 5, rows.map((r) => r.held ?? 'started'));
