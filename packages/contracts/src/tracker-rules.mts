// The branch rules an owner's config sets beside a host's (docs/watcher/config.md#branchrules): their names, how two sets of them join,
// and a rule's pattern as the checks run it. Which rulesets of a host cover a branch or tag. And the rules cedarloom setup offers to set.
import { type BranchRules, noRules, type RepositorySetting, type Ruleset } from './tracker.mts';

// A rule or setting a repository lacks, which cedarloom setup offers to set: of its default branch, of its release tags, or a setting.
export type HostRule = 'pull' | 'approval' | 'checks' | 'reviewers' | 'force' | 'deletion' | 'tagUpdate' | 'tagDeletion' | 'tagCreation' | RepositorySetting;
// Where the rule is to hold: the default branch, the newest release's tag, and for checks the check to require, with the app that reports it.
export type RuleTarget = { branch: string; tag: string | null; check?: { name: string; app: number | null } };
// The one request to the host that sets a rule, shown to the owner as it is and sent as it is; or a request for each check the owner may
// pick from, by its name, where the host lists them itself; or why CedarLoom does not offer it.
export type RuleChange = { method: 'POST' | 'PUT' | 'PATCH'; path: string; body: Record<string, unknown> };
export type RuleOffer = { change: RuleChange } | { pick: { check: string; change: RuleChange }[] } | { why: string };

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
  const kept = { ...host, ...Object.fromEntries(own.off.map((name) => [name, none[name]])) };
  return { ...kept, ...joined(kept, own.add), ...(own.off.includes('requiredChecks') ? { bound: [] } : {}) };
}
// own with the rules a host's refusals named (learned), but for those own turns off: they only add checks.
export const withLearned = (own: OwnBranchRules, learned: RuleSet): OwnBranchRules => ({ off: own.off, add: joined(own.add, Object.fromEntries(Object.entries(learned).filter(([name]) => !own.off.includes(name as BranchRuleName)))) });

// A regex rule's pattern as JavaScript runs it, null for one it cannot run as the host does. GitHub's are RE2 (https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-organization-settings/creating-rulesets-for-repositories-in-your-organization#using-regular-expressions-for-commit-metadata,
// https://github.com/google/re2/wiki/Syntax): flags open the pattern there, any punctuation may be escaped, \s is the five ASCII spaces, and
// a line ends at \n alone, so each such part is written out. The u flag refuses what JavaScript would else read as other text (\A, \pL).
const SPACES = '\\t\\n\\f\\r\\x20';
export function rulePattern(pattern: string): RegExp | null {
  const flags = /^\(\?([ims]+)\)/.exec(pattern)?.[1] ?? '';
  const body = pattern.slice(flags ? flags.length + 3 : 0);
  // Flags for a part of the pattern would change the parts written out below.
  if (/\(\?[a-zA-Z-]+:/.test(body)) return null;
  // open: where the set the text is in began, -1 outside one.
  let open = -1, differs = false;
  const source = body.replace(/\\[^]|[^]/g, (t, at: number) => {
    if (/^\\[!-/:-@[-`{-~]$/.test(t)) return `\\x${t.charCodeAt(1).toString(16)}`;
    if (open >= 0) {
      if (t === ']') {
        // RE2 reads a ] that opens a set as itself, JavaScript as the end of an empty set.
        if (at === open + 1 || (at === open + 2 && body[open + 1] === '^')) differs = true;
        open = -1;
      }
      if (t !== '\\s' && t !== '\\S') return t;
      // A set cannot hold the complement, and a - beside the spaces would make a range of them.
      if (t === '\\S' || body[at - 1] === '-' || body[at + 2] === '-') differs = true;
      return SPACES;
    }
    switch (t) {
      case '[': open = at; return t;
      case '\\s': return `[${SPACES}]`;
      case '\\S': return `[^${SPACES}]`;
      case '.': return flags.includes('s') ? '[^]' : '[^\\n]';
      case '^': return flags.includes('m') ? '(?<![^\\n])' : t;
      case '$': return flags.includes('m') ? '(?![^\\n])' : t;
      default: return t;
    }
  });
  if (differs) return null;
  try { return new RegExp(source, flags.includes('i') ? 'iu' : 'u'); } catch { return null; }
}

// What a host's read leaves unread of a branch it does not have yet: an answer that no longer holds once the branch is there.
export const NO_BRANCH_YET = 'classic branch protection of a branch the host does not have yet';
// GitHub's answer to a read of the rules of a private repository on a plan that has none.
export const PLAN_WITHOUT_RULES = /Upgrade to GitHub .*\(HTTP 403\)/;

// A ruleset ref pattern as a test: ~ALL, ~DEFAULT_BRANCH, else Ruby's File.fnmatch with FNM_PATHNAME on the full ref, as GitHub's
// ruleset docs say: no wildcard or [set] matches /, **/ at the start of a folder is zero or more folders, any other ** is *.
// [!set] and [^set] complement the set as in fnmatch. Git ref names hold no [, ?, * or \, so these are never literal in a ref.
function refMatcher(pattern: string, defaultBranch: string): (ref: string) => boolean {
  if (pattern === '~ALL') return () => true;
  if (pattern === '~DEFAULT_BRANCH') return (ref) => ref === `refs/heads/${defaultBranch}`;
  // Folders repeated without end would try each split of them.
  const once = pattern.replace(/(^|\/)(?:\*\*\/)+/g, '$1**/');
  const source = once.replace(/\*\*\/|\*+|\?|\[[^[\]]*\]|[^]/g, (t, at: number) => {
    if (t === '**/') return at === 0 || once[at - 1] === '/' ? '(?:[^/]*/)*' : '[^/]*/';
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
// What no active GitHub ruleset of repo blocks, a line each: deleting or moving tag, its newest release's (none where nothing releases),
// and force pushes to or deletion of the branch stable, where it exists. cedarloom setup and doctor both print these lines.
export function refWarnings({ repo, defaultBranch, rulesets, stable, tag }: { repo: string; defaultBranch: string; rulesets: Ruleset[]; stable: boolean; tag?: string | undefined }): { tag?: string; stable?: string } {
  const lacks = (target: 'branch' | 'tag', ref: string, rules: string[]) => { const types = rulesCovering(rulesets, defaultBranch, target, ref); return !rules.every((rule) => types.has(rule)); };
  return {
    ...(tag !== undefined && lacks('tag', `refs/tags/${tag}`, ['deletion', 'update']) ? { tag: `No active ruleset of ${repo} blocks deleting and moving the release tag ${tag}: add a tag ruleset with "Restrict deletions" and "Restrict updates".` } : {}),
    ...(stable && lacks('branch', 'refs/heads/stable', ['deletion', 'non_fast_forward']) ? { stable: `No active ruleset of ${repo} blocks force pushes to and deletion of the branch stable: add a branch ruleset with "Restrict deletions" and "Block force pushes".` } : {}),
  };
}
// A change's path below the provider's API is that of repo itself or below it, so a yes for one repository never writes to another.
export function ownPath(change: RuleChange, root: string): string {
  if (!(change.path === root || change.path.startsWith(`${root}/`)) || /[\0\r\n?#]|(?:^|\/)\.\.?(?:\/|$)/.test(change.path)) throw new Error(`refused: ${change.path} is not a path of ${root}`);
  return change.path;
}
// The pattern of the release tags like tag, each number in it as *: v1.2.3 gives v*.*.*, which leaves a moving tag such as v1 free. null
// for a tag without a number, which names no pattern.
export const tagPattern = (tag: string): string | null => (/\d/.test(tag) ? tag.replace(/\d+/g, '*') : null);
