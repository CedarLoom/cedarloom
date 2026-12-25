// Actions and answers: what CedarLoom does without the owner (needsHuman, levels, actions).
import { OWNER_KIND_NAMES } from '@cedarloom/contracts/owner-paths';
import { globMatcher } from '@cedarloom/shared/glob';
import { actionsOf, needsHumanOf, type Watch as Watched } from '@cedarloom/shared/order';
import { type Answer, ANSWERS, ASKS_FROM, belowHigh, type Level, NEEDS_HUMAN, type NeedsHuman, rankOf, REPO_LEVELS, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Effect, entries, fields, inCode, isObject, type Layer, type Layers, named, oneOf, type Schema, shown, type Sources, unknownKeys } from './values.mts';

// The errors of a repository's needsHuman at path: one of REPO_LEVELS or, outside the project config, a level of the user config's levels
// (named); never only at the user config's top level.
export const askErrors = (value: unknown, path: string, named: string[] = []) => (value === 'never' ? [`${path}: "never" is set only as the user config's top-level needsHuman`]
  : value === 'every' && !named.includes(value) ? [`${path}: "every" is now "always"`] : oneOf(value, [...REPO_LEVELS, ...named], path));

// The actions a needsHuman level answers for (docs/watcher/config.md#needs-human). Each is judged at the risk class of its check: questions
// (worker defaults at the class their level lets a worker decide; the retry of a failed build worker at medium; every other stop at
// critical), merge (a high-grade merge and merge.before holds, critical), sensitivePaths (critical), the six kinds of the built-in owner-only list (ciPaths, hookPaths,
// gatePaths, trustPaths, providerPaths and supplyChainPaths, packages/contracts/src/owner-paths.mts: critical, asked at every built-in level), closes (as completed on passing
// checks, critical), removals (the guard, critical), cappedStop (medium without a red check, critical with one), release (the guard's
// releases and tags and the watcher's merge of a release pull request, critical, asked at every built-in level), dispatch (the guard's workflow and pipeline runs outside dispatchWorkflows, critical), dependencies (a
// merge that adds a package.json dependency, critical), configEdits (the guard's cedarloom config set of a key that is no owner
// setting, outside the project scope, critical), ready (the guard's addition of the ready label, at the issue's class) and plans (the watcher's acceptance of a backlog or maintain plan, high, asked at every built-in level). Owner labels and owner settings are no action: they stay the owner's at every level.
export const ACTIONS = ['questions', 'merge', 'sensitivePaths', ...OWNER_KIND_NAMES, 'closes', 'removals', 'cappedStop', 'release', 'dispatch', 'dependencies', 'configEdits', 'ready', 'plans'] as const;
export type Action = (typeof ACTIONS)[number];
// The actions the guard decides for a session, which cannot tell the repository a call reaches: each passes only where every context of
// the user config passes it (passesEverywhere).
export const GUARDED = ['removals', 'release', 'dispatch', 'configEdits'] as const;
export type Guarded = (typeof GUARDED)[number];
type AnswerRow = Record<Risk, Answer>;
export type Answers = Record<Action, AnswerRow>;
// The match fields of each action whose row scopes it by allow and block lists: a list entry is an object of one or more of them, each a
// glob; it matches a thing that matches every field it names.
export const MATCH_FIELDS = { dependencies: ['package'], configEdits: ['key'], dispatch: ['workflow'], release: ['tag', 'provider', 'branch', 'label', 'title'], ready: ['repo', 'label'], plans: ['kind'] } as const;
export type Scoped = keyof typeof MATCH_FIELDS;
export const SCOPED = Object.keys(MATCH_FIELDS) as Scoped[];
export type Match = Record<string, string>;
type Lists = { allow?: Match[]; block?: Match[] };
// A row as the config writes it: one answer for every class, or some classes' answers over the row below it, with the action's allow
// and block lists where it has a match field.
type RowSet = Answer | (Partial<AnswerRow> & Lists);
// The entries a thing of an action must match: one of each allow list, and none of block.
export type ActionScope = { allow: Match[][]; block: Match[] };
const BUILT_IN: readonly string[] = NEEDS_HUMAN;
const OPT_IN: readonly Action[] = ['release', 'plans', ...OWNER_KIND_NAMES];
// Whether level asks at risk (ASKS_FROM).
const asksAt = (level: NeedsHuman, risk: Risk) => { const from = ASKS_FROM[level]; return from !== null && rankOf(risk, RISKS) >= rankOf(from, RISKS); };
// A built-in level's row: ask from the class it names up, notify below; never notifies at every class.
const presetRow = (level: NeedsHuman): AnswerRow => Object.fromEntries(RISKS.map((r) => [r, asksAt(level, r) ? 'ask' : 'notify'])) as AnswerRow;
const rowOver = (base: AnswerRow, set: RowSet | undefined): AnswerRow => (set === undefined ? base : typeof set === 'string' ? Object.fromEntries(RISKS.map((r) => [r, set])) as AnswerRow : Object.fromEntries(RISKS.map((r) => [r, set[r] ?? base[r]])) as AnswerRow);
const ALLOW_ROW = rowOver(presetRow('never'), 'allow');
const stricter = (a: Answer, b: Answer) => (rankOf(a, ANSWERS) >= rankOf(b, ANSWERS) ? a : b);
type Overrides = Partial<Record<Action, RowSet>>;
// action's row of level (a built-in one, else a table of levels, whose missing cells take always's), then replaced by each layer of
// overrides in turn, the most specific last. release, plans and the owner-only kinds ask at every built-in level, never included: only actions passes them.
const mergedRow = (level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], a: Action): AnswerRow =>
  overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? 'always' : level as NeedsHuman) : rowOver(presetRow('always'), levels[level]?.[a]));
// The error of a merged row at path in which a higher class answers looser than a lower one, else null.
const disorder = (row: AnswerRow, path: string) => (RISKS.some((r, i) => i > 0 && ANSWERS.indexOf(row[r]) < ANSWERS.indexOf(row[RISKS[i - 1] as Risk]))
  ? `${path}: resolves to ${RISKS.map((r) => `${r} ${row[r]}`).join(', ')}, a higher risk class looser than a lower one; set the lower classes too` : null);
type Context = [level: string, layers: [path: string, Overrides | undefined][]];
// The contexts the user config doc resolves rows in: the top level's actions over its level, then each watch entry's (repositories,
// owners and owners' repositories) over its own level, each layer with its path.
function contextsOf(doc: Record<string, unknown>): Context[] {
  const top = doc['needsHuman'] as string | undefined;
  const watch: Watched = { owners: {}, repos: {}, ...(doc['watch'] as object | undefined) };
  const entries: [string, string][] = [
    ...Object.keys(watch.repos).map((r): [string, string] => [r, `watch.repos[${JSON.stringify(r)}]`]),
    ...Object.entries(watch.owners).flatMap(([login, o]): [string, string][] => [[`${login}/*`, `watch.owners[${JSON.stringify(login)}]`], ...Object.keys(o.repos ?? {}).map((r): [string, string] => [r, `watch.owners[${JSON.stringify(login)}].repos[${JSON.stringify(r)}]`])]),
  ];
  return [[top ?? 'always', [['actions', doc['actions'] as Overrides]]], ...entries.map(([repo, path]): Context => {
    const [owner, own] = actionsOf(watch, repo);
    return [top ?? needsHumanOf(watch, repo), [['actions', doc['actions'] as Overrides], [`watch.owners[${JSON.stringify(repo.split('/')[0])}].actions`, owner], [`${path}.actions`, own]]];
  })];
}
// The errors of the user config doc, valid in shape, whose rows merge out of order: each level alone and each context, each named by
// the most specific layer that sets the action.
export function rowOrderErrors(doc: Record<string, unknown>): string[] {
  const levels = (doc['levels'] ?? {}) as Record<string, Overrides>;
  const found = new Set<string>();
  for (const [level, layers] of [...Object.keys(levels).map((name): Context => [name, []]), ...contextsOf(doc)]) {
    for (const a of ACTIONS) {
      const by = layers.findLast(([, l]) => l?.[a] !== undefined)?.[0] ?? `levels.${level}`;
      const error = disorder(mergedRow(level, levels, layers.map(([, l]) => l), a), `${by}.${a}`);
      if (error) found.add(error);
    }
  }
  return [...found];
}
const same = (a: Match, b: Match) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field, glob]) => b[field] === glob);
// The scope of action a in one context's layers, the most specific last: their block lists add up, the nearest allow list replaces.
function scopeOf(a: Scoped, layers: (Overrides | undefined)[]): ActionScope {
  const rows = layers.map((l) => l?.[a]).filter((r): r is Partial<AnswerRow> & Lists => isObject(r));
  const allow = rows.findLast((r) => r.allow !== undefined)?.allow;
  const block = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === undefined ? [] : [allow], block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
}
// The scope a thing must pass in every context of the user config doc and in the resolved one (current), as the guard cannot tell which
// repository a call reaches.
const everywhere = (doc: Record<string, unknown>, a: Scoped, current: ActionScope): ActionScope => {
  const scopes = [current, ...contextsOf(doc).map(([level, layers]) => scopeOf(a, [((doc['levels'] ?? {}) as Record<string, Overrides>)[level], ...layers.map(([, l]) => l)]))];
  const block = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
};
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
  mergedRow(level, (doc['levels'] ?? {}) as Record<string, Overrides>, layers.map(([, l]) => l), action).critical !== 'ask';
const passesEverywhere = (doc: Record<string, unknown>, action: Guarded | 'ready') => contextsOf(doc).every(passesIn(doc, action));
// The answers of level, each action's row merged with each layer of overrides (mergedRow), which the user config's validation keeps
// in order (rowOrderErrors). tighten, the project config's level and actions, only moves a cell toward ask, and each class at least
// as far as the one below it.
function answersOf(level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], tighten: { needsHuman?: string; actions?: Overrides } = {}): Answers {
  return Object.fromEntries(ACTIONS.map((a) => {
    const row = mergedRow(level, levels, overrides, a);
    const floor = tighten.needsHuman === undefined ? ALLOW_ROW : presetRow(tighten.needsHuman as NeedsHuman);
    const own = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    let below: Answer = 'allow';
    return [a, Object.fromEntries(RISKS.map((r) => [r, below = stricter(stricter(stricter(row[r], floor[r]), own[r]), below)]))];
  })) as Answers;
}
// Every action asks at every class: the answers of a repository whose config cannot be read.
export const ASKS_ALL: Answers = answersOf('always', {}, []);
// What CedarLoom does for action at risk: at the class a check judges, its task's where that is higher. A low
// task is read as medium, so a row that first asks at medium asks for it too; the merge row alone answers a low one by its own cell.
export const answerAt = (answers: Answers, action: Action, risk: Risk): Answer => answers[action][risk === 'low' && action !== 'merge' ? 'medium' : risk];
// The built-in level an action's row reaches: always where low or medium asks, else elevated where high asks, else critical
// where critical asks, else never: for a text, a log line or a record that names it. What needs no name reads answerAt.
const rowLevel = (row: AnswerRow): NeedsHuman => {
  const from = RISKS.find((r) => row[r] === 'ask');
  return from === undefined ? 'never' : from === 'critical' ? 'critical' : belowHigh(from) ? 'always' : 'elevated';
};
// The level a pass of a row is recorded under: elevated too where only low passes, as always takes nothing.
export type Taking = Exclude<NeedsHuman, 'always'>;
export const passedAt = (row: AnswerRow): Taking => { const level = rowLevel(row); return level === 'always' ? 'elevated' : level; };
export const levelFor = (answers: Answers, action: Action): NeedsHuman => rowLevel(answers[action]);
// The level under which a default of action at risk is taken in place of the owner and recorded; null where the row asks there.
export const takenAt = (answers: Answers, action: Action, risk: Risk): Taking | null => (answerAt(answers, action, risk) === 'ask' ? null : passedAt(answers[action]));

// The shape of an entry of action a as an error names it.
const shapeOf = (a: Scoped) => `{ ${MATCH_FIELDS[a].map((f) => `"${f}": "<glob>"`).join(', ')} }${MATCH_FIELDS[a].length > 1 ? ' of one or more of these fields' : ''}`;
// The errors of a list of action a at path: objects of one or more of its match fields, each a glob.
// A workflow glob is lower case, as the guard reads only lower-case workflow file names, and a plan kind's, as the kinds are. A release entry of a tag names no other field: a
// tag has no pull request field, so such an entry would match nothing.
const listErrors = (value: unknown, path: string, a: Scoped): string[] => (Array.isArray(value) && value.every((e) => isObject(e) && Object.keys(e).length > 0 && Object.entries(e).every(([field, glob]) => (MATCH_FIELDS[a] as readonly string[]).includes(field) && typeof glob === 'string' && glob !== '' && ((a !== 'dispatch' && a !== 'plans') || glob === glob.toLowerCase())) && (a !== 'release' || !('tag' in e) || Object.keys(e).length === 1))
  ? [] : [`${path}: must be a list of objects ${shapeOf(a)}${a === 'dispatch' || a === 'plans' ? ', each glob in lower case' : ''}${a === 'release' ? ', an entry of tag naming no other field' : ''}`]);
// The errors of action a's row at path: one answer, or an object of risk classes to answers in which no class answers looser than one
// below it, with the allow and block lists of a scoped action (MATCH_FIELDS); a project config (project) sets block lists only.
function rowErrors(value: unknown, path: string, a: string, project = false): string[] {
  if (typeof value === 'string') return oneOf(value, ANSWERS, path);
  const scoped = (SCOPED as string[]).includes(a) ? a as Scoped : null;
  const bad = unknownKeys(value, path, [...RISKS, ...(scoped ? ['allow', 'block'] : [])]);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be ${ANSWERS.join(', ')} or an object of ${RISKS.join(', ')}`];
  const set = RISKS.filter((r) => value[r] !== undefined);
  const lists = scoped ? (['allow', 'block'] as const).flatMap((l) => (value[l] === undefined ? [] : listErrors(value[l], `${path}.${l}`, scoped))) : [];
  const wrong = [...set.flatMap((r) => oneOf(value[r], ANSWERS, `${path}.${r}`)), ...lists, ...(project && value['allow'] !== undefined ? [`${path}.allow: a project config may only add to the block list; set allow in the user config`] : [])];
  if (wrong.length) return wrong;
  return set.some((r, i) => i > 0 && ANSWERS.indexOf(value[r] as Answer) < ANSWERS.indexOf(value[set[i - 1] as Risk] as Answer)) ? [`${path}: a higher risk class may not answer looser than a lower one`] : [];
}
// The errors of an actions object at path: its keys ACTIONS, each a row; project: the project config's.
export const actionsErrors = (value: unknown, path: string, project = false): string[] => {
  if (value === undefined) return [];
  const bad = unknownKeys(value, path, [...ACTIONS]);
  return bad.length || !isObject(value) ? bad : entries(value).flatMap(([a, row]) => rowErrors(row, `${path}.${a}`, a, project));
};
// The errors of the user config's levels: each a name no built-in level holds, with an actions object.
const levelsErrors = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!isObject(value)) return ['levels: must be an object of level names to their actions'];
  return entries(value).flatMap(([name, table]) => (BUILT_IN.includes(name) || !/^[a-z][A-Za-z0-9-]{0,31}$/.test(name) ? [`levels[${JSON.stringify(shown(name))}]: must be a name of letters, digits and - that starts with a lowercase letter and is not ${BUILT_IN.join(', ')}`] : actionsErrors(table, `levels.${name}`)));
};

export type ActionSettings = {
  // The user config's top-level needsHuman, else the repository's level, null where neither is set and no repository is named.
  needsHuman: string | null;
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
export const ACTION_EFFECTS: Record<string, Effect[]> = { levels: ['security', 'merging'], actions: ['security', 'merging'], needsHuman: ['security', 'merging'] };

// The errors of the user config's levels, actions and needsHuman.
export function actionErrors(doc: Record<string, unknown>): string[] {
  const found = [...levelsErrors(doc['levels']), ...actionsErrors(doc['actions'], 'actions')];
  const named = isObject(doc['levels']) ? Object.keys(doc['levels']) : [];
  if (doc['needsHuman'] !== undefined && doc['needsHuman'] !== 'never' && !named.includes(doc['needsHuman'] as string)) found.push('needsHuman: the user config takes only "never" or a level of levels here; set a repository\'s level on its watch entry');
  return found;
}

export function resolveActions({ user, repo, repoFile }: Layers, watch: Watched): { settings: ActionSettings; sources: Sources } {
  const none = { owners: {}, repos: {} };
  // needsHuman: the user config's top-level level, which overrides every repository's; else, where repo names it, its watch entry's, which
  // a stricter built-in level of the project config replaces. Its source names the user config wherever the top level sets it; else the
  // project config where its level is stricter than the watch entry's, else the user config where the entry's level differs from the
  // default, else default.
  const asked = repoFile?.settings['needsHuman'] as Level | undefined;
  const top = user['needsHuman'] as string | undefined;
  const own = repo ? needsHumanOf(watch, repo) : null;
  const level = top ?? (own !== null && asked !== undefined && (REPO_LEVELS as readonly string[]).includes(own) && rankOf(asked) < rankOf(own as Level) ? asked : own);
  const askSource: [string, Layer][] = top !== undefined ? [['needsHuman', 'user']] : own !== null ? [['needsHuman', level !== own ? 'project' : own !== needsHumanOf(none, repo ?? '') ? 'user' : 'default']] : [];
  // What each action does without the owner: the level's table, the user config's actions over it, each watch entry's over those, and
  // the project config's needsHuman (where the top level sets none) and actions, which only move a cell toward ask.
  type Layered = NonNullable<Parameters<typeof answersOf>[2][number]>;
  const answers = answersOf(top ?? own ?? 'always', (user['levels'] ?? {}) as Parameters<typeof answersOf>[1], [user['actions'] as Layered, ...(repo ? actionsOf(watch, repo) as Layered[] : [])],
    { ...(top === undefined && asked !== undefined ? { needsHuman: asked } : {}), ...(repoFile?.settings['actions'] === undefined ? {} : { actions: repoFile.settings['actions'] as Layered }) });
  // Each scoped action's lists: the named level's table, the user config's actions, each watch entry's and the project config's block lists.
  const levelName = top ?? own ?? 'always';
  const scopeLayers = [((user['levels'] ?? {}) as Record<string, Layered>)[levelName], user['actions'] as Layered, ...(repo ? actionsOf(watch, repo) as Layered[] : []), repoFile?.settings['actions'] as Layered | undefined];
  const rows = [((user['levels'] ?? {}) as Record<string, Overrides>)[top ?? ''], user['actions'] as Overrides | undefined];
  const tightened = repoFile?.settings['actions'] as Overrides | undefined;
  const layerOf = (a: Guarded | 'ready'): Layer => {
    // The answer of ready reads its lists too (hookSettings).
    const blocked = a === 'ready' && scopeOf(a, [tightened]).block.length > 0;
    if (passesEverywhere(user, a) && (answers[a].critical === 'ask' || blocked)) return 'project';
    return passesIn(user, a)(contextsOf(user)[0]!) || rows.some((r) => r?.[a] !== undefined) ? 'user' : 'default';
  };
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === 'dependencies' || a === 'plans' ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))])) as Record<Scoped, ActionScope>;
  return {
    settings: {
      needsHuman: level,
      answers,
      passes: Object.fromEntries(GUARDED.map((a) => [a, answers[a].critical !== 'ask' && passesEverywhere(user, a)])) as Record<Guarded, boolean>,
      scopes,
      readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers.ready[r], ...contextsOf(user).map(([level, layers]) => mergedRow(level, (user['levels'] ?? {}) as Record<string, Overrides>, layers.map(([, l]) => l), 'ready')[r])].reduce(stricter)])) as Record<Risk, Answer>,
      actionLayers: Object.fromEntries(([...GUARDED, 'ready'] as const).map((a) => [a, layerOf(a)])) as Record<Guarded | 'ready', Layer>,
    },
    sources: askSource,
  };
}

const ACTION_TITLES: Record<Action, string> = {
  questions: 'Decide worker questions', merge: 'Merge risky changes', sensitivePaths: 'Merge sensitive paths', ciPaths: 'Merge CI changes',
  hookPaths: 'Merge hook changes', gatePaths: 'Merge gate changes', trustPaths: 'Merge access changes', providerPaths: 'Merge provider changes',
  supplyChainPaths: 'Merge update bot changes', closes: 'Close finished issues', removals: 'Remove files and data', cappedStop: 'Continue after a cap',
  release: 'Publish releases and tags', dispatch: 'Start other workflows', dependencies: 'Add new dependencies', configEdits: 'Change CedarLoom settings',
  ready: 'Mark issues ready', plans: 'Accept proposed plans',
};
// The form of an actions object: a row per action.
export function actionsForm(description: string): Schema {
  const answer: Schema = { enum: [...ANSWERS] };
  const risks = Object.fromEntries(RISKS.map((r) => [r, { ...answer, description: `The answer for ${r} work.` }]));
  const ROW = 'Answers by risk class; a higher class may not answer looser than a lower one.';
  const match = (names: readonly string[]): Schema => ({ type: 'array', items: { type: 'object', additionalProperties: false, minProperties: 1, properties: Object.fromEntries(names.map((field) => [field, { type: 'string', minLength: 1, ...(field === 'workflow' ? { pattern: '^[^A-Z]*$' } : {}), description: `A glob of the ${field}.` }])) } });
  const scopedRow = (a: Scoped): Schema => ({ anyOf: [answer, fields({ ...risks,
    allow: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(' and ')} ${a} may take without the owner; any other is asked. An entry names one or more of these fields and matches a thing that matches each. The nearest layer's list replaces the others'; a project config may not set it.` },
    block: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(' and ')} of ${a} that are always asked; block wins over allow. The lists add up over the layers, a project config's too.` },
  }, `${ROW} allow and block scope it by ${MATCH_FIELDS[a].join(' and ')}.`)] });
  const row: Schema = { anyOf: [answer, fields(risks, ROW)] };
  // One field per map, keyed by action: a Settings view edits it whole, also below a repository name with dots. allOf gives each
  // action its own row, which a validator reads and the Settings view does not.
  return { type: 'object', propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [row, ...SCOPED.map(scopedRow)] }, allOf: [{ type: 'object', properties: Object.fromEntries(ACTIONS.map((a) => [a, named(ACTION_TITLES[a], a in MATCH_FIELDS ? scopedRow(a as Scoped) : row)])) }], description };
}
export const actionForms = (): Record<string, Schema> => ({
  needsHuman: named('When you are asked', inCode('it may name a level of the config\'s own levels', { anyOf: [{ enum: ['never'] }, { type: 'string', description: 'A name of levels.' }], description: 'never or a level of levels, which overrides every repository\'s needsHuman level; a repository\'s level goes on its watch entry or in its project config.' })),
  actions: named('What runs without asking', inCode('a row\'s things and its order over the classes differ per action', actionsForm('What CedarLoom does without you, per action: ask, notify or allow, or one of them per risk class, over the level\'s rows in every repository; a watch entry\'s actions go over these.'))),
  levels: named('Your own levels', inCode('as actions', { type: 'object', additionalProperties: actionsForm('A level\'s rows per action; a row or class it leaves out asks.'), description: 'Your own needsHuman levels by name: tables of what CedarLoom does without you per action and risk class.' })),
});
