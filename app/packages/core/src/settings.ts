import { ANSWERS } from '@cedarloom/shared/ranks';
import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { ConfigLayer, ConfigScope, SettingEffect } from './config.ts';
import type { Refusal } from './finding.ts';

/** A node of `cedarloom config schema --json` (JSON Schema 2020-12): the keywords the Settings view reads. */
export interface SchemaNode {
  type?: string | string[] | undefined;
  enum?: JsonValue[] | undefined;
  properties?: Record<string, SchemaNode> | undefined;
  patternProperties?: Record<string, SchemaNode> | undefined;
  required?: string[] | undefined;
  items?: SchemaNode | undefined;
  default?: JsonValue | undefined;
  description?: string | undefined;
  oneOf?: SchemaNode[] | undefined;
  anyOf?: SchemaNode[] | undefined;
  $ref?: string | undefined;
  $defs?: Record<string, SchemaNode> | undefined;
  'x-scopes'?: ConfigScope[] | undefined;
  'x-effect'?: SettingEffect[] | undefined;
  'x-project'?: SchemaNode | undefined;
  'x-on-only'?: boolean | undefined;
  minimum?: number | undefined;
  maximum?: number | undefined;
  minLength?: number | undefined;
  pattern?: string | undefined;
  /** A secret, such as an extension's reply that carries a key: its field masks what is typed. */
  writeOnly?: boolean | undefined;
}

export const SchemaNode: z.ZodType<SchemaNode> = z.object({
  type: z.union([z.string(), z.array(z.string())]).optional(),
  enum: z.array(JsonValue).optional(),
  get properties() {
    return z.record(z.string(), SchemaNode).optional();
  },
  get patternProperties() {
    return z.record(z.string(), SchemaNode).optional();
  },
  required: z.array(z.string()).optional(),
  get items() {
    return SchemaNode.optional();
  },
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
  'x-scopes': z.array(ConfigScope).optional(),
  'x-effect': z.array(SettingEffect).optional(),
  get 'x-project'() {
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
 * class, which the needsHuman level, levels and actions set; every other key it prints is a value in effect.
 */
export const ConfigFiles = z.looseObject({
  files: z.object({ user: z.string().optional(), project: z.string().optional() }),
  repo: z.string().nullable(),
  sources: z.record(z.string(), ConfigLayer),
  answers: z.record(z.string(), z.record(z.string(), Answer)),
});

/** A config file's settings, or a repository's entry of the user config; JsonValue first refuses a "__proto__" member. */
export const SettingValues = JsonValue.pipe(z.record(z.string(), z.json()));
export type SettingValues = z.infer<typeof SettingValues>;

const PerScope = <T extends z.ZodType>(value: T) =>
  z.strictObject({ user: value, owner: value, local: value, project: value });

/**
 * The Settings view's read: the schema, each scope's settings with the secrets left out, the dotted keys of the secrets each
 * sets, the layer `cedarloom config show` names as deciding each key it lists, the value it resolves for each key whose default
 * other settings decide (actions, each action's answers by the needsHuman level, levels and actions), the value in effect of
 * each key a repository's config may set, and the watched repository whose clone the read ran in, which the local and project
 * scopes write; null without one.
 */
export const SettingsRead = z.strictObject({
  schema: SchemaNode,
  values: PerScope(SettingValues),
  hidden: PerScope(z.array(z.string())),
  sources: z.record(z.string(), ConfigLayer),
  resolved: z.record(z.string(), z.json()),
  inEffect: z.record(z.string(), z.json()),
  repo: z.string().nullable(),
});
export type SettingsRead = z.infer<typeof SettingsRead>;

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

/** Sets a setting in a config scope, or removes it with null. */
export const SettingSet = z.strictObject({ path: SettingPath, scope: ConfigScope, value: JsonValue });
export type SettingSet = z.infer<typeof SettingSet>;

// The watcher reads these as secrets and config show never prints them: the view shows only whether a scope sets them.
const SECRET_SETTINGS: ReadonlySet<string> = new Set(['notify']);
// The keys other views or scopes own: the Features tab writes features, owners holds the owner scope and repos the local scope.
const NOT_SETTINGS: ReadonlySet<string> = new Set(['features', 'owners', 'repos']);
// A $ref chain longer than this is refused rather than followed.
const REF_HOPS = 32;

const isObject = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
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
    target = isObject(target) && Object.hasOwn(target, key) ? target[key] : undefined;
  }
  if (!isObject(target)) throw new RangeError(`unresolvable $ref ${$ref}`);
  return { ...resolved(schema, target, hops + 1), ...rest };
};

// The patterns of a node's entries, comment keys (^//) left out, each compiled with u as JSON Schema reads them.
const patternsOf = (node: SchemaNode): [RegExp, SchemaNode][] =>
  Object.entries(node.patternProperties ?? {})
    .filter(([pattern]) => !pattern.startsWith('^//'))
    .map(([pattern, child]) => [new RegExp(pattern, 'u'), child]);

// A setting the view edits whole: anything but an object of fixed keys or a map of entries.
const isField = (node: SchemaNode): boolean => node.properties === undefined && patternsOf(node).length === 0;

/** A setting of a scope as the Settings view shows it. */
export interface SettingField {
  path: string[];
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
const topNode = (schema: SchemaNode, top: SchemaNode, scope: ConfigScope): SchemaNode =>
  resolved(schema, scope === 'project' && top['x-project'] !== undefined ? top['x-project'] : top);

/** The schema node of a top-level key as a scope reads it, with its description; undefined for a key the schema lacks. */
export const settingSection = (schema: SchemaNode, name: string, scope: ConfigScope): SchemaNode | undefined => {
  const top = own(schema.properties, name);
  return top === undefined ? undefined : topNode(schema, top, scope);
};

// What applies of a key no layer sets.
const unsetValue = ({ resolved: decided, sources, inEffect }: SettingsRead, key: string): JsonValue | undefined =>
  own(decided, key) ?? (sources[key] === 'default' ? own(inEffect, key) : undefined);

/** Each setting a scope may set, in schema order, with the entries of its maps that the scope holds. */
export const settingFields = (read: SettingsRead, scope: ConfigScope): SettingField[] => {
  const { schema } = read;
  const hidden = read.hidden[scope];
  const fields: SettingField[] = [];
  const walk = (node: SchemaNode, path: string[], value: JsonValue | undefined, effects: SettingEffect[]): void => {
    if (isField(node)) {
      const key = path.join('.');
      fields.push({
        path,
        node,
        value,
        hidden: hidden.includes(key),
        effects,
        resolved: unsetValue(read, key),
      });
      return;
    }
    for (const [key, child] of Object.entries(node.properties ?? {}))
      walk(resolved(schema, child), [...path, key], isObject(value) ? own(value, key) : undefined, effects);
    const patterns = patternsOf(node);
    for (const [key, entry] of Object.entries(isObject(value) ? value : {})) {
      const child =
        own(node.properties, key) === undefined ? patterns.find(([pattern]) => pattern.test(key)) : undefined;
      if (child !== undefined) walk(resolved(schema, child[1]), [...path, key], entry, effects);
    }
  };
  for (const [key, top] of Object.entries(schema.properties ?? {})) {
    if (NOT_SETTINGS.has(key) || !(top['x-scopes'] ?? []).includes(scope)) continue;
    walk(topNode(schema, top, scope), [key], own(read.values[scope], key), top['x-effect'] ?? []);
  }
  return fields;
};

/** What a feature switch affects, as the schema marks `features.<name>` or a top-level section `<name>`. */
export const featureEffects = (schema: SchemaNode, feature: string): SettingEffect[] =>
  own(own(schema.properties, 'features')?.properties, feature)?.['x-effect'] ??
  own(schema.properties, feature)?.['x-effect'] ??
  [];

// The node under `node` that a segment names, by a fixed key or an entry `value` holds, walking only own keys; null where none.
// config set keeps the dots of an owner/repo segment only right before the entry's last key, `last` here.
const childAt = (node: SchemaNode, value: JsonValue | undefined, key: string, last: boolean): SchemaNode | null => {
  const fixed = own(node.properties, key);
  if (fixed !== undefined) return key.includes('.') ? null : fixed;
  if (!isObject(value) || !Object.hasOwn(value, key) || (key.includes('.') && !last)) return null;
  return patternsOf(node).find(([pattern]) => pattern.test(key))?.[1] ?? null;
};

// The schema node a path names from its top-level node in a scope's values, walking only the entries they hold; null where none.
const nodeAt = (schema: SchemaNode, start: SchemaNode, path: string[], values: SettingValues): SchemaNode | null => {
  let node = start;
  let value: JsonValue | undefined = own(values, path[0] ?? '');
  for (const [index, key] of path.slice(1).entries()) {
    const child = childAt(node, value, key, index === path.length - 3);
    if (child === null) return null;
    node = resolved(schema, child);
    value = isObject(value) ? own(value, key) : undefined;
  }
  return node;
};

// A nested object of leaf fields (such as grades.<agent>.<grade>) may be removed whole with null, not a section or map container.
const isRemovableEntry = (schema: SchemaNode, node: SchemaNode, path: string[]): boolean =>
  path.length >= 2 &&
  node.properties !== undefined &&
  patternsOf(node).length === 0 &&
  Object.values(node.properties).every((child) => isField(resolved(schema, child)));

// Why a scope cannot take a top-level key here: the schema does not allow it there, a local or project scope without a
// repository; else null.
const scopeReason = (top: SchemaNode, scope: ConfigScope, repo: string | null): string | null => {
  if (!(top['x-scopes'] ?? []).includes(scope)) return 'schema';
  if (scope !== 'user' && repo === null) return 'no_repo';
  return null;
};

// Refusal for removing a feature override with null via /api/settings, else null.
const featureNullRefusal = (
  { schema, repo }: Omit<SettingsRead, 'hidden' | 'sources' | 'resolved' | 'inEffect' | 'values'>,
  path: string[],
  scope: ConfigScope,
  key: string,
): Refusal | null => {
  const feature = path.length === 2 ? own(own(schema.properties, 'features')?.properties, path[1] ?? '') : undefined;
  if (feature === undefined) return { code: 'setting.unknown', params: { key } };
  const reason = scopeReason(feature, scope, repo);
  return reason === null ? null : { code: 'config.scope', params: { key, scope, reason, layer: null } };
};

const isAllowedTarget = (schema: SchemaNode, node: SchemaNode | null, path: string[], value: JsonValue | undefined) =>
  node !== null && (isField(node) || (value === null && isRemovableEntry(schema, node, path)));

/**
 * Why a setting may not go to `cedarloom config set` from the Settings view, else null: a key the schema does not name as a
 * field (or removable nested entry / feature override when removing with null), or an entry its scope does not hold; a scope
 * the schema does not allow it in; a local or project scope without a repository.
 */
export const settingRefusal = (
  { schema, values, repo }: Omit<SettingsRead, 'hidden' | 'sources' | 'resolved' | 'inEffect'>,
  { path, scope, value }: Pick<SettingSet, 'path' | 'scope'> & { value?: JsonValue },
): Refusal | null => {
  const key = path.join('.');
  const name = path[0] ?? '';
  if (name === 'features' && value === null) return featureNullRefusal({ schema, repo }, path, scope, key);
  const top = NOT_SETTINGS.has(name) ? undefined : own(schema.properties, name);
  if (top === undefined) return { code: 'setting.unknown', params: { key } };
  const reason = scopeReason(top, scope, repo);
  if (reason !== null) return { code: 'config.scope', params: { key, scope, reason, layer: null } };
  const node = nodeAt(schema, topNode(schema, top, scope), path, values[scope]);
  return isAllowedTarget(schema, node, path, value) ? null : { code: 'setting.unknown', params: { key } };
};

/** The refusal of a value longer than a setting takes as JSON, else null. */
export const valueRefusal = ({ path, value }: Pick<SettingSet, 'path' | 'value'>): Refusal | null =>
  JSON.stringify(value).length > VALUE_MAX
    ? { code: 'setting.size', params: { key: path.join('.'), max: VALUE_MAX } }
    : null;

// The dotted keys a secret value sets.
const keysOf = (key: string, value: JsonValue): string[] =>
  isObject(value) ? Object.entries(value).flatMap(([k, v]) => keysOf(`${key}.${k}`, v)) : [key];

/** A scope's settings with the secrets left out, and the dotted keys of the secrets it sets. */
export const withoutSecrets = (values: SettingValues): { values: SettingValues; hidden: string[] } => ({
  values: Object.fromEntries(Object.entries(values).filter(([key]) => !SECRET_SETTINGS.has(key))),
  hidden: Object.entries(values).flatMap(([key, value]) => (SECRET_SETTINGS.has(key) ? keysOf(key, value) : [])),
});
