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

/** A JSON object for request bodies; `MemberName` and `CONSTRUCTOR_PROTOTYPE` match the server's JSON parser limits. */
export const JsonObject = JsonObjectShape;

/** A hash function over bytes; CedarLoom passes SHA-256 as 64 lowercase hex digits. */
export type Hasher = (bytes: Uint8Array) => string;

// RFC 8785, section 3.2.3: keys sort by their UTF-16 code units, which is how JavaScript compares strings.
const byKey = ([a]: readonly [string, JsonValue], [b]: readonly [string, JsonValue]): number => (a < b ? -1 : 1);

// RFC 8785, section 3.2.2.2: a lone surrogate is an error, where JSON.stringify would escape it.
const quoted = (text: string): string => {
  if (!text.isWellFormed()) throw new RangeError('a string with a lone surrogate has no JSON form');
  return JSON.stringify(text);
};

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** JSON text with sorted keys and no whitespace, so equal values give equal text: RFC 8785 (JCS). */
export const canonicalJson = (value: JsonValue): string => {
  // Array.from visits holes as undefined, which is refused, where map would skip them and write "[,]".
  if (Array.isArray(value)) return `[${Array.from(value, canonicalJson).join(',')}]`;
  if (typeof value === 'string') return quoted(value);
  // JSON.stringify writes null for these, which would hash a value other than the one given.
  if (typeof value === 'number' && !Number.isFinite(value)) throw new RangeError(`${value} has no JSON form`);
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value);
  // A value outside JsonValue (undefined, a function, a Date) would otherwise give text that is not JSON, or {}.
  if (typeof value !== 'object' || !isPlainObject(value)) throw new TypeError('the value has no JSON form');
  const members = Object.entries(value).toSorted(byKey);
  return `{${members.map(([key, item]) => `${quoted(key)}:${canonicalJson(item)}`).join(',')}}`;
};

/** The hash of a value's canonical JSON, encoded as UTF-8. */
export const canonicalHash = (value: JsonValue, hash: Hasher): string =>
  hash(new TextEncoder().encode(canonicalJson(value)));
