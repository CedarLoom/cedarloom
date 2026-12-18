// The trigger event catalog (docs/decisions/0020-trigger-event-catalog.md): every event a flow trigger can fire on, each with its
// category, the capability that reports it, a one-line description and its filter fields. Trigger validation and `cedarloom triggers
// events` read it, so a new event is one entry here, plus a reader in each provider whose supportedEvents lists it.

// A filter field: key, its name in a trigger's filter; required, whether the event needs it; values, where its names come from
// (labels: the repository's labels; branches: branch names). Each holds 1 to 50 different names.
export type FilterKey = 'labels' | 'branches';
export type FilterField = { key: FilterKey; required: boolean; values: 'labels' | 'branches' };
// capability: the provider capability that reports the event; clock, the watcher's own clock (schedule, which takes `at`).
export type EventDeclaration = {
  category: 'issues' | 'pull-requests' | 'schedule';
  capability: 'issues' | 'repository' | 'clock';
  description: string;
  filter: readonly FilterField[];
};

export const TRIGGER_EVENTS = {
  'issue.labeled': {
    category: 'issues',
    capability: 'issues',
    description: 'An issue carries one of the labels: when the label is added, or already when the trigger is switched on.',
    filter: [{ key: 'labels', required: true, values: 'labels' }],
  },
  'pr.merged': {
    category: 'pull-requests',
    capability: 'repository',
    description: 'A pull request is merged, into one of the branches and carrying one of the labels where they are set.',
    filter: [{ key: 'branches', required: false, values: 'branches' }, { key: 'labels', required: false, values: 'labels' }],
  },
  schedule: {
    category: 'schedule',
    capability: 'clock',
    description: 'A time comes, as at names it: every few hours, every day, on weekdays, on a weekday, every 2 weeks or on a day of the month.',
    filter: [],
  },
} as const satisfies Record<string, EventDeclaration>;

export type TriggerKind = keyof typeof TRIGGER_EVENTS;
export const TRIGGER_KINDS = Object.keys(TRIGGER_EVENTS) as TriggerKind[];
// An event a provider reports: every kind but the clock's.
export type TriggerEvent = { [K in TriggerKind]: (typeof TRIGGER_EVENTS)[K]['capability'] extends 'clock' ? never : K }[TriggerKind];
// Every filter key any event declares.
export const FILTER_KEYS: FilterKey[] = [...new Set(Object.values(TRIGGER_EVENTS).flatMap((e): readonly FilterField[] => e.filter).map((f) => f.key))];
