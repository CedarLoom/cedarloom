/** The topics of Settings, in the order they show; each is a page of its own, `/settings/<topic>`. */
export const TOPICS = [
  'auto',
  'review',
  'models',
  'limits',
  'guards',
  'sessions',
  'connect',
  'improve',
  'computer',
] as const;
export type Topic = (typeof TOPICS)[number];

export const isTopic = (value: unknown): value is Topic => TOPICS.some((topic) => topic === value);

// Each topic's keys; one after `rare` is rarely needed and folded. A key holds what is under it, and the longest one wins.
const KEYS: Record<Topic, { main: string; rare: string }> = {
  auto: {
    main: 'autonomy priority trustedAuthors mergeHours resumeOnReply sensitivePaths',
    rare: 'autonomy.levels ownerPaths dispatchWorkflows',
  },
  review: {
    main: 'flow reviewBots stacks alerts branchRules features.alerts features.schedules',
    rare: 'flow.points flow.batch flow.growth flow.recheckShare flow.reviewCommand gate generated reviewFindings reviewSpecs decisions',
  },
  models: {
    main: 'models agents grades grades.claude grades.codex',
    rare: 'grades.antigravity grades.opencode grades.copilot modelServers pluginAgent',
  },
  limits: {
    main: 'usage usage.lines.claude usage.lines.codex maxWorkers maxOpenPullRequests maxNeedsOwner maxTokensPerWeek caps limits',
    rare: 'usage.enabled usage.lines.antigravity usage.lines.opencode usage.lines.copilot accounts features.cswap',
  },
  guards: { main: 'guard features.guard features.rules rules', rare: '' },
  sessions: {
    main: 'mode features.away session terminalCommand worktreesBesideClone sessionHours daysKept workerPermissionMode sandbox sandboxDomains sandboxNetwork sandboxRuntime containerEngine',
    rare: 'workers',
  },
  connect: { main: 'providers watch.owners watch.repos owners repos extensions', rare: 'labels' },
  improve: {
    main: 'features.scores features.judge scoring features.kaizen kaizen features.bench bench',
    rare: 'monitor features.monitor features.ponytail',
  },
  computer: {
    main: 'notify app watch.logDays watch.logLevel watch.cleanupTime display',
    rare: 'memory cpu load containers',
  },
};

/** Each key a topic names, with its place. */
export const PLACED = TOPICS.flatMap((topic) =>
  (['main', 'rare'] as const).flatMap((part) =>
    KEYS[topic][part]
      .split(' ')
      .filter((key) => key !== '')
      .map((key) => [key, { topic, rare: part === 'rare' }] as const),
  ),
);
const PLACE = new Map(PLACED);

/** The topic of the dotted key `key`, and whether it is rarely needed there; undefined for a key no topic names. */
export const topicOf = (key: string): { topic: Topic; rare: boolean } | undefined => {
  const parts = key.split('.');
  for (let length = parts.length; length > 0; length -= 1) {
    const place = PLACE.get(parts.slice(0, length).join('.'));
    if (place !== undefined) return place;
  }
  return undefined;
};

/** The link to the row of the setting `key` on its topic's page; the entry page's search for one no topic names. */
export const settingAt = (key: string) => {
  const place = topicOf(key);
  return place === undefined
    ? ({ to: '/settings' } as const)
    : ({ to: '/settings/$topic', params: { topic: place.topic }, search: { key } } as const);
};

// Words people type that no name of a setting holds.
const WORDS: readonly (readonly [RegExp, string])[] = [
  [/pullrequest/i, 'pr prs'],
  [/token|^usage|^caps/i, 'cost budget money spend quota kosten budget geld'],
  [/maxworkers/i, 'parallel concurrency jobs gleichzeitig'],
  [/^autonomy/i, 'automatic approve permission automatisch freigabe'],
  [/^reviewBots/, 'coderabbit'],
  [/securityReview|sandbox|guard|^alerts/i, 'security safety sicherheit'],
  [/logDays|daysKept/, 'retention aufbewahrung'],
  [/theme/i, 'dark light appearance dunkel hell aussehen'],
  [/^models|^grades/, 'claude opus sonnet haiku fable codex modelle'],
  [/^notify/, 'alert message benachrichtigung'],
];

/** A setting as the search finds it. */
export interface Found {
  key: string;
  title: string | undefined;
  description: string | undefined;
}

/** The settings of `all` that hold every word of `query` in their name, key, description or a common word for them, those named by it first. */
export const searchSettings = <T extends Found>(all: readonly T[], query: string): T[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const holds = (text: string): boolean => words.every((word) => text.toLowerCase().includes(word));
  const rank = ({ key, title = '' }: Found): number => (holds(`${title} ${key}`) ? 0 : 1);
  return all
    .filter(({ key, title = '', description = '' }) => {
      const common = WORDS.filter(([pattern]) => pattern.test(key)).map(([, more]) => more);
      return holds([key, title, description, ...common].join(' '));
    })
    .toSorted((a, b) => rank(a) - rank(b));
};
