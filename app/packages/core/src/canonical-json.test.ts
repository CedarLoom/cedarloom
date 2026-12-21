import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';

describe('JsonValue', () => {
  it.each([
    ['nested in an object', '{"a":{"__proto__":{"x":1}}}'],
    ['nested in an array', '[{"__proto__":{"x":1}}]'],
  ])('refuses a "__proto__" member %s', (_where, raw) => {
    expect(JsonValue.safeParse(JSON.parse(raw)).success).toBe(false);
  });

  it('accepts nested objects and arrays without a "__proto__" member', () => {
    expect(JsonValue.safeParse({ a: [{ x: 1 }] }).success).toBe(true);
  });

  it("names the server's JSON parser limits in its schema", () => {
    expect(z.toJSONSchema(JsonValue, { io: 'input' })).toMatchObject({
      $defs: {
        JsonValue: {
          anyOf: expect.arrayContaining([
            expect.objectContaining({
              type: 'object',
              propertyNames: { type: 'string', not: { const: '__proto__' } },
              not: {
                required: ['constructor'],
                properties: { constructor: { type: 'object', required: ['prototype'] } },
              },
            }),
          ]),
        },
      },
    });
  });
});
