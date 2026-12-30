import {
  ChoiceRisk,
  type ConfigLayer,
  type ConfigScope,
  EntrySetting,
  isComment,
  type JsonValue,
  type ProjectSettings,
  reviewedRisks,
  rowObject,
  setsAnswer,
  type SettingField,
  settingFields,
  type SettingOverrides,
  type SettingsRead,
} from '@cedarloom/core';

/** Where a change for an organization or a project is saved, as `cedarloom config set --scope` names it. */
export type Place = 'owner' | 'local' | 'project';

/** The value that applies once a config no longer sets a setting, undefined where only cedarloom knows it, and the layer it comes from. */
export interface Back {
  value: JsonValue | undefined;
  origin: ConfigLayer | 'level';
}

/** A setting of a project or an organization: its value in effect, the layer it comes from and what the picked place holds. */
export interface SettingRow {
  id: string;
  title: string | undefined;
  /** The setting as the picked place holds it; null where that place cannot hold it. */
  field: SettingField | null;
  description: string | undefined;
  value: JsonValue | undefined;
  origin: ConfigLayer;
  /** The setting of the owners or repos entry a change writes; null for one a config scope holds. */
  entry: EntrySetting | null;
  /** The value cedarloom.json of the local copy sets, where another one is in effect. */
  copy?: JsonValue | undefined;
  back: Back;
  /** The organization's tighter limit, which is the value in force. */
  limit?: number;
}

/** Whether a value is an object of keys, so neither null nor a list. */
export const isObject = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value at `path`, undefined where `from` holds none. */
export const valueAt = (from: JsonValue | undefined, path: readonly string[]): JsonValue | undefined =>
  path.reduce<JsonValue | undefined>((at, key) => (isObject(at) && Object.hasOwn(at, key) ? at[key] : undefined), from);

/** Whether one of two dotted keys is the other or holds it. */
export const covers = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** Whether the Triggers page edits the setting: each of a trigger's but waitHours, which its form does not hold. */
export const onTriggersPage = ({ path }: SettingField): boolean =>
  path[0] === 'flow' && path[1] === 'triggers' && path.at(-1) !== 'waitHours';

const idOf = ({ path }: SettingField): string => path.join('.');

// The settings that pick the flow of a ticket, or of another run that may review.
const PICKS_FLOW = /^flow\.(?:default$|select|batch\.flow|triggers\..+\.flow$)/;

/**
 * The risks a flow with a review can run for by the configs `read` holds, the only ones whose gates change a ticket; all once one of
 * `others`, whose values this page does not know, picks a flow itself.
 */
export const reviewedNow = (
  { values: { project, local, owner, user } }: Pick<SettingsRead, 'values'>,
  others: SettingOverrides['overrides'],
): readonly ChoiceRisk[] =>
  others.some(({ key }) => PICKS_FLOW.test(key))
    ? ChoiceRisk.options
    : reviewedRisks(project['flow'], ...[local, owner, user].map(({ flow }) => flow));

// The user config with an empty entry at `path` where it has none, so its settings are listed as those of one that has.
const withEntry = (from: JsonValue | undefined, [key, ...rest]: readonly string[]): JsonValue => {
  const at = isObject(from) ? from : {};
  return key === undefined ? at : { ...at, [key]: withEntry(at[key], rest) };
};

// What the watcher reads of the owners or repos entry at `path`, by name.
const entryFields = (read: SettingsRead, path: readonly string[]): Map<EntrySetting, SettingField> => {
  const user = withEntry(read.values.user, path);
  const fields = settingFields({ ...read, values: { ...read.values, user: isObject(user) ? user : {} } }, 'user');
  return new Map(
    fields.flatMap((field) => {
      const own = field.path.slice(path.length);
      const name = EntrySetting.safeParse(own.join('.'));
      if (!name.success || !path.every((key, at) => field.path[at] === key)) return [];
      return [[name.data, { ...field, path: own }] as const];
    }),
  );
};

// The guard rules that hold of those `held`, the most specific last: an entry changes the rule of its id before it, but a rule of one's own given
// whole stands beside another of its id.
const rulesOf = (held: readonly JsonValue[]): Record<string, JsonValue> => {
  const all: Record<string, JsonValue> = {};
  for (const [at, rules] of held.filter(isObject).entries())
    for (const [id, entry] of Object.entries(rules).filter(([one]) => !isComment(one))) {
      const under = all[id];
      const whole = valueAt(under, ['match']) !== undefined && valueAt(entry, ['match']) !== undefined;
      all[whole ? `${id} ${at}` : id] = {
        ...(whole || !isObject(under) ? {} : under),
        ...(isObject(entry) ? entry : {}),
      };
    }
  return all;
};

// The first of `layers` that holds a value at `path`, and the value; of the guard rules, which add up, those of all of them.
const heldBy = (
  read: SettingsRead,
  layers: readonly ConfigScope[],
  path: readonly string[],
): { value: JsonValue; origin: ConfigLayer } | undefined => {
  for (const origin of layers) {
    const value = valueAt(read.values[origin], path);
    if (value === undefined) continue;
    if (path.join('.') !== 'guard.rules') return { value, origin };
    const held = layers.flatMap((layer) => valueAt(read.values[layer], path) ?? []);
    return { value: rulesOf(held.toReversed()), origin };
  }
  return undefined;
};

// The value in effect of a setting and its layer: as cedarloom resolved it where one of `layers`, the user config or the
// default decides it, else the value of the first of them that holds one.
const inEffect = (
  read: SettingsRead,
  layers: readonly Place[],
  { path, node }: Pick<SettingField, 'path' | 'node'>,
) => {
  const id = path.join('.');
  const source = read.sources[id];
  const resolved = read.inEffect[id];
  const decides = source === 'default' || source === 'user' || layers.some((layer) => layer === source);
  if (source !== undefined && decides && resolved !== undefined) return { value: resolved, origin: source };
  return heldBy(read, [...layers, 'user'], path) ?? { value: node.default, origin: 'default' as const };
};

// The configs that decide a setting once the one named no longer sets it, the first that does.
const BELOW: Record<ConfigScope, readonly ConfigScope[]> = {
  project: ['local', 'owner', 'user'],
  local: ['project', 'owner', 'user'],
  owner: ['user'],
  user: [],
};

/** What applies of the setting at `path` once `scope` no longer sets it; `fallback` is its default. */
export const backFrom = (
  read: SettingsRead,
  scope: ConfigScope,
  path: readonly string[],
  fallback: JsonValue | undefined,
): Back => heldBy(read, BELOW[scope], path) ?? { value: fallback, origin: 'default' };

/** Whether the setting at `path` stands in the owners or repos entry of an organization or a repository. */
export const isInEntry = ([top, , key]: readonly string[]): boolean =>
  (top === 'owners' || top === 'repos') && key !== undefined;

// The name of the map's entry the setting at `path` stands in: a repository, an organization, a tool or a trigger.
const entryName = (path: readonly string[]): string | undefined => {
  if (isInEntry(path)) return path[1];
  const [top, map, entry, key] = path;
  return key !== undefined && ['guard.tools', 'flow.triggers'].includes(`${top}.${map}`) ? entry : undefined;
};

/** A setting's name, after that of the map's entry it stands in, as each entry has settings of the same name. */
export const titleOf = ({ path, node: { title } }: Pick<SettingField, 'path' | 'node'>): string | undefined => {
  const entry = entryName(path);
  return entry === undefined || title === undefined ? title : `${entry}: ${title}`;
};

// Whether the setting is a part of a guard rule of one's own, which a page only counts.
const isOwnRule = ({ path }: SettingField): boolean => path.join('.').startsWith('guard.rules.custom-');

// The top-level keys the watcher reads of an entry, and limits, which cedarloom.json holds for the entry's.
const ENTRY_KEYS = new Set(['path', 'limits', ...EntrySetting.options.map((name) => name.split('.')[0])]);
const isEntryKey = ({ path: [top] }: SettingField): boolean => ENTRY_KEYS.has(top);

// Every setting but what the watcher reads of an entry, which entryFields lists, models, which have their own cards, the parts of own guard rules and what the Triggers page edits, that one of the `places` may hold, in schema order.
const scopeRows = (
  read: SettingsRead,
  { places, layers, place }: { places: readonly Place[]; layers: readonly Place[]; place: Place },
): SettingRow[] => {
  const held = new Map(settingFields(read, place).map((field) => [idOf(field), field]));
  const all = new Map<string, SettingField>();
  for (const one of places)
    for (const field of settingFields(read, one)) if (!all.has(idOf(field))) all.set(idOf(field), field);
  const order = Object.keys(read.schema.properties ?? {});
  const rank = ({ path }: SettingField): number => order.indexOf(path[0] ?? '');
  return [...all]
    .filter(
      ([, field]) => field.path[0] !== 'models' && !onTriggersPage(field) && !isOwnRule(field) && !isEntryKey(field),
    )
    .toSorted(([, a], [, b]) => rank(a) - rank(b))
    .map(([id, any]) => {
      const { value, origin } = inEffect(read, layers, any);
      const back = backFrom(read, place, any.path, any.node.default);
      const field = held.get(id) ?? null;
      const { description } = any.node;
      return { id, title: titleOf(any), field, description, entry: null, value, origin, back };
    });
};

/** The value in effect of the setting `id` for a clone, its default where none sets it; undefined for no setting. */
export const effectiveAt = (read: SettingsRead, id: string): JsonValue | undefined => {
  const field = settingFields(read, 'user').find((one) => one.path.join('.') === id);
  return field === undefined ? undefined : inEffect(read, ['project', 'local', 'owner'], field).value;
};

// The key of cedarloom.json that sets the same as a setting of the entry.
const IN_PROJECT: Partial<Record<EntrySetting, string>> = {
  priority: 'priority',
  'autonomy.level': 'autonomy.level',
  'autonomy.actions': 'autonomy.actions',
  maxWorkers: 'limits.maxWorkers',
  maxOpenPullRequests: 'limits.maxOpenPullRequests',
};

// An action's row with one of a more specific layer over it, whose answer replaces the one below whole.
const rowOver = (under: JsonValue | undefined, over: JsonValue): JsonValue => {
  if (under === undefined || !isObject(over)) return over;
  const { answer: _answer, upTo: _upTo, ...lists } = rowObject(under);
  return { ...(setsAnswer(over) ? lists : rowObject(under)), ...over };
};

// The actions the user config and then each of `held` set, the later ones over the earlier, action by action.
const actionsOf = (read: SettingsRead, held: readonly (JsonValue | undefined)[]): JsonValue | undefined => {
  const set = [valueAt(read.values.user, ['autonomy', 'actions']), ...held].filter(isObject);
  if (set.length === 0) return undefined;
  const all: Record<string, JsonValue> = {};
  for (const layer of set) for (const [action, over] of Object.entries(layer)) all[action] = rowOver(all[action], over);
  return all;
};

// The entry of the organization in the user config, by its name there in any case; undefined without one.
const ownerAt = (read: SettingsRead, owner: string): string[] | undefined => {
  const owners = valueAt(read.values.user, ['owners']);
  const login = Object.keys(isObject(owners) ? owners : {}).find((key) => key.toLowerCase() === owner.toLowerCase());
  return login === undefined ? undefined : ['owners', login];
};

// What the organization of the repository's `entry` sets for each of its repositories; its limits count all of them together, so
// they are not a repository's.
const ofOwner = (read: SettingsRead, [, repo = '']: readonly string[], name: string): JsonValue | undefined => {
  const at = ownerAt(read, repo.split('/')[0] ?? '');
  return at === undefined || name === 'maxWorkers' || name === 'maxOpenPullRequests' || name === 'maxTokensPerWeek'
    ? undefined
    : valueAt(read.values.user, [...at, ...name.split('.')]);
};

/** What applies of a setting of the user config or host.json once it is not set: in an owners or repos entry the owner's, then the user config's. */
export const appliesWithout = (
  read: SettingsRead,
  { path, node }: Pick<SettingField, 'path' | 'node'>,
): JsonValue | undefined => {
  if (node.default !== undefined || !isInEntry(path)) return node.default ?? read.resolved[path.join('.')];
  const { user } = read.values;
  const own = path.slice(2);
  const isRepo = path[0] === 'repos';
  const owner = isRepo ? ofOwner(read, path, own.join('.')) : undefined;
  if (own.join('.') !== 'workMode') return owner ?? valueAt(user, own);
  // Without a work mode the watcher polls only a repository with a path.
  return owner ?? (isRepo && valueAt(user, [...path.slice(0, 2), 'path']) !== undefined ? undefined : 'off');
};

// The value and layer of a setting of a repository's entry, whose own value reads as set here, not as the user config's.
const entryInEffect = (
  read: SettingsRead,
  { settings }: ProjectSettings,
  entry: readonly string[],
  name: EntrySetting,
): { value: JsonValue | undefined; origin: ConfigLayer } => {
  const own = valueAt(read.values.user, [...entry, ...name.split('.')]);
  const owner = ofOwner(read, entry, name);
  const nearest = owner === undefined ? undefined : 'owner';
  if (name === 'autonomy.actions') {
    const user = forAll(read, name) === undefined ? 'default' : 'user';
    return { value: actionsOf(read, [owner, own]), origin: own === undefined ? (nearest ?? user) : 'local' };
  }
  const { value, layer } = settings[name];
  // A project config only narrows an entry.
  if (layer === 'project') return { value, origin: layer };
  return { value, origin: own === undefined ? (nearest ?? layer) : 'local' };
};

// The keys of an entry that the user config also sets for every repository.
const forAll = (read: SettingsRead, name: EntrySetting): JsonValue | undefined =>
  name === 'autonomy.level' || name === 'autonomy.actions' || name === 'session' || name === 'maxOpenPullRequests'
    ? valueAt(read.values.user, name.split('.'))
    : undefined;

// The default of a setting of an entry: the open pull requests of the whole machine hold where an entry sets none.
const defaultOf = (read: SettingsRead, name: EntrySetting, node: SettingField['node']): JsonValue | undefined =>
  name === 'maxOpenPullRequests' ? read.schema.properties?.[name]?.default : node.default;

// What applies of a setting of a repository's `entry` once `place` no longer sets it: the entry's own under one of cedarloom.json, then
// the organization's, the user config's and the default.
const entryBack = (
  read: SettingsRead,
  entry: readonly string[],
  { name, node, place }: { name: EntrySetting; node: SettingField['node']; place: 'local' | 'project' },
): Back => {
  const under: [ConfigLayer, JsonValue | undefined][] = [
    ['local', place === 'project' ? valueAt(read.values.user, [...entry, ...name.split('.')]) : undefined],
    ['owner', ofOwner(read, entry, name)],
    ['user', forAll(read, name)],
  ];
  const [origin, value] = under.find(([, held]) => held !== undefined) ?? ['default', defaultOf(read, name, node)];
  return { value, origin };
};

// The limits of an organization that count all its repositories together.
const SHARED_LIMITS: ReadonlySet<string> = new Set(['maxWorkers', 'maxOpenPullRequests', 'maxTokensPerWeek']);

// A repository's limit as it counts: its organization's where that is tighter.
const underLimit = (
  read: SettingsRead,
  [, repo = '']: readonly string[],
  name: EntrySetting,
  held: Pick<SettingRow, 'value' | 'origin'>,
): Pick<SettingRow, 'value' | 'origin' | 'limit'> => {
  const at = SHARED_LIMITS.has(name) ? ownerAt(read, repo.split('/')[0] ?? '') : undefined;
  const limit = at === undefined ? undefined : valueAt(read.values.user, [...at, name]);
  return typeof limit === 'number' && (typeof held.value !== 'number' || limit < held.value)
    ? { value: limit, origin: 'owner', limit }
    : held;
};

/** Whether an organization or a project sets the row `id` itself: in its `entry` of the user config or in one of its `layers`. */
export const setHere = (
  read: SettingsRead,
  entry: readonly string[] | null,
  layers: readonly Place[],
  id: string,
): boolean => {
  const name = EntrySetting.safeParse(id);
  const inConfig = (name.success ? IN_PROJECT[name.data] : undefined) ?? id;
  return (
    (entry !== null && valueAt(read.values.user, [...entry, ...id.split('.')]) !== undefined) ||
    layers.some((layer) => valueAt(read.values[layer], inConfig.split('.')) !== undefined)
  );
};

/**
 * Every setting of the watched repository `project` reads, as a change at `place` finds it. `read` is of its clone, or of
 * the user config alone without one, which leaves only the settings the watcher reads.
 */
export const projectRows = (read: SettingsRead, project: ProjectSettings, place: 'local' | 'project'): SettingRow[] => {
  const entry = project.settings.workMode.key.slice(0, -1);
  const inProject = new Map(
    (read.repo === null ? [] : settingFields(read, 'project')).map((field) => [idOf(field), field]),
  );
  const entries = [...entryFields(read, entry)].map(([name, field]): SettingRow => {
    const { value, origin } = entryInEffect(read, project, entry, name);
    const copy = valueAt(read.values.project, (IN_PROJECT[name] ?? name).split('.'));
    const back = entryBack(read, entry, { name, node: field.node, place });
    const { title, description } = field.node;
    const shown = { id: name, title, description, back, ...underLimit(read, entry, name, { value, origin }) };
    if (place === 'local') return Object.assign(shown, { field, entry: name, copy: copy === value ? undefined : copy });
    const held = inProject.get(IN_PROJECT[name] ?? '') ?? null;
    return Object.assign(shown, { field: held, entry: null, copy: copy === value ? undefined : copy });
  });
  if (read.repo === null) return entries;
  const layers = ['project', 'local', 'owner'] as const;
  const places = ['local', 'project'] as const;
  const rows = [...entries, ...scopeRows(read, { places, layers, place })];
  // A setting the two places hold in another form, as the path limits whole and by limit, shows in the form of the picked one.
  const held = rows.filter(({ field }) => field !== null);
  return rows.filter((row) => row.field !== null || !held.some(({ id }) => covers(id, row.id)));
};

/** The path of the organization's entry in the user config; null for one not watched as a whole, whose entry sets no work mode. */
export const ownerEntry = (read: SettingsRead, owner: string): string[] | null => {
  const at = ownerAt(read, owner);
  return at !== undefined && valueAt(read.values.user, [...at, 'workMode']) !== undefined ? at : null;
};

/**
 * Every setting of the organization `owner` for all its repositories. `read` is of a clone of one of them, or of the user
 * config alone without one, which leaves only the settings the watcher reads; an organization not watched as a whole has none.
 */
export const ownerRows = (read: SettingsRead, owner: string): SettingRow[] => {
  const path = ownerEntry(read, owner);
  const entries = [...(path === null ? [] : entryFields(read, path))].map(([name, field]): SettingRow => {
    const user = forAll(read, name);
    const own = field.value;
    const origin = user === undefined ? 'default' : 'user';
    const under = user ?? defaultOf(read, name, field.node);
    return {
      id: name,
      title: field.node.title,
      field,
      description: field.node.description,
      entry: name,
      value: name === 'autonomy.actions' ? actionsOf(read, [own]) : (own ?? under),
      origin: own === undefined ? origin : 'owner',
      back: { value: under, origin },
    };
  });
  const only = { places: ['owner'], layers: ['owner'], place: 'owner' } as const;
  return read.repo === null ? entries : [...entries, ...scopeRows(read, only)];
};
