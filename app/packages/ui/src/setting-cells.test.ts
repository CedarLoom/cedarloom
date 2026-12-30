import type { JsonValue, SchemaNode } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { rowDraftOf, rowShape, rowValue, type RowDraft } from './setting-cells.ts';

const shapeOf = (node: SchemaNode) => {
  const shape = rowShape(node);
  if (shape === null) throw new Error('the row has a shape');
  return shape;
};
const check = shapeOf({
  type: 'object',
  oneOf: [{ required: ['run'] }, { required: ['ext'] }],
  properties: {
    run: { type: 'array', items: { type: 'string' } },
    ext: { type: 'string' },
    atNever: { enum: ['hold', 'merge'] },
  },
});
const value = (kind: string, cells: RowDraft['cells'], from: JsonValue = {}) => rowValue(check, { kind, cells, from });
const ext = { kind: 'string', text: 'acme/check' } as const;
const run: RowDraft['cells'][string] = { kind: 'list', items: ['pnpm', 'test'] };

it('the kind of a row decides its fields: the other kind goes, and a row without a kind or its field is not complete', () => {
  expect(rowDraftOf(check, { run: ['pnpm', 'test'] }).kind).toBe('run');
  const cells: RowDraft['cells'] = { ext, run, atNever: { kind: 'enum', text: '"merge"' } };
  expect(value('ext', cells, { run: ['pnpm', 'test'], atNever: 'merge' })).toEqual({
    ext: 'acme/check',
    atNever: 'merge',
  });
  expect(value('run', cells)).toEqual({ run: ['pnpm', 'test'], atNever: 'merge' });
  expect(value('', cells)).toBeUndefined();
  expect(value('ext', {})).toBeUndefined();
});

it('a row keeps the object it needs while none of its fields is filled, and the keys it has no field for', () => {
  const rule = shapeOf({
    type: 'object',
    required: ['when', 'template'],
    properties: {
      when: { type: 'object', properties: { risk: { type: 'array', items: { enum: ['low', 'high'] } } } },
      template: { type: 'string' },
    },
  });
  const template = { kind: 'string', text: 'builtin/implement' } as const;
  const { from } = rowDraftOf(rule);
  expect(rowValue(rule, { kind: '', cells: { template }, from })).toEqual({ when: {}, template: 'builtin/implement' });
  const held = rowDraftOf(rule, { '//': 'docs', when: { risk: ['low'] }, template: 'builtin/shape' });
  expect(rowValue(rule, held)).toEqual({ '//': 'docs', when: { risk: ['low'] }, template: 'builtin/shape' });
});

it('an area keeps the form it is written in: a list until it has a limit, and auto until a number replaces it', () => {
  const paths: SchemaNode = { type: 'array', minItems: 1, items: { type: 'string' } };
  const area = shapeOf({
    anyOf: [
      paths,
      {
        type: 'object',
        required: ['paths'],
        properties: { paths, maxWorkers: { anyOf: [{ const: 'auto' }, { type: 'integer', minimum: 1 }] } },
      },
    ],
  });
  const edited = (from: JsonValue | undefined, cells: RowDraft['cells'] = {}) => {
    const row = rowDraftOf(area, from);
    return rowValue(area, { ...row, cells: { ...row.cells, ...cells } });
  };
  const web = { kind: 'list', items: ['apps/web/**'] } as const;
  const two = { maxWorkers: { kind: 'integer', text: '2' } } as const;
  expect(edited(undefined)).toBeUndefined();
  expect(edited(undefined, { paths: { ...web, items: [...web.items] } })).toEqual(['apps/web/**']);
  expect(edited(['apps/web/**'], two)).toEqual({ paths: ['apps/web/**'], maxWorkers: 2 });
  expect(edited({ paths: ['apps/web/**'] })).toEqual({ paths: ['apps/web/**'] });
  const auto = { paths: ['apps/web/**'], maxWorkers: 'auto' };
  expect(edited(auto)).toEqual(auto);
  expect(edited(auto, two)).toEqual({ paths: ['apps/web/**'], maxWorkers: 2 });
});

it('a row keeps an empty value its other inputs did not touch, and drops one that is emptied', () => {
  const fields = shapeOf({
    type: 'object',
    properties: {
      note: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      on: { type: 'boolean' },
    },
  });
  const held = rowDraftOf(fields, { note: '', tags: [], on: false });
  const on = { kind: 'boolean', value: true } as const;
  expect(rowValue(fields, { ...held, cells: { ...held.cells, on } })).toEqual({ note: '', tags: [], on: true });
  const filled = rowDraftOf(fields, { note: 'docs', on: true });
  const note = { kind: 'string', text: '' } as const;
  expect(rowValue(fields, { ...filled, cells: { ...filled.cells, note } })).toEqual({ on: true });
});

it('an object whose field "a.b" shares its name with the field b of an object a has no inputs, as one would overwrite the other', () => {
  const b: SchemaNode = { type: 'string' };
  expect(rowShape({ type: 'object', properties: { 'a.b': b, a: { type: 'object', properties: { b } } } })).toBeNull();
});

it('an object with one in it that may be null has no inputs, as they would turn the null into an object', () => {
  const options: SchemaNode = { type: ['object', 'null'], properties: { note: { type: 'string' } } };
  expect(rowShape({ type: 'object', properties: { options, enabled: { type: 'boolean' } } })).toBeNull();
});

it('a row that is a name or an object keeps its form, and takes the other one once its kind is changed', () => {
  const asked = shapeOf({
    anyOf: [
      { type: 'string', enum: ['cswap', 'ponytail'] },
      {
        type: 'object',
        required: ['source', 'commit'],
        properties: { source: { type: 'string' }, commit: { type: 'string' } },
      },
    ],
  });
  const outside = { source: 'https://git.example.com/acme/notes.git', commit: 'a'.repeat(40) };
  const [named, whole] = [rowDraftOf(asked, 'cswap'), rowDraftOf(asked, outside)];
  expect(rowValue(asked, named)).toBe('cswap');
  expect(rowValue(asked, whole)).toEqual(outside);
  expect(rowValue(asked, { ...named, from: outside })).toBe('cswap');
  expect(rowValue(asked, { ...whole, from: 'cswap' })).toEqual(outside);
  expect(rowValue(asked, rowDraftOf(asked))).toBeUndefined();
});
