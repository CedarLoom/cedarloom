import { readFileSync } from 'node:fs';
// oxlint-disable-next-line no-restricted-imports -- what cedarloom prints, no code of another package
import { configSchemaText } from '../../use-cases/src/fixtures/config-schema.js';
import { type Answers, dashboards, ownerSteps, recordedRead, type Reply } from './fixtures.ts';

// The features the views show as the app answers them, with bench on or off in a layer, in the repository acme/app.
const USER_CONFIG = '/home/me/.config/cedarloom/cedarloom.json';
// The features as GET /api/features answers them: bench on or off in a layer, the guard and rules on by default and
// affecting security, scores off by the local config, and judge on by the user.
const ALL_SCOPES = ['user', 'owner', 'local', 'project'] as const;
const OWNER_SCOPES = ['user', 'owner', 'local'] as const;
const USER_SCOPE = ['user'] as const;
type Scopes = readonly ('user' | 'owner' | 'local' | 'project')[];
type Rule = 'on-only' | 'off-only' | null;
const autoPart = (key: string, scopes: Scopes, project: Rule) => ({
  key,
  on: false,
  default: false,
  layer: 'default',
  model: true,
  scopes: [...scopes],
  project,
});
const DEFAULT_FEAT = {
  on: true,
  default: true,
  layer: 'default',
  model: false,
  scopes: [...ALL_SCOPES] as ('user' | 'owner' | 'local' | 'project')[],
  project: 'on-only' as Rule,
  effects: [] as string[],
  parts: [] as ReturnType<typeof autoPart>[],
};
const feat = (key: string | null, opts: Partial<typeof DEFAULT_FEAT> = {}) => ({ key, ...DEFAULT_FEAT, ...opts });
const STATIC_FEATURES = {
  guard: feat('features.guard', { effects: ['security'] }),
  rules: feat('features.rules', { effects: ['security'] }),
  alerts: feat('alerts.enabled', {
    project: 'off-only',
    parts: [autoPart('flow.triggers.alerts.enabled', ALL_SCOPES, 'off-only')],
  }),
  scores: feat('features.scores', { on: false, layer: 'local' }),
  judge: feat('features.judge', {
    default: false,
    layer: 'user',
    model: true,
    scopes: [...OWNER_SCOPES],
    project: null,
  }),
  kaizen: feat('features.kaizen', {
    on: false,
    default: false,
    model: true,
    scopes: [...USER_SCOPE],
    project: null,
    effects: ['security'],
  }),
  monitor: feat('monitor.scripts', {
    scopes: [...USER_SCOPE],
    project: null,
    effects: ['security'],
  }),
  schedules: feat(null, {
    on: false,
    default: false,
    scopes: [],
    project: null,
    parts: ['maintain', 'backlog', 'maintain-merges', 'backlog-merges', 'triage', 'triage-opened', 'analyze'].map((n) =>
      autoPart(`flow.triggers.${n}.enabled`, ALL_SCOPES, 'off-only'),
    ),
  }),
};
export const featuresOf = (on: boolean, layer: string) => ({
  repo: 'acme/app',
  user: USER_CONFIG,
  features: {
    ...STATIC_FEATURES,
    bench: feat('features.bench', {
      on,
      default: false,
      layer,
      model: true,
      scopes: [...OWNER_SCOPES],
      project: null,
      parts: [],
    }),
  },
});

// The settings as GET /api/settings answers them for the clone of acme/app, from cedarloom's config schema.
const settingsSchema = JSON.parse(configSchemaText()) as unknown;
export const settingsRead = {
  schema: settingsSchema,
  repo: 'acme/app',
  sources: { stacks: 'project' },
  inEffect: { stacks: false },
  resolved: { 'autonomy.actions': { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } } },
  values: {
    user: { stacks: false, workerPermissionMode: 'auto', watch: { logDays: 30 } },
    owner: {},
    local: { mode: 'away' },
    project: { stacks: false },
  },
  hidden: { user: ['notify.ntfy'], owner: [], local: [], project: [] },
  host: { file: '/state/host.json', values: {}, error: null },
};

// What two roles and a command reviewer run.
const inEffect = (role: string, model: object) => ({ role, risk: null, models: [model] });
const resolved = { layer: 'default', grade: null, effortTo: null, candidates: [], command: null };
export const agentsRead = {
  repo: 'acme/app',
  agents: ['claude', 'codex', 'antigravity', 'opencode'],
  knownModels: {
    claude: ['opus', 'sonnet', 'haiku'],
    codex: ['gpt-6.2-sol', 'gpt-6.1-terra'],
    antigravity: ['gemini-4-neon-high'],
    opencode: [],
  },
  inEffect: [
    inEffect('review', { ...resolved, layer: 'project', command: 'review-bot' }),
    inEffect('verify', { ...resolved, candidates: [{ agent: 'codex', model: 'gpt-6', effort: 'xhigh' }] }),
    inEffect('light', {
      ...resolved,
      grade: 'standard',
      candidates: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }],
    }),
  ],
  fableFallback: null,
};

// A window of the usage report: two repositories and sessions without one.
export const usageAnswer = {
  sessions: [
    { repo: 'acme/site', sessions: 4 },
    { repo: 'acme/docs', sessions: 2 },
    { repo: null, sessions: 1 },
  ],
  tokens: [
    { repo: 'acme/site', day: '2026-11-18', model: 'opus', tokens: 1_200_000, costUsd: 3.2 },
    { repo: 'acme/site', day: '2026-11-19', model: 'sonnet', tokens: 300_000, costUsd: 0.8 },
    { repo: 'acme/docs', day: '2026-11-19', model: 'opus', tokens: 500_000, costUsd: 1.5 },
    { repo: null, day: '2026-11-19', model: 'gpt-6', tokens: 90_000, costUsd: null },
  ],
  calls: [
    {
      repo: 'acme/site',
      kind: 'tool',
      name: 'Bash',
      agent: 'claude',
      count: 40,
      errors: 4,
      tokens: 800_000,
      sessions: 4,
      lastUsed: '2026-11-19T11:30:00.000Z',
    },
    {
      repo: 'acme/docs',
      kind: 'tool',
      name: 'Bash',
      agent: 'claude',
      count: 10,
      errors: 0,
      tokens: 200_000,
      sessions: 2,
      lastUsed: '2026-11-19T12:00:00.000Z',
    },
    {
      repo: 'acme/site',
      kind: 'skill',
      name: 'workflow',
      agent: 'claude',
      count: 3,
      errors: 0,
      tokens: 450_000,
      sessions: 2,
      lastUsed: '2026-11-19T10:15:00.000Z',
    },
    {
      repo: null,
      kind: 'tool',
      name: 'Read',
      agent: 'codex',
      count: 6,
      errors: 1,
      tokens: 1_200_000,
      sessions: 1,
      lastUsed: '2026-11-19T09:00:00.000Z',
    },
  ],
  tasks: [
    { repo: 'acme/site', day: '2026-11-19', outcome: 'merged', score: 82, issue: 12, pr: 14 },
    { repo: 'acme/docs', day: '2026-11-18', outcome: 'failed', score: 29, issue: 7, pr: null },
  ],
  held: [{ reason: 'cap', count: 2 }],
  mishaps: [
    { cause: 'flaky-test', kind: 'failure', status: 'accepted', seen: 3 },
    { cause: 'old-cause', kind: 'waste', status: 'done', seen: 0 },
  ],
};

// The sample extension cswap of use-cases' fixtures: its list and the output of each view's command.
export const extensionFixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8'));
const EXTENSION_KINDS = { accounts: 'table', usage: 'stat', switches: 'list', 'usage-trend': 'chart' };
export const extensions: Answers = {
  'GET /api/settings': () => [200, settingsRead],
  'GET /api/extensions': () => [200, extensionFixture('ext-list.json')],
  ...Object.fromEntries(
    Object.entries(EXTENSION_KINDS).map(([view, kind]) => [
      `GET /api/extensions/cswap/views/${view}`,
      (): Reply => [200, { kind, data: extensionFixture(`ext-run-${view}.json`) }],
    ]),
  ),
};
export const stats = (label: string, value: number): Reply => [
  200,
  { kind: 'stat', data: { stats: [{ label, value }] } },
];

// Three watched repositories of two organizations, GitHub's read of two of them.
const projectRepos = [
  { repo: 'acme/app', workMode: 'active', clone: '/home/sam/src/app' },
  { repo: 'acme/site', workMode: 'active', clone: null },
  { repo: 'beta/docs', workMode: 'off', clone: null },
];
export const projectRelease = {
  tag: 'v1.4.0',
  published: '2026-11-18T09:00:00Z',
  url: 'https://github.com/acme/app/releases/1',
};
const projects = [
  {
    repo: 'acme/app',
    release: projectRelease,
    checks: 'FAILURE',
    defaultBranch: 'main',
    unreleased: 6,
    clone: { branch: 'fix/queue', behind: 2, ahead: 1, dirty: true },
  },
  {
    repo: 'acme/site',
    release: null,
    checks: null,
    defaultBranch: 'main',
    unreleased: null,
    clone: null,
  },
];
export const projectAnswers: Answers = {
  ...dashboards,
  'GET /api/watcher/repos': () => [200, { repos: projectRepos, findings: [] }],
  'GET /api/projects': () => [200, { projects, findings: [] }],
  'GET /api/projects/settings': () => [200, extensionFixture('project.json')],
  'GET /api/settings': () => [200, settingsRead],
  'GET /api/cost': () => [200, { weeks: [], repos: [] }],
  'GET /api/todo': () => [200, { ...ownerSteps, findings: [] }],
};

// The settings of a user, whose save of a value ends only once `ends` does; `hold` changes the value behind the page's
// back, and `sent` is what the page saved.
export const lateSettings = (ends: () => Promise<void>) => {
  const held = settingsRead.values.user;
  let user: object = held;
  const sent: unknown[] = [];
  const read = (): Reply => [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  const answers: Answers = {
    'GET /api/settings': read,
    'POST /api/settings': async (request) => {
      const { value }: { value: number | null } = request.postDataJSON();
      sent.push(value);
      if (value !== null) await ends();
      user = value === null ? held : { ...held, daysKept: value };
      return read();
    },
  };
  const hold = (daysKept: number): void => {
    user = { ...held, daysKept };
  };
  return { answers, sent, hold };
};

// What the topics of Settings read beside the settings themselves.
export const topicReads: Answers = {
  'GET /api/features': () => [200, featuresOf(false, 'default')],
  'GET /api/agents': () => [200, agentsRead],
  'GET /api/guard': () => [200, recordedRead('guard-list.json')],
  'GET /api/rule-texts': () => [200, { limit: 9500, texts: [] }],
  'GET /api/branch-rules': () => [200, { read: null }],
};
