import { type SettingsRead, settingFields } from '@cedarloom/core';
import { namedStep } from './review-text.ts';
import { otherName } from './schema-text.ts';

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
    rare: 'flow.gates.review flow.select flow.points flow.batch flow.growth flow.recheckShare flow.reviewCommand gate generated reviewFindings reviewSpecs decisions',
  },
  models: {
    main: 'models agents grades grades.claude grades.codex',
    rare: 'grades.antigravity grades.opencode grades.copilot modelServers pluginAgent',
  },
  limits: {
    main: 'usage usage.lines.claude usage.lines.codex maxWorkers maxOpenPullRequests maxNeedsOwner maxTokensPerWeek caps limits',
    rare: 'usage.enabled usage.lines.antigravity usage.lines.opencode usage.lines.copilot accounts features.cswap',
  },
  guards: { main: 'guard features.guard', rare: 'guard.tools features.rules rules' },
  sessions: {
    main: 'mode features.away session terminalCommand worktreesBesideClone sessionHours daysKept workerPermissionMode sandbox sandboxDomains sandboxNetwork sandboxRuntime containerEngine',
    rare: 'workers',
  },
  connect: {
    main: 'providers owners repos watched workMode whoseWork areas path try extensions',
    rare: 'labels hooks chat',
  },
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

// The keys whose rows only a project or an organization has.
const OF_PROJECTS = /^(?:priority|extensions|limits|watched|workMode|whoseWork|areas|path|try)(?:\.|$)/;
/** Whether only a project or an organization has a row for the setting `key`, as all projects cannot set it. */
export const isOfProjects = (key: string): boolean => OF_PROJECTS.test(key);

/**
 * The link to the row of the setting `key`, on its topic's page or the page that edits it; the entry
 * page for a key no topic names. A row scrolls to itself, so the page must not go to its top. The link stays at the place
 * Settings shows; `atPlace` where that is an organization or a project, which has rows for what only they set.
 */
export const settingAt = (key: string, atPlace = false) => {
  const topic = topicOf(key)?.topic;
  if (topic === undefined) return { to: '/settings' } as const;
  if (isOfProjects(key) && !atPlace) return { to: '/projects' } as const;
  // The Triggers page edits a trigger, but for its wait.
  if (/^flow\.triggers(?!.*\.waitHours$)/.test(key)) return { to: '/triggers' } as const;
  // A rule of the guard opens in the side column.
  const rule = /^guard\.rules\.([^.]+)/.exec(key)?.[1];
  const search = rule === undefined ? { key } : { rule };
  const resetScroll = key.startsWith('guard.rules');
  return { to: '/settings/$topic', params: { topic }, search, resetScroll } as const;
};

/** The link to the row of the setting `key` at `place`, an organization or a project, or for all projects without one. */
export const settingIn = (key: string, place: string | undefined) => {
  const at = settingAt(key, place !== undefined);
  return 'params' in at ? { ...at, search: { ...at.search, place } } : at;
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
  [/^hooks/, 'webhook sentry pagerduty alert'],
  [/^chat/, 'telegram discord slack bot message nachricht'],
];

/** A setting as the search finds it. */
export interface Found {
  key: string;
  title: string | undefined;
  description: string | undefined;
  /** Its name in the other language, where `title` does not tell it. */
  alias?: string | undefined;
}

/** Every setting of the config schema: of the user config, of host.json, the feature switches, and those only Projects sets. */
export const schemaSettings = (read: SettingsRead): Found[] => {
  const fields = (scope: 'user' | 'host'): Found[] =>
    settingFields(read, scope)
      .map(namedStep)
      .map(({ path, node: { title, description }, alias }) => ({
        key: path.join('.'),
        title,
        description,
        alias,
      }));
  const { features, ...top } = read.schema.properties ?? {};
  // A chat service has one row, not one per key of its link.
  const named = [
    ...Object.entries(top['chat']?.properties ?? {}).map(([name, node]) => [`chat.${name}`, node] as const),
    ...Object.entries(features?.properties ?? {}).map(([name, node]) => [`features.${name}`, node] as const),
    ...Object.entries(top).filter(([key]) => isOfProjects(key)),
  ];
  return [
    ...fields('user').filter(({ key }) => !key.startsWith('chat.')),
    ...named.map(([key, { title, description }]) => ({ key, title, description })),
    ...fields('host'),
  ];
};

/** The settings of `all` that hold every word of `query` in their name, key, description or a common word for them, those named by it first. */
export const searchSettings = <T extends Found>(all: readonly T[], query: string): T[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const holds = (text: string): boolean => words.every((word) => text.toLowerCase().includes(word));
  const namesOf = ({ title = '', alias }: Found): string => `${title} ${alias ?? otherName(title) ?? ''}`;
  const rank = (one: Found): number => (holds(`${namesOf(one)} ${one.key}`) ? 0 : 1);
  return all
    .filter((one) => {
      const { key, description = '' } = one;
      const common = WORDS.filter(([pattern]) => pattern.test(key)).map(([, more]) => more);
      return holds([key, namesOf(one), description, ...common].join(' '));
    })
    .toSorted((a, b) => rank(a) - rank(b));
};
