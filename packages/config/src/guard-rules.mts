// The guard's rules by id, each table of a provider in guard-rules/: the config loader knows them here, as it imports no forge. What a rule
// says stands beside its judge (RuleText).
import type { Guarded } from './action-rows.mts';
import type { Layer as ConfigLayer } from './values.mts';
import { azure } from './guard-rules/azure.mts';
import { cedarloom } from './guard-rules/cedarloom.mts';
import { general } from './guard-rules/general.mts';
import { git } from './guard-rules/git.mts';
import { gitea } from './guard-rules/gitea.mts';
import { github } from './guard-rules/github.mts';
import { gitlab } from './guard-rules/gitlab.mts';
import { jira } from './guard-rules/jira.mts';
import { linear } from './guard-rules/linear.mts';

export const PROVIDER_RULES = { general, git, cedarloom, github, gitlab, gitea, azure, jira, linear };
export type RuleProvider = keyof typeof PROVIDER_RULES;
export type RuleId = { [P in RuleProvider]: keyof (typeof PROVIDER_RULES)[P] }[RuleProvider];
// kind: what the rule reads, a pattern of the call, a check in code or both. action: the row of the actions setting that passes it; a rule
// without one stays refused at every level. locked: no setting may ever switch it off or change it. answer: what the guard does with a match
// while no setting says so; refuse without it.
export type Rule = { kind: 'pattern' | 'check' | 'both'; action?: Guarded | 'ready'; locked?: true; answer?: 'allow' };
export const RULES: Record<RuleId, Rule> = { ...general, ...git, ...cedarloom, ...github, ...gitlab, ...gitea, ...azure, ...jira, ...linear };
// The row of the actions setting that passes a rule for a session, but ready, whose answer hangs on the issue.
export const passedBy = (id: RuleId): Guarded | undefined => { const { action } = RULES[id]; return action === 'ready' ? undefined : action; };

// What guard.rules sets of each rule, each field with the layer that decides it (settings-guard.mts resolveGuard): one of the config, or lock, the
// locked settings (guard-lock.mts).
type Layer = ConfigLayer | 'lock';
export const RULE_ACTIONS = ['refuse', 'ask', 'allow'] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];
/** What the guard does with a match of a rule as it ships. */
export const shippedAnswer = (id: RuleId): RuleAction => RULES[id].answer ?? 'refuse';
type RuleFields = { enabled?: boolean; action?: RuleAction; reason?: string; layers: { enabled?: Layer; action?: Layer; reason?: Layer } };
export type GuardRules = Partial<Record<RuleId, RuleFields>>;
// What holds of a rule, the one reading of its entry. answer: off, or what the guard does with a call the rule matches; layer: what decides that;
// reason: the owner's own, null where the rule's holds. A locked rule reads no entry.
export type RuleHolds = { answer: RuleAction | 'off'; layer: Layer; reason: string | null };
export function ruleHolds(rules: GuardRules, id: RuleId): RuleHolds {
  const { enabled, action = shippedAnswer(id), reason, layers }: RuleFields = (RULES[id].locked ? undefined : rules[id]) ?? { layers: {} };
  const off = enabled === false;
  return { answer: off ? 'off' : action, layer: (off ? layers.enabled : layers.action ?? layers.enabled) ?? 'default', reason: reason ?? null };
}

// A rule of the owner's or a repository's own (guard.rules.custom-<name>), as one section of the config gives it whole. match: it holds for a call that
// fits one entry, in every field the entry names (packages/guard/src/own-rules.mts). origin: the layer that gives it, which tells two rules of one
// id apart, as both hold; layer: the last one that made it stricter. The words of a rule are the repository's own where it is project, else the owner's.
export type OwnId = `custom-${string}`;
export const isOwn = (id: string): id is OwnId => id.startsWith('custom-');
export type OwnMatch = { command?: string; option?: string; path?: string };
// A shell command, or a file a session writes.
export type OwnExample = string | { path: string };
export type OwnText = { description: string; reason: string; match: OwnMatch[]; examples: { refused: OwnExample[]; passes: OwnExample[] } };
export type OwnRule = OwnText & { id: OwnId; enabled: boolean; action: 'refuse' | 'ask'; origin: Layer; layer: Layer };

// What guard.tools says of an MCP tool: the inputs that hold its command, that command's folder and the files it writes, or reads, where it changes
// nothing. tool: its name or <server>/<name>; layer: the one that gives the entry.
export type ToolInputs = { command?: string[]; folder?: string[]; path?: string[]; reads?: boolean };
export type GuardTool = ToolInputs & { tool: string; layer: Layer };

// What a rule says. description: what the guard refused, as its refusal names it. reason: what a session does instead. match: what the rule
// matches, in words. logs: what a call it reads and passes leaves in the watcher log.
// examples: calls it refuses and the nearest ordinary ones it lets pass, with the default config and what when names.
export type RuleText = { description: string; reason: string; match: string; logs?: string; examples: { refused: RuleExample[]; passes: RuleExample[]; when?: string } };
// A shell command, a file tool's write of text to the file at path, or an MCP tool with its input.
export type RuleExample = string | { path: string; text: string } | { tool: string; input: Record<string, unknown> };
export type RuleTexts<P extends RuleProvider> = Record<keyof (typeof PROVIDER_RULES)[P], RuleText>;
const OWNER_DOES = 'The owner does this themselves.';
// The parts of a text that the rules of several providers share.
export const SHARED = {
  merge: { description: 'a merge outside the merge path', reason: OWNER_DOES },
  release: { description: 'a release', reason: 'Ask the owner: they release or tag themselves, or set autonomy.actions.release to notify or allow in the user config.' },
  dispatch: { description: 'a workflow or pipeline run', reason: 'Ask the owner: they start the run themselves, list the workflow in dispatchWorkflows, or set autonomy.actions.dispatch to notify or allow in the user config.' },
  ownerLabel: { description: "a change that sets an owner's label", reason: "Only the owner sets the removalOk, planAccepted, uncapped and hooksOk labels of the CedarLoom config and the labels of its model, effort and vendor prefixes, and lowers a task's risk class: a session may add a risk label, of which the highest counts, and remove none. A new issue's labels go in `gh issue create --label` or `-f 'labels[]=<name>'` fields: a body from `--input` or a labels field from a file may hide one, so it is refused too." },
  ready: { description: 'an addition of the ready label, which starts work on an issue', reason: "Ask the owner: they add the ready label, or set upTo of autonomy.actions.ready in the user config to the issue's risk class or a higher one (its highest risk label, critical without one), its lists taking its repository and its labels; a new issue counts as critical." },
  ownerDoes: OWNER_DOES,
};
