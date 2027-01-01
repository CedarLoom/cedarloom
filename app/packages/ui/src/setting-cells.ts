import type { JsonValue, SchemaNode } from '@cedarloom/core';
import { draftKind, type SimpleDraft, simpleDraft, simpleValue } from './setting-draft.ts';
import { offOrOf } from './off-or-value.ts';
import { valueAt } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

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

const isNumber = ({ type }: SchemaNode): boolean => type === 'integer' || type === 'number';

// The input of a field: a number that is else auto is one with auto as its default, shown while it is empty.
const inputOf = (node: SchemaNode): SchemaNode => {
  const form = offOrOf(node);
  return form?.off === 'auto' && isNumber(form.value) ? { ...form.value, default: form.off } : node;
};

// The auto that `value` holds for a number.
const autoAt = ({ path, node }: Cell, value: JsonValue): JsonValue | undefined => {
  const held = valueAt(value, path);
  return isNumber(node) && held === 'auto' ? held : undefined;
};

// Whether a field takes one input: null, "" or an object among its choices does not, as an input holds those for nothing or no value.
const takesInput = (node: SchemaNode): boolean =>
  draftKind(node) !== 'none' && (node.enum ?? []).every((one) => one !== '' && typeof one !== 'object');

// Whether a field takes inputs. An optional object with fields it requires does not, as they are needed only once it is there, nor does
// one that may be null, as its fields would make it an object.
const takesInputs = (node: SchemaNode, required: boolean): boolean =>
  node.properties === undefined
    ? takesInput(node)
    : node.type === 'object' && (required || node.required === undefined);

// The inputs of an object's fields, those of an object in it included; null where one takes none.
const cellsOf = (node: SchemaNode, path: readonly string[] = []): Cell[] | null => {
  const cells: Cell[] = [];
  for (const [key, field] of Object.entries(node.properties ?? {})) {
    const child = inputOf(field);
    const at = [...path, key];
    const required = node.required?.includes(key) === true;
    if (!takesInputs(child, required)) return null;
    const single = child.properties === undefined;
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

const isBlank = (node: SchemaNode): boolean => Object.values(node).every((keyword) => keyword === undefined);

// The field that names each variant of a shape such as run or ext: [] for one without variants, null for variants of another form.
// A variant may forbid the fields of the others: the read schema has no `not`, so each is a blank node there.
const variantsOf = ({ oneOf, anyOf }: SchemaNode): string[] | null => {
  const names = (oneOf ?? anyOf ?? []).map(({ required = [], properties = {}, ...other }) =>
    required.length === 1 && isBlank(other) && Object.values(properties).every(isBlank) ? required[0] : undefined,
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
  return kind !== 'none' && fieldKind(node, short) === kind ? { node, short } : null;
};

// The kind and inputs of an object as one of the forms of a row, named by the first field it needs.
const objectKind = (node: SchemaNode): [string, readonly Cell[]] | null => {
  const kind = node.required?.[0];
  const cells = rowShape(node)?.kinds.get('');
  return kind === undefined || cells === undefined ? null : [kind, cells];
};

// The shape of a row that is one of a few names or an object, as an extension's id or its source and commit: a kind for each, that of the
// names under `id`.
const nameOrObject = ({ anyOf = [] }: SchemaNode): RowShape | null => {
  const [names, node] = anyOf;
  if (anyOf.length !== 2 || names?.type !== 'string' || names.enum === undefined || node === undefined) return null;
  const object = objectKind(node);
  const id: Cell = { path: ['id'], node: names, required: true };
  return object && { kinds: new Map([['id', [id]], object]), blank: {}, short: 'id' };
};

// The shape of a row that takes one of two forms, null for any other.
const eitherShape = (node: SchemaNode): RowShape | null => {
  const either = shortOf(node);
  if (either === null) return nameOrObject(node);
  const shape = rowShape(either.node);
  return shape && { ...shape, blank: null, short: either.short };
};

// Whether each input has a name of its own: a field "a.b" beside a field b of an object a shares one.
const areNamed = (cells: readonly Cell[]): boolean => new Set(cells.map(cellKey)).size === cells.length;

/** The inputs of a row of the object `node` describes; null where a field takes none or two share a name. */
export const rowShape = (node: SchemaNode): RowShape | null => {
  const either = eitherShape(node);
  if (either !== null) return either;
  const all = node.type === 'object' ? cellsOf(node) : null;
  const cells = all !== null && areNamed(all) ? all : null;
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
  const whole = short === undefined || isObject<JsonValue>(value) ? value : { [short]: value };
  const names = [...kinds.keys()];
  const kind = names.length === 1 ? names[0] : names.find((name) => valueAt(whole, [name]) !== undefined);
  const cells = (kinds.get(kind ?? '') ?? []).map((cell): [string, SimpleDraft] => [
    cellKey(cell),
    simpleDraft(cell.node, autoAt(cell, whole) === undefined ? valueAt(whole, cell.path) : undefined),
  ]);
  return { kind: kind ?? '', cells: Object.fromEntries(cells), from: value };
};

// `from` with `value` at `path`, or without what it holds there.
const withAt = (
  from: JsonValue | undefined,
  [key = '', ...rest]: readonly string[],
  value: JsonValue | undefined,
): JsonValue => {
  const at = isObject<JsonValue>(from) ? from : {};
  const isLast = rest.length === 0 || (value === undefined && at[key] === undefined);
  const next = isLast ? value : withAt(at[key], rest, value);
  return next === undefined
    ? Object.fromEntries(Object.entries(at).filter(([one]) => one !== key))
    : { ...at, [key]: next };
};

// What an input holds: undefined for nothing, as once it is emptied but not where `from` holds that empty value, and null for text
// that is no value of its kind.
const cellValue = ({ node, path }: Cell, draft: SimpleDraft | undefined, from: JsonValue): JsonValue | undefined => {
  if (draft === undefined) return undefined;
  const value = simpleValue(node, draft);
  if (value === '' || (Array.isArray(value) && value.length === 0))
    return JSON.stringify(valueAt(from, path)) === JSON.stringify(value) ? value : undefined;
  return value === undefined && 'text' in draft && (draft.text ?? '').trim() !== '' ? null : value;
};

// What an input gives its row, the auto the row holds for an empty number included; null while it holds no value of its kind or a
// value it needs is missing.
const given = (cell: Cell, { cells, from }: RowDraft): JsonValue | undefined => {
  const entered = cellValue(cell, cells[cellKey(cell)], from);
  const value = entered === undefined ? autoAt(cell, from) : entered;
  return value === undefined && cell.required ? null : value;
};

// A row that was no object stays none while it holds no more than its one field, and one of the kind that field names is its value alone.
const shortened = ({ short }: RowShape, { kind, from }: RowDraft, value: JsonValue): JsonValue | undefined => {
  if (short === undefined || !isObject<JsonValue>(value)) return value;
  return kind === short || (!isObject<JsonValue>(from) && Object.keys(value).length === 1) ? value[short] : value;
};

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
    // A cell without a path is the whole row, as a row of a list of lists is.
    value = cell.path.length === 0 && held !== undefined ? held : withAt(value, cell.path, held);
  }
  return shortened(shape, row, value);
};

// The row of a list of lists of strings: one list input, which the row needs, and no value until it holds an item.
const listRowShape = (items: SchemaNode): RowShape | null =>
  draftKind(items) === 'list'
    ? { kinds: new Map([['', [{ path: [], node: items, required: true }]]]), blank: null }
    : null;

/** The table a list setting with several fields per item, or of lists of strings, is edited as, holding `value`; null for any other schema. */
export const tableDraftOf = ({ type, items }: SchemaNode, value: JsonValue | undefined): TableDraft | null => {
  const shape = type === 'array' && items !== undefined ? (rowShape(items) ?? listRowShape(items)) : null;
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

/** A setting of several fixed fields, edited as one row. */
export interface FieldsDraft {
  kind: 'fields';
  shape: RowShape;
  row: RowDraft;
}

/** The fields an object setting is edited as, holding `value`; null for any other schema. */
export const fieldsDraftOf = (node: SchemaNode, value: JsonValue | undefined): FieldsDraft | null => {
  const shape = rowShape(node);
  return shape === null ? null : { kind: 'fields', shape, row: rowDraftOf(shape, value) };
};

/** The object the fields hold, undefined while none is filled in or one it needs is not. */
export const fieldsValue = ({ shape, row }: FieldsDraft): JsonValue | undefined => {
  const value = rowValue(shape, row);
  return Object.keys(value ?? {}).length === 0 ? undefined : value;
};
