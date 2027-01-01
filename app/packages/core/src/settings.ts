import { ENTRY_KEYS } from '@cedarloom/config/setting-keys';
import { ANSWERS } from '@cedarloom/shared/ranks';
import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { ConfigLayer, type ConfigScope, SettingEffect, SettingScope } from './config.ts';
import type { Refusal } from './finding.ts';
import { isObject } from '@cedarloom/shared/is-object';

/** A node of `cedarloom config schema --json` (JSON Schema 2020-12): the keywords the Settings view reads. */
export interface SchemaNode {
  title?: string | undefined;
  type?: string | string[] | undefined;
  enum?: JsonValue[] | undefined;
  const?: JsonValue | undefined;
  properties?: Record<string, SchemaNode> | undefined;
  patternProperties?: Record<string, SchemaNode> | undefined;
  additionalProperties?: boolean | SchemaNode | undefined;
  propertyNames?: SchemaNode | undefined;
  required?: string[] | undefined;
  items?: SchemaNode | undefined;
  prefixItems?: SchemaNode[] | undefined;
  minItems?: number | undefined;
  default?: JsonValue | undefined;
  description?: string | undefined;
  oneOf?: SchemaNode[] | undefined;
  anyOf?: SchemaNode[] | undefined;
  $ref?: string | undefined;
  $defs?: Record<string, SchemaNode> | undefined;
  'x-scopes'?: SettingScope[] | undefined;
  'x-effect'?: SettingEffect[] | undefined;
  'x-project'?: SchemaNode | undefined;
  /** The form of host.json, whose keys the scope `host` writes. */
  'x-host'?: SchemaNode | undefined;
  'x-on-only'?: boolean | undefined;
  minimum?: number | undefined;
  maximum?: number | undefined;
  minLength?: number | undefined;
  pattern?: string | undefined;
  /** A secret, such as an extension's reply that carries a key: its field masks what is typed. */
  writeOnly?: boolean | undefined;
}

export const SchemaNode: z.ZodType<SchemaNode> = z.object({
  title: z.string().optional(),
  type: z.union([z.string(), z.array(z.string())]).optional(),
  enum: z.array(JsonValue).optional(),
  const: JsonValue.optional(),
  get properties() {
    return z.record(z.string(), SchemaNode).optional();
  },
  get patternProperties() {
    return z.record(z.string(), SchemaNode).optional();
  },
  get additionalProperties() {
    return z.union([z.boolean(), SchemaNode]).optional();
  },
  get propertyNames() {
    return SchemaNode.optional();
  },
  required: z.array(z.string()).optional(),
  get items() {
    return SchemaNode.optional();
  },
  get prefixItems() {
    return z.array(SchemaNode).optional();
  },
  minItems: z.number().optional(),
  default: JsonValue.optional(),
  description: z.string().optional(),
  get oneOf() {
    return z.array(SchemaNode).optional();
  },
  get anyOf() {
    return z.array(SchemaNode).optional();
  },
  $ref: z.string().optional(),
  get $defs() {
    return z.record(z.string(), SchemaNode).optional();
  },
  'x-scopes': z.array(SettingScope).optional(),
  'x-effect': z.array(SettingEffect).optional(),
  get 'x-project'() {
    return SchemaNode.optional();
  },
  get 'x-host'() {
    return SchemaNode.optional();
  },
  'x-on-only': z.boolean().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  minLength: z.number().optional(),
  pattern: z.string().optional(),
  writeOnly: z.boolean().optional(),
});

/** What CedarLoom does without the owner: allow, notify or ask. */
const Answer = z.enum(ANSWERS);

/**
 * The config files `cedarloom config show --json` names, each only where it exists, the repository of the local scope (null
 * outside one), the layer that decides each key it lists, by cedarloom's rules, and the answers it resolves per action and risk
 * class, which the setting autonomy gives; `host` is host.json, each key by its dotted path, or why the watcher refuses the file;
 * every other key it prints is a value in effect.
 */
export const ConfigFiles = z.looseObject({
  files: z.object({ user: z.string().optional(), project: z.string().optional() }),
  repo: z.string().nullable(),
  sources: z.record(z.string(), ConfigLayer),
  answers: z.record(z.string(), z.record(z.string(), Answer)),
  host: z.object({
    file: z.string(),
    settings: z.record(
      z.string(),
      z.object({ value: z.union([z.number(), z.string(), z.boolean()]), layer: z.enum(['host', 'default']) }),
    ),
    error: z.string().nullable(),
  }),
});

/** A config file's settings, or a repository's entry of the user config; JsonValue first refuses a "__proto__" member. */
export const SettingValues = JsonValue.pipe(z.record(z.string(), z.json()));
export type SettingValues = z.infer<typeof SettingValues>;

const PerScope = <T extends z.ZodType>(value: T) =>
  z.strictObject({ user: value, owner: value, local: value, project: value });

/**
 * The Settings view's read: the schema, each scope's settings with the secrets left out, the dotted keys of the secrets each
 * sets, the layer `cedarloom config show` names as deciding each key it lists, the value it resolves for each key whose default
 * other settings decide (autonomy.actions, each action's answers), the value in effect of each key it lists in its config's form,
 * the watched repository whose clone the read ran in, which the local and project scopes write, null without one, and host.json:
 * its path, what it sets, and why the watcher refuses it, else null.
 */
export const SettingsRead = z.strictObject({
  schema: SchemaNode,
  values: PerScope(SettingValues),
  hidden: PerScope(z.array(z.string())),
  sources: z.record(z.string(), ConfigLayer),
  resolved: z.record(z.string(), z.json()),
  inEffect: z.record(z.string(), z.json()),
  repo: z.string().nullable(),
  host: z.strictObject({ file: z.string(), values: SettingValues, error: z.string().nullable() }),
});
export type SettingsRead = z.infer<typeof SettingsRead>;

/** A clone's cedarloom.json as its last commit holds it, and as the main branch did at the last fetch: empty without the file, null where Git cannot tell. */
export const SharedFile = z.strictObject({ committed: SettingValues.nullable(), merged: SettingValues.nullable() });
export type SharedFile = z.infer<typeof SharedFile>;

/** A setting's path, its key's segments, without control characters; an owner/repo segment keeps its dots. */
const SettingPath = z
  .array(
    z
      .string()
      .min(1)
      .max(200)
      // The C0 and C1 controls as a range, which JSON Schema tools read, where \p{Cc} is not supported.
      // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
      .regex(/^[^\u0000-\u001f\u007f-\u009f]+$/),
  )
  .min(1)
  .max(12);

// The most characters a value takes as JSON, far below the length of a command line argument.
export const VALUE_MAX = 8192;

/** Sets a setting in a scope, or removes it with null. */
export const SettingSet = z.strictObject({ path: SettingPath, scope: SettingScope, value: JsonValue });
export type SettingSet = z.infer<typeof SettingSet>;

// These can hold a secret and config show never prints them: the view shows only whether a scope sets each, but the file one is read from.
const SECRET_SETTINGS: ReadonlySet<string> = new Set(['notify']);
// The credentials of a sandboxed worker, the secrets of the senders of alerts and the tokens of the chat bots, each named by a file, a command or an app.
const CREDENTIALS = ['workers', 'hooks', 'chat'];
// The keys other views own: the feature switches write features.
const NOT_SETTINGS: ReadonlySet<string> = new Set(['features']);
// Whether a path runs through an owners or repos entry of the user config to a key the owner or local scope holds as its own setting: only
// what the watcher reads of an entry is a setting of the user config.
const isOfSection = ([top, , key]: readonly string[]): boolean =>
  (top === 'owners' || top === 'repos') && key !== undefined && !ENTRY_KEYS.includes(key);
// Whether the top-level key `name` is a setting of `scope`: what the watcher reads of an entry is one of the user config, by the entry's path.
const isSettingOf = (scope: SettingScope, name: string): boolean =>
  !NOT_SETTINGS.has(name) && !((scope === 'owner' || scope === 'local') && ENTRY_KEYS.includes(name));
// A $ref chain longer than this is refused rather than followed.
const REF_HOPS = 32;

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

// The node a local $ref names, by its JSON pointer; the keys beside the $ref stay over it.
const resolved = (schema: SchemaNode, node: SchemaNode, hops = 0): SchemaNode => {
  const { $ref, ...rest } = node;
  if ($ref === undefined) return node;
  if (hops >= REF_HOPS || !$ref.startsWith('#/')) throw new RangeError(`unresolvable $ref ${$ref}`);
  let target: unknown = schema;
  for (const part of $ref.slice(2).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    target = isObject<JsonValue>(target) && Object.hasOwn(target, key) ? target[key] : undefined;
  }
  if (!isObject<JsonValue>(target)) throw new RangeError(`unresolvable $ref ${$ref}`);
  return { ...resolved(schema, target, hops + 1), ...rest };
};

// The patterns of a node's entries, comment keys (^//) left out, each compiled with u as JSON Schema reads them.
const patternsOf = (node: SchemaNode): [RegExp, SchemaNode][] =>
  Object.entries(node.patternProperties ?? {})
    .filter(([pattern]) => !pattern.startsWith('^//'))
    .map(([pattern, child]) => [new RegExp(pattern, 'u'), child]);

// A setting the view may edit whole: anything but an object of fixed keys; a map of entries, also one that spells some of its names
// out as the actions of cedarloom.json, is one.
const isField = (node: SchemaNode): boolean => node.properties === undefined || node.propertyNames !== undefined;

const fitsNames = (names: SchemaNode | undefined, key: string): boolean =>
  (names?.enum === undefined || names.enum.includes(key)) &&
  (names?.pattern === undefined || new RegExp(names.pattern, 'u').test(key));

// The node of a map's entry by its key: one that fits a pattern, else any other key propertyNames allows.
const entryAt = (node: SchemaNode, key: string): SchemaNode | undefined => {
  if (key === '__proto__' || key.startsWith('//')) return undefined;
  const fitting = patternsOf(node).find(([pattern]) => pattern.test(key))?.[1];
  if (fitting !== undefined) return fitting;
  const other = node.additionalProperties;
  return typeof other === 'object' && fitsNames(node.propertyNames, key) ? other : undefined;
};

// The entries of a map of key patterns that `value` holds.
const heldEntries = (node: SchemaNode, value: JsonValue | undefined) => {
  const patterns = patternsOf(node);
  return Object.entries(isObject<JsonValue>(value) ? value : {}).flatMap(([key, entry]) => {
    const child = own(node.properties, key) === undefined ? patterns.find(([pattern]) => pattern.test(key)) : undefined;
    return child === undefined ? [] : [{ key, entry, child: child[1] }];
  });
};

/** A setting of a scope as the Settings view shows it. */
export interface SettingField {
  path: string[];
  /** The scope it was read in; none for a setting of an extension. */
  scope?: SettingScope | undefined;
  node: SchemaNode;
  /** The scope's value; undefined when it sets none or the setting is a secret. */
  value: JsonValue | undefined;
  /** Whether the scope sets this secret, whose value the view never gets. */
  hidden: boolean;
  effects: SettingEffect[];
  /** The value that applies where no layer sets it, as `cedarloom config show` prints it; undefined where a layer does or it prints none. */
  resolved: JsonValue | undefined;
}

// The top-level key's node a scope reads: the project config's own form where the schema gives one.
const topNode = (schema: SchemaNode, top: SchemaNode, scope: SettingScope): SchemaNode =>
  resolved(schema, scope === 'project' && top['x-project'] !== undefined ? top['x-project'] : top);

/** The schema node of a top-level key as a scope reads it, with its description; undefined for a key the schema lacks. */
export const settingSection = (schema: SchemaNode, name: string, scope: ConfigScope): SchemaNode | undefined => {
  const top = own(schema.properties, name);
  return top === undefined ? undefined : topNode(schema, top, scope);
};

// The form of a scope's settings, what the scope holds and the secrets it sets: host.json has a form of its own.
const scopeOf = (
  { schema, values, host }: Pick<SettingsRead, 'schema' | 'values' | 'host'>,
  scope: SettingScope,
): { schema: SchemaNode; values: SettingValues } =>
  scope === 'host' ? { schema: schema['x-host'] ?? {}, values: host.values } : { schema, values: values[scope] };

// What applies of a key no layer sets.
const unsetValue = ({ resolved: decided, sources, inEffect }: SettingsRead, key: string): JsonValue | undefined =>
  own(decided, key) ?? (sources[key] === 'default' ? own(inEffect, key) : undefined);

// Whether a map's row holds the whole entry, as it is one value, takes one of several forms or has fixed keys it requires; any other
// entry has settings of its own.
const isRowEntry = ({ type, required, anyOf }: SchemaNode): boolean =>
  required !== undefined || anyOf !== undefined || type === 'string' || type === 'integer' || type === 'number';

// An owners or repos entry takes the effects of every key it can hold; its setting affects what its own key does.
const effectsAt = (schema: SchemaNode, [top, , key]: readonly string[], effects: SettingEffect[]): SettingEffect[] =>
  (top === 'owners' || top === 'repos') && key !== undefined
    ? (own(schema.properties, key)?.['x-effect'] ?? [])
    : effects;

/**
 * Each setting a scope may set, in schema order. A map is one field, and an entry the scope holds with settings of its own,
 * such as a watched repository, is listed by them after it.
 */
export const settingFields = (read: SettingsRead, scope: SettingScope): SettingField[] => {
  const { schema, values } = scopeOf(read, scope);
  const hidden = scope === 'host' ? [] : read.hidden[scope];
  const fields: SettingField[] = [];
  const walk = (node: SchemaNode, path: string[], value: JsonValue | undefined, effects: SettingEffect[]): void => {
    if (isField(node)) {
      const key = path.join('.');
      fields.push({
        path,
        scope,
        node: node.items === undefined ? node : { ...node, items: resolved(schema, node.items) },
        value,
        hidden: hidden.includes(key),
        effects: effectsAt(schema, path, effects),
        // The user config has keys of the same name.
        resolved: scope === 'host' ? undefined : unsetValue(read, key),
      });
    }
    // The names a map spells out are entries of it, which it holds itself.
    const named = Object.entries(isField(node) ? {} : (node.properties ?? {}));
    for (const [key, child] of named.filter(([name]) => !isOfSection([...path, name])))
      walk(resolved(schema, child), [...path, key], isObject<JsonValue>(value) ? own(value, key) : undefined, effects);
    for (const { key, entry, child } of heldEntries(node, value)) {
      const entryNode = resolved(schema, child);
      if (!isRowEntry(entryNode)) walk(entryNode, [...path, key], entry, effects);
    }
  };
  for (const [key, top] of Object.entries(schema.properties ?? {})) {
    if (!isSettingOf(scope, key) || !(top['x-scopes'] ?? []).includes(scope)) continue;
    walk(topNode(schema, top, scope), [key], own(values, key), top['x-effect'] ?? []);
  }
  return fields;
};

/** What a feature switch affects, as the schema marks `features.<name>` or a top-level section `<name>`. */
export const featureEffects = (schema: SchemaNode, feature: string): SettingEffect[] =>
  own(own(schema.properties, 'features')?.properties, feature)?.['x-effect'] ??
  own(schema.properties, feature)?.['x-effect'] ??
  [];

// The node of a fixed key: of `node`, or, for a map's entry such as an action, of a form of its value that is an object.
const fixedAt = (schema: SchemaNode, node: SchemaNode, key: string, isEntry: boolean): SchemaNode | undefined => {
  const fixed = own(node.properties, key);
  if (fixed !== undefined || !isEntry) return fixed;
  for (const form of node.anyOf ?? []) {
    const found = fixedAt(schema, resolved(schema, form), key, true);
    if (found !== undefined) return found;
  }
  return undefined;
};

// Whether cedarloom config set reads the entry key at `index` of a path back as this one. It splits a key at its dots, but takes an
// owner/repo name in repos up to the first segment that names a key of the repository's entry.
const isReadBack = (path: string[], index: number, entry: SchemaNode): boolean => {
  const key = path[index] ?? '';
  if (path[0] !== 'repos' || index !== 1 || !key.includes('/')) return !key.includes('.');
  return key.split('.').every((part) => own(entry.properties, part) === undefined);
};

// What the segments of a path up to one name: its schema node and value, whether it is a map's entry, and whether the path runs
// through an entry the scope does not hold yet.
interface Target {
  node: SchemaNode;
  value: JsonValue | undefined;
  isEntry: boolean;
  isNew: boolean;
}

// The target the segment at `index` names under the one before it, walking only own keys; null where nothing. A new entry of fixed
// keys, such as a watched repository, is written whole, so none of its keys is a target.
const targetUnder = (schema: SchemaNode, from: Target, path: string[], index: number): Target | null => {
  if (from.isNew && from.node.properties !== undefined) return null;
  const key = path[index] ?? '';
  const value = isObject<JsonValue>(from.value) ? own(from.value, key) : undefined;
  const fixed = fixedAt(schema, from.node, key, from.isEntry);
  if (fixed !== undefined)
    return key.includes('.') ? null : { node: resolved(schema, fixed), value, isEntry: false, isNew: from.isNew };
  const entry = entryAt(from.node, key);
  if (entry === undefined) return null;
  const node = resolved(schema, entry);
  return isReadBack(path, index, node)
    ? { node, value, isEntry: true, isNew: from.isNew || value === undefined }
    : null;
};

// What a path names from its top-level node in a scope's values; null where nothing.
const targetAt = (schema: SchemaNode, node: SchemaNode, path: string[], values: SettingValues): Target | null => {
  let target: Target | null = { node, value: own(values, path[0] ?? ''), isEntry: false, isNew: false };
  for (let index = 1; index < path.length && target !== null; index += 1)
    target = targetUnder(schema, target, path, index);
  return target;
};

// A nested object of leaf fields (such as grades.<agent>.<grade>) is set whole or removed with null, not a section or map container.
const isWholeEntry = (schema: SchemaNode, node: SchemaNode, path: string[]): boolean =>
  path.length >= 2 &&
  node.properties !== undefined &&
  patternsOf(node).length === 0 &&
  Object.values(node.properties)
    .map((child) => resolved(schema, child))
    .every((child) => isField(child) && patternsOf(child).length === 0);

/** Whether a scope writes the config of a repository, so only where one is picked. */
export const needsRepo = (scope: SettingScope): boolean => scope !== 'user' && scope !== 'host';

// Why a scope cannot take a top-level key here: the schema does not allow it there, a local or project scope without a
// repository; else null.
const scopeReason = (top: SchemaNode, scope: SettingScope, repo: string | null): string | null => {
  if (!(top['x-scopes'] ?? []).includes(scope)) return 'schema';
  if (needsRepo(scope) && repo === null) return 'no_repo';
  return null;
};

// Refusal for removing a feature override with null via /api/settings, else null.
const featureNullRefusal = (
  { schema, repo }: Pick<SettingsRead, 'schema' | 'repo'>,
  path: string[],
  scope: SettingScope,
  key: string,
): Refusal | null => {
  const feature = path.length === 2 ? own(own(schema.properties, 'features')?.properties, path[1] ?? '') : undefined;
  if (feature === undefined) return { code: 'setting.unknown', params: { key } };
  const reason = scopeReason(feature, scope, repo);
  return reason === null ? null : { code: 'config.scope', params: { key, scope, reason, layer: null } };
};

const isAllowedTarget = (schema: SchemaNode, node: SchemaNode, path: string[], value: JsonValue | undefined) =>
  isField(node) || ((value === null || isObject<JsonValue>(value)) && isWholeEntry(schema, node, path));

// Whether a path names an own rule of the guard, whose fields hold together: its examples are tried on what it matches.
const isOwnRule = ([section, rules, id, ...rest]: string[]): boolean =>
  section === 'guard' && rules === 'rules' && id?.startsWith('custom-') === true && rest.length === 0;

// Whether a target takes the value: as a field, or a map's entry of fixed keys, new as a whole object or removed; an own rule of the
// guard is also replaced as a whole. An entry the scope does not hold has nothing to remove, and a map that holds entries is not
// removed as a whole.
const takes = (schema: SchemaNode, target: Target, path: string[], value: JsonValue | undefined): boolean => {
  const { node, isEntry, isNew } = target;
  if (value === null && (isNew || heldEntries(node, target.value).length > 0)) return false;
  return (
    isAllowedTarget(schema, node, path, value) ||
    (isEntry && (isNew || (value !== null && isOwnRule(path)) ? isObject<JsonValue>(value) : value === null))
  );
};

/**
 * Why a setting may not go to `cedarloom config set` from the Settings view, else null: a key the schema does not name as a
 * field or nested entry (or feature override when removing with null), a map entry whose key does not fit or that
 * config set would read as another key, a key of a new entry of fixed keys, or a removal of an entry its scope does not hold
 * or of a map that holds entries; a scope the schema does not allow it in; a local or project scope without a repository.
 */
export const settingRefusal = (
  { repo, ...read }: Pick<SettingsRead, 'schema' | 'values' | 'host' | 'repo'>,
  { path, scope, value }: Pick<SettingSet, 'path' | 'scope'> & { value?: JsonValue },
): Refusal | null => {
  const { schema, values } = scopeOf(read, scope);
  const key = path.join('.');
  const name = path[0] ?? '';
  if (name === 'features' && value === null) return featureNullRefusal({ schema, repo }, path, scope, key);
  const top = isSettingOf(scope, name) ? own(schema.properties, name) : undefined;
  if (top === undefined) return { code: 'setting.unknown', params: { key } };
  const reason = scopeReason(top, scope, repo);
  if (reason !== null) return { code: 'config.scope', params: { key, scope, reason, layer: null } };
  const target = isOfSection(path) ? null : targetAt(schema, topNode(schema, top, scope), path, values);
  return target !== null && takes(schema, target, path, value) ? null : { code: 'setting.unknown', params: { key } };
};

/** The refusal of a value longer than a setting takes as JSON, else null. */
export const valueRefusal = ({ path, value }: Pick<SettingSet, 'path' | 'value'>): Refusal | null =>
  JSON.stringify(value).length > VALUE_MAX
    ? { code: 'setting.size', params: { key: path.join('.'), max: VALUE_MAX } }
    : null;

// Whether a value only names the file that holds the secret.
const isFile = (value: JsonValue): boolean =>
  isObject<JsonValue>(value) &&
  Object.keys(value).length === 1 &&
  typeof value['file'] === 'string' &&
  value['file'].startsWith('/');

// Whether a value lists chats that each name only their service and the file that holds the address.
const isFilesOfChats = (value: JsonValue): boolean =>
  Array.isArray(value) &&
  value.every((chat) => {
    if (!isObject<JsonValue>(chat)) return false;
    const { service, ...source } = chat;
    return typeof service === 'string' && /^[a-z-]+$/.test(service) && isFile(source);
  });

// The dotted keys a section of secrets sets, without those that name a file.
const secretKeys = (key: string, value: JsonValue): string[] =>
  isObject<JsonValue>(value)
    ? Object.entries(value).flatMap(([k, v]) => (isFile(v) || isFilesOfChats(v) ? [] : [`${key}.${k}`]))
    : [key];

/** Whether the top-level key `name` can hold secrets, of which the view knows only whether a scope sets them or the file they are in. */
export const isSecretSetting = (name: string): boolean => SECRET_SETTINGS.has(name);

// Whether a credential, or the key of its app, comes from a command, whose arguments can hold the secret.
const isByCommand = (source: JsonValue | undefined): boolean =>
  isObject<JsonValue>(source) &&
  (Object.hasOwn(source, 'command') || (isObject<JsonValue>(source['app']) && isByCommand(own(source['app'], 'key'))));

// The dotted keys below `key` of the credentials that come from a command.
const commandKeys = (key: string, value: JsonValue): string[] => {
  if (isByCommand(value)) return [key];
  return isObject<JsonValue>(value) ? Object.entries(value).flatMap(([k, v]) => commandKeys(`${key}.${k}`, v)) : [];
};

// `value` without what `hidden` names below `key`.
const without = (key: string, value: JsonValue, hidden: readonly string[]): JsonValue =>
  isObject<JsonValue>(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([k]) => !hidden.includes(`${key}.${k}`))
          .map(([k, v]) => [k, without(`${key}.${k}`, v, hidden)]),
      )
    : value;

/** A scope's settings with the secrets and the commands that print one left out, and the dotted keys of those it sets. */
export const withoutSecrets = (values: SettingValues): { values: SettingValues; hidden: string[] } => {
  const secrets = Object.entries(values).filter(([key]) => SECRET_SETTINGS.has(key));
  const hidden = [
    ...secrets.flatMap(([key, value]) => secretKeys(key, value)),
    ...CREDENTIALS.flatMap((key) => commandKeys(key, values[key] ?? null)),
  ];
  const shown = Object.entries(values).filter(([key]) => !hidden.includes(key));
  return { values: Object.fromEntries(shown.map(([key, value]) => [key, without(key, value, hidden)])), hidden };
};
