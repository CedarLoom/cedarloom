// Merging and review: whether the watcher merges, whose review counts, which paths stay the owner's and how long finished work is kept.
import { OWNER_KIND_NAMES, OWNER_KINDS, type OwnerKind } from '@cedarloom/contracts/owner-paths';
import { addedUp, bool, type Effect, entries, fields, GLOB, isObject, lastOf, type Layer, type Layers, PATH, named, pattern, ruled, type Schema, strings, valuesIn, whole } from './values.mts';

// How the watcher posts the findings of its review follow-ups: in full, or as a summary that leaves out the details of security findings.
const REVIEW_FINDINGS = ['full', 'summary'] as const;
export type ReviewFindings = (typeof REVIEW_FINDINGS)[number];
// Where opt-in decision records are written: off (default) or repo (docs/decisions/).
const DECISION_TARGETS = ['off', 'repo'] as const;
export type DecisionTarget = (typeof DECISION_TARGETS)[number];
const DAYS_KEPT = 7;
const REVIEW_BOTS = ['coderabbitai[bot]'];
const RANGE = { daysKept: [0, 365] } as const;
export type OwnerPaths = Record<OwnerKind, { allow: string[]; block: string[] }>;
export type MergeSettings = {
  merge: boolean;
  reviewSpecs: string;
  // null where no layer sets it: summary on a public repository, full on a private one.
  reviewFindings: ReviewFindings | null;
  // Opt-in decision records: target "off" (default) or "repo" (docs/decisions/).
  decisions: { target: DecisionTarget };
  sensitivePaths: string[];
  // The built-in owner-only list's allow and block paths by kind, added up over the layers (packages/contracts/src/owner-paths.mts).
  ownerPaths: OwnerPaths;
  // Path globs of the files a conflict follow-up regenerates without an agent, besides the built-in generated files.
  generated: string[];
  trustedAuthors: string[];
  // The review bots whose threads and texts the watcher's follow-ups fix: REVIEW_BOTS while no layer sets a list, an empty one too.
  reviewBots: { logins: string[] };
  daysKept: number;
  resumeOnReply: boolean;
  stacks: boolean;
};
export const DECISION_SOURCES = ['decisions.target'];
export const REVIEW_BOT_SOURCES = ['reviewBots.logins'];
export const MERGE_EFFECTS: Record<string, Effect[]> = {
  merge: ['merging'], reviewSpecs: ['merging'], reviewFindings: ['security'], sensitivePaths: ['merging'], ownerPaths: ['security', 'merging'], generated: ['merging'],
  trustedAuthors: ['security', 'merging'], reviewBots: ['merging'], resumeOnReply: ['merging'], stacks: ['merging'],
};

// What the form cannot state: a project config only adds to the block list.
export function ownerPathErrors(section: Record<string, unknown>, layer: Layer): string[] {
  const owned = section['ownerPaths'];
  if (layer !== 'project' || !isObject(owned)) return [];
  return entries(owned).filter(([, lists]) => isObject(lists) && lists['allow'] !== undefined).map(([kind]) => `ownerPaths.${kind}.allow: a project config may only add to the block list; set allow in the user or local config`);
}

export function resolveMerge({ found }: Layers): MergeSettings {
  const merges = found.flatMap(({ layer, settings }) => (typeof settings['merge'] === 'boolean' ? [{ layer, on: settings['merge'] }] : []));
  const never = (key: string) => found.some(({ settings }) => settings[key] === false);
  return {
    merge: merges.some(({ layer, on }) => on && layer !== 'project') && merges.every(({ on }) => on),
    reviewSpecs: lastOf(found, ['reviewSpecs'], ''),
    reviewFindings: lastOf<ReviewFindings | null>(found, ['reviewFindings'], null),
    decisions: { target: lastOf<DecisionTarget>(found, ['decisions', 'target'], 'off') },
    sensitivePaths: addedUp(found, ['sensitivePaths']),
    ownerPaths: Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, { allow: addedUp(found, ['ownerPaths', kind, 'allow']), block: addedUp(found, ['ownerPaths', kind, 'block']) }])) as OwnerPaths,
    generated: addedUp(found, ['generated']),
    trustedAuthors: addedUp(found, ['trustedAuthors']),
    reviewBots: { logins: valuesIn(found, ['reviewBots', 'logins']).length ? addedUp(found, ['reviewBots', 'logins']) : REVIEW_BOTS },
    daysKept: lastOf(found, ['daysKept'], DAYS_KEPT),
    resumeOnReply: !never('resumeOnReply'),
    stacks: !never('stacks'),
  };
}

// A path from the repository root as the watcher matches it, by prefix (values.mts PATH), and a list of them that adds up over the layers.
const paths = (description: string, value: string[]): Schema => ruled('must be a list of paths from the repository root, without a leading / or ./, . or .. segments or wildcards', { type: 'array', items: pattern(PATH, 'A path from the repository root.'), default: value, description });
const logins = (description: string, value: string[]): Schema => ruled('must be a list of non-empty strings', { type: 'array', items: strings, default: value, description });
const KIND_TITLES: Record<OwnerKind, string> = {
  ciPaths: 'CI files', hookPaths: 'Hooks and agent settings', gatePaths: 'Merge gate and guard', trustPaths: 'Access and config files',
  providerPaths: 'Files that decide who is trusted', supplyChainPaths: 'Update and release files',
};
export const mergeForms = (d: MergeSettings): Record<string, Schema> => ({
  merge: named('Merge pull requests', bool('true lets the watcher merge where no layer turns it off.', d.merge)),
  reviewSpecs: named('Behavior specs folder', ruled('expected a repository-relative folder', pattern(PATH, 'Folder of intended behavior specs for review.'))),
  reviewFindings: named('Detail in posted findings', { enum: [...REVIEW_FINDINGS], description: 'How the watcher posts the findings of its review follow-ups: "full", or "summary", which leaves out the details of security findings. Unset: summary on a public repository, full on a private one.' }),
  decisions: named('Decision records', fields({
    target: named('Where records go', { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' }),
  }, 'Opt-in decision records for spec steps, critical runs and issue groups.')),
  sensitivePaths: named('Paths only you merge', paths('Paths whose changes the watcher leaves to you by default, besides its built-in list; they add up over the layers.', d.sensitivePaths)),
  ownerPaths: named('Protected path lists', fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, named(KIND_TITLES[kind], fields({
    allow: named('Paths no longer held', paths(`Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.`, d.ownerPaths[kind].allow)),
    block: named('More paths to hold', paths(`Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.`, d.ownerPaths[kind].block)),
  }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row autonomy.actions.${kind} decides it.`))])), 'The allow and block lists of each kind of the built-in owner-only list.')),
  generated: named('Files tools generate', ruled('must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments', { type: 'array', items: pattern(GLOB, 'A path glob from the repository root: * and ? within a segment, ** across segments.'), default: d.generated, description: 'Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers.' })),
  trustedAuthors: named('Authors you trust', logins('Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers.', d.trustedAuthors)),
  reviewBots: named('Review bots to follow', fields({
    logins: named('Bot account names', logins('The review bots whose threads and texts the watcher\'s follow-ups fix; the lists the layers set add up in place of the default, and an empty one alone names no bot.', d.reviewBots.logins)),
  }, 'The review bots whose findings follow-ups fix.')),
  resumeOnReply: named('Resume when you reply', bool('true lets your reply to a worker\'s question resume it.', d.resumeOnReply)),
  stacks: named('Stack pull requests', bool('false keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.', d.stacks)),
  daysKept: named('Days to keep worktrees', whole(RANGE.daysKept, 'The days the watcher keeps finished worktrees and their logs.', d.daysKept)),
});
