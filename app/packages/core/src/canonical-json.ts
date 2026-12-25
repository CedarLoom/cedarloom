import { z } from 'zod';

/** A JSON value as `JSON.parse` returns it. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

// zod's record drops a "__proto__" member without an error, before any key check, so the raw input is checked beside it.
const hasProtoMember = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(hasProtoMember);
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(([key, item]) => key === '__proto__' || hasProtoMember(item));
};

// The server's JSON parser refuses a "__proto__" member and a "constructor" object with a "prototype" member in a request
// body, so the API document names both limits; only the parser enforces the second, so values read from files and the
// CLI keep it. Its own id keeps the recursive schema out of the shared definitions, where the response schemas' would
// replace the request schemas'.
const MemberName = z.string().meta({ not: { const: '__proto__' } });
const CONSTRUCTOR_PROTOTYPE = {
  required: ['constructor'],
  properties: { constructor: { type: 'object', required: ['prototype'] } },
};
const JsonShape: z.ZodType<JsonValue> = z
  .lazy(() =>
    z.union([
      z.string(),
      z.number(),
      z.boolean(),
      z.null(),
      z.array(JsonShape),
      z.record(MemberName, JsonShape).meta({ not: CONSTRUCTOR_PROTOTYPE }),
    ]),
  )
  .meta({ id: 'JsonValue' });

// zod merges the two sides of an intersection with a scan per object key, so the check answers an outline without object
// members, which merges with the parsed value in linear time.
const outline = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(outline);
  return typeof value === 'object' && value !== null ? {} : value;
};

const NoProto = z
  .unknown()
  .refine((value) => !hasProtoMember(value), 'a "__proto__" member cannot be stored')
  .overwrite(outline);

const JsonObjectShape = z.record(MemberName, JsonShape).meta({ not: CONSTRUCTOR_PROTOTYPE });

// An intersection runs the check on the raw input beside the parse and, unlike a transform, also encodes responses; the API
// document shows the check as an empty schema beside JsonValue's.
/** A JSON value as `JSON.parse` returns it; a "__proto__" member is refused, not dropped. */
export const JsonValue = z.intersection(NoProto, JsonShape);

/** The same limits for an object schema with members of its own, whose other members are `JsonValue`. */
export const MEMBER_LIMITS = { propertyNames: { not: { const: '__proto__' } }, not: CONSTRUCTOR_PROTOTYPE };

/** A JSON object for request bodies; `MemberName` and `CONSTRUCTOR_PROTOTYPE` match the server's JSON parser limits. */
export const JsonObject = JsonObjectShape;
