import type { KnownAgent } from '@cedarloom/core';
import { text } from './message.ts';

/** Each active agent's models per grade, as the grade table lists them (`/api/agents`). */
export type Grades = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

const STEPS = new Set(['build', 'review', 'verify']);

/** An override text, `<kind>:[<step>:]<value>`, as its kind, scope (task for the whole task) and value. */
export const partsOf = (choice: string): { kind: string; scope: string; value: string } => {
  const [kind = '', first = '', ...rest] = choice.split(':');
  // A value may hold colons (an OpenCode model's), so only a step name before the value is a scope.
  return STEPS.has(first) && rest.length > 0
    ? { kind, scope: first, value: rest.join(':') }
    : { kind, scope: 'task', value: [first, ...rest].join(':') };
};

// The vendors' names, the same in every language.
const VENDORS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    claude: 'Claude',
    codex: 'Codex',
    antigravity: 'Antigravity',
    opencode: 'OpenCode',
    copilot: 'Copilot CLI',
  } satisfies Record<(typeof KnownAgent.options)[number], string>),
);
const vendorName = (vendor: string): string => VENDORS.get(vendor) ?? vendor;

/** A model id as a name: its last path part in words after its vendor, the parts of its version joined by a point. */
export const modelName = (vendor: string, model: string): string => {
  const id = model.split('/').at(-1) ?? model;
  const words = (id.startsWith(`${vendor}-`) ? id.slice(vendor.length + 1) : id)
    .replaceAll(/(?<=-\d{1,2})-(?=\d{1,2}(?:-|$))/g, '.')
    .split('-')
    .map((word) => (/^gpt$/i.test(word) ? 'GPT' : word.charAt(0).toUpperCase() + word.slice(1)));
  return `${vendorName(vendor)} ${words.join(' ')}`;
};

// A grade's name, with the first model the grade table gives it on the vendor, or on each active agent without one.
const gradeName = (grade: string, vendor: string | null, grades: Grades): string => {
  const on = vendor === null ? Object.keys(grades) : [vendor];
  const models = on.flatMap((agent) => {
    const first = grades[agent]?.[grade]?.[0];
    return first === undefined ? [] : [modelName(agent, first)];
  });
  const name = text('ui.model.grade-name', { grade });
  return models.length === 0 ? name : text('ui.model.graded', { grade: name, models: models.join(', ') });
};

/** The name of an override text's value: a grade with its models, an effort or a vendor; vendor is the one the step picks. */
export const valueName = (kind: string, value: string, grades: Grades, vendor: string | null = null): string => {
  if (kind === 'model') return gradeName(value, vendor, grades);
  return kind === 'vendor' ? vendorName(value) : text('ui.model.effort-name', { effort: value });
};

/** Where each effort text is valid, as `cedarloom model choices` gives it: alone, and with which agents. */
export type Efforts = Readonly<Record<string, { alone: boolean; vendors: readonly string[] }>>;

/** Whether an effort may be picked with the vendor picked so far, none or the task's: an effort the choices do not rate is left to the server. */
export const effortFits = (efforts: Efforts, scope: string, value: string, vendor: string | null): boolean => {
  const where = efforts[scope === 'task' ? `effort:${value}` : `effort:${scope}:${value}`];
  return where === undefined || (vendor === null ? where.alone : where.vendors.includes(vendor));
};

/** The name of a step: the whole task or a flow step. */
export const scopeName = (scope: string): string => text('ui.model.scope-name', { scope });

/**
 * An override text as the owner reads it: "Build: Frontier (Claude Opus)", "Review effort: Max", "All steps vendor:
 * Codex". texts are those of the override, which tell the vendor a model of the same step runs on.
 */
export const textName = (choice: string, grades: Grades, texts: readonly string[] = []): string => {
  const { kind, scope, value } = partsOf(choice);
  const vendors = texts.map(partsOf).filter((p) => p.kind === 'vendor');
  const vendor = (vendors.find((p) => p.scope === scope) ?? vendors.find((p) => p.scope === 'task'))?.value ?? null;
  return text('ui.model.named', { kind, scope: scopeName(scope), value: valueName(kind, value, grades, vendor) });
};

/** An override's texts as the owner reads them, in one line. */
export const textsName = (texts: readonly string[], grades: Grades): string =>
  texts.map((choice) => textName(choice, grades, texts)).join(', ');

/**
 * What a run recorded as asking for its models (a tracker label such as `cl:model:build:frontier`, or a stored text) as the
 * owner reads it; a name with no kind in it, as a renamed label prefix may be, stays as recorded.
 */
export const askedName = (asked: string, grades: Grades): string => {
  const parts = asked.split(':');
  const at = parts.findIndex((part) => ['model', 'effort', 'vendor'].includes(part.toLowerCase()));
  return at < 0 ? asked : textName(parts.slice(at).join(':').toLowerCase(), grades);
};

/** A model a run ran on as the owner reads it: "Claude Opus, High". */
export const candidateName = ({
  agent,
  model,
  effort,
}: {
  agent: string;
  model: string;
  effort?: string | undefined;
}): string =>
  [modelName(agent, model), effort === undefined ? null : valueName('effort', effort, {})].filter(Boolean).join(', ');

/** The grade table of the repository of issue, ignoring case as the watcher matches it; none until read. */
export const gradesOf = (byIssue: Readonly<Record<string, Grades>> | undefined, issue: string): Grades =>
  Object.entries(byIssue ?? {}).find(([key]) => key.toLowerCase() === issue.toLowerCase())?.[1] ?? {};
