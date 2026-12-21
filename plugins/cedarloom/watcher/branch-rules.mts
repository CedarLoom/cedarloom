// The rules a branch enforces, kept in branch-rules.json in the watcher's state folder per repository (by its clone URL, which names
// the provider's host), acting login and branch, with the time they were read: the rules differ by who acts (a ruleset's bypass list, what the login may read).
// A read takes them from there while younger than a day, and reads the host again once they are older or none are kept. A failed read
// keeps nothing and throws, so the next read tries again.
import { join } from 'node:path';
import { type BranchRules, type RepositoryProvider } from '../providers/tracker/contract.mts';
import { DIR, edited, readJson, writeJson } from './common.mts';

export const BRANCH_RULES = join(DIR, 'branch-rules.json');
const MAX_AGE_MS = 24 * 3_600_000;
// The acting login per clone URL, read once per process.
const logins = new Map<string, string>();

export type KeptRules = { at: string; rules: BranchRules };

export function keptBranchRules(provider: RepositoryProvider, repo: string, branch: string, now = Date.now(), file = BRANCH_RULES): BranchRules {
  const url = provider.cloneUrl(repo).toLowerCase();
  const login = logins.get(url) ?? logins.set(url, provider.login()).get(url)!;
  const key = [url, login, branch].join(' ');
  const kept = readJson<Record<string, KeptRules>>(file, {})[key];
  if (kept && now - Date.parse(kept.at) < MAX_AGE_MS && now >= Date.parse(kept.at)) return kept.rules;
  const rules = provider.branchRules(repo, branch);
  edited(file, () => writeJson(file, { ...readJson<Record<string, KeptRules>>(file, {}), [key]: { at: new Date(now).toISOString(), rules } }));
  return rules;
}
