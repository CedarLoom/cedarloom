// The branch rules an owner's config sets beside a host's (docs/watcher/config.md#branchrules): their names, how two sets of them join,
// and a rule's pattern as the checks run it. And which rulesets of a host cover a branch or tag.
import { type BranchRules, noRules, type Ruleset } from './tracker.mts';

// The rules a check reads, by their field of BranchRules.
export const BRANCH_RULE_NAMES = ['signedCommits', 'linearHistory', 'mergeMethods', 'requiredChecks', 'upToDate', 'approvals', 'codeOwners', 'lastPushApproval', 'resolvedThreads', 'requiredReviewers', 'commitPattern', 'branchPattern', 'pathLimits'] as const;
export type BranchRuleName = (typeof BRANCH_RULE_NAMES)[number];
export type RuleSet = Partial<Pick<BranchRules, BranchRuleName>>;
export type NamePattern = BranchRules['commitPattern'][number];
// off: the rules whose host rule counts for nothing here; add: the rules checked beside the host's.
export type OwnBranchRules = { off: BranchRuleName[]; add: RuleSet };

const either = (a: boolean, b: boolean) => a || b;
const least = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));
const union = <T,>(a: T[], b: T[]): T[] => [...new Map([...a, ...b].map((item) => [JSON.stringify(item), item])).values()];
const JOIN: { [K in BranchRuleName]: (a: BranchRules[K], b: BranchRules[K]) => BranchRules[K] } = {
  signedCommits: either, linearHistory: either, upToDate: either, codeOwners: either, lastPushApproval: either, resolvedThreads: either,
  mergeMethods: (a, b) => (a === null ? b : b === null ? a : a.filter((m) => b.includes(m))),
  approvals: Math.max,
  requiredChecks: union, requiredReviewers: union, commitPattern: union, branchPattern: union,
  pathLimits: (a, b) => ({ paths: union(a.paths, b.paths), extensions: union(a.extensions, b.extensions), maxPathLength: least(a.maxPathLength, b.maxPathLength), maxFileSize: least(a.maxFileSize, b.maxFileSize) }),
};
const joinedAt = <K extends BranchRuleName>(name: K, a: RuleSet, b: RuleSet): RuleSet => {
  const x = a[name] as BranchRules[K] | undefined, y = b[name] as BranchRules[K] | undefined;
  return x === undefined && y === undefined ? {} : { [name]: x === undefined ? y : y === undefined ? x : JOIN[name](x, y) };
};
// The rules of a and b, each as strict as the stricter of the two.
export const joined = (a: RuleSet, b: RuleSet): RuleSet => Object.assign({}, ...BRANCH_RULE_NAMES.map((name) => joinedAt(name, a, b))) as RuleSet;
// The rules in force on a branch: the host's without those own turns off, with those own adds.
export function inForce(host: BranchRules, own: OwnBranchRules): BranchRules {
  const none = noRules();
  const kept = { ...host, ...Object.fromEntries(own.off.map((name) => [name, none[name]])) } as BranchRules;
  return { ...kept, ...joined(kept, own.add), ...(own.off.includes('requiredChecks') ? { bound: [] } : {}) };
}

// A regex rule's pattern as JavaScript runs it, null for one it cannot run as the host does. GitHub's are RE2 (https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-organization-settings/creating-rulesets-for-repositories-in-your-organization#using-regular-expressions-for-commit-metadata):
// flags open the pattern there, and any punctuation may be escaped. The u flag refuses what JavaScript would else read as other text (\A, \pL).
export function rulePattern(pattern: string): RegExp | null {
  const flags = /^\(\?([ims]+)\)/.exec(pattern);
  const body = pattern.slice(flags?.[0].length ?? 0).replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => `\\x${c.charCodeAt(0).toString(16)}`);
  try { return new RegExp(body, [...new Set(`${flags?.[1] ?? ''}u`)].join('')); } catch { return null; }
}

// A ruleset ref pattern as a test: ~ALL, ~DEFAULT_BRANCH, else Ruby's File.fnmatch with FNM_PATHNAME on the full ref, as GitHub's
// ruleset docs say: no wildcard or [set] matches /, **/ at the start of a folder is zero or more folders, any other ** is *.
// [!set] and [^set] complement the set as in fnmatch. Git ref names hold no [, ?, * or \, so these are never literal in a ref.
function refMatcher(pattern: string, defaultBranch: string): (ref: string) => boolean {
  if (pattern === '~ALL') return () => true;
  if (pattern === '~DEFAULT_BRANCH') return (ref) => ref === `refs/heads/${defaultBranch}`;
  const source = pattern.replace(/\*\*\/|\*+|\?|\[[^[\]]*\]|[^]/g, (t, at: number) => {
    if (t === '**/') return at === 0 || pattern[at - 1] === '/' ? '(?:[^/]*/)*' : '[^/]*/';
    if (t[0] === '*') return '[^/]*';
    if (t === '?') return '[^/]';
    if (t.length > 1) return `(?!/)[${t.slice(1, -1).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
    return t.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  });
  let re: RegExp;
  try {
    re = new RegExp(`^${source}$`);
  } catch {
    return () => false; // a set such as [z-a], which fnmatch matches nothing with
  }
  return (ref) => re.test(ref);
}
// The rule types of the active rulesets of target that cover ref and that the login can neither always bypass nor is exempt from; an
// exclude pattern wins over an include one.
export function rulesCovering(rulesets: Ruleset[], defaultBranch: string, target: 'branch' | 'tag', ref: string): Set<string> {
  const covers = (patterns: string[]) => patterns.some((p) => refMatcher(p, defaultBranch)(ref));
  return new Set(rulesets.filter((r) => r.active && !r.bypassed && r.target === target && covers(r.include) && !covers(r.exclude)).flatMap((r) => r.rules));
}
