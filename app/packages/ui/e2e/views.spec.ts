import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { AttentionMark, CostReport, ProposalList, ResourcesPast, TaskRecords } from '@cedarloom/core';
import { expect, type Locator, type Page, type Request, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { ANSWERS } from './showcase-data.ts';

const served = appServer();
let url: string;
test.beforeAll(() => {
  url = served();
});

const accessible = async (page: Page): Promise<void> => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations).toEqual([]);
};

// The navigation's link to the view named `view`.
const viewLink = (page: Page, view: string) =>
  page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: view, exact: true });

// The sidebar's filter button, and the text a screen reader says of each option of its open panel.
const filterButton = (page: Page) => page.getByRole('group', { name: 'Filter' }).getByRole('button');
const filterOptions = (page: Page) =>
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
const opened = async (page: Page, path: string, view: string): Promise<void> => {
  await page.goto(new URL(path, url).href);
  await expect(viewLink(page, view)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(view);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
};

// The warning and error lines of 2026-12-14 from 11:05 to 14:20 UTC.
const logLines = JSON.parse(
  readFileSync(new URL('../src/fixtures/log-lines.json', import.meta.url), 'utf8'),
) as unknown;

test('the token in the fragment opens the session, leaves the address and each view renders', async ({ page }) => {
  // The printed link pasted into a tab that already shows the page without a session.
  await page.goto(new URL('/', url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.goto(url);
  await expect(page).toHaveURL(new URL('/', url).href);
  await expect(viewLink(page, 'Home')).toHaveAttribute('aria-current', 'page');
  await viewLink(page, 'Changes').click();
  await expect(page.getByRole('heading', { name: 'Watched clones' })).toBeVisible();
  await accessible(page);
  await opened(page, '/bench', 'Bench');
  await accessible(page);
  await opened(page, '/changes', 'Changes');
  // A view's link changes the URL, and Back returns to the view before it.
  await viewLink(page, 'Bench').click();
  await expect(page).toHaveURL(new URL('/bench', url).href);
  await page.goBack();
  await expect(viewLink(page, 'Changes')).toHaveAttribute('aria-current', 'page');
  // The printed link opened again: its token is spent, the cookie of the first opening holds.
  const again = await page.context().newPage();
  await again.goto(url);
  await viewLink(again, 'Changes').click();
  await expect(again.getByRole('heading', { name: 'Watched clones' })).toBeVisible();
});

test.describe('with a browser that prefers German', () => {
  test.use({ locale: 'de-DE' });

  test('the page and the refusal of the server speak German', async ({ page }) => {
    await page.goto(new URL('/', url).href);
    await expect(page.getByRole('alert')).toContainText('Keine gültige Sitzung.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await accessible(page);
  });
});

test('without the token the session is refused and no view renders', async ({ page }) => {
  await page.goto(new URL('/', url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('main').getByRole('table')).toHaveCount(0);
  await accessible(page);
});

const r1 = {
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
const HASH = 'a'.repeat(64);
const created = { kind: 'create', path: '.claude/notes.md', beforeHash: null, afterHash: HASH };
const steps = [{ ...created, status: 'done', entries: null, mode: null, madeFolders: 0 }];
const deleted = {
  kind: 'delete',
  path: '.claude/notes.md',
  beforeHash: HASH,
  afterHash: null,
  before: 'notes',
  after: null,
};
const preview = {
  planHash: HASH,
  plan: { planHash: HASH, operations: [deleted], skipped: [] },
  refusals: [],
  findings: [],
};
// A line longer than the view, so the diff block scrolls.
const diff = {
  steps: [
    {
      path: '.claude/notes.md',
      diff: `--- /dev/null\n+++ b/.claude/notes.md\n@@ -0,0 +1,1 @@\n+notes ${'n'.repeat(400)}\n`,
    },
    { path: '.claude/.credentials.json', withheld: 'credentials' },
  ],
};
// A status, a body and, if any, headers.
type Reply = [number, unknown] | [number, unknown, Record<string, string>];
type Answers = Record<string, ((request: Request) => Reply | Promise<Reply>) | undefined>;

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
const changesWith = async (page: Page, answers: Answers, path = '/changes?clone=acme/app'): Promise<void> => {
  const all: Answers = {
    'GET /api/session': () => [200, { csrf: 'csrf' }],
    'GET /api/changes': () => [200, { changes: [r1], repo: 'acme/app' }],
    'GET /api/changes/r1': () => [200, { ...r1, planHash: HASH, operations: steps, generatedFrom: [] }],
    'GET /api/changes/r1/undo': () => [200, preview],
    'GET /api/changes/r1/diff': () => [200, diff],
    'GET /api/logs': () => [200, { lines: [], cut: false }],
    'GET /api/choices': () => [200, { choices: [] }],
    'GET /api/human-at-never': () => [200, { never: false }],
    'GET /api/proposals': () => [200, { proposals: [] }],
    'GET /api/attention': () => [200, { marks: [] }],
    'GET /api/cli/compat': () => [200, { status: 'ok', version: '0.12.0', app: '0.12.0' }],
    'GET /api/runs': () => [200, { runs: [], findings: [] }],
    ...answers,
  };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const answer = answerOf(all, request.method(), new URL(request.url()));
    if (answer === undefined) return route.abort();
    const [status, json, headers] = await answer(request);
    return route.fulfill({ status, json, ...(headers !== undefined && { headers }) });
  });
  await page.goto(new URL(path, url).href);
};

test('the Changes view previews the undo of a change, applies it and shows its findings', async ({ page }) => {
  const recovered = { code: 'apply.recovered', severity: 'info', params: { change: 'x', path: '.claude/other.md' } };
  const undone = { ...r1, id: 'u1', kind: 'undo', action: 'undo', subject: 'r1', undoes: 'r1' };
  let sent: unknown;
  await changesWith(page, {
    'POST /api/changes/r1/undo': () => [200, { change: undone, findings: [recovered] }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('table')).toHaveCount(2);
  await accessible(page);
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await expect(page.locator(':focus')).toContainText('u1');
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('.claude/other.md');
  expect(sent).toEqual({ planHash: HASH });
  // Return to the top so the sticky top bar does not straddle the view's links during the axe target-size check.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessible(page);
});

test('the Changes view shows the diff of each step and withholds a credentials file', async ({ page }) => {
  await changesWith(page, {});
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('heading', { name: '.claude/notes.md', exact: true })).toBeVisible();
  await expect(page.getByText('+notes', { exact: false })).toBeVisible();
  await expect(page.getByText('This file holds credentials: its text is never shown.')).toBeVisible();
  await accessible(page);
});

test("a failed step's 500 shows the change it recorded in an alert that takes the focus", async ({ page }) => {
  await changesWith(page, {
    'POST /api/changes/r1/undo': () => [500, { code: 'api.internal', params: {}, change: 'u1' }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('u1');
});

test('Settle recovers an interrupted change, shows what it found and plans the undo again', async ({ page }) => {
  const unsettled = { code: 'undo.unsettled', params: { change: 'r1', unsettled: 'x' } };
  const recovered = { code: 'apply.recovered', severity: 'info', params: { change: 'x', path: '.claude/other.md' } };
  let settled = false;
  await changesWith(page, {
    'GET /api/changes/r1/undo': () =>
      settled ? [200, preview] : [200, { planHash: null, plan: null, refusals: [unsettled], findings: [] }],
    'POST /api/changes/settle': () => {
      settled = true;
      return [200, { findings: [recovered] }];
    },
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('button', { name: 'Undo this change' })).toHaveCount(0);
  await accessible(page);
  await page.getByRole('button', { name: 'Settle' }).click();
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('.claude/other.md');
  await expect(page.getByRole('button', { name: 'Undo this change' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settle' })).toHaveCount(0);
  await accessible(page);
});

test('a change that is gone shows an alert that takes the focus', async ({ page }) => {
  await changesWith(page, {
    'GET /api/changes/r1': () => [404, { code: 'change.not-found', params: { change: 'r1' } }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});

test('All changes that fails shows an alert that takes the focus', async ({ page }) => {
  let listed = 0;
  await changesWith(page, {
    'GET /api/changes': () =>
      listed++ === 0
        ? [200, { changes: [r1], repo: 'acme/app' }]
        : [500, { code: 'store.unreadable', params: { path: 'runs.sqlite' } }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});

test('a view whose script does not load shows an alert in the shell that takes the focus', async ({ page }) => {
  await changesWith(page, {});
  // Wait for the shell and its shared chunks (such as settings-tab-*) to load before aborting the lazy settings chunk.
  await expect(viewLink(page, 'Settings')).toBeVisible();
  await page.route('**/assets/settings-*.js', (route) => route.abort());
  await viewLink(page, 'Settings').click();
  await expect(page.getByRole('main').getByRole('alert')).toBeFocused();
  await expect(viewLink(page, 'Settings')).toHaveAttribute('aria-current', 'page');
});

test('a change opened by URL stays on reload, and its list link focuses the change it left', async ({ page }) => {
  await changesWith(page, {}, '/changes/r1?clone=acme/app');
  await expect(viewLink(page, 'Changes')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('table')).toHaveCount(2);
  await accessible(page);
  await page.reload();
  await expect(page.getByRole('table')).toHaveCount(2);
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/changes\/r1\?clone=acme(%2F|\/)app$/);
  await expect(page.getByRole('table')).toHaveCount(2);
});

test('browser Back from a change focuses the link of the change it left', async ({ page }) => {
  await changesWith(page, {});
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('table')).toHaveCount(2);
  await page.goBack();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
});

const compared = {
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
const ownerSteps = {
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
const machine: Answers = {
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

const start = (number: number, title: string, source: string, held: string | null = null) => ({
  class: 'issue',
  source,
  repo: 'acme/app',
  number,
  issue: `acme/app#${number}`,
  title,
  priority: 'normal',
  held,
});
const overview = {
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
const queue = {
  starts: [
    start(20, 'Add the export', 'follow-up'),
    start(14, 'Sort the list', 'queue'),
    start(15, 'Name the files', 'queue', 'not picked: it waits for room under the worker cap, behind acme/app#14'),
  ],
  unreached: ['acme/site#3'],
  findings: [],
};
const setup = {
  checks: [
    { id: 'gh', status: 'pass', text: 'gh: logged in' },
    { id: 'disk', status: 'fail', text: 'free disk 12 GiB, at or below the floor of 20 GiB' },
    { id: 'cswap', status: 'skipped', text: 'cswap: not on the PATH' },
  ],
};
const doctor = {
  checks: [{ id: 'node', status: 'pass' }],
  findings: [],
};
// An account well under its lines, read twice in the last hours.
const usage = {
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
const dashboards: Answers = {
  'GET /api/doctor': () => [200, doctor],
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
const accessibleIn = async (page: Page, colorScheme: 'light' | 'dark'): Promise<void> => {
  await page.emulateMedia({ colorScheme });
  // Mantine's colors follow its attribute once its listener sets the scheme, the brand tokens data-theme after it.
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
  await accessible(page);
};
const accessibleInBoth = async (page: Page): Promise<void> => {
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
};
// The page in a color scheme passes axe and matches its screenshot (compared in CI only).
const inScheme = async (page: Page, name: string, colorScheme: 'light' | 'dark'): Promise<void> => {
  await accessibleIn(page, colorScheme);
  // Soft: one run renders every missing or changed screenshot, light and dark.
  await expect.soft(page).toHaveScreenshot(`${name}-${colorScheme}.png`, { fullPage: true });
};
const inBothSchemes = async (page: Page, name: string): Promise<void> => {
  await inScheme(page, name, 'light');
  await inScheme(page, name, 'dark');
};

// A path of the clone acme/docs.
const at = (path: string): string => `${path}?clone=acme/docs`;

test('without a clone, Changes lists the watched clones and walks one through its change, Settle and undo', async ({
  page,
}) => {
  // 30 days after r1, so the screenshot reads "30 days ago" on any day.
  await page.clock.install({ time: new Date('2026-12-19T10:00:00.000Z') });
  const unsettled = { code: 'undo.unsettled', params: { change: 'r1', unsettled: 'x' } };
  const undone = { ...r1, id: 'u1', kind: 'undo', action: 'undo', subject: 'r1', undoes: 'r1' };
  let settled = false;
  // Only a request that names the clone gets an answer: the defaults without it abort.
  await changesWith(
    page,
    {
      'GET /api/changes': undefined,
      'GET /api/watcher/repos': () => [
        200,
        {
          repos: [
            { repo: 'acme/docs', paused: false, clone: '/home/sam/src/docs' },
            { repo: 'acme/site', paused: false, clone: null },
          ],
          findings: [],
        },
      ],
      'GET /api/changes/r1': undefined,
      'GET /api/changes/r1/diff': undefined,
      'GET /api/changes/r1/undo': undefined,
      [`GET ${at('/api/changes')}`]: () => [200, { changes: [r1], repo: 'acme/docs' }],
      [`GET ${at('/api/changes/r1')}`]: () => [200, { ...r1, planHash: HASH, operations: steps, generatedFrom: [] }],
      [`GET ${at('/api/changes/r1/diff')}`]: () => [200, diff],
      [`GET ${at('/api/changes/r1/undo')}`]: () =>
        settled ? [200, preview] : [200, { planHash: null, plan: null, refusals: [unsettled], findings: [] }],
      [`POST ${at('/api/changes/settle')}`]: () => {
        settled = true;
        return [200, { findings: [] }];
      },
      [`POST ${at('/api/changes/r1/undo')}`]: () => [200, { change: undone, findings: [] }],
    },
    '/changes',
  );
  await expect(page.getByRole('heading', { name: 'Watched clones' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'acme/site' })).toHaveCount(0);
  await inBothSchemes(page, 'changes-clones');
  await page.getByRole('link', { name: 'acme/docs' }).click();
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('heading', { name: '.claude/notes.md', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Settle' }).click();
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await expect(page.locator(':focus')).toContainText('u1');
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
  expect(new URL(page.url()).searchParams.get('clone')).toBe('acme/docs');
});

const tasks = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/tasks.json', import.meta.url), 'utf8'),
) as unknown;

// The fixture's first task, of acme/app, with `outcome` that ended at `end`.
const endedTask = (outcome: string, end: string) => ({ ...TaskRecords.parse(tasks)[0], outcome, end });

// The overview of the home view, after the watcher's last end 40 minutes before its clock.
const endedOverview = {
  ...overview,
  health: {
    ...overview.health,
    ended: '2026-11-19T05:30:00.000Z error ended: signal SIGTERM after 9.5 h, 2 workers alive',
  },
};

// The tasks of the home view: merged an hour before its clock, failed two and nine days before.
const homeTasks = [
  endedTask('merged', '2026-11-19T05:10:00.000Z'),
  endedTask('failed', '2026-11-17T06:00:00.000Z'),
  endedTask('failed', '2026-11-10T06:00:00.000Z'),
];

// The home view's tiles, chart and checks of the tasks and setup above, at its clock.
const expectHomeTiles = async (panel: Locator): Promise<void> => {
  await expect(panel.getByRole('link', { name: /^Waits for you/ })).toHaveAttribute('href', '#overview-pulls');
  await expect(panel.getByRole('link', { name: /^In progress/ })).toContainText('1cap auto');
  await expect(panel.getByRole('link', { name: /^Merged in 24 hours/ })).toContainText('hours1');
  await expect(panel.getByRole('link', { name: /^Failed tasks in 7 days/ })).toContainText('11 the week before');
  await expect(panel.getByRole('img', { name: /^Tasks per day; / })).toHaveCount(1);
  await expect(panel).toContainText('1 of 2 pass');
};

// Each card is marked a problem; the failed check, the second, keeps its raw output behind Details.
const expectProblemCards = async (attention: Locator): Promise<void> => {
  await expect(attention.first().getByRole('img', { name: 'Problem' })).toBeVisible();
  await attention.nth(1).getByRole('button', { name: 'Details' }).click();
  await expect(attention.nth(1).locator('pre')).toHaveText('free disk 12 GiB, at or below the floor of 20 GiB');
};

const WATCHER_STOPPED_TEXT =
  'Watcher stoppedThe watcher is not running. Start it with cedarloom start.Start watcherMark seenNewDismissRestore';

test('the home view states what needs you, shows the watcher and keeps it while it asks again a minute later', async ({
  page,
}) => {
  // Twelve minutes after the last poll, two more than the threshold.
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  let asked = 0;
  const again = Promise.withResolvers<void>();
  const stopped = { ...overview, health: { ...overview.health, running: false, pid: null } };
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': async () => [200, asked++ === 0 ? endedOverview : await again.promise.then(() => stopped)],
      'GET /api/tasks': () => [200, { tasks: homeTasks }],
    },
    '/overview',
  );
  // The Overview's old address leads to Home.
  await expect(page).toHaveURL(new URL('/', url).href);
  const panel = page.getByRole('main');
  await expect(panel.getByRole('heading', { level: 2 }).first()).toHaveText('2 problems, 2 items wait for you.');
  const attention = panel.getByRole('list').first().getByRole('listitem');
  await expect(attention).toHaveText([
    // Each card's marks keep their slots, the hidden ones as well.
    "Watcher poll overdueThe watcher's last poll ended 12 minutes ago, more than the 10 minutes of app.stalePollMinutes.Poll nowMark seenNewDismissRestore",
    'Setup check failedThe check disk did not pass.DetailsMark seenNewDismissRestore',
  ]);
  await expect(panel.getByRole('link', { name: 'Ready to merge 1' })).toHaveAttribute('href', '/inbox?group=merge');
  await expect(panel.getByRole('link', { name: 'Pull requests needing you 1' })).toHaveAttribute('href', /owner$/);
  await expect(panel).toContainText('4242');
  await expect(panel).toContainText('Running since4 days ago');
  await expectHomeTiles(panel);
  await expect(panel.locator('time[datetime="2026-11-19T05:30:00.000Z"]')).toContainText('40 minutes ago');
  await expect(panel).toContainText('signal SIGTERM after 9.5 h, 2 workers alive');
  await expect(panel.locator('time[datetime="2026-11-19T05:58:00.000Z"]')).toContainText('12 minutes ago');
  await expect(panel.getByRole('listitem').filter({ hasText: 'cedarloom overview --json' })).toHaveCount(1);
  await expect(panel.locator('#overview-pulls').getByRole('link', { name: 'acme/app#20' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/20',
  );
  await expect(panel).toContainText('not picked: blocked by acme/app#12');
  await inBothSchemes(page, 'home');
  await expectProblemCards(attention);
  await page.clock.runFor(60_000);
  await expect.poll(() => asked).toBe(2);
  // While the second answer is open, the first stays and no loader shows.
  await expect(panel).toContainText('4242');
  await expect(page.getByRole('status')).toHaveCount(0);
  again.resolve();
  await expect(panel).not.toContainText('4242');
  await expect(attention.first()).toHaveText(WATCHER_STOPPED_TEXT);
});

// Claude well under its lines, Codex at its 5-hour line.
const limitedUsage = {
  agents: [
    ...usage.agents,
    {
      agent: 'codex',
      readAt: '2026-11-19T06:05:00.000Z',
      accounts: [
        {
          account: 1,
          fiveHour: { pct: 97, resetsAt: '2026-11-19T07:30:00.000Z' },
          sevenDay: { pct: 50, resetsAt: '2026-11-22T06:00:00.000Z' },
          lines: { fiveHour: 95, weekly: 95 },
        },
      ],
    },
  ],
  past: [],
};

test.describe('the usage chip in UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('the top bar has one usage chip for every agent, whose card meters each account', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
    await changesWith(page, { ...machine, ...dashboards, 'GET /api/usage': () => [200, limitedUsage] }, '/');
    const bar = page.getByRole('region', { name: 'Status' });
    // The chip names the most constrained agent; its card meters each account of Claude, its section after Codex's.
    const usageChip = bar.getByRole('link', { name: /^Codex limited until 7:30 AM/ });
    await expect(usageChip).toHaveAttribute('href', '/cost?tab=usage');
    await expect(usageChip).toHaveAttribute('data-tone', 'bad');
    await usageChip.focus();
    const card = page.getByRole('tooltip');
    await expect(card.getByRole('meter', { name: 'claude account 1: 5-hour use' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    await expect(card.getByRole('meter', { name: 'claude account 1: 7-day use' })).toHaveAttribute(
      'aria-valuenow',
      '60',
    );
    await expect(card).toContainText(/Claude OK.*Codex limited until 7:30 AM/);
    await accessibleInBoth(page);
  });
});

test.describe('in UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('the top bar shows the watcher and what waits for you on every view', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
    await changesWith(
      page,
      {
        ...machine,
        ...dashboards,
        'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused: false }], findings: [] }],
        'GET /api/usage': () => [200, limitedUsage],
      },
      '/',
    );
    const bar = page.getByRole('region', { name: 'Status' });
    // The failed disk check of the doctor's read turns the watcher amber; the card names it with its reason.
    const watcher = bar.locator('a[href="/#overview-watcher"]');
    await expect(watcher).toHaveAttribute('data-tone', 'warn');
    await expect(watcher).toContainText('disk');
    await expect(page.locator('#overview-watcher')).toContainText(/disk.*12 GiB.*20 GiB/);
    const bell = bar.getByRole('button', { name: /^5 / });
    await expect(bell).toHaveText('5');
    await expect(page.getByRole('link', { name: 'Inbox 5' })).toBeVisible();
    await accessibleInBoth(page);
    await page.getByRole('link', { name: 'Settings' }).click();
    // Without motion the drawer opens at once, so axe measures settled colors instead of a mid-fade frame.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // The bell opens the Inbox at a glance on any view, passes axe while open, and focuses main when navigating.
    await bell.click();
    const glance = page.getByRole('dialog', { name: 'Inbox' });
    await expect(glance.getByRole('link', { name: 'Ready to merge 1' })).toBeVisible();
    await accessibleInBoth(page);
    await glance.getByRole('link', { name: 'Open inbox' }).click();
    await expect(page).toHaveURL(new URL('/inbox', url).href);
    await expect(glance).toBeHidden();
    await expect(page.getByRole('main')).toBeFocused();
    // Opening the drawer on /inbox and clicking Open inbox still closes it.
    await bell.click();
    await expect(glance).toBeVisible();
    await glance.getByRole('link', { name: 'Open inbox' }).click();
    await expect(glance).toBeHidden();
    await watcher.click();
    await expect(page).toHaveURL(new URL('/#overview-watcher', url).href);
  });
});

// Six issues that need the owner in one repository, the first a plan.
const manySteps = {
  steps: [
    {
      kind: 'owner-issue',
      target: 'acme/app#1',
      reason: 'labeled needs-owner: Plan: split the catalog',
      page: 'https://github.com/acme/app/issues/1',
    },
    ...[2, 3, 4, 5, 6].map((n) => ({
      kind: 'owner-issue',
      target: `acme/app#${String(n)}`,
      reason: `labeled needs-owner: Issue ${String(n)}`,
      page: `https://github.com/acme/app/issues/${String(n)}`,
    })),
  ],
  findings: [],
};

test('the inbox keeps the proposals link hidden while none wait, and shows it when they cannot be read', async ({
  page,
}) => {
  let refused = false;
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom proposals list --json', exitCode: 1, message: 'x' },
  };
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/proposals': () => (refused ? [502, failed] : [200, { proposals: [] }]),
    },
    '/inbox',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('navigation', { name: 'Groups' })).toBeVisible();
  await expect(panel.getByText('0 proposals waiting')).toHaveCount(1);
  await expect(panel.getByText('0 proposals waiting')).toBeHidden();
  refused = true;
  await page.reload();
  await expect(panel.getByRole('link', { name: 'Proposals could not be read' })).toHaveAttribute(
    'href',
    '/kaizen?tab=proposals',
  );
});

test('the inbox lists each group by owner and repository with counts as filters, and j and k move along its rows', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/todo': () => [200, manySteps] }, '/inbox');
  const panel = page.getByRole('main');
  const groups = panel.getByRole('navigation', { name: 'Groups' }).getByRole('link');
  await expect(groups).toHaveText([
    'Everything 8',
    'Problems 2',
    'Issues needing you 6',
    'Log warnings and errors',
    'Dismissed 0',
  ]);
  await expect(groups.first()).toHaveAttribute('aria-current', 'page');
  const repos = panel.getByRole('navigation', { name: 'Repositories' });
  await expect(repos.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute('href', 'https://github.com/acme');
  await expect(repos.getByRole('link', { name: 'app 6' })).toHaveAttribute('href', 'https://github.com/acme/app');
  await repos.getByRole('button', { name: 'acme 6' }).click();
  await expect(repos.getByRole('link', { name: 'app 6' })).toHaveCount(0);
  await repos.getByRole('button', { name: 'acme 6' }).click();
  await expect(repos.getByRole('link', { name: 'app 6' })).toBeVisible();
  await groups.nth(2).click();
  await expect(page).toHaveURL(new URL('/inbox?group=owner-issue', url).href);
  const table = panel.getByRole('table');
  await expect(table.locator('tbody tr')).toHaveText([
    'acme 6acme on GitHub',
    'app6',
    'Plan: split the catalogapp#1–nonePlanOpen on GitHubMark seenNewDismissRestore',
    'Issue 2app#2–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 3app#3–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 4app#4–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 5app#5–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 6app#6–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
  ]);
  await expect(table.getByRole('link', { name: 'app', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await expect(table.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute('href', 'https://github.com/acme');
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(table.locator('[data-inbox-row]').nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(table.locator('[data-inbox-row]').first()).toBeFocused();
  await accessibleInBoth(page);
  // The owner's header folds its rows.
  await table.getByRole('button', { name: 'acme 6' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
});

test('the inbox table fits a 1280 px window with every column in view and no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/todo': () => [200, manySteps] }, '/inbox');
  const table = page.getByRole('main').getByRole('table');
  await expect(table.locator('[data-inbox-row]').first()).toBeVisible();
  const { scrolls, past } = await table.evaluate((el) => {
    const box = el.closest('.mantine-ScrollArea-viewport') ?? el;
    return { scrolls: box.scrollWidth > box.clientWidth, past: el.getBoundingClientRect().right - window.innerWidth };
  });
  // The age and state keep what they show whole inside their columns.
  const cut = await table
    .locator('td:nth-child(4), td:nth-child(5)')
    .evaluateAll((cells) =>
      cells.filter((cell) => cell.scrollWidth > cell.clientWidth).map((cell) => cell.textContent),
    );
  expect(cut).toEqual([]);
  expect(scrolls).toBe(false);
  expect(past).toBeLessThanOrEqual(0);
});

// The owner's marks as `cedarloom attention` keeps them: GET lists them, POST marks entries seen or resolved or restores
// them, each at the test's clock; `sent` keeps each POST's body.
const marksStore = (markedAt: string): { answers: Answers; sent: unknown[] } => {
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

// The dashboards at `path` on the machine's clock, with `answers` and the marks store, which it returns.
const dashboardsMarked = async (page: Page, answers: Answers, path: string): Promise<ReturnType<typeof marksStore>> => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const store = marksStore('2026-11-19T06:10:00.000Z');
  await changesWith(page, { ...machine, ...dashboards, ...store.answers, ...answers }, path);
  return store;
};

test('attention: Mark seen keeps a card in its slot and takes it off Home and the bell, the Inbox dismisses it, and Dismissed restores it', async ({
  page,
}) => {
  const store = await dashboardsMarked(page, { 'GET /api/overview': () => [200, endedOverview] }, '/');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('heading', { level: 2 }).first()).toHaveText('2 problems, 2 items wait for you.');
  const bell = page.locator('.top-bell');
  await expect(bell).toHaveAccessibleName(/^4 items/);
  const card = panel.getByRole('listitem').filter({ hasText: 'Setup check failed' });
  const chips = panel.getByRole('link', { name: 'Ready to merge 1' });
  const [cardBefore, chipsBefore] = [await boxOf(card), await boxOf(chips)];
  await card.getByRole('button', { name: 'Mark seen' }).click();
  await expect(card.getByRole('button', { name: 'Restore' })).toBeVisible();
  await expect(card).toContainText('Seen');
  expect(store.sent).toEqual([{ action: 'seen', ids: ['check-failed:disk'] }]);
  // Marked, the card keeps its slot and nothing below it moves.
  expect([await boxOf(card), await boxOf(chips)]).toEqual([cardBefore, chipsBefore]);
  await expect(panel.getByRole('heading', { level: 2 }).first()).toHaveText('1 problem, 2 items wait for you.');
  await expect(bell).toHaveAccessibleName(/^3 items/);
  await page.reload();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Watcher poll overdue' })).toBeVisible();
  await expect(card).toHaveCount(0);
  // The Inbox still lists the seen problem, which Dismiss takes off its list once it opens again.
  await page.goto(new URL('/inbox?group=problems', url).href);
  await expect(card).toContainText('Seen');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card).toContainText('Dismissed');
  const groups = panel.getByRole('navigation', { name: 'Groups' });
  await expect(groups.getByRole('link', { name: 'Dismissed 1' })).toBeVisible();
  await groups.getByRole('link', { name: 'Dismissed 1' }).click();
  await expect(card).toContainText('Dismissed');
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card.getByRole('button', { name: 'Mark seen' })).toBeVisible();
  expect(store.sent.slice(1)).toEqual([
    { action: 'resolve', ids: ['check-failed:disk'] },
    { action: 'restore', ids: ['check-failed:disk'] },
  ]);
  await accessibleInBoth(page);
});

test('attention: the Inbox marks every new item seen and dismisses the picked ones, its bulk line kept while nothing is picked', async ({
  page,
}) => {
  const store = await dashboardsMarked(page, { 'GET /api/todo': () => [200, manySteps] }, '/inbox?group=owner-issue');
  const panel = page.getByRole('main');
  const dismiss = panel.getByRole('button', { name: 'Dismiss selected (0)' });
  await expect(dismiss).toBeDisabled();
  const table = panel.getByRole('table');
  const tableBefore = await boxOf(table);
  const pick = (title: string) => table.getByRole('row').filter({ hasText: title }).getByRole('checkbox');
  await pick('Issue 2').check();
  await pick('Issue 3').check();
  await panel.getByRole('button', { name: 'Dismiss selected (2)' }).click();
  await expect(dismiss).toBeDisabled();
  await panel.getByRole('button', { name: 'Mark all seen' }).click();
  await expect(panel.getByRole('button', { name: 'Mark all seen' })).toBeDisabled();
  expect(store.sent).toEqual([
    { action: 'resolve', ids: ['owner-step:owner-issue%20acme/app#2', 'owner-step:owner-issue%20acme/app#3'] },
    {
      action: 'seen',
      ids: [1, 4, 5, 6].map((n) => `owner-step:owner-issue%20acme/app#${String(n)}`),
    },
  ]);
  // The dismissed rows keep their slots until the Inbox opens again.
  expect(await boxOf(table)).toEqual(tableBefore);
  await expect(
    panel.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Dismissed 2' }),
  ).toBeVisible();
});

test('attention: Choices made for you approves a choice, keeps it in its slot, and Show resolved lists it with Restore', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-14T15:10:00.000Z') });
  const store = marksStore('2026-12-14T15:10:00.000Z');
  await changesWith(
    page,
    { ...store.answers, 'GET /api/choices': () => [200, { choices: choicesMade }] },
    '/kaizen?tab=choices',
  );
  const panel = page.getByRole('main');
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByRole('button', { name: 'Approve' }).click();
  await expect(rows.nth(1)).toContainText('Approved');
  await expect(rows).toHaveCount(3);
  const toggle = panel.getByRole('checkbox', { name: 'Show resolved (1)' });
  await page.reload();
  await expect(rows).toHaveCount(2);
  await toggle.check();
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByRole('button', { name: 'Restore' }).click();
  await expect(panel.getByRole('checkbox', { name: 'Show resolved (0)' })).toBeChecked();
  expect(store.sent).toEqual([
    { action: 'resolve', ids: [expect.stringMatching(/^choice:acme\/site#7@/)] },
    { action: 'restore', ids: [expect.stringMatching(/^choice:acme\/site#7@/)] },
  ]);
});

const compatOk = { status: 'ok', version: '0.15.0', app: '0.15.0' };

const checkPinnedSidebar = async (page: Page, width: number, height: number): Promise<void> => {
  await page.setViewportSize({ width, height });
  const brand = page.locator('.brand');
  const footer = page.locator('.side-footer');
  const brandBefore = await boxOf(brand);
  const footerBox = await boxOf(footer);
  const bugBox = await boxOf(footer.getByRole('link', { name: 'Report a bug' }));
  const themeBox = await boxOf(footer.getByRole('button', { name: /theme$/ }));
  expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(height);
  expect(themeBox.y + themeBox.height).toBeLessThanOrEqual(height);
  expect(Math.abs(bugBox.height - themeBox.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(bugBox.width - themeBox.width)).toBeLessThanOrEqual(1);
  const overflows = await page.locator('.side-scroll').evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(overflows).toBe(true);
  await viewLink(page, 'Settings').scrollIntoViewIfNeeded();
  const settingsBox = await boxOf(viewLink(page, 'Settings'));
  expect(settingsBox.y + settingsBox.height).toBeLessThanOrEqual(footerBox.y + 1);
  expect((await boxOf(brand)).y).toBe(brandBefore.y);
  expect((await boxOf(footer)).y).toBe(footerBox.y);
};

// Keeps the address window.open gets on the page's body, opening nothing.
const stubOpen = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    window.open = (href) => {
      document.body.dataset['opened'] = String(href);
      return null;
    };
  });
};

// The palette's groups, its search by > and by the letters of each word, a pick under Suggested and a shortcut hint.
const checkPalette = async (page: Page, bugHref: string): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const listBefore = await boxOf(palette.locator('.palette-list'));
  const list = palette.getByRole('listbox', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search views, actions, pull requests and settings' });
  await expect(search).toBeFocused();
  // Without a query each group shows its first four entries and a row for the rest.
  const viewGroup = list.getByRole('group', { name: 'View' });
  await expect(viewGroup.getByRole('option')).toHaveCount(5);
  await viewGroup.getByRole('option', { name: /Show all \(16\)/ }).click();
  await expect(viewGroup.getByRole('option')).toHaveCount(16);
  await search.fill('> bug');
  expect((await boxOf(palette.locator('.palette-list'))).height).toBe(listBefore.height);
  await expect(list.getByRole('option')).toHaveCount(1);
  await accessibleInBoth(page);
  await stubOpen(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-opened', bugHref);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  // The letters of each word in order find a view; the pick shows under Suggested next time.
  await search.fill('brd');
  await expect(list.getByRole('option').first()).toHaveAccessibleName(/^Board/);
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page).toHaveURL(new URL('/board', url).href);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  // What needs the owner comes first, then the recent picks.
  await expect(list.getByRole('group', { name: 'Suggested' }).getByRole('option')).toHaveText([
    /Inbox$/,
    /Inbox$/,
    /Inbox$/,
    /^Board/,
    /^Report a bug/,
  ]);
  await expect(list.getByRole('option', { name: /(Dark|Light) theme/ })).toHaveAttribute('aria-keyshortcuts', 't');
};

test('the sidebar footer stays pinned at short heights and exposes the GitHub link, version notes and privacy-safe bug reports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/cli/compat': () => [200, compatOk] }, '/');
  expect((await page.getByRole('heading', { name: 'Factory' }).boundingBox())?.y).toBeLessThan(900);
  const links = page.getByRole('navigation', { name: 'GitHub' });
  await expect(links.getByRole('link')).toHaveText(['GitHub', "What's new", 'Report a bug']);
  await expect(links.getByRole('link', { name: 'GitHub', exact: true })).toBeVisible();
  await expect(links).toContainText('v0.15.0');
  await expect(links.getByRole('link', { name: "What's new" })).toHaveAttribute('href', /\/tag\/v0\.15\.0$/);
  const bugHref = (await links.getByRole('link', { name: 'Report a bug' }).getAttribute('href')) ?? '';
  const bugBody = new URL(bugHref).searchParams.get('environment') ?? '';
  expect(bugBody).toMatch(/- App: 0\.15\.0[\s\S]*- CedarLoom: 0\.15\.0[\s\S]*- OS:[\s\S]*- Watcher: paused/);
  expect(bugBody).not.toContain('acme');
  await checkPinnedSidebar(page, 780, 700);
  await checkPinnedSidebar(page, 1280, 600);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await accessibleInBoth(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await checkPalette(page, bugHref);
});

test('Home drawer, factory map and board matrix group repositories by collapsible owner headers with GitHub links', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await changesWith(page, { ...machine, ...dashboards }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  await expect(factory.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme',
  );
  await expect(factory.getByRole('link', { name: 'acme/app on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await page.locator('.top-bell').click();
  const drawer = page.getByRole('dialog', { name: 'Inbox' });
  const drawerRepos = drawer.getByRole('navigation', { name: 'Repositories' });
  await expect(drawerRepos.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme',
  );
  await expect(drawerRepos.getByRole('link', { name: 'docs 1' })).toHaveAttribute(
    'href',
    'https://github.com/acme/docs',
  );
  await drawerRepos.getByRole('button', { name: 'acme 2' }).click();
  await expect(drawerRepos.getByRole('link', { name: 'docs 1' })).toHaveCount(0);
  await drawerRepos.getByRole('button', { name: 'acme 2' }).click();
  await expect(drawerRepos.getByRole('link', { name: 'docs 1' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(new URL('/inbox?repo=acme/site&group=merge', url).href);
  await expect(
    page.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Ready to merge 1' }),
  ).toHaveAttribute('aria-current', 'page');
  await page.goto(new URL('/board', url).href);
  const table = page.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute('href', 'https://github.com/acme');
  await expect(table.getByRole('link', { name: 'app', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await table.getByRole('button', { name: /^acme \d+$/ }).click();
  await expect(table.getByRole('link', { name: 'app', exact: true })).toHaveCount(0);
  await accessibleInBoth(page);
  await table.getByRole('button', { name: /^acme \d+$/ }).click();
  await expect(table.getByRole('link', { name: 'app', exact: true })).toBeVisible();
});

// The path of each POST the page sends from now on, but the session's own.
const postedPaths = (page: Page): string[] => {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/session'))
      paths.push(new URL(request.url()).pathname);
  });
  return paths;
};

test('fix buttons run CLI fixes, open GitHub for owner steps, guide hooks warnings and omit unfixable rows', async ({
  page,
}) => {
  const checksWithFixes = {
    checks: [
      { id: 'plugin', status: 'warn', text: 'cedarloom 0.40.0; 0.41.0 available' },
      {
        id: 'hooks:codex',
        status: 'fail',
        text: 'codex hooks: hooks false: trust the CedarLoom hooks in Codex: /hooks',
      },
      { id: 'ruleset:acme/docs', status: 'fail', text: 'acme/docs: no ruleset' },
      { id: 'disk', status: 'fail', text: 'free disk 12 GiB' },
    ],
  };
  await changesWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': () => [200, checksWithFixes],
      'POST /api/cli/update': () => [200, { output: 'updated cedarloom\n', restart: null }],
    },
    '/health',
  );
  const sent = postedPaths(page);
  const panel = page.getByRole('main');
  const problems = panel.getByRole('table').first();
  await problems
    .getByRole('row', { name: /^plugin/ })
    .getByRole('button', { name: 'Update CedarLoom' })
    .click();
  await expect(problems.getByText('updated cedarloom')).toBeVisible();
  expect(sent).toEqual(['/api/cli/update']);
  const rulesetRow = problems.getByRole('row', { name: /^ruleset:acme\/docs/ });
  await expect(rulesetRow.getByRole('link', { name: 'Open rulesets' })).toHaveAttribute(
    'href',
    'https://github.com/acme/docs/settings/rules',
  );
  const hooksRow = problems.getByRole('row', { name: /^hooks:codex/ });
  await hooksRow.getByRole('button', { name: 'How to fix' }).click();
  await expect(hooksRow.locator('pre')).toContainText('/hooks');
  const diskRow = problems.getByRole('row', { name: /^disk/ });
  await expect(diskRow.getByRole('button')).toHaveCount(0);
  await expect(diskRow.getByRole('link')).toHaveCount(0);
  expect(sent).toHaveLength(1);
  await accessible(page);
});

test('the home factory map filters tasks, fades other repositories and opens task details from a square', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: homeTasks }] }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  await expect(factory).toContainText('6 tasks across 2 repositories');
  const square = factory.getByRole('button', { name: /acme\/app#20, In review/ });
  await square.focus();
  await expect(factory.locator('.factory-card')).toContainText('acme/app#20');
  await expect(factory.locator('.factory-card')).toContainText('Add the export');
  await expect(factory.locator('.factory-card')).toContainText('In review');
  // Focusing an acme/app square fades squares of other repositories (acme/site).
  await expect(factory.getByRole('button', { name: /acme\/site#7/ })).toHaveAttribute('data-dim', 'true');
  await factory.getByRole('button', { name: 'Working', exact: true }).click();
  await expect(factory.getByRole('button', { name: /acme\/app#14/ })).toHaveAttribute('data-dim', 'true');
  await factory.getByRole('button', { name: 'All', exact: true }).click();
  await factory.locator('.factory-chip', { hasText: 'site' }).click();
  await expect(factory.locator('.factory-card')).toContainText('Showing acme/site.');
  await accessibleInBoth(page);
});

test('hover, focus and filter clicks keep the factory map and board matrix controls in place', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: homeTasks }] }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  const card = factory.locator('.factory-card');
  await expect(card).toContainText('All repositories.');
  const factoryBefore = await boxOf(factory);
  const workingBtn = factory.getByRole('button', { name: 'Working', exact: true });
  const stuckBtn = factory.getByRole('button', { name: 'Stuck', exact: true });
  const siteChip = factory.locator('.factory-chip', { hasText: 'site' });
  const [workingBefore, stuckBefore, siteChipBefore] = await Promise.all([
    boxOf(workingBtn),
    boxOf(stuckBtn),
    boxOf(siteChip),
  ]);
  const square = factory.getByRole('button', { name: /acme\/app#20, In review/ });
  await square.hover();
  await expect(card).toContainText('Add the export');
  expect((await boxOf(factory)).height).toBe(factoryBefore.height);
  const [cardBox, ghBox] = await Promise.all([boxOf(card), boxOf(card.getByRole('link', { name: 'GitHub' }))]);
  expect(ghBox.y + ghBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height);
  await square.focus();
  expect((await boxOf(factory)).height).toBe(factoryBefore.height);
  await workingBtn.click();
  expect((await boxOf(workingBtn)).width).toBe(workingBefore.width);
  expect((await boxOf(stuckBtn)).x).toBe(stuckBefore.x);
  await factory.locator('.factory-chip', { hasText: 'app' }).click();
  expect((await boxOf(siteChip)).x).toBe(siteChipBefore.x);
  await page.goto(new URL('/board', url).href);
  await expect(page.getByRole('table', { name: 'Tasks by repository and state' })).toBeVisible();
  const boardStuck = page.getByRole('button', { name: 'Stuck', exact: true });
  const boardStuckBefore = await boxOf(boardStuck);
  await page.getByRole('button', { name: /Needs you/ }).click();
  expect((await boxOf(boardStuck)).x).toBe(boardStuckBefore.x);
});

test('the work board shows the repository by state matrix, squares, side panel, worker slots and owner steps', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // The start order as the watcher's poll left it: each start that did not start yet holds with its reason.
  const held = {
    ...queue,
    starts: queue.starts.map((started) => ({ ...started, held: started.held ?? 'held: no room under the worker cap' })),
  };
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/queue': () => [200, held] }, '/board');
  const panel = page.getByRole('main');
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('columnheader')).toHaveText([
    'Repository',
    'Ready',
    'Working',
    'Review',
    'Waiting on you',
    'Done, 24 h',
  ]);
  await expect(panel).toContainText('Workers 1 of an automatic cap');
  await expect(panel).toContainText('Next start: acme/app#14 Sort the list');
  await inBothSchemes(page, 'board');
  await table.getByRole('button', { name: /acme\/app, Ready: 2/ }).click();
  const detail = panel.getByRole('complementary');
  await expect(detail).toContainText('app · Ready');
  await expect(detail).toContainText('Unblocks 2 issues');
  await expect(detail.getByRole('link', { name: 'Blocked by #12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/12',
  );
  await table.getByRole('button', { name: /acme\/app, Working: 2/ }).click();
  await expect(detail).toContainText('Fix the import');
  await expect(detail.locator('a[href="https://github.com/acme/app/issues/13"]').first()).toBeVisible();
  await panel.getByRole('link', { name: '2 owner steps' }).click();
  await expect(page).toHaveURL(new URL('/board?tab=steps', url).href);
});

test('the work board shows its matrix before the owner steps arrive', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const todo = Promise.withResolvers<void>();
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/todo': async () => todo.promise.then(() => [200, { ...ownerSteps, findings: [] }]),
    },
    '/board',
  );
  const panel = page.getByRole('main');
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('columnheader')).toHaveCount(6);
  await expect(panel.getByRole('link', { name: /owner step/ })).toHaveCount(0);
  todo.resolve();
  await expect(panel.getByRole('link', { name: '2 owner steps' })).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveCount(6);
});

test('the work board keeps its matrix when the owner steps fail to load', async ({ page }) => {
  const todo = Promise.withResolvers<void>();
  await changesWith(
    page,
    { ...machine, ...dashboards, 'GET /api/todo': async () => todo.promise.then(() => [503, {}]) },
    '/board',
  );
  const panel = page.getByRole('main');
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('columnheader')).toHaveCount(6);
  todo.resolve();
  await expect(panel.getByRole('alert')).toHaveCount(1);
  await expect(table.getByRole('columnheader')).toHaveCount(6);
});

test('Owner steps after Board answers from the cache while it asks again in the background', async ({ page }) => {
  let asked = 0;
  // After the first answer, the owner steps never arrive.
  const held = new Promise<Reply>(() => undefined);
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/todo': () => (asked++ === 0 ? [200, { ...ownerSteps, findings: [] }] : held),
    },
    '/board',
  );
  const panel = page.getByRole('main');
  await panel.getByRole('link', { name: '2 owner steps' }).click();
  await expect(page).toHaveURL(new URL('/board?tab=steps', url).href);
  await expect(panel.getByText('gh pr merge 12')).toBeVisible();
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect.poll(() => asked).toBe(2);
});

const said = 'acme/app#12: usage cap of tokens 3000000, 1200000 used by job coordinator-acme-app-12 at the last poll\n';

// The work board with a running job at 1.2M of its 2M tokens and a capped pull request, whose cedarloom cap answers
// `answers` in turn; `sent` collects the bodies of the requests the page posts.
const capBoard = async (page: Page, answers: [number, unknown][]) => {
  const sent: unknown[] = [];
  const capped = {
    ...overview,
    inProgress: overview.inProgress.map((job) => ({
      ...job,
      metrics: { tokens: { used: 1_200_000, cap: 2_000_000 } },
    })),
    pullRequests: overview.pullRequests.map((pull) => ({ ...pull, capped: true })),
  };
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => [200, capped],
      'POST /api/watcher/cap': () => answers.shift() ?? [500, {}],
    },
    '/board',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return { panel: page.getByRole('main'), sent };
};

test("the work board shows each running job's tokens against its cap, and a job cap change asks before it lifts one", async ({
  page,
}) => {
  const refused = {
    code: 'command.failed',
    params: { command: 'cedarloom cap acme/app#12 unlimited', exitCode: 1, message: 'acme/app#12: no running job' },
  };
  const { panel, sent } = await capBoard(page, [
    [200, { output: said }],
    [502, refused],
    [200, { output: 'acme/app#20: usage cap of tokens 4000000\n' }],
  ]);
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await table.getByRole('button', { name: /acme\/app, Working: 2/ }).click();
  const detail = panel.getByRole('complementary');
  const meter = detail.getByRole('meter', { name: 'Tokens of acme/app #12 #13 against its cap' });
  await expect(meter).toHaveAttribute('aria-valuetext', 'Tokens 1.2M of 2M');
  const job = detail.getByRole('listitem').filter({ has: page.getByRole('meter') });
  await job.getByRole('button', { name: 'Change cap of acme/app#12' }).click();
  await job.getByLabel('Tokens cap').fill('3000000');
  await job.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(job.getByText(said.trim())).toBeVisible();
  await job.getByRole('button', { name: 'Lift', exact: true }).click();
  const question = job.getByRole('group', { name: /^Lift the cap of acme\/app#12\?/ });
  await expect(question.getByText(/^Lift the cap of acme\/app#12\?/)).toBeFocused();
  // Return to the top so the sticky top bar does not straddle an upper matrix row during the axe target-size check.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  await question.getByRole('button', { name: 'Keep the cap' }).click();
  await expect(question).toHaveCount(0);
  await expect(job.getByRole('button', { name: 'Lift', exact: true })).toBeFocused();
  await job.getByRole('button', { name: 'Lift', exact: true }).click();
  await question.getByRole('button', { name: 'Lift the cap' }).click();
  await expect(job.getByRole('alert')).toHaveText(
    'cedarloom cap acme/app#12 unlimited stopped with exit code 1: acme/app#12: no running job',
  );
  await expect(job.getByRole('alert')).toBeFocused();
  await table.getByRole('button', { name: /acme\/app, Waiting on you: 1/ }).click();
  const pull = detail.getByRole('listitem').filter({ hasText: 'Approve more usage' });
  await pull.getByRole('button', { name: 'Approve more usage for acme/app#20' }).click();
  await pull.getByRole('button', { name: 'Double' }).click();
  await expect(pull.getByText('acme/app#20: usage cap of tokens 4000000')).toBeVisible();
  expect(sent).toEqual([
    { task: 'acme/app#12', value: 3_000_000 },
    { task: 'acme/app#12', value: 'unlimited' },
    { task: 'acme/app#20', value: 'x2' },
  ]);
});

test('the repository filter narrows each view, stays in the address from view to view and clears at once', async ({
  page,
}) => {
  await changesWith(page, { ...machine, ...dashboards }, '/');
  const panel = page.getByRole('main');
  // The organization with its repositories, each with its items on the view.
  await expect(filterButton(page)).toHaveText('All repositories');
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme 5 items, all its repositories', 'acme/app 4 items', 'acme/site 1 item']);
  await accessible(page);
  await page
    .getByRole('option')
    .filter({ hasText: /^acme\/site 1 item/ })
    .click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme/site');
  await expect(page).toHaveURL(/[?&]repo=acme(%2F|\/)site$/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 5 items.');
  await expect(panel.getByRole('link', { name: /^In progress/ })).toContainText('progress0');
  await accessible(page);
  await viewLink(page, 'Board').click();
  await panel.getByRole('tab', { name: 'Queue' }).click();
  await expect(page).toHaveURL(/\/board\?(?=.*\btab=queue\b)(?=.*\brepo=acme(%2F|\/)site\b)/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 4 items.');
  await expect(panel.getByRole('button', { name: 'To top: acme/site#3' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'To top: acme/app#14' })).toHaveCount(0);
  // The last choice is the default of a page opened without one.
  await page.goto(new URL('/board?tab=steps', url).href);
  await expect(page).toHaveURL(/\/board\?(?=.*\btab=steps\b)(?=.*\brepo=acme(%2F|\/)site\b)/);
  await expect(page.getByText('gh pr merge 12')).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' })).toHaveCount(0);
  // A shared address may name a repository the data lacks: it stays to remove, and the view says nothing matches.
  await page.goto(new URL('/overview?repo=acme/gone', url).href);
  await expect(page).toHaveURL(/\/\?repo=acme(%2F|\/)gone$/);
  await expect(panel).toContainText('Nothing on this view matches the filter.');
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme 5 items, all its repositories', 'acme/app 4 items', 'acme/gone 0 items', 'acme/site 1 item']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(filterButton(page)).toBeFocused();
  await panel.getByRole('button', { name: 'Clear filter' }).click();
  await expect(page).toHaveURL(new URL('/', url).href);
  await expect(panel.getByRole('link', { name: /^In progress/ })).toContainText('progress1');
  await page.reload();
  await expect(page).toHaveURL(new URL('/', url).href);
});

test('the filter panel opens on its search, picks by keyboard and gives the focus back to its button', async ({
  page,
}) => {
  await changesWith(page, { ...machine, ...dashboards }, '/');
  await filterButton(page).click();
  await expect(page.getByLabel('Search repositories')).toBeFocused();
  // The search narrows the list, the arrows move to an option and Enter picks it.
  await page.keyboard.type('site');
  await expect.poll(() => filterOptions(page)).toEqual(['acme 5 items, all its repositories', 'acme/site 1 item']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const site = page.getByRole('option').filter({ hasText: /^acme\/site 1 item/ });
  await expect(site).toHaveAttribute('aria-selected', 'true');
  // Esc drops the pick; Apply keeps it.
  await page.keyboard.press('Escape');
  await expect(filterButton(page)).toBeFocused();
  await expect(filterButton(page)).toHaveText('All repositories');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Search repositories')).toBeFocused();
  await page.keyboard.type('site');
  await expect.poll(() => filterOptions(page)).toHaveLength(2);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme/site');
  await expect(filterButton(page)).toBeFocused();
});

test('the filter on Home offers and keeps the repositories of the tasks its tiles count', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const failed = { ...endedTask('failed', '2026-11-17T06:00:00.000Z'), repo: 'beta/api' };
  await changesWith(
    page,
    { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: [...homeTasks, failed] }] },
    '/?repo=beta/api',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('Filtered to beta/api: the counts and lists cover 1 of 9 items.');
  await expect(panel.getByRole('link', { name: /^Failed tasks in 7 days/ })).toContainText('days1');
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual([
      'acme 8 items, all its repositories',
      'acme/app 7 items',
      'acme/site 1 item',
      'beta 1 item, all its repositories',
      'beta/api 1 item',
    ]);
  // Select only: one repository in place of the chosen set, then an organization picked whole.
  const site = page.getByRole('option').filter({ hasText: /^acme\/site 1 item/ });
  await site.hover();
  await site.getByText('Only').click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme/site');
  await filterButton(page).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page
    .getByRole('option')
    .filter({ hasText: /^acme 8 items/ })
    .click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme (2)');
  await expect(page).toHaveURL(/[?&]org=acme$/);
});

test('the watched repositories from the server memory, older than five minutes, are read again on the next focus', async ({
  page,
}) => {
  let repo = 'zeta/watched';
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/watcher/repos': () => [200, { repos: [{ repo, paused: false }], findings: [] }, { age: '400' }],
    },
    '/',
  );
  const options = page.getByRole('listbox').getByRole('option');
  // The filter offers the list once the page took the answer in, with the age of its read.
  await filterButton(page).click();
  await expect(options.filter({ hasText: /^zeta\/watched/ })).toBeVisible();
  await page.keyboard.press('Escape');
  repo = 'zeta/renewed';
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await filterButton(page).click();
  await expect(options.filter({ hasText: /^zeta\/renewed/ })).toBeVisible();
  await expect(options.filter({ hasText: /^zeta\/watched/ })).toHaveCount(0);
});

test('the filter keeps the watched repositories when a view switches while its reads are held back', async ({
  page,
}) => {
  const held = new Promise<[number, unknown]>(() => undefined);
  const watched = ['acme/app', 'acme/site', 'beta/api'].map((repo) => ({ repo, paused: false }));
  await changesWith(
    page,
    {
      'GET /api/tasks': () => [200, { tasks }],
      'GET /api/watcher/repos': () => [200, { repos: watched, findings: [] }],
      'GET /api/overview': () => held,
      'GET /api/queue': () => held,
      'GET /api/todo': () => held,
    },
    '/tasks',
  );
  // The watched repositories by organization, counted by the view's items.
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual([
      'acme 5 items, all its repositories',
      'acme/app 3 items',
      'acme/site 2 items',
      'beta 0 items, all its repositories',
      'beta/api 0 items',
    ]);
  await page.keyboard.press('Escape');
  // Before Board's items arrive, the same choices without counts.
  await viewLink(page, 'Board').click();
  await expect(page.getByRole('main').getByRole('status')).toHaveCount(1);
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme, all its repositories', 'acme/app', 'acme/site', 'beta, all its repositories', 'beta/api']);
});

test('the Queue view moves local entries to the top or the bottom with the queue command', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const sent: unknown[] = [];
  const reordered = { ...queue, unreached: [] };
  await changesWith(page, { ...dashboards, 'POST /api/queue/move': () => [200, reordered] }, '/board?tab=queue');
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  const panel = page.getByRole('main');
  await expect(panel.getByRole('table')).toHaveCount(2);
  await expect(panel.getByRole('button', { name: 'To top: acme/app#20' })).toHaveCount(0);
  await inBothSchemes(page, 'queue');
  await panel.getByRole('button', { name: 'To top: acme/site#3' }).click();
  await expect(page.locator(':focus')).toContainText('acme/site#3');
  await expect(panel.getByRole('table')).toHaveCount(1);
  await panel.getByRole('button', { name: 'To bottom: acme/app#14' }).click();
  await expect(page.locator(':focus')).toContainText('acme/app#14');
  expect(sent).toEqual([
    { issue: 'acme/site#3', to: 'top' },
    { issue: 'acme/app#14', to: 'bottom' },
  ]);
});

test('the Queue view renders a sortable, filterable table with state pills', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const multi = {
    starts: [
      { ...start(20, 'Add the export', 'follow-up'), repo: 'acme/site', priority: 'low' },
      {
        ...start(14, 'Sort the list', 'queue', 'not picked: blocked by acme/app#12'),
        repo: 'acme/app',
        priority: 'high',
      },
      {
        ...start(15, 'Name the files', 'queue', 'not picked: it waits for room under the worker cap'),
        repo: 'acme/app',
      },
    ],
    unreached: [],
    findings: [],
  };
  await changesWith(page, { ...dashboards, 'GET /api/queue': () => [200, multi] }, '/board?tab=queue');
  const panel = page.getByRole('main');
  const table = panel.getByRole('table').first();
  await expect(table.getByRole('columnheader')).toHaveText([
    'Repository',
    'Issue',
    'Priority',
    'Risk',
    'State',
    'Age',
    'Model',
    'Move',
  ]);
  await table.getByRole('button', { name: 'Priority' }).click();
  await expect(table.locator('tbody tr').first()).toContainText('#14');
  await expect(table.locator('tbody tr').first()).toContainText('Blocked');
  await panel.getByLabel('Repository').selectOption('acme/site');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody tr').first()).toContainText('Started');
  await panel.getByLabel('Repository').selectOption('');
  await panel.getByLabel('State').selectOption('waiting');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody tr').first()).toContainText('#15');
  await accessibleInBoth(page);
});

test('each of Changes, Queue and Bench explains an empty view and what fills it', async ({ page }) => {
  await changesWith(page, {
    ...dashboards,
    'GET /api/changes': () => [200, { changes: [], repo: 'acme/app' }],
    'GET /api/queue': () => [200, { ...queue, starts: [] }],
    'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
  });
  const panel = page.getByRole('main');
  await expect(panel.getByRole('link', { name: /Web UI/ })).toHaveAttribute(
    'href',
    'https://cedarloom.github.io/cedarloom/app/web-ui#changes',
  );
  await accessibleInBoth(page);
  await page.goto(new URL('/board?tab=queue', url).href);
  // The empty start order sits under its heading, above the unreached entry.
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText([
    'Start order',
    'Queued, not reached by the last poll',
  ]);
  await accessibleInBoth(page);
  await page.goto(new URL('/bench', url).href);
  await expect(panel.getByText('cedarloom bench run', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Copy' })).toBeVisible();
  await accessibleInBoth(page);
});

test('the Queue view offers no move for the only entry of the local queue', async ({ page }) => {
  const one = { ...queue, starts: queue.starts.slice(0, 2), unreached: [] };
  await changesWith(page, { ...dashboards, 'GET /api/queue': () => [200, one] }, '/board?tab=queue');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('button', { name: 'To top: acme/app#14' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'To bottom: acme/app#14' })).toBeDisabled();
});

// The overview of the health view: a repository at its cap of open pull requests.
const healthOverview = {
  ...overview,
  findings: [],
  limits: [
    { name: 'host', workers: 1, open: 2, starting: 0, maxOpenPullRequests: 10 },
    { name: 'repo acme/site', workers: 1, open: 2, starting: 1, maxWorkers: 2, maxOpenPullRequests: 3 },
  ],
  actions: { days: [{ day: '2026-11-19', counts: { unclassified: 3, merge: 1 } }] },
};

// The usage of the health view: the account near its 5-hour line.
const account = usage.agents[0]?.accounts[0];
const nearUsage = {
  ...usage,
  agents: [{ ...usage.agents[0], accounts: [{ ...account, fiveHour: { ...account?.fiveHour, pct: 92 } }] }],
};

test('the health view lists the failing checks first, meters each scope against its caps, ranks the held starts and counts the actions', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const answers: Answers = {
    'GET /api/overview': () => [200, healthOverview],
    'GET /api/usage': () => [200, nearUsage],
  };
  await changesWith(page, { ...dashboards, ...answers }, '/health');
  const panel = page.getByRole('main');
  const table = (index: number) => panel.getByRole('table').nth(index);
  await expect(panel).toContainText('Running, process 4242');
  await expect(panel).toContainText('Checks2 of 3 pass1 failed, 0 warnings');
  await expect(table(0).getByRole('row')).toHaveText([/^Check/, /^disk.*free disk 12 GiB/]);
  await expect(table(1).locator('tbody tr')).toHaveText([
    'host1 of an automatic cap2 of 10',
    'repo acme/site1 of 23 of 3',
  ]);
  await expect(panel.getByRole('meter', { name: 'repo acme/site: open pull requests' })).toHaveAttribute(
    'aria-valuetext',
    '3 of 3',
  );
  await expect(panel.getByRole('meter', { name: 'repo acme/site: workers' })).toHaveAttribute('aria-valuenow', '1');
  await expect(panel).toContainText('Time down1 h');
  await expect(panel).toContainText('Restarts1');
  await expect(panel.getByRole('img', { name: /^Watcher runs of the last 7 days: / })).toHaveAttribute(
    'aria-label',
    'Watcher runs of the last 7 days: 167 h running, 1 h down, 1 restart',
  );
  const fiveHour = panel.getByRole('meter', { name: 'claude account 1: 5-hour use' });
  await expect(fiveHour).toHaveAttribute('aria-valuenow', '92');
  await expect(fiveHour).toHaveAttribute('data-near', 'true');
  await expect(panel.getByRole('meter', { name: 'claude account 1: 7-day use' })).toHaveAttribute('data-near', 'false');
  await expect(table(2).locator('tbody tr')).toHaveText([/^claude1.*Resets in 2 hours.*Resets in 3 days/]);
  await expect(panel.getByRole('img', { name: /^5-hour use, last 24 hours; claude account 1 92%$/ })).toHaveCount(1);
  await expect(table(3).locator('tbody tr')).toHaveText(['Worker cap3', 'Blocked by an issue1']);
  await expect(table(4).locator('tbody tr')).toHaveText(['2026-11-19unclassified3', '2026-11-19merge1']);
  await expect(table(5).getByRole('row')).toHaveText([/^Check/, /^disk/, /^cswap/]);
  await expect(panel.getByText('2 checks passed or gave advice')).toBeVisible();
  await expect(panel.getByRole('row', { name: /^gh/ })).toBeHidden();
  await inBothSchemes(page, 'health');
  await panel.getByText('2 checks passed or gave advice').click();
  await expect(panel.getByRole('row', { name: /^gh/ })).toBeVisible();
});

// The health view's answers, its overview with `headers` where the server answers from memory.
const overviewWith = (headers: Record<string, string> = {}): Answers => ({
  ...dashboards,
  'GET /api/overview': () => [200, healthOverview, headers],
});

test('the health tiles show the age of a kept overview and the failed read after it, and nothing for a fresh one', async ({
  page,
}) => {
  const failure = encodeURIComponent(JSON.stringify({ code: 'ui.unreachable', params: {} }));
  await changesWith(page, overviewWith(), '/health');
  const list = page.getByRole('list', { name: 'Key numbers' }).first();
  await expect(list).toContainText('Running, process 4242');
  await expect(list).not.toContainText('From the last read');
  await changesWith(page, overviewWith({ age: '120' }), '/health');
  await expect(list).toContainText('From the last read, 2 minutes ago.');
  await changesWith(page, overviewWith({ age: '120', 'cedarloom-failure': failure }), '/health');
  await expect(list).toContainText('The newest read failed');
});

test('health shows planned watcher stops in neutral style with their reason and excludes them from down time and restarts', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const plannedRuns = {
    running: true,
    started: '2026-11-16T06:00:00.000Z',
    runs: [
      { start: '2026-11-12T06:00:00.000Z', end: '2026-11-15T05:00:00.000Z', cause: 'exit code 1', planned: false },
      { start: '2026-11-15T06:00:00.000Z', end: '2026-11-16T04:00:00.000Z', cause: 'update', planned: true },
      { start: '2026-11-16T06:00:00.000Z', end: null, cause: null, planned: null },
    ],
    findings: [],
  };
  await changesWith(page, { ...dashboards, 'GET /api/watcher/runs': () => [200, plannedRuns] }, '/health');
  const panel = page.getByRole('main');
  await expect(panel).toContainText('Time down1 h');
  await expect(panel).toContainText('Restarts1');
  await expect(panel.getByRole('img', { name: /^Watcher runs of the last 7 days: / })).toHaveAttribute(
    'aria-label',
    'Watcher runs of the last 7 days: 165 h running, 2 h planned, 1 h down, 1 restart',
  );
  await expect(panel.getByRole('list', { name: 'Planned stops' })).toContainText('Update (2 h)');
  await expect(panel.locator('[data-reason="update"]')).toHaveCount(1);
  await accessibleInBoth(page);
});

test('health takes over checks: /doctor and /setup land on Health, which lists the app checks beside the CLI checks', async ({
  page,
}) => {
  await changesWith(page, dashboards, '/doctor?repo=acme/app');
  await expect(page).toHaveURL(/\/health\?repo=acme(%2F|\/)app$/);
  await expect(viewLink(page, 'Health')).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('table').first().getByRole('row')).toHaveText([/^Check/, /^disk/]);
  await expect(panel).toContainText('2 of 3 pass');
  await panel.getByText('2 checks passed or gave advice').click();
  await expect(panel.getByRole('row', { name: /^Node\.js/ })).toBeVisible();
  const plugin = 'https://cedarloom.github.io/cedarloom/';
  await expect(panel.getByRole('link', { name: plugin })).toHaveAttribute('href', plugin);
  await page.goto(new URL('/setup', url).href);
  await expect(page).toHaveURL(new URL('/health', url).href);
  await expect(panel.getByRole('row', { name: /^disk/ }).first()).toBeVisible();
});

// The view at `path` with the log lines of the fixture, at 15:00 UTC on their day.
const withLogLines = async (page: Page, path: string): Promise<void> => {
  await page.clock.install({ time: new Date('2026-12-14T15:00:00.000Z') });
  await changesWith(page, { ...dashboards, 'GET /api/logs': () => [200, logLines] }, path);
};

test('/logs leads to the Logs tab of Health, which charts, folds, searches and filters the log lines and passes axe in light and dark', async ({
  page,
}) => {
  await withLogLines(page, '/logs?repo=acme/site');
  await expect(page).toHaveURL(/\/health\?(?=.*tab=logs)(?=.*repo=acme(%2F|\/)site)/);
  await expect(viewLink(page, 'Health')).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
  const rows = panel.getByRole('table').locator('tbody tr');
  // The filter keeps the lines of acme/site and the watcher's own.
  await expect(rows).toHaveText([
    /^44 minutes ago.*Warning.*machine check: Podman answers failed \(no answer in time\)2$/,
    /^55 minutes ago.*Warning.*acme\/site.*secret-scanning alerts: not read.*3$/,
    /^55 minutes ago.*Warning.*acme\/site.*code-scanning alerts: not read.*3$/,
    /^2 hours ago.*Error.*started1$/,
  ]);
  await accessibleInBoth(page);
  await page.getByRole('button', { name: 'Clear filter' }).first().click();
  await expect(rows).toHaveCount(8);
  await expect(
    panel.getByRole('img', {
      name: 'Lines per hour, UTC; 2026-12-14 11:00: Error 2, Warning 3; 2026-12-14 13:00: Error 2, Warning 3; 2026-12-14 14:00: Error 1, Warning 3',
    }),
  ).toHaveCount(1);
  await panel.getByRole('searchbox', { name: 'Search' }).fill('ACME/NOTES');
  await expect(rows).toHaveCount(2);
  await panel.getByRole('searchbox', { name: 'Search' }).fill('no such line');
  await expect(panel).toContainText('No log line matches the levels, window, search and filter.');
  const asked = page.waitForRequest((request) => request.url().endsWith('/api/logs?since=7d&level=info'));
  await panel.getByRole('combobox', { name: 'Levels' }).selectOption('Info and above');
  await panel.getByRole('combobox', { name: 'Window' }).selectOption('Last 7 days');
  await asked;
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(page).toHaveURL(new URL('/health', url).href);
  await expect(panel.getByRole('row', { name: /^disk/ }).first()).toBeVisible();
});

test('the inbox shows the newest four warning and error lines of the log and links to the Logs tab of Health', async ({
  page,
}) => {
  await withLogLines(page, '/inbox?group=logs');
  const section = page.locator('#inbox-logs');
  await expect(section.getByRole('heading')).toHaveText('Latest warnings and errors');
  await expect(section.locator('tbody tr')).toHaveText([
    /^39 minutes ago.*Error.*acme\/notes#7.*\(HTTP 503\)1$/,
    /^44 minutes ago.*Warning.*machine check.*2$/,
    /secret-scanning.*3$/,
    /code-scanning.*3$/,
  ]);
  await section.getByRole('link', { name: 'All log lines' }).click();
  await expect(page).toHaveURL(new URL('/health?tab=logs', url).href);
  await expect(page.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
});

// What CedarLoom uses on the machine: the sandbox, three workers and the watcher, as cedarloom resources --json prints it.
const resources = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/resources.json', import.meta.url), 'utf8'),
) as unknown;
// The same with the watcher's readings of the 24 hours to 19:30 UTC, one every 20 minutes, none from 05:30 to 08:10.
const resourcesPast: unknown = Object.assign(
  {},
  resources,
  JSON.parse(readFileSync(new URL('../../use-cases/src/fixtures/resources-past.json', import.meta.url), 'utf8')),
);

const checkResourceTables = async (panel: ReturnType<Page['getByRole']>) => {
  const table = (index: number) => panel.getByRole('table').nth(index);
  await expect(table(0).locator('tbody tr')).toHaveText([
    /^Sandbox runtime39\.3 GiB81%24%VM of 12 GiB, shared with other containers$/,
    /^Workers281\.6 GiB14%21%3 jobs$/,
    /^Watcher60\.5 GiB5%4%supervisor 0 GiB, run 0\.1 GiB, its children 0\.4 GiB$/,
    /^App server00 GiB0%0%/,
    /^Other CedarLoom00 GiB0%0%/,
    /^Total3711\.4 GiB.*48%/,
  ]);
  await expect(table(1).locator('tbody tr')).toHaveText([
    /^acme\/app#20claude · opus6 .*0\.8 GiB19%$/,
    /^acme\/site#7codex · gpt-6\.2-sol13 .*0\.5 GiB1%$/,
    /^acme\/app#14claude · opus36 .*0\.3 GiB1%$/,
    /^Total–none–none1\.6 GiB21%$/,
  ]);
  await expect(table(1).getByRole('link', { name: 'acme/app#14' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/14',
  );
};

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('expected visible box');
  return box;
};

const checkResourceOverview = async (panel: ReturnType<Page['getByRole']>) => {
  const tiles = panel.getByRole('list', { name: 'Key numbers' }).getByRole('listitem');
  await expect(tiles).toHaveText([
    'CedarLoom total11.4 GiB32% of RAM, 50% of used memory',
    'CPU0.5 of 18 coresLoad 9.7',
    'Disk12 GiB freeFailedat or below the floor of 20 GiB',
  ]);
  const [firstTile, ...restTiles] = await Promise.all([0, 1, 2].map((index) => boxOf(tiles.nth(index))));
  for (const box of restTiles) expect(Math.abs(box.y - (firstTile?.y ?? 0))).toBeLessThanOrEqual(2);
  const ring = panel.getByRole('img', { name: /^Machine memory of 36 GiB: / });
  await expect(ring).toHaveAttribute(
    'aria-label',
    'Machine memory of 36 GiB: 22.8 GiB used (63%), 13.2 GiB free, CedarLoom 11.4 GiB (32% of RAM): Sandbox runtime 9.3 GiB, Workers 1.6 GiB, App, watcher and other 0.5 GiB, Other apps 11.4 GiB, Free 13.2 GiB',
  );
  await expect(panel).toContainText('63%');
  await expect(panel).toContainText('22.8 / 36 GiB');
  await expect(panel).toContainText('normal pressure, 6.2 GiB compressed');
  const memoryChart = panel.getByRole('img', { name: /^Memory, last 24 hours/ });
  const ringBox = await boxOf(ring);
  const chartBox = await boxOf(memoryChart);
  const breakdownBox = await boxOf(panel.getByRole('table').first());
  expect(ringBox.x + ringBox.width).toBeLessThan(chartBox.x);
  expect(breakdownBox.y + breakdownBox.height).toBeLessThanOrEqual(720);
};

test('the resources tab gives the CedarLoom total, where the machine memory goes and its last 24 hours, each component and each worker', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-15T19:45:00.000Z') });
  await changesWith(
    page,
    {
      ...dashboards,
      'GET /api/resources': () => [200, resources],
      'GET /api/resources/past': () => [200, resourcesPast],
    },
    '/health',
  );
  await page.getByRole('tab', { name: 'Resources' }).click();
  await expect(page).toHaveURL(new URL('/health?tab=resources', url).href);
  const panel = page.getByRole('main');
  await checkResourceOverview(panel);
  const memoryChart = panel.getByRole('img', { name: /^Memory, last 24 hours/ });
  await expect(memoryChart).toHaveAttribute(
    'aria-label',
    'Memory, last 24 hours; Sandbox runtime 9.3 GiB; Workers 1.6 GiB; App, watcher and other 0.5 GiB; Used machine memory 22.8 GiB',
  );
  // The gap from 05:30 to 08:10 breaks the used memory's line in two and shades the unrecorded span.
  await expect(memoryChart.locator('path[fill="none"]')).toHaveCount(2);
  await expect(memoryChart.locator('rect[data-gap="true"]')).toHaveCount(1);
  const gateChart = panel.getByRole('img', { name: /^Compressor and free memory, last 24 hours/ });
  await expect(gateChart).toHaveAttribute(
    'aria-label',
    'Compressor and free memory, last 24 hours; Compressor 6.2 GiB; Free memory 1.5 GiB; Compressor hold 9 GiB; Free memory hold 0.1 GiB',
  );
  // One dashed rule per hold threshold, two runs per series across the 05:30 to 08:10 gap, and one shaded gap band.
  await expect(gateChart.locator('line[stroke-dasharray="6 4"]')).toHaveCount(2);
  await expect(gateChart.locator('path[fill="none"]')).toHaveCount(4);
  await expect(gateChart.locator('rect[data-gap="true"]')).toHaveCount(1);
  await expect(panel.getByText(/Recording started .+; shaded spans mark hours without samples\./)).toHaveCount(2);
  await checkResourceTables(panel);
  await inBothSchemes(page, 'health-resources');
});

test('resources charts with one latest reading shade the prior 24 hours as a gap with a recording-start note and draw no false line', async ({
  page,
}) => {
  const parsed = ResourcesPast.parse(resourcesPast);
  const lone = { ...parsed, past: parsed.past.slice(-1) };
  await changesWith(
    page,
    {
      ...dashboards,
      'GET /api/resources': () => [200, resources],
      'GET /api/resources/past': () => [200, lone],
    },
    '/health?tab=resources',
  );
  const panel = page.getByRole('main');
  const memoryChart = panel.getByRole('img', { name: /^Memory, last 24 hours/ });
  await expect(memoryChart.locator('path')).toHaveCount(0);
  await expect(memoryChart.locator('circle')).toHaveCount(1);
  await expect(memoryChart.locator('rect[data-gap="true"]')).toHaveCount(1);
  const gateChart = panel.getByRole('img', { name: /^Compressor and free memory, last 24 hours/ });
  await expect(gateChart.locator('path[fill="none"]')).toHaveCount(0);
  await expect(gateChart.locator('circle')).toHaveCount(2);
  await expect(gateChart.locator('rect[data-gap="true"]')).toHaveCount(1);
  await expect(panel.getByText(/Recording started .+; shaded spans mark hours without samples\./)).toHaveCount(2);
  await accessibleInBoth(page);
});

test('a failed read asks again on Try again, says what it reads while it is slow and shows the data', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-10T12:00:00.000Z') });
  let asked = 0;
  const again = Promise.withResolvers<void>();
  await changesWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': async () => (asked++ === 0 ? [503, {}] : again.promise.then(() => [200, setup])),
    },
    '/health',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('alert')).toContainText('The CedarLoom app does not answer.');
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  // The button left with the alert; the focus waits in the main content.
  await expect(panel).toBeFocused();
  await expect(panel.getByRole('status')).toHaveCount(1);
  await expect(panel).not.toContainText('Reading the checks of cedarloom doctor');
  await page.clock.runFor(2000);
  await expect(panel).toContainText('Reading the checks of cedarloom doctor');
  again.resolve();
  await expect(panel.getByRole('row', { name: /disk/ }).first()).toContainText('free disk 12 GiB');
  await expect(panel.getByRole('status')).toHaveCount(0);
});

// The overview of a watcher with process `pid`.
const withPid = (pid: number) => ({ ...overview, health: { ...overview.health, pid } });

test('the home view pauses in a hidden tab and asks again once it shows', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // The page is hidden while its session storage says so.
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', {
      get: () => (sessionStorage.getItem('hidden') === 'true' ? 'hidden' : 'visible'),
    });
  });
  // After the first, the overview a request gets names another process while the page is hidden than once it shows.
  let hidden = false;
  let asked = false;
  const hide = (value: boolean) => {
    hidden = value;
    return page.evaluate((stored) => {
      sessionStorage.setItem('hidden', String(stored));
      // As a browser fires it: at the document, bubbling to the window, where TanStack Query listens.
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }, value);
  };
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => {
        const first = !asked;
        asked = true;
        return [200, first ? overview : withPid(hidden ? 1111 : 5555)];
      },
    },
    '/',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('4242');
  await hide(true);
  await page.clock.runFor(61_000);
  await hide(false);
  await expect(panel).toContainText('5555');
});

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
const tasksView = async (page: Page, answers: Answers = {}) => {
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

test('the Tasks view sorts and filters the tasks and shows weekly trends', async ({ page }) => {
  const panel = await tasksView(page);
  const trends = panel.getByRole('table').first();
  await expect(trends.locator('tbody tr')).toHaveText([
    '2026-11-2398100%2M',
    '2026-11-30450%3.9M',
    '2026-12-0799100%1M',
  ]);
  // Each template's ended runs: its failure rate, mean run time and run count.
  await expect(panel.getByRole('row', { name: /^default/ })).toContainText('50%20 min2');
  await expect(panel.getByRole('row', { name: /^quick/ })).toContainText('0%5 min1');
  await panel.getByRole('button', { name: 'Failure rate' }).click();
  await expect(panel.getByRole('row', { name: /^(default|quick)/ }).first()).toContainText('quick');
  await inBothSchemes(page, 'tasks');
  // The list of tasks; with no finished task shown, the trends hold no table.
  const listed = panel.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Outcome' }) });
  await panel.getByLabel('Sort').selectOption({ label: 'Lowest score first' });
  await expect(listed.getByRole('button').first()).toHaveText('acme/app#15');
  await expect(listed.getByRole('row', { name: /acme\/app#15/ })).toContainText('ended failed without a pull request');
  await panel.getByLabel('Status').selectOption({ label: 'Running' });
  await expect(listed.getByRole('button')).toHaveText(['acme/app#18']);
  await panel.getByLabel('Status').selectOption({ label: 'All statuses' });
  await panel.getByLabel('Model').selectOption('gpt-6');
  await expect(listed.getByRole('button')).toHaveText(['acme/site#7']);
});

// A ready issue the start order holds behind an open blocker: its record holds only its queued time.
const queuedTask = {
  ...TaskRecords.parse(tasks)[0],
  issue: 15,
  pr: null,
  outcome: null,
  start: '2026-11-19T05:00:00.000Z',
  end: null,
  phases: {
    queued: { start: '2026-11-19T05:00:00.000Z', end: null },
    claimed: null,
    build: null,
    push: null,
    ci: [],
    review: [],
    fix: [],
    owner: [],
    merge: null,
  },
  jobs: [],
  score: null,
};

test('a queued task shows its board card: title, state, blockers, place in the start order and why it has no timeline', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-19T06:10:00.000Z'));
  await changesWith(
    page,
    { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: [queuedTask] }] },
    `/tasks/${encodeURIComponent('acme/app 15 null 2026-11-19T05:00:00.000Z')}`,
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('heading', { name: 'Name the files' })).toBeVisible();
  await expect(panel).toContainText('acme/app#15');
  await expect(panel).toContainText('Blocked');
  await expect(panel).toContainText('Size M');
  await expect(panel).toContainText('Place 1 in the start order');
  await expect(panel.getByRole('link', { name: '#12', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/12',
  );
  await expect(panel.getByRole('link', { name: 'Start now' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Hold the start of acme/app#15' })).toBeVisible();
  await expect(panel).toContainText('Assigned to ada');
  await expect(panel).toContainText('area:files');
  await expect(panel).toContainText('Routine');
  await expect(panel).toContainText('Goal: Each exported file is named after its content.');
  await expect(panel.getByRole('list', { name: 'Done when' }).getByRole('listitem')).toHaveText([
    'The export names each file after its title.',
    'A name clash adds a number.',
  ]);
  await expect(panel.getByRole('tabpanel')).toHaveText('No run yet: blocked by #12.');
  await accessibleInBoth(page);
});

test('a task opens on its timeline, with tabs of its scores, artifacts and metadata', async ({ page }) => {
  const panel = await tasksView(page);
  await panel.getByLabel('Model').selectOption('gpt-6');
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await expect(page).toHaveURL(/\/tasks\/acme%2Fsite%207%209%20.*\?model=gpt-6$/);
  await expect(panel.getByRole('tabpanel').getByRole('row')).toHaveText([
    'PhaseTimeTimeline',
    'Build1.5 h',
    'Review1.1 h',
    'Follow-up and conflict fixes1.5 h',
    'CI45 min',
    'Waiting for you5 h',
    'Merge6.8 h',
    'Waiting20 hIdle for 20 h',
  ]);
  await inBothSchemes(page, 'task');
  await panel.getByRole('tab', { name: 'Artifacts' }).click();
  await expect(panel.getByRole('link', { name: 'Issue acme/site#7' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/7',
  );
  await expect(panel.getByRole('link', { name: 'Pull request acme/site#9' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/pull/9',
  );
  await panel.getByRole('tab', { name: 'Scores' }).click();
  await expect(panel.getByRole('row', { name: /^Waiting for you/ })).toContainText('16%');
  await expect(panel.getByRole('row', { name: /^Follow-up and conflict fixes/ })).toContainText('1M');
  await panel.getByRole('tab', { name: 'Metadata' }).click();
  await expect(panel.getByRole('tabpanel').locator('tbody tr')).toHaveText([
    'buildcodexgpt-6–none2.9M',
    'follow-upcodexgpt-6–none1M',
  ]);
  await accessible(page);
  await panel.getByRole('button', { name: 'All tasks' }).click();
  await expect(panel.getByRole('button', { name: 'acme/site#7' })).toBeFocused();
  // The browser's Back returns to the list with its filter as well.
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await page.goBack();
  await expect(panel.getByLabel('Model')).toHaveValue('gpt-6');
  await expect(panel.getByRole('button', { name: 'acme/site#7' })).toBeFocused();
});

// The tooltip of each band of a chart, oldest first, as the keyboard steps through them from the chart's focus.
const expectTips = async (page: Page, chart: Locator, tips: readonly string[]): Promise<void> => {
  await chart.focus();
  await chart.press('Home');
  await tips.reduce(async (before, tip) => {
    await before;
    await expect(page.getByRole('tooltip')).toHaveText(tip);
    await chart.press('ArrowRight');
  }, Promise.resolve());
};

// Copies of the first fixture task, each an issue of its own that started a minute after the one before.
const manyTasks = (count: number): unknown[] => {
  const first: unknown = Array.isArray(tasks) ? tasks[0] : null;
  if (typeof first !== 'object' || first === null) throw new Error('the fixture holds no task');
  return Array.from({ length: count }, (_, index) => ({
    ...first,
    issue: 100 + index,
    start: new Date(Date.parse('2026-11-23T08:00:00.000Z') + index * 60_000).toISOString(),
  }));
};
const merges = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    repo: 'acme/site',
    number: 100 + index,
    title: `Change ${String(index)}`,
    url: `https://github.com/acme/site/pull/${String(100 + index)}`,
    mergedAt: '2026-11-19T04:00:00Z',
  }));

const held = Array.from({ length: 11 }, (_, index) => ({
  at: `acme/app#${String(200 + index)}`,
  time: '2026-11-19T05:50:00.000Z',
  reason: 'not picked: blocked by acme/app#12',
}));
const blocked = Array.from({ length: 11 }, (_, index) => ({
  number: 300 + index,
  title: `Blocked ${String(index)}`,
  priority: null,
  size: null,
  blockers: ['#12'],
  blocks: 0,
  blocking: [],
  labels: null,
  assignees: null,
  hold: null,
  risk: null,
  goal: null,
  done: null,
}));
// An overview with 12 merged pull requests, 11 held starts and 11 blocked issues.
const longOverview = {
  ...overview,
  merged: merges(12),
  held,
  ready: [{ repo: 'acme/app', read: '2026-11-19T05:58:00.000Z', issues: blocked }],
};

test('long lists show their first 50 tasks, 10 merged and held rows and 10 done and blocked cards, then Show all', async ({
  page,
}) => {
  const panel = await tasksView(page, { 'GET /api/tasks': () => [200, { tasks: manyTasks(60) }] });
  const listed = panel
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: 'Outcome' }) })
    .locator('tbody tr');
  await expect(listed).toHaveCount(50);
  await expect(listed.first()).toContainText('acme/app#159');
  await panel.getByRole('button', { name: 'Show all (60)' }).click();
  await expect(listed).toHaveCount(60);
  await expect(panel.getByRole('button', { name: /^Show all/ })).toHaveCount(0);
  await expect(listed.last()).toContainText('acme/app#100');
  // A task opened past the first 50 shows again on the way back, its button focused.
  await page.reload();
  await panel.getByRole('button', { name: 'Show all (60)' }).click();
  await panel.getByRole('button', { name: 'acme/app#100' }).click();
  await panel.getByRole('button', { name: 'All tasks' }).click();
  await expect(panel.getByRole('button', { name: 'acme/app#100' })).toBeFocused();

  await page.clock.setFixedTime(new Date('2026-11-19T06:10:00.000Z'));
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/overview': () => [200, longOverview] }, '/');
  const merged = panel.locator('#overview-merged');
  await expect(merged.locator('tbody tr')).toHaveCount(10);
  await expect(panel.locator('#overview-held tbody tr')).toHaveCount(10);
  await merged.getByRole('button', { name: 'Show all (12)' }).click();
  await expect(merged.locator('tbody tr')).toHaveCount(12);
  await panel.locator('#overview-held').getByRole('button', { name: 'Show all (11)' }).click();
  await expect(panel.locator('#overview-held tbody tr')).toHaveCount(11);

  await viewLink(page, 'Board').click();
  const boardTable = panel.getByRole('table', { name: 'Tasks by repository and state' });
  const detail = panel.getByRole('complementary');
  await boardTable.getByRole('button', { name: /acme\/site, Done, 24 h: 12/ }).click();
  await expect(detail.locator('li')).toHaveCount(10);
  await detail.getByRole('button', { name: 'Show all (12)' }).click();
  await expect(detail.locator('li')).toHaveCount(12);
  await boardTable.getByRole('button', { name: /acme\/app, Ready: 12/ }).click();
  await expect(detail.locator('li')).toHaveCount(10);
  await accessible(page);
  await detail.getByRole('button', { name: 'Show all (12)' }).click();
  await expect(detail.locator('li')).toHaveCount(12);
});

test('a link to the tasks per day scrolls there once the tasks answer after the overview', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const tasksHeld = Promise.withResolvers<void>();
  await changesWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => [200, longOverview],
      'GET /api/tasks': async () => tasksHeld.promise.then((): Reply => [200, { tasks: homeTasks }]),
    },
    '/#overview-tasks',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('link', { name: /^Failed tasks in 7 days/ })).toHaveAttribute('href', '#overview-tasks');
  tasksHeld.resolve();
  await expect(panel.locator('#overview-tasks')).toBeInViewport();
});

test('in tables numbers align right, an empty cell reads none and references link to GitHub', async ({ page }) => {
  const panel = await tasksView(page);
  const listed = panel.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Outcome' }) });
  await expect(listed.getByRole('columnheader', { name: 'Score' })).toHaveCSS('text-align', 'right');
  const running = listed.getByRole('row', { name: /acme\/app#18/ });
  await expect(running.getByRole('cell').nth(3)).toHaveCSS('text-align', 'right');
  await expect(running.getByRole('cell').nth(3)).toHaveCSS('font-variant-numeric', 'tabular-nums');
  await expect(running.getByRole('cell', { name: 'none', exact: true }).first()).toBeVisible();
  await accessibleInBoth(page);

  const fixes = {
    rows: [
      ...compared.rows,
      {
        agent: 'codex',
        key: 'version',
        suggested: '0.25.0',
        actual: '0.24.0',
        state: 'differs',
        fix: 'latest release not read: HTTP 403',
      },
    ],
  };
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/config': () => [200, fixes] }, '/config');
  await expect(
    page.getByRole('group', { name: 'features.monitor' }).getByRole('button', { name: /Set recommended/ }),
  ).toBeVisible();
  await page.getByRole('tablist', { name: 'Agents' }).getByRole('tab', { name: /codex/ }).click();
  const version = page.getByRole('group', { name: 'version' });
  await expect(version).toContainText('latest release not read: HTTP 403');
  await expect(version.getByRole('button', { name: 'Copy' })).toHaveCount(0);
  await accessibleInBoth(page);

  await opened(page, '/board?tab=queue', 'Board');
  await expect(page.getByRole('link', { name: '#14' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/14',
  );
  await expect(page.getByRole('link', { name: 'acme/site#3' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/3',
  );
  await accessibleInBoth(page);

  await opened(page, '/board?tab=steps', 'Board');
  await expect(page.getByRole('link', { name: 'acme/site#12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/12',
  );
  await accessibleInBoth(page);
});

const costFixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../src/fixtures/${name}`, import.meta.url), 'utf8'));
const cost = {
  periods: costFixture('measures-days.json'),
  rows: costFixture('measures-rows.json'),
  tasks: costFixture('cost-tasks.json'),
  repos: ['acme/app', 'acme/site'],
};

test('the cost view shows tokens per merged change per day and agent, opens a day and shows a refused read', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/cost')) asked.push(new URL(request.url()).search);
  });
  const refusal = {
    code: 'command.failed',
    params: { command: 'cedarloom measures --json', exitCode: 1, message: null },
  };
  let answered = 0;
  await changesWith(page, { 'GET /api/cost': () => (answered++ === 0 ? [200, cost] : [502, refusal]) }, '/cost');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('table').first().locator('tbody tr').first()).toHaveText(
    '2026-12-097100%1.9Mclaude-code 1.9M411',
  );
  await expect(panel.getByRole('table').last().locator('tbody tr').first()).toContainText('acme/app#1022.7M');
  await inBothSchemes(page, 'cost');
  await panel.getByRole('button', { name: '2026-12-09' }).click();
  await expect(panel.getByRole('button', { name: '2026-12-09' })).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('heading', { name: 'Jobs of 2026-12-09, most tokens first' })).toBeVisible();
  await panel.getByLabel('Window').selectOption({ label: 'Last 30 days' });
  await expect(page.getByRole('alert')).toContainText('cedarloom measures --json stopped with exit code 1.');
  expect(asked).toEqual(['?since=7d&by=day', '?since=30d&by=day']);
});

// The tiles of a view, in their order, each its name, value and detail.
const tilesOf = (panel: Locator) => panel.getByRole('list', { name: 'Key numbers' }).getByRole('listitem');
// The top of an element on the page.
const top = async (shown: Locator): Promise<number> => (await shown.boundingBox())?.y ?? Number.NaN;

test('Tasks and Cost open with their key numbers first, in light and dark', async ({ page }) => {
  const panel = await tasksView(page);
  await expect(tilesOf(panel)).toHaveText([
    'Tasks53 merged, 1 failed',
    'Median score77.5',
    'First-time green rate67%',
    'Median tokens per merged change2M',
  ]);
  // The tiles, then the trends, then the filters above the list of tasks.
  const [tiles, trends, sort, listed] = await Promise.all([
    top(tilesOf(panel).first()),
    top(panel.getByRole('table').first()),
    top(panel.getByLabel('Sort')),
    top(panel.getByRole('table').nth(1)),
  ]);
  expect(tiles).toBeLessThan(trends);
  expect(trends).toBeLessThan(sort);
  expect(sort).toBeLessThan(listed);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await changesWith(page, { 'GET /api/cost': () => [200, cost] }, '/cost');
  await expect(tilesOf(panel)).toHaveText([
    'Tokens28.3M',
    'Merged changes22',
    'Tokens per merged change1.3M',
    'First-try rate91%',
  ]);
  const chart = panel.getByRole('img', { name: 'Tokens per merged change per agent and day' });
  expect(await top(tilesOf(panel).first())).toBeLessThan(await top(chart));
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
});

// The runs of the bench fixture, a bench.jsonl whose runs each follow a line break.
const benchRuns = readFileSync(new URL('../src/fixtures/bench.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .slice(1)
  .map((line): unknown => JSON.parse(line));

// The features the views show as the app answers them, with bench on or off in a layer, in the repository acme/app.
const USER_CONFIG = '/home/me/.config/cedarloom/cedarloom.json';
// The features as GET /api/features answers them: bench on or off in a layer, the guard and rules on by default and
// affecting security, scores off by the local config, and judge on by the user.
const featuresOf = (on: boolean, layer: string) => ({
  repo: 'acme/app',
  user: USER_CONFIG,
  features: {
    guard: { on: true, default: true, layer: 'default', model: false, effects: ['security'], parts: [] },
    rules: { on: true, default: true, layer: 'default', model: false, effects: ['security'], parts: [] },
    scores: { on: false, default: true, layer: 'local', model: false, effects: [], parts: [] },
    judge: {
      on: true,
      default: false,
      layer: 'user',
      model: true,
      effects: [],
      parts: [{ key: 'scoring.auto', on: false, default: false, layer: 'default' }],
    },
    bench: {
      on,
      default: false,
      layer,
      model: true,
      effects: [],
      parts: [{ key: 'bench.auto', on: false, default: false, layer: 'default' }],
    },
    kaizen: { on: false, default: false, layer: 'default', model: true, effects: ['security'], parts: [] },
  },
});

test('the bench view names its picks or says the top two are not separable, plots each configuration on the chosen axes and shows another suite', async ({
  page,
}) => {
  await changesWith(
    page,
    {
      'GET /api/bench': () => [200, { runs: benchRuns, state: null, findings: [] }],
      'GET /api/bench/suites': () => [200, ANSWERS['GET /api/bench/suites']],
      'POST /api/bench/plan': () => [200, ANSWERS['POST /api/bench/plan']],
      'GET /api/features': () => [200, featuresOf(true, 'user')],
    },
    '/bench',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByText('31 runs done', { exact: false })).toHaveText(
    '8.6M tokens over 31 runs done in this suite.',
  );
  // The top two differ on one task of three: their paired difference holds 0.
  await expect(panel.getByText('Highest solve rate').locator('..')).toContainText(
    'Not separableclaude/claude-opus-5-5/high/full differs from claude/claude-opus-5-5/high/no-review by 11% on the tasks both ran, and the 95% interval of that difference, -11% to 33%, does not lie above 0.',
  );
  await expect(panel.getByText('Fewest tokens per solved task').locator('..')).toContainText(
    'claude/claude-opus-5-5/high/no-review',
  );
  await expect(panel.getByText('Fewest tokens per run').locator('..')).toContainText(
    'claude/claude-sonnet-5-5/medium/full',
  );
  await expect(
    panel.getByRole('img', { name: 'pass@k against Tokens per solved task per configuration' }),
  ).toBeVisible();
  // A cell opens its runs in a drawer, from the keyboard too, and Escape closes it.
  const cell = panel.getByRole('button', { name: /Runs of acme\/site#7 in claude\/claude-sonnet-5-5\/medium\/full/ });
  await cell.focus();
  await page.keyboard.press('Enter');
  const runs = page.getByRole('dialog', { name: 'Runs of acme/site#7 in claude/claude-sonnet-5-5/medium/full' });
  await expect(runs.locator('tbody tr')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(runs).toBeHidden();
  await expect(panel.getByRole('table').last().locator('tbody tr').last()).toHaveText(
    'claudeclaude-opus-5-5highfullv0.30.067%–none100%0%525K350K22 min3',
  );
  await inBothSchemes(page, 'bench');
  await panel.getByLabel('Horizontal axis').selectOption({ label: 'Wall time per run' });
  await expect(panel.getByRole('img', { name: 'pass@k against Wall time per run per configuration' })).toBeVisible();
  await panel.getByLabel('Suite').selectOption('smoke');
  await expect(panel.getByText('1 run done', { exact: false })).toHaveText('80K tokens over 1 run done in this suite.');
});

test('Add to bench picks a suite and scope, shows why the task is a candidate, and adds it with cedarloom bench add', async ({
  page,
}) => {
  let sent: unknown;
  const asked: string[] = [];
  const suites = [
    { name: 'smoke', scope: 'user' },
    { name: 'ui', scope: 'project' },
  ];
  const candidate = {
    file: '/home/owner/src/site/.cedarloom/bench/ui.json',
    kind: 'feat',
    size: null,
    checks: ['pnpm exec vitest run src/footer.test.ts', 'pnpm run build'],
    reason: 'first try, score 0.92, merged 2026-12-10',
  };
  const panel = await tasksView(page, {
    'GET /api/bench/suites': () => [200, { suites, findings: [] }],
    'GET /api/bench/candidate': () => [200, candidate],
    'POST /api/bench/add': () => [200, { output: 'added acme/site#7 to the ui suite\n' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
    const { pathname, search } = new URL(request.url());
    if (pathname === '/api/bench/candidate') asked.push(new URLSearchParams(search).toString());
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await panel.getByRole('button', { name: 'Add to bench' }).click();
  const suite = panel.getByLabel('Suite', { exact: true });
  await expect(suite.locator('option')).toHaveText(['default', 'smoke', 'ui', 'New suite']);
  await suite.selectOption('ui');
  await expect(panel.getByRole('radio', { name: /^Project/ })).toBeChecked();
  await expect(panel.getByText('Adds the task to /home/owner/src/site/.cedarloom/bench/ui.json.')).toBeVisible();
  await expect(panel.getByText('Kind: feat. Size: none.')).toBeVisible();
  await expect(panel.getByText('Why it is a candidate: first try, score 0.92, merged 2026-12-10.')).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ has: page.locator('code') })).toHaveText(candidate.checks);
  expect(asked).toContain('issue=acme%2Fsite%237&suite=ui&scope=project');
  await accessible(page);
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(panel.getByText('added acme/site#7 to the ui suite')).toBeVisible();
  expect(sent).toEqual({ issue: 'acme/site#7', suite: 'ui', scope: 'project' });
  await expect(suite).toBeHidden();
});

// The answers of the Bench view with one watched clone and its default suite, whose run sets the latest suite run running.
const benchRunAnswers = () => {
  const suites = [
    {
      name: 'default',
      scope: 'user',
      tasks: ['acme/site#7', 'acme/site#9'],
      configurations: [{ agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }],
    },
  ];
  const plan = {
    suite: 'default',
    tasks: ['acme/site#7'],
    configurations: ['claude/sonnet/high/full'],
    k: 2,
    runs: 2,
    estimate: { tokens: 1800, unestimated: ['claude/sonnet/high/full'] },
  };
  let state: object | null = null;
  return {
    'GET /api/bench': () => [200, { runs: [], state, findings: [] }],
    'GET /api/features': () => [200, featuresOf(true, 'user')],
    'GET /api/watcher/repos': () => [
      200,
      { repos: [{ repo: 'acme/site', paused: false, clone: '/home/me/src/site' }], findings: [] },
    ],
    'GET /api/bench/suites': () => [200, { suites, findings: [] }],
    'POST /api/bench/plan': () => [200, plan],
    'POST /api/bench/run': () => {
      state = { suite: 'default', started: '2026-12-19T07:00:00.000Z', running: true, stopped: null };
      return [200, { started: true }];
    },
  } satisfies Answers;
};

test('the bench Run panel plans the picked tasks and configurations in a clone, starts the run, and waits while a suite runs', async ({
  page,
}) => {
  const bodies: { path: string; body: unknown }[] = [];
  await changesWith(page, benchRunAnswers(), '/bench');
  page.on('request', (request) => {
    if (request.method() === 'POST')
      bodies.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  const panel = page.getByRole('main');
  await panel.getByLabel('Tasks').click();
  await page.getByRole('option', { name: 'acme/site#7' }).click();
  await page.keyboard.press('Escape');
  await panel.getByLabel('Configurations', { exact: true }).selectOption({ label: 'One grade per agent' });
  await panel.getByLabel('Grade').selectOption({ label: 'Fast' });
  await panel.getByRole('checkbox', { name: 'high', exact: true }).check();
  await panel.getByLabel('Runs per task and configuration (k)').fill('2');
  await expect(panel.getByLabel('Flow', { exact: true })).toBeDisabled();
  await panel.getByLabel('Mode').selectOption({ label: 'Flow run' });
  await panel.getByLabel('Flow', { exact: true }).selectOption({ label: 'builtin/deliver' });
  await expect(panel.getByText('2 runs: 1 task × 1 configuration × 2.', { exact: false })).toBeVisible();
  await accessible(page);
  await panel.getByRole('button', { name: 'Start run' }).click();
  await expect(panel.getByText('The bench run started.', { exact: false })).toBeVisible();
  await expect(panel.getByText('The suite default has been running since', { exact: false })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start run' })).toBeDisabled();
  expect(bodies.at(-1)).toEqual({
    path: '/api/bench/run',
    body: {
      repo: 'acme/site',
      suite: 'default',
      tasks: ['acme/site#7'],
      configs: [],
      grade: 'fast',
      efforts: ['high'],
      k: 2,
      mode: 'flow',
      flow: 'builtin/deliver',
    },
  });
});

test('the bench Compare panel shows per risk class the pick or what would decide it, and applies the suggested change once confirmed', async ({
  page,
}) => {
  let sent: unknown;
  await changesWith(
    page,
    {
      ...benchRunAnswers(),
      'GET /api/bench/promote': () => [200, ANSWERS['GET /api/bench/promote']],
      'POST /api/bench/promote': (request) => {
        sent = request.postDataJSON();
        return [200, ANSWERS['GET /api/bench/promote']];
      },
    },
    '/bench',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByText('Pick: claude/claude-sonnet-5-5/medium/full')).toBeVisible();
  await expect(panel.getByText('At least k = 9 runs per task would decide it.', { exact: false })).toBeVisible();
  await panel.getByRole('button', { name: 'Apply' }).click();
  const confirm = panel.getByRole('group', { name: 'Apply' });
  await accessible(page);
  await confirm.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(panel.getByText('Set the routine models in your user config.')).toBeVisible();
  expect(sent).toEqual({
    repo: 'acme/site',
    suite: 'default',
    risk: 'routine',
    changes: [
      { key: 'models.build.routine', value: [{ agent: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' }] },
    ],
  });
});

test('Add to bench takes a new suite once its name is valid', async ({ page }) => {
  let sent: unknown;
  const panel = await tasksView(page, {
    'GET /api/bench/suites': () => [200, { suites: [], findings: [] }],
    'GET /api/bench/candidate': () => [
      200,
      {
        file: '/home/owner/.config/cedarloom/bench/nightly.json',
        kind: null,
        size: 'M',
        checks: ['true'],
        reason: null,
      },
    ],
    'POST /api/bench/add': () => [200, { output: 'added acme/site#7 to the nightly suite\n' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await panel.getByRole('button', { name: 'Add to bench' }).click();
  await panel.getByLabel('Suite', { exact: true }).selectOption({ label: 'New suite' });
  const add = panel.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  const name = panel.getByLabel('Name of the new suite');
  await name.fill('-x');
  await name.blur();
  await expect(panel.getByText('A suite name starts with a letter or digit')).toBeVisible();
  await expect(add).toBeDisabled();
  await name.fill('nightly');
  await name.press('Enter');
  await expect(
    panel.getByText("The watcher's task log holds no merge of this task, so it has no tries or score."),
  ).toBeVisible();
  await add.click();
  await expect(panel.getByText('added acme/site#7 to the nightly suite')).toBeVisible();
  expect(sent).toEqual({ issue: 'acme/site#7', suite: 'nightly', scope: 'user' });
});

test('Score action shows the estimated tokens and starts nothing until confirmed', async ({ page }) => {
  const posted: unknown[] = [];
  const estimated: string[] = [];
  const panel = await tasksView(page, {
    'GET /api/score/estimate': () => [200, recordedRead('score-estimate.json')],
    'POST /api/score': () => [200, { output: 'acme-site-7-1: efficiency efficient (1, passed): Clean.\n' }],
  });
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    if (request.method() === 'GET' && pathname === '/api/score/estimate')
      estimated.push(new URLSearchParams(search).toString());
    if (request.method() === 'POST' && pathname === '/api/score') posted.push(request.postDataJSON());
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  const score = panel.getByRole('button', { name: 'Score', exact: true });
  await score.click();
  await expect(
    panel.getByText('Score acme/site#7? Estimated input tokens: 21K (output tokens are not counted).'),
  ).toBeVisible();
  await expect(panel.getByText('acme-site-7-1: efficiency, procedure-compliance (14.2K tokens)')).toBeVisible();
  await expect(panel.getByText('acme-site-7-2: efficiency (6.8K tokens)')).toBeVisible();
  expect(estimated).toEqual(['task=acme%2Fsite%237']);
  expect(posted).toEqual([]);
  await accessible(page);
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(score).toBeFocused();
  expect(posted).toEqual([]);
  await score.click();
  await panel.getByRole('button', { name: 'Run score', exact: true }).click();
  await expect(panel.getByText('acme-site-7-1: efficiency efficient (1, passed): Clean.')).toBeVisible();
  expect(estimated).toEqual(['task=acme%2Fsite%237', 'task=acme%2Fsite%237']);
  expect(posted).toEqual([{ task: 'acme/site#7' }]);
  await score.click();
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(score).toBeFocused();
  expect(estimated).toHaveLength(3);
  expect(posted).toHaveLength(1);
});

test('Score action disables confirmation when no job is due for scoring', async ({ page }) => {
  const posted: unknown[] = [];
  const panel = await tasksView(page, {
    'GET /api/score/estimate': () => [200, { task: 'acme/site#7', jobs: [], tokens: 0 }],
    'POST /api/score': () => [200, { output: '' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/score')
      posted.push(request.postDataJSON());
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await panel.getByRole('button', { name: 'Score', exact: true }).click();
  await expect(panel.getByText('Nothing to grade for acme/site#7: no due job needs scoring.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Run score', exact: true })).toBeDisabled();
  expect(posted).toEqual([]);
});

test('the Bench view says its feature is off, what it does, and turns it on in the picked scope once confirmed', async ({
  page,
}) => {
  let sent: unknown;
  let on = false;
  await changesWith(
    page,
    {
      'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
      'GET /api/features': () => [200, on ? featuresOf(true, 'user') : featuresOf(false, 'default')],
      'POST /api/features/switch': () => {
        on = true;
        return [200, { ...featuresOf(true, 'user'), findings: [] }];
      },
    },
    '/bench',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  const notice = page.getByRole('group', { name: 'The bench feature is off' });
  const empty = page.getByRole('main').getByText('cedarloom bench run', { exact: true });
  await expect(notice.getByText('cedarloom config set', { exact: false })).toBeHidden();
  // While off, the notice stands alone in place of the view.
  await expect(notice).toBeVisible();
  await expect(empty).toHaveCount(0);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await notice.getByRole('button', { name: 'Enable' }).click();
  await expect(notice.getByRole('radio', { name: /^User/ })).toBeChecked();
  await expect(notice).toContainText(USER_CONFIG);
  const project = notice.getByRole('radio', { name: /^Project/ });
  await expect(project).toBeDisabled();
  await expect(project).toHaveAccessibleDescription(/features\.bench.+project/);
  await notice.getByText('What this does').click();
  await expect(notice.getByText('cedarloom config set --scope user features.bench true')).toBeVisible();
  await notice.getByRole('radio', { name: /^Local/ }).check();
  await expect(notice.getByText('cedarloom config set --scope local features.bench true')).toBeVisible();
  await accessible(page);
  expect(sent).toBeUndefined();
  await notice.getByRole('button', { name: 'Turn it on' }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('main').locator(':focus')).toBeVisible();
  await expect(empty).toBeVisible();
  expect(sent).toEqual({ feature: 'bench', scope: 'local', on: true });
});

// Opens the command palette by its shortcut once its search field has the focus.
const openPalette = async (page: Page) => {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search views, actions, pull requests and settings' });
  await expect(search).toBeFocused();
  return { palette, search };
};

test('the command palette suggests turning on the feature of its view, asks first, and runs actions in place', async ({
  page,
}) => {
  const sent: unknown[] = [];
  await changesWith(
    page,
    {
      'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
      'GET /api/features': () => [200, featuresOf(false, 'default')],
      'POST /api/features/switch': () => [200, { ...featuresOf(true, 'user'), findings: [] }],
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused: false }], findings: [] }],
      'POST /api/watcher/pause': () => [200, { output: 'paused acme/site\n' }],
    },
    '/bench',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/session')) sent.push(request.postDataJSON());
  });
  await expect(page.getByRole('group', { name: 'The bench feature is off' })).toBeVisible();
  const { palette, search } = await openPalette(page);
  const suggested = palette.getByRole('group', { name: 'Suggested' });
  await expect(suggested.getByRole('option').first()).toHaveAccessibleName(/^Turn on bench/);
  await suggested.getByRole('option').first().click();
  const ask = palette.getByRole('group', { name: 'Turn on bench' });
  await expect(ask).toContainText(USER_CONFIG);
  await accessible(page);
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(palette.locator(':focus')).toBeVisible();
  expect(sent).toEqual([{ feature: 'bench', scope: 'user', on: true }]);
  await palette.getByRole('button', { name: 'Back to the commands' }).click();
  await expect(search).toBeFocused();
  await search.fill('> pause');
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^Pause acme\/site/);
  await page.keyboard.press('Enter');
  await expect(palette.locator(':focus')).toHaveText('paused acme/site');
  expect(sent).toEqual([{ feature: 'bench', scope: 'user', on: true }, { repo: 'acme/site' }]);
  await accessible(page);
});

test('the command palette offers Stop while the watcher runs and sends it only once confirmed', async ({ page }) => {
  const sent: unknown[] = [];
  await changesWith(page, { ...dashboards, 'POST /api/fix': () => [200, { output: 'watcher: stopped\n' }] }, '/');
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/fix')) sent.push(request.postDataJSON());
  });
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  const { palette, search } = await openPalette(page);
  await search.fill('> watcher');
  await expect(palette.getByRole('option', { name: /^Stop the watcher/ })).toBeVisible();
  await expect(palette.getByRole('option', { name: /^Start watcher/ })).toHaveCount(0);
  await search.fill('> stop');
  await page.keyboard.press('Enter');
  const ask = palette.getByRole('group', { name: 'Stop the watcher' });
  await expect(ask.getByRole('button', { name: 'Make the change' })).toBeVisible();
  await accessible(page);
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(palette.locator(':focus')).toHaveText('watcher: stopped');
  expect(sent).toEqual([{ kind: 'watcher-stop' }]);
});

test('the command palette finds pull requests after # and opens Settings at a key it finds', async ({ page }) => {
  await changesWith(
    page,
    {
      'GET /api/tasks': () => [200, { tasks: [endedTask('merged', '2026-11-19T05:10:00.000Z')] }],
      'GET /api/settings': () => [200, settingsRead],
    },
    '/',
  );
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  const { palette, search } = await openPalette(page);
  await search.fill('#');
  await expect(palette.getByRole('group', { name: 'Pull requests' }).getByRole('option')).toHaveText([/^acme\/app#20/]);
  await expect(palette.getByRole('option')).toHaveCount(1);
  await accessible(page);
  await stubOpen(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://github.com/acme/app/pull/20');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await search.fill('logdays');
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^watch\.logDays/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings\?key=watch\.logDays$/);
  await expect(page.getByRole('textbox', { name: 'Search settings' })).toHaveValue('watch.logDays');
});

test('the command palette keeps its chosen entry while Inbox rows load in front of it', async ({ page }) => {
  const overviewHeld = Promise.withResolvers<void>();
  await changesWith(
    page,
    {
      ...dashboards,
      'GET /api/overview': async () => overviewHeld.promise.then((): Reply => [200, overview]),
      'GET /api/settings': () => [200, settingsRead],
    },
    '/settings',
  );
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  const { palette } = await openPalette(page);
  const chosen = palette.getByRole('option', { selected: true });
  const before = await chosen.textContent();
  overviewHeld.resolve();
  await expect(palette.getByRole('group', { name: 'Suggested' }).getByRole('option').first()).toHaveText(/Inbox$/);
  await expect(chosen).toHaveText(before ?? '');
});

test('a feature is off notice shows the reason of a refused change, and disables a scope another layer would undo', async ({
  page,
}) => {
  const reason = 'not written: the loader refuses the result';
  let features = featuresOf(false, 'user');
  await changesWith(
    page,
    {
      'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
      'GET /api/features': () => [200, features],
      'POST /api/features/switch': () => [409, { code: 'config.refused', params: { key: 'features.bench', reason } }],
    },
    '/bench',
  );
  const notice = page.getByRole('group', { name: 'The bench feature is off' });
  await notice.getByRole('button', { name: 'Enable' }).click();
  await notice.getByRole('button', { name: 'Turn it on' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('alert')).toContainText(reason);
  await accessible(page);
  features = featuresOf(false, 'local');
  await page.reload();
  await expect(notice).toContainText('local');
  await notice.getByRole('button', { name: 'Enable' }).click();
  const user = notice.getByRole('radio', { name: /^User/ });
  await expect(user).toBeDisabled();
  await expect(user).toHaveAccessibleDescription(/features\.bench.+user.+local/);
  await expect(notice.getByRole('radio', { name: /^Local/ })).toBeChecked();
  await accessible(page);
});

// Opens the Features tab with GET/POST /api/features mocked from `initial` and sequential `replies`, collecting POST bodies.
const featuresTab = async (
  page: Page,
  initial: ReturnType<typeof featuresOf>,
  replies: ReturnType<typeof featuresOf>[],
  path = '/features',
): Promise<unknown[]> => {
  const sent: unknown[] = [];
  let current = initial;
  const next = [...replies];
  await changesWith(
    page,
    {
      'GET /api/features': () => [200, current],
      'POST /api/features/switch': () => {
        current = next.shift() ?? current;
        return [200, { ...current, findings: [] }];
      },
    },
    path,
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return sent;
};

test('the features tab of Settings groups compact rows with toggles, shows config source only when set, and switches in the chosen scope', async ({
  page,
}) => {
  const initial = featuresOf(false, 'default');
  const afterJudge = {
    ...initial,
    features: { ...initial.features, judge: { ...initial.features.judge, on: false, layer: 'user' } },
  };
  const afterScores = {
    ...afterJudge,
    features: { ...afterJudge.features, scores: { ...afterJudge.features.scores, on: true, layer: 'local' } },
  };
  const sent = await featuresTab(page, initial, [afterJudge, afterScores]);
  await expect(page).toHaveURL(/\/settings\?tab=features/);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Sessions and safety',
    'Scoring',
    'Bench and kaizen',
  ]);
  const guard = page.getByRole('group', { name: 'guard' });
  const judge = page.getByRole('group', { name: 'judge' });
  const scores = page.getByRole('group', { name: 'scores' });
  await expect(guard.getByText('Set in', { exact: false })).toHaveCount(0);
  await expect(guard.getByText('No config sets it')).toHaveCount(0);
  await expect(judge.getByText('Set in user config')).toBeVisible();
  await expect(scores.getByText('Set in local config')).toBeVisible();
  await expect(page.getByRole('group', { name: 'rules' }).getByText('Affects security')).toBeVisible();
  await expect(page.getByRole('group', { name: 'kaizen' }).getByText('Affects security')).toBeVisible();
  await expect(judge.getByText('Affects security')).toHaveCount(0);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await expect(scores.getByRole('switch', { name: 'scores' })).toBeDisabled();
  await judge.getByRole('switch', { name: 'judge' }).click();
  await expect(judge.getByRole('switch', { name: 'judge' })).not.toBeChecked();
  await page.getByRole('radio', { name: 'Local' }).check();
  await expect(scores.getByRole('switch', { name: 'scores' })).toBeEnabled();
  await scores.getByRole('switch', { name: 'scores' }).click();
  await expect(scores.getByRole('switch', { name: 'scores' })).toBeChecked();
  expect(sent).toEqual([
    { feature: 'judge', scope: 'user', on: false },
    { feature: 'scores', scope: 'local', on: true },
  ]);
});

test("the features tab of Settings shows a feature's automatic part under it and switches it in the user config alone", async ({
  page,
}) => {
  const before = featuresOf(true, 'user');
  const after = {
    ...before,
    features: {
      ...before.features,
      bench: { ...before.features.bench, parts: [{ key: 'bench.auto', on: true, default: false, layer: 'user' }] },
    },
  };
  const sent = await featuresTab(page, before, [after], '/settings?tab=features');
  const auto = page.getByRole('group', { name: 'bench.auto' });
  const toggle = auto.getByRole('switch', { name: 'bench.auto' });
  await page.getByRole('radio', { name: 'Local' }).check();
  await expect(toggle).toBeDisabled();
  await page.getByRole('radio', { name: 'User' }).check();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(sent).toEqual([{ feature: 'bench', part: 'bench.auto', scope: 'user', on: true }]);
});

test('the features tab of Settings asks for confirmation before turning off a security-affecting feature', async ({
  page,
}) => {
  const before = featuresOf(false, 'default');
  const after = {
    ...before,
    features: { ...before.features, guard: { ...before.features.guard, on: false, layer: 'user' } },
  };
  const sent = await featuresTab(page, before, [after], '/settings?tab=features');
  const guard = page.getByRole('group', { name: 'guard' });
  const toggle = guard.getByRole('switch', { name: 'guard' });
  await toggle.click();
  expect(sent).toEqual([]);
  await expect(toggle).toBeChecked();
  const confirm = guard.getByRole('group', { name: 'Confirm the change' });
  await expect(confirm.getByText('cedarloom config set --scope user features.guard false')).toBeVisible();
  await expect(confirm.locator(':focus')).toContainText('affects security');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(sent).toEqual([]);
  await toggle.click();
  await confirm.getByRole('button', { name: 'Turn guard off' }).click();
  await expect(toggle).not.toBeChecked();
  await expect(guard.locator(':focus')).toBeVisible();
  expect(sent).toEqual([{ feature: 'guard', scope: 'user', on: false }]);
});

// The settings as GET /api/settings answers them for the clone of acme/app, from cedarloom's config schema.
const settingsSchema = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/config-schema.json', import.meta.url), 'utf8'),
) as unknown;
const settingsRead = {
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

test('settings: All settings shows the settings of a scope, with the config that decides each and its secrets hidden', async ({
  page,
}) => {
  await changesWith(page, { 'GET /api/settings': () => [200, settingsRead] }, '/settings');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('All settings');
  await expect(page.getByRole('tab')).toHaveText([
    'All settings',
    'Features',
    'Agents',
    'Config',
    'Shortcuts',
    'Extensions',
  ]);
  await expect(page.getByRole('radio', { name: /^Project/ })).toBeEnabled();
  await expect(page.getByRole('group', { name: 'notify.ntfy' })).toContainText(
    'its value is a secret and stays hidden',
  );
  const merge = page.getByRole('group', { name: 'merge', exact: true }).last();
  await expect(merge).toContainText('Your user config decides it.');
  await expect(merge.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await merge.getByRole('switch', { name: 'merge' }).click();
  await expect(merge.getByRole('button', { name: 'Save' })).toBeVisible();
  await page.getByLabel('Only set in this config').click();
  await expect(page.getByRole('group', { name: 'daysKept' })).toHaveCount(0);
  await page.getByLabel('Only set in this config').click();
  await page.getByLabel('Search settings').fill('logDays');
  await expect(page.getByRole('group', { name: 'watch.logDays' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'notify.ntfy' })).toHaveCount(0);
  await page.getByLabel('Search settings').fill('');
  await accessibleInBoth(page);
});

test('settings: the repository picked reads its clone, and without one only the user config can be changed', async ({
  page,
}) => {
  const repos = [
    { repo: 'acme/app', paused: false, clone: '/home/sam/src/app' },
    { repo: 'acme/site', paused: false, clone: null },
  ];
  await changesWith(
    page,
    {
      'GET /api/watcher/repos': () => [200, { repos, findings: [] }],
      'GET /api/settings': () => [200, { ...settingsRead, repo: null }],
      'GET /api/settings?clone=acme/app': () => [200, settingsRead],
    },
    '/settings',
  );
  const repository = page.getByLabel('Repository', { exact: true });
  await expect(repository).toHaveValue('');
  await expect(repository.locator('option')).toHaveCount(2);
  expect(
    await repository.locator('option').evaluateAll((options) => options.map((option) => option.getAttribute('value'))),
  ).toEqual(['', 'acme/app']);
  await expect(page.getByRole('radio', { name: /^Project/ })).toBeDisabled();
  await repository.selectOption('acme/app');
  await expect(page).toHaveURL(/[?&]clone=acme%2Fapp/);
  await expect(page.getByRole('radio', { name: /^Project/ })).toBeEnabled();
});

// The settings view with each POST answered by the next of `answers`, and the bodies of the POSTs it sent.
const settingsWith = async (page: Page, answers: Reply[]): Promise<unknown[]> => {
  const sent: unknown[] = [];
  const post = (): Reply => answers.shift() ?? [500, {}];
  await changesWith(page, { 'GET /api/settings': () => [200, settingsRead], 'POST /api/settings': post }, '/settings');
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return sent;
};

test('settings: a refused Save or Remove keeps the text entered, after asking as the setting affects merging', async ({
  page,
}) => {
  const reason = 'watch.logDays: must be at least 1';
  const refused: Reply = [409, { code: 'config.refused', params: { key: 'watch.logDays', reason } }];
  const sent = await settingsWith(page, [refused, refused]);
  const logDays = page.getByRole('group', { name: 'watch.logDays' });
  await logDays.getByLabel('watch.logDays').fill('0');
  await logDays.getByRole('button', { name: 'Save' }).click();
  await expect(logDays.getByRole('group', { name: 'Confirm the change' })).toContainText(
    'It affects security and merging.',
  );
  await expect(logDays.getByLabel('watch.logDays')).toBeDisabled();
  await logDays.getByRole('button', { name: 'Make the change' }).click();
  await expect(logDays.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays')).toHaveValue('0');
  await logDays.getByRole('button', { name: 'Remove' }).click();
  await expect(logDays.getByRole('group', { name: 'Confirm the change' })).toContainText('This removes watch.logDays');
  await logDays.getByRole('button', { name: 'Make the change' }).click();
  await expect(logDays.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays')).toHaveValue('0');
  expect(sent).toEqual([
    { path: ['watch', 'logDays'], scope: 'user', value: 0 },
    { path: ['watch', 'logDays'], scope: 'user', value: null },
  ]);
});

test('settings: a change that affects security asks first, then says it is saved', async ({ page }) => {
  const user = { ...settingsRead.values.user, workerPermissionMode: 'dontAsk' };
  const sent = await settingsWith(page, [[200, { ...settingsRead, values: { ...settingsRead.values, user } }]]);
  const mode = page.getByRole('group', { name: 'workerPermissionMode', exact: true }).last();
  await mode.getByLabel('workerPermissionMode').selectOption('dontAsk');
  await mode.getByRole('button', { name: 'Save' }).click();
  await expect(mode.getByRole('group', { name: 'Confirm the change' })).toContainText(
    'This sets workerPermissionMode to "dontAsk" in your user config. It affects security.',
  );
  await accessible(page);
  await mode.getByRole('button', { name: 'Make the change' }).click();
  await expect(mode.getByRole('status')).toHaveText('Saved workerPermissionMode in the user config.');
  expect(sent).toEqual([{ path: ['workerPermissionMode'], scope: 'user', value: 'dontAsk' }]);
});

test('settings: /config and /agents lead to their tabs of Settings', async ({ page }) => {
  await changesWith(
    page,
    { 'GET /api/config': () => [200, compared], 'GET /api/agents': () => [200, agents] },
    '/config',
  );
  await expect(page).toHaveURL(/\/settings\?tab=config/);
  await expect(page.getByRole('tablist').first().getByRole('tab', { selected: true })).toHaveText('Config');
  await expect(page.getByRole('tablist', { name: 'Agents' })).toBeVisible();
  await accessibleInBoth(page);
  await page.goto(new URL('/agents', url).href);
  await expect(page).toHaveURL(/\/settings\?tab=agents/);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Agents');
  await expect(page.getByRole('group', { name: 'light' })).toBeVisible();
  await accessibleInBoth(page);
});

test('the folded views lead to the tab that holds them now, a link to the choices with its window and risk', async ({
  page,
}) => {
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/report': () => [200, usageAnswer] }, '/queue');
  // The address the browser shows after `path` opens is the view's path and search values, in any order, with its tab.
  const leads = async (path: string, address: [string, Record<string, string>], view: string, tab: string) => {
    await page.goto(new URL(path, url).href);
    await expect
      .poll(() => {
        const { pathname, searchParams } = new URL(page.url());
        return [pathname, Object.fromEntries(searchParams)];
      })
      .toEqual(address);
    await expect(viewLink(page, view)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('main').getByRole('tab', { selected: true })).toHaveText(tab);
  };
  await leads('/queue', ['/board', { tab: 'queue' }], 'Board', 'Queue');
  await leads('/steps', ['/board', { tab: 'steps' }], 'Board', 'Owner steps');
  await leads('/usage', ['/cost', { tab: 'usage' }], 'Cost', 'Usage report');
  await leads('/shortcuts', ['/settings', { tab: 'shortcuts' }], 'Settings', 'Shortcuts');
  const choices = { tab: 'choices', since: '24h', risk: 'critical' };
  await leads('/choices?since=24h&risk=critical', ['/kaizen', choices], 'Kaizen', 'Choices made for you');
});

// The flow of the 7 days to 2026-12-03 12:00 UTC, as the use case reads it from the fixtures of cedarloom measures and tasks.
const noJobs = { build: 0, fix: 0, 'follow-up': 0, conflict: 0 };
const flowDay = (day: string, open = 0, merged = 0, jobs = {}) => ({
  day,
  opened: open,
  merged,
  reverted: 0,
  jobs: { ...noJobs, ...jobs },
});
const flow = {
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

test('the Metrics view shows the flow tiles and charts of a window, and the refusal of another', async ({ page }) => {
  const asked: (string | null)[] = [];
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom measures --json --since 30d', exitCode: 1, message: null },
  };
  page.on('request', (request) => {
    const sent = new URL(request.url());
    if (sent.pathname === '/api/metrics') asked.push(sent.searchParams.get('since'));
  });
  let answered = 0;
  await changesWith(page, { 'GET /api/metrics': () => (answered++ === 0 ? [200, flow] : [502, failed]) }, '/metrics');
  const panel = page.getByRole('main');
  const tiles = [
    'Median claim to pull request1.5 h',
    'Median pull request to owner23.5 h',
    'Median owner to merge6 h',
    'Median claim to merge31 h',
    'Owner touches2',
    'Reverted0%',
    'Fixed after merge25%',
  ];
  await Promise.all(tiles.map((tile) => expect(panel).toContainText(tile)));
  // The charts start at the window's first day with activity.
  await expectTips(page, panel.getByRole('img', { name: 'Pull requests per day' }), [
    '2026-11-30Opened1Merged0',
    '2026-12-01Opened0Merged1',
    '2026-12-02Opened0Merged0',
    '2026-12-03Opened0Merged0',
  ]);
  await expectTips(page, panel.getByRole('img', { name: 'Jobs per day by kind' }), [
    '2026-11-30Build1Fix0Follow-up0Conflict0',
    '2026-12-01Build0Fix0Follow-up1Conflict0',
    '2026-12-02Build1Fix0Follow-up0Conflict0',
    '2026-12-03Build0Fix0Follow-up0Conflict0',
  ]);
  await panel.getByRole('img', { name: 'Jobs per day by kind' }).blur();
  // The review bots, then the days with activity.
  await expect(panel.getByRole('table').first().locator('tbody tr')).toHaveText(['review-bot[bot]475%']);
  await expect(panel.getByRole('table').last().locator('tbody tr')).toHaveText([
    '2026-12-02001000',
    '2026-12-01010010',
    '2026-11-30101000',
  ]);
  await inBothSchemes(page, 'metrics');
  await panel.getByLabel('Window').selectOption({ label: 'Last 30 days' });
  await expect(panel.getByRole('alert')).toHaveText(
    'cedarloom measures --json --since 30d stopped with exit code 1. Run it in a terminal to see why.Try again',
  );
  expect(asked).toEqual(['7d', '30d']);
});

test('the Metrics view shows the revert rate per day, none on a day without a merged change', async ({ page }) => {
  await changesWith(page, { 'GET /api/metrics': () => [200, flow] }, '/metrics');
  await expectTips(page, page.getByRole('main').getByRole('img', { name: 'Revert rate per day' }), [
    '2026-11-30Revertednone',
    '2026-12-01Reverted0%',
    '2026-12-02Revertednone',
    '2026-12-03Revertednone',
  ]);
});

test('the Metrics view shows where task time went when waits are present', async ({ page }) => {
  const byDay: Record<string, { active: number; queue: number; owner: number; ci: number; limit: number }> = {
    '2026-12-01': { active: 25.25, queue: 1.5, owner: 5, ci: 0.75, limit: 0.5 },
    '2026-12-02': { active: 1, queue: 0, owner: 0, ci: 0, limit: 0 },
  };
  const waitedFlow = {
    ...flow,
    waits: {
      totals: { active: 26.25, queue: 1.5, owner: 5, ci: 0.75, limit: 0.5 },
      days: flow.days.map(({ day }) => ({
        day,
        hours: byDay[day] ?? { active: 0, queue: 0, owner: 0, ci: 0, limit: 0 },
      })),
      longest: [
        { repo: 'acme/site', issue: 7, pr: 9, wait: 7.75, waits: { queue: 1.5, owner: 5, ci: 0.75, limit: 0.5 } },
      ],
    },
  };
  await changesWith(page, { 'GET /api/metrics': () => [200, waitedFlow] }, '/metrics');
  const panel = page.getByRole('main');
  const summary = '34 h total: 26.3 h active, 1.5 h queued, 5 h on owner, 0.8 h in CI, 0.5 h on usage limit.';
  await expect(panel.getByRole('heading', { name: 'Where the time went' })).toBeVisible();
  await expect(panel.getByRole('img', { name: summary })).toBeVisible();
  await expect(panel).toContainText(summary);
  await expectTips(page, panel.getByRole('img', { name: 'Hours per day by cause' }), [
    '2026-12-01Active25.3 hQueue1.5 hOwner5 hCI0.8 hUsage limit0.5 h',
    '2026-12-02Active1 hQueue0 hOwner0 hCI0 hUsage limit0 h',
    '2026-12-03Active0 hQueue0 hOwner0 hCI0 hUsage limit0 h',
  ]);
  await expect(panel.getByRole('link', { name: 'acme/site#9' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/pull/9',
  );
  await expect(panel.getByRole('table').first().locator('tbody tr')).toHaveText(['acme/site#97.8 h1.5 h5 h0.8 h0.5 h']);
  await accessibleInBoth(page);
});

// The recorded output of a cedarloom read of use-cases' fixtures.
const recordedRead = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8'));
const kaizenAnswers: Answers = {
  'GET /api/scores': () => [200, recordedRead('scores.json')],
  'GET /api/improvements': () => [200, recordedRead('improvements.json')],
  'GET /api/mishaps': () => [200, recordedRead('mishaps.json')],
};

// The proposals of the fixture, the first with markup in its title, each one an answer named in the status it left, and the POSTs the Proposals tab sends.
const proposalsOn = async (page: Page, answers: Answers = {}) => {
  // Fixed clock so each proposal's relative age matches the committed baselines across runs.
  await page.clock.setFixedTime(new Date('2026-12-17T12:00:00.000Z'));
  const { proposals } = ProposalList.parse(recordedRead('proposals.json'));
  const [first, ...rest] = proposals;
  const listed = [{ ...first, title: 'Retry the <b>flaky</b> checkout test' }, ...rest];
  const sent: [string, unknown][] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  // The status each answer of 200 left, a filing's by default, recorded before the answer leaves, so the reread it starts lists it.
  const done = new Map<unknown, unknown>();
  const recorded = Object.entries(answers).map(([key, answer]) => [
    key,
    async (request: Request): Promise<Reply> => {
      const reply = await (answer ?? (() => [404, null]))(request);
      const [status, body] = reply;
      if (status === 200 && typeof body === 'object' && body !== null && 'id' in body) {
        done.set(body.id, 'status' in body ? body.status : 'filed');
      }
      return reply;
    },
  ]);
  const now = '2026-12-17T12:00:00.000Z';
  const all = () =>
    listed.map((proposal) => {
      const status = done.get(proposal.id);
      return status === undefined ? proposal : Object.assign(structuredClone(proposal), { status, updatedAt: now });
    });
  await changesWith(
    page,
    { 'GET /api/proposals': () => [200, { proposals: all() }], ...Object.fromEntries(recorded) },
    '/kaizen?tab=proposals',
  );
  return { panel: page.getByRole('main'), sent };
};

test("kaizen proposals: the tab lists only the proposals of the filter's repositories", async ({ page }) => {
  const { panel } = await proposalsOn(page);
  await page.goto(new URL('/kaizen?tab=proposals&repo=acme/app', url).href);
  await expect(panel).toContainText('Filtered to acme/app');
  await expect(panel.getByRole('article', { name: 'Retry the <b>flaky</b> checkout test' })).toHaveCount(0);
  await expect(panel.getByRole('article', { name: 'Drop the CSV export that no screen links to' })).toBeVisible();
});

test('kaizen proposals: the tab lists each open proposal as text, and File asks before it opens the issue', async ({
  page,
}) => {
  const filed = { id: '3f9a1c0b7d2e', repo: 'acme/site', issue: 90, url: 'https://github.com/acme/site/issues/90' };
  const { panel, sent } = await proposalsOn(page, { 'POST /api/proposals/file': () => [200, filed] });
  const card = panel.getByRole('article', { name: 'Retry the <b>flaky</b> checkout test' });
  await expect(card.getByRole('heading')).toHaveText('Retry the <b>flaky</b> checkout test');
  await expect(card).toContainText('acme/siteFrom kaizen');
  await expect(card.locator('time')).toHaveAttribute('datetime', '2026-12-01T09:12:00.000Z');
  await expect(card).toContainText('Why: Four fix jobs this week started');
  await expect(card).toContainText('Impact: Saves about 40 minutes of fix work a week.');
  await expect(card).toContainText('Evidence: acme/site#71, acme/site#74');
  await expect(panel.getByRole('article', { name: 'Drop the CSV export that no screen links to' })).toContainText(
    'Drops scope',
  );
  await inBothSchemes(page, 'proposals');
  await card.getByRole('button', { name: 'File as issue' }).click();
  const dialog = page.getByRole('dialog', { name: 'File as issue: Retry the <b>flaky</b> checkout test' });
  await expect(dialog).toContainText('This opens a new issue in acme/site');
  await expect(dialog).toContainText('Run the checkout e2e test a second time');
  expect(sent).toEqual([]);
  await dialog.getByRole('button', { name: 'File the issue' }).click();
  await expect(dialog.getByRole('link', { name: 'acme/site#90' })).toHaveAttribute('href', filed.url);
  expect(sent).toEqual([['/api/proposals/file', { id: '3f9a1c0b7d2e' }]]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  // Filed, the card keeps its slot as Approved until the tab opens again.
  await expect(card).toContainText('Approved');
  await expect(card.getByRole('button', { name: 'File as issue' })).toBeHidden();
  await page.reload();
  await expect(panel.getByRole('article')).toHaveCount(1);
  await panel.getByRole('checkbox', { name: 'Show resolved (1)' }).check();
  await expect(card).toContainText('Approved');
  await expect(card.getByRole('button', { name: 'Restore' })).toBeHidden();
});

test('kaizen proposals: Dismiss asks why, shows a refusal, keeps the dismissed proposal in its slot, and Restore opens it again', async ({
  page,
}) => {
  const refused = {
    code: 'command.failed',
    params: {
      command: 'cedarloom proposals dismiss 8c41e2a95b07 --json',
      exitCode: 1,
      message: 'proposal 8c41e2a95b07 is already filed',
    },
  };
  let refuse = true;
  const { panel, sent } = await proposalsOn(page, {
    'POST /api/proposals/dismiss': () =>
      refuse ? [502, refused] : [200, { id: '8c41e2a95b07', status: 'dismissed', type: 'fixed' }],
    'POST /api/proposals/restore': () => [200, { id: '8c41e2a95b07', status: 'open' }],
  });
  const card = panel.getByRole('article', { name: 'Drop the CSV export that no screen links to' });
  await expect(card).toContainText('5d0b7e31c4a9');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dismiss: Drop the CSV export that no screen links to' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual([]);
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('proposal 8c41e2a95b07 is already filed');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  refuse = false;
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await dialog.getByRole('radio', { name: 'Already fixed: propose it again if it comes back' }).check();
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(card).toContainText('Dismissed');
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card.getByRole('button', { name: 'Dismiss' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/proposals/dismiss', { id: '8c41e2a95b07', type: 'wontfix' }],
    ['/api/proposals/dismiss', { id: '8c41e2a95b07', type: 'fixed' }],
    ['/api/proposals/restore', { id: '8c41e2a95b07' }],
  ]);
});

test('kaizen: /scores leads to Kaizen, which plots each scorer pass rate per day and lists the failed runs and the ranked causes', async ({
  page,
}) => {
  const asked: [string | null, string[]][] = [];
  page.on('request', (request) => {
    const sent = new URL(request.url());
    if (sent.pathname === '/api/scores') asked.push([sent.searchParams.get('since'), sent.searchParams.getAll('repo')]);
  });
  await changesWith(page, kaizenAnswers, '/scores?repo=acme/app');
  await expect(page).toHaveURL(/\/kaizen\?repo=acme(%2F|\/)app$/);
  await expect(viewLink(page, 'Kaizen')).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('main');
  await expectKaizenScores(page, panel);
  await inBothSchemes(page, 'kaizen');
  await panel.getByLabel('Window').selectOption({ label: 'Last 30 days' });
  await expect(panel.getByRole('table').first().locator('tbody tr')).toHaveCount(2);
  expect(asked).toEqual([
    ['7d', ['acme/app']],
    ['30d', ['acme/app']],
  ]);
});

// The pass rates, failed runs and ranked causes of the recorded scores and improvements.
const expectKaizenScores = async (page: Page, panel: Locator): Promise<void> => {
  await expect(panel.getByRole('listitem').filter({ hasText: 'Scorer tokens' })).toHaveText(
    'Scorer tokens56K48.2K input, 1.4K output, 6.4K cache write (1 run unread)',
  );
  await expect(panel.getByRole('listitem').filter({ hasText: 'Tune tokens' })).toHaveText(
    'Tune tokens23.4K19.5K input, 2.1K output, 1.8K cache write',
  );
  await expectTips(page, panel.getByRole('img', { name: 'Pass rate of efficiency per day' }), [
    '2026-12-07efficiencynone',
    '2026-12-08efficiency75%',
    '2026-12-09efficiency100%',
    '2026-12-10efficiencynone',
    '2026-12-11efficiency50%',
    '2026-12-12efficiencynone',
    '2026-12-13efficiencynone',
    '2026-12-14efficiencynone',
  ]);
  await panel.getByRole('img', { name: 'Pass rate of efficiency per day' }).blur();
  await expect(panel.getByRole('img', { name: 'Pass rate of procedure-compliance per day' })).toBeVisible();
  const table = (index: number) => panel.getByRole('table').nth(index).locator('tbody tr');
  await expect(table(0)).toHaveText(['efficiency11982%', 'procedure-compliance6467%']);
  await expect(table(1)).toHaveCount(4);
  await expect(table(1).nth(0).getByRole('link', { name: 'acme/app#42' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/42',
  );
  await expect(table(1).nth(2)).toContainText('local session');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Proposals' })).toHaveText('Proposals2');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Open issues' })).toHaveText('Open issues1');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Closed issues' })).toHaveText('Closed issues1');
  await expect(table(2).locator('td:first-child')).toHaveText([
    'gate skipped before push',
    'repeated failing command',
    'unchanged files reread',
  ]);
  await expect(table(2).nth(0).getByRole('link', { name: '#1310 open' })).toHaveAttribute(
    'href',
    'https://github.com/acme/kaizen/issues/1310',
  );
};

// The Mishaps tab's tiles, then each ranked cause's cell after its pick.
const expectMishaps = async (panel: Locator, [week, fortnight]: [number, number], causes: string[]): Promise<void> => {
  const tile = (name: string) => panel.getByRole('listitem').filter({ hasText: name });
  await expect(tile('Seen in the last 7 days')).toHaveText(`Seen in the last 7 days${String(week)}`);
  await expect(tile('Seen in the last 14 days')).toHaveText(`Seen in the last 14 days${String(fortnight)}`);
  await expect(panel.getByRole('table').locator('tbody tr td:nth-child(2)')).toHaveText(causes);
};

test('mishaps: /mishaps leads to the Mishaps tab of Kaizen, which ranks the causes by their Seen lines and narrows them to the filter', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-14T12:00:00.000Z') });
  await changesWith(page, kaizenAnswers, '/mishaps');
  await expect(page).toHaveURL(new URL('/kaizen?tab=mishaps', url).href);
  const panel = page.getByRole('main');
  await expect(panel.getByRole('tab', { name: 'Mishaps' })).toHaveAttribute('aria-selected', 'true');
  await expectMishaps(
    panel,
    [24, 26],
    [
      'ci-job-red-on-three-pull-requests',
      'background-timeout-default',
      'issue-started-before-precondition-met',
      'test-timeouts-under-host-load',
      'spec-allows-stopgap-over-native',
    ],
  );
  const row = (cause: string) => panel.getByRole('row', { name: new RegExp(cause) });
  await expect(row('ci-job-red').getByRole('img')).toHaveAccessibleName(
    'Per day of the last 14: 0, 0, 0, 0, 0, 0, 0, 0, 2, 5, 0, 4, 5, 3',
  );
  await expect(row('test-timeouts')).toHaveText(
    /^test-timeouts-under-host-loadFailureDone on 2026-11-01117.*1\.30\.3Mark seen/,
  );
  await expect(row('issue-started')).toHaveText(
    /^issue-started-before-precondition-metFailureAccepted on 2026-12-05123.*0\.5–noneMark seen/,
  );
  await inBothSchemes(page, 'mishaps');
  await page.goto(new URL('/kaizen?tab=mishaps&repo=acme/app', url).href);
  await expect(panel).toContainText(
    'Filtered to acme/app: the counts and lists cover 17 of 35 items. 6 items without a repository are hidden.',
  );
  await expectMishaps(
    panel,
    [12, 12],
    ['ci-job-red-on-three-pull-requests', 'test-timeouts-under-host-load', 'background-timeout-default'],
  );
  await expect(row('test-timeouts')).toHaveText(/116.*10\.3Mark seen/);
  await panel.getByRole('tab', { name: 'Scores' }).click();
  await expect(page).toHaveURL(/\/kaizen\?repo=acme(%2F|\/)app$/);
  await expect(panel.getByRole('img', { name: 'Pass rate of efficiency per day' })).toBeVisible();
});

test('a chart tooltip names each series value on hover and keyboard focus, and Cost and Metrics pass axe with one open', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await changesWith(page, { 'GET /api/cost': () => [200, cost], 'GET /api/metrics': () => [200, flow] }, '/cost');
  const panel = page.getByRole('main');
  const tip = page.getByRole('tooltip');
  const bars = panel.getByRole('img', { name: 'Tokens per merged change per agent and day' });
  // Focus opens the newest period; the arrow keys step to the others.
  await bars.focus();
  await expect(tip).toHaveText('2026-12-09claude-code1.9Mcodex0');
  await bars.press('ArrowLeft');
  await expect(tip).toHaveText('2026-12-08claude-code1.2Mcodex62.5K');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await bars.press('Escape');
  await expect(tip).toHaveCount(0);
  await bars.blur();
  // The pointer over the middle of the three periods opens it.
  await bars.hover();
  await expect(tip).toHaveText('2026-12-08claude-code1.2Mcodex62.5K');
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  await viewLink(page, 'Metrics').click();
  const pulls = panel.getByRole('img', { name: 'Pull requests per day' });
  await pulls.focus();
  await expect(tip).toHaveText('2026-12-03Opened0Merged0');
  await pulls.press('Home');
  await expect(tip).toHaveText('2026-11-30Opened1Merged0');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
});

test('Cost lists its periods newest first, folds the empty ones and opens the period jobs under its row', async ({
  page,
}) => {
  const parsed = CostReport.shape.periods.parse(cost.periods);
  const [first] = parsed;
  const quiet = {
    ...first,
    merges: 0,
    firstTryRate: 0,
    tokensPerMerge: 0,
    tokensPerMergeByAgent: {},
    runs: { tasks: 0, jobs: 0, tokensUnread: 0, withOwner: 0 },
    window: { since: '2026-12-06T00:00:00.000Z', until: '2026-12-07T00:00:00.000Z' },
  };
  const answer = { ...cost, periods: [quiet, ...parsed] };
  await changesWith(page, { 'GET /api/cost': () => [200, answer] }, '/cost');
  const panel = page.getByRole('main');
  const periods = panel.getByRole('table').first();
  // The rows of the periods table, without those of a table opened in it.
  const rows = periods.locator(':scope > tbody > tr');
  await expect(rows.locator(':scope > td:first-child')).toHaveText(['2026-12-09', '2026-12-08', '2026-12-07']);
  await panel.getByRole('button', { name: 'Show empty periods (1)' }).click();
  await expect(rows.locator(':scope > td:first-child')).toHaveText([
    '2026-12-09',
    '2026-12-08',
    '2026-12-07',
    '2026-12-06',
  ]);
  const opener = panel.getByRole('button', { name: '2026-12-08' });
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await opener.click();
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  // The jobs open in the row right under the period's.
  await expect(rows.nth(2).getByRole('heading', { name: 'Jobs of 2026-12-08, most tokens first' })).toBeVisible();
  await expect(rows.nth(2).getByRole('table').locator('tbody tr').first()).toContainText('acme/app#115');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await opener.click();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await expect(panel.getByRole('heading', { name: /^Jobs of / })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Hide empty periods' }).click();
  await expect(rows).toHaveCount(3);
});

test('Cost and Metrics ask the server for the chosen repositories and say what their figures cover', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  const asked: string[] = [];
  page.on('request', (request) => {
    const sent = new URL(request.url());
    if (['/api/cost', '/api/metrics'].includes(sent.pathname)) asked.push(`${sent.pathname}${sent.search}`);
  });
  await changesWith(
    page,
    { 'GET /api/cost': () => [200, cost], 'GET /api/metrics': () => [200, flow] },
    '/cost?repo=acme/site',
  );
  const panel = page.getByRole('main');
  await viewLink(page, 'Metrics').click();
  await filterButton(page).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(panel).not.toContainText('Filtered to');
  // Metrics holds nothing per repository: its repositories go without a count; Cost counts the window's tasks of each.
  await expect.poll(() => asked).toContain('/api/metrics?since=7d');
  await expect(panel.getByRole('table').last().locator('tbody tr')).toHaveCount(3);
  await filterButton(page).click();
  await expect.poll(() => filterOptions(page)).toEqual(['acme, all its repositories', 'acme/app', 'acme/site']);
  await page.keyboard.press('Escape');
  await viewLink(page, 'Cost').click();
  await expect.poll(() => asked).toContain('/api/cost?since=7d&by=day');
  await expect(panel.getByRole('table').first().locator('tbody tr')).toHaveCount(3);
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme 23 items, all its repositories', 'acme/app 22 items', 'acme/site 1 item']);
  await page.keyboard.press('Escape');
  await expect
    .poll(() => asked)
    .toEqual([
      '/api/cost?since=7d&by=day&repo=acme%2Fsite',
      '/api/metrics?since=7d&repo=acme%2Fsite',
      '/api/metrics?since=7d',
      '/api/cost?since=7d&by=day',
    ]);
  await accessible(page);
});

test('the Config and Owner steps views show what cedarloom prints, with editable settings and copyable commands', async ({
  page,
}) => {
  await changesWith(page, machine, '/config');
  const monitor = page.getByRole('group', { name: 'features.monitor' });
  await expect(monitor.getByRole('switch', { name: 'features.monitor' })).toBeChecked();
  await expect(monitor.getByRole('button', { name: 'Set recommended for features.monitor' })).toBeVisible();
  await accessible(page);
  await opened(page, '/board?tab=steps', 'Board');
  await expect(page.getByText('gh pr merge 12')).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' })).toBeVisible();
  await expect(page.getByText('cedarloom todo --script owner-steps.sh')).toBeVisible();
  await inBothSchemes(page, 'steps');
});

test('an Owner step with an open question posts the pressed option as the answer to that question', async ({
  page,
}) => {
  const sent: unknown[] = [];
  const asked = {
    kind: 'owner-issue',
    target: 'acme/docs#9',
    reason: 'labeled cl:needs-decision: week start',
    page: 'https://github.com/acme/docs/issues/9',
    question: {
      id: 'IC_kwDOA1b2',
      options: [
        { letter: 'A', label: 'Keep Sunday', recommended: true },
        { letter: 'B', label: 'Start on Monday' },
      ],
    },
  };
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/todo': () => [200, { steps: [asked], findings: [] }],
      'POST /api/answer': () => [200, { output: 'acme/docs#9: answered B (Start on Monday)\n' }],
    },
    '/board?tab=steps',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/answer')) sent.push(request.postDataJSON());
  });
  const options = page.getByRole('group', { name: 'Answer options for acme/docs#9' });
  await expect(options.getByRole('button', { name: 'A: Keep Sunday (recommended)' })).toBeVisible();
  await accessible(page);
  await options.getByRole('button', { name: 'B: Start on Monday' }).click();
  await expect(page.getByText('acme/docs#9: answered B (Start on Monday)')).toBeVisible();
  expect(sent).toEqual([{ target: 'acme/docs#9', letter: 'B', question: 'IC_kwDOA1b2' }]);
  await expect(options.getByRole('button', { name: 'A: Keep Sunday (recommended)' })).toBeDisabled();
});

test('an Owner step shows a refused answer in its row and reads the steps again', async ({ page }) => {
  const step = {
    kind: 'owner-issue',
    target: 'acme/docs#9',
    reason: 'r',
    page: 'https://github.com/acme/docs/issues/9',
  };
  const first = { id: 'IC_kwDOA1b2', options: [{ letter: 'A', label: 'Keep Sunday' }] };
  const newer = { id: 'IC_kwDOA1c3', options: [{ letter: 'A', label: 'Start on Monday' }] };
  let question = first;
  const command = 'cedarloom answer acme/docs#9 A --question IC_kwDOA1b2';
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/todo': () => [200, { steps: [{ ...step, question }], findings: [] }],
      'POST /api/answer': () => {
        question = newer;
        return [502, { code: 'command.failed', params: { command, exitCode: 1, message: 'a newer question exists' } }];
      },
    },
    '/board?tab=steps',
  );
  const options = page.getByRole('group', { name: 'Answer options for acme/docs#9' });
  await options.getByRole('button', { name: 'A: Keep Sunday' }).click();
  await expect(page.getByText(`${command} stopped with exit code 1: a newer question exists`)).toBeVisible();
  await expect(options.getByRole('button', { name: 'A: Start on Monday' })).toBeEnabled();
  await accessible(page);
});

const editableCompare = {
  rows: [
    { agent: 'claude-code', key: 'version', suggested: '0.41.0', actual: '0.41.0', state: 'match' },
    { agent: 'claude-code', key: 'features.judge', suggested: false, actual: true, state: 'differs' },
    { agent: 'claude-code', key: 'features.kaizen', suggested: false, actual: true, state: 'differs' },
    { agent: 'claude-code', key: 'mode', suggested: 'here', actual: 'away', state: 'differs' },
    { agent: 'claude-code', key: 'daysKept', suggested: 7, actual: 14, state: 'differs' },
    { agent: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust hooks in Codex' },
    {
      agent: 'opencode',
      key: 'installed',
      suggested: true,
      actual: false,
      state: 'missing',
      fix: 'opencode plugin add cedarloom',
    },
  ],
};

const appliedChange = (path: string, body: unknown): [string, unknown] | null => {
  if (typeof body !== 'object' || body === null) return null;
  if (path === '/api/features/switch' && 'feature' in body && 'on' in body) {
    return [`features.${String(body.feature)}`, body.on];
  }
  if (path === '/api/settings' && 'path' in body && Array.isArray(body.path) && 'value' in body) {
    return [body.path.map(String).join('.'), body.value];
  }
  return null;
};

type EditableRow = {
  agent: string;
  key: string;
  suggested: unknown;
  actual: unknown;
  state: string;
  fix?: string;
  set?: { scope: 'user' | 'local' | 'project'; key: string; value: unknown };
};

// Opens the Config tab with editable settings, mocked write routes, and recorded POST requests.
const editableConfig = async (
  page: Page,
  initial: EditableRow[] = editableCompare.rows,
): Promise<{ path: string; body: unknown }[]> => {
  const sent: { path: string; body: unknown }[] = [];
  const rows: EditableRow[] = structuredClone(initial);
  await changesWith(
    page,
    {
      'GET /api/config': () => [200, { rows }],
      'GET /api/settings': () => [200, settingsRead],
      'GET /api/watcher/repos': () => [
        200,
        { repos: [{ repo: 'acme/app', paused: false, clone: '/home/sam/src/app' }], findings: [] },
      ],
      // Only a write to the picked clone gets an answer.
      'POST /api/features/switch?clone=acme/app': () => [200, { ...featuresOf(false, 'default'), findings: [] }],
      'POST /api/settings?clone=acme/app': () => [200, settingsRead],
    },
    '/settings?tab=config&clone=acme/app',
  );
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const path = new URL(request.url()).pathname;
    const body: unknown = request.postDataJSON();
    sent.push({ path, body });
    const change = appliedChange(path, body);
    if (change === null) return;
    const [key, value] = change;
    for (const row of rows) {
      if (row.key !== key && row.set?.key !== key) continue;
      row.actual = row.set !== undefined ? row.suggested : value;
      row.state = row.actual === row.suggested ? 'match' : 'differs';
      delete row.set;
    }
  });
  return sent;
};

test('the Config tab picks agents via sub-tabs with differing counts, edits inputs in place, and confirms security writes', async ({
  page,
}) => {
  const sent = await editableConfig(page);
  const agentsList = page.getByRole('tablist', { name: 'Agents' });
  await expect(agentsList.getByRole('tab')).toHaveText(['claude-code4', 'codex1', 'opencode1']);
  await accessibleInBoth(page);
  await page
    .getByRole('group', { name: 'features.judge' })
    .getByRole('button', { name: 'Set recommended for features.judge' })
    .click();
  await expect(page.getByRole('group', { name: 'features.judge' }).getByRole('switch')).not.toBeChecked();
  await page.getByRole('group', { name: 'mode' }).getByRole('combobox').selectOption('"here"');
  const days = page.getByRole('group', { name: 'daysKept' });
  await days.getByRole('textbox').fill('7');
  await days.getByRole('button', { name: 'Save' }).click();
  const kaizen = page.getByRole('group', { name: 'features.kaizen' });
  await kaizen.getByRole('button', { name: 'Set recommended for features.kaizen' }).click();
  const confirm = kaizen.getByRole('group', { name: 'Confirm the change' });
  await expect(confirm).toContainText('cedarloom config set --scope user features.kaizen false');
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await kaizen.getByRole('switch').click();
  await kaizen.getByRole('button', { name: 'Make the change' }).click();
  await expect(agentsList.getByRole('tab', { name: /claude-code/ })).toHaveText('claude-code0');
  await agentsList.getByRole('tab', { name: /opencode/ }).click();
  await expect(page.getByRole('group', { name: 'installed' }).getByRole('button', { name: 'Copy' })).toBeVisible();
  expect(sent).toEqual([
    { path: '/api/features/switch', body: { feature: 'judge', scope: 'user', on: false } },
    { path: '/api/settings', body: { path: ['mode'], scope: 'user', value: 'here' } },
    { path: '/api/settings', body: { path: ['daysKept'], scope: 'user', value: 7 } },
    { path: '/api/features/switch', body: { feature: 'kaizen', scope: 'user', on: false } },
  ]);
});

test('the Config tab Set all recommended lists every change for the agent and applies them once confirmed', async ({
  page,
}) => {
  const sent = await editableConfig(page);
  await page.getByRole('button', { name: 'Set all recommended' }).click();
  const confirm = page.getByRole('group', { name: 'Set all recommended' });
  await expect(confirm).toContainText('Apply 4 recommended changes for claude-code?');
  await expect(confirm).toContainText('cedarloom config set --scope user features.kaizen false');
  await expect(confirm.getByText('Affects security')).toBeVisible();
  expect(sent).toEqual([]);
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Apply all (4)' }).click();
  await expect(page.getByText('Applied 4 recommended settings for claude-code.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set all recommended' })).toHaveCount(0);
  expect(sent).toEqual([
    { path: '/api/features/switch', body: { feature: 'judge', scope: 'user', on: false } },
    { path: '/api/features/switch', body: { feature: 'kaizen', scope: 'user', on: false } },
    { path: '/api/settings', body: { path: ['mode'], scope: 'user', value: 'here' } },
    { path: '/api/settings', body: { path: ['daysKept'], scope: 'user', value: 7 } },
  ]);
});

const rowWithSet = (
  key: string,
  pair: readonly [suggested: unknown, actual: unknown],
  fix: string,
  set?: EditableRow['set'],
): EditableRow => ({
  agent: 'claude-code',
  key,
  suggested: pair[0],
  actual: pair[1],
  state: 'differs',
  fix,
  ...(set ? { set } : {}),
});

const structuredCompareRows: EditableRow[] = [
  rowWithSet('models.build', ['opus high', 'sonnet high'], 'cedarloom config set grades.claude.frontier null', {
    scope: 'user',
    key: 'grades.claude.frontier',
    value: null,
  }),
  rowWithSet(
    'models.review',
    ['frontier opus high', 'claude opus max'],
    'cedarloom config set --scope project models.review null',
    { scope: 'project', key: 'models.review', value: null },
  ),
  rowWithSet('features.away', [true, false], 'cedarloom config set --scope local features.away true', {
    scope: 'local',
    key: 'features.away',
    value: true,
  }),
  rowWithSet('hooks', [true, false], 'claude plugin enable cedarloom'),
];

test('the Config tab applies structured set targets with null resets and scopes while keeping vendor rows copyable', async ({
  page,
}) => {
  const sent = await editableConfig(page, structuredCompareRows);
  const hooksRow = page.getByRole('group', { name: 'hooks' });
  await expect(hooksRow.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(hooksRow.getByRole('button', { name: /Set recommended/ })).toHaveCount(0);

  const buildRow = page.getByRole('group', { name: 'models.build' });
  await buildRow.getByRole('button', { name: 'Set recommended for models.build' }).click();
  const buildConfirm = buildRow.getByRole('group', { name: 'Confirm the change' });
  await expect(buildConfirm).toContainText('cedarloom config set --scope user grades.claude.frontier null');
  await buildConfirm.getByRole('button', { name: 'Make the change' }).click();
  await expect(buildRow).toContainText('Matches');

  await page.getByRole('button', { name: 'Set all recommended' }).click();
  const confirm = page.getByRole('group', { name: 'Set all recommended' });
  await expect(confirm).toContainText('cedarloom config set --scope project models.review null');
  await expect(confirm).toContainText('cedarloom config set --scope local features.away true');
  await confirm.getByRole('button', { name: 'Apply all (2)' }).click();
  await expect(page.getByText('Applied 2 recommended settings for claude-code.')).toBeVisible();
  expect(sent).toEqual([
    { path: '/api/settings', body: { path: ['grades', 'claude', 'frontier'], scope: 'user', value: null } },
    { path: '/api/settings', body: { path: ['models', 'review'], scope: 'project', value: null } },
    { path: '/api/features/switch', body: { feature: 'away', scope: 'local', on: true } },
  ]);
});

// Model roles with a command reviewer and derived verifier.
const agents = {
  repo: 'acme/app',
  agents: ['claude', 'codex', 'antigravity', 'opencode'],
  knownModels: {
    claude: ['opus', 'sonnet', 'haiku'],
    codex: ['gpt-6.2-sol', 'gpt-6.1-terra'],
    antigravity: ['gemini-4-neon-high'],
    opencode: [],
  },
  roles: [
    {
      role: 'light',
      reviewer: null,
      candidates: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }],
      command: null,
      layer: 'default',
    },
    {
      role: 'review',
      reviewer: 0,
      candidates: [],
      command: 'review-bot',
      layer: 'project',
    },
  ],
  verifier: { agent: 'codex', model: 'gpt-6', effort: 'xhigh' },
};

const agentsAfterRole = {
  ...agents,
  roles: [
    {
      role: 'light',
      reviewer: null,
      candidates: [
        { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
        { agent: 'claude', model: 'sonnet', effort: 'medium' },
      ],
      command: null,
      layer: 'local',
    },
    agents.roles[1],
  ],
};

test('the view of agents edits model roles in the picked config layer', async ({ page }) => {
  const sent: [string, unknown][] = [];
  await changesWith(
    page,
    {
      'GET /api/agents': () => [200, agents],
      'POST /api/agents/role': () => [200, agentsAfterRole],
    },
    '/agents',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  await expect(page.getByRole('group', { name: 'review' })).toContainText('review-bot');
  await expect(page.getByRole('group', { name: 'verifier' })).toContainText('codex / gpt-6 / xhigh');
  await inBothSchemes(page, 'agents');

  await page.getByRole('radio', { name: /^Local:/ }).click();
  const light = page.getByRole('group', { name: 'light' });
  await light.getByRole('button', { name: 'Add agent' }).click();
  await light.getByRole('button', { name: 'Move up 2' }).click();
  await light.getByRole('button', { name: 'Save' }).click();
  await expect(light.getByRole('status')).toHaveText('Saved light in the local config.');
  expect(sent).toEqual([
    [
      '/api/agents/role',
      {
        role: 'light',
        reviewer: null,
        scope: 'local',
        candidates: [
          { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
          { agent: 'claude', model: 'sonnet', effort: 'medium' },
        ],
      },
    ],
  ]);
});

// A window of the usage report: two repositories and sessions without one.
const usageAnswer = {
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

test('the Usage report view sums the window, and the filter narrows all but held starts and mishaps', async ({
  page,
}) => {
  let asked = '';
  await changesWith(
    page,
    {
      'GET /api/report': () => {
        asked = 'asked';
        return [200, usageAnswer];
      },
    },
    '/cost?tab=usage',
  );
  // The tiles come first, before the tables' column headers of the same name.
  const tile = (name: string) => page.getByRole('main').getByText(name, { exact: true }).first().locator('..');
  await expect(tile('Sessions')).toContainText('7');
  await expect(tile('Tool calls')).toContainText('56');
  await expect(tile('Tool error rate')).toContainText('9%');
  await expect(tile('Tokens')).toContainText('2.1M');
  await expect(page.getByRole('row', { name: /No repository/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'acme/docs#7' })).toHaveAttribute('href', /\/tasks\/scored\?/);
  await expect(page.getByRole('row', { name: /flaky-test/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /old-cause/ })).toHaveCount(0);
  expect(asked).toBe('asked');
  await expect(page.getByRole('row', { name: /tool Bash claude/ })).toContainText('8%');
  await expect(page.getByRole('row', { name: /tool Bash claude/ })).toContainText('1M');
  await inBothSchemes(page, 'usage');
  await page.getByLabel('Sort').selectOption('tokens');
  const callRows = page.getByRole('row', { name: /^tool (Bash|Read) / });
  await expect(callRows.nth(0)).toContainText('Read');
  await expect(callRows.nth(1)).toContainText('Bash');
  await page.goto(new URL('/cost?tab=usage&repo=acme/site', url).href);
  await expect(tile('Sessions')).toContainText('4');
  await expect(tile('Tool calls')).toContainText('40');
  await expect(page.getByRole('row', { name: /No repository/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'acme/docs#7' })).toHaveCount(0);
  await expect(page.getByRole('row', { name: /cap/ })).toBeVisible();
  await accessible(page);
});

test('details pages open for scored tasks, mishaps, held starts and tool rows with GitHub links', async ({ page }) => {
  await changesWith(
    page,
    { ...machine, ...dashboards, ...kaizenAnswers, 'GET /api/report': () => [200, usageAnswer] },
    '/cost?tab=usage',
  );
  const panel = page.getByRole('main');
  await panel.getByRole('link', { name: 'acme/docs#7' }).click();
  await expect(page).toHaveURL(/\/tasks\/scored\?/);
  await expect(panel.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/docs/issues/7',
  );
  await accessible(page);
  await page.goBack();
  await panel.getByRole('link', { name: 'Bash' }).click();
  await expect(page).toHaveURL(/\/cost\/usage\/call\?/);
  await expect(panel.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site',
  );
  await accessible(page);
  await page.goBack();
  await panel.getByRole('link', { name: 'cap' }).click();
  await expect(page).toHaveURL(/\/health\/held\?/);
  await accessible(page);
  await page.goto(new URL('/kaizen?tab=mishaps', url).href);
  await panel.getByRole('link', { name: 'ci-job-red-on-three-pull-requests' }).click();
  await expect(page).toHaveURL(/\/kaizen\/mishaps\/ci-job-red-on-three-pull-requests/);
  await expect(panel.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await accessible(page);
});

test('the Shortcuts view pauses a repository, shows the log lines while the status fails and leads to the Usage report view', async ({
  page,
}) => {
  let sent: unknown;
  let paused = false;
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/watcher': () => [
        502,
        { code: 'command.failed', params: { command: 'cedarloom status', exitCode: 1, message: null } },
      ],
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused }], findings: [] }],
      'POST /api/watcher/pause': () => {
        paused = true;
        return [200, { output: 'paused acme/site\n' }];
      },
      'GET /api/report': () => [200, usageAnswer],
    },
    '/settings?tab=shortcuts',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/pause')) sent = request.postDataJSON();
  });
  await expect(page.getByRole('alert')).toContainText('cedarloom status');
  await expect(page.getByText('polled acme/site')).toBeVisible();
  await expect(page.getByText('no workers')).toBeVisible();
  const row = page.getByRole('row', { name: /acme\/site/ });
  await expect(row).toContainText('Active');
  await expect(page.getByRole('link', { name: 'acme/docs#7' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(page.getByText('paused acme/site')).toBeVisible();
  await expect(row).toContainText('Paused');
  expect(sent).toEqual({ repo: 'acme/site' });
  await accessible(page);
  await page.getByRole('link', { name: 'Open the usage report' }).click();
  await expect(page).toHaveURL(new URL('/cost?tab=usage', url).href);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Usage report');
  await expect(page.getByRole('row', { name: /flaky-test/ })).toBeVisible();
});

test('the needs-owner search of Shortcuts asks again when the repositories read anew name another owner', async ({
  page,
}) => {
  let repos = [{ repo: 'acme/site', paused: false }];
  const owners: string[][] = [];
  page.on('request', (request) => {
    const asked = new URL(request.url());
    if (asked.pathname === '/api/needs-owner') owners.push(asked.searchParams.getAll('owner'));
  });
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/watcher/repos': () => [200, { repos, findings: [] }],
      'POST /api/watcher/pause': () => {
        repos = [
          { repo: 'acme/site', paused: true },
          { repo: 'beta/api', paused: false },
        ];
        return [200, { output: 'paused acme/site\n' }];
      },
    },
    '/settings?tab=shortcuts',
  );
  await expect.poll(() => owners).toEqual([['acme']]);
  await page.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(page.getByRole('row', { name: /beta\/api/ })).toBeVisible();
  await expect.poll(() => owners).toEqual([['acme'], ['acme', 'beta']]);
});

test('a paused repository on Shortcuts shows Paused and only Resume, then Active and only Pause once it resumes', async ({
  page,
}) => {
  let paused = true;
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused }], findings: [] }],
      'POST /api/watcher/resume': () => {
        paused = false;
        return [200, { output: 'resumed acme/site\n' }];
      },
    },
    '/settings?tab=shortcuts',
  );
  const row = page.getByRole('row', { name: /acme\/site/ });
  await expect(row).toContainText('Paused');
  await expect(row.getByRole('button')).toHaveText(['Resume']);
  await row.getByRole('button', { name: 'Resume acme/site' }).click();
  await expect(row).toContainText('resumed acme/site');
  await expect(row).toContainText('Active');
  await expect(row.getByRole('button')).toHaveText(['Pause']);
  await expect(row.getByRole('button', { name: 'Pause acme/site' })).toBeEnabled();
  await accessible(page);
});

test('a pause whose read of the repositories anew failed offers Resume beside Pause on Shortcuts', async ({ page }) => {
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom watch list --json', exitCode: 1, message: null },
  };
  let headers: Record<string, string> | undefined;
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/watcher/repos': () =>
        headers === undefined
          ? [200, { repos: [{ repo: 'acme/site', paused: false }], findings: [] }]
          : [200, { repos: [{ repo: 'acme/site', paused: false }], findings: [] }, headers],
      'POST /api/watcher/pause': () => {
        headers = { age: '30', 'cedarloom-failure': encodeURIComponent(JSON.stringify(failed)) };
        return [200, { output: 'paused acme/site\n' }];
      },
    },
    '/settings?tab=shortcuts',
  );
  const row = page.getByRole('row', { name: /acme\/site/ });
  await expect(row.getByRole('button')).toHaveText(['Pause']);
  await row.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(row).toContainText('paused acme/site');
  await expect(row.getByRole('button')).toHaveText(['Pause', 'Resume']);
  await accessible(page);
});

const DRAWER_LINKS = [
  'Home',
  'Inbox',
  'Board',
  'Projects',
  'Changes',
  'Tasks',
  'Cost',
  'Flows',
  'Triggers',
  'Metrics',
  'Bench',
  'Health',
  'Kaizen',
  'Accounts',
  'Plugins',
  'Settings',
  'GitHub',
  "What's new",
  'Report a bug',
];

test('at phone width a top bar opens the views in a drawer, and the views read in the dark scheme', async ({
  page,
}) => {
  // Without motion the drawer opens at once: axe would measure the contrast of a half faded one.
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 375, height: 740 });
  await changesWith(page, machine, '/config');
  await expect(page.getByRole('group', { name: 'features.monitor' })).toBeVisible();
  // One band: the views and the filter wait in the drawer.
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Filter' })).toHaveCount(0);
  await accessible(page);
  const menu = page.getByRole('button', { name: 'Open the views' });
  expect((await menu.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await menu.click();
  const drawer = page.getByRole('dialog', { name: 'CedarLoom' });
  await expect(drawer.getByRole('link')).toHaveText(DRAWER_LINKS);
  await expect(drawer.getByRole('group', { name: 'Filter' })).toBeVisible();
  await accessible(page);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await drawer.getByRole('link', { name: 'Board' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(new URL('/board', url).href);
  await expect(page.getByRole('main')).toBeFocused();
  await page.goto(new URL('/settings?tab=shortcuts', url).href);
  await expect(page.getByRole('button', { name: 'Resume acme/site' })).toBeVisible();
  await accessible(page);
  // A link in a table is a control too: at least 44 px tall on a phone.
  await page.goto(new URL('/board?tab=steps', url).href);
  const box = await page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' }).boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
});

// The sample extension cswap of use-cases' fixtures: its list and the output of each view's command.
const extensionFixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8'));
const EXTENSION_KINDS = { accounts: 'table', usage: 'stat', switches: 'list', 'usage-trend': 'chart' };
const extensions: Answers = {
  'GET /api/extensions': () => [200, extensionFixture('ext-list.json')],
  ...Object.fromEntries(
    Object.entries(EXTENSION_KINDS).map(([view, kind]) => [
      `GET /api/extensions/cswap/views/${view}`,
      (): Reply => [200, { kind, data: extensionFixture(`ext-run-${view}.json`) }],
    ]),
  ),
};

// An approved extension with parts in the Home, Board and Settings slots and a view of its own, and an unapproved one with
// a Home widget.
const slottedList = [
  {
    id: 'pulse',
    version: '1.0.0',
    approved: true,
    views: [
      { name: 'today', kind: 'stat', command: 'today', slot: 'home.widgets' },
      { name: 'open', kind: 'stat', command: 'open', slot: 'board.toolbar' },
      { name: 'own', kind: 'list', command: 'own' },
    ],
    actions: [
      { name: 'sync', description: 'Sync the board.', slot: 'board.toolbar', when: { repo: 'acme/app' } },
      { name: 'reread', description: 'Read the board again.', slot: 'board.toolbar' },
      { name: 'escalate', description: 'Ask for a second review.', slot: 'task.detail', when: { risk: 'elevated' } },
    ],
    settings: [
      {
        name: 'days',
        description: 'Days to count.',
        schema: { type: 'integer', minimum: 1 },
        slot: 'settings.section',
        value: 7,
      },
    ],
  },
  {
    id: 'held',
    version: '0.1.0',
    approved: false,
    views: [{ name: 'waiting', kind: 'stat', command: 'waiting', slot: 'home.widgets' }],
    actions: [],
    settings: [],
  },
];
const stats = (label: string, value: number): Reply => [200, { kind: 'stat', data: { stats: [{ label, value }] } }];
const slotAnswers: Answers = {
  ...machine,
  'GET /api/extensions': () => [200, slottedList],
  'GET /api/extensions/pulse/views/today': () => stats('Merged today', 4),
  'GET /api/extensions/pulse/views/open': () => stats('Open now', 12),
};

const accountUse = (pct: number) => ({ pct, resetsAt: '2026-12-10T15:00:00.000Z' });
const accountRow = (id: string, active: boolean, disabled: boolean, pct: number) => ({
  id,
  name: null,
  active,
  disabled,
  status: 'ok',
  readAt: '2026-12-10T11:58:00.000Z',
  fiveHour: accountUse(pct),
  sevenDay: accountUse(pct / 2),
  models: {},
  lines: { fiveHour: 90, weekly: 95, from: 'account' },
});
// Antigravity's signed-in account with two models in one quota group and one in another.
const antigravityAccounts = {
  agent: 'antigravity',
  provider: 'signed-in',
  reader: 'agy usage',
  vendor: 'google',
  state: 'read',
  accounts: [
    {
      ...accountRow('signed-in', true, false, 0),
      fiveHour: null,
      sevenDay: null,
      models: {
        'gemini-a': {
          fiveHour: accountUse(0.9985625743865967),
          sevenDay: accountUse(94.07892003655434),
          group: 'Gemini',
        },
        'gemini-b': {
          fiveHour: accountUse(0.9985625743865967),
          sevenDay: accountUse(94.07892003655434),
          group: 'Gemini',
        },
        'claude-x': { fiveHour: accountUse(0), sevenDay: accountUse(100), group: 'Claude' },
      },
    },
  ],
};
const accountsAnswers: Answers = {
  ...machine,
  ...dashboards,
  'GET /api/accounts': () => [
    200,
    {
      agents: [
        {
          agent: 'claude',
          provider: 'cswap',
          reader: 'cswap',
          vendor: 'anthropic',
          state: 'read',
          accounts: [
            {
              ...accountRow('1', true, false, 40),
              name: 'work',
              models: { fable: { fiveHour: null, sevenDay: accountUse(4), group: null } },
            },
            accountRow('2', false, true, 88),
          ],
        },
        {
          agent: 'codex',
          provider: 'signed-in',
          reader: 'codex-auth',
          vendor: 'openai',
          state: 'read',
          accounts: [
            {
              ...accountRow('signed-in', true, false, 10),
              models: { 'gpt-6': { fiveHour: accountUse(12), sevenDay: null, group: null } },
            },
          ],
        },
        antigravityAccounts,
        {
          agent: 'opencode',
          provider: 'signed-in',
          reader: 'opencode',
          vendor: null,
          state: 'unknown',
          why: 'opencode not on PATH',
          accounts: [],
        },
      ],
    },
  ],
  'GET /api/extensions': () => [
    200,
    [
      {
        id: 'swap',
        version: '1.0.0',
        approved: true,
        views: [
          { name: 'pool', kind: 'stat', command: 'pool', slot: 'accounts.header' },
          { name: 'spent', kind: 'stat', command: 'spent', slot: 'accounts.section' },
        ],
        actions: [
          {
            name: 'use',
            description: 'Switch to this account.',
            slot: 'accounts.row',
            row: 'id',
            role: 'use',
            when: { provider: 'cswap' },
          },
          {
            name: 'turn-on',
            description: 'Switch this account on.',
            slot: 'accounts.row',
            row: 'id',
            role: 'turn-on',
            when: { provider: 'cswap' },
          },
          { name: 'login', description: 'Sign in again.', slot: 'accounts.row', row: 'id', when: { vendor: 'openai' } },
        ],
        settings: [
          {
            name: 'threshold',
            description: 'Switch at this use.',
            schema: { type: 'integer', minimum: 1 },
            slot: 'accounts.header',
            value: 95,
          },
        ],
      },
    ],
  ],
  'GET /api/extensions/swap/views/pool': () => stats('Pool', 3),
  'GET /api/extensions/swap/views/spent': () => stats('Spent today', 41),
};

test('accounts: a row per account with its name, state, whole-number meters and a meter per quota bucket, the row actions placed by role where their when matches, and the header and section slots', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await changesWith(page, accountsAnswers, '/accounts');
  const main = page.getByRole('main');
  const claude = main.getByRole('table').first();
  await expect(claude.getByRole('row', { name: /^work 1 / }).first()).toContainText('Active');
  await expect(main.getByRole('meter', { name: 'claude account 1 fable: 7-day use' })).toHaveAttribute(
    'aria-valuenow',
    '4',
  );
  await expect(claude.getByRole('row', { name: /^2 / })).toContainText('Off');
  await expect(main.getByRole('meter', { name: 'claude account 2: 5-hour use' })).toHaveAttribute(
    'aria-valuenow',
    '88',
  );
  await expect(main.getByRole('meter', { name: 'codex account signed-in gpt-6: 5-hour use' })).toHaveAttribute(
    'aria-valuenow',
    '12',
  );
  // The account's buckets share its row; percents show whole; no action matches Antigravity, so it has no Action column.
  const antigravity = main.getByRole('table').nth(2);
  await expect(antigravity.getByRole('row')).toHaveCount(2);
  await expect(antigravity.getByRole('row').nth(1)).toContainText('1%');
  await expect(antigravity.getByRole('row').nth(1)).toContainText('94%');
  await expect(antigravity.getByRole('columnheader')).toHaveCount(3);
  await expect(main.getByText('Not read: opencode not on PATH')).toBeVisible();
  // use matches cswap's rows, off on the active account and on one that is off; login, with no role, goes to the openai
  // vendor's menu.
  await expect(main.getByRole('button', { name: /^use for / })).toHaveText(['use', 'use']);
  await expect(main.getByRole('button', { name: 'use for 2' })).toHaveAttribute('aria-disabled', 'true');
  await expect(main.getByRole('switch', { name: 'Account 2 on' })).not.toBeChecked();
  await main.getByRole('button', { name: 'More actions for signed-in' }).click();
  await expect(page.getByRole('menuitem', { name: 'login for signed-in' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  const toolbar = main.getByRole('group', { name: 'Extension controls' });
  await expect(toolbar).toContainText('Pool 3');
  await expect(main.getByRole('heading', { name: 'spent' })).toBeVisible();
  await accessibleInBoth(page);

  // The switch of an account that is off asks to run turn-on.
  await main.getByRole('switch', { name: 'Account 2 on' }).click();
  await expect(page.getByRole('dialog').getByText(`cedarloom ext run swap turn-on --row '"2"' --json`)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await toolbar.getByRole('button', { name: 'swap settings' }).click();
  await expect(page.getByRole('dialog').getByRole('group', { name: 'threshold' })).toBeVisible();
});

test('slot: approved extensions mount their slot parts on Home, the Board toolbar and Settings; their own tab keeps the rest', async ({
  page,
}) => {
  await changesWith(page, slotAnswers, '/');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'today' })).toBeVisible();
  await expect(main.getByText('Merged today')).toBeVisible();
  await expect(main.getByRole('heading', { name: 'waiting' })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.getByRole('group', { name: 'Extensions' }).getByRole('link')).toHaveText(['own pulse']);
  await accessibleInBoth(page);

  await changesWith(page, slotAnswers, '/board');
  const toolbar = main.getByRole('group', { name: 'Extension controls' });
  await expect(toolbar).toContainText('Open now 12');
  // sync shows only where the filter keeps acme/app.
  await expect(toolbar.getByRole('button')).toHaveText(['reread']);
  await accessibleInBoth(page);
  await toolbar.getByRole('button', { name: 'reread' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('cedarloom ext run pulse reread --json');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  // An organization and one of its repositories keep that one repository.
  await changesWith(page, slotAnswers, '/board?org=acme&repo=acme%2Fapp');
  await expect(toolbar.getByRole('button')).toHaveText(['sync', 'reread']);

  await changesWith(page, slotAnswers, '/settings');
  await expect(main.getByRole('group', { name: 'days' })).toBeVisible();

  // escalate matches the risk of the open run for acme/site#7.
  await tasksView(page, {
    ...slotAnswers,
    'GET /api/journal': () => [
      200,
      {
        runs: [
          {
            runId: 'run-7',
            repo: 'acme/site',
            tracker: null,
            issue: 7,
            pr: null,
            risk: 'elevated',
            step: 'build',
            gates: {},
          },
        ],
        findings: [],
      },
    ],
  });
  await main.getByRole('button', { name: 'acme/site#7' }).click();
  await expect(main.getByRole('button', { name: 'escalate' })).toBeVisible();
});

test('extension views: one Extensions group links the approved views, each kind drawn by the app, its text as text', async ({
  page,
}) => {
  await changesWith(page, extensions, '/x/cswap/accounts');
  const nav = page.getByRole('navigation', { name: 'Views' });
  const main = page.getByRole('main');
  await expect(nav.getByRole('group', { name: 'Extensions' }).getByRole('link')).toHaveText([
    'accounts cswap',
    'usage cswap',
    'switches cswap',
    'usage-trend cswap',
  ]);
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('accounts');
  await expect(main.getByRole('columnheader')).toHaveText([
    'Account',
    'Active',
    '5-hour usage',
    'Weekly usage',
    '5-hour limit',
  ]);
  await expect(main.getByRole('row').nth(1).getByRole('cell')).toHaveText(['1', 'Yes', '62%', '41%', 'uses global']);
  await inBothSchemes(page, 'extension-table');

  await nav.getByRole('link', { name: 'usage cswap' }).click();
  await expect(main).toBeFocused();
  // An extension's view keeps its own name beside the app's views of the same name.
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('usage');
  await expect(main.getByRole('list', { name: 'Key numbers' }).getByRole('listitem')).toHaveCount(3);
  await expect(main).toContainText('5-hour usage62%global limit 90%');
  await inBothSchemes(page, 'extension-stat');

  await nav.getByRole('link', { name: 'switches cswap' }).click();
  await expect(main.getByRole('listitem')).toHaveCount(3);
  // Markup an extension prints stays its text.
  await expect(main.getByText('<b>Login</b> for account 2')).toBeVisible();
  await expect(main.locator('b')).toHaveCount(0);
  await inBothSchemes(page, 'extension-list');

  await nav.getByRole('link', { name: 'usage-trend cswap' }).click();
  await expect(main.getByRole('img', { name: 'usage-trend' })).toBeVisible();
  await expect(main).toContainText('Account 1');
  await inBothSchemes(page, 'extension-chart');
});

// An extension with a cards view: a card per project with linked items, and buttons that open a link, copy a value, run
// one of the view's actions or name one it lacks.
// The extension tidy, with the actions the owner granted.
const tidy = (granted: readonly string[]) => [
  {
    id: 'tidy',
    version: '1.0.0',
    approved: true,
    views: [{ name: 'boards', kind: 'cards', command: 'boards' }],
    actions: [
      {
        name: 'open-board',
        description: 'Open the local board.',
        view: 'boards',
        granted: granted.includes('open-board'),
      },
      { name: 'sweep', description: 'Sweep the ledger.', view: 'boards', granted: granted.includes('sweep') },
    ],
    settings: [],
  },
];
const cardsAnswers: Answers = {
  ...machine,
  'GET /api/extensions': () => [200, tidy([])],
  'GET /api/extensions/tidy/views/boards': () => [
    200,
    {
      kind: 'cards',
      data: {
        cards: [
          {
            title: 'Local task board',
            detail: 'Ready',
            buttons: [
              { label: 'Open board', action: 'open-board' },
              { label: 'Copy path', copy: 'file:///home/me/board.html' },
            ],
          },
          {
            title: 'acme/app',
            detail: '2 shortcuts, oldest 2026-03-02',
            stats: [
              { label: 'Shortcuts', value: 2 },
              { label: 'Sessions', value: 1250 },
            ],
            items: [
              {
                label: 'src/cache.ts:12',
                detail: 'one process only',
                url: 'https://github.com/acme/app/blob/HEAD/src/cache.ts#L12',
              },
              { label: 'src/list.ts:40', detail: 'first 100 rows' },
            ],
            buttons: [
              { label: 'Open on GitHub', url: 'https://github.com/acme/app' },
              { label: 'Archive', action: 'archive' },
            ],
          },
        ],
      },
    },
  ],
};

test('extension cards: each card with its figures, linked items and buttons; a card action asks in a dialog and leaves the list of actions', async ({
  page,
}) => {
  const sent = postsOf(page);
  // After the grant the list marks the action granted, as the server's does.
  let granted: string[] = [];
  await changesWith(
    page,
    {
      ...cardsAnswers,
      'GET /api/extensions': () => [200, tidy(granted)],
      'POST /api/extensions/tidy/actions/open-board': () => {
        granted = ['open-board'];
        return [200, { output: '{\n  "opened": true\n}' }];
      },
    },
    '/x/tidy/boards',
  );
  const main = page.getByRole('main');
  await expect(main.getByRole('article')).toHaveCount(2);
  const project = main.getByRole('article', { name: 'acme/app' });
  await expect(project).toContainText('Shortcuts2Sessions1,250');
  await expect(project.getByRole('link', { name: 'src/cache.ts:12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/blob/HEAD/src/cache.ts#L12',
  );
  await expect(project.getByRole('link', { name: 'src/list.ts:40' })).toHaveCount(0);
  await expect(project.getByRole('link', { name: 'Open on GitHub' })).toHaveAttribute('target', '_blank');
  await expect(project.getByRole('button', { name: 'Archive' })).toBeDisabled();
  // The action a card runs is not listed again under the view; the one no card names is.
  await expect(main.getByRole('button', { name: 'open-board' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'sweep' })).toBeVisible();
  await inBothSchemes(page, 'extension-cards');
  await main.getByRole('article', { name: 'Local task board' }).getByRole('button', { name: 'Open board' }).click();
  const dialog = page.getByRole('dialog', { name: 'open-board of the extension tidy' });
  await expect(dialog).toContainText('cedarloom ext run tidy open-board --json');
  // Do not ask again sends the grant with the confirmation; nothing is granted before that Run.
  await dialog.getByRole('checkbox', { name: 'Do not ask again for this action' }).check();
  // The list read after the grant marks the action granted; the dialog and its answer stay.
  const reread = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/extensions');
  await dialog.getByRole('button', { name: 'Run' }).click();
  await reread;
  await expect(dialog).toContainText('"opened": true');
  expect(sent).toEqual([['/api/extensions/tidy/actions/open-board', { confirm: true, remember: true }]]);
});

test('extension cards: a granted card action runs on a click without its dialog, and its answer shows in a toast', async ({
  page,
}) => {
  const sent = postsOf(page);
  await changesWith(
    page,
    {
      ...cardsAnswers,
      'GET /api/extensions': () => [200, tidy(['open-board', 'sweep'])],
      'POST /api/extensions/tidy/actions/open-board': () => [200, { output: '{\n  "opened": true\n}' }],
      'POST /api/extensions/tidy/actions/sweep': () => [200, { output: '{\n  "swept": 3\n}' }],
    },
    '/x/tidy/boards',
  );
  const main = page.getByRole('main');
  await main.getByRole('article', { name: 'Local task board' }).getByRole('button', { name: 'Open board' }).click();
  const toast = page.getByRole('status').filter({ hasText: '"opened": true' });
  await expect(toast).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await toast.getByRole('button', { name: 'Close' }).click();
  await expect(toast).toHaveCount(0);
  await main.getByRole('button', { name: 'sweep' }).click();
  await expect(page.getByRole('status').filter({ hasText: '"swept": 3' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/tidy/actions/open-board', {}],
    ['/api/extensions/tidy/actions/sweep', {}],
  ]);
});

test('extension view refuses: a refused view shows its refusal and nothing of its data', async ({ page }) => {
  const refused = { code: 'extension.kind', params: { id: 'cswap', view: 'accounts', kind: 'map' } };
  await changesWith(
    page,
    { ...extensions, 'GET /api/extensions/cswap/views/accounts': () => [502, refused] },
    '/x/cswap/accounts',
  );
  const main = page.getByRole('main');
  await expect(main.getByRole('alert')).toBeVisible();
  await expect(main.getByRole('table')).toHaveCount(0);
  await accessibleInBoth(page);
});

// The path and body of each POST the page sends, in order.
const postsOf = (page: Page): unknown[] => {
  const sent: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  return sent;
};

test('extension action asks first: Run sends the confirmed action, Cancel sends nothing, the view reads again', async ({
  page,
}) => {
  const sent = postsOf(page);
  // The accounts before the switch, then after it, with account 2 active.
  const after = {
    columns: ['Account', 'Active', '5-hour usage', 'Weekly usage', '5-hour limit'],
    rows: [
      ['1', false, '62%', '41%', 'uses global'],
      ['2', true, '18%', '27%', '85%'],
      ['3', false, '0%', '9%', 'uses global'],
    ],
  };
  const reads = [extensionFixture('ext-run-accounts.json'), after];
  await changesWith(
    page,
    {
      ...extensions,
      'GET /api/extensions/cswap/views/accounts': () => [200, { kind: 'table', data: reads.shift() ?? after }],
      'POST /api/extensions/cswap/actions/switch-next': () => [200, { output: '{\n  "active": "2"\n}' }],
    },
    '/x/cswap/accounts',
  );
  const actions = page.getByRole('main').getByRole('group', { name: 'Confirm the action switch-next' });
  await page.getByRole('button', { name: 'switch-next' }).click();
  await expect(actions).toBeVisible();
  await expect(actions).toContainText('cedarloom ext run cswap switch-next --json');
  await inBothSchemes(page, 'extension-action');
  await actions.getByRole('button', { name: 'Cancel' }).click();
  await expect(actions).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'switch-next' })).toBeFocused();
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'switch-next' }).click();
  await actions.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('main').locator(':focus')).toContainText('"active": "2"');
  expect(sent).toEqual([['/api/extensions/cswap/actions/switch-next', { confirm: true }]]);
  await expect(page.getByRole('main').getByRole('row').nth(2).getByRole('cell').nth(1)).toHaveText('Yes');
});

// The cswap extension with two row actions on its accounts view, read as the fixture's accounts, then after a switch in
// another order.
const withRowActions = async (page: Page): Promise<void> => {
  const after = {
    columns: ['Account', 'Active', '5-hour usage', 'Weekly usage', '5-hour limit'],
    rows: [
      ['2', true, '18%', '27%', '85%'],
      ['3', false, '0%', '9%', 'uses global'],
      ['1', false, '62%', '41%', 'uses global'],
    ],
  };
  const reads = [extensionFixture('ext-run-accounts.json'), after];
  const listed = extensionFixture('ext-list.json');
  if (!Array.isArray(listed)) throw new Error('ext-list.json holds no list');
  const actions = [
    { name: 'use', description: 'Make this account the active one.', view: 'accounts', row: 'Account' },
    {
      name: 'set-limit',
      description: "This account's own 5-hour limit, in percent.",
      view: 'accounts',
      row: 'Account',
      input: { type: 'number', minimum: 0, maximum: 100 },
    },
  ];
  await changesWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, [{ ...listed[0], actions }, ...listed.slice(1)]],
      'GET /api/extensions/cswap/views/accounts': () => [200, { kind: 'table', data: reads.shift() ?? after }],
      'POST /api/extensions/cswap/actions/use': () => [200, { output: '{\n  "active": "2"\n}' }],
      'POST /api/extensions/cswap/actions/set-limit': () => [200, { output: '{\n  "limit": 80\n}' }],
    },
    '/x/cswap/accounts',
  );
};

test('extension row action asks first: each row runs it for its own key, with the value its confirmation asks for', async ({
  page,
}) => {
  const sent = postsOf(page);
  await withRowActions(page);
  const main = page.getByRole('main');
  // The view's own actions section shows none of them: each sits on its row.
  await expect(main.getByRole('heading', { name: 'Actions' })).toHaveCount(0);
  await main.getByRole('button', { name: 'use for 2' }).click();
  const use = main.getByRole('group', { name: 'Confirm the action use for 2' });
  await expect(use).toContainText(`cedarloom ext run cswap use --row '"2"' --json`);
  await use.getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toEqual([]);
  await main.getByRole('button', { name: 'set-limit for 3' }).click();
  const limit = main.getByRole('group', { name: 'Confirm the action set-limit for 3' });
  await expect(limit.getByRole('button', { name: 'Run' })).toBeDisabled();
  await limit.getByRole('spinbutton', { name: 'set-limit' }).fill('80');
  await expect(limit).toContainText(`cedarloom ext run cswap set-limit --row '"3"' --input '80' --json`);
  await inBothSchemes(page, 'extension-row-action');
  // Another row's action reads the view again in another order; the open confirmation stays with account 3.
  await main.getByRole('button', { name: 'use for 2' }).click();
  await main.getByRole('group', { name: 'Confirm the action use for 2' }).getByRole('button', { name: 'Run' }).click();
  await expect(main.getByRole('row').nth(1).getByRole('cell').first()).toHaveText('2');
  await expect(limit).toContainText(`cedarloom ext run cswap set-limit --row '"3"' --input '80' --json`);
  await limit.getByRole('button', { name: 'Run' }).click();
  await expect(main.locator(':focus')).toContainText('"limit": 80');
  expect(sent).toEqual([
    ['/api/extensions/cswap/actions/use', { confirm: true, row: '2' }],
    ['/api/extensions/cswap/actions/set-limit', { confirm: true, row: '3', input: 80 }],
  ]);
});

test('extension action input: a schema with a required key beside its key pattern takes JSON, so every accepted value can be entered', async ({
  page,
}) => {
  const sent = postsOf(page);
  const listed = extensionFixture('ext-list.json');
  if (!Array.isArray(listed)) throw new Error('ext-list.json holds no list');
  const input = { type: 'object', patternProperties: { '^x': { type: 'string' } }, required: ['account'] };
  const tag = { name: 'tag', description: 'Tag an account.', view: 'accounts', input };
  await changesWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, [{ ...listed[0], actions: [tag] }, ...listed.slice(1)]],
      'POST /api/extensions/cswap/actions/tag': () => [200, { output: '{}' }],
    },
    '/x/cswap/accounts',
  );
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'tag' }).click();
  const ask = main.getByRole('group', { name: 'Confirm the action tag' });
  await ask.getByRole('textbox', { name: 'tag' }).fill('{"account":"alice"}');
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(main.locator(':focus')).toContainText('{}');
  expect(sent).toEqual([['/api/extensions/cswap/actions/tag', { confirm: true, input: { account: 'alice' } }]]);
});

// A run of cswap's long-running login as the app server answers it at its start.
const startedRun = (run: string): Record<string, unknown> => ({ run, lines: [], asking: false, ended: false });

// The runs of cswap's long-running login as the app server answers them: each start takes the next id, a reply ends the
// question, a stop ends the run as stopped, and `at` sets what the next read answers. A start answers once `answerAfter` settles.
const loginRuns = (answerAfter: Promise<void> = Promise.resolve()) => {
  const ids = ['6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10', '0c9a7a8e-1d2b-4e3f-8a5b-6c7d8e9f0a1b'] as const;
  const unused: string[] = [...ids];
  let now = startedRun(ids[0]);
  const answers: Answers = {
    'POST /api/extensions/cswap/actions/login/runs': async () => {
      await answerAfter;
      now = startedRun(unused.shift() ?? ids[1]);
      return [200, now];
    },
  };
  for (const run of ids) {
    answers[`GET /api/extension-runs/${run}`] = () => [200, now];
    answers[`POST /api/extension-runs/${run}/reply`] = () => {
      now = { ...now, asking: false };
      return [200, now];
    };
    answers[`POST /api/extension-runs/${run}/stop`] = () => {
      const command = 'cedarloom ext run cswap login --json';
      now = { ...startedRun(run), ended: true, refusal: { code: 'command.stopped', params: { command } } };
      return [200, now];
    };
  }
  return { ids, answers, at: (state: Record<string, unknown>) => (now = state) };
};

// The cswap accounts view with a long-running login whose runs `runs` answers and whose replies `reply` describes, its
// confirmation open; answers the confirmation and the area of its lines.
const withLogin = async (
  page: Page,
  runs: ReturnType<typeof loginRuns>,
  reply: Record<string, unknown> = { type: 'string' },
) => {
  const listed = extensionFixture('ext-list.json');
  if (!Array.isArray(listed)) throw new Error('ext-list.json holds no list');
  const login = { name: 'login', description: 'Sign in.', view: 'accounts', timeout: 600, reply };
  await changesWith(
    page,
    {
      ...extensions,
      ...runs.answers,
      'GET /api/extensions': () => [200, [{ ...listed[0], actions: [login] }, ...listed.slice(1)]],
    },
    '/x/cswap/accounts',
  );
  await page.getByRole('main').getByRole('button', { name: 'login' }).click();
  const ask = page.getByRole('main').getByRole('group', { name: 'Confirm the action login' });
  return { ask, lines: ask.getByRole('log', { name: 'Lines of login' }) };
};

test('extension long-running action: its confirmation lists its lines and links, asks for its reply in place, and nothing above its lines moves', async ({
  page,
}) => {
  const sent = postsOf(page);
  const runs = loginRuns();
  const { ask, lines } = await withLogin(page, runs);
  // The lines' area is there before Run, so what arrives moves nothing above it.
  await expect(lines).toBeVisible();
  await expect(lines.getByRole('link')).toHaveCount(0);
  // Where the lines and the buttons sit in the confirmation, and the lines' size, in whole pixels: the output taking the
  // focus may scroll the page.
  const cancel = ask.getByRole('button', { name: 'Cancel' });
  const placed = async (): Promise<number[]> => {
    const [box, area, button] = [await ask.boundingBox(), await lines.boundingBox(), await cancel.boundingBox()];
    const boxTop = box?.y ?? Number.NaN;
    return [area?.y, area?.height, button?.y].map((y, n) => Math.round((y ?? Number.NaN) - (n === 1 ? 0 : boxTop)));
  };
  const before = await placed();
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  const [link, local, faq] = ['https://example.test/device', 'http://[::1]', 'https://example.test/Docs_(FAQ)'];
  const shown = [{ progress: `Open ${link}, ${local} or (${faq}).` }, { ask: 'Enter the code' }];
  runs.at({ run: runs.ids[0], lines: shown.slice(0, 1), asking: false, ended: false });
  await expect(lines.getByRole('link', { name: link })).toHaveAttribute('href', link);
  await expect(lines.getByRole('link', { name: local })).toHaveAttribute('href', local);
  await expect(lines.getByRole('link', { name: faq })).toHaveAttribute('href', faq);
  runs.at({ run: runs.ids[0], lines: shown, asking: true, ended: false });
  const code = ask.getByRole('textbox', { name: 'login' });
  await expect(code).toBeVisible();
  expect(await placed()).toEqual(before);
  await code.fill('1234');
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(code).toBeHidden();
  await expect(lines).toBeFocused();
  runs.at({ run: runs.ids[0], lines: shown, asking: false, ended: true, output: '{\n  "account": 2\n}' });
  await expect(page.getByRole('main').locator(':focus')).toContainText('"account": 2');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  expect(await placed()).toEqual(before);
  expect(sent).toEqual([
    ['/api/extensions/cswap/actions/login/runs', { confirm: true }],
    [`/api/extension-runs/${runs.ids[0]}/reply`, { value: '1234', ask: 1 }],
  ]);
});

test('extension long-running action: a secret reply is typed masked, offers no saved password and is emptied once no longer asked for or sent', async ({
  page,
}) => {
  const sent = postsOf(page);
  const runs = loginRuns();
  const { ask } = await withLogin(page, runs, { type: 'string', writeOnly: true });
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  runs.at({ run: runs.ids[0], lines: [{ ask: 'Paste the key' }], asking: true, ended: false });
  const key = ask.getByLabel('login', { exact: true });
  await expect(key).toBeVisible();
  await expect(key).toHaveAttribute('type', 'password');
  await expect(key).toHaveAttribute('autocomplete', 'new-password');
  await key.fill('sk-ant-api03-unsent');
  runs.at({ run: runs.ids[0], lines: [{ ask: 'Paste the key' }], asking: false, ended: false });
  await expect(key).toBeHidden();
  await expect(key).toHaveValue('');
  runs.at({ run: runs.ids[0], lines: [{ ask: 'Paste the key' }], asking: true, ended: false });
  await expect(key).toBeVisible();
  await expect(key).toHaveValue('');
  await key.fill('sk-ant-api03-secret');
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(key).toBeHidden();
  await expect(key).toHaveValue('');
  expect(sent).toEqual([
    ['/api/extensions/cswap/actions/login/runs', { confirm: true }],
    [`/api/extension-runs/${runs.ids[0]}/reply`, { value: 'sk-ant-api03-secret', ask: 0 }],
  ]);
});

// cswap's login run from its confirmation, whose start answers once `answerAfter` settles; answers the posts the page sends,
// the runs and the confirmation.
const runLogin = async (page: Page, answerAfter?: Promise<void>) => {
  const sent = postsOf(page);
  const runs = loginRuns(answerAfter);
  const { ask } = await withLogin(page, runs);
  await ask.getByRole('button', { name: 'Run' }).click();
  return { sent, runs, ask };
};

// The posts of `count` runs, each started and then stopped.
const startedAndStopped = (runs: ReturnType<typeof loginRuns>, count: number) =>
  runs.ids.slice(0, count).flatMap((run) => [
    ['/api/extensions/cswap/actions/login/runs', { confirm: true }],
    [`/api/extension-runs/${run}/stop`, null],
  ]);

test('extension long-running action: Stop stops its run, and leaving the page stops the run it left', async ({
  page,
}) => {
  const { sent, runs, ask } = await runLogin(page);
  await ask.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('cedarloom ext run cswap login --json');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(4);
  expect(sent).toEqual(startedAndStopped(runs, 2));
});

test('extension long-running action: the document going away, as on a reload, stops the run it left', async ({
  page,
}) => {
  const { sent, runs, ask } = await runLogin(page);
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  // The event a reload or a closed tab fires: Chromium sends a stop that outlives its document past Playwright's view.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual(startedAndStopped(runs, 1));
});

test('extension long-running action: a run that starts after its page was left is stopped', async ({ page }) => {
  const answer = Promise.withResolvers<void>();
  const { sent, runs, ask } = await runLogin(page, answer.promise);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(ask).toHaveCount(0);
  answer.resolve();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual(startedAndStopped(runs, 1));
});

test('extension settings form: each setting by its schema, Save sends the value through ext set', async ({ page }) => {
  const sent = postsOf(page);
  await changesWith(
    page,
    {
      ...extensions,
      'POST /api/extensions/cswap/settings/threshold': () => [200, extensionFixture('ext-list.json')],
      'POST /api/extensions/cswap/settings/account-thresholds': () => [200, extensionFixture('ext-list.json')],
    },
    '/settings?tab=extensions',
  );
  const cswap = page.getByRole('group', { name: 'cswap' });
  const threshold = cswap.getByRole('spinbutton', { name: 'threshold', exact: true });
  await expect(threshold).toHaveValue('90');
  await expect(threshold).toHaveAttribute('max', '100');
  await expect(cswap.getByRole('spinbutton', { name: 'weekly-threshold' })).toHaveValue('');
  // The per-account limits edit as one row per account.
  const limits = cswap.getByRole('group', { name: 'account-thresholds' });
  await expect(limits.getByRole('spinbutton', { name: 'Value of 2 in account-thresholds' })).toHaveValue('85');
  // The extension without settings has no section.
  await expect(page.getByRole('group', { name: 'standup' })).toHaveCount(0);
  await inBothSchemes(page, 'extension-settings');
  await threshold.fill('85');
  await cswap.getByRole('group', { name: 'threshold', exact: true }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  const newKey = limits.getByRole('textbox', { name: 'New key for account-thresholds' });
  await newKey.fill('0');
  await expect(limits.getByRole('button', { name: 'Add' })).toBeDisabled();
  await newKey.fill('4');
  await limits.getByRole('button', { name: 'Add' }).click();
  await limits.getByRole('spinbutton', { name: 'Value of 4 in account-thresholds' }).fill('75');
  await limits.getByRole('button', { name: 'Save' }).click();
  await expect(limits.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/cswap/settings/threshold', { value: 85 }],
    ['/api/extensions/cswap/settings/account-thresholds', { value: { '2': 85, '4': 75 } }],
  ]);
});

test('plugins page installed: marks unapproved extensions and supports update, typed-id approve and remove', async ({
  page,
}) => {
  const sent = postsOf(page);
  const initialList = extensionFixture('ext-list.json');
  await changesWith(
    page,
    {
      ...extensions,
      'POST /api/extensions/cswap/update': () => [200, initialList],
      'POST /api/extensions/standup/approve': () => [200, initialList],
      'POST /api/extensions/standup/remove': () => [200, Array.isArray(initialList) ? initialList.slice(0, 1) : []],
    },
    '/plugins',
  );
  const main = page.getByRole('main');
  const cswap = main.getByRole('group', { name: 'cswap' });
  const standup = main.getByRole('group', { name: 'standup' });
  await expect(standup.getByRole('button', { name: 'Approve' })).toBeVisible();
  await accessibleInBoth(page);

  await cswap.getByRole('button', { name: 'Update' }).click();
  await cswap.getByRole('group', { name: 'Confirm updating cswap' }).getByRole('button', { name: 'Update' }).click();
  await expect(cswap.getByRole('status')).toBeVisible();

  await standup.getByRole('button', { name: 'Approve' }).click();
  const approveBox = standup.getByRole('group', { name: 'Confirm approving standup' });
  await expect(approveBox.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await approveBox.getByRole('textbox', { name: 'Type standup to confirm' }).fill('standup');
  await approveBox.getByRole('button', { name: 'Approve' }).click();
  await expect(standup.getByRole('status')).toBeVisible();

  await standup.getByRole('button', { name: 'Remove' }).click();
  await standup
    .getByRole('group', { name: 'Confirm removing standup' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(main.getByRole('status').first()).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/cswap/update', { confirm: true }],
    ['/api/extensions/standup/approve', { confirm: 'standup', commit: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b' }],
    ['/api/extensions/standup/remove', { confirm: true }],
  ]);
});

// cswap, with switch-next granted or not.
const cswapGranting = (granted: boolean) => [
  {
    id: 'cswap',
    version: '1.0.0',
    approved: true,
    views: [],
    actions: [
      { name: 'switch-next', description: 'Switch to the next account.', view: 'accounts', granted },
      { name: 'login', description: 'Sign in.', view: 'accounts', granted: false },
    ],
    settings: [],
  },
];

test('plugins page installed: lists each action the app runs without asking, and Revoke has it ask again', async ({
  page,
}) => {
  const sent = postsOf(page);
  await changesWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, cswapGranting(true)],
      'POST /api/extensions/cswap/actions/switch-next/revoke': () => [200, cswapGranting(false)],
    },
    '/plugins',
  );
  const cswap = page.getByRole('main').getByRole('group', { name: 'cswap' });
  await expect(cswap.getByRole('button', { name: 'Revoke switch-next' })).toBeVisible();
  await expect(cswap.getByRole('button', { name: 'Revoke login' })).toHaveCount(0);
  await accessibleInBoth(page);
  await cswap.getByRole('button', { name: 'Revoke switch-next' }).click();
  await expect(cswap.getByRole('status')).toBeVisible();
  await expect(cswap.getByRole('button', { name: 'Revoke switch-next' })).toHaveCount(0);
  expect(sent).toEqual([['/api/extensions/cswap/actions/switch-next/revoke', { confirm: true }]]);
});

test('plugins page approved and add from url: catalog installs with one confirm, URL requires typed id', async ({
  page,
}) => {
  const sent = postsOf(page);
  const initialList = extensionFixture('ext-list.json');
  const catalogList = extensionFixture('ext-catalog.json');
  const withChangelog = [
    ...(Array.isArray(initialList) ? initialList : []),
    { id: 'changelog', version: '0.1.0', approved: true, catalog: 'match', views: [], actions: [], settings: [] },
  ];
  await changesWith(
    page,
    {
      ...extensions,
      'GET /api/extensions/catalog': () => [200, catalogList],
      'POST /api/extensions/install-approved': () => [200, withChangelog],
      'POST /api/extensions/install-url': () => [200, withChangelog],
    },
    '/plugins?tab=approved',
  );
  const main = page.getByRole('main');
  await accessibleInBoth(page);
  const changelog = main.getByRole('group', { name: 'changelog', exact: true });
  await changelog.getByRole('button', { name: 'Install' }).click();
  const confirm = changelog.getByRole('group', { name: 'Confirm installing changelog' });
  await expect(confirm.locator('code')).toBeVisible();
  await confirm.getByRole('button', { name: 'Install' }).click();
  await expect(changelog.getByRole('status')).toBeVisible();
  await expect(changelog.getByRole('button', { name: 'Install', exact: true })).toBeDisabled();

  await main.getByRole('tab', { name: 'Add from URL' }).click();
  await accessibleInBoth(page);
  await expect(main.getByRole('note')).toBeVisible();
  const installBtn = main.getByRole('button', { name: 'Install and approve from URL' });
  await expect(installBtn).toBeDisabled();
  await main.getByRole('textbox', { name: 'Git repository URL' }).fill('https://github.com/acme/cedarloom-notes.git');
  await expect(installBtn).toBeDisabled();
  await main.getByRole('textbox', { name: 'Extension id' }).fill('notes');
  await expect(installBtn).toBeEnabled();
  await installBtn.click();
  await expect(main.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/install-approved', { id: 'changelog', confirm: true }],
    ['/api/extensions/install-url', { url: 'https://github.com/acme/cedarloom-notes.git', id: 'notes' }],
  ]);
});

test('the views group into Work, Monitor and Setup, the main content takes the focus, and t switches the theme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await changesWith(page, dashboards, '/');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.getByRole('group', { name: 'Work' }).getByRole('link')).toHaveText([
    'Home',
    'Inbox 2',
    'Board',
    'Projects',
    'Changes',
    'Tasks',
    'Cost',
    'Flows',
    'Triggers',
    'Metrics',
    'Bench',
  ]);
  await expect(nav.getByRole('group', { name: 'Monitor' }).getByRole('link')).toHaveText([
    'Health',
    'Kaizen',
    'Accounts',
  ]);
  await expect(nav.getByRole('group', { name: 'Setup' }).getByRole('link')).toHaveText(['Plugins', 'Settings']);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await viewLink(page, 'Board').click();
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible();
  await page.getByRole('button', { name: 'Light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Dark theme' })).toBeVisible();
  await accessible(page);
});

// Three defaults CedarLoom took for the owner on the morning of 2026-12-14, newest first.
const choicesMade = [
  {
    at: '2026-12-14T14:52:07.311Z',
    task: 'acme/app#45',
    reason: 'review threads of a bot that the follow-up answered',
    ask: 'elevated',
    asks: 'every',
    choice: 'resolve the review bot threads a follow-up answered',
    url: 'https://github.com/acme/app/pull/46#issuecomment-3301',
    risk: 'routine',
  },
  {
    at: '2026-12-14T11:20:43.090Z',
    task: 'acme/site#7',
    reason: 'checks passed and the change touches cedarloom.json',
    ask: 'never',
    asks: 'critical',
    choice: 'merge',
    url: 'https://github.com/acme/site/pull/9#issuecomment-3288',
    risk: 'critical',
  },
  {
    at: '2026-12-14T09:03:55.402Z',
    task: 'acme/app#89',
    reason: 'the worker ran out of time with the tests red',
    ask: 'critical',
    asks: 'elevated',
    choice: 'go on by the usual rules without needs-owner',
    url: null,
    risk: 'elevated',
  },
];

test('choices view: newest first with level and risk, kept by risk and level, an empty window, in light and dark', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-14T15:10:00.000Z') });
  await changesWith(
    page,
    {
      'GET /api/choices': () => [200, { choices: choicesMade }],
      'GET /api/choices?since=24h': () => [200, { choices: [] }],
    },
    '/kaizen?tab=choices',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('tab', { selected: true })).toHaveText('Choices made for you');
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveText([
    /^18 minutes ago.*acme\/app#45.*humanAt elevated.*Routine.*resolve the review bot threads.*CommentMark seen/,
    /acme\/site#7.*humanAt never.*Critical.*merge.*cedarloom\.json.*CommentMark seen/,
    /acme\/app#89.*humanAt critical.*Elevated.*go on by the usual rules.*tests red.*noneMark seen/,
  ]);
  await expect(rows.first().getByRole('link', { name: 'Comment' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/46#issuecomment-3301',
  );
  await inBothSchemes(page, 'choices');
  await panel.getByRole('combobox', { name: 'Risk' }).selectOption('Critical');
  await expect(rows).toHaveText([/acme\/site#7/]);
  await expect(page).toHaveURL(/[?&]risk=critical/);
  await panel.getByRole('combobox', { name: 'Risk' }).selectOption('Every risk');
  await panel.getByRole('combobox', { name: 'Level' }).selectOption('humanAt critical');
  await expect(rows).toHaveText([/acme\/app#89/]);
  await panel.getByRole('combobox', { name: 'Window' }).selectOption('Last 24 hours');
  await expect(panel).toContainText('No choice was made for you in this window that the risk, level and filter keep.');
  await accessibleInBoth(page);
});

test('never banner: every view shows a compact humanAt badge in the top bar linking to choices; none without it', async ({
  page,
}) => {
  let never = true;
  await changesWith(page, { 'GET /api/human-at-never': () => [200, { never }] });
  const badge = page.getByRole('region', { name: 'Status' }).getByRole('link', { name: 'humanAt: never' });
  await expect(badge).toBeVisible();
  await accessibleInBoth(page);
  await badge.click();
  await expect(page).toHaveURL(new URL('/kaizen?tab=choices', url).href);
  await expect(badge).toBeVisible();
  never = false;
  await page.reload();
  await expect(page.getByRole('main').getByRole('tab', { selected: true })).toHaveText('Choices made for you');
  await expect(badge).toHaveCount(0);
});

const compatAnswer = (status: 'ok' | 'mismatch', version: string) => ({ status, version, app: '0.12.0' });

test('cli compat banner: a CLI at another version offers Update CedarLoom and reloads after updating', async ({
  page,
}) => {
  let updated = false;
  await changesWith(
    page,
    {
      'GET /api/cli/compat': () => [200, updated ? compatAnswer('ok', '0.12.0') : compatAnswer('mismatch', '0.11.0')],
      'POST /api/cli/update': () => {
        updated = true;
        return [200, { output: 'updated to 0.12.0\n', restart: null }];
      },
      'GET /api/tasks': () =>
        updated ? [200, { tasks: [] }] : [502, { code: 'cli.mismatch', params: { version: '0.11.0', app: '0.12.0' } }],
    },
    '/tasks',
  );
  const alerts = page.getByRole('alert');
  await expect(alerts.first()).toContainText('0.11.0');
  await expect(alerts.first()).not.toContainText('$.0.');
  await accessibleInBoth(page);
  await alerts.first().getByRole('button', { name: 'Update CedarLoom' }).click();
  await expect(alerts).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('0 merged, 0 failed');
});

// The Tasks view of an app whose cedarloom is at 0.13.0, after Update CedarLoom answered `restart`; `restarted` says whether
// the app that followed answers on the port yet, with its proof and at 0.13.0. Returns the banner.
const updatedWith = async (page: Page, restart: unknown, restarted: () => boolean) => {
  await changesWith(
    page,
    {
      'GET /api/cli/compat': () => [
        200,
        restarted() ? { status: 'ok', version: '0.13.0', app: '0.13.0' } : compatAnswer('mismatch', '0.13.0'),
      ],
      'POST /api/cli/update': () => [200, { output: 'updated to 0.13.0\n', restart }],
      'GET /api/session/proof': () => [200, { proof: restarted() ? PROOF : null }],
      'POST /api/session': () => [200, { csrf: 'csrf' }],
      'GET /api/tasks': () => [200, { tasks: [] }],
    },
    '/tasks',
  );
  const banner = page.getByRole('alert').first();
  await banner.getByRole('button', { name: 'Update CedarLoom' }).click();
  return banner;
};
const STEP = 'npx @cedarloom/app@0.13.0';
const PROOF = 'p'.repeat(43);

test('cli restart: an update to another version restarts the app, keeps the banner while it reconnects, then signs in there', async ({
  page,
}) => {
  let restarted = false;
  const exchanged: unknown[] = [];
  const token = 't'.repeat(43);
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/session')) exchanged.push(request.postDataJSON());
  });
  const restart = { kind: 'restarting', version: '0.13.0', step: STEP, token, proof: PROOF };
  const banner = await updatedWith(page, restart, () => restarted);
  await expect(banner.getByRole('status')).toHaveText(
    'Restarting CedarLoom at 0.13.0. This page reconnects by itself.',
  );
  // The harness answers no watcher read, as an app that restarts: the bar says so before the screenshot.
  await expect(page.getByRole('region', { name: 'Status' }).getByRole('link', { name: /^App offline/ })).toBeVisible();
  await inBothSchemes(page, 'cli-restarting');
  expect(exchanged).toEqual([]);
  restarted = true;
  await expect.poll(() => exchanged, { timeout: 10_000 }).toEqual([{ token }]);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('cli restart: a tab whose CSRF value the restarted app refuses reads it again and keeps its state, so the next try works', async ({
  page,
}) => {
  // The app that followed holds `renewed`: the cookie both tabs share is its own, while this tab still sends `csrf`.
  let restarted = false;
  const sent: (string | undefined)[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/cli/update'))
      sent.push(request.headers()['x-cedarloom-csrf']);
  });
  await changesWith(
    page,
    {
      'GET /api/session': () => [200, { csrf: restarted ? 'renewed' : 'csrf' }],
      'GET /api/cli/compat': () => [200, compatAnswer('mismatch', '0.13.0')],
      'POST /api/cli/update': () =>
        sent.at(-1) === 'renewed'
          ? [200, { output: 'updated to 0.13.0\n', restart: null }]
          : [403, { code: 'session.csrf', params: {} }],
      'GET /api/tasks': () => [200, { tasks: [] }],
    },
    '/tasks',
  );
  const banner = page.getByRole('alert').first();
  // A mark on the banner's element: a reload, or views that unmount while the session is read again, drop it.
  await banner.evaluate((element) => element.setAttribute('data-kept', ''));
  // Wait until the banner mounts so the opening GET /api/session has already answered with `csrf`.
  restarted = true;
  const renewed = page.waitForResponse((response) => response.url().endsWith('/api/session'));
  await banner.getByRole('button', { name: 'Update CedarLoom' }).click();
  await renewed;
  await banner.getByRole('button', { name: 'Update CedarLoom' }).click();
  await expect(banner).toContainText('updated to 0.13.0');
  // The second try sent the new value, so the client was built again before it.
  expect(sent).toEqual(['csrf', 'renewed']);
  await expect(banner).toHaveAttribute('data-kept', '');
});

test('cli restart: an app that cannot restart itself says where it runs from and the step', async ({ page }) => {
  const from = '/opt/app/bin/cedarloom-app.js';
  const banner = await updatedWith(page, { kind: 'manual', version: '0.13.0', from, step: STEP }, () => false);
  await expect(banner).toContainText(from);
  await expect(banner).toContainText(STEP);
});

test('an update from a fix button or from the command palette runs Update CedarLoom and shows the restart that follows', async ({
  page,
}) => {
  const from = '/opt/app/bin/cedarloom-app.js';
  let restart: unknown = { kind: 'manual', version: '0.13.0', from, step: STEP };
  await changesWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': () => [
        200,
        { checks: [{ id: 'plugin', status: 'warn', text: 'cedarloom 0.12.0; 0.13.0 available' }] },
      ],
      'POST /api/cli/update': () => [200, { output: 'updated to 0.13.0\n', restart }],
      // The restarted app never answers here, so the palette's update stays under way.
      'GET /api/session/proof': () => [200, { proof: null }],
    },
    '/health',
  );
  const sent = postedPaths(page);
  const row = page
    .getByRole('main')
    .getByRole('table')
    .first()
    .getByRole('row', { name: /^plugin/ });
  await row.getByRole('button', { name: 'Update CedarLoom' }).click();
  await expect(row).toContainText(STEP);
  restart = { kind: 'restarting', version: '0.13.0', step: STEP, token: 't'.repeat(43), proof: PROOF };
  const { palette, search } = await openPalette(page);
  await search.fill('plugin warns');
  await page.keyboard.press('Enter');
  await palette.getByRole('button', { name: 'Make the change' }).click();
  // While the app restarts, the palette shows what the update printed and the step to start the app by hand.
  await expect(palette).toContainText('updated to 0.13.0');
  await expect(palette).toContainText(STEP);
  expect(sent).toEqual(['/api/cli/update', '/api/cli/update']);
});

test('cli compat parse mismatch: a failure at the app version keeps the report link', async ({ page }) => {
  await changesWith(
    page,
    {
      'GET /api/tasks': () => [
        502,
        {
          code: 'command.shape',
          params: {
            command: 'cedarloom tasks --json',
            program: 'cedarloom',
            field: '$.0.score',
            version: '0.12.0',
            app: '0.12.0',
          },
        },
      ],
    },
    '/tasks',
  );
  const alerts = page.getByRole('alert');
  await expect(alerts).toHaveCount(1);
  await expect(alerts.first().getByRole('link', { name: 'Report an issue' })).toBeVisible();
  await accessibleInBoth(page);
});

test('cli compat kept failure: retained answer with a shape failure header shows the report link', async ({ page }) => {
  const failure = encodeURIComponent(
    JSON.stringify({
      code: 'command.shape',
      params: {
        command: 'cedarloom config compare',
        program: 'cedarloom',
        field: '$.rows',
        version: '0.41.0',
        app: '0.12.0',
      },
    }),
  );
  await changesWith(
    page,
    {
      ...machine,
      'GET /api/config': () => [200, compared, { age: '30', 'cedarloom-failure': failure }],
    },
    '/settings?tab=config',
  );
  const status = page.getByRole('status');
  await expect(status.getByRole('link', { name: 'Report an issue' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('features.monitor');
  await accessibleInBoth(page);
});

// Three watched repositories of two organizations, GitHub's read of two of them and the cost rows of one.
const projectRepos = [
  { repo: 'acme/app', paused: false, clone: '/home/sam/src/app' },
  { repo: 'acme/site', paused: false, clone: null },
  { repo: 'beta/docs', paused: true, clone: null },
];
const projectRelease = {
  tag: 'v1.4.0',
  published: '2026-11-18T09:00:00Z',
  url: 'https://github.com/acme/app/releases/1',
};
const projects = [
  { repo: 'acme/app', openIssues: 9, release: projectRelease, checks: 'FAILURE' },
  { repo: 'acme/site', openIssues: 2, release: null, checks: null },
];
const projectCost = [
  { repo: 'acme/app', tokens: 1_200_000 },
  { repo: 'acme/app', tokens: 300_000 },
];
const projectAnswers: Answers = {
  ...dashboards,
  'GET /api/watcher/repos': () => [200, { repos: projectRepos, findings: [] }],
  'GET /api/projects': () => [200, { projects, findings: [] }],
  'GET /api/cost?by=day&since=7d': () => [200, { periods: [], rows: projectCost, tasks: [], repos: ['acme/app'] }],
};
test('projects: each watched repository under its organization shows what the watcher and GitHub say of it and links its views', async ({
  page,
}) => {
  await changesWith(page, projectAnswers, '/projects');
  await expect(viewLink(page, 'Projects')).toHaveAttribute('aria-current', 'page');
  const acme = page.getByRole('region', { name: 'acme' });
  await expect(acme.getByRole('row')).toHaveCount(3);
  const app = acme.getByRole('row', { name: /^app/ });
  // Repository and clone, workers, pull requests (open, for you, ready), issues (open, ready), checks, release, tokens, links.
  await expect(app.getByRole('cell')).toHaveText([
    /^app\s*\/home\/sam\/src\/app$/,
    '1',
    '1',
    '0',
    '0',
    '9',
    '2',
    /\w/,
    /^v1\.4\.0/,
    '1.5M',
    /\w/,
  ]);
  await expect(app.getByRole('link', { name: 'v1.4.0' })).toHaveAttribute('href', projectRelease.url);
  const named = (view: string, repo: string) => page.getByRole('link', { name: `${view} of ${repo}` });
  await expect(named('Changes', 'acme/app')).toHaveAttribute('href', /^\/changes\?clone=acme(%2F|\/)app$/);
  await expect(named('Board', 'acme/app')).toHaveAttribute('href', /^\/board\?repo=acme(%2F|\/)app$/);
  await expect(named('Settings', 'acme/app')).toHaveAttribute('href', /^\/settings\?clone=acme(%2F|\/)app$/);
  await expect(named('Changes', 'acme/site')).toHaveCount(0);
  await expect(named('Settings', 'acme/site')).toHaveAttribute('href', '/settings');
  // GitHub's read names no beta/docs: its issues, checks and release stay a dash.
  const docs = page.getByRole('region', { name: 'beta' }).getByRole('row', { name: /^docs/ }).getByRole('cell');
  await Promise.all([5, 6, 7, 8].map((column) => expect(docs.nth(column)).toContainText('–')));
  await page.getByRole('button', { name: /^acme/ }).click();
  await expect(acme.getByRole('table')).toHaveCount(0);
  await accessibleInBoth(page);
});

test('inventory: Plugins lists the skills, hooks, rules and approved extensions CedarLoom adds to the agents', async ({
  page,
}) => {
  const inventory = {
    skills: ['workflow', 'kaizen'],
    hooks: [
      { agent: 'claude-code', state: 'on', fix: null },
      { agent: 'codex', state: 'off', fix: 'trust hooks in Codex' },
    ],
    rules: [
      { name: 'organization', file: '/org/rules.md', error: 'EACCES' },
      { name: 'working rules', file: '/plugin/instructions/global.md', error: null },
    ],
    extensions: [{ id: 'ponytail', version: '0.2.0' }],
  };
  await changesWith(page, { ...machine, 'GET /api/inventory': () => [200, inventory] }, '/plugins?tab=inventory');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Skills' })).toBeVisible();
  await expect(main.getByText('kaizen', { exact: true })).toBeVisible();
  const codex = main.getByRole('row', { name: /codex/ });
  await expect(codex.getByText('Off')).toBeVisible();
  await expect(codex.getByText('trust hooks in Codex')).toBeVisible();
  await expect(main.getByText('/plugin/instructions/global.md')).toBeVisible();
  await expect(
    main
      .getByRole('listitem')
      .filter({ hasText: '/org/rules.md' })
      .getByText(/EACCES/),
  ).toBeVisible();
  await expect(main.getByText('ponytail', { exact: true })).toBeVisible();
  await accessibleInBoth(page);
});

test('inventory: each empty part of the inventory says so', async ({ page }) => {
  const empty = { skills: [], hooks: [], rules: [], extensions: [] };
  await changesWith(page, { ...machine, 'GET /api/inventory': () => [200, empty] }, '/plugins?tab=inventory');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveCount(4);
  await expect(main.getByRole('table')).toHaveCount(0);
  await expect(main.getByRole('list')).toHaveCount(0);
  await expect(main.locator('code')).toHaveCount(0);
  await accessibleInBoth(page);
});

test('palette: lists watched projects in a Projects group and opens a searched project', async ({ page }) => {
  await changesWith(page, projectAnswers, '/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  const { palette, search } = await openPalette(page);
  await expect(palette.getByRole('group', { name: 'Projects' }).getByRole('option')).toHaveText([
    /^acme\/app/,
    /^acme\/site/,
    /^beta\/docs/,
  ]);
  await search.fill('acme/site');
  const options = palette.getByRole('option');
  await expect(options.first()).toHaveAccessibleName(/^acme\/site/);
  await expect(options.nth(1)).toHaveAccessibleName(/^Pause acme\/site/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/projects\?repo=acme(%2F|\/)site$/);
  await expect(page.getByRole('region', { name: 'acme' }).getByRole('row', { name: /^site/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'beta' })).toHaveCount(0);
});

// A flow with side outcomes into end steps: a built-in copy, read-only, and a user copy, editable.
const FLOW_STEPS = [
  {
    id: 'ready',
    kind: 'script',
    writeAccess: 'read-only',
    script: 'ready-check',
    transitions: { ok: 'build', rejected: 'refine', fail: 'failed' },
  },
  {
    id: 'build',
    kind: 'skill',
    skill: 'workflow',
    writeAccess: 'workspace',
    transitions: { ok: 'gate', fail: 'failed' },
  },
  {
    id: 'gate',
    kind: 'gate',
    writeAccess: 'read-only',
    gateKind: 'owner',
    transitions: { approved: 'merged', rejected: 'failed' },
  },
  { id: 'merged', kind: 'end', writeAccess: 'read-only', outcome: 'merged' },
  { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  { id: 'refine', kind: 'end', writeAccess: 'read-only', outcome: 'refine' },
];
const flowShown = (id: string, name: string, layer: 'builtin' | 'user') => ({
  id,
  layer,
  file: `/flows/${name}.flow.json`,
  planHash: HASH,
  template: {
    schemaVersion: 1,
    id,
    name,
    description: 'From a ready issue to a merge.',
    entry: 'ready',
    steps: FLOW_STEPS,
  },
  extensionChecks: [],
  resolvedSteps: null,
  resolvedInstructions: null,
  resolveError: null,
});
const flowAnswers: Answers = {
  'GET /api/flows': () => [
    200,
    {
      templates: [
        { id: 'builtin/deliver', name: 'Deliver', layer: 'builtin', file: '/flows/Deliver.flow.json', planHash: HASH },
        { id: 'quick', name: 'Quick', layer: 'user', file: '/flows/Quick.flow.json', planHash: HASH },
      ],
    },
  ],
  'GET /api/flows/show?id=builtin/deliver': () => [200, flowShown('builtin/deliver', 'Deliver', 'builtin')],
  'GET /api/flows/show?id=quick': () => [200, flowShown('quick', 'Quick', 'user')],
  'GET /api/flows/catalog': () => [200, { skills: [], scripts: [], modelRoles: [], instructions: [], variables: [] }],
  'GET /api/journal': () => [200, { runs: [], findings: [] }],
};

// Wide enough that the canvas beside the step panel shows the end lane the drags reach.
const FLOW_VIEWPORT = { width: 1600, height: 1000 };
const flowCard = (page: Page, id: string): Locator => page.locator(`.react-flow__node[data-id="${id}"]`);
// The card's outcome handles, by the outcome each starts: `+` is the new-outcome handle.
const outcomeHandles = (card: Locator): Promise<(string | null)[]> =>
  card
    .locator('.flows-card-outcome .react-flow__handle')
    .evaluateAll((handles) => handles.map((handle) => handle.getAttribute('data-handleid')));

test('flows canvas: a built-in flow lists its steps top to bottom, groups its side outcomes and draws them on hover', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=builtin/deliver');
  const canvas = page.getByRole('application', { name: 'Flow diagram for Deliver' });
  await expect(canvas.getByRole('group', { name: /^Step ready \(script\)/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await Promise.all(
    ['Full screen', 'Reset layout'].map((name) => expect(page.getByRole('button', { name })).toBeVisible()),
  );
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Steps in order' }).getByRole('button')).toHaveText([
    'ready',
    'build',
    'gate',
    'merged',
    'failed',
    'refine',
  ]);
  const ready = flowCard(page, 'ready');
  expect(await outcomeHandles(ready)).toEqual(['ok', 'rejected', 'fail']);
  await expect(ready.locator('.flows-card-outcome[data-side="true"]')).toHaveCount(2);
  await expect(canvas.locator('.react-flow__handle[data-handleid="+"]')).toHaveCount(0);
  // A side edge shows while its step is hovered or selected.
  await expect(page.locator('.react-flow__edge[data-id="build:fail:failed"]')).toHaveCount(0);
  await flowCard(page, 'build').hover();
  await expect(page.locator('.react-flow__edge[data-id="build:fail:failed"]')).toHaveCount(1);
  await canvas.getByRole('group', { name: /^Step gate/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/step=gate/);
  await accessible(page);
});

// Drags with the mouse from the center of `from` to the center of `to`, in steps, as React Flow's handlers expect,
// once the canvas has left React Flow's initial viewport for the opening view.
const dragBetween = async (page: Page, from: Locator, to: Locator): Promise<void> => {
  await expect(page.locator('.react-flow__viewport')).not.toHaveAttribute('style', /translate\(0px, 0px\) scale\(1\)/);
  await from.hover();
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (a === null || b === null) throw new Error('a drag end is not visible');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
};

// Drags step gate away from where the layout placed it; returns that place and how to read the step's place.
const moveGate = async (page: Page): Promise<{ placeOf: () => Promise<string>; placed: string }> => {
  const gate = flowCard(page, 'gate');
  const placeOf = (): Promise<string> => gate.evaluate((node: HTMLElement) => node.style.transform);
  const placed = await placeOf();
  await dragBetween(page, gate.locator('.flows-card-title'), page.getByRole('button', { name: 'Reset layout' }));
  await expect.poll(placeOf).not.toBe(placed);
  return { placeOf, placed };
};

test('flows canvas: the wheel scrolls the page, the outline follows it and jumps to a step, Full screen zooms and pans', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await changesWith(page, flowAnswers, '/flows?id=builtin/deliver');
  const viewport = page.locator('.react-flow__viewport');
  const outline = page.getByRole('navigation', { name: 'Steps in order' });
  // The flow shrinks to the width of the page view.
  await expect(viewport).toHaveAttribute('style', /scale\(0\./);
  const placed = await viewport.getAttribute('style');
  await flowCard(page, 'ready').hover();
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  expect(await viewport.getAttribute('style')).toBe(placed);
  await outline.getByRole('button', { name: 'build' }).click();
  await expect(outline.getByRole('button', { name: 'build' })).toHaveAttribute('aria-current', 'step');
  await expect(flowCard(page, 'build')).toBeInViewport();
  // Selecting a step keeps the page where it is.
  const scrolled = await page.evaluate(() => window.scrollY);
  await flowCard(page, 'build').click();
  await expect(page).toHaveURL(/step=build/);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Steps in order' })).toHaveCount(0);
  await expect(page.locator('.react-flow__minimap')).toBeVisible();
  await expect.poll(() => viewport.getAttribute('style')).not.toBe(placed);
  const opening = await viewport.getAttribute('style');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => viewport.getAttribute('style')).not.toBe(opening);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  await expect.poll(() => viewport.getAttribute('style')).toBe(placed);
});

test('flows canvas: Full screen keeps the step panel in reach, so a step is renamed without leaving it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await changesWith(page, flowAnswers, '/flows?id=quick');
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await flowCard(page, 'build').dblclick();
  await expect(page.locator('#flows-step-id')).toBeFocused();
  await expect(page.locator('#flows-step-id')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
});

test('flows canvas: an editable flow connects a new outcome by drag, removes it with Delete and moves steps', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=quick');
  const build = flowCard(page, 'build');
  await dragBetween(
    page,
    build.locator('.flows-card-add .react-flow__handle'),
    flowCard(page, 'refine').locator('.flows-card-in'),
  );
  await page.getByRole('menuitem', { name: 'retry' }).click();
  await expect.poll(() => outcomeHandles(build)).toEqual(['ok', 'fail', 'retry', '+']);
  await expect(page.getByRole('button', { name: 'Preview & save' })).toBeEnabled();
  await page.getByRole('group', { name: 'Transition retry from build to refine' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect.poll(() => outcomeHandles(build)).toEqual(['ok', 'fail', '+']);
  const { placeOf, placed } = await moveGate(page);
  await page.getByRole('button', { name: 'Reset layout' }).click();
  await expect.poll(placeOf).toBe(placed);
  // The button's tooltip fades out first: axe reads its colors mid-fade.
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await accessible(page);
});

const flowPanel = (page: Page): Locator => page.getByRole('complementary', { name: 'Step and flow settings' });

test('flows canvas: each new draft opens at its own layout, whatever was moved in the draft before it', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=quick');
  const duplicate = page.getByRole('button', { name: 'Duplicate', exact: true });
  await duplicate.click();
  const { placeOf, placed } = await moveGate(page);
  await duplicate.click();
  await expect.poll(placeOf).toBe(placed);
});

test('flows canvas: at 1280px the templates sit in a row above the flow and the canvas keeps the width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await changesWith(page, flowAnswers, '/flows?id=builtin/deliver');
  const canvas = page.locator('.flows-canvas');
  await expect(canvas).toBeVisible();
  // Beside the step panel and the sidebar the flow still has room for a column of steps.
  expect((await canvas.boundingBox())?.width).toBeGreaterThanOrEqual(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await canvas.boundingBox();
  await page.getByRole('button', { name: /^Quick/ }).hover();
  await flowCard(page, 'build').click();
  expect(await canvas.boundingBox()).toEqual(box);
  await page.getByRole('button', { name: /^Quick/ }).click();
  await expect(page).toHaveURL(/id=quick/);
  await accessible(page);
});

test('flows panel: a built-in shows the selected step to read, and Duplicate to edit opens a copy on the same step', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=builtin/deliver&step=build');
  const panel = flowPanel(page);
  await expect(panel.locator('input, select, textarea')).toHaveCount(0);
  await panel.getByRole('button', { name: 'gate', exact: true }).click();
  await expect(page).toHaveURL(/step=gate/);
  await expect(flowCard(page, 'gate').locator('.flows-card')).toHaveAttribute('data-selected', 'true');
  await panel.getByRole('button', { name: 'Duplicate to edit' }).click();
  await expect(page.locator('#flows-step-id')).toHaveValue('gate');
  await flowCard(page, 'gate').focus();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/step=/);
  await expect(panel.getByRole('textbox', { name: 'Name' })).toBeEditable();
  await accessible(page);
});

test('flows edit: the palette adds a step, undo and redo step through it, Delete removes it, and the Definition tab follows', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=quick');
  await page.getByRole('button', { name: /^Add step Gate/ }).press('Enter');
  const added = flowCard(page, 'gate-1');
  await expect(added).toHaveCount(1);
  await expect(page).toHaveURL(/step=gate-1/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(added).toHaveCount(0);
  await expect(page).not.toHaveURL(/step=/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(added).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(added).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await added.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/step=gate-1/);
  await page.keyboard.press('Delete');
  await expect(added).toHaveCount(0);
  await flowCard(page, 'build').click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(added).toHaveCount(1);
  await expect(page).toHaveURL(/step=build/);
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(page.locator('.flows-keys')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Definition' }).click();
  const definition = page.getByRole('textbox', { name: 'Definition' });
  await definition.fill('{');
  await expect(page.getByRole('alert')).toBeVisible();
  await definition.fill(JSON.stringify({ ...flowShown('quick', 'Quick', 'user').template, name: 'Renamed' }));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Diagram' }).click();
  await expect(page.getByRole('application', { name: 'Flow diagram for Renamed' })).toBeVisible();
  await accessible(page);
});

// The flows answers with a catalog of variables and a user instruction file, and a validate, preview and save that pass; saved holds
// the template the save sent.
const stepKindAnswers = (saved: { body?: unknown }): Answers => ({
  ...flowAnswers,
  'GET /api/flows/catalog': () => [
    200,
    {
      skills: [{ name: 'workflow', layer: 'core' }],
      scripts: [{ id: 'ready-check', writeAccess: 'read-only', watcherSafe: true }],
      modelRoles: ['build'],
      instructions: [{ file: 'triage.md', layer: 'user', sha256: HASH }],
      variables: [
        { name: 'repo', class: 'safe' },
        { name: 'issue', class: 'safe' },
        { name: 'steps.<id>.outcome', class: 'safe' },
        { name: 'steps.<id>.summary', class: 'untrusted' },
      ],
    },
  ],
  'POST /api/flows/validate': () => [200, { valid: true, id: 'quick', scope: 'user', planHash: HASH }],
  'POST /api/flows/preview': () => [
    200,
    {
      id: 'quick',
      file: '/flows/Quick.flow.json',
      previousPlanHash: HASH,
      nextPlanHash: HASH,
      changed: true,
      stepsAdded: [],
      stepsRemoved: [],
      stepsChanged: [],
    },
  ],
  'POST /api/flows/save': (request): Reply => {
    const body: unknown = request.postDataJSON();
    saved.body = body;
    return [200, { id: 'quick', file: '/flows/Quick.flow.json', previousPlanHash: HASH, planHash: HASH }];
  },
});

// Adds a script step and switches it to a command, by the keyboard.
const commandForm = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Add step Script/ }).press('Enter');
  await expect(page).toHaveURL(/step=script-1/);
  await page
    .getByRole('radiogroup', { name: 'What the script step runs' })
    .getByRole('radio', { name: 'Command' })
    .focus();
  await page.keyboard.press('Space');
};

// Adds a script step and makes it the command make {{issue}}, by the keyboard.
const addCommandStep = async (page: Page): Promise<void> => {
  await commandForm(page);
  await page.getByRole('textbox', { name: 'Program' }).fill('make');
  await page.getByRole('button', { name: 'Add an argument' }).press('Enter');
  await page.getByRole('button', { name: 'Insert variable into Argument 1' }).press('Enter');
  // An argument lists the safe variables alone: no worker's summary.
  await expect(page.getByRole('menuitem', { name: /summary/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '{{issue}}' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Argument 1' })).toHaveValue('{{issue}}');
};

// Adds an instruction step that follows the user's triage.md, by the keyboard.
const addFileStep = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Add step Instruction/ }).press('Enter');
  await expect(page).toHaveURL(/step=instruction-1/);
  await page
    .getByRole('radiogroup', { name: 'Where the instruction comes from' })
    .getByRole('radio', { name: 'File' })
    .focus();
  await page.keyboard.press('Space');
  await page.getByRole('combobox', { name: 'Instruction file' }).selectOption('triage.md');
};

// Opens step from and routes outcome to target: the transition's own select where it has one, else a new transition.
const route = async (page: Page, from: string, outcome: string, target: string): Promise<void> => {
  await flowCard(page, from).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`step=${from}`));
  await expect(page.getByRole('textbox', { name: 'Step ID' })).toHaveValue(from);
  const existing = page.getByRole('combobox', { name: outcome, exact: true });
  if ((await existing.count()) > 0) {
    await existing.selectOption(target);
    return;
  }
  await page.getByRole('combobox', { name: 'Outcome', exact: true }).selectOption(outcome);
  await page.getByRole('combobox', { name: 'Target', exact: true }).selectOption(target);
  await page.getByRole('button', { name: 'Add transition' }).press('Enter');
};

test('flow step kinds: with the keyboard, a person adds Command, Skill and File steps, inserts {{issue}} into an argument, and saves', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  const saved: { body?: unknown } = {};
  await changesWith(page, stepKindAnswers(saved), '/flows?id=quick');
  await addCommandStep(page);
  await page.getByRole('button', { name: /^Add step Skill/ }).press('Enter');
  await expect(page).toHaveURL(/step=skill-1/);
  await addFileStep(page);
  // The new steps go on the flow's path: ready, script-1, skill-1, instruction-1, then build, each failing to failed.
  await route(page, 'ready', 'ok', 'script-1');
  await route(page, 'script-1', 'ok', 'skill-1');
  await route(page, 'script-1', 'fail', 'failed');
  await route(page, 'skill-1', 'ok', 'instruction-1');
  await route(page, 'skill-1', 'fail', 'failed');
  await route(page, 'instruction-1', 'ok', 'build');
  await route(page, 'instruction-1', 'fail', 'failed');
  await page.getByRole('button', { name: 'Preview & save' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).press('Enter');
  await expect.poll(() => saved.body).toBeTruthy();
  expect(saved.body).toMatchObject({
    template: {
      steps: expect.arrayContaining([
        expect.objectContaining({ id: 'ready', transitions: expect.objectContaining({ ok: 'script-1' }) }),
        expect.objectContaining({
          id: 'script-1',
          kind: 'script',
          run: ['make', '{{issue}}'],
          transitions: { ok: 'skill-1', fail: 'failed' },
        }),
        expect.objectContaining({
          id: 'skill-1',
          kind: 'skill',
          skill: 'workflow',
          transitions: { ok: 'instruction-1', fail: 'failed' },
        }),
        expect.objectContaining({
          id: 'instruction-1',
          kind: 'instruction',
          file: 'triage.md',
          transitions: { ok: 'build', fail: 'failed' },
        }),
      ]),
    },
  });
});

test('flows accessible: the step kind forms, a command with its argument and exit code and an instruction file, pass WCAG 2.2 AA', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, stepKindAnswers({}), '/flows?id=quick');
  await commandForm(page);
  await page.getByRole('button', { name: 'Add an argument' }).press('Enter');
  await page.getByRole('button', { name: 'Add an exit code' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Exit code of row 1' })).toHaveValue('0');
  await accessible(page);
  await page.getByRole('button', { name: /^Add step Instruction/ }).press('Enter');
  await page
    .getByRole('radiogroup', { name: 'Where the instruction comes from' })
    .getByRole('radio', { name: 'File' })
    .focus();
  await page.keyboard.press('Space');
  await accessible(page);
});

test('flow exit codes: a code typed into a row stays in that row when it sorts after another row', async ({ page }) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, stepKindAnswers({}), '/flows?id=quick');
  await commandForm(page);
  await page.getByRole('button', { name: 'Add an exit code' }).press('Enter');
  await page.getByRole('button', { name: 'Add an exit code' }).press('Enter');
  await page.getByRole('textbox', { name: 'Exit code of row 1' }).fill('5');
  await expect(page.getByRole('textbox', { name: 'Exit code of row 1' })).toHaveValue('5');
  await expect(page.getByRole('textbox', { name: 'Exit code of row 2' })).toHaveValue('1');
});

test('flows validate: a changed draft is checked after a pause, and the error marks the step it names', async ({
  page,
}) => {
  const invalid = {
    ...flowAnswers,
    'POST /api/flows/validate': (): Reply => [
      409,
      { code: 'flow.invalid', params: { reason: 'flow.step build: cannot reach any end step', step: 'build' } },
    ],
  };
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, invalid, '/flows?id=quick');
  const status = page.locator('.flows-check');
  await expect(status).toHaveAttribute('data-state', 'idle');
  const width = (await status.boundingBox())?.width;
  await page.getByRole('button', { name: /^Add step Gate/ }).press('Enter');
  await expect(status).toHaveAttribute('data-state', 'invalid');
  expect((await status.boundingBox())?.width).toBe(width);
  await expect(flowCard(page, 'build').locator('.flows-card')).toHaveAttribute('data-invalid', 'true');
  await status.click();
  await expect(page).toHaveURL(/step=build/);
  await expect(flowPanel(page).locator('.flows-panel-error')).toContainText('cannot reach any end step');
  await accessible(page);
});
