// The locked settings of the guard (docs/plugins/guard.md#lock-the-guard): guard.json in the folder only an administrator writes. It holds
// features.guard and guard.rules in the form of the user config, and is checked as that one is.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LOCK_FOLDER } from '@cedarloom/hosts/host';
import { readJson } from './files.mts';
import { settingErrors } from './layers.mts';
import { entries, isObject, shown, unknownKeys } from './values.mts';

/** This machine's locked settings file, undefined where no administrator set up a lock. The folder alone counts, so a lock with a fault loosens nothing. */
export const lockFile = (): string | undefined => (existsSync(LOCK_FOLDER) ? join(LOCK_FOLDER, 'guard.json') : undefined);

const KEYS = ['features', 'guard'];
function lockErrors(doc: unknown): string[] {
  if (!isObject(doc)) return ['must be a JSON object'];
  const extra = entries(doc).filter(([key]) => !KEYS.includes(key)).map(([key]) => `${shown(key)}: unknown key, expected one of ${KEYS.join(', ')}`);
  return [...extra, ...(doc['features'] === undefined ? [] : unknownKeys(doc['features'], 'features', ['guard'])), ...settingErrors({ features: doc['features'], guard: doc['guard'] }, '', 'user')];
}
/** The locked settings in file, and what is wrong with them. A file with a problem holds nothing: the guard is on, with every rule. */
export function lockedSettings(file: string): { settings: { features?: { guard?: boolean }; guard?: unknown }; problem: string | null } {
  try {
    const doc = readJson(file);
    if (doc === undefined) return { settings: {}, problem: `${file}: cannot be read: ENOENT` };
    const [first] = lockErrors(doc);
    return first === undefined ? { settings: doc as object, problem: null } : { settings: {}, problem: `${file}: ${first}` };
  } catch (error) { return { settings: {}, problem: (error as Error).message }; }
}
