import { expect, it } from 'vitest';
import { takesNull } from './extension-field.ts';

it('a schema takes null only where each of its keywords does, as ext set decides it', () => {
  expect(takesNull({})).toBe(true);
  expect(takesNull({ type: ['string', 'null'], enum: ['Team', null] })).toBe(true);
  expect(takesNull({ type: 'integer', enum: [null, 7, 30] })).toBe(false);
  expect(takesNull({ anyOf: [{ enum: [null, 7] }, { enum: [null, 30] }] })).toBe(true);
  expect(takesNull({ oneOf: [{ enum: [null, 7] }, { enum: [null, 30] }] })).toBe(false);
  expect(takesNull({ not: { type: 'null' }, enum: [null, 7, 30] })).toBe(false);
  expect(takesNull({ allOf: [{ type: 'integer' }], enum: [null, 7, 30] })).toBe(false);
});
