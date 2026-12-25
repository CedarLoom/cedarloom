import type { JsonValue } from './canonical-json.ts';

/** Whether a key of a config file is a comment. */
export const isComment = (key: string): boolean => key.startsWith('//');

/** Whether a value is an object of keys, so neither null nor a list. */
const isObject = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// What a scope holds as one text: none, null and an empty map alike, without a map's comments and key order.
const written = (value: JsonValue | undefined): string =>
  JSON.stringify(value ?? null, (_key, at: JsonValue) => {
    if (!isObject(at)) return at;
    const entries = Object.entries(at).filter(([key]) => !isComment(key));
    return entries.length === 0 ? null : Object.fromEntries(entries.toSorted(([a], [b]) => a.localeCompare(b)));
  });

/** Whether two values a scope holds say the same. */
export const sameSaved = (one: JsonValue | undefined, other: JsonValue | undefined): boolean =>
  written(one) === written(other);
