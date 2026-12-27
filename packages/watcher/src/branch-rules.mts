// The rules a branch enforces, kept in branch-rules.json in the watcher's state folder per repository (by its clone URL, which names
// the provider's host), the login that acts and branch, with the time they were read: the rules differ by who acts (a ruleset's bypass
// list, what the login may read). A read takes them from there while younger than a day, and reads the host again once they are older,
// read in the future of this clock, or none are kept. A failed read keeps nothing and throws, so the next read tries again. Rules that
// cannot be kept, as in a sandbox that may not write the folder, still count, and the next read asks the host;
// so do those of a branch the host does not have yet, which its first push changes. An entry keeps the ETags of its read, so the next read
// is a conditional request where the provider makes one.
// learnBranchRules adds what a refused merge named to the entry, which learnedBranchRules reads: the host asks it, though its read may not
// show it. A read with nothing unread that began after it was learned drops it, as that read tells.
// learnPushRules adds what a refused push to a work branch named to the entry of the branch the work goes into, which learnedPushRules
// reads. No read of that branch shows the rules of another, so they stay a week after the last refusal that named one.
// refreshedBranchRules reads the host whatever is kept, and names the rules that changed since the last read, null for a first one.
// An entry stays 30 days after its read, far longer than its rules count as fresh, so that comparison outlasts reads of other branches.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type BranchRules, type Etags, noRules, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { BRANCH_RULE_NAMES, type BranchRuleName, joined, NO_BRANCH_YET, type RuleSet } from '@cedarloom/contracts/tracker-rules';
import { DIR, edited, type Memory, namesOf, type Poll, readJson, repositoryOf, trackerOf, writeJson } from './common.mts';

const BRANCH_RULES = join(DIR, 'branch-rules.json');
const MAX_AGE_MS = 24 * 3_600_000, PUSHES_MS = 7 * MAX_AGE_MS, KEEP_MS = 30 * MAX_AGE_MS;
// The rules a refused push names: those on what it holds, and that it may not be forced.
export type PushRules = RuleSet & { noForcePush?: boolean };

type Kept = { at: string; rules: BranchRules; learned?: RuleSet; learnedAt?: string; pushes?: { at: string; rules: PushRules }; etags?: Record<string, { etag: string; out: string }> };
const FIELDS = Object.keys(noRules()) as (keyof BranchRules)[];
// An entry whose rules hold every field this version reads; another version's entry may lack one.
const whole = (kept: Kept | undefined): kept is Kept => typeof kept?.rules === 'object' && kept.rules !== null && FIELDS.every((f) => Object.hasOwn(kept.rules, f));
const fresh = (kept: Kept | undefined, now: number, maxAge: number): kept is Kept => {
  const at = Date.parse(kept?.at ?? '');
  return whole(kept) && at <= now && now - at < maxAge;
};

export function keptBranchRules(provider: RepositoryProvider, login: string, repo: string, branch: string, now = Date.now(), file = BRANCH_RULES, maxAge = MAX_AGE_MS): BranchRules {
  const kept = keptAt(provider, login, repo, branch, file);
  return fresh(kept, now, maxAge) ? kept.rules : read(provider, login, repo, branch, now, file);
}
export function refreshedBranchRules(provider: RepositoryProvider, login: string, repo: string, branch: string, now = Date.now(), file = BRANCH_RULES): { rules: BranchRules; changed: string[] | null } {
  const kept = keptAt(provider, login, repo, branch, file);
  const rules = read(provider, login, repo, branch, now, file);
  return { rules, changed: whole(kept) ? FIELDS.filter((f) => !isDeepStrictEqual(kept.rules[f], rules[f])) : null };
}
export const learnedBranchRules = (provider: RepositoryProvider, login: string, repo: string, branch: string, file = BRANCH_RULES): RuleSet => keptAt(provider, login, repo, branch, file)?.learned ?? {};
// The rules of refused that the entry had not learned yet, now kept there: none where there is no entry, or it cannot be written.
export function learnBranchRules(provider: RepositoryProvider, login: string, repo: string, branch: string, refused: RuleSet, now = Date.now(), file = BRANCH_RULES): BranchRuleName[] {
  const key = keyOf(provider, login, repo, branch);
  try {
    return edited(file, () => {
      const all = readJson<Record<string, Kept>>(file, {}), kept = all[key];
      if (!whole(kept)) return [];
      const learned = joined(kept.learned ?? {}, refused);
      const added = BRANCH_RULE_NAMES.filter((name) => !isDeepStrictEqual(learned[name], kept.learned?.[name]));
      if (added.length) writeJson(file, { ...all, [key]: { ...kept, learned, learnedAt: new Date(now).toISOString() } });
      return added;
    });
  } catch { return []; }
}
const heldPushes = (kept: Kept | undefined, now: number) => (kept?.pushes && now - Date.parse(kept.pushes.at) < PUSHES_MS ? kept.pushes : undefined);
export const learnedPushRules = (provider: RepositoryProvider, login: string, repo: string, base: string, now = Date.now(), file = BRANCH_RULES): PushRules => heldPushes(keptAt(provider, login, repo, base, file), now)?.rules ?? {};
// Whether the rules of refused are kept now: not where base has no entry, or it cannot be written.
export function learnPushRules(provider: RepositoryProvider, login: string, repo: string, base: string, refused: PushRules, now = Date.now(), file = BRANCH_RULES): boolean {
  const key = keyOf(provider, login, repo, base);
  try {
    return edited(file, () => {
      const all = readJson<Record<string, Kept>>(file, {}), kept = all[key];
      if (!whole(kept)) return false;
      const before = heldPushes(kept, now)?.rules ?? {};
      const rules = { ...joined(before, refused), ...(before.noForcePush || refused.noForcePush ? { noForcePush: true } : {}) };
      writeJson(file, { ...all, [key]: { ...kept, pushes: { at: new Date(now).toISOString(), rules } } });
      return true;
    });
  } catch { return false; }
}
const keyOf = (provider: RepositoryProvider, login: string, repo: string, branch: string) => JSON.stringify([provider.cloneUrl(repo).toLowerCase(), login, branch]);
const keptAt = (provider: RepositoryProvider, login: string, repo: string, branch: string, file: string) => readJson<Record<string, Kept>>(file, {})[keyOf(provider, login, repo, branch)];
function read(provider: RepositoryProvider, login: string, repo: string, branch: string, now: number, file: string): BranchRules {
  const key = keyOf(provider, login, repo, branch);
  const etags: Etags = new Map(Object.entries(keptAt(provider, login, repo, branch, file)?.etags ?? {}));
  const rules = provider.branchRules(repo, branch, etags);
  if (rules.unread.includes(NO_BRANCH_YET)) return rules;
  // Under the file's lock: a newer read another process kept wins, and other entries older than KEEP_MS go, but for one with a learned rule.
  try {
    mkdirSync(dirname(file), { recursive: true });
    edited(file, () => {
      const all = readJson<Record<string, Kept>>(file, {});
      const others = Object.entries(all).filter(([k, v]) => k !== key && (v?.learned !== undefined || heldPushes(v, now) !== undefined || Date.parse(v?.at ?? '') > now - KEEP_MS));
      const newer = whole(all[key]) && Date.parse(all[key].at) > now;
      const { learned, learnedAt } = all[key] ?? {}, holds = learned && (rules.unread.length > 0 || Date.parse(learnedAt ?? '') >= now);
      const pushes = heldPushes(all[key], now);
      writeJson(file, Object.fromEntries([...others, [key, newer ? all[key]! : { at: new Date(now).toISOString(), rules, ...(holds ? { learned, ...(learnedAt ? { learnedAt } : {}) } : {}), ...(pushes ? { pushes } : {}), ...(etags.size ? { etags: Object.fromEntries(etags) } : {}) }]]));
    });
  } catch { /* not kept */ }
  return rules;
}
// The watcher's logins read so far (known.logins), each asked of its host once.
type Known = Pick<Memory, 'logins'>;
function loginOf(known: Known, key: string, read: () => string): string {
  const login = known.logins?.get(key) ?? read();
  if (!login) throw new Error(`${key} names no login`);
  (known.logins ??= new Map()).set(key, login);
  return login;
}
// The watcher's login at the repository provider of repo: who its pull requests, their comments and its rule reads are by.
export const loginAt = (repo: string, known: Known): string => loginOf(known, namesOf(repo).repository, () => repositoryOf(repo).login());
// The watcher's login at the issue provider of repo, who its issue comments are by: that of its pull requests (self, else loginAt) where one provider holds both.
export function issueLoginAt(repo: string, known: Known & Pick<Poll, 'self'>): string {
  const { issues, repository } = namesOf(repo);
  return issues === repository ? known.self || loginAt(repo, known) : loginOf(known, `${issues} ${repo.toLowerCase()}`, () => trackerOf(repo).login(repo));
}
