import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  reloadIn,
  target,
  accessible,
  viewLink,
  filterButton,
  filterOptions,
  viewWith,
  machine,
  dashboards,
  endedTask,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The only item of acme/site: beside it, Home lists the overview's running job of acme/app.
const siteTask = { ...endedTask('merged', '2026-11-19T04:00:00.000Z'), repo: 'acme/site' };
const withSiteTask = {
  ...machine,
  ...dashboards,
  'GET /api/tasks': () => [200, { tasks: [siteTask] }] as [number, unknown],
};

test('the repository filter narrows each view, stays in the address from view to view and clears at once', async ({
  page,
}) => {
  await viewWith(page, withSiteTask, '/');
  const panel = page.getByRole('main');
  // The organization with its repositories, each with its items on the view.
  await expect(filterButton(page)).toHaveText('All projects');
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme 6 items, all its projects', 'acme/app 5 items', 'acme/site 1 item']);
  await accessible(page);
  await page
    .getByRole('option')
    .filter({ hasText: /^acme\/site 1 item/ })
    .click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme/site');
  await expect(page).toHaveURL(/[?&]repo=acme(%2F|\/)site$/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 6 items.');
  await expect(panel.getByRole('button', { name: 'All 0' })).toBeVisible();
  await accessible(page);
  await viewLink(page, 'Board').click();
  await panel.getByRole('tab', { name: 'Start order' }).click();
  await expect(page).toHaveURL(/\/board\?(?=.*\btab=queue\b)(?=.*\brepo=acme(%2F|\/)site\b)/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 4 items.');
  await expect(panel.getByRole('button', { name: 'Put first: acme/site#3' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Put first: acme/app#14' })).toHaveCount(0);
  // The last choice is the default of a page opened without one.
  await page.goto(new URL('/inbox?group=steps', target.url).href);
  await expect(page).toHaveURL(/\/inbox\?(?=.*\bgroup=steps\b)(?=.*\brepo=acme(%2F|\/)site\b)/);
  await expect(page.getByText('gh pr merge 12')).toBeVisible();
  await expect(panel.getByText('acme/docs#7')).toHaveCount(0);
  // A shared address may name a repository the data lacks: it stays to remove, and the view says nothing matches.
  await page.goto(new URL('/?repo=acme/gone', target.url).href);
  await expect(page).toHaveURL(/\/\?repo=acme(%2F|\/)gone$/);
  await expect(panel).toContainText('Nothing on this view matches the filter.');
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme 6 items, all its projects', 'acme/app 5 items', 'acme/gone 0 items', 'acme/site 1 item']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(filterButton(page)).toBeFocused();
  await panel.getByRole('button', { name: 'Clear filter' }).click();
  await expect(page).toHaveURL(new URL('/', target.url).href);
  await expect(panel.getByRole('button', { name: 'All 1' })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new URL('/', target.url).href);
});

test('the filter panel opens on its search, picks by keyboard and gives the focus back to its button', async ({
  page,
}) => {
  await viewWith(page, withSiteTask, '/');
  await filterButton(page).click();
  await expect(page.getByLabel('Search projects')).toBeFocused();
  // The search narrows the list, the arrows move to an option and Enter picks it.
  await page.keyboard.type('site');
  await expect.poll(() => filterOptions(page)).toEqual(['acme 6 items, all its projects', 'acme/site 1 item']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const site = page.getByRole('option').filter({ hasText: /^acme\/site 1 item/ });
  await expect(site).toHaveAttribute('aria-selected', 'true');
  // Esc drops the pick; Apply keeps it.
  await page.keyboard.press('Escape');
  await expect(filterButton(page)).toBeFocused();
  await expect(filterButton(page)).toHaveText('All projects');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Search projects')).toBeFocused();
  await page.keyboard.type('site');
  await expect.poll(() => filterOptions(page)).toHaveLength(2);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme/site');
  await expect(filterButton(page)).toBeFocused();
});

test('at 320 px "Clear filter" is whole, in English and German', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await viewWith(page, withSiteTask, '/?repo=acme%2Fsite');
  for (const [language, name] of [
    ['de', 'Filter aufheben'],
    ['en', 'Clear filter'],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the languages in turn
    await reloadIn(page, language);
    const label = page.getByRole('main').getByRole('button', { name }).getByText(name);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(label).toBeVisible();
    // The label cuts its words, not the button around it.
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await label.evaluate((words) => words.scrollWidth - words.clientWidth), language).toBeLessThanOrEqual(0);
  }
});
