// The open pull requests the watcher's last poll read, from pulls.json in its state folder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { type Check } from '@cedarloom/contracts/tracker';
import { LOGIN } from './arguments.mts';
import { changedAt } from './host.mts';
import { stateFolder } from './plugin.mts';
import { warn } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// A check of a pull request's head as the repository provider gives it (the plugin's repository contract): workflow null for a commit
// status, conclusion null while pending.
// by: who wrote it, read where the provider says (the plugin's Check); pulls.json's list read leaves it out.
export type PrCheck = Check;
// A pull request as todo reads it: files, the paths of its changed files the read gives, of changedFiles in all, null where it gives none.
export type Pr = { number: number; url: string; state: string; isDraft: boolean; isCrossRepository: boolean; headRefName: string; baseRefName: string; labels: { name: string }[]; mergeStateStatus: string; reviewDecision: string; checks: PrCheck[]; headRefOid: string; files: { path: string }[]; changedFiles: number | null; createdAt?: string | null; author?: { login: string } | null };

// The watcher's pulls.json: per repository its poll time and config, and per open pull request (owner/repo#n) its listed fields,
// its checks in the plugin's neutral shape and updatedAt. openPrs takes a repository from it while its entry is younger than two polls (6 minutes).
// sensitivePaths: those that hold the repository's merges, as the poll wrote them (none where its sensitivePaths row does not ask);
// ownerPaths: each kind of the built-in owner-only list with whether its row asks and the config's allow and block paths.
// reviewBots: the review bots' logins of its config (reviewBots.logins). cut: the poll read only its newest open pull requests.
export type PolledBucket = { archived?: true; repo: string; polled: string; merge?: boolean; sensitivePaths?: string[]; ownerPaths?: Record<string, OwnerList>; reviewBots?: string[]; cut?: boolean; prs: PolledPr[] };
// title and author: '' and null where the entry holds none.
type PolledPr = Pr & { title: string; author: { login: string } | null };
type OwnerList = { asks: boolean; allow: string[]; block: string[] };
// The repositories of the polls young enough.
export const polledRepos = (polled: PolledPulls | null): string[] => [...(polled?.fresh.values() ?? [])].map(({ repo }) => repo);
export type PolledPulls = { owners: Set<string>; fresh: Map<string, PolledBucket>; known: string[] };
const pullsFile = () => join(stateFolder(), 'pulls.json');
// Warns where a list of repo's open pull requests holds only the newest, listed of them.
export const newestOnly = (repo: string, cut: boolean | undefined, listed: number) => { if (cut) warn(`${repo}: only the newest ${listed} open pull requests are read`); };
// The poll of repo in polled, none where this command wrote to it since.
export const unchanged = (polled: PolledPulls | null, repo: string): PolledBucket | undefined => { const bucket = polled?.fresh.get(repo.toLowerCase()); return bucket && bucket.polled > changedAt(repo) ? bucket : undefined; };
const isCheck = (c: unknown): c is PrCheck => isObject(c) && typeof c['name'] === 'string' && (c['workflow'] === null || typeof c['workflow'] === 'string')
  && (c['state'] === 'pending' || c['state'] === 'completed') && (c['conclusion'] === null || typeof c['conclusion'] === 'string')
  && (c['runId'] === null || Number.isInteger(c['runId'])) && typeof c['startedAt'] === 'string' && typeof c['completedAt'] === 'string' && typeof c['url'] === 'string';
export const PULLS_TTL = 2 * 3 * 60_000;
// How old a poll --local still prints: its rows stand in for a read of the host that runs meanwhile.
export const LOCAL_TTL = 60 * 60_000;
export function readPolledPulls(ttl = PULLS_TTL): PolledPulls | null {
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(pullsFile(), 'utf8')); } catch { return null; }
  if (!isObject(doc) || !isObject(doc['repos']) || !isObject(doc['pulls'])) return null;
  const now = Date.now();
  const owners = new Set<string>();
  if (isObject(doc['owners'])) {
    for (const [owner, at] of Object.entries(doc['owners'])) {
      if (!LOGIN.test(owner) || typeof at !== 'string') continue;
      const age = now - Date.parse(at);
      if (age >= 0 && age < ttl) owners.add(owner.toLowerCase());
    }
  }
  const fresh = new Map<string, PolledBucket>();
  const known: string[] = [];
  for (const [repo, entry] of Object.entries(doc['repos'])) {
    if (!REPO_NAME.test(repo) || !isObject(entry) || typeof entry['polled'] !== 'string') continue;
    known.push(repo);
    const age = now - Date.parse(entry['polled']);
    if (!(age >= 0 && age < ttl)) continue;
    const bucket: PolledBucket = { repo, polled: entry['polled'], prs: [] };
    if (typeof entry['merge'] === 'boolean') bucket.merge = entry['merge'];
    if (Array.isArray(entry['sensitivePaths']) && entry['sensitivePaths'].every((s) => typeof s === 'string')) bucket.sensitivePaths = entry['sensitivePaths'];
    if (isObject(entry['ownerPaths']) && Object.values(entry['ownerPaths']).every((l) => isObject(l) && typeof l['asks'] === 'boolean' && Array.isArray(l['allow']) && Array.isArray(l['block']))) bucket.ownerPaths = entry['ownerPaths'] as Record<string, OwnerList>;
    if (Array.isArray(entry['reviewBots']) && entry['reviewBots'].every((s) => typeof s === 'string')) bucket.reviewBots = entry['reviewBots'];
    if (entry['cut'] === true) bucket.cut = true;
    if (entry['archived'] === true) bucket.archived = true;
    fresh.set(repo.toLowerCase(), bucket);
  }
  const invalid = new Set<string>();
  for (const [k, v] of Object.entries(doc['pulls'])) {
    const m = /^(.+)#(\d+)$/.exec(k);
    if (!m?.[1] || !REPO_NAME.test(m[1])) continue;
    const lower = m[1].toLowerCase();
    const bucket = fresh.get(lower);
    if (!bucket || invalid.has(lower)) continue;
    const n = Number(m[2]);
    const validLabels = isObject(v) && Array.isArray(v['labels']) && v['labels'].every((l) => isObject(l) && typeof l['name'] === 'string');
    const validChecks = isObject(v) && Array.isArray(v['checks']) && v['checks'].every(isCheck);
    const validFiles = isObject(v) && (v['files'] === undefined || (Array.isArray(v['files']) && v['files'].every((f) => isObject(f) && typeof f['path'] === 'string')));
    const validChanged = isObject(v) && (v['changedFiles'] === undefined || (typeof v['changedFiles'] === 'number' && v['changedFiles'] >= 0));
    const validReview = isObject(v) && (v['reviewDecision'] === undefined || v['reviewDecision'] === null || typeof v['reviewDecision'] === 'string');
    const validState = isObject(v) && (v['state'] === undefined || typeof v['state'] === 'string');
    const validCreated = isObject(v) && (v['createdAt'] === undefined || v['createdAt'] === null || typeof v['createdAt'] === 'string');
    if (!isObject(v) || v['number'] !== n || !Number.isInteger(n) || n <= 0 || typeof v['url'] !== 'string' || typeof v['isDraft'] !== 'boolean' || typeof v['isCrossRepository'] !== 'boolean'
      || typeof v['headRefName'] !== 'string' || typeof v['baseRefName'] !== 'string' || typeof v['headRefOid'] !== 'string'
      || typeof v['mergeStateStatus'] !== 'string' || typeof v['updatedAt'] !== 'string' || !validLabels || !validChecks || !validFiles || !validChanged || !validReview || !validState || !validCreated) {
      invalid.add(lower);
      continue;
    }
    const files = v['files'] as { path: string }[] | undefined;
    const author = v['author'];
    bucket.prs.push({
      number: n,
      title: typeof v['title'] === 'string' ? v['title'] : '',
      author: isObject(author) && typeof author['login'] === 'string' ? { login: author['login'] } : null,
      url: v['url'],
      state: (v['state'] as string | undefined) ?? 'OPEN',
      isDraft: v['isDraft'],
      isCrossRepository: v['isCrossRepository'],
      headRefName: v['headRefName'],
      baseRefName: v['baseRefName'],
      labels: v['labels'] as { name: string }[],
      mergeStateStatus: v['mergeStateStatus'],
      reviewDecision: (v['reviewDecision'] as string | null | undefined) ?? '',
      checks: v['checks'] as PrCheck[],
      headRefOid: v['headRefOid'],
      files: files ?? [],
      changedFiles: (v['changedFiles'] as number | undefined) ?? files?.length ?? null,
      createdAt: typeof v['createdAt'] === 'string' && v['createdAt'] ? v['createdAt'] : null,
    });
  }
  for (const lower of invalid) fresh.delete(lower);
  // A repository with open pull requests must carry its resolved config from the watcher, else read it live so its committed cedarloom.json applies.
  for (const [lower, bucket] of fresh) {
    if (bucket.prs.length && (bucket.merge === undefined || bucket.sensitivePaths === undefined || bucket.ownerPaths === undefined)) fresh.delete(lower);
    else bucket.prs.sort((a, b) => b.number - a.number);
  }
  return { owners, fresh, known };
}
