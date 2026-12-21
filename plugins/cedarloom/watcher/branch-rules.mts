// The rules a branch enforces, kept in branch-rules.json in the watcher's state folder per repository (by its clone URL, which names
// the provider's host), the login that acts and branch, with the time they were read: the rules differ by who acts (a ruleset's bypass
// list, what the login may read). A read takes them from there while younger than a day, and reads the host again once they are older,
// read in the future of this clock, or none are kept. A failed read keeps nothing and throws, so the next read tries again.
import { join } from 'node:path';
import { type BranchRules, noRules, type RepositoryProvider } from '../providers/tracker/contract.mts';
import { DIR, edited, readJson, writeJson } from './common.mts';

const BRANCH_RULES = join(DIR, 'branch-rules.json');
const MAX_AGE_MS = 24 * 3_600_000;

type Kept = { at: string; rules: BranchRules };
const FIELDS = Object.keys(noRules());
// An entry whose rules hold every field this version reads; another version's entry may lack one.
const whole = (kept: Kept | undefined): kept is Kept => typeof kept?.rules === 'object' && kept.rules !== null && FIELDS.every((f) => Object.hasOwn(kept.rules, f));
const fresh = (kept: Kept | undefined, now: number): kept is Kept => {
  const at = Date.parse(kept?.at ?? '');
  return whole(kept) && at <= now && now - at < MAX_AGE_MS;
};

export function keptBranchRules(provider: RepositoryProvider, login: string, repo: string, branch: string, now = Date.now(), file = BRANCH_RULES): BranchRules {
  const key = JSON.stringify([provider.cloneUrl(repo).toLowerCase(), login, branch]);
  const kept = readJson<Record<string, Kept>>(file, {})[key];
  if (fresh(kept, now)) return kept.rules;
  const rules = provider.branchRules(repo, branch);
  // Under the file's lock: a newer read another process kept wins, and entries older than a day go.
  edited(file, () => {
    const all = readJson<Record<string, Kept>>(file, {});
    const others = Object.entries(all).filter(([k, v]) => k !== key && Date.parse(v?.at ?? '') > now - MAX_AGE_MS);
    const newer = whole(all[key]) && Date.parse(all[key].at) > now;
    writeJson(file, Object.fromEntries([...others, [key, newer ? all[key]! : { at: new Date(now).toISOString(), rules }]]));
  });
  return rules;
}
