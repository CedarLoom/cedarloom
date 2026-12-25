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
