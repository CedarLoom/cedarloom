import { JsonValue, type SchemaNode } from '@cedarloom/core';

/** How a setting is entered: a choice of its values, a number, text, or JSON for anything else. */
export type DraftKind = 'boolean' | 'enum' | 'integer' | 'number' | 'string' | 'json';

/** The control a setting's schema node takes. */
export const draftKind = ({ type, enum: values }: SchemaNode): DraftKind => {
  if (values !== undefined) return 'enum';
  if (type === 'boolean' || type === 'integer' || type === 'number' || type === 'string') return type;
  return 'json';
};

/** A setting's value as its control holds it: text, empty where the scope sets none. */
export const draftOf = (kind: DraftKind, value: JsonValue | undefined): string => {
  if (value === undefined) return '';
  if (kind === 'string' && typeof value === 'string') return value;
  if ((kind === 'integer' || kind === 'number') && typeof value === 'number') return String(value);
  return JSON.stringify(value, null, kind === 'json' ? 2 : undefined);
};

// JSON text's value, undefined where it is no JSON.
const parsed = (text: string): JsonValue | undefined => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const value = JsonValue.safeParse(json);
  return value.success ? value.data : undefined;
};

/** The value a control's text sends, undefined while it holds none of its kind. */
export const draftValue = (kind: DraftKind, draft: string): JsonValue | undefined => {
  if (kind === 'string') return draft === '' ? undefined : draft;
  if (kind === 'integer' || kind === 'number') {
    const number = draft.trim() === '' ? Number.NaN : Number(draft);
    return Number.isFinite(number) && (kind === 'number' || Number.isInteger(number)) ? number : undefined;
  }
  return draft.trim() === '' ? undefined : parsed(draft);
};
