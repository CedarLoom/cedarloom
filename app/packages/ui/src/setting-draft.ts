import { formatCandidates, JsonValue, type SchemaNode, type SettingField } from '@cedarloom/core';
import type { CandidateItem } from './role-candidates.tsx';

/** How a setting is entered: toggle, enum choice, number, text, string list, model role editor, or fallback JSON. */
export type DraftKind = 'boolean' | 'enum' | 'integer' | 'number' | 'string' | 'list' | 'role' | 'json';

/** A map setting, edited as key-value rows: the one pattern its keys match and the kind and schema of its values. */
export interface MapSchema {
  pattern: RegExp;
  value: 'integer' | 'number' | 'string';
  valueNode: SchemaNode;
}

/** One row of a map setting: its key and its value as control text. */
export interface MapEntry {
  key: string;
  text: string;
}

/** Model role editor state: unset, a named grade, ordered candidates, or fallback JSON for multi-reviewer entries. */
export type RoleDraft =
  | { mode: 'unset' }
  | { mode: 'grade'; grade: string }
  | { mode: 'candidates'; candidates: CandidateItem[] }
  | { mode: 'json'; text: string };

/** Grades accepted by `models.<role>` keys. */
export const MODEL_GRADES = ['fast', 'standard', 'frontier'] as const;

const isRolePath = (path: readonly string[] | undefined): boolean =>
  path !== undefined &&
  ((path[0] === 'models' && path.length === 2) || (path[0] === 'schedules' && path.at(-1) === 'models'));

/** Whether a model role setting accepts a grade string (`models.*`), vs candidates only (`schedules.runs.*.models`). */
export const roleAllowsGrade = (path: readonly string[]): boolean => path[0] === 'models';

const isReviewPath = (path: readonly string[]): boolean => path[0] === 'models' && path[1] === 'review';

const isStringList = (node: SchemaNode): boolean =>
  node.type === 'array' &&
  node.items !== undefined &&
  (node.items.type === 'string' ||
    (node.items.enum !== undefined && node.items.enum.every((v) => typeof v === 'string')));

const isStringOrEnumAnyOf = (node: SchemaNode): boolean =>
  node.anyOf !== undefined &&
  node.anyOf.length > 0 &&
  node.anyOf.every(
    (branch) =>
      branch.type === 'string' ||
      (branch.enum !== undefined && branch.enum.every((value) => typeof value === 'string')),
  );

/** Suggested string values from an `anyOf` enum+string schema node (such as `session`). */
export const stringSuggestions = (node: SchemaNode): string[] =>
  (node.anyOf ?? []).flatMap((branch) =>
    (branch.enum ?? []).filter((value): value is string => typeof value === 'string'),
  );

/** Allowed enum item values for a list setting (such as `agents`), or empty for free-text lists. */
export const listItemChoices = (node: SchemaNode): string[] =>
  (node.items?.enum ?? []).filter((value): value is string => typeof value === 'string');

const MAP_VALUES = ['integer', 'number', 'string'] as const;

// Compiles a schema regex with the Unicode flag JSON Schema uses, or null when the pattern is invalid.
const compiled = (pattern: string): RegExp | null => {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return null;
  }
};

const mapEntryKind = (entry: SchemaNode): MapSchema['value'] | undefined =>
  entry.enum === undefined ? MAP_VALUES.find((kind) => kind === entry.type) : undefined;

// A map of one key pattern to `entry` values; null where the pattern is invalid, or a required key it refuses cannot be added
// as a row, so the JSON editor takes such a schema.
const patternMap = (node: SchemaNode, pattern: string, entry: SchemaNode): MapSchema | null => {
  const value = mapEntryKind(entry);
  const regex = value === undefined ? null : compiled(pattern);
  if (value === undefined || regex === null || !(node.required ?? []).every((key) => regex.test(key))) return null;
  return { pattern: regex, value, valueNode: entry };
};

/** The map a setting's schema node describes: an object of one key pattern to numbers, integers or strings; else null. */
export const mapOf = (node: SchemaNode): MapSchema | null => {
  if (node.type !== 'object' || node.enum !== undefined || node.properties !== undefined) return null;
  const patterns = Object.entries(node.patternProperties ?? {});
  const [only] = patterns;
  return patterns.length !== 1 || only === undefined ? null : patternMap(node, ...only);
};

/** The control a setting's schema node and optional path take. */
export const draftKind = (node: SchemaNode, path?: readonly string[]): DraftKind => {
  if (isRolePath(path)) return 'role';
  if (node.enum !== undefined) return 'enum';
  if (node.type === 'boolean' || node.type === 'integer' || node.type === 'number' || node.type === 'string')
    return node.type;
  if (isStringOrEnumAnyOf(node)) return 'string';
  if (isStringList(node)) return 'list';
  return 'json';
};

/** A scalar/JSON setting's value as its control text, empty where the scope sets none. */
export const draftOf = (kind: DraftKind, value: JsonValue | undefined): string => {
  if (value === undefined) return '';
  if (kind === 'string' && typeof value === 'string') return value;
  if ((kind === 'integer' || kind === 'number') && typeof value === 'number') return String(value);
  return JSON.stringify(value, null, kind === 'json' ? 2 : undefined);
};

// JSON text's value, undefined where it is no JSON.
const parsed = (text: string): JsonValue | undefined => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const value = JsonValue.safeParse(json);
  return value.success ? value.data : undefined;
};

/** The value a scalar/JSON control's text sends, undefined while it holds none of its kind. */
export const draftValue = (kind: DraftKind, draft: string): JsonValue | undefined => {
  if (kind === 'string') return draft === '' ? undefined : draft;
  if (kind === 'integer' || kind === 'number') {
    const number = draft.trim() === '' ? Number.NaN : Number(draft);
    return Number.isFinite(number) && (kind === 'number' || Number.isInteger(number)) ? number : undefined;
  }
  return draft.trim() === '' ? undefined : parsed(draft);
};

const typeTakesString = (type: SchemaNode['type']): boolean =>
  type === undefined || type === 'string' || (Array.isArray(type) && type.includes('string'));

const patternTakesEmpty = (pattern: string | undefined): boolean =>
  pattern === undefined || (compiled(pattern)?.test('') ?? false);

// Whether a string setting's schema takes "": every keyword on the node allows "" (with oneOf matching exactly one branch).
const takesEmpty = (node: SchemaNode): boolean => {
  if (!typeTakesString(node.type) || (node.minLength ?? 0) > 0 || !patternTakesEmpty(node.pattern)) return false;
  if (node.enum !== undefined && !node.enum.includes('')) return false;
  if (node.anyOf !== undefined && !node.anyOf.some(takesEmpty)) return false;
  return node.oneOf === undefined || node.oneOf.filter(takesEmpty).length === 1;
};

/** The value a string control sends: none while untouched, and an emptied text only where the schema takes "". */
export const stringDraftValue = (node: SchemaNode, text: string | undefined): string | undefined =>
  text === undefined || (text === '' && !takesEmpty(node)) ? undefined : text;

/** Whether a map setting takes `key` beside the keys `taken`: its pattern matches, it is not `__proto__`, and no row holds it yet. */
export const mapKeyFits = (map: MapSchema, taken: readonly string[], key: string): boolean =>
  key !== '__proto__' && map.pattern.test(key) && !taken.includes(key);

/** Initial map rows from a scope value (undefined while not set in this scope). */
export const mapDraftOf = (map: MapSchema, value: JsonValue | undefined): MapEntry[] | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.entries(value).map(([key, entry]) => ({ key, text: draftOf(map.value, entry) }))
    : undefined;

/** The object map rows send, undefined while a key does not fit or a value is not of the map's kind. */
export const mapDraftValue = (map: MapSchema, entries: readonly MapEntry[] | undefined): JsonValue | undefined => {
  if (entries === undefined) return undefined;
  const keys = entries.map(({ key }) => key);
  if (!keys.every((key, at) => mapKeyFits(map, keys.slice(0, at), key))) return undefined;
  const pairs: [string, JsonValue][] = [];
  for (const { key, text } of entries) {
    const value = map.value === 'string' ? stringDraftValue(map.valueNode, text) : draftValue(map.value, text);
    if (value === undefined) return undefined;
    pairs.push([key, value]);
  }
  return Object.fromEntries(pairs);
};

/** Initial boolean draft from a scope value (undefined while not set in this scope). */
export const booleanDraftOf = (value: JsonValue | undefined): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/** Initial string list draft from a scope value (undefined while not set in this scope). */
export const listDraftOf = (value: JsonValue | undefined): string[] | undefined =>
  Array.isArray(value) && value.every((item): item is string => typeof item === 'string') ? [...value] : undefined;

const parseCandidate = (entry: JsonValue): CandidateItem | null => {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const { agent, model, effort } = entry;
  if (typeof agent !== 'string' || typeof model !== 'string') return null;
  if (effort !== undefined && typeof effort !== 'string') return null;
  return { agent, model, effort: effort ?? null };
};

const parseCandidateList = (value: JsonValue): CandidateItem[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null;
  const items: CandidateItem[] = [];
  for (const entry of value) {
    const candidate = parseCandidate(entry);
    if (candidate === null) return null;
    items.push(candidate);
  }
  return items;
};

/** Initial model role draft from a scope value. */
export const roleDraftOf = (path: readonly string[], value: JsonValue | undefined): RoleDraft => {
  if (value === undefined) return { mode: 'unset' };
  if (roleAllowsGrade(path) && typeof value === 'string' && (MODEL_GRADES as readonly string[]).includes(value))
    return { mode: 'grade', grade: value };
  const candidateTarget = isReviewPath(path) && Array.isArray(value) && value.length === 1 ? value[0] : value;
  const candidates = candidateTarget === undefined ? null : parseCandidateList(candidateTarget);
  if (candidates !== null) return { mode: 'candidates', candidates };
  return { mode: 'json', text: JSON.stringify(value, null, 2) };
};

/** Serializes a `RoleDraft` to the JSON value sent to `cedarloom config set`, or undefined when incomplete. */
export const roleDraftValue = (path: readonly string[], draft: RoleDraft): JsonValue | undefined => {
  if (draft.mode === 'unset') return undefined;
  if (draft.mode === 'grade') return draft.grade === '' ? undefined : draft.grade;
  if (draft.mode === 'json') return draft.text.trim() === '' ? undefined : parsed(draft.text);
  const cleaned = draft.candidates.map(({ agent, model, effort }) => ({ agent, model: model.trim(), effort }));
  if (cleaned.length === 0 || cleaned.some(({ agent, model }) => agent === '' || model === '')) return undefined;
  const formatted = formatCandidates(cleaned);
  return isReviewPath(path) ? [formatted] : formatted;
};

/** Filters settings by search query (key and description, case-insensitive) and set-only toggle. */
export const filterSettingFields = (
  fields: readonly SettingField[],
  { query, setOnly }: { query: string; setOnly: boolean },
): SettingField[] => {
  const needle = query.trim().toLowerCase();
  return fields.filter((field) => {
    if (setOnly && field.value === undefined && !field.hidden) return false;
    if (needle === '') return true;
    const key = field.path.join('.').toLowerCase();
    const description = (field.node.description ?? '').toLowerCase();
    return key.includes(needle) || description.includes(needle);
  });
};

/** Groups settings under their top-level key in schema order, counting how many are set in the scope. */
export const settingSections = (
  fields: readonly SettingField[],
): { name: string; fields: SettingField[]; setCount: number }[] => {
  const names = [...new Set(fields.map(({ path }) => path[0] ?? ''))];
  return names.map((name) => {
    const group = fields.filter(({ path }) => path[0] === name);
    const setCount = group.filter(({ value, hidden }) => value !== undefined || hidden).length;
    return { name, fields: group, setCount };
  });
};

/** Whether Save and Remove actions should appear for a setting: Save only when changed, Remove when set in this scope. */
export const settingActions = (
  field: Pick<SettingField, 'value' | 'hidden'>,
  value: JsonValue | undefined,
): { showSave: boolean; showRemove: boolean } => ({
  showSave: value !== undefined && (field.hidden || JSON.stringify(value) !== JSON.stringify(field.value)),
  showRemove: field.value !== undefined || field.hidden,
});
