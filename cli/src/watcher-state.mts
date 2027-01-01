// What the watcher's own files and status say of its last poll and its end.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateFolder } from './plugin.mts';
import { isObject } from '@cedarloom/shared/is-object';

// A note of notes.json, which the watcher writes at its start and after each poll (log in the plugin's packages/watcher/src/common.mts): the newest
// line it logged of a key since it started, at any level, with its time, the text after the key and what it says is held (start: a
// start; merges: the merges of a repository whose default branch is red, with its fix; owner: a step it leaves to the owner, as a
// failed push-only run), else null. By key in lower case.
export type Note = { at: string; key: string; text: string; hold: 'start' | 'merges' | 'owner' | null };
export function watcherNotes(): Map<string, Note> {
  const file = join(stateFolder(), 'notes.json');
  let notes: unknown = [];
  try { notes = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const isNote = (n: unknown) => isObject(n) && typeof n['at'] === 'string' && typeof n['key'] === 'string' && typeof n['text'] === 'string' && [null, 'start', 'merges', 'owner'].includes(n['hold'] as string | null);
  if (!(Array.isArray(notes) && notes.every(isNote))) throw new Error(`${file}: not the watcher's notes; it writes them again after its next poll`);
  return new Map((notes as Note[]).map((n) => [n.key.toLowerCase(), n]));
}

// Whether an update ended the watcher that status describes, and none has started it since.
export const endedByUpdate = (status: Record<string, unknown>) => status['running'] !== true && /\bended: planned \(update\)/.test(String(status['ended']));
