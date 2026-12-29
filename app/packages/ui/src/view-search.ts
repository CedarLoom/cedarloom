import {
  ChoiceLevel,
  ChoiceQuery,
  ChoiceRisk,
  COST_SIZES,
  COST_UNITS,
  type CostSize,
  type CostUnit,
  GuardRule,
  HistoryQuery,
  MeasureWindow,
  type Picks,
  TASK_FILTERS,
  TICKET_STATES,
  type TicketState,
} from '@cedarloom/core';
import type { BoardTab } from './board-tabs.tsx';
import { INBOX_PICKS, type InboxPick } from './inbox-rows.ts';
import { ORDER_NAMES, type Order, PERIOD_NAMES, type Period } from './task-measures.ts';

// A value the view knows, else none: a stale or edited link opens the view's default.
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((known) => known === value);

const named = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/**
 * The filters and order of Tasks, kept in the address of the list and of a task's detail: each filter under its option name of
 * `cedarloom tasks`. A value no task has stays, as its select shows it.
 */
export const TASK_TABS = ['timeline', 'runs', 'scores', 'artifacts', 'metadata'] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export type TasksSearch = Picks & {
  period?: Period | undefined;
  order?: Order | undefined;
  /** The task open beside the list, by its key. */
  sel?: string | undefined;
  /** The tab of a task's page. */
  tab?: TaskTab | undefined;
};
export const tasksSearch = (search: Record<string, unknown>): TasksSearch => ({
  // The router reads a bare number as one.
  ...Object.fromEntries(
    (['search', ...TASK_FILTERS] as const).map((name) => {
      const value = search[name];
      return [name, named(typeof value === 'number' ? String(value) : value)];
    }),
  ),
  period: oneOf(PERIOD_NAMES, search['period']),
  order: oneOf(ORDER_NAMES, search['order']),
  sel: named(search['sel']),
  tab: oneOf(TASK_TABS, search['tab']),
});

/** The size and unit Cost shows, all sizes in dollars where none is named, and its tab other than the first, `?tab=usage` or `?tab=groups`. */
export type CostSearch = {
  size?: CostSize | undefined;
  unit?: CostUnit | undefined;
  tab?: 'usage' | 'groups' | undefined;
};
export const costSearch = (search: Record<string, unknown>): CostSearch => ({
  size: oneOf(COST_SIZES, search['size']),
  unit: oneOf(COST_UNITS, search['unit']),
  tab: oneOf(['usage', 'groups'] as const, search['tab']),
});

const GUARD_PARTS = ['texts', 'branch'] as const;
/** The search and filters of the Guards page, every rule where none is named, and the rule it has open, an own one with the layer it is written in, as two may each hold one of its id. */
export type GuardsSearch = {
  search?: string | undefined;
  provider?: string | undefined;
  action?: GuardRule['action'] | undefined;
  state?: GuardRule['state'] | undefined;
  rule?: string | undefined;
  layer?: string | undefined;
  /** The part of the tab other than the rules. */
  part?: (typeof GUARD_PARTS)[number] | undefined;
};
const guardsSearch = (search: Record<string, unknown>): GuardsSearch => ({
  search: named(search['search']),
  provider: named(search['provider']),
  action: oneOf(GuardRule.shape.action.options, search['action']),
  state: oneOf(GuardRule.shape.state.options, search['state']),
  rule: named(search['rule']),
  layer: named(search['layer']),
  part: oneOf(GUARD_PARTS, search['part']),
});

/** An address of Settings before it had a page per topic, `/settings?tab=features&key=judge`, which leads to the new one. */
export type OldSettingsSearch = GuardsSearch & { tab?: string | undefined; key?: string | undefined };
export const oldSettingsSearch = (search: Record<string, unknown>): OldSettingsSearch => {
  const tab = named(search['tab']);
  return { tab, key: named(search['key']), ...(tab === 'guards' && guardsSearch(search)) };
};

/** A topic's page: the setting it jumps to, `?key=watch.logDays`, with `of=host` the one of host.json, what Guards shows and the tab of the plugins. */
export type TopicSearch = GuardsSearch & {
  key?: string | undefined;
  of?: 'host' | undefined;
  tab?: 'inventory' | 'url' | undefined;
};
export const topicSearch = (search: Record<string, unknown>): TopicSearch => {
  const tab = oneOf(['inventory', 'url'] as const, search['tab']);
  return { tab, key: named(search['key']), of: oneOf(['host'] as const, search['of']), ...guardsSearch(search) };
};

/** What the Inbox shows alone, `?group=steps`; none shows everything. */
export type InboxSearch = { group?: InboxPick | undefined };
export const inboxSearch = (search: Record<string, unknown>): InboxSearch => ({
  group: oneOf(INBOX_PICKS, search['group']),
});

/** The tab of Board other than the board, and the search and state chip of its tickets. */
export type BoardSearch = { tab?: BoardTab; q?: string | undefined; state?: TicketState | undefined };
export const boardSearch = (search: Record<string, unknown>): BoardSearch => ({
  tab: oneOf(['queue', 'tickets'] as const, search['tab']),
  // The router reads a bare number as one.
  q: named(typeof search['q'] === 'number' ? String(search['q']) : search['q']),
  state: oneOf(TICKET_STATES, search['state']),
});

/** The window of Flow. */
export type FlowSearch = { since?: MeasureWindow | undefined };
export const flowSearch = (search: Record<string, unknown>): FlowSearch => ({
  since: oneOf(MeasureWindow.options, search['since']),
});

/** The tabs of `/flows`. */
export const FLOWS_TABS = ['overview', 'steps', 'definition'] as const;
type FlowsTab = (typeof FLOWS_TABS)[number];

/** The selected clone, template, tab, and step of `/flows`. */
export type FlowsSearch = {
  clone?: string | undefined;
  id?: string | undefined;
  tab?: FlowsTab | undefined;
  step?: string | undefined;
};
export const flowsSearch = (search: Record<string, unknown>): FlowsSearch => ({
  clone: named(search['clone']),
  id: named(search['id']),
  tab: oneOf(FLOWS_TABS, search['tab']),
  step: named(search['step']),
});

/** The selected clone and optional flow filter of `/triggers`. */
export type TriggersSearch = {
  clone?: string | undefined;
  flow?: string | undefined;
};
export const triggersSearch = (search: Record<string, unknown>): TriggersSearch => ({
  clone: named(search['clone']),
  flow: named(search['flow']),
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

/** The measures the chart of a bench run can set the score against. */
export const BENCH_AXES = ['usdPerSolved', 'tokensPerSolved', 'time'] as const;
export type BenchAxis = (typeof BENCH_AXES)[number];

/** A bench run's tab but the first, the axis of its chart, and the task and setup whose tries it lists. */
export type BenchRunSearch = {
  tab?: 'tries' | 'setup' | undefined;
  x?: BenchAxis | undefined;
  task?: string | undefined;
  setup?: string | undefined;
  /** The run this one is read against, else the run before it. */
  vs?: string | undefined;
};
// The router writes a run's id in quotes, as its digits are more than a number holds; a typed one without them does not read.
const runId = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d{17}$/.test(value) ? value : undefined;
export const benchRunSearch = (search: Record<string, unknown>): BenchRunSearch => ({
  tab: oneOf(['tries', 'setup'] as const, search['tab']),
  x: oneOf(BENCH_AXES, search['x']),
  task: named(search['task']),
  setup: named(search['setup']),
  vs: runId(search['vs']),
});

/** The run that the comparison on the Bench page starts with, and the two runs its diff is of, else the last two. */
export type BenchSearch = { with?: string | undefined; before?: string | undefined; after?: string | undefined };
export const benchSearch = (search: Record<string, unknown>): BenchSearch => ({
  with: runId(search['with']),
  before: runId(search['before']),
  after: runId(search['after']),
});

/** The window of History and the actor, kind and task it keeps, every one where none is named. */
export type HistorySearch = {
  since?: HistoryQuery['since'] | undefined;
  actor?: 'cli' | 'app' | 'telegram' | 'agent' | 'watcher' | 'owner' | undefined;
  kind?: 'action' | 'task' | 'choice' | 'refusal' | 'decision' | undefined;
  task?: string | undefined;
};
export const historySearch = (search: Record<string, unknown>): HistorySearch => ({
  since: oneOf(HistoryQuery.shape.since.options, search['since']),
  actor: oneOf(['cli', 'app', 'telegram', 'agent', 'watcher', 'owner'] as const, search['actor']),
  kind: oneOf(['action', 'task', 'choice', 'refusal', 'decision'] as const, search['kind']),
  task: named(search['task']),
});

const asNumber = (value: unknown): number => {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && value !== '' ? Number(value) : NaN;
};

const positiveInt = (value: unknown): number | undefined => {
  const num = asNumber(value);
  return Number.isInteger(num) && num > 0 ? num : undefined;
};

const finiteNumber = (value: unknown): number | undefined => {
  const num = asNumber(value);
  return Number.isFinite(num) ? num : undefined;
};

/** Parameters for opening a scored task's details page from Usage report or another view. */
export type ScoredTaskSearch = {
  repo?: string | undefined;
  issue?: number | undefined;
  pr?: number | undefined;
  day?: string | undefined;
  outcome?: string | undefined;
  score?: number | undefined;
  tab?: TaskTab | undefined;
};
export const scoredTaskSearch = (search: Record<string, unknown>): ScoredTaskSearch => ({
  repo: named(search['repo']),
  issue: positiveInt(search['issue']),
  pr: positiveInt(search['pr']),
  day: named(search['day']),
  outcome: named(search['outcome']),
  score: finiteNumber(search['score']),
  tab: oneOf(TASK_TABS, search['tab']),
});

/** Parameters for opening a held start's details page. */
export type HeldSearch = {
  at?: string | undefined;
  time?: string | undefined;
  reason?: string | undefined;
};
export const heldSearch = (search: Record<string, unknown>): HeldSearch => ({
  at: named(search['at']),
  time: named(search['time']),
  reason: named(search['reason']),
});

/** Parameters for opening a tools table row's details page. */
export type ToolCallSearch = {
  kind?: string | undefined;
  name?: string | undefined;
  agent?: string | undefined;
  since?: MeasureWindow | undefined;
};
export const toolCallSearch = (search: Record<string, unknown>): ToolCallSearch => ({
  kind: named(search['kind']),
  name: named(search['name']),
  agent: named(search['agent']),
  since: oneOf(MeasureWindow.options, search['since']),
});

const PROJECT_TABS = ['settings', 'guards'] as const;
/** The tab of a project's page, `?tab=settings`; the Overview has none. */
export type ProjectTab = (typeof PROJECT_TABS)[number] | undefined;

/** The tab of a project's or an organization's page, the settings key its settings are searched for, `?key=maxWorkers`, and what Guards shows. */
export type ProjectSearch = GuardsSearch & { tab?: ProjectTab; key?: string | undefined };
export const projectSearch = (search: Record<string, unknown>): ProjectSearch => {
  const tab = oneOf(PROJECT_TABS, search['tab']);
  return { tab, key: named(search['key']), ...(tab === 'guards' && guardsSearch(search)) };
};
