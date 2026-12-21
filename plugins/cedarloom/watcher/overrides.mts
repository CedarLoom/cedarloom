// The owner's model overrides on this machine (docs/watcher/start-order.md#model-override): overrides.json in the watcher's state folder,
// by task as the queue writes it (owner/repo#n, KEY-n, ignoring case), each { from: cli | app, at, texts: model:<value> | effort:<value> | vendor:<value> }.
// `cedarloom model` edits it (cedarloom.mts modelCommand), under its lock; a task's start reads it (issues.mts runModels).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIR } from './common.mts';

export const OVERRIDES = join(DIR, 'overrides.json');
export type Stored = { from: 'cli' | 'app'; at: string; texts: string[] };

// The file's overrides; none without the file. Throws where it is not an object of { from, at, texts }, so no start reads a file the owner
// must fix as no override.
export function readOverrides(): Record<string, Stored> {
  let text: string;
  try { text = readFileSync(OVERRIDES, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; }
  const file = JSON.parse(text) as unknown;
  const valid = (v: unknown): v is Stored => typeof v === 'object' && v !== null && ['cli', 'app'].includes((v as Stored).from) && typeof (v as Stored).at === 'string'
    && Array.isArray((v as Stored).texts) && (v as Stored).texts.every((t) => typeof t === 'string');
  if (typeof file !== 'object' || file === null || Array.isArray(file) || !Object.values(file).every(valid)) throw new Error(`${OVERRIDES}: not an object of task overrides { from, at, texts }, fix or remove it`);
  return file as Record<string, Stored>;
}
// The stored override of task, ignoring case.
export const storedOf = (overrides: Record<string, Stored>, task: string) => Object.entries(overrides).find(([k]) => k.toLowerCase() === task.toLowerCase())?.[1];
