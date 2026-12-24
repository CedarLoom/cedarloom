import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { target, viewLink, viewWith, accessibleInBoth } from './fixtures.ts';
import { projectRelease, projectAnswers } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

test('projects: each watched repository under its organization shows what the watcher and GitHub say of it and links its views', async ({
  page,
}) => {
  await viewWith(page, projectAnswers, '/projects');
  await expect(viewLink(page, 'Projects')).toHaveAttribute('aria-current', 'page');
  const acme = page.getByRole('region', { name: 'acme' });
  await expect(acme.getByRole('row')).toHaveCount(3);
  const app = acme.getByRole('row', { name: /^app/ });
  // Repository and clone, workers, pull requests (open, for you, ready), issues (open, ready), latest merged pull request,
  // checks, release with its unreleased commits, tokens, clone state, links.
  await expect(app.getByRole('cell')).toHaveText([
    /^app.*main.*\/home\/sam\/src\/app$/s,
    '1',
    '1',
    '0',
    '0',
    '9',
    '2',
    /^#41 fix: keep the queue order\s*ada · /,
    /\w/,
    /^v1\.4\.0.*6/s,
    '1.5M',
    /2.*1.*fix\/queue/s,
    /\w/,
  ]);
  await expect(app.getByRole('link', { name: /^#41 / })).toHaveAttribute('href', 'https://github.com/acme/app/pull/41');
  // The columns still fit the 1280 px viewport without a scroll bar.
  expect(
    await acme.getByRole('table').evaluate((table) => {
      for (let box = table.parentElement; box !== null; box = box.parentElement) {
        if (box.scrollWidth > box.clientWidth) return false;
      }
      return true;
    }),
  ).toBe(true);
  await expect(app.getByRole('link', { name: 'v1.4.0' })).toHaveAttribute('href', projectRelease.url);
  const named = (view: string, repo: string) => page.getByRole('link', { name: `${view} of ${repo}` });
  await expect(named('History', 'acme/app')).toHaveAttribute('href', /^\/history\?repo=acme(%2F|\/)app$/);
  await expect(named('Board', 'acme/app')).toHaveAttribute('href', /^\/board\?repo=acme(%2F|\/)app$/);
  await expect(named('Pull requests', 'acme/app')).toHaveAttribute('href', /^\/pulls\?repo=acme(%2F|\/)app$/);
  await expect(named('Tasks', 'acme/app')).toHaveAttribute('href', /^\/tasks\?repo=acme(%2F|\/)app$/);
  await expect(named('Settings', 'acme/app')).toHaveAttribute('href', /^\/settings\?clone=acme(%2F|\/)app$/);
  await expect(named('History', 'acme/site')).toHaveAttribute('href', /^\/history\?repo=acme(%2F|\/)site$/);
  await expect(named('Settings', 'acme/site')).toHaveAttribute('href', '/settings');
  // GitHub's read names no beta/docs: its issues, merged pull request, checks, release and clone stay a dash.
  const docs = page.getByRole('region', { name: 'beta' }).getByRole('row', { name: /^docs/ }).getByRole('cell');
  await Promise.all([5, 6, 7, 8, 9, 11].map((column) => expect(docs.nth(column)).toContainText('–')));
  await page.getByRole('button', { name: /^acme/ }).click();
  await expect(acme.getByRole('table')).toHaveCount(0);
  await accessibleInBoth(page);
});

test('projects: the menu of a row sets the work mode of its repository', async ({ page }) => {
  let workMode = 'build';
  const sent: unknown[] = [];
  const answered = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      ...projectAnswers,
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/app', workMode, clone: null }], findings: [] }],
      'POST /api/watcher/mode': async (request) => {
        sent.push(request.postDataJSON());
        await answered.promise;
        ({ workMode } = request.postDataJSON());
        return [200, { output: `mode ${workMode} acme/app\n` }];
      },
    },
    '/projects',
  );
  await page.getByRole('button', { name: 'Build: work mode of acme/app' }).click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(4);
  await accessibleInBoth(page);
  await page.getByRole('menuitemradio', { name: /^Fix/ }).click();
  await expect(page.getByRole('button', { name: 'Build: work mode of acme/app' })).toBeFocused();
  answered.resolve();
  await expect(page.getByRole('button', { name: 'Fix: work mode of acme/app' })).toBeFocused();
  expect(sent).toEqual([{ repo: 'acme/app', workMode: 'fix' }]);
});

test('projects: the mode a failed reread still shows as checked is sent when picked', async ({ page }) => {
  const sent: unknown[] = [];
  const failure = JSON.stringify({ code: 'api.internal', params: {} });
  await viewWith(
    page,
    {
      ...projectAnswers,
      'GET /api/watcher/repos': () => [
        200,
        { repos: [{ repo: 'acme/app', workMode: 'build', clone: null }], findings: [] },
        sent.length === 0 ? {} : { age: '30', 'cedarloom-failure': failure },
      ],
      'POST /api/watcher/mode': (request) => {
        sent.push(request.postDataJSON());
        return [200, { output: '' }];
      },
    },
    '/projects',
  );
  const button = page.getByRole('button', { name: 'Build: work mode of acme/app' });
  await button.click();
  await page.getByRole('menuitemradio', { name: /^Watch/ }).click();
  await expect(button).toHaveAttribute('aria-busy', 'false');
  await button.click();
  await page.getByRole('menuitemradio', { name: /^Build/ }).press('Enter');
  await expect
    .poll(() => sent)
    .toEqual([
      { repo: 'acme/app', workMode: 'watch' },
      { repo: 'acme/app', workMode: 'build' },
    ]);
});
