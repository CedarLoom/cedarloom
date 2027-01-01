// The files of the extension store ($XDG_STATE_HOME/cedarloom/extensions/): extensions.json, settings.json and grants.json, and the errors an
// ext command ends with.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isBuiltIn } from '@cedarloom/contracts/built-in';
import { FULL_SHA } from '@cedarloom/contracts/manifest';

import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { escaped } from '@cedarloom/shared/child';
import { stateFolder } from '@cedarloom/shared/state';
import { shipped } from './built-in.mts';
import { madeStoreDir, MAX_JSON_FILE_BYTES, readRegularJsonFile, recordsIn, verifyStoreDir } from './verify.mts';
import { isObject } from '@cedarloom/shared/is-object';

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
  // The version ext update fetched, in nextFolder, while the approved one stays in use.
  next?: { commit: string; manifest: Record<string, unknown> };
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

/** Whether a record is approved, at the commit it holds. */
export function isApproved(record: Record<string, unknown>): boolean {
  const commit = own(record, 'commit');
  return own(record, 'approved') === true && typeof commit === 'string' && FULL_SHA.test(commit) && own(record, 'approvedCommit') === commit;
}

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

/** The folder of the version of extension id that waits for its approval; no id starts with a dot. */
export const nextFolder = (id: string) => `.next-${id}`;

/** The name of extension id's folder in the store, in whatever case the file system gives it. */
export const folderOf = (store: string, id: string) => readdirSync(store).find((e) => e.toLowerCase() === id);

/** Puts the folder from in the place of extension id's and writes the records; where either fails, both folders are back. */
export function swapFolder(store: string, id: string, from: string, records: Record<string, ExtensionRecord>): void {
  const dest = join(store, id), backup = join(store, `.old-${randomUUID()}`), existing = folderOf(store, id);
  if (existing) renameSync(join(store, existing), backup);
  let swapped = false;
  try {
    renameSync(from, dest);
    swapped = true;
    writeRecords(store, records);
  } catch (e) {
    if (swapped) renameSync(dest, from);
    if (existing) renameSync(backup, join(store, existing));
    throw e;
  }
  rmSync(backup, { recursive: true, force: true });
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

/** Drops the grants of extension id, which hold for one commit. */
export function dropGrants(realStore: string, id: string): void {
  const grants = readMap(realStore, 'grants.json');
  if (!Object.hasOwn(grants, id)) return;
  delete grants[id];
  writeMap(realStore, 'grants.json', grants);
}
