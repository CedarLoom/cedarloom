// The locked settings of the guard (docs/plugins/guard.md#lock-the-guard): guard.json in the folder only an administrator writes. It holds
// features.guard, guard.rules and guard.tools in the form of the user config, and is checked as that one is.
import { accessSync, constants, existsSync, lstatSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LOCK_FOLDER } from '@cedarloom/hosts/host';
import { readJson } from './files.mts';
import { settingErrors } from './layers.mts';
import { type GuardSettings, guardTools, ownExampleErrors, ownRules, rulesOf } from './settings-guard.mts';
import { entries, shown, unknownKeys } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

/** This machine's locked settings file, undefined where no administrator set up a lock. The folder alone counts, so a lock with a fault loosens nothing. */
export const lockFile = (): string | undefined => (existsSync(LOCK_FOLDER) ? join(LOCK_FOLDER, 'guard.json') : undefined);

const KEYS = ['features', 'guard'];
function lockErrors(doc: unknown): string[] {
  if (!isObject(doc)) return ['must be a JSON object'];
  const extra = entries(doc).filter(([key]) => !KEYS.includes(key)).map(([key]) => `${shown(key)}: unknown key, expected one of ${KEYS.join(', ')}`);
  const errors = [...extra, ...(doc['features'] === undefined ? [] : unknownKeys(doc['features'], 'features', ['guard'])), ...settingErrors({ features: doc['features'], guard: doc['guard'] }, '', 'user')];
  return errors.length ? errors : ownExampleErrors([['', doc]]);
}
// Whether this user, who is no administrator, can change path. By the user alone, as a sandbox may show root's files as another user's.
function changeable(path: string): boolean {
  const uid = process.getuid?.();
  if (!uid) return false;
  const { uid: owner, gid, mode } = statSync(path);
  // The mode too, as a sandbox that denies the write to this process leaves it to the user's others.
  if (owner === uid || (mode & 0o002) !== 0 || ((mode & 0o020) !== 0 && gid !== 0)) return true;
  try { accessSync(path, constants.W_OK); return true; } catch { return false; }
}
/** The locked settings in file, and what is wrong with them. A file with a problem holds nothing: the guard is on, with every rule. In folder, the
 *  administrator's, a file this user can change is such a problem, and so is a link, as this user may change a folder on its way. */
export function lockedSettings(file: string, folder: string = LOCK_FOLDER): { settings: { features?: { guard?: boolean }; guard?: unknown }; problem: string | null } {
  try {
    const doc = readJson(file);
    if (doc === undefined) return { settings: {}, problem: `${file}: cannot be read: ENOENT` };
    const places = dirname(file) === folder ? [folder, file] : [];
    const link = places.find((path) => lstatSync(path).isSymbolicLink()), loose = places.find(changeable);
    if (link !== undefined) return { settings: {}, problem: `${link}: is a link, so it loosens nothing` };
    if (loose !== undefined) return { settings: {}, problem: `${loose}: this user can change it, so it loosens nothing` };
    const [first] = lockErrors(doc);
    return first === undefined ? { settings: doc as object, problem: null } : { settings: {}, problem: `${file}: ${first}` };
  } catch (error) { return { settings: {}, problem: (error as Error).message }; }
}
/** Whether the guard is on: features.guard of the config (set) switches it off, beside a lock only where the locked settings in file do too. */
export const guardOn = (set: boolean, file: string | undefined): boolean => set || (file !== undefined && lockedSettings(file).settings.features?.guard !== false);
/** What this machine's locked settings set of the guard's rules, for a reader whose config is refused. */
export function lockedRules(): GuardSettings['guard'] {
  const file = lockFile(), layers = file === undefined ? [] : [{ layer: 'lock' as const, settings: lockedSettings(file).settings }];
  return { rules: rulesOf(layers), own: ownRules(layers), tools: guardTools(layers) };
}
