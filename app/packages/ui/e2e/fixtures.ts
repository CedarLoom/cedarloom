import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { AttentionMark, TaskRecords } from '@cedarloom/core';
import { expect, type Locator, type Page, type Request } from '@playwright/test';

/** The URL of the app server the running spec file started. */
export const target = { url: '' };

export const accessible = async (page: Page): Promise<void> => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations).toEqual([]);
};

// The navigation's link to the view named `view`.
export const viewLink = (page: Page, view: string) =>
  page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: view, exact: true });

// The sidebar's filter button, and the text a screen reader says of each option of its open panel.
export const filterButton = (page: Page) => page.getByRole('group', { name: 'Filter' }).getByRole('button');
export const filterOptions = (page: Page) =>
  page
    .getByRole('listbox', { name: 'Repositories' })
    .getByRole('option')
    .evaluateAll((options) =>
      options.map((option) => {
        const hidden = [...option.querySelectorAll('[aria-hidden]')].map((one) => one.textContent);
        const said = hidden.reduce((all, one) => all.replace(one, ''), option.textContent);
        return said.replaceAll(/\s+/g, ' ').trim();
      }),
    );

// The view at `path`, opened by URL, once its request is answered without an error.
export const opened = async (page: Page, path: string, view: string): Promise<void> => {
  await page.goto(new URL(path, target.url).href);
  await expect(viewLink(page, view)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(view);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
};

// The warning and error lines of 2026-12-14 from 11:05 to 14:20 UTC.
const logLines = JSON.parse(
  readFileSync(new URL('../src/fixtures/log-lines.json', import.meta.url), 'utf8'),
) as unknown;

export const r1 = {
  id: 'r1',
  kind: 'apply',
  action: 'workflow.new',
  subject: 'notes',
  status: 'done',
  startedAt: '2026-11-19T06:00:00.000Z',
  endedAt: '2026-11-19T06:00:00.000Z',
  undoes: null,
  undoneBy: null,
};
export const HASH = 'a'.repeat(64);
const created = { kind: 'create', path: '.claude/notes.md', beforeHash: null, afterHash: HASH };
export const steps = [{ ...created, status: 'done', entries: null, mode: null, madeFolders: 0 }];
const deleted = {
  kind: 'delete',
  path: '.claude/notes.md',
  beforeHash: HASH,
  afterHash: null,
  before: 'notes',
  after: null,
};
export const preview = {
  planHash: HASH,
  plan: { planHash: HASH, operations: [deleted], skipped: [] },
  refusals: [],
  findings: [],
};
// A line longer than the view, so the diff block scrolls.
export const diff = {
  steps: [
    {
      path: '.claude/notes.md',
      diff: `--- /dev/null\n+++ b/.claude/notes.md\n@@ -0,0 +1,1 @@\n+notes ${'n'.repeat(400)}\n`,
    },
    { path: '.claude/.credentials.json', withheld: 'credentials' },
  ],
};
// A status, a body and, if any, headers.
export type Reply = [number, unknown] | [number, unknown, Record<string, string>];
export type Answers = Record<string, ((request: Request) => Reply | Promise<Reply>) | undefined>;

// The answer of a request: the one listed under its method, path and query (its parameters in order, unencoded), else the
// one listed under its method and path alone.
const answerOf = (all: Answers, method: string, address: URL): Answers[string] => {
  const query = [...address.searchParams]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
  const path = `${method} ${address.pathname}`;
  return query === '' ? all[path] : (all[`${path}?${query}`] ?? all[path]);
};

// The view at `path`, by default the Changes of the clone acme/app, with the API answered by `answers`, by method and path, or method, path and
// query: no recorded change is needed. An unlisted request fails as one the server never answered.
export const changesWith = async (page: Page, answers: Answers, path = '/changes?clone=acme/app'): Promise<void> => {
  const all: Answers = {
    'GET /api/session': () => [200, { csrf: 'csrf' }],
    'GET /api/changes': () => [200, { changes: [r1], repo: 'acme/app' }],
    'GET /api/changes/r1': () => [200, { ...r1, planHash: HASH, operations: steps, generatedFrom: [] }],
    'GET /api/changes/r1/undo': () => [200, preview],
    'GET /api/changes/r1/diff': () => [200, diff],
    'GET /api/logs': () => [200, { lines: [], cut: false }],
    'GET /api/choices': () => [200, { choices: [] }],
    'GET /api/needs-human-never': () => [200, { never: false }],
    'GET /api/proposals': () => [200, { proposals: [] }],
    'GET /api/attention': () => [200, { marks: [] }],
    'GET /api/cli/compat': () => [200, { status: 'ok', version: '0.12.0', app: '0.12.0' }],
    'GET /api/runs': () => [200, { runs: [], findings: [] }],
    ...answers,
  };
  // The page's timing and error reports are answered in the page, so no spec that lists the requests it sent sees them.
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) =>
      (typeof input === 'object' && 'url' in input ? input.url : String(input)).endsWith('/api/metrics')
        ? Promise.resolve(Response.json({}))
        : send(input, init);
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const answer = answerOf(all, request.method(), new URL(request.url()));
    if (answer === undefined) return route.abort();
    const [status, json, headers] = await answer(request);
    return route.fulfill({ status, json, ...(headers !== undefined && { headers }) });
  });
  await page.goto(new URL(path, target.url).href);
};

export const compared = {
  rows: [
    { agent: 'claude-code', key: 'version', suggested: '0.25.0', actual: '0.25.0', state: 'match' },
    {
      agent: 'claude-code',
      key: 'features.monitor',
      suggested: false,
      actual: true,
      state: 'differs',
      fix: 'cedarloom config set features.monitor false',
    },
  ],
};
export const ownerSteps = {
  steps: [
    { kind: 'merge', target: 'acme/site#12', reason: 'green and clean', command: ['gh', 'pr', 'merge', '12'] },
    {
      kind: 'needs-owner',
      target: 'acme/docs#7',
      reason: 'review threads',
      page: 'https://github.com/acme/docs/pull/7',
    },
  ],
};
const pullRequests = [
  { repo: 'acme/docs', number: 7, title: 'feat: search', url: 'https://github.com/acme/docs/pull/7' },
];
export const machine: Answers = {
  'GET /api/config': () => [200, compared],
  'GET /api/todo': () => [200, { ...ownerSteps, findings: [] }],
  'GET /api/needs-owner': () => [200, { pullRequests }],
  'GET /api/watcher': () => [200, { output: 'watcher: running, process 4\n' }],
  'GET /api/watcher/logs': () => [200, { output: 'polled acme/site\n' }],
  'GET /api/watcher/list': () => [200, { output: 'no workers\n' }],
  'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused: true }], findings: [] }],
  'GET /api/journal': () => [200, { runs: [], findings: [] }],
  'POST /api/flows/validate': () => [200, { valid: true, id: 'quick', scope: 'user', planHash: HASH }],
};

export const start = (number: number, title: string, source: string, held: string | null = null) => ({
  class: 'issue',
  source,
  repo: 'acme/app',
  number,
  issue: `acme/app#${number}`,
  title,
  priority: 'normal',
  held,
});
export const overview = {
  since: '2026-11-18T06:00:00Z',
  health: {
    running: true,
    pid: 4242,
    polled: '2026-11-19T05:58:00.000Z',
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 'auto',
  },
  limits: [{ name: 'host', workers: 1, open: 1, starting: 0, maxOpenPullRequests: 10 }],
  inProgress: [
    {
      kind: 'coordinator',
      repo: 'acme/app',
      numbers: [12, 13],
      titles: ['Add the export', 'Fix the import'],
      sessionProvider: 'plain',
      started: '2026-11-19T05:40:00.000Z',
      status: 'running',
      job: 'coordinator-acme-app-12',
      metrics: {},
    },
  ],
  pullRequests: [
    {
      repo: 'acme/app',
      number: 20,
      title: 'Add the export',
      url: 'https://github.com/acme/app/pull/20',
      checks: 'pending',
      botChecks: ['CodeRabbit'],
      mergeState: 'blocked',
      review: null,
      watcher: 'skip: its follow-up worker runs',
      followUps: 0,
      needsOwner: null,
      capped: false,
    },
  ],
  merged: [
    {
      repo: 'acme/site',
      number: 7,
      title: 'Fix the footer',
      url: 'https://github.com/acme/site/pull/7',
      mergedAt: '2026-11-19T04:00:00Z',
    },
  ],
  held: [{ at: 'acme/app#14', time: '2026-11-19T05:50:00.000Z', reason: 'not picked: blocked by acme/app#12' }],
  ready: [
    {
      repo: 'acme/app',
      read: '2026-11-19T05:58:00.000Z',
      issues: [
        {
          number: 14,
          title: 'Sort the list',
          priority: 'cl:p1',
          size: 'S',
          blockers: [],
          blocks: 2,
          blocking: ['#900', '#901'],
          labels: null,
          assignees: [],
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
        {
          number: 15,
          title: 'Name the files',
          priority: null,
          size: 'M',
          blockers: ['#12'],
          blocks: 0,
          blocking: [],
          labels: ['cl:ready-for-agent', 'area:files'],
          assignees: ['ada'],
          hold: false,
          risk: 'routine',
          goal: 'Each exported file is named after its content.',
          done: ['The export names each file after its title.', 'A name clash adds a number.'],
        },
      ],
    },
  ],
  next: [start(20, 'Add the export', 'follow-up')],
  findings: [
    { code: 'command.partial', severity: 'warning', params: { command: 'cedarloom overview --json', exitCode: 1 } },
  ],
};
export const queue = {
  starts: [
    start(20, 'Add the export', 'follow-up'),
    start(14, 'Sort the list', 'queue'),
    start(15, 'Name the files', 'queue', 'not picked: it waits for room under the worker cap, behind acme/app#14'),
  ],
  unreached: ['acme/site#3'],
  findings: [],
};
export const setup = {
  checks: [
    { id: 'gh', status: 'pass', text: 'gh: logged in' },
    { id: 'disk', status: 'fail', text: 'free disk 12 GiB, at or below the floor of 20 GiB' },
    { id: 'cswap', status: 'skipped', text: 'cswap: not on the PATH' },
  ],
};
export const healthReport = { schema_version: 1, at: '2026-12-20T10:00:00.000Z', checks: [] };
// An account well under its lines, read twice in the last hours.
export const usage = {
  agents: [
    {
      agent: 'claude',
      readAt: '2026-11-19T06:05:00.000Z',
      accounts: [
        {
          account: 1,
          fiveHour: { pct: 40, resetsAt: '2026-11-19T08:00:00.000Z' },
          sevenDay: { pct: 60, resetsAt: '2026-11-22T06:00:00.000Z' },
          lines: { fiveHour: 95, weekly: 95 },
        },
      ],
    },
  ],
  past: [
    { agent: 'claude', at: '2026-11-19T04:00:00.000Z', fiveHour: [{ account: 1, pct: 20 }] },
    { agent: 'claude', at: '2026-11-19T06:05:00.000Z', fiveHour: [{ account: 1, pct: 40 }] },
  ],
};
// The watcher down for an hour four days ago, running since.
const watcherRuns = {
  running: true,
  started: '2026-11-15T06:00:00.000Z',
  runs: [
    { start: '2026-11-12T06:00:00.000Z', end: '2026-11-15T05:00:00.000Z', cause: 'signal SIGTERM' },
    { start: '2026-11-15T06:00:00.000Z', end: null, cause: null },
  ],
  findings: [],
};
export const dashboards: Answers = {
  'GET /api/health': () => [200, healthReport],
  'GET /api/metrics': () => [200, flow],
  'GET /api/overview': () => [200, overview],
  'GET /api/queue': () => [200, queue],
  'GET /api/setup': () => [200, setup],
  'GET /api/tasks': () => [200, { tasks: [] }],
  'GET /api/thresholds': () => [200, { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5 }],
  'GET /api/usage': () => [200, usage],
  'GET /api/watcher/runs': () => [200, watcherRuns],
};

// The page in a color scheme passes axe.
export const accessibleIn = async (page: Page, colorScheme: 'light' | 'dark'): Promise<void> => {
  await page.emulateMedia({ colorScheme });
  // Mantine's colors follow its attribute once its listener sets the scheme, the brand tokens data-theme after it.
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
  await accessible(page);
};
export const accessibleInBoth = async (page: Page): Promise<void> => {
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
};
// The page in a color scheme passes axe and matches its screenshot (compared in CI only).
const inScheme = async (page: Page, name: string, colorScheme: 'light' | 'dark'): Promise<void> => {
  await accessibleIn(page, colorScheme);
  // Soft: one run renders every missing or changed screenshot, light and dark.
  await expect.soft(page).toHaveScreenshot(`${name}-${colorScheme}.png`, { fullPage: true });
};
export const inBothSchemes = async (page: Page, name: string): Promise<void> => {
  await inScheme(page, name, 'light');
  await inScheme(page, name, 'dark');
};

// A path of the clone acme/docs.
export const at = (path: string): string => `${path}?clone=acme/docs`;

export const tasks = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/tasks.json', import.meta.url), 'utf8'),
) as unknown;

// The fixture's first task, of acme/app, with `outcome` that ended at `end`.
export const endedTask = (outcome: string, end: string) => ({ ...TaskRecords.parse(tasks)[0], outcome, end });

// The overview of the home view, after the watcher's last end 40 minutes before its clock.
export const endedOverview = {
  ...overview,
  health: {
    ...overview.health,
    ended: '2026-11-19T05:30:00.000Z error ended: signal SIGTERM after 9.5 h, 2 workers alive',
  },
};

// The tasks of the home view: merged an hour before its clock, failed two and nine days before.
export const homeTasks = [
  endedTask('merged', '2026-11-19T05:10:00.000Z'),
  endedTask('failed', '2026-11-17T06:00:00.000Z'),
  endedTask('failed', '2026-11-10T06:00:00.000Z'),
];

// The owner's marks as `cedarloom attention` keeps them: GET lists them, POST marks entries seen or resolved or restores
// them, each at the test's clock; `sent` keeps each POST's body.
export const marksStore = (markedAt: string): { answers: Answers; sent: unknown[] } => {
  let marks: { id: string; state: string; at: string }[] = [];
  const sent: unknown[] = [];
  const post = (request: Request): Reply => {
    const { action, ids } = AttentionMark.parse(request.postDataJSON());
    sent.push({ action, ids });
    const kept = marks.filter(({ id }) => !ids.includes(id));
    marks =
      action === 'restore'
        ? kept
        : [...kept, ...ids.map((id) => ({ id, state: action === 'seen' ? 'seen' : 'resolved', at: markedAt }))];
    return [200, { marks }];
  };
  return { answers: { 'GET /api/attention': () => [200, { marks }], 'POST /api/attention': post }, sent };
};

// Keeps the address window.open gets on the page's body, opening nothing.
export const stubOpen = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    window.open = (href) => {
      document.body.dataset['opened'] = String(href);
      return null;
    };
  });
};

// The path of each POST the page sends from now on, but the session's own.
export const postedPaths = (page: Page): string[] => {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/session'))
      paths.push(new URL(request.url()).pathname);
  });
  return paths;
};

export const said =
  'acme/app#12: usage cap of tokens 3000000, 1200000 used by job coordinator-acme-app-12 at the last poll\n';

// The view at `path` with the log lines of the fixture, at 15:00 UTC on their day.
export const withLogLines = async (page: Page, path: string): Promise<void> => {
  await page.clock.install({ time: new Date('2026-12-14T15:00:00.000Z') });
  await changesWith(page, { ...dashboards, 'GET /api/logs': () => [200, logLines] }, path);
};

export const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('expected visible box');
  return box;
};

// Ended runs of two templates, one failed of the first.
const templateRuns = [
  {
    runId: 'r-1',
    repo: 'acme/app',
    tracker: null,
    issue: 1,
    pr: null,
    template: 'default',
    risk: 'routine',
    step: null,
    outcome: 'done',
    startedAt: '2026-12-09T10:00:00.000Z',
    endedAt: '2026-12-09T10:30:00.000Z',
    gates: {},
  },
  {
    runId: 'r-2',
    repo: 'acme/app',
    tracker: null,
    issue: 2,
    pr: null,
    template: 'default',
    risk: 'routine',
    step: null,
    outcome: 'failed',
    startedAt: '2026-12-09T11:00:00.000Z',
    endedAt: '2026-12-09T11:10:00.000Z',
    gates: {},
  },
  {
    runId: 'r-3',
    repo: 'acme/app',
    tracker: null,
    issue: 3,
    pr: null,
    template: 'quick',
    risk: 'routine',
    step: null,
    outcome: 'done',
    startedAt: '2026-12-09T12:00:00.000Z',
    endedAt: '2026-12-09T12:05:00.000Z',
    gates: {},
  },
];

// The Tasks view the day after the last task: its relative times and running task stay the same between runs.
export const tasksView = async (page: Page, answers: Answers = {}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await changesWith(
    page,
    {
      'GET /api/tasks': () => [200, { tasks }],
      'GET /api/runs': () => [200, { runs: templateRuns, findings: [] }],
      ...answers,
    },
    '/tasks',
  );
  return page.getByRole('main');
};

// The tooltip of each band of a chart, oldest first, as the keyboard steps through them from the chart's focus.
export const expectTips = async (page: Page, chart: Locator, tips: readonly string[]): Promise<void> => {
  await chart.focus();
  await chart.press('Home');
  await tips.reduce(async (before, tip) => {
    await before;
    await expect(page.getByRole('tooltip')).toHaveText(tip);
    await chart.press('ArrowRight');
  }, Promise.resolve());
};

export const held = Array.from({ length: 11 }, (_, index) => ({
  at: `acme/app#${String(200 + index)}`,
  time: '2026-11-19T05:50:00.000Z',
  reason: 'not picked: blocked by acme/app#12',
}));

// The features the views show as the app answers them, with bench on or off in a layer, in the repository acme/app.
export const USER_CONFIG = '/home/me/.config/cedarloom/cedarloom.json';
// The features as GET /api/features answers them: bench on or off in a layer, the guard and rules on by default and
// affecting security, scores off by the local config, and judge on by the user.
const ALL_SCOPES = ['user', 'owner', 'local', 'project'] as const;
const OWNER_SCOPES = ['user', 'owner', 'local'] as const;
const USER_SCOPE = ['user'] as const;
type Scopes = readonly ('user' | 'owner' | 'local' | 'project')[];
type Rule = 'on-only' | 'off-only' | null;
const autoPart = (key: string, scopes: Scopes, project: Rule, offWins = false) => ({
  key,
  on: false,
  default: false,
  layer: 'default',
  model: true,
  scopes: [...scopes],
  project,
  offWins,
});
const DEFAULT_FEAT = {
  on: true,
  default: true,
  layer: 'default',
  model: false,
  scopes: [...ALL_SCOPES] as ('user' | 'owner' | 'local' | 'project')[],
  project: 'on-only' as Rule,
  offWins: false,
  effects: [] as string[],
  parts: [] as ReturnType<typeof autoPart>[],
};
const feat = (key: string | null, opts: Partial<typeof DEFAULT_FEAT> = {}) => ({ key, ...DEFAULT_FEAT, ...opts });
const STATIC_FEATURES = {
  guard: feat('features.guard', { effects: ['security'] }),
  rules: feat('features.rules', { effects: ['security'] }),
  alerts: feat('alerts.enabled', {
    project: 'off-only',
    offWins: true,
    parts: [autoPart('alerts.fix', ALL_SCOPES, 'off-only', true)],
  }),
  scores: feat('features.scores', { on: false, layer: 'local' }),
  judge: feat('features.judge', {
    default: false,
    layer: 'user',
    model: true,
    scopes: [...OWNER_SCOPES],
    project: null,
    parts: [autoPart('scoring.auto', USER_SCOPE, null)],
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
    parts: [autoPart('monitor.analyze', USER_SCOPE, null)],
  }),
  schedules: feat(null, {
    on: false,
    default: false,
    scopes: [],
    project: null,
    parts: ['maintain', 'backlog', 'maintain-merges', 'backlog-merges'].map((n) =>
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
      parts: [autoPart('bench.auto', USER_SCOPE, null)],
    }),
  },
});

// Opens the command palette by its shortcut once its search field has the focus.
export const openPalette = async (page: Page) => {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search views, actions, pull requests and settings' });
  await expect(search).toBeFocused();
  return { palette, search };
};

// The settings as GET /api/settings answers them for the clone of acme/app, from cedarloom's config schema.
const settingsSchema = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/config-schema.json', import.meta.url), 'utf8'),
) as unknown;
export const settingsRead = {
  schema: settingsSchema,
  repo: 'acme/app',
  sources: { merge: 'user' },
  resolved: { actions: { removals: { routine: 'notify', elevated: 'ask', critical: 'ask' } } },
  values: {
    user: { merge: false, workerPermissionMode: 'auto', watch: { logDays: 30 } },
    owner: {},
    local: { mode: 'away' },
    project: { merge: true },
  },
  hidden: { user: ['notify.ntfy'], owner: [], local: [], project: [] },
};

// The flow of the 7 days to 2026-12-03 12:00 UTC, as the use case reads it from the fixtures of cedarloom measures and tasks.
const noJobs = { build: 0, fix: 0, 'follow-up': 0, conflict: 0 };
const flowDay = (day: string, open = 0, merged = 0, jobs = {}) => ({
  day,
  opened: open,
  merged,
  reverted: 0,
  jobs: { ...noJobs, ...jobs },
});
export const flow = {
  medianHours: { claimToPr: 1.47, prToOwner: 23.53, ownerToMerge: 6, claimToMerge: 31 },
  ownerTouchesPerMerge: 2,
  fixedAfterRate: 0.25,
  heldByReason: { blocked: 1, 'worker cap': 3 },
  bots: [{ bot: 'review-bot[bot]', threads: 4, rate: 0.75 }],
  roundGate: { threads: 0, wouldSkipShare: 0 },
  days: [
    flowDay('2026-11-26'),
    flowDay('2026-11-27'),
    flowDay('2026-11-28'),
    flowDay('2026-11-29'),
    flowDay('2026-11-30', 1, 0, { build: 1 }),
    flowDay('2026-12-01', 0, 1, { 'follow-up': 1 }),
    flowDay('2026-12-02', 0, 0, { build: 1 }),
    flowDay('2026-12-03'),
  ],
  repos: ['acme/site', 'acme/app'],
};

// The recorded output of a cedarloom read of use-cases' fixtures.
export const recordedRead = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8'));
export const kaizenAnswers: Answers = {
  'GET /api/scores': () => [200, recordedRead('scores.json')],
  'GET /api/improvements': () => [200, recordedRead('improvements.json')],
  'GET /api/mishaps': () => [200, recordedRead('mishaps.json')],
};

// A window of the usage report: two repositories and sessions without one.
export const usageAnswer = {
  sessions: [
    { repo: 'acme/site', sessions: 4 },
    { repo: 'acme/docs', sessions: 2 },
    { repo: null, sessions: 1 },
  ],
  tokens: [
    { repo: 'acme/site', day: '2026-11-18', model: 'opus', tokens: 1_200_000 },
    { repo: 'acme/site', day: '2026-11-19', model: 'sonnet', tokens: 300_000 },
    { repo: 'acme/docs', day: '2026-11-19', model: 'opus', tokens: 500_000 },
    { repo: null, day: '2026-11-19', model: 'gpt-6', tokens: 90_000 },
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

// The path and body of each POST the page sends, in order.
export const postsOf = (page: Page): unknown[] => {
  const sent: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  return sent;
};

// Three watched repositories of two organizations, GitHub's read of two of them and the cost rows of one.
const projectRepos = [
  { repo: 'acme/app', paused: false, clone: '/home/sam/src/app' },
  { repo: 'acme/site', paused: false, clone: null },
  { repo: 'beta/docs', paused: true, clone: null },
];
export const projectRelease = {
  tag: 'v1.4.0',
  published: '2026-11-18T09:00:00Z',
  url: 'https://github.com/acme/app/releases/1',
};
const projects = [
  {
    repo: 'acme/app',
    openIssues: 9,
    release: projectRelease,
    checks: 'FAILURE',
    defaultBranch: 'main',
    latestMerged: {
      number: 41,
      title: 'fix: keep the queue order',
      author: 'ada',
      merged: '2026-12-01T09:00:00Z',
      url: 'https://github.com/acme/app/pull/41',
    },
    unreleased: 6,
    clone: { branch: 'fix/queue', behind: 2, ahead: 1, dirty: true },
  },
  {
    repo: 'acme/site',
    openIssues: 2,
    release: null,
    checks: null,
    defaultBranch: 'main',
    latestMerged: null,
    unreleased: null,
    clone: null,
  },
];
const projectCost = [
  { repo: 'acme/app', tokens: 1_200_000 },
  { repo: 'acme/app', tokens: 300_000 },
];
export const projectAnswers: Answers = {
  ...dashboards,
  'GET /api/watcher/repos': () => [200, { repos: projectRepos, findings: [] }],
  'GET /api/projects': () => [200, { projects, findings: [] }],
  'GET /api/cost?by=day&since=7d': () => [200, { periods: [], rows: projectCost, tasks: [], repos: ['acme/app'] }],
};
