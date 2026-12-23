// How a pull request stands to its base's branch rules (branch-check.mts), for the watcher's decision on it, and the rules a refused merge names.
import { keep } from '@cedarloom/config/policy';
import { type BranchRules, noRules, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import type { BranchRuleName, RuleSet } from '@cedarloom/contracts/tracker-rules';
import { checkPull, type Checked, HeadMoved } from '../branch-check.mts';
import { message, note, repositoryOf } from '../common.mts';
import type { PullPoll } from '../poll/pull-poll.mts';
import { NextPoll } from './land.mts';

// The rules on what a pull request holds, which a push can mend, and those on its reviews, checks and merge. An outdated branch is the
// merge step's (merge-pull.mts outdated), so it counts only where the host blocks.
const PARTS = {
  commits: ['signedCommits', 'linearHistory', 'commitPattern', 'pathLimits'],
  gate: ['mergeMethods', 'requiredChecks', 'approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers', 'resolvedThreads', 'branchPattern'],
} as const satisfies Record<string, BranchRuleName[]>;
export type RulePart = keyof typeof PARTS;
// unread: the host's rules could not be read at all.
export type RuleCheck = Checked & { unread: boolean };
// The rules a host's merge state tells: a pull request it would merge meets them, so only those of the setting and of a refused merge are checked there.
const TOLD: BranchRuleName[] = ['signedCommits', 'requiredChecks', 'approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers', 'resolvedThreads'];

// The message and parents of each commit, which never change, by repository and commit.
const messages = new Map<string, { message: string; date: string | null }>(), parents = new Map<string, string[]>();
const once = <T,>(known: Map<string, T>, key: string, read: () => T): T => known.get(key) ?? keep(known, key, read());
const reading = (repo: string): RepositoryProvider => {
  const provider = repositoryOf(repo), at = (sha: string) => `${repo.toLowerCase()} ${sha}`;
  return { ...provider, commit: (r, sha) => once(messages, at(sha), () => provider.commit(r, sha)), commitParents: (r, sha) => once(parents, at(sha), () => provider.commitParents(r, sha)) };
};
// What part of pr's base rules it breaks at its head, and what could not be checked. clean: the host would merge it. Rules that cannot
// be read are such a gap (unread). recent: they are read again where the kept ones are over an hour old. A head whose commits break
// nothing is read once.
export function ruleCheck({ r: { repo, poll, rulesOf, ownOf }, pr }: Pick<PullPoll, 'r' | 'pr'>, part: RulePart, clean: boolean, recent = false): RuleCheck {
  const base = pr.baseRefName;
  let host: BranchRules, unread = false;
  try { host = rulesOf(base, recent); } catch (e) {
    note(poll, `${repo} ${base} rules`, `not read: ${message(e)}`, 'warn');
    host = { ...noRules(), unread: ['the branch rules'] };
    unread = true;
  }
  const own = ownOf(base), rules = clean ? { off: [...own.off, ...TOLD], add: own.add } : own;
  const only: BranchRuleName[] = part === 'gate' && !clean ? [...PARTS.gate, 'upToDate'] : [...PARTS[part]];
  const read = (): RuleCheck => {
    try { return { ...checkPull(reading(repo), repo, pr, host, rules, undefined, only), unread }; } catch (e) { throw e instanceof HeadMoved ? new NextPoll(`wait: ${e.message}`) : e; }
  };
  if (part === 'gate') return read();
  const met = (poll.metRules ??= new Map()), key = `${repo.toLowerCase()} ${pr.headRefOid}`, asked = JSON.stringify([base, host, rules]);
  const known = met.get(key);
  if (known?.asked === asked) return { violations: [], unchecked: known.unchecked, unread };
  const found = read();
  if (!found.violations.length) keep(met, key, { asked, unchecked: found.unchecked });
  return found;
}

// The rule each part of a host's refusal names (GitHub's words, e.g. https://github.com/cli/cli/issues/8092, and Gitea's).
const REFUSALS: [RegExp, (m: RegExpMatchArray) => RuleSet][] = [
  [/must have verified signatures/i, () => ({ signedCommits: true })],
  [/not up to date with the base|out of date with the base|head branch is behind the base/i, () => ({ upToDate: true })],
  [/at least (\d{1,2}) approving reviews? (?:is|are) required/i, (m) => ({ approvals: Number(m[1]) })],
  [/does not have enough approvals/i, () => ({ approvals: 1 })],
  [/waiting on code owner review/i, () => ({ codeOwners: true })],
  [/approval from someone other than the last pusher/i, () => ({ lastPushApproval: true })],
  [/(?:conversation|comments) must be resolved/i, () => ({ resolvedThreads: true })],
  [/squash merges are not allowed/i, () => ({ mergeMethods: ['merge', 'rebase'] })],
];
// The rules text, a host's whole answer to a merge it refused, names: none for a reason that is no rule. Merge commits are left out: where
// the check judges them, it did before the merge.
export function refusedRules(text: string): RuleSet {
  const checks = [...text.matchAll(/required status check "([^"\n]{1,200})" is /gi)].map((m) => m[1]!);
  return Object.assign(checks.length ? { requiredChecks: checks } : {}, ...REFUSALS.flatMap(([re, rule]) => { const m = re.exec(text); return m ? [rule(m)] : []; })) as RuleSet;
}
