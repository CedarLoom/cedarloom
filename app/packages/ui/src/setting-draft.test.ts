import { describe, expect, it } from 'vitest';
import { draftKind, draftValue } from './setting-draft.ts';

describe('settings apply: the value a control sends', () => {
  it('sends text as a string, a choice and JSON as their value, and a number only of its kind', () => {
    expect(draftValue(draftKind({ type: 'string' }), 'true')).toBe('true');
    expect(draftValue(draftKind({ type: 'boolean' }), 'false')).toBe(false);
    expect(draftValue(draftKind({ enum: ['high', 'low'] }), '"low"')).toBe('low');
    expect(draftValue(draftKind({ type: 'integer' }), '3')).toBe(3);
    expect(draftValue(draftKind({ type: 'integer' }), '2.5')).toBeUndefined();
    expect(draftValue(draftKind({ type: 'number' }), '2.5')).toBe(2.5);
    expect(draftValue(draftKind({ anyOf: [] }), '{ "ui": ["src/**"] }')).toEqual({ ui: ['src/**'] });
  });

  it('sends nothing for empty text or text that is no JSON', () => {
    expect(draftValue('string', '')).toBeUndefined();
    expect(draftValue('integer', ' ')).toBeUndefined();
    expect(draftValue('json', '{ "ui": ')).toBeUndefined();
    expect(draftValue('enum', '')).toBeUndefined();
  });
});
