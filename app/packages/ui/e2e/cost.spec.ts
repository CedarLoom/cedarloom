import { readFileSync } from 'node:fs';
import { expect, type Locator, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  filterButton,
  filterOptions,
  viewWith,
  fitsEverywhere,
  machine,
  dashboards,
  accessibleIn,
  inBothSchemes,
  tasksView,
  tilesOf,
  flow,
  kaizenAnswers,
  fitsPhone,
} from './fixtures.ts';
import { linked } from './page-fixtures.ts';
import { usageAnswer } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const cost = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/measures-cost.json', import.meta.url), 'utf8'),
);

// The top of an element on the page.
const top = async (shown: Locator): Promise<number> => (await shown.boundingBox())?.y ?? Number.NaN;

test('Cost shows the median per merged pull request and week, by size and in dollars or tokens', async ({ page }) => {
  await viewWith(page, { 'GET /api/cost': () => [200, cost] }, '/cost');
  const panel = page.getByRole('main');
  const bars = panel.getByRole('img', { name: 'Median cost per merged pull request and week' });
  await expect(bars).toContainText('$4.10');
  await expect(panel).toContainText('Work that never merged cost $62.40 in these eight weeks.');
  await expect(panel).toContainText('2 tasks are left out');
  // Focus opens the newest week; the arrow keys step to the others.
  const tip = page.getByRole('tooltip');
  await bars.focus();
  await expect(tip).toContainText('Week of 2026-12-07');
  await bars.press('Home');
  await expect(tip).toHaveText(
    'Week of 2026-10-19Build$2.13Review$0.98Fix$0.66Other$0.33Median$4.10Pull requests21Most expensive tenth, from$13.12Never merged, in all$9.60',
  );
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await fitsPhone(page);
  await bars.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(bars).toContainText('0.63.0');
  await panel.getByRole('radio', { name: 'L', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(bars).toContainText('$9.43');
  await expect(panel).toContainText('8 tasks name no size and count in all sizes alone.');
  await page.keyboard.press('ArrowLeft');
  await expect(bars).toContainText('$3.28');
  await panel.getByText('Tokens', { exact: true }).click();
  await expect(page).toHaveURL(/size=small&unit=tokens/);
  await expect(panel.getByRole('img', { name: 'Median tokens per merged pull request and week' })).toContainText(
    '623.2K',
  );
  await panel.getByRole('link', { name: 'See the setting changes in History' }).click();
  await expect(page).toHaveURL(/\/history\?.*since=90d&kind=action/);
});

test('Tasks opens with its list, then its key numbers and trends, in light and dark', async ({ page }) => {
  const panel = await tasksView(page);
  await expect(tilesOf(panel)).toHaveText([
    'Tasks53 merged, 1 failed',
    'Median score77.5',
    'First-time green rate67%',
    'Median tokens per merged change2M',
  ]);
  // The filters, then the list of tasks, then its tiles and trends.
  const [tiles, trends, sort, listed] = await Promise.all([
    top(tilesOf(panel).first()),
    top(panel.getByRole('heading', { name: 'Trends per week' })),
    top(panel.getByLabel('Sort')),
    top(panel.getByRole('columnheader', { name: 'State' })),
  ]);
  expect(sort).toBeLessThan(listed);
  expect(listed).toBeLessThan(tiles);
  expect(tiles).toBeLessThan(trends);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
});

test('a chart tooltip names each series value on hover and keyboard focus, and Metrics passes axe with one open', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await viewWith(page, { 'GET /api/metrics': () => [200, flow] }, '/metrics');
  const tip = page.getByRole('tooltip');
  const pulls = page.getByRole('main').getByRole('img', { name: 'Pull requests per day' });
  await pulls.hover();
  await expect(tip).toContainText('Opened');
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  await pulls.focus();
  await expect(tip).toHaveText('2026-12-03Opened0Merged0');
  await pulls.press('Home');
  await expect(tip).toHaveText('2026-11-30Opened1Merged0');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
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
  await viewWith(
    page,
    { 'GET /api/cost': () => [200, cost], 'GET /api/metrics': () => [200, flow] },
    '/cost?repo=acme/site',
  );
  const panel = page.getByRole('main');
  await page.getByRole('tab', { name: 'Metrics', exact: true }).click();
  await filterButton(page).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(panel).not.toContainText('Filtered to');
  // Neither holds a count per repository, so the filter offers the names alone.
  await expect.poll(() => asked).toContain('/api/metrics?since=7d');
  await filterButton(page).click();
  await expect.poll(() => filterOptions(page)).toEqual(['acme, all its projects', 'acme/app', 'acme/site']);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Cost', exact: true }).click();
  await expect
    .poll(() => asked)
    .toEqual([
      '/api/cost?repo=acme%2Fsite',
      '/api/metrics?since=7d&repo=acme%2Fsite',
      '/api/metrics?since=7d',
      '/api/cost',
    ]);
  await expect(panel.getByRole('img', { name: 'Median cost per merged pull request and week' })).toBeVisible();
  await accessible(page);
});

// What a plugin or model took, as GET /api/cost/groups answers it.
const group = (name: string | null, tokens: number, costUsd: number | null, set: object = {}) => ({
  name,
  tokens,
  cacheReads: tokens * 9,
  wallMs: 5_400_000,
  costUsd,
  unpricedTokens: 0,
  estimated: true,
  ...set,
});

test('Cost by group shows an estimated cost beside the tokens of each group, and asks for the group picked', async ({
  page,
}) => {
  const byPlugin = [
    group('cedarloom', 500_000, 12.5),
    group(null, 80_000, 2.25, { unpricedTokens: 30_000, wallMs: null }),
    group('docs-tools', 35_000, null, { unpricedTokens: 35_000 }),
  ];
  const byModel = [group('opus', 615_000, 14.75, { wallMs: null, estimated: false })];
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/cost/groups?by=plugin&since=7d': () => [200, { groups: byPlugin }],
      'GET /api/cost/groups?by=model&since=7d': () => [200, { groups: byModel }],
    },
    '/cost?tab=groups',
  );
  const tiles = tilesOf(page.getByRole('main'));
  await expect(tiles).toHaveText([/Tokens.*615K/, /Cost \(estimate\).*\$14\.75/, /Tokens without a price.*65K/]);
  const row = (name: RegExp) => page.getByRole('row', { name });
  await expect(row(/^cedarloom/)).toContainText('$12.50');
  await expect(row(/^cedarloom/)).toContainText('Estimate, shared by tokens');
  await expect(row(/^No plugin/)).toContainText('without 30K tokens that have no price');
  await expect(row(/^docs-tools/)).toContainText('No price');
  await inBothSchemes(page, 'cost-groups');
  await page.getByLabel('Per').selectOption('model');
  await expect(row(/^opus/)).toContainText('List price');
});

test('the Usage report view sums the window, and the filter narrows all but held starts and mishaps', async ({
  page,
}) => {
  let asked = '';
  await viewWith(
    page,
    {
      ...linked,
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
  await expect(page.getByRole('row', { name: /No project/ })).toBeVisible();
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
  await expect(page.getByRole('row', { name: /No project/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'acme/docs#7' })).toHaveCount(0);
  await expect(page.getByRole('row', { name: /cap/ })).toBeVisible();
  await accessible(page);
});

test('details pages open for scored tasks, mishaps, held starts and tool rows with GitHub links', async ({ page }) => {
  await viewWith(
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
  await panel.getByRole('button', { name: 'ci-job-red-on-three-pull-requests' }).click();
  await page.getByRole('link', { name: 'Open the whole page of this cause' }).click();
  await expect(page).toHaveURL(/\/kaizen\/mishaps\/ci-job-red-on-three-pull-requests/);
  await expect(panel.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await accessible(page);
});

test('Cost says its latest week in a sentence with the numbers in a table, or that there is nothing', async ({
  page,
}) => {
  let answer: object = cost;
  await viewWith(page, { 'GET /api/cost': () => [200, answer] }, '/cost');
  const panel = page.getByRole('main');
  await expect(panel).toContainText('In the week of 2026-12-07, the median merged pull request cost $2.00.');
  await expect(panel.getByRole('table', { name: 'Median cost per merged pull request and week' })).toContainText(
    '$4.10',
  );
  await fitsEverywhere(page);
  answer = { ...cost, weeks: [] };
  await page.reload();
  await expect(panel).toContainText('Nothing in this time.');
  await expect(panel.getByRole('img', { name: /per merged pull request/ })).toHaveCount(0);
});
