// How a pull request stands to its base's branch rules (branch-check.mts), for the watcher's decision on it, and the rules a refused merge names.
import { isDeepStrictEqual } from 'node:util';
import { keep } from '@cedarloom/config/policy';
import { type BranchRules, noRules, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { BRANCH_RULE_NAMES, type BranchRuleName, inForce, type OwnBranchRules, type RuleSet } from '@cedarloom/contracts/tracker-rules';
import { hookFreeGit } from '@cedarloom/shared/git';
import { checkPull, type Checked, HeadMoved } from '../branch-check.mts';
import { message, note, repositoryOf } from '../common.mts';
import type { PullPoll } from '../poll/pull-poll.mts';
import { fetchBranches, NextPoll } from './land.mts';

// The rules on what a pull request holds, which a push can mend, and those on its reviews, checks and merge. An outdated branch is the
// merge step's (merge-pull.mts outdated), so it counts only where the host blocks.
const PARTS = {
  commits: ['signedCommits', 'linearHistory', 'commitPattern', 'pathLimits'],
  gate: ['mergeMethods', 'requiredChecks', 'approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers', 'resolvedThreads', 'branchPattern'],
} as const satisfies Record<string, BranchRuleName[]>;
export type RulePart = keyof typeof PARTS;
// hidden: the rules nothing read names while a part of the host's rules is unread, so no one knows whether they are in force.
export type RuleCheck = Checked & { hidden: BranchRuleName[] };
// The rules a host's merge state tells: a pull request it would merge meets them, so only those of the setting and of a refused merge are checked there.
const TOLD: BranchRuleName[] = ['signedCommits', 'requiredChecks', 'approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers', 'resolvedThreads'];

// The message and parents of each commit, which never change, by repository and commit.
const messages = new Map<string, { message: string; date: string | null }>(), parents = new Map<string, string[]>();
const once = <T,>(known: Map<string, T>, key: string, read: () => T): T => known.get(key) ?? keep(known, key, read());
const reading = (repo: string): RepositoryProvider => {
  const provider = repositoryOf(repo), at = (sha: string) => `${repo.toLowerCase()} ${sha}`;
  return { ...provider, commit: (r, sha) => once(messages, at(sha), () => provider.commit(r, sha)), commitParents: (r, sha) => once(parents, at(sha), () => provider.commitParents(r, sha)) };
};
// The bytes of each file at pr's head, from the clone; a submodule holds none.
function sizesAt(clone: string, pr: PullPoll['pr']): Map<string, number> {
  const git = hookFreeGit(clone);
  fetchBranches(git, pr);
  return new Map(git('ls-tree', '-r', '-l', '-z', pr.headRefOid).split('\0').filter(Boolean).map((entry) => {
    const tab = entry.indexOf('\t');
    return [entry.slice(tab + 1), Number(entry.slice(0, tab).trim().split(/\s+/)[3]) || 0];
  }));
}
// What part of pr's base rules it breaks at its head, and what could not be checked. clean: the host would merge it. Rules that cannot
// be read are such a gap (hidden). recent: they are read again where the kept ones are over an hour old. A head whose commits break
// nothing is read once.
export function ruleCheck({ r: { repo, poll, cfg, clone, rulesOf, ownOf }, pr }: Pick<PullPoll, 'r' | 'pr'>, part: RulePart, clean: boolean, recent = false): RuleCheck {
  const base = pr.baseRefName;
  let host: BranchRules, own: OwnBranchRules = cfg.branchRules;
  try { host = rulesOf(base, recent); } catch (e) {
    note(poll, `${repo} ${base} rules`, `not read: ${message(e)}`, 'warn');
    host = { ...noRules(), unread: ['the branch rules'] };
  }
  // Without the rules a refused merge named, the setting's still count.
  try { own = ownOf(base); } catch (e) {
    note(poll, `${repo} ${base} learned rules`, `not read: ${message(e)}`, 'warn');
    host = { ...host, unread: [...host.unread, 'the rules a refused merge named'] };
  }
  const rules = clean ? { off: [...own.off, ...TOLD], add: own.add } : own, none = noRules(), known = inForce(host, rules);
  const hidden = host.unread.length ? BRANCH_RULE_NAMES.filter((name) => !rules.off.includes(name) && isDeepStrictEqual(known[name], none[name])) : [];
  const only: BranchRuleName[] = part === 'gate' && !clean ? [...PARTS.gate, 'upToDate'] : [...PARTS[part]];
  // A fork's branch is not in the clone, so its sizes stay unchecked.
  let sizes: Map<string, number> | undefined;
  const size = pr.isCrossRepository ? undefined : (path: string) => (sizes ??= sizesAt(clone(), pr)).get(path) ?? 0;
  const read = (): RuleCheck => {
    try { return { ...checkPull(reading(repo), repo, pr, host, rules, undefined, only, size), hidden }; } catch (e) { throw e instanceof HeadMoved ? new NextPoll(`wait: ${e.message}`) : e; }
  };
  if (part === 'gate') return read();
  const met = (poll.metRules ??= new Map()), key = `${repo.toLowerCase()} ${pr.headRefOid}`, asked = JSON.stringify([base, host, rules]);
  const last = met.get(key);
  if (last?.asked === asked) return { violations: [], unchecked: last.unchecked, hidden };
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
