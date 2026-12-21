import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { target, viewLink, viewWith, accessibleInBoth, projectRelease, projectAnswers } from './fixtures.ts';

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
  await expect(named('History', 'acme/app')).toHaveAttribute('href', /^\/history\?repo=acme(%2F|\/)app$/);
  await expect(named('Board', 'acme/app')).toHaveAttribute('href', /^\/board\?repo=acme(%2F|\/)app$/);
  await expect(named('Settings', 'acme/app')).toHaveAttribute('href', /^\/settings\?clone=acme(%2F|\/)app$/);
  await expect(named('History', 'acme/site')).toHaveAttribute('href', /^\/history\?repo=acme(%2F|\/)site$/);
  await expect(named('Settings', 'acme/site')).toHaveAttribute('href', '/settings');
  // GitHub's read names no beta/docs: its issues, checks and release stay a dash.
  const docs = page.getByRole('region', { name: 'beta' }).getByRole('row', { name: /^docs/ }).getByRole('cell');
  await Promise.all([5, 6, 7, 8].map((column) => expect(docs.nth(column)).toContainText('–')));
  await page.getByRole('button', { name: /^acme/ }).click();
  await expect(acme.getByRole('table')).toHaveCount(0);
  await accessibleInBoth(page);
});
