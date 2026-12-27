import { JsonValue, type SchemaNode, type SettingField } from '@cedarloom/core';

/** How a setting is entered: toggle, enum choice, number, text or string list; none for a form no control of one input enters. */
export type DraftKind = 'boolean' | 'enum' | 'integer' | 'number' | 'string' | 'list' | 'none';

/** What a control of one input holds; undefined is a value the scope does not set. */
export type SimpleDraft =
  | { kind: 'boolean'; value: boolean | undefined }
  | { kind: 'list'; items: string[] | undefined }
  | { kind: 'string'; text: string | undefined }
  | { kind: 'enum' | 'integer' | 'number'; text: string }
  | { kind: 'none' };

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

/** A schema's pattern with the Unicode flag JSON Schema uses, or null where it is invalid. */
export const compiled = (pattern: string): RegExp | null => {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return null;
  }
};

/** The control a setting's schema node takes. */
export const draftKind = (node: SchemaNode): DraftKind => {
  if (node.enum !== undefined) return 'enum';
  if (node.type === 'boolean' || node.type === 'integer' || node.type === 'number' || node.type === 'string')
    return node.type;
  if (isStringOrEnumAnyOf(node)) return 'string';
  if (isStringList(node)) return 'list';
  return 'none';
};

/** A setting's value as the text of its control, a choice as JSON, empty where the scope sets none. */
export const draftOf = (kind: DraftKind, value: JsonValue | undefined): string => {
  if (value === undefined) return '';
  if (kind === 'string' && typeof value === 'string') return value;
  if ((kind === 'integer' || kind === 'number') && typeof value === 'number') return String(value);
  return JSON.stringify(value);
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

/** The value a control's text sends, undefined while it holds none of its kind. */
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

/** Initial boolean draft from a scope value (undefined while not set in this scope). */
export const booleanDraftOf = (value: JsonValue | undefined): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/** Initial string list draft from a scope value (undefined while not set in this scope). */
export const listDraftOf = (value: JsonValue | undefined): string[] | undefined =>
  Array.isArray(value) && value.every((item): item is string => typeof item === 'string') ? [...value] : undefined;

/** The state of a control of one input from its value. */
export const simpleDraft = (node: SchemaNode, value: JsonValue | undefined): SimpleDraft => {
  const kind = draftKind(node);
  if (kind === 'boolean') return { kind, value: booleanDraftOf(value) };
  if (kind === 'list') return { kind, items: listDraftOf(value) };
  if (kind === 'string') return { kind, text: value === undefined ? undefined : draftOf(kind, value) };
  return kind === 'none' ? { kind } : { kind, text: draftOf(kind, value) };
};

/** The value a control of one input holds, undefined while it holds none of its kind. */
export const simpleValue = (node: SchemaNode, draft: SimpleDraft): JsonValue | undefined => {
  if (draft.kind === 'boolean') return draft.value;
  if (draft.kind === 'list') return draft.items;
  if (draft.kind === 'string') return stringDraftValue(node, draft.text);
  if (draft.kind === 'none') return undefined;
  return draftValue(draft.kind, draft.text);
};

// The keys of a map's entries, which its search finds as well.
const entryKeys = ({ value }: SettingField): string[] =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.keys(value) : [];

const NO_MATCH = 4;

/** How far a match is from what a setting is called: 0 in its title and key, 1 its title, 2 its key or entry keys, 3 its description, else 4. */
export const searchRank = (field: SettingField, query: string): number => {
  const needle = query.trim().toLowerCase();
  const holds = (one: string): boolean => one.toLowerCase().includes(needle);
  const key = field.path.join('.');
  const { title = '', description = '' } = field.node;
  const inKey = [key, ...entryKeys(field).map((entry) => `${key}.${entry}`)].some(holds);
  if (holds(title)) return inKey ? 0 : 1;
  if (inKey) return 2;
  return holds(description) ? 3 : NO_MATCH;
};

/** Filters settings by search query (title, key, entry keys and description, case-insensitive), the closest match first, and set-only toggle. */
export const filterSettingFields = (
  fields: readonly SettingField[],
  { query, setOnly }: { query: string; setOnly: boolean },
): SettingField[] => {
  const kept = fields.filter((field) => !setOnly || field.value !== undefined || field.hidden);
  if (query.trim() === '') return kept;
  return kept
    .filter((field) => searchRank(field, query) < NO_MATCH)
    .toSorted((a, b) => searchRank(a, query) - searchRank(b, query));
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

/** Whether Save and the link that takes the value out show for a setting: Save only when changed, the link when set in this scope. */
export const settingActions = (
  field: Pick<SettingField, 'value' | 'hidden'>,
  value: JsonValue | undefined,
): { showSave: boolean; showRemove: boolean } => ({
  showSave: value !== undefined && (field.hidden || JSON.stringify(value) !== JSON.stringify(field.value)),
  showRemove: field.value !== undefined || field.hidden,
});
