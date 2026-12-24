// The files of the extension store ($XDG_STATE_HOME/cedarloom/extensions/): extensions.json, settings.json and grants.json, and the errors an
// ext command ends with.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isBuiltIn } from '@cedarloom/contracts/built-in';
import { isObject } from '@cedarloom/contracts/schema';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { escaped } from '@cedarloom/shared/child';
import { stateFolder } from '@cedarloom/shared/state';
import { shipped } from './built-in.mts';
import { madeStoreDir, MAX_JSON_FILE_BYTES, readRegularJsonFile, recordsIn, verifyStoreDir } from './verify.mts';

// A view's run holds the store lock up to its 30 s timeout (views.mts), so a change waits that long and more.
export const LOCK_WAIT_MS = 45_000;

export type ExtensionRecord = {
  source: string;
  commit: string;
  approved: boolean;
  approvedAt?: string;
  approvedCommit?: string;
  added: string;
  updated?: string;
  manifest: Record<string, unknown>;
};

export class CliError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

export function usage(message: string): never { throw new CliError(message, 2); }
export function fail(message: string): never { throw new CliError(message, 1); }

/** Ends a command that only an extension from outside takes, such as an install, for one that ships with CedarLoom. */
export function outsideOnly(id: string): void { if (isBuiltIn(id)) fail(shipped(id)); }

export const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
export const storeDir = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'extensions');
const recordsPath = (store: string) => join(store, 'extensions.json');

export function readRecords(store: string): Record<string, ExtensionRecord> {
  let raw: string;
  try {
    raw = readFileSync(recordsPath(store), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch (e) { fail(`extensions.json: invalid JSON: ${escaped((e as Error).message)}`); }
  if (!isObject(parsed)) fail('extensions.json: must be a JSON object');
  return parsed as Record<string, ExtensionRecord>;
}

export function writeRecords(store: string, records: Record<string, ExtensionRecord>): void {
  const file = recordsPath(store);
  writeFileAtomic(file, `${JSON.stringify(records, null, 2)}\n`);
}

export const orFail = <T,>(read: () => T): T => { try { return read(); } catch (e) { return fail(e instanceof Error ? e.message : escaped(String(e))); } };

/** The store's real folder for a change of extension id's settings or grants; a built-in extension's is made where it is missing. */
export function storeWith(id: string, env: NodeJS.ProcessEnv): string {
  const store = storeDir(env);
  return orFail(() => (isBuiltIn(id) ? madeStoreDir(store) : verifyStoreDir(store))) ?? fail(`${id} is not in the store`);
}

/** The record of extension id, an installed or a built-in one. */
export function recordOf(id: string, env: NodeJS.ProcessEnv): Record<string, unknown> {
  const record = own(orFail(() => recordsIn(env)), id);
  if (record === undefined) fail(`${id} is not in the store`);
  return isObject(record) ? record : fail(`extensions.json: invalid record for ${id}`);
}

// settings.json (each extension's setting values) or grants.json (each extension's actions the app runs without asking, each with
// the commit it was granted at): an object of objects, one per extension id.
type StoreMap = 'settings.json' | 'grants.json';

export function readMap(realStore: string, name: StoreMap): Record<string, Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = readRegularJsonFile(join(realStore, name), name);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (raw === undefined) return {};
  if (!isObject(raw)) fail(`${name}: must be a JSON object`);
  const out = Object.create(null) as Record<string, Record<string, unknown>>;
  for (const [k, v] of Object.entries(raw)) {
    if (!isObject(v)) fail(`${name}: the entry for ${escaped(k)} must be a JSON object`);
    out[k] = { ...v };
  }
  return out;
}

export function writeMap(realStore: string, name: StoreMap, map: Record<string, Record<string, unknown>>): void {
  const payload = `${JSON.stringify(map, null, 2)}\n`;
  if (Buffer.byteLength(payload, 'utf8') > MAX_JSON_FILE_BYTES) {
    fail(`${name}: larger than ${MAX_JSON_FILE_BYTES} bytes`);
  }
  const file = join(realStore, name);
  writeFileAtomic(file, payload);
}
