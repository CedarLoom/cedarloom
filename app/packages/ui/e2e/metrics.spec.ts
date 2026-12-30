import { expect, type Locator, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { target, viewWith, accessibleInBoth, expectTips, flow, fitsEverywhere } from './fixtures.ts';
import { linked } from './page-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const expectDailyTips = async (panel: Locator): Promise<void> => {
  const page = panel.page();
  // The charts start at the window's first day with activity.
  await expectTips(page, panel.getByRole('img', { name: 'Pull requests per day' }), [
    'Nov 30, 2026Opened1Merged0',
    'Dec 1, 2026Opened0Merged1',
    'Dec 2, 2026Opened0Merged0',
    'Dec 3, 2026Opened0Merged0',
  ]);
  await expectTips(page, panel.getByRole('img', { name: 'Jobs per day by kind' }), [
    'Nov 30, 2026Build1Fix0Follow-up0Conflict0',
    'Dec 1, 2026Build0Fix0Follow-up1Conflict0',
    'Dec 2, 2026Build1Fix0Follow-up0Conflict0',
    'Dec 3, 2026Build0Fix0Follow-up0Conflict0',
  ]);
  // None on a day without a merged change.
  await expectTips(page, panel.getByRole('img', { name: 'Revert rate per day' }), [
    'Nov 30, 2026Revertednone',
    'Dec 1, 2026Reverted0%',
    'Dec 2, 2026Revertednone',
    'Dec 3, 2026Revertednone',
  ]);
};

test('the Metrics view shows the flow tiles and charts of a window, and the refusal of another', async ({ page }) => {
  const asked: (string | null)[] = [];
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom measures --json --since 30d', exitCode: 1, message: null },
  };
  page.on('request', (request) => {
    const sent = new URL(request.url());
    if (sent.pathname === '/api/metrics') asked.push(sent.searchParams.get('since'));
  });
  let answered = 0;
  await viewWith(page, { 'GET /api/metrics': () => (answered++ === 0 ? [200, flow] : [502, failed]) }, '/metrics');
  const panel = page.getByRole('main');
  const tiles = [
    'Median claim to pull request1.5 h',
    'Median pull request to owner23.5 h',
    'Median owner to merge6 h',
    'Median claim to merge31 h',
    'Owner touches2',
    'Reverted0%',
    'Fixed after merge25%',
  ];
  await Promise.all(tiles.map((tile) => expect(panel).toContainText(tile)));
  await expectDailyTips(panel);
  await expect(panel.locator('table:not(.chart-numbers table)').locator('tbody tr')).toHaveText([
    'review-bot[bot]475%',
  ]);
  await expect(panel).toContainText('Pull requests in this time: 1 opened, 1 merged.');
  // The numbers are folded until asked for.
  const numbers = panel.locator('.chart-numbers').filter({ has: page.locator('[aria-label="Pull requests per day"]') });
  await expect(numbers.locator('table')).toBeHidden();
  await numbers.locator('summary').click();
  await expect(panel.getByRole('table', { name: 'Pull requests per day' }).locator('tbody tr')).toHaveText([
    'Nov 30, 202610',
    'Dec 1, 202601',
    'Dec 2, 202600',
    'Dec 3, 202600',
  ]);
  await accessibleInBoth(page);
  await panel.getByLabel('Window').selectOption({ label: 'Last 30 days' });
  await expect(panel.getByRole('alert')).toHaveText(
    'cedarloom measures --json --since 30d stopped with exit code 1. Run it in a terminal to see why.Try again',
  );
  expect(asked).toEqual(['7d', '30d']);
});

test('the Metrics view shows where task time went when waits are present', async ({ page }) => {
  const byDay: Record<string, { active: number; queue: number; owner: number; ci: number; limit: number }> = {
    '2026-12-01': { active: 25.25, queue: 1.5, owner: 5, ci: 0.75, limit: 0.5 },
    '2026-12-02': { active: 1, queue: 0, owner: 0, ci: 0, limit: 0 },
  };
  const waitedFlow = {
    ...flow,
    waits: {
      totals: { active: 26.25, queue: 1.5, owner: 5, ci: 0.75, limit: 0.5 },
      days: flow.days.map(({ day }) => ({
        day,
        hours: byDay[day] ?? { active: 0, queue: 0, owner: 0, ci: 0, limit: 0 },
      })),
      longest: [
        { repo: 'acme/site', issue: 7, pr: 9, wait: 7.75, waits: { queue: 1.5, owner: 5, ci: 0.75, limit: 0.5 } },
      ],
    },
  };
  await viewWith(page, { ...linked, 'GET /api/metrics': () => [200, waitedFlow] }, '/metrics');
  const panel = page.getByRole('main');
  const summary = '34 h total: 26.3 h active, 1.5 h queued, 5 h on owner, 0.8 h in CI, 0.5 h on usage limit.';
  await expect(panel.getByRole('heading', { name: 'Where the time went' })).toBeVisible();
  await expect(panel.getByRole('img', { name: summary })).toBeVisible();
  await expect(panel).toContainText(summary);
  await expectTips(page, panel.getByRole('img', { name: 'Hours per day by cause' }), [
    'Dec 1, 2026Active25.3 hQueue1.5 hOwner5 hCI0.8 hUsage limit0.5 h',
    'Dec 2, 2026Active1 hQueue0 hOwner0 hCI0 hUsage limit0 h',
    'Dec 3, 2026Active0 hQueue0 hOwner0 hCI0 hUsage limit0 h',
  ]);
  await expect(panel.getByRole('link', { name: 'acme/site#9' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/pull/9',
  );
  await expect(panel.locator('table:not(.chart-numbers table)').nth(1).locator('tbody tr')).toHaveText([
    'acme/site#97.8 h1.5 h5 h0.8 h0.5 h',
  ]);
  // Back at the top: the bar that stays there covers part of the tabs of a page scrolled a little.
  await page.evaluate(() => scrollTo(0, 0));
  await accessibleInBoth(page);
});

test('a period without data says so and draws no chart, at every width', async ({ page }) => {
  const nothing = {
    ...flow,
    bots: [],
    days: flow.days.map(({ day }) => ({
      day,
      opened: 0,
      merged: 0,
      reverted: 0,
      jobs: { build: 0, fix: 0, 'follow-up': 0, conflict: 0 },
    })),
  };
  await viewWith(page, { 'GET /api/metrics': () => [200, nothing] }, '/metrics');
  const panel = page.getByRole('main');
  await expect(panel).toContainText('Nothing in this time.');
  await expect(panel.getByRole('img', { name: /per day/ })).toHaveCount(0);
  await fitsEverywhere(page);
  await accessibleInBoth(page);
});
