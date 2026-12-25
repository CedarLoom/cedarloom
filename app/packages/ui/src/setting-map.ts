import {
  type JsonValue,
  type SchemaNode,
  type SettingField,
  settingRefusal,
  type SettingScope,
  type SettingsRead,
} from '@cedarloom/core';
import { compiled, draftOf, draftValue, stringDraftValue } from './setting-draft.ts';
import { type RowDraft, rowDraftOf, type RowShape, rowShape, rowValue } from './setting-cells.ts';
import { isObject } from './setting-rows.ts';

// A map's values: each one input, or a row of several, of which `added` is what a new entry asks for.
type MapValues =
  | { value: 'integer' | 'number' | 'string'; valueNode: SchemaNode }
  | { value: 'row'; shape: RowShape; added: RowShape };

/** A map setting, edited as a row per key: the one pattern its keys match, and its values. */
export type MapSchema = { pattern: RegExp } & MapValues;

/** A row of a map setting: its key, and its value as control text or inputs; `isNew` once added and not saved. */
export type MapEntry = { key: string } & ({ text: string } | { row: RowDraft; isNew: boolean });

/** What the control of a map setting holds; `entries` undefined is a map the scope does not set. */
export interface MapDraft {
  kind: 'map';
  map: MapSchema;
  entries: MapEntry[] | undefined;
}

const MAP_VALUES = ['integer', 'number', 'string'] as const;

// An entry with settings of its own, such as a watched repository, is only its key here.
const KEY_ONLY: RowShape = { kinds: new Map([['', []]]), blank: {} };

// A new one asks for the path that says where it is, where it has one.
const addedShape = ({ properties: { path } = {} }: SchemaNode): RowShape =>
  path === undefined
    ? KEY_ONLY
    : { ...KEY_ONLY, kinds: new Map([['', [{ path: ['path'], node: path, required: false }]]]) };

const mapValues = (entry: SchemaNode): MapValues | null => {
  if (entry.properties !== undefined && entry.required === undefined)
    return { value: 'row', shape: KEY_ONLY, added: addedShape(entry) };
  const shape = rowShape(entry);
  if (shape !== null) return { value: 'row', shape, added: shape };
  const value = entry.enum === undefined ? MAP_VALUES.find((kind) => kind === entry.type) : undefined;
  return value === undefined ? null : { value, valueNode: entry };
};

// A map of one key pattern to `entry` values; null where the pattern is invalid, or a required key it refuses cannot be added
// as a row, so the JSON editor takes such a schema.
const patternMap = (node: SchemaNode, pattern: string, entry: SchemaNode): MapSchema | null => {
  const values = mapValues(entry);
  const regex = values === null ? null : compiled(pattern);
  if (values === null || regex === null || !(node.required ?? []).every((key) => regex.test(key))) return null;
  return { pattern: regex, ...values };
};

const isComment = (key: string): boolean => key.startsWith('//');

/** The map a setting's schema node describes, comment keys aside: an object of one key pattern to rows; else null. */
export const mapOf = (node: SchemaNode): MapSchema | null => {
  if (node.type !== 'object' || node.enum !== undefined || node.properties !== undefined) return null;
  const patterns = Object.entries(node.patternProperties ?? {}).filter(([pattern]) => pattern !== '^//');
  const [only] = patterns;
  return patterns.length !== 1 || only === undefined ? null : patternMap(node, ...only);
};

/** Whether a map setting takes `key` beside the keys `taken`: its pattern matches, it is not `__proto__`, and no row holds it yet. */
export const mapKeyFits = (map: MapSchema, taken: readonly string[], key: string): boolean =>
  key !== '__proto__' && map.pattern.test(key) && !taken.includes(key);

/** A new row of a map. */
export const newEntry = (map: MapSchema, key: string): MapEntry =>
  map.value === 'row' ? { key, row: rowDraftOf(map.added), isNew: true } : { key, text: '' };

const entryShape = (
  { shape, added }: Extract<MapSchema, { value: 'row' }>,
  { isNew }: Extract<MapEntry, { row: RowDraft }>,
): RowShape => (isNew ? added : shape);

/** The inputs of a row of a map, null for one that is its key alone or of a single value. */
export const entryInputs = (map: MapSchema, entry: MapEntry): RowShape | null => {
  const shape = map.value === 'row' && 'row' in entry ? entryShape(map, entry) : null;
  return shape?.kinds.get('')?.length === 0 ? null : shape;
};

/** Initial map rows from a scope value (undefined while not set in this scope); a comment is no row. */
export const mapDraftOf = (map: MapSchema, value: JsonValue | undefined): MapEntry[] | undefined =>
  isObject(value)
    ? Object.entries(value)
        .filter(([key]) => !isComment(key) || map.pattern.test(key))
        .map(([key, entry]) =>
          map.value === 'row'
            ? { key, row: rowDraftOf(map.shape, entry), isNew: false }
            : { key, text: draftOf(map.value, entry) },
        )
    : undefined;

// The value a row of a map holds, undefined while it is not complete.
const entryValue = (map: MapSchema, entry: MapEntry): JsonValue | undefined => {
  if (map.value === 'row') return 'row' in entry ? rowValue(entryShape(map, entry), entry.row) : undefined;
  if (!('text' in entry)) return undefined;
  return map.value === 'string' ? stringDraftValue(map.valueNode, entry.text) : draftValue(map.value, entry.text);
};

/** The object map rows send, undefined while a key does not fit or a value is not of the map's kind. */
export const mapDraftValue = (map: MapSchema, entries: readonly MapEntry[] | undefined): JsonValue | undefined => {
  if (entries === undefined) return undefined;
  const keys = entries.map(({ key }) => key);
  if (!keys.every((key, at) => mapKeyFits(map, keys.slice(0, at), key))) return undefined;
  const pairs: [string, JsonValue][] = [];
  for (const entry of entries) {
    const value = entryValue(map, entry);
    if (value === undefined) return undefined;
    pairs.push([entry.key, value]);
  }
  return Object.fromEntries(pairs);
};

/** Whether the scope holds an entry of the map a setting is, whose rows are then removed one by one, never all at once. */
export const holdsEntries = ({ node, value }: Pick<SettingField, 'node' | 'value'>): boolean =>
  mapOf(node) !== null && isObject(value) && Object.keys(value).some((key) => !isComment(key));

/**
 * The first write that gives a setting `value`, null for none: of a map, the one entry that changes, so that an entry added
 * elsewhere meanwhile stays, or the whole map, its comments kept, where several change or `cedarloom config set` reads the
 * entry's key as another path.
 */
export const settingWrite = (
  read: SettingsRead,
  scope: SettingScope,
  { path, node, value: held }: Pick<SettingField, 'path' | 'node' | 'value'>,
  value: JsonValue,
): { path: string[]; value: JsonValue } => {
  if (mapOf(node) === null) return { path, value };
  const before = isObject(held) ? held : {};
  const after = isObject(value) ? value : {};
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !isComment(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
  const [key] = changed;
  if (key === undefined) return { path, value };
  const entry = { path: [...path, key], value: after[key] ?? null };
  if (changed.length === 1 && settingRefusal(read, { ...entry, scope }) === null) return entry;
  const comments = Object.entries(before).filter(([one]) => isComment(one));
  return { path, value: { ...Object.fromEntries(comments), ...after } };
};

/**
 * Every write that gives a setting `value`, in order: a map that is to be gone goes after its entries, as one that holds
 * entries is never removed whole.
 */
export const settingWrites = (
  read: SettingsRead,
  scope: SettingScope,
  field: Pick<SettingField, 'path' | 'node' | 'value'>,
  value: JsonValue,
): { path: string[]; value: JsonValue }[] => {
  const first = settingWrite(read, scope, field, value);
  return value === null && holdsEntries(field) ? [first, { path: field.path, value }] : [first];
};

// What a scope holds as one text: none, null and an empty map alike, without a map's comments and key order.
const written = (value: JsonValue | undefined): string =>
  JSON.stringify(value ?? null, (_key, at: JsonValue) => {
    if (!isObject(at)) return at;
    const entries = Object.entries(at).filter(([key]) => !isComment(key));
    return entries.length === 0 ? null : Object.fromEntries(entries.toSorted(([a], [b]) => a.localeCompare(b)));
  });

/** Whether two values a scope holds say the same. */
export const sameSaved = (one: JsonValue | undefined, other: JsonValue | undefined): boolean =>
  written(one) === written(other);
