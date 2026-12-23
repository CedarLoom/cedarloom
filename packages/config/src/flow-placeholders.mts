// The {{name}} placeholders of a template's texts and arguments: the variables, where each may stand, and how a run fills them.
import { canReachInclusive } from './flow-graph.mts';
import { type FlowStep, FlowValidationError, isAgentStep, whenOf } from './flow-steps.mts';

// The variables a step takes as {{name}} (docs/workflow.md, Variables): the run's own, each checked against its pattern when filled,
// and those of an earlier step: its outcome, the file of its output, and its summary, the one-line text its worker wrote, untrusted.
export const RUN_VARIABLES = ['repo', 'issue', 'branch', 'base', 'risk', 'run'] as const;
export const STEP_VARIABLE_FIELDS = ['outcome', 'output', 'summary'] as const;
type Variable = { name: string; step?: string; field?: (typeof STEP_VARIABLE_FIELDS)[number]; untrusted: boolean };
// The step kinds that record each field a later step may name: an outcome, an output, a worker's summary. A parallel or fanOut step's
// branches and targets end on their own, so it records none.
const FIELD_KINDS: Record<(typeof STEP_VARIABLE_FIELDS)[number], readonly string[]> = {
  outcome: ['skill', 'instruction', 'script', 'gate', 'merge'],
  output: ['script'],
  summary: ['skill', 'instruction', 'merge'],
};
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const STEP_VARIABLE = /^steps\.([a-z][a-z0-9-]{0,63})\.(outcome|output|summary)$/;

// The variable a placeholder names, or null for no variable.
export function variableOf(name: string): Variable | null {
  if ((RUN_VARIABLES as readonly string[]).includes(name)) return { name, untrusted: false };
  const m = STEP_VARIABLE.exec(name);
  return m ? { name, step: m[1]!, field: m[2] as NonNullable<Variable['field']>, untrusted: m[2] === 'summary' } : null;
}

// The names inside each {{...}} of text, in order.
const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '');

// The steps whose output a later step's command arguments, text or instruction file names, in parallel branches too: only their output is
// kept. fileText: an instruction file's text by its name.
export function namedOutputs(steps: readonly FlowStep[], fileText: (file: string) => string): Set<string> {
  const named = new Set<string>();
  for (const step of steps) {
    if (step.kind === 'parallel') for (const b of step.branches) for (const id of namedOutputs(b.steps, fileText)) named.add(id);
    const texts = [...placeholderTexts(step).map(([, text]) => text), ...(step.kind === 'instruction' && step.file !== undefined ? [fileText(step.file)] : [])];
    for (const name of texts.flatMap(placeholdersOf)) {
      const v = variableOf(name);
      if (v?.field === 'output' && v.step !== undefined) named.add(v.step);
    }
  }
  return named;
}

// text with each {{name}} replaced by value(name), in one pass: a value is never read for placeholders again.
export const fillPlaceholders = (text: string, value: (name: string) => string): string => text.replace(PLACEHOLDER, (_, name: string) => value(name));

// Whether step x runs before step y on every path from entry to y: y cannot be reached without passing x.
const alwaysBefore = (byId: ReadonlyMap<string, FlowStep>, entry: string, x: string, y: string): boolean =>
  x !== y && !canReachInclusive(byId, entry, (s) => s.id === y, (s) => s.id === x);

// The strings of step that take placeholders, each with where it sits: a worker step's text, a run step's arguments, a registered
// script's args.
function placeholderTexts(step: FlowStep): [where: 'text' | 'run' | 'args', text: string][] {
  if ((isAgentStep(step) || step.kind === 'fanOut' || step.kind === 'merge') && step.text !== undefined) return [['text', step.text]];
  if (step.kind === 'script') return step.run !== undefined ? step.run.slice(1).map((a) => ['run', a]) : (step.args ?? []).map((a) => ['args', a]);
  return [];
}

// Checks the placeholders of steps, a template's or a parallel branch's from entry: each names a variable; a registered script's args take
// none; an untrusted one sits in a worker step's text alone; and a step variable names a step that always runs before (none with a when, which a label may skip), in its own graph or, under a parallel step,
// one that always runs before that step (outer). files: an instruction file's text by its step's place, checked as its step's text.
// place: the steps' place as instructionFilesOf names it, <parallel>/<branch>/ under a parallel step. outer: the kind of each step that
// always runs before, by id. A run checks its compiled plan from its own entry again (packages/watcher/src/runs/plan.mts planOf), as risk drops steps.
export function verifyPlaceholders(steps: readonly FlowStep[], entry: string, prefix: string, outer: ReadonlyMap<string, string>, files: ReadonlyMap<string, string> = new Map(), place = ''): void {
  const byId = new Map(steps.map((s) => [s.id, s]));
  for (const step of steps) {
    const earlier = new Map([...outer, ...steps.filter((x) => whenOf(x) === undefined && alwaysBefore(byId, entry, x.id, step.id)).map((x): [string, string] => [x.id, x.kind])]);
    const file = step.kind === 'instruction' && step.file !== undefined ? files.get(`${place}${step.id}`) : undefined;
    const texts: [string, string][] = [...placeholderTexts(step), ...(file === undefined ? [] : [['text', file] as [string, string]])];
    for (const [where, text] of texts) {
      for (const name of placeholdersOf(text)) {
        const at = `${prefix}step ${step.id}: {{${name}}}`;
        const v = variableOf(name);
        if (!v) throw new FlowValidationError(`${at} names no variable: one of ${RUN_VARIABLES.join(', ')}, or steps.<id>.${STEP_VARIABLE_FIELDS.join('|')}`);
        if (where === 'args') throw new FlowValidationError(`${at}: a registered script's args take no placeholder`);
        if (v.untrusted && where !== 'text') throw new FlowValidationError(`${at} is untrusted: only a worker step's text takes it, as data`);
        if (v.step !== undefined && !earlier.has(v.step)) throw new FlowValidationError(`${at} names step ${v.step}, which does not always run before it`);
        const kind = v.step === undefined ? undefined : earlier.get(v.step);
        if (kind !== undefined && v.field !== undefined && !FIELD_KINDS[v.field].includes(kind)) throw new FlowValidationError(`${at} names step ${v.step}, a ${kind} step, which records no ${v.field}`);
      }
    }
    if (step.kind === 'parallel') for (const b of step.branches) verifyPlaceholders(b.steps, b.entry, `${prefix}${step.id}/${b.id}: `, earlier, files, `${place}${step.id}/${b.id}/`);
  }
}
