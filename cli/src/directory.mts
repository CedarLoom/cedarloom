// The CedarLoom Directory's published ratings, cached for a day.
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { GITHUB_REPO } from './plugin.mts';
import { HOUR, isObject } from './values.mts';

// The CedarLoom Directory's published data: its index, and one record per item doctor matches, each cached for a day. Only
// these public files are requested: nothing local leaves the machine.
const DIRECTORY = 'https://cedarloom.github.io/directory/data/v1/';
export const DIRECTORY_ID = /^gh(\.[a-z0-9_-]+)+$/;
const directoryCache = () => {
  const xdg = process.env['XDG_CACHE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache'), 'cedarloom', 'directory');
};
const DIRECTORY_KINDS = ['skill', 'plugin', 'extension'] as const;
const FLAG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// An index entry as doctor reads and caches it: id, kind and score, and the GitHub repository and name where the index gives them.
export type IndexItem = { id: string; kind: (typeof DIRECTORY_KINDS)[number]; score: number; owner?: string; repo?: string; name?: string };
// The index's entries doctor can match, each built anew from its checked fields; undefined when it has none.
export const directoryIndex = (doc: unknown): { items: IndexItem[] } | undefined => {
  const items = (isObject(doc) && Array.isArray(doc['items']) ? doc['items'] : []).filter(isObject).flatMap((i): IndexItem[] => {
    const { id, score, owner, repo, name } = i;
    const kind = DIRECTORY_KINDS.find((k) => k === i['kind']);
    if (typeof id !== 'string' || !DIRECTORY_ID.test(id) || !kind || typeof score !== 'number' || !Number.isFinite(score)) return [];
    const github = typeof owner === 'string' && typeof repo === 'string' && GITHUB_REPO.test(`${owner}/${repo}`);
    return [{ id, kind, score, ...(github ? { owner, repo } : {}), ...(typeof name === 'string' ? { name } : {}) }];
  });
  return items.length ? { items } : undefined;
};
// A record as doctor reads and caches it: its flags and rated commit, built anew; undefined when a flag is not a flag name. The rated
// commit is the record's ratedCommit, else, on a record from before it, the default branch head the collector read, unless the
// marketplace pins the item to a commit or ref.
type DirectoryRecord = { flags: string[]; ratedCommit: string | null };
const directoryRecord = (doc: unknown): DirectoryRecord | undefined => {
  if (!isObject(doc) || !Array.isArray(doc['flags'])) return undefined;
  const flags = doc['flags'].filter((f): f is string => typeof f === 'string' && FLAG.test(f));
  if (flags.length !== doc['flags'].length) return undefined;
  const head = isObject(doc['maintenance']) && (doc['pin'] === undefined || doc['pin'] === 'marketplace-commit' || doc['pin'] === 'none') ? doc['maintenance']['headSha'] : undefined;
  const rated = doc['ratedCommit'] ?? head;
  return { flags, ratedCommit: typeof rated === 'string' && SHA.test(rated) ? rated : null };
};
// `parse` builds the value doctor uses from a file's checked fields, undefined for a file not in the Directory's format. Only that
// value is returned or cached, never the downloaded text: a cached file that does not parse is fetched again, a fetched one throws,
// as does a download over maxBytes, refused before the rest of its body is read.
export async function directoryFile<T>(path: string, maxBytes: number, parse: (doc: unknown) => T | undefined): Promise<T> {
  const file = join(directoryCache(), path);
  // One handle for the age and the text, so both are of the same file.
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    if (Date.now() - fstatSync(fd).mtimeMs < 24 * HOUR) {
      const cached = parse(JSON.parse(readFileSync(fd, 'utf8')));
      if (cached !== undefined) return cached;
    }
  } catch { /* fetched below */ } finally { if (fd !== undefined) closeSync(fd); }
  const res = await fetch(new URL(path, DIRECTORY), { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error(`${path} is over the ${maxBytes} byte cap`);
    chunks.push(chunk);
  }
  const value = parse(JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))));
  if (value === undefined) throw new Error(`${path} is not in the Directory's format`);
  // The cache is best effort: an unwritable one leaves the data read.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify(value));
  } catch { /* the data is read */ }
  return value;
}

// A GitHub repository as owner/repo from an owner/repo text or a github.com HTTPS or SSH URL, else undefined.
export const githubRepo = (text: unknown) => {
  const repo = typeof text === 'string' ? text.replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, '').replace(/\/$/, '').replace(/\.git$/, '') : '';
  return GITHUB_REPO.test(repo) ? repo : undefined;
};
export const SHA = /^[0-9a-f]{40}$/;

export type Rating = { id: string; score: number; flags: string[]; ratedCommit: string | null };
// An item's Directory rating from its index entry and its record.
export async function ratingOf(kind: string, id: string, entry: IndexItem): Promise<Rating> {
  const r = await directoryFile(`records/${kind}/${id}.json`, 2 ** 20, directoryRecord);
  return { id, score: entry.score, ...r };
}
