import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  type Reply,
  viewWith,
  overview,
  dashboards,
  endedTask,
  stubOpen,
  openPalette,
} from './fixtures.ts';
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
      'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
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

test('the command palette finds pull requests after # and opens Settings at a key it finds', async ({ page }) => {
  await viewWith(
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

test('palette: lists watched projects in a Projects group and opens a searched project', async ({ page }) => {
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
  await expect(page).toHaveURL(/\/projects\?repo=acme(%2F|\/)site$/);
  await expect(page.getByRole('region', { name: 'acme' }).getByRole('row', { name: /^site/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'beta' })).toHaveCount(0);
});
