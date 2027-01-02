// Actions and answers: what CedarLoom does without the owner (autonomy: its level, own levels and actions).
import { globMatcher } from '@cedarloom/shared/glob';
import { actionsOf, autonomyOf, entriesIn, entryOf, ownerOf } from '@cedarloom/shared/order';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Answer, ANSWERS, AUTONOMY, type Autonomy, PROJECT_LEVELS, rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Action, ACTION_TITLES, ACTIONS, type ActionScope, type Answers, BUILT_IN, type Context, contextsOf, everywhere, GUARDED, type Guarded, isLevelName, levelOf, type Match, MATCH_FIELDS, mergedRow, type Overrides, ownLevels, presetRow, READ_AT, risksOf, rowOver, SCOPED, type Scoped, scopeOf, type Setting, settingOf, stricter } from './action-rows.mts';
import { type Start, STARTS } from './gates.mts';
import { isPerClassRow, projectRowRefusal } from './per-class.mts';
import { type Effect, entries, fields, inCode, type Layer, type Layers, named, oneOf, Refused, type Schema, shown, type Sources, unknownKeys } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// A thing of a multi-field action by field: a value or several (an issue's labels), null where the call names the field and the guard
// cannot read it, absent where the thing has no such field. repo, label and provider match case-blind, as GitHub reads the first two.
export type Thing = Record<string, string | string[] | null>;
const CASE_BLIND = ['repo', 'label', 'provider'];
const hit = (field: string, glob: string, value: string) => (CASE_BLIND.includes(field) ? globMatcher(glob.toLowerCase())(value.toLowerCase()) : globMatcher(glob)(value));
// Whether an entry matches a thing: each field it names is there, and one of its values matches the glob; an unread field (null)
// matches where unread is set, which a block entry counts so that it refuses what it may match.
const matches = (entry: Match, thing: Thing, unread: boolean) => Object.entries(entry).every(([field, glob]) => {
  const value = thing[field];
  return value === undefined ? false : value === null ? unread : [value].flat().some((v) => hit(field, glob, v));
});
// Whether value, a thing of a scoped action, is in scope: no block glob matches it and each allow list has a glob that does. A thing
// the caller cannot name (undefined) is in scope only where no list is set. A dotted config key (nested) is also matched by each key
// above it, as a write of models sets models.build too, and is blocked where a block glob may match a key below it, which the write
// sets whole: by the glob's text up to its first wildcard.
// A thing of several fields (Thing) is in scope where no block entry matches it, an unread field counted a match, and each allow list has an entry that does.
export function inScope(scope: ActionScope, value: string | Thing | undefined, nested = false): boolean {
  if (value === undefined) return !scope.allow.length && !scope.block.length;
  if (typeof value === 'object') return !scope.block.some((e) => matches(e, value, true)) && scope.allow.every((list) => list.some((e) => matches(e, value, false)));
  const glob = (e: Match) => Object.values(e)[0]!;
  const parts = value.split('.');
  const keys = nested ? parts.map((_, i) => parts.slice(0, i + 1).join('.')) : [value];
  const hits = (e: Match) => keys.some((k) => globMatcher(glob(e))(k));
  const below = (e: Match) => {
    const g = glob(e);
    const head = g.split(/[*?]/)[0]!;
    return nested && (head.startsWith(`${value}.`) || (head !== g && `${value}.`.startsWith(head)));
  };
  return !scope.block.some((e) => hits(e) || below(e)) && scope.allow.every((list) => list.some(hits));
}
// Whether no context of the user config doc asks for action at critical: the guard cannot tell which repository a call reaches.
const passesIn = (doc: Record<string, unknown>, action: Guarded | 'ready') => ([level, layers]: Context) =>
  mergedRow(level, settingOf(doc).levels ?? {}, layers.map(([, l]) => l), action).critical !== 'ask';
const passesEverywhere = (doc: Record<string, unknown>, action: Guarded | 'ready') => contextsOf(doc).every(passesIn(doc, action));
const ALLOW_ROW = rowOver(presetRow('full'), 'allow');
// The answers of level, each action's row merged with each layer of overrides (mergedRow). tighten, the project config's level and actions,
// only moves a class toward ask.
function answersOf(level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], tighten: Setting = {}): Answers {
  return Object.fromEntries(ACTIONS.map((a) => {
    const row = mergedRow(level, levels, overrides, a);
    const floor = tighten.level === undefined ? ALLOW_ROW : presetRow(tighten.level as Autonomy);
    const own = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    return [a, Object.fromEntries(RISKS.map((r) => [r, stricter(stricter(row[r], floor[r]), own[r])]))];
  })) as Answers;
}
// Every action asks at every class: the answers of a repository whose config cannot be read.
export const ASKS_ALL: Answers = answersOf('none', {}, []);
// What CedarLoom does for action at risk: at the class a check judges, its task's where that is higher.
export const answerAt = (answers: Answers, action: Action, risk: Risk): Answer => answers[action][risk];
// The level under which a default of action at risk is taken in place of the owner, its row's; null where the row asks there.
export type Taking = Exclude<Autonomy, 'none'>;
export const takenAt = (answers: Answers, action: Action, risk: Risk): Taking | null => (answerAt(answers, action, risk) === 'ask' ? null : levelOf(answers[action]) as Taking);

// The shape of an entry of action a as an error names it.
const shapeOf = (a: Scoped) => `{ ${MATCH_FIELDS[a].map((f) => `"${f}": "<glob>"`).join(', ')} }${MATCH_FIELDS[a].length > 1 ? ' of one or more of these fields' : ''}`;
// The errors of a list of action a at path: objects of one or more of its match fields, each a glob.
// A workflow glob is lower case, as the guard reads only lower-case workflow file names, and a plan kind's, as the kinds are. A release entry of a tag names no other field: a
// tag has no pull request field, so such an entry would match nothing.
const listErrors = (value: unknown, path: string, a: Scoped): string[] => (Array.isArray(value) && value.every((e) => isObject(e) && Object.keys(e).length > 0 && Object.entries(e).every(([field, glob]) => (MATCH_FIELDS[a] as readonly string[]).includes(field) && typeof glob === 'string' && glob !== '' && ((a !== 'dispatch' && a !== 'plans') || glob === glob.toLowerCase())) && (a !== 'release' || !('tag' in e) || Object.keys(e).length === 1))
  ? [] : [`${path}: must be a list of objects ${shapeOf(a)}${a === 'dispatch' || a === 'plans' ? ', each glob in lower case' : ''}${a === 'release' ? ', an entry of tag naming no other field' : ''}`]);
// The error of the row of action a at path that answers per class though its checks read the class at alone, with the line that keeps what it
// decided: the answer at that class and the lists. A project config only tightens, each class at least as far as the one below it, so there the highest class it sets up to that one counts.
function perClassError(row: Record<string, unknown>, path: string, a: string, at: Risk, project: boolean): string {
  const read = project ? RISKS.slice(0, RISKS.indexOf(at) + 1) : [at];
  const answer = ['answer', ...read.toReversed()].map((k) => row[k]).find((v) => ANSWERS.some((one) => one === v));
  const lists = Object.fromEntries((project ? ['block'] : ['allow', 'block']).filter((l) => row[l] !== undefined).map((l) => [l, row[l]]));
  const line = Object.keys(lists).length ? { ...(answer === undefined ? {} : { answer }), ...lists } : answer;
  const instead = line === undefined ? `leave "${a}" out, as the answers here were never read, or write "${a}": "<${ANSWERS.join(' | ')}>"` : `write "${a}": ${shown(JSON.stringify(line))}`;
  return `${path}: takes one answer, not one per risk class, as it is always judged at ${at}; ${instead}`;
}
// The errors of action a's row at path: one answer, alone or as answer beside the allow and block lists of a scoped action (MATCH_FIELDS). An
// action read at several classes takes ask in its place, or upTo, one of them (risksOf), with answer beside it. A project config (project)
// sets block lists only. A row of the user config that answers per class passes here: userErrors refuses it (rowRefusals).
function rowErrors(value: unknown, path: string, a: string, project = false): string[] {
  const scoped = (SCOPED as string[]).includes(a) ? a as Scoped : null, at = READ_AT[a as Action];
  if (at && isObject(value) && RISKS.some((r) => value[r] !== undefined)) return [perClassError(value, path, a, at, project)];
  if (!at && isPerClassRow(value)) {
    const wrong = isObject(value) ? [...unknownKeys(value, path, [...RISKS, ...(scoped ? ['allow', 'block'] : [])]), ...RISKS.flatMap((r) => oneOf(value[r], ANSWERS, `${path}.${r}`))] : [];
    return wrong.length ? wrong : project ? [projectRowRefusal(path, a as Action, value)] : [];
  }
  if (!at && !isObject(value)) return value === 'ask' ? [] : [`${path}: must be "ask" or an object with upTo, one of ${risksOf(a as Action).join(', ')}`];
  if (typeof value === 'string' || (at && !scoped)) return oneOf(value, ANSWERS, path);
  const keys = at ? ['answer'] : ['upTo', 'answer'];
  const bad = unknownKeys(value, path, [...keys, ...(scoped ? ['allow', 'block'] : [])]);
  if (bad.length || !isObject(value)) return bad;
  const { upTo, answer } = value;
  // Lists or comments alone, or beside ask, name no class.
  const isUpTo = !at && !(upTo === undefined && (answer === undefined || answer === 'ask'));
  const answers = [...(isUpTo ? oneOf(upTo ?? null, risksOf(a as Action), `${path}.upTo`) : []), ...oneOf(answer, isUpTo ? ANSWERS.filter((one) => one !== 'ask') : ANSWERS, `${path}.answer`)];
  const lists = scoped ? (['allow', 'block'] as const).flatMap((l) => (value[l] === undefined ? [] : listErrors(value[l], `${path}.${l}`, scoped))) : [];
  return [...answers, ...lists, ...(project && value['allow'] !== undefined ? [`${path}.allow: a project config may only add to the block list; set allow in the user config`] : [])];
}
// The errors of an actions object at path: its keys ACTIONS, each a row; project: the project config's.
const actionsErrors = (value: unknown, path: string, project = false): string[] => {
  if (value === undefined) return [];
  const bad = unknownKeys(value, path, [...ACTIONS]);
  return bad.length || !isObject(value) ? bad : entries(value).flatMap(([a, row]) => rowErrors(row, `${path}.${a}`, a, project));
};
// The errors of the user config's own levels at path: each a name no built-in level holds, with an actions object.
const levelsErrors = (value: unknown, path: string): string[] => {
  if (value === undefined) return [];
  if (!isObject(value)) return [`${path}: must be an object of level names to their actions`];
  return entries(value).flatMap(([name, table]) => (!isLevelName(name) ? [`${path}[${JSON.stringify(shown(name))}]: must be a name of letters, digits and - that starts with a lowercase letter and is not ${BUILT_IN.join(', ')}`] : actionsErrors(table, `${path}.${name}`)));
};

// The errors of a level at path, one of list. A project config sets no full.
const levelErrors = (value: unknown, list: readonly string[], path: string, project: boolean): string[] =>
  (project && value === 'full' ? [`${path}: "full" is set only in the user config`] : oneOf(value, list, path));
// The errors of an autonomy setting at path, in the user config, an owners or repos entry of it (own: its own levels' names) or a project config, which
// sets no full, names no own level, holds none and adds to block lists alone; ignored takes the project config's unknown keys.
export function autonomyErrors(value: unknown, path: string, layer: 'user' | 'entry' | 'project', own: string[], ignored?: string[]): string[] {
  if (value === undefined) return [];
  const bad = unknownKeys(value, path, ['level', 'approvePlans', 'actions', ...(layer === 'entry' ? [] : ['levels'])], ignored);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be an object`];
  const project = layer === 'project';
  return [
    ...levelErrors(value['level'], project ? PROJECT_LEVELS : [...AUTONOMY, ...own], `${path}.level`, project),
    ...oneOf(value['approvePlans'], STARTS, `${path}.approvePlans`),
    ...(project && value['levels'] !== undefined ? [`${path}.levels: user config only, set it there`] : levelsErrors(value['levels'], `${path}.levels`)),
    ...actionsErrors(value['actions'], `${path}.actions`, project),
  ];
}

export type ActionSettings = {
  // The level that holds, and the risk class from which a build waits for the owner's yes to its ticket's text: the repository's where one is named, else the user config's.
  autonomy: { level: string; approvePlans: Start };
  // What each action does without the owner, by risk class (answersOf): the repository's where one is named.
  answers: Answers;
  // Whether the guard passes each of its actions for a session: these answers and every context of the user config pass it at critical.
  passes: Record<Guarded, boolean>;
  // The things each scoped action may take without the owner (inScope): a thing out of scope is asked. The guard's actions take every
  // context's lists of the user config, dependencies the repository's.
  scopes: Record<Scoped, ActionScope>;
  // The strictest answer of the ready action per risk class over the resolved row and every context of the user config, as the guard
  // cannot tell which repository a call reaches.
  readyAt: Record<Risk, Answer>;
  // The layer that decides whether the guard passes each of its actions: the project config where it alone makes the action ask, else the
  // user config where it passes the action or sets its row, else default.
  actionLayers: Record<Guarded | 'ready', Layer>;
};
export const ACTION_EFFECTS: Record<string, Effect[]> = { autonomy: ['security', 'merging'] };

export function resolveActions({ user, repo, repoFile }: Pick<Layers, 'user' | 'repo' | 'repoFile'>): { settings: ActionSettings; sources: Sources } {
  const { level: top, levels = {}, actions } = settingOf(user), tighten = settingOf(repoFile?.settings), watch = entriesIn(user);
  // The level: the user config's, else none; where repo names it, its entry's or its owner's over that; and a stricter built-in level of the project
  // config in its place. Its source names the layer that sets it.
  const own = (repo ? autonomyOf(watch, repo) : undefined) ?? top ?? 'none';
  const tighter = tighten.level !== undefined && BUILT_IN.includes(own) && rankOf(tighten.level, AUTONOMY) < rankOf(own, AUTONOMY) ? tighten.level : undefined;
  // What each action does without the owner: the level's table, the user config's actions over it, its owner's entry's and its own over those, and
  // the project config's level and actions, which only move a cell toward ask.
  const layers = [actions, ...(repo ? actionsOf(watch, repo) as (Overrides | undefined)[] : [])];
  const answers = answersOf(own, levels, layers, tighten);
  // Each scoped action's lists: the named level's table, the user config's actions, its owner's entry's, its own and the project config's block lists.
  const scopeLayers = [levels[own], ...layers, tighten.actions];
  const layerOf = (a: Guarded | 'ready'): Layer => {
    // The answer of ready reads its lists too (hookSettings).
    const blocked = a === 'ready' && scopeOf(a, [tighten.actions]).block.length > 0;
    if (passesEverywhere(user, a) && (answers[a].critical === 'ask' || blocked)) return 'project';
    return passesIn(user, a)(contextsOf(user)[0]!) || [levels[top ?? ''], actions].some((r) => r?.[a] !== undefined) ? 'user' : 'default';
  };
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === 'dependencies' || a === 'plans' ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))])) as Record<Scoped, ActionScope>;
  // The merge row's source: the project config where it moves a cell of it, else the last layer of the user config that sets its level or the row.
  const untightened = answersOf(own, levels, layers).merge;
  const places: [Layer, Setting | undefined][] = [['user', settingOf(user)], ...(repo ? [['owner', ownerOf(watch, repo)?.autonomy], ['local', entryOf(watch, repo)?.autonomy]] as [Layer, Setting | undefined][] : [])];
  const lastThat = (sets: (its: Setting) => boolean): Layer => places.findLast(([, its]) => its !== undefined && sets(its))?.[0] ?? 'default';
  const mergeLayer: Layer = RISKS.some((r) => answers.merge[r] !== untightened[r]) ? 'project' : lastThat((its) => its.level !== undefined || its.actions?.merge !== undefined);
  // The class from which a ticket's text waits for the owner's yes: the nearest place's, or the project config's where that starts earlier.
  const from = places.findLast(([, its]) => its?.approvePlans !== undefined)?.[1]?.approvePlans ?? 'never', asked = tighten.approvePlans ?? 'never';
  const isEarlier = rankOf(asked, STARTS) < rankOf(from, STARTS);
  return {
    settings: {
      autonomy: { level: tighter ?? own, approvePlans: isEarlier ? asked : from },
      answers,
      passes: Object.fromEntries(GUARDED.map((a) => [a, answers[a].critical !== 'ask' && passesEverywhere(user, a)])) as Record<Guarded, boolean>,
      scopes,
      readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers.ready[r], ...contextsOf(user).map(([level, layers]) => mergedRow(level, levels, layers.map(([, l]) => l), 'ready')[r])].reduce(stricter)])) as Record<Risk, Answer>,
      actionLayers: Object.fromEntries(([...GUARDED, 'ready'] as const).map((a) => [a, layerOf(a)])) as Record<Guarded | 'ready', Layer>,
    },
    sources: [['autonomy.level', tighter !== undefined ? 'project' : lastThat((its) => its.level !== undefined)], ['autonomy.approvePlans', isEarlier ? 'project' : lastThat((its) => its.approvePlans !== undefined)], ['autonomy.actions.merge', mergeLayer]],
  };
}

// A recorded decision: the repository whose config judged it, null where its line names none, and the row it was judged by, absent in a line
// that names none.
type Recorded = { repo: string | null; row?: { action: string; risk: string; answer: string } };
export type Replayed<L> = { changed: (Omit<L, 'row'> & { action: Action; risk: Risk; answer: Answer; would: Answer })[]; same: number; notReplayable: number };
// The user config doc with level in place of its top one or, where at names a repository, of that repository's own entry's.
function withLevel(doc: Record<string, unknown>, level: string, at: string | undefined): Record<string, unknown> {
  const next = structuredClone(doc);
  const repos = (next['repos'] ??= {}) as Record<string, { autonomy?: Setting }>;
  const place = at === undefined ? next as { autonomy?: Setting } : repos[Object.keys(repos).find((k) => sameRepo(k, at)) ?? at] ??= {};
  place.autonomy = { ...place.autonomy, level };
  return next;
}
// What each of lines would have been answered had level held in the user config doc (withLevel), each alone and by today's rows: those whose
// answer differs with it (would), and how many keep theirs. projectOf: a repository's project config, null where it has none, undefined where it
// is not known. A line counts as not replayable, never guessed, where it names no repository or no row this version knows, and where its row does
// not ask but something the line does not hold still could: an allow or block list, as no line names its thing, or a project config not known.
export function replay<L extends Recorded>(lines: L[], doc: Record<string, unknown>, level: string, at: string | undefined, projectOf: (repo: string) => Layers['repoFile'] | null): Replayed<L> {
  const errors = oneOf(level, [...AUTONOMY, ...ownLevels(doc)], '--as');
  if (errors.length) throw new Refused(errors.join('\n'));
  const user = withLevel(doc, level, at);
  const resolved = new Map<string, ActionSettings & { known: boolean }>();
  const settingsOf = (repo: string) => {
    const key = repo.toLowerCase(), kept = resolved.get(key);
    if (kept) return kept;
    const repoFile = projectOf(repo);
    const read = { ...resolveActions({ user, repo, repoFile: repoFile ?? undefined }).settings, known: repoFile !== undefined };
    resolved.set(key, read);
    return read;
  };
  const result: Replayed<L> = { changed: [], same: 0, notReplayable: 0 };
  for (const { row, ...line } of lines) {
    const action = ACTIONS.find((a) => a === row?.action), risk = RISKS.find((r) => r === row?.risk), answer = ANSWERS.find((a) => a === row?.answer);
    if (line.repo === null || !action || !risk || !answer) { result.notReplayable++; continue; }
    const { answers, readyAt, scopes, known } = settingsOf(line.repo);
    // The guard judges the ready label by every context, as it cannot tell which repository a call reaches.
    const would = action === 'ready' ? readyAt[risk] : answers[action][risk];
    const scope = (SCOPED as string[]).includes(action) ? scopes[action as Scoped] : null;
    if (would !== 'ask' && (!known || scope?.allow.length || scope?.block.length)) result.notReplayable++;
    else if (would === answer) result.same++;
    else result.changed.push({ ...line, action, risk, answer, would });
  }
  return result;
}

// The form of an actions object: a row per action.
function actionsForm(description: string): Schema {
  const answer: Schema = { enum: [...ANSWERS] };
  const upTo = (risks: readonly Risk[]) => ({
    upTo: { enum: [...risks], description: 'The highest risk class this is done at without you; a higher one asks.' },
    answer: { ...answer, description: 'What is done up to that class, notify where it is left out; ask, without upTo, at none.' },
  });
  const ROW = 'An answer up to a risk class, and ask above it.';
  const match = (names: readonly string[]): Schema => ({ type: 'array', items: { type: 'object', additionalProperties: false, minProperties: 1, properties: Object.fromEntries(names.map((field) => [field, { type: 'string', minLength: 1, ...(field === 'workflow' ? { pattern: '^[^A-Z]*$' } : {}), description: `A glob of the ${field}.` }])) } });
  const scopedRow = (a: Scoped): Schema => ({ anyOf: [READ_AT[a] ? answer : { enum: ['ask'] }, fields({ ...(READ_AT[a] ? { answer: { ...answer, description: `What ${a} does in scope of its lists.` } } : upTo(risksOf(a))),
    allow: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(' and ')} ${a} may take without the owner; any other is asked. An entry names one or more of these fields and matches a thing that matches each. The nearest layer's list replaces the others'; a project config may not set it.` },
    block: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(' and ')} of ${a} that are always asked; block wins over allow. The lists add up over the layers, a project config's too.` },
  }, `${READ_AT[a] ? 'One answer.' : ROW} allow and block scope it by ${MATCH_FIELDS[a].join(' and ')}.`)] });
  const row = (risks: readonly Risk[]): Schema => ({ anyOf: [{ enum: ['ask'] }, fields(upTo(risks), ROW)] });
  const rowOf = (a: Action): Schema => (a in MATCH_FIELDS ? scopedRow(a as Scoped) : READ_AT[a] ? answer : row(risksOf(a)));
  // One field per map, keyed by action: a Settings view edits it whole, also below a repository name with dots. allOf gives each
  // action its own row, which a validator reads and the Settings view does not.
  return { type: 'object', propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [answer, row(RISKS), ...SCOPED.map(scopedRow)] }, allOf: [{ type: 'object', properties: Object.fromEntries(ACTIONS.map((a) => [a, named(ACTION_TITLES[a], rowOf(a))])) }], description };
}
const LEVEL_FORM = named('How much runs without you', { anyOf: [{ enum: [...AUTONOMY] }, { type: 'string', description: 'A name of levels.' }], description: 'The highest risk CedarLoom decides without you: none, low, medium, high, or full for every risk; or a level of levels.' });
// Without a default, as an entry that leaves it out takes its owner's or the top level's.
const APPROVE_FORM = named('Approve plans first', { enum: [...STARTS], description: 'The risk class from which no build starts before you accept the ticket\'s text with the planAccepted label: that class and every higher one, at every level; never asks for none.' });
// The form of an owners or repos entry's autonomy.
export const entryAutonomy = (): Schema => named('What runs without you', inCode('it may name a level of the config\'s own levels, and settings-actions.mts checks the rows of every layer', fields({
  level: LEVEL_FORM,
  approvePlans: APPROVE_FORM,
  actions: named('What runs without asking', actionsForm('Rows over its level\'s, per action; the repository\'s entry\'s over its owner\'s.')),
}, 'What CedarLoom does there without you, over the user config\'s autonomy.')));
export const actionForms = (): Record<string, Schema> => ({
  autonomy: named('What runs without you', inCode('it may name a level of its own levels, and a row\'s things and classes differ per action', fields({
    level: LEVEL_FORM,
    approvePlans: { ...APPROVE_FORM, default: 'never' },
    actions: named('What runs without asking', actionsForm('What CedarLoom does without you, per action: ask, notify or allow; for questions, merge, cappedStop and ready ask, or the highest risk class it is done at (upTo), over the level\'s rows in every repository; an owner\'s or a repository\'s entry goes over these.')),
    levels: named('Your own levels', { type: 'object', additionalProperties: actionsForm('A level\'s rows per action; a row it leaves out asks.'), description: 'Your own levels by name: tables of what CedarLoom does without you per action.' }),
  }, 'How much CedarLoom does without you, in every repository; an owner\'s or a repository\'s entry goes over it, and a project config only asks more.'))),
});
