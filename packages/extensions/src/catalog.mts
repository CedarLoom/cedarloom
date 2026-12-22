// The approved extension catalog (packages/extensions/src/extension-catalog.json): fails closed on missing, corrupt or invalid
// entries, and classifies an installed extension's repository and commit against the catalog.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { escaped } from '@cedarloom/shared/child';
import { descriptionRule, FULL_SHA } from '@cedarloom/contracts/manifest';
import { ID, parseUrl } from '@cedarloom/contracts/names';
import { isObject } from '@cedarloom/contracts/schema';

export type CatalogEntry = {
  id: string;
  repository: string;
  commit: string;
  description?: string;
};

export type CatalogStatus = 'match' | 'different-commit' | 'unlisted';

export const DEFAULT_CATALOG = fileURLToPath(new URL('./extension-catalog.json', import.meta.url));

const TOP_KEYS = ['extensions'] as const;
const ENTRY_KEYS = ['id', 'repository', 'commit', 'description'] as const;

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const unknownKeys = (o: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(o).filter((k) => !k.startsWith('//') && !allowed.includes(k));

export function loadCatalog(file = DEFAULT_CATALOG): CatalogEntry[] {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`extension catalog: cannot read ${escaped(file)}: ${escaped((e as Error).message)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`extension catalog: invalid JSON: ${escaped((e as Error).message)}`);
  }
  if (!isObject(parsed)) throw new Error('extension catalog: must be a JSON object');
  const badTop = unknownKeys(parsed, TOP_KEYS);
  if (badTop.length) throw new Error(`extension catalog: unknown key ${escaped(badTop[0]!)}`);
  const list = own(parsed, 'extensions');
  if (!Array.isArray(list)) throw new Error('extension catalog: extensions must be a list');

  const seen = new Set<string>();
  const entries: CatalogEntry[] = [];
  list.forEach((rawEntry, i) => {
    const at = `extension catalog: extensions[${i}]`;
    if (!isObject(rawEntry)) throw new Error(`${at} must be an object`);
    const badKeys = unknownKeys(rawEntry, ENTRY_KEYS);
    if (badKeys.length) throw new Error(`${at}: unknown key ${escaped(badKeys[0]!)}`);
    const id = own(rawEntry, 'id');
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`${at}.id: invalid extension id`);
    if (seen.has(id)) throw new Error(`${at}.id: duplicate id ${id}`);
    seen.add(id);
    const repository = own(rawEntry, 'repository');
    if (typeof repository !== 'string' || parseUrl(repository) === null) throw new Error(`${at}.repository: invalid git URL`);
    const commit = own(rawEntry, 'commit');
    if (typeof commit !== 'string' || !FULL_SHA.test(commit)) throw new Error(`${at}.commit: must be a full 40- or 64-character lowercase hex commit id`);
    const description = own(rawEntry, 'description');
    if (description !== undefined && !descriptionRule(description)) throw new Error(`${at}.description: invalid description`);
    entries.push(description === undefined ? { id, repository, commit } : { id, repository, commit, description: description as string });
  });

  return entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function catalogStatus(catalog: readonly CatalogEntry[], id: string, source: string, commit: string): CatalogStatus {
  const entry = catalog.find((e) => e.id === id);
  if (!entry || entry.repository !== source) return 'unlisted';
  return entry.commit === commit ? 'match' : 'different-commit';
}
