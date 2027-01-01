// The owner's own word on the host's branch rules: each rule's check turned off, or a rule checked beside what the host has.
import { noRules } from '@cedarloom/contracts/tracker';
import { BRANCH_RULE_NAMES, type BranchRuleName, joined, type NamePattern, type OwnBranchRules, rulePattern, type RuleSet } from '@cedarloom/contracts/tracker-rules';
import { bool, type Effect, entries, fields, type Found, type Layer, type Layers, named, ruled, type Schema, strings, whole } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

export type BranchRuleSettings = { branchRules: OwnBranchRules };
export const BRANCH_RULE_EFFECTS: Record<string, Effect[]> = { branchRules: ['merging'] };
export const BRANCH_RULE_SOURCES = BRANCH_RULE_NAMES.map((name) => `branchRules.${name}`);

const OPERATORS = ['starts_with', 'ends_with', 'contains', 'regex'] as const;
const METHODS = ['merge', 'squash', 'rebase'] as const;
const RANGE = { approvals: [1, 10], maxPathLength: [1, 32_767], maxFileSize: [1, 1024 ** 4] } as const;

// What the form cannot state: a project config turns no rule off, a regex pattern is one the check can run, and the merge methods hold
// CedarLoom's own.
export function branchRuleErrors(value: unknown, prefix: string, layer: Layer): string[] {
  if (!isObject(value)) return [];
  const patterns = (['commitPattern', 'branchPattern'] as const).flatMap((name) => (Array.isArray(value[name]) ? value[name] as unknown[] : []).flatMap((p, i) => (
    isObject(p) && p['operator'] === 'regex' && typeof p['pattern'] === 'string' && !rulePattern(p['pattern']) ? [`${prefix}branchRules.${name}[${i}].pattern: no regular expression the check can run`] : [])));
  const methods = value['mergeMethods'];
  const unmergeable = Array.isArray(methods) && !methods.includes('squash') ? [`${prefix}branchRules.mergeMethods: CedarLoom merges by squash only, so a list without squash holds every merge: add squash, or remove branchRules.mergeMethods`] : [];
  return [...(layer === 'project' ? entries(value).filter(([, v]) => v === false).map(([name]) => `branchRules.${name}: a project config may only add to the rules; turn one off in the user or local config`) : []), ...patterns, ...unmergeable];
}

// A layer's value of a rule in the form BranchRules has.
function ruleOf(name: BranchRuleName, value: unknown): RuleSet {
  if (name === 'commitPattern' || name === 'branchPattern') return { [name]: (value as Partial<NamePattern>[]).map((p) => ({ operator: p.operator, pattern: p.pattern, negate: p.negate === true })) };
  if (name === 'pathLimits') return { pathLimits: { ...noRules().pathLimits, ...Object.fromEntries(entries(value as Record<string, unknown>)) } };
  return { [name]: value };
}
const valueIn = (layer: Found | undefined, name: BranchRuleName) => (layer?.settings['branchRules'] as Record<string, unknown> | undefined)?.[name];
// Of the owner's layers the last that sets a rule wins; a project config's rules are added to theirs.
export function resolveBranchRules({ owners, repoFile }: Layers): BranchRuleSettings {
  const own = BRANCH_RULE_NAMES.map((name) => [name, owners.map((layer) => valueIn(layer, name)).findLast((v) => v !== undefined)] as const);
  const added = own.flatMap(([name, value]) => (value === undefined || value === false ? [] : [ruleOf(name, value)]));
  const project = BRANCH_RULE_NAMES.flatMap((name) => { const value = valueIn(repoFile, name); return value === undefined ? [] : [ruleOf(name, value)]; });
  return { branchRules: { off: own.flatMap(([name, value]) => (value === false ? [name] : [])), add: [...added, ...project].reduce(joined, {}) } };
}

const orOff = (rule: string, form: Schema, description: string): Schema => ruled(`must be false or ${rule}`, { anyOf: [{ enum: [false] }, form], description });
const offOnly = (description: string): Schema => ruled('must be false', { enum: [false], description });
const list = (items: Schema): Schema => ({ type: 'array', minItems: 1, items });
const patterns = list({ type: 'object', additionalProperties: false, required: ['operator', 'pattern'], properties: { operator: { enum: [...OPERATORS] }, pattern: strings, negate: { type: 'boolean' } } });
const PATTERNS = 'a non-empty list of { "operator", "pattern", "negate" }, the operator starts_with, ends_with, contains or regex';
export const branchRuleForms = (): Record<string, Schema> => ({
  branchRules: named('Branch rule checks', fields({
    signedCommits: named('Require signed commits', bool('Each commit needs a verified signature. Its worker re-signs.')),
    linearHistory: named('Forbid merge commits', bool('No merge commit lands on the branch.')),
    mergeMethods: named('Allowed merge methods', orOff('a non-empty list of merge, squash and rebase', list({ enum: [...METHODS] }), 'The merge methods allowed, squash among them, as CedarLoom merges by squash only.')),
    requiredChecks: named('Required green checks', orOff('a non-empty list of check names', list(strings), 'Checks that must be green, by name.')),
    upToDate: named('Require up-to-date branch', bool('The head must hold the tip of the branch it merges into.')),
    approvals: named('Required approvals', orOff(`a whole number from ${RANGE.approvals[0]} to ${RANGE.approvals[1]}`, whole(RANGE.approvals, 'The approvals.'), 'The approving reviews a pull request needs.')),
    codeOwners: named('Code owner review', offOnly('Off: a missing code owner review is not named.')),
    lastPushApproval: named('Approval after last push', offOnly('Off: a missing approval after the last push is not named.')),
    resolvedThreads: named('Require resolved review threads', bool('Every review thread must be resolved.')),
    requiredReviewers: named('Required team reviews', offOnly('Off: a missing review of a team the host requires by path is not named.')),
    commitPattern: named('Commit message pattern', orOff(PATTERNS, patterns, 'What each commit message must match, or with negate must not. A regex is RE2, as GitHub reads it.')),
    branchPattern: named('Branch name pattern', orOff(PATTERNS, patterns, 'What the name of a pushed branch must match, or with negate must not.')),
    pathLimits: named('File and path limits', orOff('an object of paths, extensions, maxPathLength and maxFileSize', { type: 'object', additionalProperties: false, minProperties: 1, properties: { paths: list(strings), extensions: list(strings), maxPathLength: whole(RANGE.maxPathLength, 'Characters.'), maxFileSize: whole(RANGE.maxFileSize, 'Bytes.') } }, 'Path globs and extensions no commit may change, the longest path in characters and the largest file in bytes.')),
  }, 'The checks of the host\'s branch rules. Unset, a rule is checked where the host has it; off turns its check off; any other value is checked beside the host\'s, and the stricter of the two holds. A project config only adds.')),
});
