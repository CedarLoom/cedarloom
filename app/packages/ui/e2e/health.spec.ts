import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  viewLink,
  type Answers,
  viewWith,
  overview,
  setup,
  usage,
  dashboards,
  resources,
  accessibleInBoth,
  withLogLines,
  boxOf,
  usageAccount,
  usageAgent,
  fitsEverywhere,
  fitsPhone,
  tasksView,
  machine,
} from './fixtures.ts';
import { linked } from './page-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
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
const nearUsage = { ...usage, agents: [usageAgent('claude', [usageAccount('1', 92, 60)])] };

// The health view's answers, its overview with `headers` where the server answers from memory.
const overviewWith = (headers: Record<string, string> = {}): Answers => ({
  ...dashboards,
  'GET /api/overview': () => [200, healthOverview, headers],
});

// The resources with the watcher's readings of the 24 hours to 19:30 UTC, one every 20 minutes, none from 05:30 to 08:10.
const resourcesPast: unknown = Object.assign(
  {},
  resources,
  JSON.parse(readFileSync(new URL('../../use-cases/src/fixtures/resources-past.json', import.meta.url), 'utf8')),
);

const checkResourceTables = async (panel: ReturnType<Page['getByRole']>) => {
  // The first table is the ring's numbers.
  const table = (index: number) => panel.getByRole('table').nth(index + 1);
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
  await expect(table(0).getByRole('link', { name: 'Workers' })).toHaveAttribute('href', '#resources-workers');
  await expect(table(1).getByRole('link', { name: 'acme/app#14' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/14',
  );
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
  const breakdownBox = await boxOf(panel.getByRole('table').nth(1));
  expect(ringBox.x + ringBox.width).toBeLessThan(chartBox.x);
  expect(breakdownBox.y + breakdownBox.height).toBeLessThanOrEqual(720);
};

// The Overview of Health, which lists the disk check first.
const onOverview = async (page: Page, panel: Locator): Promise<void> => {
  await expect(page).toHaveURL(new URL('/health', target.url).href);
  await expect(panel.getByRole('row', { name: /^Free disk space/ }).first()).toBeVisible();
};

// Each chart's numbers, folded under it: the watcher's week first, the usage lines last.
const checkChartNumbers = async (page: Page): Promise<void> => {
  const numbers = page.getByRole('main').locator('.chart-numbers');
  await numbers.first().locator('summary').click();
  await expect(numbers.first().getByRole('columnheader')).toHaveText(['From', 'State', 'Duration']);
  await numbers.first().locator('summary').click();
  await numbers.last().locator('summary').click();
  // The readings of the past day; the chart's name holds the use now.
  await expect(numbers.last()).toContainText('40% used');
  await fitsPhone(page);
  await numbers.last().locator('summary').click();
};

const checkAccountUsage = async (panel: Locator) => {
  await expect(panel.getByRole('table').nth(2).locator('tbody tr')).toHaveText([
    /^claude1.*Resets in 2 hours.*Resets in 3 days/,
  ]);
  await expect(
    panel.getByRole('img', { name: /^5-hour window, percent used, last 24 hours; claude account 1 92% used$/ }),
  ).toHaveCount(1);
};

test('the health view lists the failing checks first, meters each scope against its caps, ranks the held starts, counts the actions and fits every width', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const answers: Answers = {
    'GET /api/overview': () => [200, healthOverview],
    'GET /api/accounts': () => [200, nearUsage],
  };
  await viewWith(page, { ...dashboards, ...answers }, '/health');
  const panel = page.getByRole('main');
  const table = (index: number) => panel.getByRole('table').nth(index);
  await expect(panel).toContainText('One check failed and needs you.');
  await expect(panel).toContainText('Running, process 4242');
  await expect(panel).toContainText('Checks1 of 2 pass1 failed, 0 warnings');
  await expect(table(0).getByRole('row')).toHaveText([/^Check/, /^Free disk space.*free disk 12 GiB/]);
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
  const fiveHour = panel.getByRole('meter', { name: 'claude account 1: 5-hour window' });
  await expect(fiveHour).toHaveAttribute('aria-valuenow', '92');
  await expect(fiveHour).toHaveAttribute('data-near', 'true');
  await expect(panel.getByRole('meter', { name: 'claude account 1: 7-day window' })).toHaveAttribute(
    'data-near',
    'false',
  );
  await checkAccountUsage(panel);
  await expect(table(3).locator('tbody tr')).toHaveText(['Worker cap3', 'Blocked by a ticket1']);
  await expect(table(4).locator('tbody tr')).toHaveText(['Nov 19, 2026unclassified3', 'Nov 19, 2026merge1']);
  await expect(table(5).getByRole('row')).toHaveText([/^Check/, /^Agent accounts: claude/, /^gh/]);
  await accessibleInBoth(page);
  await checkChartNumbers(page);
  await fitsEverywhere(page);
});

test('the health tiles show the age of a kept overview and the failed read after it, and nothing for a fresh one', async ({
  page,
}) => {
  const failure = encodeURIComponent(JSON.stringify({ code: 'ui.unreachable', params: {} }));
  await viewWith(page, overviewWith(), '/health');
  const list = page.getByRole('list', { name: 'Key numbers' }).first();
  await expect(list).toContainText('Running, process 4242');
  await expect(list).not.toContainText('From the last read');
  await viewWith(page, overviewWith({ age: '120' }), '/health');
  await expect(list).toContainText('From the last read, 2 minutes ago.');
  await viewWith(page, overviewWith({ age: '120', 'cedarloom-failure': failure }), '/health');
  await expect(list).toContainText('The newest read failed');
});

test('health shows planned watcher stops in neutral style with their reason and excludes them from down time and restarts', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const plannedRuns = {
    running: true,
    started: '2026-11-16T06:00:00.000Z',
    polled: '2026-11-19T06:08:00.000Z',
    began: null,
    beat: null,
    waiting: 0,
    scopes: [],
    runs: [
      { start: '2026-11-12T06:00:00.000Z', end: '2026-11-15T05:00:00.000Z', cause: 'exit code 1', planned: false },
      { start: '2026-11-15T06:00:00.000Z', end: '2026-11-16T04:00:00.000Z', cause: 'update', planned: true },
      { start: '2026-11-16T06:00:00.000Z', end: null, cause: null, planned: null },
    ],
    findings: [],
  };
  await viewWith(page, { ...dashboards, 'GET /api/watcher/runs': () => [200, plannedRuns] }, '/health');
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

test('health reads the checks anew once a fix button did its work', async ({ page }) => {
  let status = 'fail';
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': () => [200, { checks: [{ id: 'watcher', status, text: 'watcher' }] }],
      'POST /api/fix': () => {
        status = 'pass';
        return [200, { output: 'watcher: started\n' }];
      },
    },
    '/health',
  );
  const panel = page.getByRole('main');
  const start = panel.getByRole('button', { name: 'Start watcher' });
  await start.first().click();
  await expect(panel).toContainText('1 of 1 pass');
  await expect(start).toHaveCount(0);
});

test('Check again reads the checks anew from the keyboard and keeps the focus', async ({ page }) => {
  let status = 'fail';
  const doctor = Promise.withResolvers<void>();
  const answer = () => ({ checks: [{ id: 'watcher', status, text: 'watcher' }] });
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': () => [200, answer()],
      'POST /api/setup/again': async () => {
        await doctor.promise;
        status = 'pass';
        return [200, answer()];
      },
    },
    '/health',
  );
  const panel = page.getByRole('main');
  const again = panel.getByRole('button', { name: 'Check again' });
  await expect(panel).toContainText('0 of 1 pass');
  await again.focus();
  await page.keyboard.press('Enter');
  await expect(again).toHaveAttribute('aria-busy', 'true');
  await expect(again).toBeFocused();
  doctor.resolve();
  await expect(panel).toContainText('1 of 1 pass');
  await expect(again).toHaveAttribute('aria-busy', 'false');
  await expect(again).toBeFocused();
});

test('health links what a doctor check names, and says what to do on a failed health check', async ({ page }) => {
  const check = {
    id: 'leftover-containers',
    area: 'resources',
    status: 'fail',
    value: 3,
    threshold: '0',
    command: 'cedarloom resources',
    since: '2026-12-20T08:00:00.000Z',
    fix: 'Stop the containers.',
  };
  const report = { schema_version: 1, at: '2026-12-20T10:00:00.000Z', checks: [check] };
  await viewWith(page, { ...dashboards, 'GET /api/health': () => [200, report] }, '/health?repo=acme/app');
  const plugin = 'https://cedarloom.github.io/cedarloom/';
  await expect(page.getByRole('main').getByRole('link', { name: plugin })).toHaveAttribute('href', plugin);
  const row = page
    .getByRole('main')
    .getByRole('row', { name: /^Leftover containers/ })
    .first();
  await expect(row).toContainText('Failed');
  await expect(row).toContainText('Measured: 3. Limit: 0. Stop the containers.');
});

test('health shows the whole anonymous report before it saves the same text, and passes axe', async ({ page }) => {
  const report: unknown = JSON.parse(
    readFileSync(new URL('../../use-cases/src/fixtures/export.json', import.meta.url), 'utf8'),
  );
  // As the command writes it; the formatter joins the fixture's short lists.
  const file = `${JSON.stringify(report, null, 2)}\n`;
  await viewWith(page, { ...overviewWith(), 'GET /api/export': () => [200, report] }, '/health');
  await page.getByRole('button', { name: 'Export anonymous report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Anonymous report of the last 30 days' });
  await expect(dialog.locator('pre')).toHaveText(file, { useInnerText: true });
  await accessibleInBoth(page);
  const saved = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Save this file' }).click();
  const download = await saved;
  expect(download.suggestedFilename()).toMatch(/^cedarloom-report-\d{4}-\d{2}-\d{2}\.json$/);
  expect(readFileSync(await download.path(), 'utf8')).toBe(file);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Export anonymous report' })).toBeFocused();
});

test('the Logs tab of Health charts, folds, searches and filters the log lines and passes axe in light and dark', async ({
  page,
}) => {
  await withLogLines(page, '/health?tab=logs&repo=acme/site');
  await expect(page).toHaveURL(/\/health\?(?=.*tab=logs)(?=.*repo=acme(%2F|\/)site)/);
  await expect(viewLink(page, 'Health')).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
  const rows = panel.getByRole('table').locator('tbody tr');
  // The filter keeps the lines of acme/site and the watcher's own.
  await expect(rows).toHaveText([
    /^44 minutes ago.*Warning.*machine check: Podman answers failed \(no answer in time\)1$/,
    /^55 minutes ago.*Warning.*acme\/site.*secret-scanning alerts: not read.*1$/,
    /^55 minutes ago.*Warning.*acme\/site.*code-scanning alerts: not read.*1$/,
    /secret-scanning alerts: not read.*1$/,
    /code-scanning alerts: not read.*1$/,
    /^2 hours ago.*Error.*started1$/,
    /machine check: Podman answers failed.*1$/,
    /secret-scanning alerts: not read.*1$/,
    /code-scanning alerts: not read.*1$/,
  ]);
  await accessibleInBoth(page);
  await page.getByRole('button', { name: 'Clear filter' }).first().click();
  // Only equal lines in a row count up: the two of acme/app#14.
  await expect(rows).toHaveCount(13);
  await expect(rows.filter({ hasText: 'acme/app#14' })).toHaveText([/2$/]);
  await fitsEverywhere(page);
  await expect(
    panel.getByRole('img', {
      name: 'Lines per hour, UTC; Dec 14, 2026, 11:00 AM: Error 2, Warning 3; Dec 14, 2026, 1:00 PM: Error 2, Warning 3; Dec 14, 2026, 2:00 PM: Error 1, Warning 3',
    }),
  ).toHaveCount(1);
  await panel.getByRole('searchbox', { name: 'Search' }).fill('ACME/NOTES');
  await expect(rows).toHaveCount(2);
  await panel.getByRole('searchbox', { name: 'Search' }).fill('no such line');
  await expect(panel).toContainText('No log line matches the search and the project filter.');
  const asked = page.waitForRequest((request) => request.url().endsWith('/api/logs?since=7d&level=info'));
  await panel.getByRole('combobox', { name: 'Levels' }).selectOption('Info and above');
  await panel.getByRole('combobox', { name: 'Window' }).selectOption('Last 7 days');
  await asked;
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await onOverview(page, panel);
});

test('the resources tab gives the CedarLoom total, where the machine memory goes and its last 24 hours, each component and each worker', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-15T19:45:00.000Z') });
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/resources': () => [200, resources],
      'GET /api/resources/past': () => [200, resourcesPast],
      ...linked,
    },
    '/health',
  );
  await page.getByRole('tab', { name: 'Resources' }).click();
  await expect(page).toHaveURL(new URL('/health?tab=resources', target.url).href);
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
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

test('a failed read asks again on Try again and shows the data', async ({ page }) => {
  let asked = 0;
  await viewWith(
    page,
    { ...dashboards, 'GET /api/setup': () => (asked++ === 0 ? [503, {}] : [200, setup]) },
    '/health',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('alert')).toContainText('The CedarLoom app does not answer.');
  await expect(panel).toContainText('Not every check could be read, so it is not certain that CedarLoom works.');
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  // The button left with the alert; the focus waits in the main content.
  await expect(panel).toBeFocused();
  await expect(panel.getByRole('row', { name: /disk/ }).first()).toContainText('free disk 12 GiB');
});

test('the live output counts equal lines in a row, stops following once scrolled up and says so', async ({ page }) => {
  const lines = [...Array.from({ length: 60 }, (_, at) => `line ${String(at)}`), 'waiting', 'waiting', 'waiting'];
  const chunk = { step: 'build', text: `${lines.join('\n')}\n`, next: 1 };
  const run = { runId: 'run-7', repo: 'acme/app', tracker: null, issue: 18, pr: null, step: 'build', gates: {} };
  await tasksView(page, { ...machine, 'GET /api/journal': () => [200, { runs: [run], findings: [] }] });
  // After the answers of the view, so this route is asked first.
  await page.route('**/api/live/runs/run-7/log', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: `event: log\ndata: ${JSON.stringify(chunk)}\n\n` }),
  );
  await page
    .getByRole('row', { name: /acme\/app#18/ })
    .locator('[data-opens]')
    .click();
  const pane = page.getByRole('complementary', { name: 'Task' });
  const log = pane.getByRole('log', { name: 'Live output of step build' });
  await expect(log.locator('.live-log-line').last()).toHaveText('waiting× 3');
  const note = pane.getByRole('status').filter({ hasText: 'Not following' });
  await expect(note).toHaveCount(0);
  await log.focus();
  await page.keyboard.press('Home');
  await expect(note).toHaveText('Not following new output. Scroll to the end to follow again.');
  await page.keyboard.press('End');
  await expect(note).toHaveCount(0);
});

test('health with every check passed lists them, with no empty word and no box of failed checks', async ({ page }) => {
  const passed = { checks: [{ id: 'gh', status: 'pass', text: 'gh: logged in' }] };
  await viewWith(page, { ...overviewWith(), 'GET /api/setup': () => [200, passed] }, '/health');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('row', { name: /^gh/ })).toBeVisible();
  await expect(panel.getByText('None.', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'Failed checks' })).toHaveCount(0);
});

test('the first log line is in sight at 1024 x 768', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await withLogLines(page, '/health?tab=logs');
  await expect(page.getByRole('main').locator('tbody tr').first()).toBeInViewport();
});

test('health restarts the watcher at once and stops it only after a yes, which says how many workers it ends', async ({
  page,
}) => {
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      ...overviewWith(),
      'POST /api/fix': (request) => {
        sent.push(request.postDataJSON());
        return [200, { output: 'done\n' }];
      },
    },
    '/health',
  );
  const tiles = page.getByRole('list', { name: 'Key numbers' }).first();
  await tiles.getByRole('button', { name: 'Stop' }).click();
  const question = page.getByRole('complementary', { name: 'Stop the watcher' });
  await expect(question).toContainText('ends 1 worker, whose job ends where it is');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  expect(sent).toEqual([]);
  await tiles.getByRole('button', { name: 'Restart' }).click();
  await expect(tiles).toContainText('The watcher restarted. Its workers go on.');
  await tiles.getByRole('button', { name: 'Stop' }).click();
  await question.getByRole('button', { name: 'Stop' }).click();
  await expect(question).toHaveCount(0);
  expect(sent).toEqual([{ kind: 'watcher-restart' }, { kind: 'watcher-stop' }]);
});

test('health cleans up only after a yes to the listed folders, then says what was freed', async ({ page }) => {
  const row = { repo: 'acme/app', age: 9, reason: 'its pull request is merged' };
  const gone = { ...row, job: 'merged-job', pr: 14, bytes: 3 * 2 ** 30, verdict: 'remove' };
  const held = { ...row, job: 'open-job', pr: 20, bytes: 2 ** 30, verdict: 'keep', reason: 'its pull request is open' };
  let rows = [gone, held];
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      ...overviewWith(),
      'GET /api/setup': () => [200, setup],
      'GET /api/clean': () => [200, { rows }],
      'POST /api/fix': (request) => {
        sent.push(request.postDataJSON());
        rows = [held];
        return [200, { output: 'cleanup requested\n' }];
      },
    },
    '/health',
  );
  const open = page.getByRole('main').getByRole('button', { name: 'Clean up' });
  const pane = page.getByRole('complementary', { name: 'Clean up' });
  await open.click();
  await expect(pane.getByRole('list', { name: 'To be cleared' })).toContainText('acme/app#14');
  await expect(pane.getByRole('list', { name: 'Kept' })).toContainText('its pull request is open');
  await accessibleInBoth(page);
  await pane.getByRole('button', { name: 'Cancel' }).click();
  await expect(pane).toHaveCount(0);
  expect(sent).toEqual([]);
  await open.click();
  await pane.getByRole('button', { name: 'Clean up' }).click();
  await expect(pane).toContainText('Freed 3 GiB from the listed folders.', { timeout: 10_000 });
  expect(sent).toEqual([{ kind: 'clean' }]);
});
