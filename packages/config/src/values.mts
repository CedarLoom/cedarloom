// What every kind of setting (settings-*.mts) is made of: the layers of a load, the checks of a value and the forms --schema prints.
import { REPO_NAME } from '@cedarloom/contracts/names';

export type Layer = 'default' | 'user' | 'owner' | 'local' | 'project';
export type Env = Record<string, string | undefined>;
// One layer's models section; at is its key path in the file, for errors; settings is the checked object that holds it; ignored, the
// project config's keys this version does not know (projectErrors).
export type Found = { layer: Layer; path: string; at: string; models: unknown; settings: Record<string, unknown>; ignored?: string[] };
// The checked layers of one load, as each kind resolves its settings from them: user, the user config's own settings; owners, each layer
// but the project config; repoFile, the project config; repo, the repository the load is for.
export type Layers = { found: Found[]; user: Record<string, unknown>; owners: Found[]; repoFile: Found | undefined; repo: string | undefined; env: Env };
// The layer that decides a key where the last layer that sets it does not tell (resolve.mts sourceOf).
export type Sources = [key: string, layer: Layer][];

// file: the error is that file's alone, which the hook leaves out.
export type FileLayer = 'user' | 'project';
export class Refused extends Error {
  readonly file: FileLayer | undefined;
  constructor(message: string, file?: FileLayer) {
    super(message);
    this.file = file;
  }
}
// The one command that rewrites a config of an earlier form (cli/src/config-migrate.mts).
export const MIGRATE = 'cedarloom config migrate';
export const codeOf = (error: unknown) => (error instanceof Error && 'code' in error ? String(error.code) : undefined);

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
// Comment keys start with //, as in cedarloom.json.
export const entries = (o: Record<string, unknown>) => Object.entries(o).filter(([k]) => !k.startsWith('//'));
// A key from a file on its way to the terminal: a control or format character becomes a ?.
export const shown = (key: string) => key.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

// The unknown keys of an object at path, each "<path>.<key>: <rule>", or the one error that it is no object. Given ignored (the
// project config's), each unknown key goes there as "<path>.<key>" instead: a newer version's setting, which this one never reads.
export function unknownKeys(value: unknown, path: string, allowed: string[], ignored?: string[]): string[] {
  if (!isObject(value)) return [`${path}: must be an object`];
  const unknown = entries(value).filter(([k]) => !allowed.includes(k)).map(([k]) => `${path}.${shown(k)}`);
  // A loop, not push(...unknown): spreading a file's 100,000s of keys overflows the stack.
  if (ignored) { for (const at of unknown) ignored.push(at); return []; }
  return unknown.map((at) => `${at}: unknown key, expected one of ${allowed.join(', ')}`);
}

export const isStrings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.length > 0);
// Each entry once, ignoring case as GitHub names do.
export const once = (list: string[]) => new Set(list.map((s) => s.toLowerCase())).size === list.length;
// A path from the repository root as the watcher matches it, by prefix: no leading / or ./, no . or .. segment, no empty segment,
// no wildcard, backslash or control character, which would match nothing.
export const PATH = /^(?!\/)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^*?\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
// A whole number in a range [lowest, highest]: a kind's RANGE holds the ranges its check and its form take.
export const isWhole = (v: unknown, [min, max]: readonly [number, number]) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
export const wholeRule = ([min, max]: readonly [number, number]) => `must be a whole number from ${min} to ${max}`;

// A value only the user or local config sets.
export const ownerOnly = (value: unknown, path: string, inProject: boolean) => (inProject && value !== undefined ? [`${path}: set it in the user or local config`] : []);
// The errors of a value at path that must be one of list, where set.
export const oneOf = (value: unknown, list: readonly string[], path: string) => (value !== undefined && !(list as readonly unknown[]).includes(value) ? [`${path}: must be one of ${list.join(', ')}`] : []);
// A command line: one line with a non-space character and no control or format character.
export const COMMAND = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,1000}$/u;
// A path glob from the repository root as an area names it: * and ? within a segment, ** across segments; no leading or trailing /,
// no . or .. segment, no empty segment, backslash or control character.
export const GLOB = /^(?!\/)(?!.*\/$)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;

// The value of settings at keys, undefined where a step is no object.
export const valueAt = (settings: Record<string, unknown>, keys: string[]) => keys.reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), settings);
// The value of each of layers that sets keys, in order.
export const valuesIn = (layers: Found[], keys: string[]) => layers.flatMap(({ settings }) => {
  const value = valueAt(settings, keys);
  return value === undefined ? [] : [value];
});
// The value of the last of layers that sets keys, else fallback; and the lists all of them set, each entry once.
export const lastOf = <T,>(layers: Found[], keys: string[], fallback: T) => (valuesIn(layers, keys).at(-1) as T | undefined) ?? fallback;
export const addedUp = (layers: Found[], keys: string[]) => [...new Set(valuesIn(layers, keys).flat() as string[])];
// Whether value sets anything: an object with no field set sets nothing.
export const setsField = (value: unknown): boolean => (isObject(value) ? Object.values(value).some(setsField) : value !== undefined);

// What a key changes: what an agent session may do on GitHub, post there from this machine or run on it (security), or what the
// watcher merges or what lifts a hold on a merge (merging).
export type Effect = 'security' | 'merging';
export type Schema = Record<string, unknown>;
// The marks a form carries for its check (check.mts), which --schema does not print. ruled: the text for whatever in it does not fit, at
// its own path, or what gives that text for the value there. ownRule: its own text, while each part it holds keeps its own. inCode: the
// check is its kind's code's, and why.
export const RULE = Symbol('rule'), OWN_RULE = Symbol('own rule'), IN_CODE = Symbol('in code');
export const ruled = (rule: string | ((value: unknown) => string), form: Schema): Schema => ({ ...form, [RULE]: rule });
export const ownRule = (rule: string, form: Schema): Schema => ({ ...form, [OWN_RULE]: rule });
export const inCode = (why: string, form: Schema): Schema => ({ ...form, [IN_CODE]: why });
// form with its plain name, the title the command line, the docs and the app show a setting by; config-schema.mts refuses one without.
export const named = (title: string, form: Schema): Schema => ({ title, ...form });
export const bool = (description: string, value?: boolean): Schema => ({ type: 'boolean', ...(value === undefined ? {} : { default: value }), description });
export const whole = ([minimum, maximum]: readonly [number, number], description: string, value?: number): Schema => ({ type: 'integer', minimum, maximum, ...(value === undefined ? {} : { default: value }), description });
export const pattern = (re: RegExp, description: string): Schema => ({ type: 'string', pattern: re.source, description });
export const strings: Schema = { type: 'string', minLength: 1 };
// An object of the given keys and comment keys (//), as unknownKeys reads it.
export const fields = (properties: Record<string, Schema>, description: string): Schema => ({ type: 'object', additionalProperties: false, patternProperties: { '^//': {} }, properties, description });
// An object whose keys match key, each value of form.
export const keyed = (key: RegExp, form: Schema, description: string): Schema => ({ type: 'object', additionalProperties: false, patternProperties: { '^//': {}, [key.source]: form }, description });
export const ABSOLUTE = /^\//;
// REPO_NAME already rejects trailing .git in any case, as repoKeyErrors takes it.
export const REPOSITORY = REPO_NAME;
