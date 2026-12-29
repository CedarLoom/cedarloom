import type { JsonValue, SchemaNode, SettingField } from '@cedarloom/core';

/** A setting that is off, or auto, or else a value: what it holds while off, and the schema of its value. */
export interface OffOr {
  off: false | 'auto';
  value: SchemaNode;
}

// The one value of a form that turns the setting off, undefined for any other form.
const offOf = (node: SchemaNode): OffOr['off'] | undefined => {
  const only = node.const ?? (node.enum?.length === 1 ? node.enum[0] : undefined);
  return only === false || only === 'auto' ? only : undefined;
};

/** The two forms of a setting whose schema is false, or "auto", or a value; null for any other. */
export const offOrOf = ({ anyOf = [] }: SchemaNode): OffOr | null => {
  const at = anyOf.findIndex((form) => offOf(form) !== undefined);
  const [form, value] = [anyOf[at], anyOf[1 - at]];
  const off = form && offOf(form);
  return anyOf.length !== 2 || off === undefined || value === undefined ? null : { off, value };
};

/** Whether the value of a form is a number, which one control enters beside the word for none. */
export const isNumber = ({ value: { type } }: OffOr): boolean => type === 'integer' || type === 'number';

/** Whether the setting is on by what its scope holds, else by what applies, null where nothing does, and the value its control starts from: that one, or while off the default; undefined where none is named, as another number would hold back what ran until then. */
export const startOfValue = (
  { value, resolved, node }: SettingField,
  form: OffOr,
): { on: boolean | null; value: JsonValue | undefined } => {
  const applies = [value, resolved, node.default].find((one) => one !== undefined);
  if (applies !== undefined && applies !== form.off) return { on: true, value: applies };
  const first = [resolved, node.default, form.value.default];
  return {
    on: applies === undefined ? null : false,
    value: first.find((one) => one !== undefined && one !== form.off),
  };
};

/** The setting as the control of its value takes it. */
export const valueField = (field: SettingField, { value: node }: OffOr): SettingField => ({ ...field, node });
