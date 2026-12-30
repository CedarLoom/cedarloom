// The forms Settings edits a `models.<role>` value in. A value none of them shows in full has no form, so it is
// shown as it is and never rewritten.
import { z } from 'zod';
import { ModelGrade, type ModelRole } from './agents.ts';
import { ChoiceRisk } from './choices.ts';
import type { JsonValue } from './canonical-json.ts';
import { sameSaved } from './same-saved.ts';

/** A candidate as the editor holds it: effort null where the value names none. */
export interface RoleCandidate {
  agent: string;
  model: string;
  effort: string | null;
}

/** A reviewer the editor changes, or one it keeps as written: a command or a grade. */
type Reviewer = { candidates: RoleCandidate[] } | { kept: JsonValue };

/** What one risk class, or a role without classes, is set to. */
export type ClassChoice =
  | { form: 'unset' }
  | { form: 'models'; candidates: RoleCandidate[] }
  | { form: 'grade'; grade: ModelGrade; effort: string | null }
  | { form: 'reviewers'; reviewers: Reviewer[] };

export type ModelChoice =
  ClassChoice | { form: 'wait' } | { form: 'classes'; classes: Record<ChoiceRisk, ClassChoice> };

const CandidateValue = z.strictObject({ agent: z.string(), model: z.string(), effort: z.string().optional() });
const CandidateValues = z.array(CandidateValue).min(1);
const GradeValue = z.union([ModelGrade, z.strictObject({ grade: ModelGrade, effort: z.string() })]);

const CLASS_ROLES: ReadonlySet<ModelRole> = new Set(['build', 'review', 'verify']);

const candidateOf = ({ agent, model, effort }: z.infer<typeof CandidateValue>): RoleCandidate => ({
  agent,
  model,
  effort: effort ?? null,
});

const candidatesIn = (value: JsonValue): RoleCandidate[] | null => {
  const read = CandidateValues.safeParse(value);
  return read.success ? read.data.map(candidateOf) : null;
};

const gradeChoice = (value: JsonValue): ClassChoice | null => {
  const read = GradeValue.safeParse(value);
  if (!read.success) return null;
  return typeof read.data === 'string'
    ? { form: 'grade', grade: read.data, effort: null }
    : { form: 'grade', ...read.data };
};

const reviewerOf = (entry: JsonValue): Reviewer => {
  const candidates = candidatesIn(entry);
  return candidates === null ? { kept: entry } : { candidates };
};

const classChoice = (role: ModelRole, value: JsonValue): ClassChoice | null => {
  const grade = gradeChoice(value);
  if (grade !== null) return grade;
  if (role === 'review') {
    return Array.isArray(value) && value.length > 0 ? { form: 'reviewers', reviewers: value.map(reviewerOf) } : null;
  }
  const candidates = candidatesIn(value);
  return candidates === null ? null : { form: 'models', candidates };
};

const isClassMap = (value: JsonValue): value is Partial<Record<ChoiceRisk, JsonValue>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length > 0 &&
  Object.keys(value).every((key) => ChoiceRisk.safeParse(key).success);

const classesChoice = (role: ModelRole, value: Partial<Record<ChoiceRisk, JsonValue>>): ModelChoice | null => {
  const of = (risk: ChoiceRisk): ClassChoice | null => {
    const entry = value[risk];
    return entry === undefined ? { form: 'unset' } : classChoice(role, entry);
  };
  const [low, medium, high, critical] = [of('low'), of('medium'), of('high'), of('critical')];
  if (low === null || medium === null || high === null || critical === null) return null;
  return { form: 'classes', classes: { low, medium, high, critical } };
};

const fallbackChoice = (value: JsonValue): ModelChoice | null => {
  if (value === 'wait') return { form: 'wait' };
  const read = CandidateValue.safeParse(value);
  return read.success ? { form: 'models', candidates: [candidateOf(read.data)] } : null;
};

/** The form of the value a config layer holds for `role`; null where no form shows all of it. */
export const choiceOf = (role: ModelRole, value: JsonValue | undefined): ModelChoice | null => {
  if (value === undefined) return { form: 'unset' };
  if (role === 'fableFallback') return fallbackChoice(value);
  if (CLASS_ROLES.has(role) && isClassMap(value)) return classesChoice(role, value);
  return classChoice(role, value);
};

const written = (candidates: readonly RoleCandidate[]) =>
  candidates.map(({ agent, model, effort }) =>
    effort === null ? { agent, model: model.trim() } : { agent, model: model.trim(), effort },
  );

const classValue = (choice: ClassChoice): JsonValue => {
  switch (choice.form) {
    case 'unset':
      return null;
    case 'models':
      return written(choice.candidates);
    case 'grade':
      return choice.effort === null ? choice.grade : { grade: choice.grade, effort: choice.effort };
    default:
      return choice.reviewers.map((reviewer) => ('kept' in reviewer ? reviewer.kept : written(reviewer.candidates)));
  }
};

/** The `models.<role>` value `cedarloom config set` writes for a choice; null removes it. */
export const valueOf = (role: ModelRole, choice: ModelChoice): JsonValue => {
  if (choice.form === 'wait') return 'wait';
  if (role === 'fableFallback' && choice.form === 'models') return written(choice.candidates)[0] ?? null;
  if (choice.form !== 'classes') return classValue(choice);
  const set = ChoiceRisk.options.flatMap((risk) => {
    const value = classValue(choice.classes[risk]);
    return value === null ? [] : [[risk, value] as const];
  });
  return set.length === 0 ? null : Object.fromEntries(set);
};

const named = (candidates: readonly RoleCandidate[]): boolean =>
  candidates.length > 0 && candidates.every(({ agent, model }) => agent !== '' && model.trim() !== '');

const complete = (choice: ClassChoice): boolean => {
  if (choice.form === 'models') return named(choice.candidates);
  if (choice.form !== 'reviewers') return true;
  return choice.reviewers.every((reviewer) => 'kept' in reviewer || named(reviewer.candidates));
};

/** Whether a choice sets something and every candidate in it names an agent and a model. */
export const choiceValid = (choice: ModelChoice): boolean => {
  if (choice.form === 'wait') return true;
  if (choice.form !== 'classes') return choice.form !== 'unset' && complete(choice);
  const classes = Object.values(choice.classes);
  return classes.some(({ form }) => form !== 'unset') && classes.every(complete);
};

/** The forms a role takes; `perClass` leaves out those only a whole role takes. */
export const formsOf = (role: ModelRole, perClass = false): ModelChoice['form'][] => {
  if (role === 'fableFallback') return ['wait', 'models'];
  const forms: ModelChoice['form'][] = [role === 'review' ? 'reviewers' : 'models', 'grade'];
  return CLASS_ROLES.has(role) && !perClass ? [...forms, 'classes'] : forms;
};

/** What a new form starts with: the grade and candidates in effect. */
export interface ChoiceStart {
  grade: ModelGrade;
  candidates: RoleCandidate[];
}

const started = (role: ModelRole, form: ModelChoice['form'], start: ChoiceStart): ClassChoice => {
  if (form === 'grade') return { form, grade: start.grade, effort: null };
  if (form === 'reviewers') return { form, reviewers: [{ candidates: start.candidates }] };
  if (form !== 'models') return { form: 'unset' };
  return { form, candidates: role === 'fableFallback' ? start.candidates.slice(0, 1) : start.candidates };
};

/**
 * A choice in another form, losing as little as it can: each class starts with the one value, and one value starts
 * with a class's of that form, the critical one first.
 */
export const switchedChoice = (
  role: ModelRole,
  choice: ModelChoice,
  form: ModelChoice['form'],
  start: ChoiceStart,
): ModelChoice => {
  if (form === choice.form) return choice;
  if (form === 'wait') return { form };
  if (form === 'classes') {
    const each: ClassChoice = choice.form === 'wait' || choice.form === 'classes' ? { form: 'unset' } : choice;
    return { form, classes: { low: each, medium: each, high: each, critical: each } };
  }
  if (choice.form !== 'classes') return started(role, form, start);
  const { critical, high, medium, low } = choice.classes;
  return [critical, high, medium, low].find((one) => one.form === form) ?? started(role, form, start);
};

/** Whether a `models.<role>` value names its models per risk. */
export const isPerRisk = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  ChoiceRisk.options.some((risk) => value[risk] !== undefined);

/** What a role runs at `risk` by what its layer holds, else by `inherited`, what applies without it; undefined where neither says. */
export const modelAt = (
  held: JsonValue | undefined,
  inherited: JsonValue | undefined,
  risk: ChoiceRisk,
): JsonValue | undefined => {
  const own = isPerRisk(held) ? held[risk] : held;
  return own ?? (isPerRisk(inherited) ? inherited[risk] : inherited);
};

/**
 * The `models.<role>` value once `risk` runs `value`: one model for every risk is written out for the others, and a risk that
 * runs what applies anyway, or null, is left out. Null, which removes the setting, where no risk is left.
 */
export const withModelAt = (
  held: JsonValue | undefined,
  inherited: JsonValue | undefined,
  risk: ChoiceRisk,
  value: JsonValue,
): JsonValue => {
  const flat = held === undefined ? {} : Object.fromEntries(ChoiceRisk.options.map((one) => [one, held]));
  const { [risk]: _, ...others } = isPerRisk(held) ? held : flat;
  const follows = value === null || sameSaved(value, modelAt(undefined, inherited, risk));
  const next: Record<string, JsonValue> = follows ? others : { ...others, [risk]: value };
  return isPerRisk(next) ? next : null;
};

/**
 * The values a role is offered at `risk`, or for every risk with null: the grades and each of `models`. One on a model server,
 * an OpenCode provider id of `servers`, is offered only where it runs: to build at low and medium risk.
 */
export const modelOffers = (
  role: ModelRole,
  models: readonly RoleCandidate[],
  servers: readonly string[],
  risk: ChoiceRisk | null,
): JsonValue[] => {
  const servesHere = role === 'build' && (risk === 'low' || risk === 'medium');
  const runs = ({ agent, model }: RoleCandidate): boolean =>
    servesHere || agent !== 'opencode' || !servers.includes(model.split('/')[0] ?? '');
  const one = (candidate: RoleCandidate): JsonValue =>
    valueOf(
      role,
      role === 'review'
        ? { form: 'reviewers', reviewers: [{ candidates: [candidate] }] }
        : { form: 'models', candidates: [candidate] },
    );
  return [...(role === 'fableFallback' ? ['wait'] : ModelGrade.options), ...models.filter(runs).map(one)];
};
