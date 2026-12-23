// How a pull request stands to its base's branch rules (branch-check.mts), for the watcher's decision on it, and the rules a refused merge names.
import { keep } from '@cedarloom/config/policy';
import { type BranchRules, noRules } from '@cedarloom/contracts/tracker';
import type { BranchRuleName, RuleSet } from '@cedarloom/contracts/tracker-rules';
import { checkPull, type Checked } from '../branch-check.mts';
import { message, note, repositoryOf } from '../common.mts';
import type { PullPoll } from '../poll/pull-poll.mts';

// The rules on what a pull request holds, which a push can mend, and those on its reviews, checks and merge. An outdated branch is the
// merge step's (merge-pull.mts outdated), so it counts only where the host blocks.
const PARTS = {
  commits: ['signedCommits', 'linearHistory', 'commitPattern', 'pathLimits'],
  gate: ['mergeMethods', 'requiredChecks', 'approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers', 'resolvedThreads', 'branchPattern'],
} as const satisfies Record<string, BranchRuleName[]>;
export type RulePart = keyof typeof PARTS;
// The rules a host's merge state tells: a pull request it would merge meets them, so only those of the setting and of a refused merge are checked there.
const TOLD: BranchRuleName[] = ['signedCommits', 'requiredChecks', 'approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers', 'resolvedThreads'];

// What part of pr's base rules it breaks at its head, and what could not be checked. clean: the host would merge it. Rules that cannot
// be read are such a gap. A head whose commits break nothing is read once.
export function ruleCheck({ r: { repo, poll, rulesOf, ownOf }, pr }: Pick<PullPoll, 'r' | 'pr'>, part: RulePart, clean: boolean): Checked {
  const base = pr.baseRefName;
  let host: BranchRules;
  try { host = rulesOf(base); } catch (e) {
    note(poll, `${repo} ${base} rules`, `not read: ${message(e)}`, 'warn');
    host = { ...noRules(), unread: ['the branch rules'] };
  }
  const own = ownOf(base), rules = clean ? { off: [...own.off, ...TOLD], add: own.add } : own;
  const only: BranchRuleName[] = part === 'gate' && !clean ? [...PARTS.gate, 'upToDate'] : [...PARTS[part]];
  const read = () => checkPull(repositoryOf(repo), repo, pr, host, rules, undefined, only);
  if (part === 'gate') return read();
  const met = (poll.metRules ??= new Map()), key = `${repo.toLowerCase()} ${pr.headRefOid}`, asked = JSON.stringify([base, host, rules]);
  const known = met.get(key);
  if (known?.asked === asked) return { violations: [], unchecked: known.unchecked };
  const found = read();
  if (!found.violations.length) keep(met, key, { asked, unchecked: found.unchecked });
  return found;
}

// The rule each part of a host's refusal names (GitHub's words, e.g. https://github.com/cli/cli/issues/8092, and Gitea's).
const REFUSALS: [RegExp, (m: RegExpMatchArray) => RuleSet][] = [
  [/must have verified signatures/i, () => ({ signedCommits: true })],
  [/must not contain merge commits/i, () => ({ linearHistory: true })],
  [/not up to date with the base|out of date with the base|head branch is behind the base/i, () => ({ upToDate: true })],
  [/at least (\d{1,2}) approving reviews? (?:is|are) required/i, (m) => ({ approvals: Number(m[1]) })],
  [/does not have enough approvals/i, () => ({ approvals: 1 })],
  [/waiting on code owner review/i, () => ({ codeOwners: true })],
  [/approval from someone other than the last pusher/i, () => ({ lastPushApproval: true })],
  [/(?:conversation|comments) must be resolved/i, () => ({ resolvedThreads: true })],
  [/squash merges are not allowed/i, () => ({ mergeMethods: ['merge', 'rebase'] })],
  [/required status check "([^"\n]{1,200})" is /i, (m) => ({ requiredChecks: [m[1]!] })],
];
// The rules text, a host's whole answer to a merge it refused, names: none for a reason that is no rule.
export const refusedRules = (text: string): RuleSet => Object.assign({}, ...REFUSALS.flatMap(([re, rule]) => { const m = re.exec(text); return m ? [rule(m)] : []; })) as RuleSet;
