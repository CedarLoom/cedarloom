// The CedarLoom Directory's published ratings.
import { isObject } from '@cedarloom/contracts/schema';

export const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
// The CedarLoom Directory's published data: its index, and one record per item the caller matches, kept in memory for the
// one command. Only these public files are requested: nothing local leaves the machine.
const DIRECTORY = 'https://cedarloom.github.io/directory/data/v1/';
export const DIRECTORY_ID = /^gh(\.[a-z0-9_-]+)+$/;
const DIRECTORY_KINDS = ['skill', 'plugin', 'extension'] as const;
const FLAG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// An index entry as its callers read it: id, kind and score, and the GitHub repository and name where the index gives them.
export type IndexItem = { id: string; kind: (typeof DIRECTORY_KINDS)[number]; score: number; owner?: string; repo?: string; name?: string };
// The index's entries a caller can match, each built anew from its checked fields; undefined when it has none.
const directoryIndex = (doc: unknown): IndexItem[] | undefined => {
  const items = (isObject(doc) && Array.isArray(doc['items']) ? doc['items'] : []).filter(isObject).flatMap((i): IndexItem[] => {
    const { id, score, owner, repo, name } = i;
    const kind = DIRECTORY_KINDS.find((k) => k === i['kind']);
    if (typeof id !== 'string' || !DIRECTORY_ID.test(id) || !kind || typeof score !== 'number' || !Number.isFinite(score)) return [];
    const github = typeof owner === 'string' && typeof repo === 'string' && GITHUB_REPO.test(`${owner}/${repo}`);
    return [{ id, kind, score, ...(github ? { owner, repo } : {}), ...(typeof name === 'string' ? { name } : {}) }];
  });
  return items.length ? items : undefined;
};
// A record as its callers read it: its flags and rated commit, built anew; undefined when a flag is not a flag name. The rated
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
// `parse` builds the value used from a download's checked fields, undefined for one not in the Directory's format, which throws,
// as does a download over maxBytes, refused before the rest of its body is read.
async function download<T>(path: string, maxBytes: number, parse: (doc: unknown) => T | undefined): Promise<T> {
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
  return value;
}
let index: Promise<IndexItem[]> | undefined;
// The index's entries, downloaded once per command.
export const directoryItems = () => (index ??= download('index.json', 32 * 2 ** 20, directoryIndex));

// A GitHub repository as owner/repo from an owner/repo text or a github.com HTTPS or SSH URL, else undefined.
export const githubRepo = (text: unknown) => {
  const repo = typeof text === 'string' ? text.replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, '').replace(/\/$/, '').replace(/\.git$/, '') : '';
  return GITHUB_REPO.test(repo) ? repo : undefined;
};
export const SHA = /^[0-9a-f]{40}$/;

export type Rating = { id: string; score: number; flags: string[]; ratedCommit: string | null };
const PARALLEL = 8;
let free = PARALLEL;
const waiting: (() => void)[] = [];
// The Directory rating of an index entry, from its record; at most PARALLEL records download at once.
export async function ratingOf({ id, kind, score }: IndexItem): Promise<Rating> {
  if (free) free--;
  else await new Promise<void>((go) => { waiting.push(go); });
  try {
    return { id, score, ...await download(`records/${kind}/${id}.json`, 2 ** 20, directoryRecord) };
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
}
