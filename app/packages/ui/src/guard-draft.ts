import { isComment, type JsonValue } from '@cedarloom/core';
import { valueAt } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

/** How the id of every own rule starts; alone it is the id of a rule still to be added, which no rule can have. */
export const OWN_PREFIX = 'custom-';

/** What a call must hold to match: each field that is filled in, and one row alone is enough. */
export const MATCH_FIELDS = ['command', 'option', 'path'] as const;
/** A row of a list, with what the config holds for it, none for a new one. */
type Row = { key: number; held?: JsonValue };
type MatchRow = Row & Record<(typeof MATCH_FIELDS)[number], string>;

/** The two lists of examples: calls the rule must catch and calls it must let pass. */
export const EXAMPLE_LISTS = ['refused', 'passes'] as const;
export type ExampleRow = Row & { kind: 'command' | 'path'; text: string };

/** An own rule while it is edited. */
export type RuleDraft = {
  name: string;
  description: string;
  match: MatchRow[];
  action: 'refuse' | 'ask';
  reason: string;
} & Record<(typeof EXAMPLE_LISTS)[number], ExampleRow[]>;

const nextKey = (rows: readonly { key: number }[]): number => Math.max(-1, ...rows.map(({ key }) => key)) + 1;
export const withMatch = (rows: readonly MatchRow[]): MatchRow[] => [
  ...rows,
  { key: nextKey(rows), command: '', option: '', path: '' },
];
export const withExample = (rows: readonly ExampleRow[]): ExampleRow[] => [
  ...rows,
  { key: nextKey(rows), kind: 'command', text: '' },
];

const textAt = (value: JsonValue | undefined, ...path: string[]): string => {
  const found = valueAt(value, path);
  return typeof found === 'string' ? found : '';
};
const listAt = (value: JsonValue | undefined, ...path: string[]): JsonValue[] => {
  const found = valueAt(value, path);
  return Array.isArray(found) ? found : [];
};

/** The own rule `id` as the config holds it in `entry`, or an empty one with a row to fill in for each list. */
export const draftOf = (id: string, entry: JsonValue | undefined): RuleDraft => {
  const examplesOf = (list: (typeof EXAMPLE_LISTS)[number]): ExampleRow[] => {
    const rows = listAt(entry, 'examples', list).map(
      (one, key): ExampleRow =>
        typeof one === 'string'
          ? { key, held: one, kind: 'command', text: one }
          : { key, held: one, kind: 'path', text: textAt(one, 'path') },
    );
    return rows.length > 0 ? rows : withExample([]);
  };
  const match = listAt(entry, 'match').map((one, key) => ({
    key,
    held: one,
    command: textAt(one, 'command'),
    option: textAt(one, 'option'),
    path: textAt(one, 'path'),
  }));
  return {
    name: id.slice(OWN_PREFIX.length),
    description: textAt(entry, 'description'),
    match: match.length > 0 ? match : withMatch([]),
    action: textAt(entry, 'action') === 'ask' ? 'ask' : 'refuse',
    reason: textAt(entry, 'reason'),
    refused: examplesOf('refused'),
    passes: examplesOf('passes'),
  };
};

const fieldsOf = (held: JsonValue | undefined): Record<string, JsonValue> => (isObject<JsonValue>(held) ? held : {});
// A text without the space around it, but one the config holds as it is: the space may be part of a file's name.
const written = (typed: string, held: JsonValue | undefined): string => (typed === held ? typed : typed.trim());

const matchIn = (row: MatchRow): JsonValue => {
  const fields = { ...fieldsOf(row.held) };
  for (const field of MATCH_FIELDS) fields[field] = written(row[field], valueAt(row.held, [field]));
  return Object.fromEntries(Object.entries(fields).filter(([key, value]) => isComment(key) || value !== ''));
};
const exampleIn = ({ held, kind, text }: ExampleRow): JsonValue =>
  kind === 'command' ? text : { ...fieldsOf(held), path: written(text, valueAt(held, ['path'])) };

/**
 * The rule as the config holds it. An empty row stays, so that an error names the row it is about; `enabled` and the comments of
 * what is `held` stay as they are.
 */
export const entryOf = (draft: RuleDraft, held: JsonValue | undefined): JsonValue => ({
  ...fieldsOf(held),
  description: written(draft.description, valueAt(held, ['description'])),
  match: draft.match.map(matchIn),
  action: draft.action,
  reason: written(draft.reason, valueAt(held, ['reason'])),
  examples: {
    ...fieldsOf(valueAt(held, ['examples'])),
    refused: draft.refused.map(exampleIn),
    passes: draft.passes.map(exampleIn),
  },
});

/** What is wrong with one field, as `ui.guards.form.error` words it. */
type FieldError =
  'name' | 'taken' | 'description' | 'row' | 'command' | 'option' | 'path' | 'reason' | 'example' | 'missed' | 'caught';
export type FieldErrors = ReadonlyMap<string, FieldError>;

const ERRORS: readonly [RegExp, (field: string, said: string) => [string, FieldError] | null][] = [
  [/^$/, () => ['name', 'name']],
  [/^description$/, () => ['description', 'description']],
  [/^reason$/, () => ['reason', 'reason']],
  [/^match\[\d+\]$/, (field) => [`${field}.command`, 'row']],
  [/^match\[\d+\]\.command$/, (field) => [field, 'command']],
  [/^match\[\d+\]\.option$/, (field) => [field, 'option']],
  [/^match\[\d+\]\.path$/, (field) => [field, 'path']],
  // The rule was tried on the example: a list refuses what does not go as it says.
  [
    /^examples\.(?:refused|passes)\[\d+\]/,
    (field, said) => {
      const place = field.replace(/^examples\./, '').replace(/\]\.path$/, ']');
      if (!said.startsWith('the rule ')) return [place, 'example'];
      return [place, place.startsWith('refused') ? 'missed' : 'caught'];
    },
  ],
];

// The error in one line of the loader about the rule whose key follows `at`; null where it names no field of the form.
const errorIn = (line: string, at: string): [string, FieldError] | null => {
  const [, about] = line.split(at, 2);
  const [, field = '', said] = /^(?:\.(\S+))?: (.+)$/.exec(about ?? '') ?? [];
  if (said === undefined) return null;
  return ERRORS.find(([fits]) => fits.test(field))?.[1](field, said) ?? null;
};

/**
 * The errors in `reason`, what the config loader said of the rule `id`, each by the field it belongs to: `match[0].command`,
 * `passes[1]`; null where a line of it names no field of the form, so that the whole of it has to show.
 */
export const fieldErrors = (id: string, reason: string): FieldErrors | null => {
  const [head = '', ...lines] = reason.trim().split('\n');
  // Another head means that the config is refused as it is, whatever the form holds.
  if (!head.startsWith('not written: the loader refuses')) return null;
  const errors = lines.map((line) => errorIn(line, `: guard.rules.${id}`)).filter((error) => error !== null);
  return errors.length > 0 && errors.length === lines.length ? new Map(errors) : null;
};
