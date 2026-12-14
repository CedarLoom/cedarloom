import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';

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

// The view at `path`, opened by URL, once its request is answered without an error.
const opened = async (page: Page, path: string, view: string): Promise<void> => {
  await page.goto(new URL(path, url).href);
  await expect(viewLink(page, view)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(view);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
};

test('the token in the fragment opens the session, leaves the address and each view renders', async ({ page }) => {
  // The printed link pasted into a tab that already shows the page without a session.
  await page.goto(new URL('/', url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.goto(url);
  await expect(page).toHaveURL(new URL('/', url).href);
  await expect(viewLink(page, 'Home')).toHaveAttribute('aria-current', 'page');
  await viewLink(page, 'Doctor').click();
  await expect(page.getByRole('main').getByRole('table')).toBeVisible();
  const plugin = 'https://cedarloom.github.io/cedarloom/';
  await expect(page.getByRole('link', { name: plugin })).toHaveAttribute('href', plugin);
  await accessible(page);
  await opened(page, '/changes', 'Changes');
  await accessible(page);
  await opened(page, '/doctor', 'Doctor');
  // A view's link changes the URL, and Back returns to the view before it.
  await viewLink(page, 'Changes').click();
  await expect(page).toHaveURL(new URL('/changes', url).href);
  await page.goBack();
  await expect(viewLink(page, 'Doctor')).toHaveAttribute('aria-current', 'page');
  // The printed link opened again: its token is spent, the cookie of the first opening holds.
  const again = await page.context().newPage();
  await again.goto(url);
  await viewLink(again, 'Doctor').click();
  await expect(again.getByRole('main').getByRole('table')).toBeVisible();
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
type Answers = Record<string, (() => [number, unknown] | Promise<[number, unknown]>) | undefined>;

// The view at `path`, by default Changes, with the API answered by `answers`, by method and path: no recorded change is
// needed. An unlisted request fails as one the server never answered.
const changesWith = async (page: Page, answers: Answers, path = '/changes'): Promise<void> => {
  const all: Answers = {
    'GET /api/session': () => [200, { csrf: 'csrf' }],
    'GET /api/changes': () => [200, { changes: [r1] }],
    'GET /api/changes/r1': () => [200, { ...r1, planHash: HASH, operations: steps, generatedFrom: [] }],
    'GET /api/changes/r1/undo': () => [200, preview],
    'GET /api/changes/r1/diff': () => [200, diff],
    ...answers,
  };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const answer = all[`${request.method()} ${new URL(request.url()).pathname}`];
    if (answer === undefined) return route.abort();
    const [status, json] = await answer();
    return route.fulfill({ status, json });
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
  await accessible(page);
});

test('the Changes view shows the diff of each step and withholds a credentials file', async ({ page }) => {
  await changesWith(page, {});
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('heading', { name: '0 .claude/notes.md' })).toBeVisible();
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
      listed++ === 0 ? [200, { changes: [r1] }] : [500, { code: 'store.unreadable', params: { path: 'runs.sqlite' } }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});

test('a view whose script does not load shows an alert in the shell that takes the focus', async ({ page }) => {
  await page.route('**/assets/doctor-*.js', (route) => route.abort());
  await changesWith(page, {});
  await viewLink(page, 'Doctor').click();
  await expect(page.getByRole('main').getByRole('alert')).toBeFocused();
  await expect(viewLink(page, 'Doctor')).toHaveAttribute('aria-current', 'page');
});

test('a change opened by URL stays on reload, and its list link focuses the change it left', async ({ page }) => {
  await changesWith(page, {}, '/changes/r1');
  await expect(viewLink(page, 'Changes')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('table')).toHaveCount(2);
  await accessible(page);
  await page.reload();
  await expect(page.getByRole('table')).toHaveCount(2);
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(new URL('/changes/r1', url).href);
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
    { host: 'claude-code', key: 'version', suggested: '0.25.0', actual: '0.25.0', state: 'match' },
    {
      host: 'claude-code',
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
const shortcuts = {
  status: 'watcher: running, process 4\n',
  logs: 'polled acme/site\n',
  list: 'no workers\n',
};
const pullRequests = [
  { repo: 'acme/docs', number: 7, title: 'feat: search', url: 'https://github.com/acme/docs/pull/7' },
];
const machine: Answers = {
  'GET /api/config': () => [200, compared],
  'GET /api/todo': () => [200, { ...ownerSteps, findings: [] }],
  'GET /api/needs-owner': () => [200, { pullRequests }],
  'GET /api/watcher': () => [200, shortcuts],
  'GET /api/watcher/repos': () => [200, { repos: ['acme/site'] }],
};

const start = (number: number, title: string, source: string, held: string | null = null) => ({
  class: 'issue',
  source,
  repo: 'acme/app',
  number,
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
    runtime: 'plain',
    maxWorkers: 'auto',
  },
  limits: [{ name: 'host', workers: 1, open: 1, starting: 0, maxOpenPullRequests: 10 }],
  inProgress: [
    {
      kind: 'coordinator',
      repo: 'acme/app',
      numbers: [12, 13],
      titles: ['Add the export', 'Fix the import'],
      runtime: 'plain',
      started: '2026-11-19T05:40:00.000Z',
      status: 'running',
      job: 'coordinator-acme-app-12',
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
      watcher: 'skip: its follow-up worker runs',
      followUps: 0,
      needsOwner: null,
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
        { number: 14, title: 'Sort the list', priority: 'cl:p1', size: 'S', blockers: [], blocks: 2 },
        { number: 15, title: 'Name the files', priority: null, size: 'M', blockers: ['#12'], blocks: 0 },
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
const dashboards: Answers = {
  'GET /api/overview': () => [200, overview],
  'GET /api/queue': () => [200, queue],
  'GET /api/setup': () => [200, setup],
  'GET /api/tasks': () => [200, { tasks: [] }],
  'GET /api/thresholds': () => [200, { stalePollMinutes: 10, failedTaskHours: 24 }],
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
      'GET /api/overview': async () => [200, asked++ === 0 ? overview : await again.promise.then(() => stopped)],
    },
    '/overview',
  );
  // The Overview's old address leads to Home.
  await expect(page).toHaveURL(new URL('/', url).href);
  const panel = page.getByRole('main');
  await expect(panel.getByRole('heading', { level: 2 }).first()).toHaveText('2 problems, 2 items wait for you.');
  const attention = panel.getByRole('list').first().getByRole('listitem');
  await expect(attention).toHaveText([
    "ProblemThe watcher's last poll ended 12 minutes ago, more than the 10 minutes of app.stalePollMinutes.",
    'ProblemThe check disk failed: free disk 12 GiB, at or below the floor of 20 GiB',
    'WaitingOwner step merge acme/site#12: green and clean',
    'WaitingOwner step needs-owner acme/docs#7: review threads',
  ]);
  await expect(panel).toContainText('4242');
  await expect(panel.getByRole('link', { name: /^Open pull requests/ })).toHaveAttribute('href', '#overview-pulls');
  await expect(panel.locator('time[datetime="2026-11-19T05:58:00.000Z"]')).toContainText('12 minutes ago');
  await expect(panel.getByRole('listitem').filter({ hasText: 'cedarloom overview --json' })).toHaveCount(1);
  await expect(panel.locator('#overview-pulls').getByRole('link', { name: 'acme/app#20' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/20',
  );
  await expect(panel).toContainText('not picked: blocked by acme/app#12');
  await inBothSchemes(page, 'home');
  await page.clock.runFor(60_000);
  await expect.poll(() => asked).toBe(2);
  // While the second answer is open, the first stays and no loader shows.
  await expect(panel).toContainText('4242');
  await expect(page.getByRole('status')).toHaveCount(0);
  again.resolve();
  await expect(panel).not.toContainText('4242');
  await expect(attention.first()).toHaveText('ProblemThe watcher is not running. Start it with cedarloom start.');
});

test('the work board shows ready, running, review and done cards, the worker slots and the owner steps', async ({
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
  // A role query of these headings before the axe run crashes Firefox's content process (signal 11) on macOS.
  await expect(panel.locator('.board h2')).toHaveText([
    'Ready 2 cards',
    'In progress 1 card',
    'Review 1 card',
    'Done 1 card',
  ]);
  await expect(panel).toContainText('Workers 1 of an automatic cap');
  await expect(panel).toContainText('Next start: acme/app#20 Add the export');
  await expect(panel).toContainText('Unblocks 2 issues');
  await expect(panel.getByRole('link', { name: 'Blocked by #12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/12',
  );
  await expect(panel.getByRole('link', { name: 'Fix the import' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/13',
  );
  await inBothSchemes(page, 'board');
  await panel.getByRole('link', { name: '2 owner steps' }).click();
  await expect(page).toHaveURL(new URL('/steps', url).href);
});

test('the work board shows its lanes before the owner steps arrive', async ({ page }) => {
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
  await expect(panel.locator('.board h2')).toHaveText([
    'Ready 0 cards',
    'In progress 1 card',
    'Review 1 card',
    'Done 1 card',
  ]);
  await expect(panel.getByRole('link', { name: /owner step/ })).toHaveCount(0);
  todo.resolve();
  await expect(panel.getByRole('link', { name: '2 owner steps' })).toBeVisible();
  await expect(panel.locator('.board h2')).toHaveCount(4);
});

test('the work board keeps its lanes when the owner steps fail to load', async ({ page }) => {
  const todo = Promise.withResolvers<void>();
  await changesWith(
    page,
    { ...machine, ...dashboards, 'GET /api/todo': async () => todo.promise.then(() => [503, {}]) },
    '/board',
  );
  const panel = page.getByRole('main');
  await expect(panel.locator('.board h2')).toHaveCount(4);
  todo.resolve();
  await expect(panel.getByRole('alert')).toHaveCount(1);
  await expect(panel.locator('.board h2')).toHaveCount(4);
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
  const meter = panel.getByRole('meter', { name: 'Tokens of acme/app #12 #13 against its cap' });
  await expect(meter).toHaveAttribute('aria-valuetext', 'Tokens 1.2M of 2M');
  const job = panel.getByRole('listitem').filter({ has: page.getByRole('meter') });
  await job.getByRole('button', { name: 'Change cap of acme/app#12' }).click();
  await job.getByLabel('Tokens cap').fill('3000000');
  await job.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(job.getByText(said.trim())).toBeVisible();
  await job.getByRole('button', { name: 'Lift', exact: true }).click();
  const question = job.getByRole('group', { name: /^Lift the cap of acme\/app#12\?/ });
  await expect(question.getByText(/^Lift the cap of acme\/app#12\?/)).toBeFocused();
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
  const pull = panel.getByRole('listitem').filter({ hasText: 'Approve more usage' });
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
  const side = page.getByRole('group', { name: 'Filter' });
  const panel = page.getByRole('main');
  // One organization: only the repositories to choose from, each with its items on the view.
  await expect(side.getByLabel('Organizations')).toHaveCount(0);
  await side.getByLabel('Repositories').click();
  await expect(page.getByRole('option')).toHaveText(['acme/app4 items', 'acme/site1 item']);
  await page.getByRole('option', { name: /acme\/site/ }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/[?&]repo=acme(%2F|\/)site$/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 5 items.');
  await expect(panel.getByRole('link', { name: /^Merged/ })).toContainText('1');
  await expect(panel.getByRole('link', { name: /^Open pull requests/ })).toContainText('0');
  await accessible(page);
  await viewLink(page, 'Queue').click();
  await expect(page).toHaveURL(/\/queue\?repo=acme(%2F|\/)site$/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 4 items.');
  await expect(panel.getByRole('button', { name: 'To top: acme/site#3' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'To top: acme/app#14' })).toHaveCount(0);
  // The last choice is the default of a page opened without one.
  await page.goto(new URL('/steps', url).href);
  await expect(page).toHaveURL(/\/steps\?repo=acme(%2F|\/)site$/);
  await expect(page.getByText('gh pr merge 12')).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' })).toHaveCount(0);
  // A shared address may name a repository the data lacks: it stays to remove, and the view says nothing matches.
  await page.goto(new URL('/overview?repo=acme/gone', url).href);
  await expect(page).toHaveURL(/\/\?repo=acme(%2F|\/)gone$/);
  await expect(panel).toContainText('Nothing on this view matches the filter.');
  await side.getByLabel('Repositories').click();
  await expect(page.getByRole('option')).toHaveText(['acme/app4 items', 'acme/gone0 items', 'acme/site1 item']);
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Clear filter' }).click();
  await expect(page).toHaveURL(new URL('/', url).href);
  await expect(panel.getByRole('link', { name: /^Open pull requests/ })).toContainText('1');
  await page.reload();
  await expect(page).toHaveURL(new URL('/', url).href);
});

test('the Queue view moves local entries to the top or the bottom with the queue command', async ({ page }) => {
  const sent: unknown[] = [];
  const reordered = { ...queue, unreached: [] };
  await changesWith(page, { ...dashboards, 'POST /api/queue/move': () => [200, reordered] }, '/queue');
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

test('each of Changes, Queue and Bench explains an empty view and what fills it', async ({ page }) => {
  await changesWith(page, {
    ...dashboards,
    'GET /api/changes': () => [200, { changes: [] }],
    'GET /api/queue': () => [200, { ...queue, starts: [] }],
    'GET /api/bench': () => [200, { runs: [] }],
  });
  const panel = page.getByRole('main');
  await expect(panel.getByRole('link', { name: /Web UI/ })).toHaveAttribute(
    'href',
    'https://cedarloom.github.io/app/web-ui#changes',
  );
  await accessibleInBoth(page);
  await page.goto(new URL('/queue', url).href);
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

test('the Setup view shows the checks of cedarloom doctor', async ({ page }) => {
  await changesWith(page, dashboards, '/setup');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('row', { name: /disk/ })).toContainText('free disk 12 GiB');
  await expect(panel).toContainText('cswap: not on the PATH');
  await inBothSchemes(page, 'setup');
});

const tasks = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/tasks.json', import.meta.url), 'utf8'),
) as unknown;

// The Tasks view the day after the last task: its relative times and running task stay the same between runs.
const tasksView = async (page: Page, answers: Answers = {}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await changesWith(page, { 'GET /api/tasks': () => [200, { tasks }], ...answers }, '/tasks');
  return page.getByRole('main');
};

test('the Tasks view sorts and filters the tasks and shows weekly trends', async ({ page }) => {
  const panel = await tasksView(page);
  const trends = panel.getByRole('table').nth(1);
  await expect(trends.locator('tbody tr')).toHaveText([
    '2026-11-2398100%2M',
    '2026-11-30450%3.9M',
    '2026-12-0799100%1M',
  ]);
  await inBothSchemes(page, 'tasks');
  await panel.getByLabel('Sort').selectOption({ label: 'Lowest score first' });
  await expect(panel.getByRole('table').first().getByRole('button').first()).toHaveText('acme/app#15');
  await panel.getByLabel('Status').selectOption({ label: 'Running' });
  await expect(panel.getByRole('table').first().getByRole('button')).toHaveText(['acme/app#18']);
  await panel.getByLabel('Status').selectOption({ label: 'All statuses' });
  await panel.getByLabel('Model').selectOption('gpt-6');
  await expect(panel.getByRole('table').first().getByRole('button')).toHaveText(['acme/site#7']);
});

test('a task opens on its timeline, with tabs of its scores, artifacts and metadata', async ({ page }) => {
  const panel = await tasksView(page);
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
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
  await expect(panel.getByRole('row', { name: /Waiting for you/ })).toContainText('16%');
  await expect(panel.getByRole('row', { name: /Follow-up and conflict fixes/ })).toContainText('1M');
  await panel.getByRole('tab', { name: 'Metadata' }).click();
  await expect(panel.getByRole('tabpanel').locator('tbody tr')).toHaveText([
    'buildcodexgpt-6–none2.9M',
    'follow-upcodexgpt-6–none1M',
  ]);
  await accessible(page);
  await panel.getByRole('button', { name: 'All tasks' }).click();
  await expect(panel.getByRole('button', { name: 'acme/site#7' })).toBeFocused();
});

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
  const listed = panel.getByRole('table').first().locator('tbody tr');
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

  await changesWith(page, { ...machine, ...dashboards, 'GET /api/overview': () => [200, longOverview] }, '/');
  const merged = panel.locator('#overview-merged');
  await expect(merged.locator('tbody tr')).toHaveCount(10);
  await expect(panel.locator('#overview-held tbody tr')).toHaveCount(10);
  await merged.getByRole('button', { name: 'Show all (12)' }).click();
  await expect(merged.locator('tbody tr')).toHaveCount(12);
  await panel.locator('#overview-held').getByRole('button', { name: 'Show all (11)' }).click();
  await expect(panel.locator('#overview-held tbody tr')).toHaveCount(11);

  await viewLink(page, 'Board').click();
  const done = panel.locator('[aria-labelledby="board-done"]');
  await expect(done.locator('li')).toHaveCount(10);
  await expect(panel.locator('.board-card[data-held="true"]')).toHaveCount(10);
  await accessible(page);
  await done.getByRole('button', { name: 'Show all (12)' }).click();
  await expect(done.locator('li')).toHaveCount(12);
  await panel.getByRole('button', { name: 'Show all (11)' }).click();
  await expect(panel.locator('.board-card[data-held="true"]')).toHaveCount(11);
});

test('in tables numbers align right, an empty cell reads none and references link to GitHub', async ({ page }) => {
  const panel = await tasksView(page);
  const listed = panel.getByRole('table').first();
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
        host: 'codex',
        key: 'version',
        suggested: '0.25.0',
        actual: '0.24.0',
        state: 'differs',
        fix: 'latest release not read: HTTP 403',
      },
    ],
  };
  await changesWith(page, { ...machine, ...dashboards, 'GET /api/config': () => [200, fixes] }, '/config');
  const version = page.getByRole('row', { name: /latest release not read/ });
  await expect(version.getByRole('button', { name: 'Copy' })).toHaveCount(0);
  const command = page.getByRole('row', { name: /features\.monitor/ }).locator('code');
  await expect(command).toHaveCSS('word-break', 'normal');
  await expect(page.getByRole('row', { name: /^version/ }).getByRole('cell', { name: 'none' })).toHaveCount(1);
  await accessibleInBoth(page);

  await opened(page, '/queue', 'Queue');
  await expect(page.getByRole('link', { name: 'acme/app#14' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/14',
  );
  await expect(page.getByRole('link', { name: 'acme/site#3' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/3',
  );
  await accessibleInBoth(page);

  await opened(page, '/steps', 'Owner steps');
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

test('the cost view shows tokens per merged change per day and host, opens a day and shows a refused read', async ({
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
    '2026-12-07786%757.1Kclaude-code 400Kcodex 357.1K510',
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

// The runs of the bench fixture, a bench.jsonl whose runs each follow a line break.
const benchRuns = readFileSync(new URL('../src/fixtures/bench.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .slice(1)
  .map((line): unknown => JSON.parse(line));

test('the bench view names its picks or says the top two are not separable, plots each configuration on the chosen axes and shows another suite', async ({
  page,
}) => {
  await changesWith(page, { 'GET /api/bench': () => [200, { runs: benchRuns }] }, '/bench');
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
  await expect(panel.getByRole('table').first().locator('tbody tr').first()).toHaveText(
    'acme/site#73 of 3 solvedpass@3 1, pass^3 1300K per solved task20 min per run3 of 3 solvedpass@3 1, pass^3 1100K per solved task10 min per run3 of 3 solvedpass@3 1, pass^3 1200K per solved task12 min per run2 of 3 solvedpass@3 1, pass^3 0525K per solved task22 min per run',
  );
  await expect(panel.getByRole('table').last().locator('tbody tr').last()).toHaveText(
    'claudeclaude-opus-5-5highfullv0.30.067%–none100%0%525K350K22 min3',
  );
  await inBothSchemes(page, 'bench');
  await panel.getByLabel('Horizontal axis').selectOption({ label: 'Wall time per run' });
  await expect(panel.getByRole('img', { name: 'pass@k against Wall time per run per configuration' })).toBeVisible();
  await panel.getByLabel('Suite').selectOption('smoke');
  await expect(panel.getByText('1 run done', { exact: false })).toHaveText('80K tokens over 1 run done in this suite.');
});

test('a task of an issue adds to the bench with cedarloom bench add', async ({ page }) => {
  let sent: unknown;
  const panel = await tasksView(page, {
    'POST /api/bench/add': () => [200, { output: 'added acme/site#7 to the default suite\n' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await panel.getByRole('button', { name: 'Add to bench' }).click();
  await expect(panel.getByText('added acme/site#7 to the default suite')).toBeVisible();
  expect(sent).toEqual({ issue: 'acme/site#7' });
  await accessible(page);
});

// The flow of the 7 days to 2026-12-03 12:00 UTC, as the use case reads it from the fixtures of cedarloom measures and tasks.
const noJobs = { build: 0, fix: 0, 'follow-up': 0, conflict: 0 };
const flowDay = (day: string, open = 0, merged = 0, jobs = {}) => ({
  day,
  opened: open,
  merged,
  jobs: { ...noJobs, ...jobs },
});
const flow = {
  medianHours: { claimToPr: 1.47, prToOwner: 23.53, ownerToMerge: 6, claimToMerge: 31 },
  ownerTouchesPerMerge: 2,
  heldByReason: { blocked: 1, 'worker cap': 3 },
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

test('the Flow view shows the flow tiles and charts of a window, and the refusal of another', async ({ page }) => {
  const asked: (string | null)[] = [];
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom measures --json --since 30d', exitCode: 1, message: null },
  };
  page.on('request', (request) => {
    const sent = new URL(request.url());
    if (sent.pathname === '/api/flow') asked.push(sent.searchParams.get('since'));
  });
  let answered = 0;
  await changesWith(page, { 'GET /api/flow': () => (answered++ === 0 ? [200, flow] : [502, failed]) }, '/flow');
  const panel = page.getByRole('main');
  const tiles = [
    'Median claim to pull request1.5 h',
    'Median pull request to owner23.5 h',
    'Median owner to merge6 h',
    'Median claim to merge31 h',
    'Owner touches2',
  ];
  await Promise.all(tiles.map((tile) => expect(panel).toContainText(tile)));
  await expect(panel.getByRole('img', { name: 'Pull requests per day' }).locator('rect title')).toHaveText([
    '2026-11-30: Opened 1',
    '2026-12-01: Merged 1',
  ]);
  await expect(panel.getByRole('img', { name: 'Jobs per day by kind' }).locator('rect title')).toHaveText([
    '2026-11-30: Build 1',
    '2026-12-01: Follow-up 1',
    '2026-12-02: Build 1',
  ]);
  await expect(panel.getByRole('table').locator('tbody tr')).toHaveText([
    '2026-11-30101000',
    '2026-12-01010010',
    '2026-12-02001000',
  ]);
  await inBothSchemes(page, 'flow');
  await panel.getByLabel('Window').selectOption({ label: 'Last 30 days' });
  await expect(panel.getByRole('alert')).toHaveText(
    'cedarloom measures --json --since 30d stopped with exit code 1. Run it in a terminal to see why.',
  );
  expect(asked).toEqual(['7d', '30d']);
});

test('the health view shows the failed check first, each scope against its caps and the held starts by reason', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // acme/app is full: two workers of two.
  const full = {
    ...overview,
    limits: [
      ...overview.limits,
      { name: 'repo acme/app', workers: 2, open: 1, starting: 1, maxWorkers: 2, maxOpenPullRequests: 3 },
    ],
  };
  await changesWith(
    page,
    { ...dashboards, 'GET /api/overview': () => [200, full], 'GET /api/flow': () => [200, flow] },
    '/health',
  );
  const panel = page.getByRole('main');
  const table = (index: number) => panel.getByRole('table').nth(index);
  await expect(panel).toContainText('Checks1 failed, 0 warningsof 3 checks');
  await expect(table(0).locator('tbody tr')).toHaveText([
    'diskFailedfree disk 12 GiB, at or below the floor of 20 GiB',
  ]);
  await expect(table(1).locator('tbody tr')).toHaveText([
    'host1 of an automatic cap1 of 10',
    'repo acme/app2 of 22 of 3',
  ]);
  await expect(panel.getByRole('meter', { name: 'repo acme/app: workers' })).toHaveAttribute(
    'aria-valuetext',
    '2 of 2',
  );
  await expect(table(2).locator('tbody tr')).toHaveText(['Worker cap3', 'Blocked1']);
  await expect(table(3).locator('tbody tr')).toHaveText([/^disk/, /^cswap/]);
  await inBothSchemes(page, 'health');
  const fold = panel.getByRole('button', { name: '1 passed check or advice' });
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('row', { name: /gh: logged in/ })).toBeVisible();
  await accessible(page);
});

test('Cost and Flow ask the server for the chosen repositories and say what their figures cover', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  const asked: string[] = [];
  page.on('request', (request) => {
    const sent = new URL(request.url());
    if (['/api/cost', '/api/flow'].includes(sent.pathname)) asked.push(`${sent.pathname}${sent.search}`);
  });
  await changesWith(
    page,
    { 'GET /api/cost': () => [200, cost], 'GET /api/flow': () => [200, flow] },
    '/cost?repo=acme/site',
  );
  const panel = page.getByRole('main');
  const side = page.getByRole('group', { name: 'Filter' });
  await viewLink(page, 'Flow').click();
  await side.getByRole('button', { name: 'Clear filter' }).click();
  await expect(panel).not.toContainText('Filtered to');
  // Flow holds nothing per repository: its repositories go without a count; Cost counts the window's tasks of each.
  // The filter's options, not those of the window's native select, once the view's answer is in.
  const options = page.locator('[role="option"]');
  await expect.poll(() => asked).toContain('/api/flow?since=7d');
  await expect(panel.getByRole('table').locator('tbody tr')).toHaveCount(3);
  await side.getByLabel('Repositories').click();
  await expect(options).toHaveText(['acme/app', 'acme/site']);
  await page.keyboard.press('Escape');
  await viewLink(page, 'Cost').click();
  await expect.poll(() => asked).toContain('/api/cost?since=7d&by=day');
  await expect(panel.getByRole('table').first().locator('tbody tr')).toHaveCount(3);
  await side.getByLabel('Repositories').click();
  await expect(options).toHaveText([/^acme\/app22\D*$/, /^acme\/site1\D*$/]);
  await page.keyboard.press('Escape');
  await expect
    .poll(() => asked)
    .toEqual([
      '/api/cost?since=7d&by=day&repo=acme%2Fsite',
      '/api/flow?since=7d&repo=acme%2Fsite',
      '/api/flow?since=7d',
      '/api/cost?since=7d&by=day',
    ]);
  await accessible(page);
});

test('the Config and Owner steps views show what cedarloom prints, ready to copy', async ({ page }) => {
  await changesWith(page, machine, '/config');
  const monitor = page.getByRole('row', { name: /features\.monitor/ });
  await expect(monitor.getByText('cedarloom config set features.monitor false')).toBeVisible();
  await expect(monitor.getByRole('button', { name: 'Copy' })).toBeVisible();
  await accessible(page);
  await opened(page, '/steps', 'Owner steps');
  await expect(page.getByText('gh pr merge 12')).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' })).toBeVisible();
  await expect(page.getByText('cedarloom todo --script owner-steps.sh')).toBeVisible();
  await inBothSchemes(page, 'steps');
});

// A role of a model, a reviewer by its command and the verifier, which has no layer.
const agents = {
  roles: [
    { role: 'light', host: 'claude', model: 'sonnet', command: null, effort: 'medium', layer: 'default' },
    { role: 'review', host: null, model: null, command: 'review-bot', effort: null, layer: 'committed' },
    { role: 'verifier', host: 'codex', model: 'gpt-6', command: null, effort: 'xhigh', layer: null },
  ],
  automations: [
    { run: 'maintain', on: true, time: 'Mon 04:00', merges: null },
    { run: 'backlog', on: false, time: null, merges: 40 },
  ],
};

test('the view of agents shows each model role and each scheduled run', async ({ page }) => {
  await changesWith(page, { 'GET /api/agents': () => [200, agents] }, '/agents');
  const [roles, runs] = [
    page.getByRole('main').getByRole('table').first(),
    page.getByRole('main').getByRole('table').nth(1),
  ];
  await expect(roles.locator('tbody tr')).toHaveText([
    'lightclaudesonnetmediumdefault',
    'reviewreview-bot–none–nonecommitted',
    'verifiercodexgpt-6xhigh–none',
  ]);
  await expect(runs.locator('tbody tr')).toHaveText(['maintainOnMon 04:00–none', 'backlogOff–none40']);
  await inBothSchemes(page, 'agents');
});

test('the Shortcuts view pauses a repository and notes a missing usage report', async ({ page }) => {
  let sent: unknown;
  const report = { code: 'report.missing', params: { path: '/state/cedarloom/report.html' } };
  await changesWith(
    page,
    {
      ...machine,
      'POST /api/watcher/pause': () => [200, { output: 'paused acme/site\n' }],
      'POST /api/report': () => [404, report],
    },
    '/shortcuts',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/pause')) sent = request.postDataJSON();
  });
  await expect(page.getByText('watcher: running, process 4')).toBeVisible();
  await expect(page.getByRole('link', { name: 'acme/docs#7' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(page.getByText('paused acme/site')).toBeVisible();
  expect(sent).toEqual({ repo: 'acme/site' });
  await page.getByRole('button', { name: 'Open the usage report' }).click();
  await expect(page.getByRole('alert')).toContainText('/state/cedarloom/report.html');
  await accessible(page);
});

test('the new views read in the dark scheme at phone width', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 740 });
  await changesWith(page, machine, '/config');
  await expect(page.getByRole('row', { name: /features\.monitor/ })).toBeVisible();
  await accessible(page);
  await opened(page, '/shortcuts', 'Shortcuts');
  await expect(page.getByRole('button', { name: 'Pause acme/site' })).toBeVisible();
  await accessible(page);
  // A link in a table is a control too: at least 44 px tall on a phone.
  await opened(page, '/steps', 'Owner steps');
  const box = await page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' }).boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
});

test('the views group into Work and Setup, the main content takes the focus, and t switches the theme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await changesWith(page, dashboards, '/');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.getByRole('group', { name: 'Work' }).getByRole('link')).toHaveText([
    'Home',
    'Board',
    'Queue',
    'Changes',
    'Tasks',
    'Cost',
    'Flow',
    'Bench',
    'Owner steps',
  ]);
  await expect(nav.getByRole('group', { name: 'Setup' }).getByRole('link')).toHaveText([
    'Health',
    'Doctor',
    'Setup',
    'Config',
    'Agents',
    'Shortcuts',
  ]);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await viewLink(page, 'Queue').click();
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible();
  await page.getByRole('button', { name: 'Light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Dark theme' })).toBeVisible();
  await accessible(page);
});
