import type { JsonValue, SchemaNode } from '@cedarloom/core';
import { draftKind, type SimpleDraft, simpleDraft, simpleValue } from './setting-draft.ts';
import { isObject, valueAt } from './setting-rows.ts';

/** An input of a row: its place in the row's value, its schema and whether the row needs it. */
export interface Cell {
  path: string[];
  node: SchemaNode;
  required: boolean;
}

/** The inputs of a row by its kind, one named "" where every row has the same, and the value a new row starts from; `short` is the field a row may be written as alone. */
export interface RowShape {
  kinds: ReadonlyMap<string, readonly Cell[]>;
  blank: JsonValue;
  short?: string;
}

/** What a row holds: its kind, "" until one is picked, its inputs by their dotted path, and the value it was read from, whose other keys stay. */
export interface RowDraft {
  kind: string;
  cells: Record<string, SimpleDraft>;
  from: JsonValue;
}

/** A list setting with several fields per item, edited as a table. */
export interface TableDraft {
  kind: 'table';
  shape: RowShape;
  rows: TableRow[] | undefined;
}

/** A row of a table, with an id that stays its own as rows move. */
export type TableRow = RowDraft & { id: number };

/** A change of rows that is complete by itself: one was added that has nothing to fill in, or one was removed. */
export type RowChange = 'added' | 'removed';

/** An input's name in its row. */
export const cellKey = ({ path }: Cell): string => path.join('.');

// The input of a field: a number that is else a word, such as auto, is one with the word as its default, shown while it is empty.
const inputOf = (node: SchemaNode): SchemaNode => {
  const [word, number] = node.anyOf ?? [];
  const isNumber = number?.type === 'integer' || number?.type === 'number';
  return node.anyOf?.length === 2 && typeof word?.const === 'string' && isNumber
    ? { ...number, default: word.const }
    : node;
};

// The word that `value` holds for a number.
const wordAt = ({ path, node }: Cell, value: JsonValue): JsonValue | undefined => {
  const held = valueAt(value, path);
  return (node.type === 'integer' || node.type === 'number') && typeof held === 'string' ? held : undefined;
};

// The inputs of an object's fields, those of an object in it included; null where one takes no single input.
const cellsOf = (node: SchemaNode, path: readonly string[] = []): Cell[] | null => {
  const cells: Cell[] = [];
  for (const [key, field] of Object.entries(node.properties ?? {})) {
    const child = inputOf(field);
    const at = [...path, key];
    const required = node.required?.includes(key) === true;
    const single = child.properties === undefined;
    if (single && draftKind(child) === 'json') return null;
    const inner = single ? [{ path: at, node: { ...child, description: undefined }, required }] : cellsOf(child, at);
    if (inner === null) return null;
    cells.push(...inner);
  }
  return cells;
};

// The objects an object needs, each with those it needs in turn.
const blankOf = (node: SchemaNode): Record<string, JsonValue> =>
  Object.fromEntries(
    Object.entries(node.properties ?? {}).flatMap(([key, child]) =>
      child.properties !== undefined && node.required?.includes(key) === true ? [[key, blankOf(child)]] : [],
    ),
  );

// The field that names each variant of a shape such as run or ext: [] for one without variants, null for variants of another form.
const variantsOf = ({ oneOf, anyOf }: SchemaNode): string[] | null => {
  const names = (oneOf ?? anyOf ?? []).map(({ required = [], ...other }) =>
    required.length === 1 && Object.values(other).every((keyword) => keyword === undefined) ? required[0] : undefined,
  );
  return names.every((name) => name !== undefined) ? names : null;
};

const fieldKind = ({ properties }: SchemaNode, key: string) => draftKind(properties?.[key] ?? {});

// The object of a schema that takes it or only the value of the one field it needs, as { paths } or its list, and that field.
const shortOf = ({ anyOf = [] }: SchemaNode): { node: SchemaNode; short: string } | null => {
  const [value, node] = anyOf;
  if (anyOf.length !== 2 || value === undefined || node?.required?.length !== 1) return null;
  const [short = ''] = node.required;
  const kind = draftKind(value);
  return kind !== 'json' && fieldKind(node, short) === kind ? { node, short } : null;
};

/** The inputs of a row of the object `node` describes; null where a field takes no single input. */
export const rowShape = (node: SchemaNode): RowShape | null => {
  const either = shortOf(node);
  if (either !== null) {
    const shape = rowShape(either.node);
    return shape && { ...shape, blank: null, short: either.short };
  }
  const cells = node.type === 'object' ? cellsOf(node) : null;
  const variants = variantsOf(node);
  if (cells === null || cells.length === 0 || variants === null) return null;
  const blank = blankOf(node);
  if (variants.length === 0) return { kinds: new Map([['', cells]]), blank };
  const kinds = variants.map((name): [string, Cell[]] => {
    const own = cells.filter(({ path: [top = ''] }) => top === name || !variants.includes(top));
    return [
      name,
      own.map(({ path, node: at, required }) => ({ path, node: at, required: required || path[0] === name })),
    ];
  });
  return { kinds: new Map(kinds), blank };
};

/** A row of `value`, or a new one, whose kind is still to be picked where the shape has several. */
export const rowDraftOf = ({ kinds, blank, short }: RowShape, value: JsonValue = blank): RowDraft => {
  const whole = short === undefined || isObject(value) ? value : { [short]: value };
  const names = [...kinds.keys()];
  const kind = names.length === 1 ? names[0] : names.find((name) => valueAt(whole, [name]) !== undefined);
  const cells = (kinds.get(kind ?? '') ?? []).map((cell): [string, SimpleDraft] => [
    cellKey(cell),
    simpleDraft(cell.node, wordAt(cell, whole) === undefined ? valueAt(whole, cell.path) : undefined),
  ]);
  return { kind: kind ?? '', cells: Object.fromEntries(cells), from: value };
};

// `from` with `value` at `path`, or without what it holds there.
const withAt = (
  from: JsonValue | undefined,
  [key = '', ...rest]: readonly string[],
  value: JsonValue | undefined,
): JsonValue => {
  const at = isObject(from) ? from : {};
  const isLast = rest.length === 0 || (value === undefined && at[key] === undefined);
  const next = isLast ? value : withAt(at[key], rest, value);
  return next === undefined
    ? Object.fromEntries(Object.entries(at).filter(([one]) => one !== key))
    : { ...at, [key]: next };
};

// What an input holds: undefined for nothing, null for text that is no value of its kind.
const cellValue = ({ node }: Cell, draft: SimpleDraft | undefined): JsonValue | undefined => {
  if (draft === undefined) return undefined;
  const value = simpleValue(node, draft);
  if (value === '' || (Array.isArray(value) && value.length === 0)) return undefined;
  return value === undefined && 'text' in draft && (draft.text ?? '').trim() !== '' ? null : value;
};

// What an input gives its row, the word the row holds for an empty number included; null while it holds no value of its kind or a
// value it needs is missing.
const given = (cell: Cell, { cells, from }: RowDraft): JsonValue | undefined => {
  const entered = cellValue(cell, cells[cellKey(cell)]);
  const value = entered === undefined ? wordAt(cell, from) : entered;
  return value === undefined && cell.required ? null : value;
};

// A row that was no object stays none while it holds no more than its one field.
const shortened = ({ short }: RowShape, { from }: RowDraft, value: JsonValue): JsonValue | undefined =>
  short !== undefined && !isObject(from) && isObject(value) && Object.keys(value).length === 1 ? value[short] : value;

/** The value a row holds; undefined while its kind is not picked, an input it needs is empty or one holds no value of its kind. */
export const rowValue = (shape: RowShape, row: RowDraft): JsonValue | undefined => {
  const own = shape.kinds.get(row.kind);
  if (own === undefined) return undefined;
  const taken = new Set(own.map(cellKey));
  const others = [...shape.kinds.values()].flat().filter((cell) => !taken.has(cellKey(cell)));
  let value = others.reduce<JsonValue>((at, { path }) => withAt(at, path, undefined), row.from);
  for (const cell of own) {
    const held = given(cell, row);
    if (held === null) return undefined;
    value = withAt(value, cell.path, held);
  }
  return shortened(shape, row, value);
};

/** The table a list setting with several fields per item is edited as, holding `value`; null for any other schema. */
export const tableDraftOf = ({ type, items }: SchemaNode, value: JsonValue | undefined): TableDraft | null => {
  const shape = type === 'array' && items !== undefined ? rowShape(items) : null;
  return shape === null
    ? null
    : {
        kind: 'table',
        shape,
        rows: Array.isArray(value) ? value.map((row, id) => ({ ...rowDraftOf(shape, row), id })) : undefined,
      };
};

/** Whether the first row that matches decides, as each says when it does. */
export const isFirstMatch = ({ items }: SchemaNode): boolean => items?.required?.includes('when') === true;

/** The list a table holds, undefined while a row is not complete. */
export const tableValue = ({ shape, rows }: TableDraft): JsonValue | undefined => {
  const values = rows?.map((row) => rowValue(shape, row));
  return values?.every((value) => value !== undefined) === true ? values : undefined;
};
