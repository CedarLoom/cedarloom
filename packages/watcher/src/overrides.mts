// The owner's model overrides on this machine (docs/watcher/start-order.md#model-override): overrides.json in the watcher's state folder,
// by task as the queue writes it (owner/repo#n, KEY-n, ignoring case), each { from: cli | app, at, until?, texts: model:<value> | effort:<value> | vendor:<value> }; until, an ISO time, ends it.
// `cedarloom model` edits it (commands/model.mts modelCommand), under its lock; a task's start reads it (select/issue-reads.mts runModels).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIR, edited, writeJson } from './common.mts';

export const OVERRIDES = join(DIR, 'overrides.json');
export type Stored = { from: 'cli' | 'app'; at: string; until?: string; texts: string[] };

// The file's overrides; none without the file. Throws where it is not an object of { from, at, texts }, so no start reads a file the owner
// must fix as no override.
export function readOverrides(): Record<string, Stored> {
  let text: string;
  try { text = readFileSync(OVERRIDES, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; }
  const file = JSON.parse(text) as unknown;
  const valid = (v: unknown): v is Stored => typeof v === 'object' && v !== null && ['cli', 'app'].includes((v as Stored).from) && typeof (v as Stored).at === 'string'
    && ((v as Stored).until === undefined || Number.isFinite(Date.parse((v as Stored).until as string))) && Array.isArray((v as Stored).texts) && (v as Stored).texts.every((t) => typeof t === 'string');
  if (typeof file !== 'object' || file === null || Array.isArray(file) || !Object.values(file).every(valid)) throw new Error(`${OVERRIDES}: not an object of task overrides { from, at, until?, texts }, fix or remove it`);
  return file as Record<string, Stored>;
}
// The stored override of task, ignoring case.
export const storedOf = (overrides: Record<string, Stored>, task: string) => Object.entries(overrides).find(([k]) => k.toLowerCase() === task.toLowerCase())?.[1];
// Whether an override ended: its until is not after now.
export const expired = (o: Stored, now: number) => o.until !== undefined && Date.parse(o.until) <= now;
// Drops the expired overrides from the file, under its lock, and returns their tasks; none without the file.
export function clearExpired(now = Date.now()): string[] {
  if (!existsSync(OVERRIDES) || !Object.values(readOverrides()).some((o) => expired(o, now))) return [];
  return edited(OVERRIDES, () => {
    const all = readOverrides();
    const gone = Object.keys(all).filter((k) => expired(all[k] as Stored, now));
    if (gone.length) writeJson(OVERRIDES, Object.fromEntries(Object.entries(all).filter(([k]) => !gone.includes(k))));
    return gone;
  });
}
