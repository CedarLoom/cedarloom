import type { components } from './openapi.d.ts';

export type FlowStep = components['schemas']['FlowShowResult']['template']['steps'][number];
export type FlowCheck = components['schemas']['FlowShowResult']['extensionChecks'][number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asRecord = (value: unknown): Record<string, unknown> | null => (isRecord(value) ? value : null);

/** Reads the `transitions` map of a step record as `[outcome, target]` pairs. */
export const transitionsOf = (step: FlowStep): [string, string][] => {
  const raw = asRecord(step['transitions']);
  if (raw === null) return [];
  return Object.entries(raw).filter((pair): pair is [string, string] => typeof pair[1] === 'string');
};

/** Optional string property of a step record, for display in the diagram and inspector. */
export const stepField = (step: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = step[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/** The outcomes a transition may name, as the format takes them. */
export const TRANSITION_OUTCOMES = ['ok', 'fail', 'findings', 'approved', 'rejected', 'escalated', 'retry'] as const;
const AGGREGATE_OUTCOMES = ['ok', 'fail'] as const;

/** The outcomes `step` may have: ok and fail for parallel and fanOut steps, none for an end step. */
export const allowedOutcomes = (step: FlowStep): readonly string[] => {
  if (step.kind === 'end') return [];
  return step.kind === 'parallel' || step.kind === 'fanOut' ? AGGREGATE_OUTCOMES : TRANSITION_OUTCOMES;
};

/** The outcomes `step` may still add. */
export const freeOutcomes = (step: FlowStep): string[] => {
  const used = new Set(transitionsOf(step).map(([outcome]) => outcome));
  return allowedOutcomes(step).filter((name) => !used.has(name));
};

/** A step's name as the app shows it: its id in words. */
export const stepName = (id: string): string => {
  const words = id.replaceAll('-', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** One of the ways a parallel step takes at the same time, with its own steps. */
export interface FlowBranch {
  id: string;
  entry: string;
  steps: FlowStep[];
}

const isBranch = (value: unknown): value is FlowBranch => isRecord(value) && Array.isArray(value['steps']);

/** The branches of a parallel step; none for a step of another kind. */
export const branchesOf = (step: Readonly<Record<string, unknown>>): FlowBranch[] =>
  Array.isArray(step['branches']) ? step['branches'].filter(isBranch) : [];

/** Extension checks whose hook point names this step's id or role. */
export const checksForStep = (checks: readonly FlowCheck[], step: FlowStep): FlowCheck[] => {
  const role = stepField(step, 'role');
  return checks.filter((check) => {
    const head = check.point.split('.')[0];
    return (
      check.point === step.id || head === step.id || (role !== undefined && (check.point === role || head === role))
    );
  });
};
