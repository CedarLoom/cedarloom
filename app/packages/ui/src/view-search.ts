import { ChoiceLevel, ChoiceQuery, ChoiceRisk, type CostWindow, MeasureWindow } from '@cedarloom/core';
import { AXES, type Axis } from './bench-measures.ts';
import { ORDER_NAMES, type Order, PERIOD_NAMES, type Period, STATUS_NAMES, type Status } from './task-measures.ts';

// A value the view knows, else none: a stale or edited link opens the view's default.
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((known) => known === value);

const named = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** The filters and order of Tasks, kept in the address of the list and of a task's detail. */
export type TasksSearch = {
  model?: string | undefined;
  status?: Status | undefined;
  period?: Period | undefined;
  order?: Order | undefined;
};
export const tasksSearch = (search: Record<string, unknown>): TasksSearch => ({
  model: named(search['model']),
  status: oneOf(STATUS_NAMES, search['status']),
  period: oneOf(PERIOD_NAMES, search['period']),
  order: oneOf(ORDER_NAMES, search['order']),
});

/** The window of Cost, whether it draws days or weeks, and its tab other than the first, `?tab=usage`. */
export type CostSearch = {
  since?: CostWindow['since'] | undefined;
  by?: CostWindow['by'] | undefined;
  tab?: 'usage' | undefined;
};
export const costSearch = (search: Record<string, unknown>): CostSearch => ({
  since: oneOf(MeasureWindow.options, search['since']),
  by: oneOf(['day', 'week'] as const, search['by']),
  tab: oneOf(['usage'] as const, search['tab']),
});

/** The window of Flow. */
export type FlowSearch = { since?: MeasureWindow | undefined };
export const flowSearch = (search: Record<string, unknown>): FlowSearch => ({
  since: oneOf(MeasureWindow.options, search['since']),
});

/** The window of Kaizen's Choices made for you and the risk and level it keeps, every one where none is named. */
export type ChoicesSearch = {
  since?: ChoiceQuery['since'] | undefined;
  risk?: ChoiceRisk | undefined;
  level?: ChoiceLevel | undefined;
};
export const choicesSearch = (search: Record<string, unknown>): ChoicesSearch => ({
  since: oneOf(ChoiceQuery.shape.since.options, search['since']),
  risk: oneOf(ChoiceRisk.options, search['risk']),
  level: oneOf(ChoiceLevel.options, search['level']),
});

/** The suite of Bench and the axes of its chart. */
export type BenchSearch = { suite?: string | undefined; x?: Axis | undefined; y?: Axis | undefined };
export const benchSearch = (search: Record<string, unknown>): BenchSearch => ({
  suite: named(search['suite']),
  x: oneOf(AXES, search['x']),
  y: oneOf(AXES, search['y']),
});

/** Outside a Git working tree, the watched repository whose clone Changes shows, kept from the list to a change and back. */
export type ChangesSearch = { clone?: string | undefined };
export const changesSearch = (search: Record<string, unknown>): ChangesSearch => ({ clone: named(search['clone']) });
