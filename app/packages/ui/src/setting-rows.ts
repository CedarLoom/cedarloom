import {
  ChoiceRisk,
  type ConfigLayer,
  type ConfigScope,
  EntrySetting,
  type JsonValue,
  type ProjectSettings,
  type SettingField,
  settingFields,
  type SettingsRead,
} from '@cedarloom/core';

/** Where a change on a project's or an organization's page is saved, as `cedarloom config set --scope` names it. */
export type Place = 'owner' | 'local' | 'project';

/** The groups of a project's settings, in the order they show. */
export const SETTING_GROUPS = ['work', 'merging', 'flows', 'models', 'features', 'other'] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

// The group of a setting by its first key; a key not named here, such as a new one, is in `other`.
const GROUP_OF: Partial<Record<string, SettingGroup>> = {
  workMode: 'work',
  priority: 'work',
  maxWorkers: 'work',
  maxOpenPullRequests: 'work',
  session: 'work',
  areas: 'work',
  limits: 'work',
  mode: 'work',
  needsHuman: 'merging',
  actions: 'merging',
  merge: 'merging',
  branchRules: 'merging',
  sensitivePaths: 'merging',
  generated: 'merging',
  ownerPaths: 'merging',
  trustedAuthors: 'merging',
  reviewBots: 'merging',
  reviewSpecs: 'merging',
  reviewFindings: 'merging',
  stacks: 'merging',
  resumeOnReply: 'merging',
  gate: 'merging',
  flow: 'flows',
  alerts: 'flows',
  decisions: 'flows',
  dispatchWorkflows: 'flows',
  models: 'models',
  features: 'features',
};

/** The group a top-level key of the config, or a setting of a `watch` entry, shows in. */
const groupOf = (key: string): SettingGroup => (Object.hasOwn(GROUP_OF, key) ? GROUP_OF[key] : undefined) ?? 'other';

/** The value that applies once a config no longer sets a setting, undefined where only cedarloom knows it, and the layer it comes from. */
export interface Back {
  value: JsonValue | undefined;
  origin: ConfigLayer;
}

/** A setting of a project or an organization: its value in effect, the layer it comes from and what the picked place holds. */
export interface SettingRow {
  id: string;
  group: SettingGroup;
  /**
   * The setting as the picked place holds it; null where that place cannot hold it or, for a setting of the `watch` entry, the
   * user config decides it for every repository.
   */
  field: SettingField | null;
  description: string | undefined;
  value: JsonValue | undefined;
  origin: ConfigLayer;
  /** The setting of the `watch` entry a change writes, or that the user config decides for every one; null for one a config scope holds. */
  entry: EntrySetting | null;
  /** The value cedarloom.json of the local copy sets, where another one is in effect. */
  copy?: JsonValue | undefined;
  back: Back;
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

// The user config with an empty entry at `path` where it has none, so its settings are listed as those of one that has.
const withEntry = (from: JsonValue | undefined, [key, ...rest]: readonly string[]): JsonValue => {
  const at = isObject(from) ? from : {};
  return key === undefined ? at : { ...at, [key]: withEntry(at[key], rest) };
};

// The settings of the `watch` entry at `path` by name.
const entryFields = (read: SettingsRead, path: readonly string[]): Map<EntrySetting, SettingField> => {
  const user = withEntry(read.values.user, path);
  const fields = settingFields({ ...read, values: { ...read.values, user: isObject(user) ? user : {} } }, 'user');
  return new Map(
    fields.flatMap((field) => {
      const name = EntrySetting.safeParse(field.path.at(-1));
      if (!name.success || field.path.length !== path.length + 1 || !path.every((key, at) => field.path[at] === key))
        return [];
      return [[name.data, { ...field, path: [name.data] }] as const];
    }),
  );
};

// The first of `layers` that holds a value at `path`, and the value.
const heldBy = (
  read: SettingsRead,
  layers: readonly ConfigScope[],
  path: readonly string[],
): { value: JsonValue; origin: ConfigLayer } | undefined => {
  for (const origin of layers) {
    const value = valueAt(read.values[origin], path);
    if (value !== undefined) return { value, origin };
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

// Every setting but models, which have their own cards, and what the Triggers page edits, that one of the `places` may hold, in schema order.
const scopeRows = (
  read: SettingsRead,
  { places, layers, place }: { places: readonly Place[]; layers: readonly Place[]; place: Place },
  taken: ReadonlySet<string>,
): SettingRow[] => {
  const held = new Map(settingFields(read, place).map((field) => [idOf(field), field]));
  const all = new Map<string, SettingField>();
  for (const one of places)
    for (const field of settingFields(read, one)) if (!all.has(idOf(field))) all.set(idOf(field), field);
  const order = Object.keys(read.schema.properties ?? {});
  const rank = ({ path }: SettingField): number => order.indexOf(path[0] ?? '');
  return [...all]
    .filter(([id, field]) => field.path[0] !== 'models' && !onTriggersPage(field) && !taken.has(id))
    .toSorted(([, a], [, b]) => rank(a) - rank(b))
    .map(([id, any]) => {
      const { value, origin } = inEffect(read, layers, any);
      const group = groupOf(any.path[0] ?? '');
      const back = backFrom(read, place, any.path, any.node.default);
      const field = held.get(id) ?? null;
      return { id, group, field, description: any.node.description, entry: null, value, origin, back };
    });
};

// The key of cedarloom.json that sets the same as a setting of the `watch` entry.
const IN_PROJECT: Partial<Record<EntrySetting, string>> = {
  priority: 'priority',
  needsHuman: 'needsHuman',
  maxWorkers: 'limits.maxWorkers',
  maxOpenPullRequests: 'limits.maxOpenPullRequests',
};

// An action's answers with those of a more specific layer over them; one answer stands for every risk.
const answers = (under: JsonValue | undefined, over: JsonValue): JsonValue =>
  under === undefined || !isObject(over)
    ? over
    : { ...(isObject(under) ? under : Object.fromEntries(ChoiceRisk.options.map((risk) => [risk, under]))), ...over };

// The actions the user config and then each of `held` set, the later ones over the earlier, action by action and risk by risk.
const actionsOf = (read: SettingsRead, held: readonly (JsonValue | undefined)[]): JsonValue | undefined => {
  const set = [read.values.user['actions'], ...held].filter(isObject);
  if (set.length === 0) return undefined;
  const all: Record<string, JsonValue> = {};
  for (const layer of set) for (const [action, over] of Object.entries(layer)) all[action] = answers(all[action], over);
  return all;
};

// What the organization of the repository's `entry` sets for each of its repositories: its entry is the one that holds repos, and
// its limits count all its repositories together, so neither is a repository's.
const ofOwner = (read: SettingsRead, entry: readonly string[], name: EntrySetting): JsonValue | undefined =>
  entry.length > 3 && name !== 'maxWorkers' && name !== 'maxOpenPullRequests'
    ? valueAt(read.values.user, [...entry.slice(0, -2), name])
    : undefined;

// The value and layer of a setting of a repository's `watch` entry, whose own value reads as set here, not as the user config's.
const entryInEffect = (
  read: SettingsRead,
  { settings }: ProjectSettings,
  entry: readonly string[],
  name: EntrySetting,
): { value: JsonValue | undefined; origin: ConfigLayer } => {
  const own = valueAt(read.values.user, [...entry, name]);
  const owner = ofOwner(read, entry, name);
  const nearest = owner === undefined ? undefined : 'owner';
  if (name === 'actions') {
    const user = read.values.user['actions'] === undefined ? 'default' : 'user';
    return { value: actionsOf(read, [owner, own]), origin: own === undefined ? (nearest ?? user) : 'local' };
  }
  const { value, layer } = settings[name];
  // A project config only narrows an entry.
  if (layer === 'project' || forEvery(read, name)) return { value, origin: layer };
  return { value, origin: own === undefined ? (nearest ?? layer) : 'local' };
};

// The keys of a `watch` entry that the user config also sets for every repository.
const forAll = (read: SettingsRead, name: EntrySetting): JsonValue | undefined =>
  name === 'needsHuman' || name === 'actions' || name === 'session' || name === 'maxOpenPullRequests'
    ? read.values.user[name]
    : undefined;

// The default of a setting of a `watch` entry: the open pull requests of the whole machine hold where an entry sets none.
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
    ['local', place === 'project' ? valueAt(read.values.user, [...entry, name]) : undefined],
    ['owner', ofOwner(read, entry, name)],
    ['user', forAll(read, name)],
  ];
  const [origin, value] = under.find(([, held]) => held !== undefined) ?? ['default', defaultOf(read, name, node)];
  return { value, origin };
};

// Whether the user config decides `name` for every repository, over their entries.
const forEvery = (read: SettingsRead, name: EntrySetting): boolean =>
  name === 'needsHuman' && read.values.user['needsHuman'] !== undefined;

/**
 * Every setting of the watched repository `project` reads, as a change at `place` finds it. `read` is of its clone, or of
 * the user config alone without one, which leaves only the settings of its `watch` entry.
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
    const shown = { id: name, group: groupOf(name), description: field.node.description, value, origin, back };
    if (forEvery(read, name)) return Object.assign(shown, { field: null, entry: name });
    if (place === 'local') return Object.assign(shown, { field, entry: name, copy: copy === value ? undefined : copy });
    const held = inProject.get(IN_PROJECT[name] ?? '') ?? null;
    return Object.assign(shown, { field: held, entry: null, copy: copy === value ? undefined : copy });
  });
  if (read.repo === null) return entries;
  const layers = ['project', 'local', 'owner'] as const;
  const places = ['local', 'project'] as const;
  const rows = [...entries, ...scopeRows(read, { places, layers, place }, new Set(Object.values(IN_PROJECT)))];
  // A setting the two places hold in another form, as actions whole and by action, shows in the form of the picked one.
  const held = rows.filter(({ field }) => field !== null);
  return rows.filter((row) => row.field !== null || !held.some(({ id }) => covers(id, row.id)));
};

/** The path of the organization's `watch` entry in the user config; null for one not watched as a whole. */
export const ownerEntry = (read: SettingsRead, owner: string): string[] | null => {
  const owners = valueAt(read.values.user, ['watch', 'owners']);
  const login = Object.keys(isObject(owners) ? owners : {}).find((key) => key.toLowerCase() === owner.toLowerCase());
  return login === undefined ? null : ['watch', 'owners', login];
};

/**
 * Every setting of the organization `owner` for all its repositories. `read` is of a clone of one of them, or of the user
 * config alone without one, which leaves only the settings of its `watch` entry; an organization not watched as a whole has none.
 */
export const ownerRows = (read: SettingsRead, owner: string): SettingRow[] => {
  const path = ownerEntry(read, owner);
  const entries = [...(path === null ? [] : entryFields(read, path))].map(([name, field]): SettingRow => {
    const user = forAll(read, name);
    const own = forEvery(read, name) ? undefined : field.value;
    const origin = user === undefined ? 'default' : 'user';
    const under = user ?? defaultOf(read, name, field.node);
    return {
      id: name,
      group: groupOf(name),
      field: forEvery(read, name) ? null : field,
      description: field.node.description,
      entry: name,
      value: name === 'actions' ? actionsOf(read, [own]) : (own ?? under),
      origin: own === undefined ? origin : 'owner',
      back: { value: under, origin },
    };
  });
  const only = { places: ['owner'], layers: ['owner'], place: 'owner' } as const;
  return read.repo === null ? entries : [...entries, ...scopeRows(read, only, new Set())];
};

/** Whether a setting's key or description holds every character of `query` in a row, in any case. */
export const matches = (query: string, ...texts: (string | undefined)[]): boolean => {
  const needle = query.trim().toLowerCase();
  return needle === '' || texts.some((text) => text?.toLowerCase().includes(needle) === true);
};
