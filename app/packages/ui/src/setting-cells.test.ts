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
