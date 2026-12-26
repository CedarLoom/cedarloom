import type { JsonValue } from '@cedarloom/core';
import { valueAt } from './setting-rows.ts';

/** How the id of every own rule starts; alone it is the id of a rule still to be added, which no rule can have. */
export const OWN_PREFIX = 'custom-';

/** What a call must hold to match: each field that is filled in, and one row alone is enough. */
export const MATCH_FIELDS = ['command', 'option', 'path'] as const;
type MatchRow = { key: number } & Record<(typeof MATCH_FIELDS)[number], string>;

/** The two lists of examples: calls the rule must catch and calls it must let pass. */
export const EXAMPLE_LISTS = ['refused', 'passes'] as const;
export type ExampleRow = { key: number; kind: 'command' | 'path'; text: string };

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
          ? { key, kind: 'command', text: one }
          : { key, kind: 'path', text: textAt(one, 'path') },
    );
    return rows.length > 0 ? rows : withExample([]);
  };
  const match = listAt(entry, 'match').map((one, key) => ({
    key,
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

const examplesIn = (rows: readonly ExampleRow[]): JsonValue[] =>
  rows.map(({ kind, text }) => (kind === 'command' ? text : { path: text.trim() }));

/** The rule as the config holds it. An empty row stays, so that an error names the row it is about; `enabled` stays as it is. */
export const entryOf = (draft: RuleDraft, held: JsonValue | undefined): JsonValue => {
  const enabled = valueAt(held, ['enabled']);
  return {
    ...(enabled !== undefined && { enabled }),
    description: draft.description.trim(),
    match: draft.match.map((row) =>
      Object.fromEntries(
        MATCH_FIELDS.flatMap((field) => (row[field].trim() === '' ? [] : [[field, row[field].trim()]])),
      ),
    ),
    action: draft.action,
    reason: draft.reason.trim(),
    examples: { refused: examplesIn(draft.refused), passes: examplesIn(draft.passes) },
  };
};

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
