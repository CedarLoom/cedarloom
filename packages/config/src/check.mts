// Checks a value against its form with the validator ajv made of the form ahead of time (validators.mts), so no hook loads ajv, and gives
// each failure the config's own text at its key path. A form names a text where its type says too little (ruled), and leaves to its
// kind's code what it cannot state (inCode).
import { hash } from 'node:crypto';
import { type Failure, validators } from './validators.mts';
import { IN_CODE, isStrings, OWN_RULE, RULE, type Schema, shown, wholeRule } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const METADATA = new Set(['title', 'description', 'default', 'examples']);
// What of a form decides whether a value fits, which its validator is made of: no texts, no defaults, nothing for the parts its kind's
// code checks. A minLength of 1 is a pattern here, as ajv's own length keywords need a helper the validators would have to import.
export function checkedPart(form: unknown, names = false): unknown {
  if (Array.isArray(form)) return form.map((item) => checkedPart(item));
  if (!isObject(form)) return form;
  if (IN_CODE in form) return {};
  return Object.fromEntries(Object.entries(form).filter(([key]) => names || !(METADATA.has(key) || key.startsWith('x-')))
    .map(([key, value]) => (key === 'minLength' && value === 1 && !names ? ['pattern', '[^]'] : [key, checkedPart(value, !names && (key === 'properties' || key === 'patternProperties'))])));
}
export const formHash = (form: Schema) => hash('sha256', JSON.stringify(checkedPart(form)));

const current = new Set<string>();
// The validator of the form name. One that is missing or made of another form stops the load: a value it takes was never checked.
function validatorOf(name: string, form: Schema) {
  const found = Object.hasOwn(validators, name) ? validators[name] : undefined;
  if (!current.has(name)) {
    if (typeof found?.check !== 'function' || found.form !== formHash(form)) throw new Error(`packages/config/src/validators.mts has no current check of ${name}, so no config is read: reinstall the plugin, or in a checkout run node .github/scripts/skills-doc.mjs`);
    current.add(name);
  }
  return found!.check;
}

const stepsOf = (pointer: string) => pointer.split('/').slice(1).map((step) => step.replaceAll('~1', '/').replaceAll('~0', '~'));
// The form a value's key or index key of form is held to; undefined where form does not say.
function heldBy(form: Schema, key: string): Schema | undefined {
  const { prefixItems, items, properties, patternProperties } = form as { prefixItems?: Schema[]; items?: Schema; properties?: Record<string, Schema>; patternProperties?: Record<string, Schema> };
  if (form['type'] === 'array') return prefixItems?.[Number(key)] ?? items;
  if (properties && Object.hasOwn(properties, key)) return properties[key];
  return Object.entries(patternProperties ?? {}).find(([pattern]) => new RegExp(pattern, 'u').test(key))?.[1];
}

// The text of value, which does not fit form.
function ruleOf(form: Schema, value?: unknown): string {
  const own = (form as Record<symbol, unknown>)[RULE] ?? (form as Record<symbol, unknown>)[OWN_RULE];
  if (typeof own === 'function') return own(value) as string;
  if (typeof own === 'string') return own;
  if (isStrings(form['enum'])) return `must be one of ${(form['enum'] as string[]).join(', ')}`;
  const { type, minimum, maximum } = form;
  if (type === 'boolean') return 'must be true or false';
  if (type === 'object') return 'must be an object';
  if (type === 'integer') return wholeRule([minimum as number, maximum as number]);
  return `must be a ${String(type ?? 'value')} ${minimum === undefined ? 'as the schema gives it' : `from ${String(minimum)} to ${String(maximum)}`}`;
}

// quoted: an unknown key is named as JSON writes it. ignored takes the unknown keys instead (values.mts unknownKeys).
type Options = { ignored?: string[] | undefined; quoted?: boolean };
// The error of one failure of a value at path: at the outermost form that names a text for all it holds, else at the value that fails.
function errorOf(root: Schema, value: unknown, path: string, failure: Failure, { ignored, quoted }: Options): string | undefined {
  let form = root, place = path, at = value;
  for (const key of stepsOf(failure.instancePath)) {
    const held = RULE in form ? undefined : heldBy(form, key);
    if (!held) break;
    place += form['type'] === 'array' ? `[${key}]` : `.${shown(key)}`;
    form = held;
    at = (at as Record<string, unknown>)[key];
  }
  if (RULE in form) return `${place}: ${ruleOf(form, at)}`;
  const { additionalProperty: extra, missingProperty: missing } = failure.params;
  if (extra !== undefined) {
    place += `.${quoted ? JSON.stringify(extra) : shown(extra)}`;
    if (ignored) { ignored.push(place); return undefined; }
    return `${place}: unknown key, expected one of ${Object.keys(form['properties'] as object).join(', ')}`;
  }
  return missing === undefined ? `${place}: ${ruleOf(form)}` : `${place}.${missing}: ${ruleOf(heldBy(form, missing) ?? form)}`;
}

// The errors of value at path against form, whose validator is name's.
export function formErrors(name: string, form: Schema, value: unknown, path: string, options: Options = {}): string[] {
  const check = validatorOf(name, form);
  if (check(value)) return [];
  // A refusal without a failure is still one.
  const failures = check.errors?.length ? check.errors : [{ instancePath: '', params: {} }];
  return [...new Set(failures.flatMap((failure) => errorOf(form, value, path, failure, options) ?? []))];
}
