// The rows of autonomy: what each action answers at each risk class, as the user config's level, own levels, actions and watch entries merge.
// The loader (settings-actions.mts) and the app resolve rows here alone, so this module and what it imports hold no Node import.
import { OWNER_KIND_NAMES } from '@cedarloom/contracts/owner-paths';
import { actionsOf, autonomyOf, type Watch as Watched } from '@cedarloom/shared/order';
import { type Answer, ANSWERS, ASKS_FROM, AUTONOMY, type Autonomy, rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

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
// The one class each check of an action reads its row at, whatever its task's class, so the config sets one answer for it; the actions left out
// are read at several.
export const READ_AT: Partial<Record<Action, Risk>> = {
  sensitivePaths: 'critical', ciPaths: 'critical', hookPaths: 'critical', gatePaths: 'critical', trustPaths: 'critical', providerPaths: 'critical', supplyChainPaths: 'critical',
  closes: 'critical', removals: 'critical', release: 'critical', dispatch: 'critical', dependencies: 'critical', configEdits: 'critical', plans: 'high',
};
// The actions the guard decides for a session, which cannot tell the repository a call reaches: each passes only where every context of
// the user config passes it (passesEverywhere).
export const GUARDED = ['removals', 'release', 'dispatch', 'configEdits'] as const;
export type Guarded = (typeof GUARDED)[number];
export type AnswerRow = Record<Risk, Answer>;
export type Answers = Record<Action, AnswerRow>;
// The match fields of each action whose row scopes it by allow and block lists: a list entry is an object of one or more of them, each a
// glob; it matches a thing that matches every field it names.
export const MATCH_FIELDS = { dependencies: ['package'], configEdits: ['key'], dispatch: ['workflow'], release: ['tag', 'provider', 'branch', 'label', 'title'], ready: ['repo', 'label'], plans: ['kind'] } as const;
export type Scoped = keyof typeof MATCH_FIELDS;
export const SCOPED = Object.keys(MATCH_FIELDS) as Scoped[];
export type Match = Record<string, string>;
type Lists = { allow?: Match[]; block?: Match[] };
// A row as the config writes it: one answer for every class, alone or beside the action's allow and block lists where it has a match field;
// an action read at several classes (READ_AT) takes some classes' answers over the row below it in place of answer.
type RowSet = Answer | (Partial<AnswerRow> & { answer?: Answer } & Lists);
// The entries a thing of an action must match: one of each allow list, and none of block.
export type ActionScope = { allow: Match[][]; block: Match[] };
export const BUILT_IN: readonly string[] = AUTONOMY;
const OPT_IN: readonly Action[] = ['release', 'plans', ...OWNER_KIND_NAMES];
// Whether level asks at risk (ASKS_FROM).
const asksAt = (level: Autonomy, risk: Risk) => { const from = ASKS_FROM[level]; return from !== null && rankOf(risk, RISKS) >= rankOf(from, RISKS); };
// A built-in level's row: notify up to the class it names, ask above; full notifies at every class.
export const presetRow = (level: Autonomy): AnswerRow => Object.fromEntries(RISKS.map((r) => [r, asksAt(level, r) ? 'ask' : 'notify'])) as AnswerRow;
// The built-in level row reaches, for a text, a log line or a record that names it: the highest class it decides without the owner.
export const levelOf = (row: AnswerRow): Autonomy => AUTONOMY.find((l) => ASKS_FROM[l] === (RISKS.find((r) => row[r] === 'ask') ?? null))!;
// Whether the merge row lets the watcher merge anything by itself: the row asks at every class where it asks at low.
export const mergesItself = (answers: { merge: Pick<AnswerRow, 'low'> }): boolean => answers.merge.low !== 'ask';
// What merges by itself where the merge row reaches level (levelOf), in words.
export const MERGES: Readonly<Record<Autonomy, string>> = { none: 'nothing', low: 'low risk', medium: 'up to medium risk', high: 'up to high risk', full: 'everything' };
export const rowOver = (base: AnswerRow, set: RowSet = {}): AnswerRow => {
  const own = typeof set === 'string' ? { answer: set } : set;
  return Object.fromEntries(RISKS.map((r) => [r, own[r] ?? own.answer ?? base[r]])) as AnswerRow;
};
export const stricter = (a: Answer, b: Answer) => (rankOf(a, ANSWERS) >= rankOf(b, ANSWERS) ? a : b);
export type Overrides = Partial<Record<Action, RowSet>>;
// action's row of level (a built-in one, else a table of levels, whose missing cells take none's), then replaced by each layer of
// overrides in turn, the most specific last. release, plans and the owner-only kinds ask at every built-in level, full included: only actions passes them.
export const mergedRow = (level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], a: Action): AnswerRow =>
  overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? 'none' : level as Autonomy) : rowOver(presetRow('none'), levels[level]?.[a]));
// The error of a merged row at path in which a higher class answers looser than a lower one, else null.
const disorder = (row: AnswerRow, path: string) => (RISKS.some((r, i) => i > 0 && ANSWERS.indexOf(row[r]) < ANSWERS.indexOf(row[RISKS[i - 1] as Risk]))
  ? `${path}: resolves to ${RISKS.map((r) => `${r} ${row[r]}`).join(', ')}, a higher risk class looser than a lower one; set the lower classes too` : null);
export type Context = [level: string, layers: [path: string, Overrides | undefined][], of?: string, isOwn?: boolean];
// The autonomy setting of a config file, valid in shape, and its own levels by name.
export type Setting = { level?: string; levels?: Record<string, Overrides>; actions?: Overrides };
export const settingOf = (doc: Record<string, unknown> | undefined): Setting => (doc?.['autonomy'] ?? {});
// The contexts the user config doc resolves rows in: the top level's actions over its level, then each watch entry's (repositories,
// owners and owners' repositories) over the level nearest to it, each layer with its path, whose entry it is and whether it sets any autonomy.
export function contextsOf(doc: Record<string, unknown>): Context[] {
  const { level: top = 'none', actions } = settingOf(doc);
  const watch: Watched = { owners: {}, repos: {}, ...(doc['watch'] as object | undefined) };
  const entries: [string, string][] = [
    ...Object.keys(watch.repos).map((r): [string, string] => [r, `watch.repos[${JSON.stringify(r)}]`]),
    ...Object.entries(watch.owners).flatMap(([login, o]): [string, string][] => [[`${login}/*`, `watch.owners[${JSON.stringify(login)}]`], ...Object.keys(o.repos ?? {}).map((r): [string, string] => [r, `watch.owners[${JSON.stringify(login)}].repos[${JSON.stringify(r)}]`])]),
  ];
  return [[top, [['autonomy.actions', actions]]], ...entries.map(([repo, path]): Context => {
    const [owner, own] = actionsOf(watch, repo);
    return [autonomyOf(watch, repo) ?? top, [['autonomy.actions', actions], [`watch.owners[${JSON.stringify(repo.split('/')[0])}].autonomy.actions`, owner], [`${path}.autonomy.actions`, own]], repo.replace(/\/\*$/, ''), autonomyOf(watch, repo) !== undefined || owner !== undefined || own !== undefined];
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
// Two classes of action a's row in the user config doc of which the higher one answers looser, where that is: in every repository, or in the
// watch entry it names.
export type Disorder = { action: Action; lower: Risk; higher: Risk; of: string | null };
export const disorders = (doc: Record<string, unknown>, a: Action): Disorder[] => contextsOf(doc).flatMap(([level, layers, of = null]) => {
  const row = mergedRow(level, settingOf(doc).levels ?? {}, layers.map(([, l]) => l), a);
  return RISKS.flatMap((lower, i) => RISKS.slice(i + 1).filter((higher) => rankOf(row[higher], ANSWERS) < rankOf(row[lower], ANSWERS)).map((higher) => ({ action: a, lower, higher, of })));
});
const same = (a: Match, b: Match) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field, glob]) => b[field] === glob);
// The scope of action a in one context's layers, the most specific last: their block lists add up, the nearest allow list replaces.
export function scopeOf(a: Scoped, layers: (Overrides | undefined)[]): ActionScope {
  const rows = layers.map((l) => l?.[a]).filter((r): r is Exclude<RowSet, Answer> => isObject(r));
  const allow = rows.findLast((r) => r.allow !== undefined)?.allow;
  const block = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === undefined ? [] : [allow], block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
}
// The scope a thing must pass in every context of the user config doc and in the resolved one (current), as the guard cannot tell which
// repository a call reaches.
export const everywhere = (doc: Record<string, unknown>, a: Scoped, current: ActionScope): ActionScope => {
  const scopes = [current, ...contextsOf(doc).map(([level, layers]) => scopeOf(a, [settingOf(doc).levels?.[level], ...layers.map(([, l]) => l)]))];
  const block = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
};
export const isScoped = (a: Action): a is Scoped => a in MATCH_FIELDS;
// Whether some context of the user config doc asks where action a's row does not (for ready, answers stricter at all) or adds a list to its
// scope, which holds everywhere for an action the guard decides.
export const isGuarded = (a: Action): boolean => ([...GUARDED, 'ready'] as Action[]).includes(a);
export function isNarrowed(doc: Record<string, unknown>, a: Action, { row, scope }: { row: AnswerRow; scope: ActionScope }): boolean {
  if (!isGuarded(a)) return false;
  const { levels = {} } = settingOf(doc);
  const wide = isScoped(a) ? everywhere(doc, a, scope) : scope;
  const isStricter = (its: Answer, own: Answer) => (a === 'ready' ? stricter(its, own) !== own : its === 'ask' && own !== 'ask');
  return wide.block.length > scope.block.length || wide.allow.some((l) => JSON.stringify(l) !== JSON.stringify(scope.allow[0]))
    || contextsOf(doc).some(([nearest, layers]) => { const its = mergedRow(nearest, levels, layers.map(([, l]) => l), a); return RISKS.some((r) => (READ_AT[a] ?? r) === r && isStricter(its[r], row[r])); });
}
// What the user config doc answers for action a in every repository: the row that holds, the lists that scope it, narrowed (isNarrowed)
// and narrowable, whether a watch entry that sets its own autonomy may narrow it.
export function userRow(doc: Record<string, unknown>, a: Action): { row: AnswerRow; scope: ActionScope; narrowed: boolean; narrowable: boolean } {
  const { level = 'none', levels = {}, actions } = settingOf(doc);
  const row = mergedRow(level, levels, [actions], a), scope = isScoped(a) ? scopeOf(a, [levels[level], actions]) : { allow: [], block: [] };
  return { row, scope, narrowed: isNarrowed(doc, a, { row, scope }), narrowable: isGuarded(a) && contextsOf(doc).some(([, , , isOwn]) => isOwn) };
}
// Whether name may name an own level, which no built-in one is called.
export const isLevelName = (name: string): boolean => !BUILT_IN.includes(name) && /^[a-z][A-Za-z0-9-]{0,31}$/.test(name);
// The names of the user config's own levels.
export const ownLevels = (doc: Record<string, unknown>): string[] => { const levels = isObject(doc['autonomy']) ? doc['autonomy']['levels'] : undefined; return isObject(levels) ? Object.keys(levels).filter((name) => !name.startsWith('//')) : []; };
// Each action's name for a reader, the title of its setting.
export const ACTION_TITLES: Record<Action, string> = {
  questions: 'Decide worker questions', merge: 'Merges by itself', sensitivePaths: 'Merge sensitive paths', ciPaths: 'Merge CI changes',
  hookPaths: 'Merge hook changes', gatePaths: 'Merge gate changes', trustPaths: 'Merge access changes', providerPaths: 'Merge provider changes',
  supplyChainPaths: 'Merge update bot changes', closes: 'Close finished issues', removals: 'Close, delete or trim issues', cappedStop: 'Continue after a cap',
  release: 'Publish releases and tags', dispatch: 'Start other workflows', dependencies: 'Add new dependencies', configEdits: 'Change CedarLoom settings',
  ready: 'Mark issues ready', plans: 'Accept proposed plans',
};
