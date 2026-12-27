import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewLink,
  filterButton,
  filterOptions,
  viewWith,
  machine,
  dashboards,
  tasks,
  endedTask,
  homeTasks,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The only item of acme/site: Home lists ended tasks, not the overview's merged pull requests.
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
    .toEqual(['acme 5 items, all its projects', 'acme/app 4 items', 'acme/site 1 item']);
  await accessible(page);
  await page
    .getByRole('option')
    .filter({ hasText: /^acme\/site 1 item/ })
    .click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(filterButton(page)).toHaveText('acme/site');
  await expect(page).toHaveURL(/[?&]repo=acme(%2F|\/)site$/);
  await expect(panel).toContainText('Filtered to acme/site: the counts and lists cover 1 of 5 items.');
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
    .toEqual(['acme 5 items, all its projects', 'acme/app 4 items', 'acme/gone 0 items', 'acme/site 1 item']);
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
  await expect.poll(() => filterOptions(page)).toEqual(['acme 5 items, all its projects', 'acme/site 1 item']);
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

test('the filter on Home offers and keeps the repositories of the tasks its tiles count', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const failed = { ...endedTask('failed', '2026-11-17T06:00:00.000Z'), repo: 'beta/api' };
  await viewWith(
    page,
    { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: [...homeTasks, failed, siteTask] }] },
    '/?repo=beta/api',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('Filtered to beta/api: the counts and lists cover 1 of 9 items.');
  await expect(panel.locator('#overview-finished tbody tr')).toHaveCount(1);
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual([
      'acme 8 items, all its projects',
      'acme/app 7 items',
      'acme/site 1 item',
      'beta 1 item, all its projects',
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
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/watcher/repos': () => [200, { repos: [{ repo, workMode: 'build' }], findings: [] }, { age: '400' }],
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
  const watched = ['acme/app', 'acme/site', 'beta/api'].map((repo) => ({ repo, workMode: 'build' }));
  await viewWith(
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
      'acme 5 items, all its projects',
      'acme/app 3 items',
      'acme/site 2 items',
      'beta 0 items, all its projects',
      'beta/api 0 items',
    ]);
  await page.keyboard.press('Escape');
  // Before Board's items arrive, the same choices without counts.
  await viewLink(page, 'Board').click();
  await expect(page.getByRole('main').getByRole('status')).toHaveCount(1);
  await filterButton(page).click();
  await expect
    .poll(() => filterOptions(page))
    .toEqual(['acme, all its projects', 'acme/app', 'acme/site', 'beta, all its projects', 'beta/api']);
});
