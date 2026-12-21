import { readFileSync } from 'node:fs';
import { CostReport } from '@cedarloom/core';
import { expect, type Locator, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewLink,
  filterButton,
  filterOptions,
  changesWith,
  machine,
  dashboards,
  accessibleIn,
  inBothSchemes,
  tasksView,
  flow,
  kaizenAnswers,
} from './fixtures.ts';
import { usageAnswer } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const costFixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../src/fixtures/${name}`, import.meta.url), 'utf8'));
const cost = {
  periods: costFixture('measures-days.json'),
  rows: costFixture('measures-rows.json'),
  tasks: costFixture('cost-tasks.json'),
  repos: ['acme/app', 'acme/site'],
};

// The tiles of a view, in their order, each its name, value and detail.
const tilesOf = (panel: Locator) => panel.getByRole('list', { name: 'Key numbers' }).getByRole('listitem');
// The top of an element on the page.
const top = async (shown: Locator): Promise<number> => (await shown.boundingBox())?.y ?? Number.NaN;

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
  await page.goto(new URL('/cost?tab=usage&repo=acme/site', target.url).href);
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
  await page.goto(new URL('/kaizen?tab=mishaps', target.url).href);
  await panel.getByRole('link', { name: 'ci-job-red-on-three-pull-requests' }).click();
  await expect(page).toHaveURL(/\/kaizen\/mishaps\/ci-job-red-on-three-pull-requests/);
  await expect(panel.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await accessible(page);
});
