import { type JsonValue, SchemaNode, type SettingField } from '@cedarloom/core';
import type { Entered } from './setting-simple-control.tsx';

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
