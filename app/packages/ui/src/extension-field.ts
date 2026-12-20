import { type JsonValue, SchemaNode, type SettingField } from '@cedarloom/core';

/**
 * An extension's setting or action input as the setting controls take it: its name, its schema with the extension's
 * description, its value. A schema the controls do not read, such as one with boolean subschemas, takes the JSON control.
 */
export const extensionField = ({
  name,
  description,
  schema,
  value,
}: {
  name: string;
  description: string;
  schema: unknown;
  value: JsonValue | undefined;
}): SettingField => ({
  path: [name],
  node: { ...SchemaNode.safeParse(schema).data, description },
  value,
  hidden: false,
  effects: [],
  source: undefined,
  resolved: undefined,
});
