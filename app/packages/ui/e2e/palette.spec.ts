import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  type Answers,
  type Reply,
  viewWith,
  overview,
  dashboards,
  endedTask,
  stubOpen,
  boxOf,
  openPalette,
  fitsPhone,
  machine,
  recordedRead,
  sidePane,
} from './fixtures.ts';
import { linked } from './page-fixtures.ts';
import { USER_CONFIG, featuresOf, settingsRead, projectAnswers } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

test('the command palette suggests turning on the feature of its view, asks first, and runs actions in place', async ({
  page,
}) => {
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      'GET /api/bench/runs': () => [200, { runs: [] }],
      'GET /api/features': () => [200, featuresOf(false, 'default')],
      'POST /api/features/switch': () => [200, { ...featuresOf(true, 'user'), findings: [] }],
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', workMode: 'build' }], findings: [] }],
      'POST /api/watcher/mode': () => [200, { output: 'mode watch acme/site\n' }],
    },
    '/bench',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/session')) sent.push(request.postDataJSON());
  });
  await expect(page.getByRole('group', { name: 'The bench feature is off' })).toBeVisible();
  await fitsPhone(page);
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
  await search.fill('> watch acme');
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^Set the work mode of acme\/site to Watch/);
  await page.keyboard.press('Enter');
  await expect(palette.locator(':focus')).toHaveText('mode watch acme/site');
  expect(sent).toEqual([
    { feature: 'bench', scope: 'user', on: true },
    { repo: 'acme/site', workMode: 'watch' },
  ]);
  await accessible(page);
});

test('the command palette offers Stop while the watcher runs and sends it only once confirmed', async ({ page }) => {
  const sent: unknown[] = [];
  await viewWith(page, { ...dashboards, 'POST /api/fix': () => [200, { output: 'watcher: stopped\n' }] }, '/');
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

test('the command palette finds pull requests after # and opens the row of a setting it finds by name', async ({
  page,
}) => {
  await viewWith(
    page,
    {
      ...linked,
      'GET /api/tasks': () => [200, { tasks: [endedTask('merged', '2026-11-19T05:10:00.000Z')] }],
      'GET /api/settings': () => [200, settingsRead],
    },
    '/',
  );
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  const { palette, search } = await openPalette(page);
  await expect(search).toBeFocused();
  const height = async () => (await boxOf(palette.locator('.palette-list'))).height;
  const unfiltered = await height();
  await search.fill('#');
  await expect(palette.getByRole('group', { name: 'Pull requests' }).getByRole('option')).toHaveText([/^acme\/app#20/]);
  await expect(palette.getByRole('option')).toHaveCount(1);
  // Fewer results leave the list its height.
  expect(await height()).toBe(unfiltered);
  await accessible(page);
  await stubOpen(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://github.com/acme/app/pull/20');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await search.fill('days to keep logs');
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^Days to keep logs \(watch\.logDays\)/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings\?key=watch\.logDays$/);
  const row = page.getByRole('group', { name: 'watch.logDays' });
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(row).toBeInViewport();
  await expect(row.getByRole('heading', { name: 'Days to keep logs' })).toBeFocused();
});

test('the command palette keeps its chosen entry while Inbox rows load in front of it', async ({ page }) => {
  const overviewHeld = Promise.withResolvers<void>();
  await viewWith(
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

test('palette: opens a watched project and a guard rule by their names', async ({ page }) => {
  await viewWith(page, projectAnswers, '/');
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
  await expect(options.nth(1)).toHaveAccessibleName(/^Set the work mode of acme\/site to /);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new URL('/projects/acme/site', target.url).href);
  await expect(page.getByRole('heading', { name: 'acme/site', level: 2 })).toBeVisible();

  const answers: Answers = {
    ...dashboards,
    ...machine,
    'GET /api/guard': () => [200, recordedRead('guard-list.json')],
    'GET /api/settings': () => [200, settingsRead],
  };
  await viewWith(page, answers, '/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await openPalette(page);
  await search.fill('github-merge');
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^github-merge: .*Guard rules$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(
    ({ pathname, searchParams }) =>
      pathname === '/settings' && searchParams.get('tab') === 'guards' && searchParams.get('rule') === 'github-merge',
  );
  await expect(sidePane(page, 'github-merge').getByRole('switch', { name: 'Rule is on' })).toBeVisible();
});
