// The rules a branch enforces, kept in branch-rules.json in the watcher's state folder per repository (by its clone URL, which names
// the provider's host), the login that acts and branch, with the time they were read: the rules differ by who acts (a ruleset's bypass
// list, what the login may read). A read takes them from there while younger than a day, and reads the host again once they are older,
// read in the future of this clock, or none are kept. A failed read keeps nothing and throws, so the next read tries again. Rules that
// cannot be kept, as in a sandbox that may not write the folder, still count, and the next read asks the host;
// so do those of a branch the host does not have yet, which its first push changes.
// refreshedBranchRules reads the host whatever is kept, and names the rules that changed since the last read, null for a first one.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type BranchRules, noRules, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { NO_BRANCH_YET } from '@cedarloom/contracts/tracker-rules';
import { DIR, edited, readJson, writeJson } from './common.mts';

const BRANCH_RULES = join(DIR, 'branch-rules.json');
const MAX_AGE_MS = 24 * 3_600_000;

type Kept = { at: string; rules: BranchRules };
const FIELDS = Object.keys(noRules()) as (keyof BranchRules)[];
// An entry whose rules hold every field this version reads; another version's entry may lack one.
const whole = (kept: Kept | undefined): kept is Kept => typeof kept?.rules === 'object' && kept.rules !== null && FIELDS.every((f) => Object.hasOwn(kept.rules, f));
const fresh = (kept: Kept | undefined, now: number): kept is Kept => {
  const at = Date.parse(kept?.at ?? '');
  return whole(kept) && at <= now && now - at < MAX_AGE_MS;
};

export function keptBranchRules(provider: RepositoryProvider, login: string, repo: string, branch: string, now = Date.now(), file = BRANCH_RULES): BranchRules {
  const kept = keptAt(provider, login, repo, branch, file);
  return fresh(kept, now) ? kept.rules : read(provider, login, repo, branch, now, file);
}
export function refreshedBranchRules(provider: RepositoryProvider, login: string, repo: string, branch: string, now = Date.now(), file = BRANCH_RULES): { rules: BranchRules; changed: string[] | null } {
  const kept = keptAt(provider, login, repo, branch, file);
  const rules = read(provider, login, repo, branch, now, file);
  return { rules, changed: whole(kept) ? FIELDS.filter((f) => !isDeepStrictEqual(kept.rules[f], rules[f])) : null };
}
const keyOf = (provider: RepositoryProvider, login: string, repo: string, branch: string) => JSON.stringify([provider.cloneUrl(repo).toLowerCase(), login, branch]);
const keptAt = (provider: RepositoryProvider, login: string, repo: string, branch: string, file: string) => readJson<Record<string, Kept>>(file, {})[keyOf(provider, login, repo, branch)];
function read(provider: RepositoryProvider, login: string, repo: string, branch: string, now: number, file: string): BranchRules {
  const key = keyOf(provider, login, repo, branch);
  const rules = provider.branchRules(repo, branch);
  if (rules.unread.includes(NO_BRANCH_YET)) return rules;
  // Under the file's lock: a newer read another process kept wins, and entries older than a day go.
  try {
    mkdirSync(dirname(file), { recursive: true });
    edited(file, () => {
      const all = readJson<Record<string, Kept>>(file, {});
      const others = Object.entries(all).filter(([k, v]) => k !== key && Date.parse(v?.at ?? '') > now - MAX_AGE_MS);
      const newer = whole(all[key]) && Date.parse(all[key].at) > now;
      writeJson(file, Object.fromEntries([...others, [key, newer ? all[key]! : { at: new Date(now).toISOString(), rules }]]));
    });
  } catch { /* not kept */ }
  return rules;
}
