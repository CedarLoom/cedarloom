import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { type Answers, boxOf, inBothSchemes, machine, recordedRead, target, viewWith } from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const answers: Answers = { ...machine, 'GET /api/guard': () => [200, recordedRead('guard-list.json')] };

test('Guards: a filter leaves the list and the test box in place, and a link with filters opens the same view', async ({
  page,
}) => {
  await viewWith(page, answers, '/settings?tab=guards');
  const rules = page.getByRole('region', { name: 'Rules' });
  const testBox = page.getByRole('region', { name: 'Test a command or a path' });
  await expect(rules.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  const before = [await boxOf(rules), await boxOf(testBox)];
  await rules.getByLabel('Provider', { exact: true }).selectOption('jira');
  await expect(rules.getByRole('link', { name: 'github-merge', exact: true })).toHaveCount(0);
  await rules.getByLabel('Search', { exact: true }).fill('no such rule');
  await expect(rules).toContainText('No rule matches the search and the filters.');
  expect([await boxOf(rules), await boxOf(testBox)]).toEqual(before);

  await page.goto(new URL('/settings?tab=guards&provider=github&search=merge&rule=github-merge', target.url).href);
  await expect(rules.getByLabel('Provider', { exact: true })).toHaveValue('github');
  await expect(rules.getByLabel('Search', { exact: true })).toHaveValue('merge');
  await expect(page.getByRole('region', { name: 'Open rule' })).toContainText('gh pr merge 5 --squash');
  await inBothSchemes(page, 'guards');
});

test('Guards: the test box names the rule that decides, and keeps the answer until the next', async ({ page }) => {
  const asked: unknown[] = [];
  const held = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      ...answers,
      'POST /api/guard/test': async (request) => {
        asked.push(request.postDataJSON());
        if (asked.length === 2) await held.promise;
        return [200, recordedRead('guard-test.json')];
      },
    },
    '/settings?tab=guards',
  );
  await page.getByRole('textbox', { name: 'Command' }).fill('gh pr merge 5 --squash');
  const result = page.getByRole('region', { name: 'Test result' });
  await expect(result.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  await expect(result).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('textbox', { name: 'Command' }).fill('gh pr merge 6');
  await expect.poll(() => asked.length).toBe(2);
  await expect(result).toHaveAttribute('aria-busy', 'true');
  await expect(result.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  held.resolve();
  await expect(result).toHaveAttribute('aria-busy', 'false');
  expect(asked).toEqual([
    { kind: 'command', text: 'gh pr merge 5 --squash' },
    { kind: 'command', text: 'gh pr merge 6' },
  ]);
  await result.getByRole('link', { name: 'github-merge', exact: true }).click();
  await expect(page).toHaveURL(/rule=github-merge/);
  await expect(page.getByRole('region', { name: 'Open rule' })).toContainText('a merge outside the merge path');
});
