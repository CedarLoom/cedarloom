import { type JsonValue, SchemaNode, type SettingField } from '@cedarloom/core';
import type { Entered } from './setting-simple-control.tsx';

const listOf = (value: JsonValue): JsonValue[] => (Array.isArray(value) ? value : [value]);

// Whether each keyword that can refuse null takes it; a manifest allows no `$ref`.
const NULL_RULES = new Map<string, (value: JsonValue) => boolean>([
  ['type', (value) => listOf(value).includes('null')],
  ['const', (value) => value === null],
  ['enum', (value) => listOf(value).includes(null)],
  ['allOf', (value) => listOf(value).every((one) => takesNull(one))],
  ['anyOf', (value) => listOf(value).some((one) => takesNull(one))],
  ['oneOf', (value) => listOf(value).filter((one) => takesNull(one)).length === 1],
  ['not', (value) => !takesNull(value)],
]);

/**
 * Whether a schema takes null as a value, as `cedarloom ext set` decides it: every keyword has to. It reads the schema as the
 * manifest gives it, since `SchemaNode` drops `allOf` and `not`.
 */
export const takesNull = (schema: JsonValue): boolean =>
  Object.entries<JsonValue>(Object(schema)).every(([keyword, value]) => NULL_RULES.get(keyword)?.(value) ?? true);

/**
 * An extension's setting or action input as the setting controls take it: its name, its schema with the extension's
 * description, its value, and the command that sets it, which shows for a schema without a control, such as one with boolean subschemas.
 */
export const extensionField = ({
  name,
  description,
  schema,
  value,
  command,
}: {
  name: string;
  description: string;
  schema: unknown;
  value: JsonValue | undefined;
  command: string;
}): SettingField & Pick<Entered, 'command'> => ({
  path: [name],
  node: { ...SchemaNode.safeParse(schema).data, description },
  value,
  hidden: false,
  effects: [],
  resolved: undefined,
  command,
});
