// Actions and answers: what CedarLoom does without the owner (autonomy: its level, own levels and actions).
import { OWNER_KIND_NAMES } from '@cedarloom/contracts/owner-paths';
import { globMatcher } from '@cedarloom/shared/glob';
import { actionsOf, autonomyOf, entryOf, type Watch as Watched } from '@cedarloom/shared/order';
import { type Answer, ANSWERS, ASKS_FROM, AUTONOMY, type Autonomy, PROJECT_LEVELS, rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Effect, entries, fields, inCode, isObject, type Layer, type Layers, named, oneOf, Refused, type Schema, shown, type Sources, unknownKeys } from './values.mts';

// The actions a level of autonomy answers for (docs/watcher/config.md#autonomy). Each is judged at the risk class of its check: questions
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
const BUILT_IN: readonly string[] = AUTONOMY;
const OPT_IN: readonly Action[] = ['release', 'plans', ...OWNER_KIND_NAMES];
// Whether level asks at risk (ASKS_FROM).
const asksAt = (level: Autonomy, risk: Risk) => { const from = ASKS_FROM[level]; return from !== null && rankOf(risk, RISKS) >= rankOf(from, RISKS); };
// A built-in level's row: notify up to the class it names, ask above; full notifies at every class.
const presetRow = (level: Autonomy): AnswerRow => Object.fromEntries(RISKS.map((r) => [r, asksAt(level, r) ? 'ask' : 'notify'])) as AnswerRow;
const rowOver = (base: AnswerRow, set: RowSet | undefined): AnswerRow => (set === undefined ? base : typeof set === 'string' ? Object.fromEntries(RISKS.map((r) => [r, set])) as AnswerRow : Object.fromEntries(RISKS.map((r) => [r, set[r] ?? base[r]])) as AnswerRow);
const ALLOW_ROW = rowOver(presetRow('full'), 'allow');
const stricter = (a: Answer, b: Answer) => (rankOf(a, ANSWERS) >= rankOf(b, ANSWERS) ? a : b);
type Overrides = Partial<Record<Action, RowSet>>;
// action's row of level (a built-in one, else a table of levels, whose missing cells take none's), then replaced by each layer of
// overrides in turn, the most specific last. release, plans and the owner-only kinds ask at every built-in level, full included: only actions passes them.
const mergedRow = (level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], a: Action): AnswerRow =>
  overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? 'none' : level as Autonomy) : rowOver(presetRow('none'), levels[level]?.[a]));
// The error of a merged row at path in which a higher class answers looser than a lower one, else null.
const disorder = (row: AnswerRow, path: string) => (RISKS.some((r, i) => i > 0 && ANSWERS.indexOf(row[r]) < ANSWERS.indexOf(row[RISKS[i - 1] as Risk]))
  ? `${path}: resolves to ${RISKS.map((r) => `${r} ${row[r]}`).join(', ')}, a higher risk class looser than a lower one; set the lower classes too` : null);
type Context = [level: string, layers: [path: string, Overrides | undefined][]];
// The autonomy setting of a config file, valid in shape, and its own levels by name.
type Setting = { level?: string; levels?: Record<string, Overrides>; actions?: Overrides };
const settingOf = (doc: Record<string, unknown> | undefined): Setting => (doc?.['autonomy'] ?? {});
// The contexts the user config doc resolves rows in: the top level's actions over its level, then each watch entry's (repositories,
// owners and owners' repositories) over the level nearest to it, each layer with its path.
function contextsOf(doc: Record<string, unknown>): Context[] {
  const { level: top = 'none', actions } = settingOf(doc);
  const watch: Watched = { owners: {}, repos: {}, ...(doc['watch'] as object | undefined) };
  const entries: [string, string][] = [
    ...Object.keys(watch.repos).map((r): [string, string] => [r, `watch.repos[${JSON.stringify(r)}]`]),
    ...Object.entries(watch.owners).flatMap(([login, o]): [string, string][] => [[`${login}/*`, `watch.owners[${JSON.stringify(login)}]`], ...Object.keys(o.repos ?? {}).map((r): [string, string] => [r, `watch.owners[${JSON.stringify(login)}].repos[${JSON.stringify(r)}]`])]),
  ];
  return [[top, [['autonomy.actions', actions]]], ...entries.map(([repo, path]): Context => {
    const [owner, own] = actionsOf(watch, repo);
    return [autonomyOf(watch, repo) ?? top, [['autonomy.actions', actions], [`watch.owners[${JSON.stringify(repo.split('/')[0])}].autonomy.actions`, owner], [`${path}.autonomy.actions`, own]]];
  })];
}
// The errors of the user config doc, valid in shape, whose rows merge out of order: each level alone and each context, each named by
// the most specific layer that sets the action.
export function rowOrderErrors(doc: Record<string, unknown>): string[] {
  const { levels = {} } = settingOf(doc);
  const found = new Set<string>();
  for (const [level, layers] of [...Object.keys(levels).map((name): Context => [name, []]), ...contextsOf(doc)]) {
    for (const a of ACTIONS) {
      const by = layers.findLast(([, l]) => l?.[a] !== undefined)?.[0] ?? `autonomy.levels.${level}`;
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
  const scopes = [current, ...contextsOf(doc).map(([level, layers]) => scopeOf(a, [settingOf(doc).levels?.[level], ...layers.map(([, l]) => l)]))];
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
  mergedRow(level, settingOf(doc).levels ?? {}, layers.map(([, l]) => l), action).critical !== 'ask';
const passesEverywhere = (doc: Record<string, unknown>, action: Guarded | 'ready') => contextsOf(doc).every(passesIn(doc, action));
// The answers of level, each action's row merged with each layer of overrides (mergedRow), which the user config's validation keeps
// in order (rowOrderErrors). tighten, the project config's level and actions, only moves a cell toward ask, and each class at least
// as far as the one below it.
function answersOf(level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], tighten: Setting = {}): Answers {
  return Object.fromEntries(ACTIONS.map((a) => {
    const row = mergedRow(level, levels, overrides, a);
    const floor = tighten.level === undefined ? ALLOW_ROW : presetRow(tighten.level as Autonomy);
    const own = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    let below: Answer = 'allow';
    return [a, Object.fromEntries(RISKS.map((r) => [r, below = stricter(stricter(stricter(row[r], floor[r]), own[r]), below)]))];
  })) as Answers;
}
// Every action asks at every class: the answers of a repository whose config cannot be read.
export const ASKS_ALL: Answers = answersOf('none', {}, []);
// What CedarLoom does for action at risk: at the class a check judges, its task's where that is higher.
export const answerAt = (answers: Answers, action: Action, risk: Risk): Answer => answers[action][risk];
// The built-in level row reaches, for a text, a log line or a record that names it: the highest class it decides without the owner.
export const levelOf = (row: AnswerRow): Autonomy => AUTONOMY.find((l) => ASKS_FROM[l] === (RISKS.find((r) => row[r] === 'ask') ?? null))!;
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
const actionsErrors = (value: unknown, path: string, project = false): string[] => {
  if (value === undefined) return [];
  const bad = unknownKeys(value, path, [...ACTIONS]);
  return bad.length || !isObject(value) ? bad : entries(value).flatMap(([a, row]) => rowErrors(row, `${path}.${a}`, a, project));
};
// The errors of the user config's own levels at path: each a name no built-in level holds, with an actions object.
const levelsErrors = (value: unknown, path: string): string[] => {
  if (value === undefined) return [];
  if (!isObject(value)) return [`${path}: must be an object of level names to their actions`];
  return entries(value).flatMap(([name, table]) => (BUILT_IN.includes(name) || !/^[a-z][A-Za-z0-9-]{0,31}$/.test(name) ? [`${path}[${JSON.stringify(shown(name))}]: must be a name of letters, digits and - that starts with a lowercase letter and is not ${BUILT_IN.join(', ')}`] : actionsErrors(table, `${path}.${name}`)));
};

// The keys autonomy took the place of. A config that still holds one is refused with one error that says where each stands: a project
// config's unknown key is only left out (layers.mts projectErrors), so a repository's stricter level would hold no more.
const OLD_KEYS = ['needsHuman', 'levels', 'actions'];
// The most places one error names, and the most of a name's characters: a project's file is a stranger's.
const PLACES = 200, NAME_SHOWN = 100;
const inEntry = (entry: unknown, prefix: string): string[] => (isObject(entry) ? OLD_KEYS.filter((key) => entry[key] !== undefined).map((key) => `${prefix}${key}`) : []);
const inEach = (map: unknown, path: string, of = inEntry): string[] => (isObject(map) ? entries(map).flatMap(([name, entry]) => of(entry, `${path}[${JSON.stringify(shown(name.slice(0, NAME_SHOWN)))}].`)) : []);

// The error of a config file's old keys at its top level and in its watch entries, or none.
export function oldAutonomyErrors(doc: Record<string, unknown>): string[] {
  const watch = isObject(doc['watch']) ? doc['watch'] : {};
  const found = [
    ...inEntry(doc, ''),
    ...inEach(watch['repos'], 'watch.repos'),
    ...inEach(watch['owners'], 'watch.owners', (entry, at) => [...inEntry(entry, at), ...(isObject(entry) ? inEach(entry['repos'], `${at}repos`) : [])]),
  ];
  const more = found.length > PLACES ? ` and ${found.length - PLACES} more` : '';
  return found.length ? [`${found.slice(0, PLACES).join(', ')}${more}: autonomy.level, autonomy.levels and autonomy.actions take the place of needsHuman, levels and actions; the level "always" is now "none", "elevated" "medium", "critical" "high" and "never" "full"; a watch entry's level now goes over the top level, so take out each that is looser than you want`] : [];
}
// The names of the user config's own levels.
export const ownLevels = (doc: Record<string, unknown>): string[] => { const levels = isObject(doc['autonomy']) ? doc['autonomy']['levels'] : undefined; return isObject(levels) ? Object.keys(levels).filter((name) => !name.startsWith('//')) : []; };
// The errors of an autonomy setting at path, in the user config, a watch entry of it (own: its own levels' names) or a project config, which
// sets no full, names no own level, holds none and adds to block lists alone; ignored takes the project config's unknown keys.
export function autonomyErrors(value: unknown, path: string, layer: 'user' | 'watch' | 'project', own: string[], ignored?: string[]): string[] {
  if (value === undefined) return [];
  const bad = unknownKeys(value, path, ['level', 'actions', ...(layer === 'watch' ? [] : ['levels'])], ignored);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be an object`];
  const project = layer === 'project';
  return [
    ...(project && value['level'] === 'full' ? [`${path}.level: "full" is set only in the user config`] : oneOf(value['level'], project ? PROJECT_LEVELS : [...AUTONOMY, ...own], `${path}.level`)),
    ...(project && value['levels'] !== undefined ? [`${path}.levels: user config only, set it there`] : levelsErrors(value['levels'], `${path}.levels`)),
    ...actionsErrors(value['actions'], `${path}.actions`, project),
  ];
}

export type ActionSettings = {
  // The level that holds: the repository's where one is named, else the user config's.
  autonomy: { level: string };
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

export function resolveActions({ user, repo, repoFile }: Pick<Layers, 'user' | 'repo' | 'repoFile'>, watch: Watched): { settings: ActionSettings; sources: Sources } {
  const { level: top, levels = {}, actions } = settingOf(user), tighten = settingOf(repoFile?.settings);
  // The level: the user config's, else none; where repo names it, its watch entry's over that; and a stricter built-in level of the project
  // config in its place. Its source names the layer that sets it.
  const entry = repo ? autonomyOf(watch, repo) : undefined, own = entry ?? top ?? 'none';
  const tighter = tighten.level !== undefined && BUILT_IN.includes(own) && rankOf(tighten.level, AUTONOMY) < rankOf(own, AUTONOMY) ? tighten.level : undefined;
  // What each action does without the owner: the level's table, the user config's actions over it, each watch entry's over those, and
  // the project config's level and actions, which only move a cell toward ask.
  const layers = [actions, ...(repo ? actionsOf(watch, repo) as (Overrides | undefined)[] : [])];
  const answers = answersOf(own, levels, layers, tighten);
  // Each scoped action's lists: the named level's table, the user config's actions, each watch entry's and the project config's block lists.
  const scopeLayers = [levels[own], ...layers, tighten.actions];
  const layerOf = (a: Guarded | 'ready'): Layer => {
    // The answer of ready reads its lists too (hookSettings).
    const blocked = a === 'ready' && scopeOf(a, [tighten.actions]).block.length > 0;
    if (passesEverywhere(user, a) && (answers[a].critical === 'ask' || blocked)) return 'project';
    return passesIn(user, a)(contextsOf(user)[0]!) || [levels[top ?? ''], actions].some((r) => r?.[a] !== undefined) ? 'user' : 'default';
  };
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === 'dependencies' || a === 'plans' ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))])) as Record<Scoped, ActionScope>;
  return {
    settings: {
      autonomy: { level: tighter ?? own },
      answers,
      passes: Object.fromEntries(GUARDED.map((a) => [a, answers[a].critical !== 'ask' && passesEverywhere(user, a)])) as Record<Guarded, boolean>,
      scopes,
      readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers.ready[r], ...contextsOf(user).map(([level, layers]) => mergedRow(level, levels, layers.map(([, l]) => l), 'ready')[r])].reduce(stricter)])) as Record<Risk, Answer>,
      actionLayers: Object.fromEntries(([...GUARDED, 'ready'] as const).map((a) => [a, layerOf(a)])) as Record<Guarded | 'ready', Layer>,
    },
    sources: [['autonomy.level', tighter !== undefined ? 'project' : own === top || entry !== undefined ? 'user' : 'default']],
  };
}

// A recorded decision: the repository whose config judged it, null where its line names none, and the row it was judged by, absent in a line
// that names none.
type Recorded = { repo: string | null; row?: { action: string; risk: string; answer: string } };
export type Replayed<L> = { changed: (Omit<L, 'row'> & { action: Action; risk: Risk; answer: Answer; would: Answer })[]; same: number; notReplayable: number };
// The user config doc with level in place of its top one or, where at names a repository, of that repository's own entry's.
function withLevel(doc: Record<string, unknown>, level: string, at: string | undefined): Record<string, unknown> & { watch: Watched } {
  const next = structuredClone(doc);
  const watch: Watched = { owners: {}, repos: {}, ...(next['watch'] as object | undefined) };
  const place = at === undefined ? next as { autonomy?: Setting } : entryOf(watch, at) ?? (watch.repos[at] = {});
  place.autonomy = { ...place.autonomy, level };
  return { ...next, watch };
}
// What each of lines would have been answered had level held in the user config doc (withLevel), each alone and by today's rows: those whose
// answer differs with it (would), and how many keep theirs. projectOf: a repository's project config, null where it has none, undefined where it
// is not known. A line counts as not replayable, never guessed, where it names no repository or no row this version knows, and where its row does
// not ask but something the line does not hold still could: an allow or block list, as no line names its thing, or a project config not known.
export function replay<L extends Recorded>(lines: L[], doc: Record<string, unknown>, level: string, at: string | undefined, projectOf: (repo: string) => Layers['repoFile'] | null): Replayed<L> {
  const errors = oneOf(level, [...AUTONOMY, ...ownLevels(doc)], '--as');
  const user = withLevel(doc, level, at);
  if (!errors.length) errors.push(...rowOrderErrors(user));
  if (errors.length) throw new Refused(errors.join('\n'));
  const resolved = new Map<string, ActionSettings & { known: boolean }>();
  const settingsOf = (repo: string) => {
    const key = repo.toLowerCase(), kept = resolved.get(key);
    if (kept) return kept;
    const repoFile = projectOf(repo);
    const read = { ...resolveActions({ user, repo, repoFile: repoFile ?? undefined }, user.watch).settings, known: repoFile !== undefined };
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

const ACTION_TITLES: Record<Action, string> = {
  questions: 'Decide worker questions', merge: 'Merge risky changes', sensitivePaths: 'Merge sensitive paths', ciPaths: 'Merge CI changes',
  hookPaths: 'Merge hook changes', gatePaths: 'Merge gate changes', trustPaths: 'Merge access changes', providerPaths: 'Merge provider changes',
  supplyChainPaths: 'Merge update bot changes', closes: 'Close finished issues', removals: 'Remove files and data', cappedStop: 'Continue after a cap',
  release: 'Publish releases and tags', dispatch: 'Start other workflows', dependencies: 'Add new dependencies', configEdits: 'Change CedarLoom settings',
  ready: 'Mark issues ready', plans: 'Accept proposed plans',
};
// The form of an actions object: a row per action.
function actionsForm(description: string): Schema {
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
const LEVEL_FORM = named('How much runs without you', { anyOf: [{ enum: [...AUTONOMY] }, { type: 'string', description: 'A name of levels.' }], description: 'The highest risk CedarLoom decides without you: none, low, medium, high, or full for every risk; or a level of levels.' });
// The form of a watch entry's autonomy.
export const watchAutonomy = (): Schema => named('What runs without you', inCode('it may name a level of the config\'s own levels, and settings-actions.mts checks the rows of every layer', fields({
  level: LEVEL_FORM,
  actions: named('What runs without asking', actionsForm('Rows over its level\'s, per action; the repository\'s entry\'s over its owner\'s.')),
}, 'What CedarLoom does there without you, over the user config\'s autonomy.')));
export const actionForms = (): Record<string, Schema> => ({
  autonomy: named('What runs without you', inCode('it may name a level of its own levels, and a row\'s things and its order over the classes differ per action', fields({
    level: LEVEL_FORM,
    actions: named('What runs without asking', actionsForm('What CedarLoom does without you, per action: ask, notify or allow, or one of them per risk class, over the level\'s rows in every repository; a watch entry\'s actions go over these.')),
    levels: named('Your own levels', { type: 'object', additionalProperties: actionsForm('A level\'s rows per action; a row or class it leaves out asks.'), description: 'Your own levels by name: tables of what CedarLoom does without you per action and risk class.' }),
  }, 'How much CedarLoom does without you, in every repository; a watch entry\'s goes over it, and a project config only asks more.'))),
});
