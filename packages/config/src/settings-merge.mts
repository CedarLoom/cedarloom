// Merging and review: whether the watcher merges, whose review counts, which paths stay the owner's and how long finished work is kept.
import { OWNER_KIND_NAMES, OWNER_KINDS, type OwnerKind } from '@cedarloom/contracts/owner-paths';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { addedUp, bool, type Effect, entries, fields, GLOB, isObject, lastOf, type Layer, type Layers, PATH, pattern, ruled, type Schema, strings, whole } from './values.mts';

// How the watcher posts the findings of its review follow-ups: in full, or as a summary that leaves out the details of security findings.
const REVIEW_FINDINGS = ['full', 'summary'] as const;
export type ReviewFindings = (typeof REVIEW_FINDINGS)[number];
// Where opt-in decision records are written: off (default) or repo (docs/decisions/).
const DECISION_TARGETS = ['off', 'repo'] as const;
export type DecisionTarget = (typeof DECISION_TARGETS)[number];
const DAYS_KEPT = 7;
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
  // The review bots whose threads and texts the watcher's follow-ups fix, and whether they do at each risk class of a pull request.
  reviewBots: { logins: string[]; fix: Record<Risk, boolean> };
  daysKept: number;
  resumeOnReply: boolean;
  stacks: boolean;
};
export const DECISION_SOURCES = ['decisions.target'];
export const REVIEW_BOT_SOURCES = ['reviewBots.logins', ...RISKS.map((r) => `reviewBots.fix.${r}`)];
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
    reviewBots: {
      logins: addedUp(found, ['reviewBots', 'logins']),
      fix: Object.fromEntries(RISKS.map((r) => [r, found.every(({ settings }) => (settings['reviewBots'] as { fix?: Partial<Record<Risk, boolean>> } | undefined)?.fix?.[r] !== false)])) as Record<Risk, boolean>,
    },
    daysKept: lastOf(found, ['daysKept'], DAYS_KEPT),
    resumeOnReply: !never('resumeOnReply'),
    stacks: !never('stacks'),
  };
}

// A path from the repository root as the watcher matches it, by prefix (values.mts PATH), and a list of them that adds up over the layers.
const paths = (description: string, value: string[]): Schema => ruled('must be a list of paths from the repository root, without a leading / or ./, . or .. segments or wildcards', { type: 'array', items: pattern(PATH, 'A path from the repository root.'), default: value, description });
const logins = (description: string, value: string[]): Schema => ruled('must be a list of non-empty strings', { type: 'array', items: strings, default: value, description });
export const mergeForms = (d: MergeSettings): Record<string, Schema> => ({
  merge: bool('true lets the watcher merge where no layer turns it off.', d.merge),
  reviewSpecs: ruled('expected a repository-relative folder', pattern(PATH, 'Folder of intended behavior specs for review.')),
  reviewFindings: { enum: [...REVIEW_FINDINGS], description: 'How the watcher posts the findings of its review follow-ups: "full", or "summary", which leaves out the details of security findings. Unset: summary on a public repository, full on a private one.' },
  decisions: fields({
    target: { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' },
  }, 'Opt-in decision records for spec steps, critical runs and issue groups.'),
  sensitivePaths: paths('Paths the watcher never merges a change to, besides its built-in list; they add up over the layers.', d.sensitivePaths),
  ownerPaths: fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, fields({
    allow: paths(`Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.`, d.ownerPaths[kind].allow),
    block: paths(`Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.`, d.ownerPaths[kind].block),
  }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row actions.${kind} decides it.`)])), 'The allow and block lists of each kind of the built-in owner-only list.'),
  generated: ruled('must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments', { type: 'array', items: pattern(GLOB, 'A path glob from the repository root: * and ? within a segment, ** across segments.'), default: d.generated, description: 'Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers.' }),
  trustedAuthors: logins('Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers.', d.trustedAuthors),
  reviewBots: fields({
    logins: logins('The review bots whose threads and texts the watcher\'s follow-ups fix; they add up over the layers.', d.reviewBots.logins),
    fix: fields(Object.fromEntries(RISKS.map((r) => [r, bool(`true: follow-ups fix the review bots' findings on ${r === 'elevated' ? 'an' : 'a'} ${r} pull request; false sends them to you. Off where any layer turns it off.`, d.reviewBots.fix[r])])), 'Whether follow-ups fix the review bots\' findings, per risk class of the pull request.'),
  }, 'The review bots and the risk classes at which follow-ups fix their findings.'),
  resumeOnReply: bool('true lets your reply to a worker\'s question resume it.', d.resumeOnReply),
  stacks: bool('false keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.', d.stacks),
  daysKept: whole(RANGE.daysKept, 'The days the watcher keeps finished worktrees and their logs.', d.daysKept),
});
