import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  type Answers,
  viewWith,
  machine,
  dashboards,
  accessibleInBoth,
  inBothSchemes,
  endedOverview,
  marksStore,
  withLogLines,
  boxOf,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Six issues that need the owner in one repository, the first a plan.
const manySteps = {
  steps: [
    {
      kind: 'owner-issue',
      target: 'acme/app#1',
      reason: 'labeled needs-owner: Plan: split the catalog',
      page: 'https://github.com/acme/app/issues/1',
    },
    ...[2, 3, 4, 5, 6].map((n) => ({
      kind: 'owner-issue',
      target: `acme/app#${String(n)}`,
      reason: `labeled needs-owner: Issue ${String(n)}`,
      page: `https://github.com/acme/app/issues/${String(n)}`,
    })),
  ],
  findings: [],
};

// The dashboards at `path` on the machine's clock, with `answers` and the marks store, which it returns.
const dashboardsMarked = async (page: Page, answers: Answers, path: string): Promise<ReturnType<typeof marksStore>> => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const store = marksStore('2026-11-19T06:10:00.000Z');
  await viewWith(page, { ...machine, ...dashboards, ...store.answers, ...answers }, path);
  return store;
};

// An overdue poll and a failed check: each card is marked a problem; the failed check, the second, keeps its raw output behind Details.
const expectProblemCards = async (attention: Locator): Promise<void> => {
  await expect(attention).toHaveText([
    // Each card's marks keep their slots, the hidden ones as well.
    "Watcher poll overdueThe watcher's last poll ended 12 minutes ago, and it gave no sign of life for more than the 10 minutes of app.stalePollMinutes.Poll nowMark seenNewDismissRestore",
    'Setup check failedThe check disk did not pass.DetailsMark seenNewDismissRestore',
  ]);
  await expect(attention.first().getByRole('img', { name: 'Problem' })).toBeVisible();
  await attention.nth(1).getByRole('button', { name: 'Details' }).click();
  await expect(attention.nth(1).locator('pre')).toHaveText('free disk 12 GiB, at or below the floor of 20 GiB');
};

test('the inbox keeps the proposals link hidden while none wait, and shows it when they cannot be read', async ({
  page,
}) => {
  let refused = false;
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom proposals list --json', exitCode: 1, message: 'x' },
  };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/proposals': () => (refused ? [502, failed] : [200, { proposals: [] }]),
    },
    '/inbox',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('navigation', { name: 'Groups' })).toBeVisible();
  await expect(panel.getByText('0 proposals waiting')).toHaveCount(1);
  await expect(panel.getByText('0 proposals waiting')).toBeHidden();
  refused = true;
  await page.reload();
  await expect(panel.getByRole('link', { name: 'Proposals could not be read' })).toHaveAttribute(
    'href',
    '/kaizen?tab=proposals',
  );
});

test('the inbox lists each group by owner and repository with counts as filters, and j and k move along its rows', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/todo': () => [200, manySteps] }, '/inbox');
  const panel = page.getByRole('main');
  const groups = panel.getByRole('navigation', { name: 'Groups' }).getByRole('link');
  await expect(groups).toHaveText([
    'Everything 8',
    'Problems 2',
    'Issues needing you 6',
    'Log warnings and errors',
    'Dismissed 0',
  ]);
  await expect(groups.first()).toHaveAttribute('aria-current', 'page');
  await expectProblemCards(panel.locator('.problem-card'));
  const repos = panel.getByRole('navigation', { name: 'Repositories' });
  await expect(repos.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute('href', 'https://github.com/acme');
  await expect(repos.getByRole('link', { name: 'app 6' })).toHaveAttribute('href', 'https://github.com/acme/app');
  await repos.getByRole('button', { name: 'acme 6' }).click();
  await expect(repos.getByRole('link', { name: 'app 6' })).toHaveCount(0);
  await repos.getByRole('button', { name: 'acme 6' }).click();
  await expect(repos.getByRole('link', { name: 'app 6' })).toBeVisible();
  await groups.nth(2).click();
  await expect(page).toHaveURL(new URL('/inbox?group=owner-issue', target.url).href);
  const table = panel.getByRole('table');
  await expect(table.locator('tbody tr')).toHaveText([
    'acme 6acme on GitHub',
    'app6',
    'Plan: split the catalogapp#1–nonePlanOpen on GitHubMark seenNewDismissRestore',
    'Issue 2app#2–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 3app#3–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 4app#4–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 5app#5–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
    'Issue 6app#6–noneNeeds ownerOpen on GitHubMark seenNewDismissRestore',
  ]);
  await expect(table.getByRole('link', { name: 'app', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await expect(table.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute('href', 'https://github.com/acme');
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(table.locator('[data-inbox-row]').nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(table.locator('[data-inbox-row]').first()).toBeFocused();
  await accessibleInBoth(page);
  // The owner's header folds its rows.
  await table.getByRole('button', { name: 'acme 6' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
});

test('the inbox table fits a 1280 px window with every column in view and no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/todo': () => [200, manySteps] }, '/inbox');
  const table = page.getByRole('main').getByRole('table');
  await expect(table.locator('[data-inbox-row]').first()).toBeVisible();
  const { scrolls, past } = await table.evaluate((el) => {
    const box = el.closest('.mantine-ScrollArea-viewport') ?? el;
    return { scrolls: box.scrollWidth > box.clientWidth, past: el.getBoundingClientRect().right - window.innerWidth };
  });
  // The age and state keep what they show whole inside their columns.
  const cut = await table
    .locator('td:nth-child(4), td:nth-child(5)')
    .evaluateAll((cells) =>
      cells.filter((cell) => cell.scrollWidth > cell.clientWidth).map((cell) => cell.textContent),
    );
  expect(cut).toEqual([]);
  expect(scrolls).toBe(false);
  expect(past).toBeLessThanOrEqual(0);
});

// A failed check of `cedarloom health`.
const failedCheck = (id: string, value: string | number, threshold: string) => ({
  id,
  area: 'resources',
  status: 'fail',
  value,
  threshold,
  command: 'cedarloom health',
  since: '2026-11-19T05:00:00.000Z',
  fix: null,
});

// The Inbox with failed health checks and many repositories, some with long names, below its filters.
const manyFilters = async (page: Page): Promise<void> => {
  const names = ['app', 'a-repository-with-a-long-name', 'another-repository-with-an-even-longer-name', 'docs', 'site'];
  const steps = ['acme', 'an-organization-with-a-long-name'].flatMap((owner) =>
    names.map((name, index) => ({
      kind: 'owner-issue',
      target: `${owner}/${name}#${String(index + 1)}`,
      reason: `labeled needs-owner: Issue ${String(index + 1)}`,
      page: `https://github.com/${owner}/${name}/issues/${String(index + 1)}`,
    })),
  );
  const checks = [
    failedCheck('cpu-busy', 100, '98% busy'),
    failedCheck('log-errors', 89, '5 of one pattern in 24 hours'),
    failedCheck('branch-red:acme/app', 3, 'green'),
    failedCheck('new-check', 7, '5'),
  ];
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/todo': () => [200, { steps, findings: [] }],
      'GET /api/health': () => [200, { schema_version: 1, at: '2026-11-19T06:10:00.000Z', checks }],
    },
    '/inbox',
  );
  await expect(page.locator('.problem-card')).toHaveCount(6);
};

test('the inbox names each problem and lists many repositories below its filters', async ({ page }) => {
  await manyFilters(page);
  await inBothSchemes(page, 'inbox-filters');
  await expect(page.locator('.problem-card').getByText('Problem', { exact: true })).toHaveCount(0);
});

for (const width of [1000, 1100, 1200, 1280, 1400]) {
  test(`the inbox keeps its filters beside the list in a window ${String(width)} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await manyFilters(page);
    // What of the filters reaches past the list's left edge, and how far the page is wider than its window.
    const { over, past } = await page.locator('.inbox').evaluate((inbox) => {
      const left = inbox.querySelector('.inbox-rows')?.getBoundingClientRect().left ?? 0;
      return {
        over: [...inbox.querySelectorAll('.inbox-rail :is(a, button, span)')]
          .filter((one) => one.getBoundingClientRect().right > left)
          .map((one) => one.textContent),
        past: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect({ over, past }).toEqual({ over: [], past: 0 });
  });
}

test('attention: Mark seen keeps a card in its slot and takes it off the bell, Dismiss takes it off the list, and Dismissed restores it', async ({
  page,
}) => {
  const store = await dashboardsMarked(page, { 'GET /api/overview': () => [200, endedOverview] }, '/inbox');
  const panel = page.getByRole('main');
  const bell = page.locator('.top-bell');
  await expect(bell).toHaveAccessibleName('4 items wait for you, 2 of them problems');
  await expect(bell.locator('.top-bell-problem')).toBeVisible();
  const card = panel.getByRole('listitem').filter({ hasText: 'Setup check failed' });
  const below = panel.getByRole('heading', { name: 'Ready to merge 1' });
  const before = [await boxOf(card), await boxOf(below), await boxOf(bell)];
  await card.getByRole('button', { name: 'Mark seen' }).click();
  await expect(card.getByRole('button', { name: 'Restore' })).toBeVisible();
  await expect(card).toContainText('Seen');
  expect(store.sent).toEqual([{ action: 'seen', ids: ['check-failed:disk'] }]);
  // Marked, the card keeps its slot and nothing below it moves.
  await expect(bell).toHaveAccessibleName('3 items wait for you, 1 of them a problem');
  const overdue = panel.getByRole('listitem').filter({ hasText: 'Watcher poll overdue' });
  await overdue.getByRole('button', { name: 'Mark seen' }).click();
  // Without a problem the bell drops its mark and keeps its place.
  await expect(bell).toHaveAccessibleName('2 items wait for you');
  await expect(bell.locator('.top-bell-problem')).toBeHidden();
  expect([await boxOf(card), await boxOf(below), await boxOf(bell)]).toEqual(before);
  // The Inbox still lists the seen problem, which Dismiss takes off its list once it opens again.
  await page.goto(new URL('/inbox?group=problems', target.url).href);
  await expect(card).toContainText('Seen');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card).toContainText('Dismissed');
  const groups = panel.getByRole('navigation', { name: 'Groups' });
  await expect(groups.getByRole('link', { name: 'Dismissed 1' })).toBeVisible();
  await groups.getByRole('link', { name: 'Dismissed 1' }).click();
  await expect(card).toContainText('Dismissed');
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card.getByRole('button', { name: 'Mark seen' })).toBeVisible();
  expect(store.sent.slice(2)).toEqual([
    { action: 'resolve', ids: ['check-failed:disk'] },
    { action: 'restore', ids: ['check-failed:disk'] },
  ]);
  await accessibleInBoth(page);
});

test('attention: the Inbox marks every new item seen and dismisses the picked ones, its bulk line kept while nothing is picked', async ({
  page,
}) => {
  const store = await dashboardsMarked(page, { 'GET /api/todo': () => [200, manySteps] }, '/inbox?group=owner-issue');
  const panel = page.getByRole('main');
  const dismiss = panel.getByRole('button', { name: 'Dismiss selected (0)' });
  await expect(dismiss).toBeDisabled();
  const table = panel.getByRole('table');
  const tableBefore = await boxOf(table);
  const pick = (title: string) => table.getByRole('row').filter({ hasText: title }).getByRole('checkbox');
  await pick('Issue 2').check();
  await pick('Issue 3').check();
  await panel.getByRole('button', { name: 'Dismiss selected (2)' }).click();
  await expect(dismiss).toBeDisabled();
  await panel.getByRole('button', { name: 'Mark all seen' }).click();
  await expect(panel.getByRole('button', { name: 'Mark all seen' })).toBeDisabled();
  expect(store.sent).toEqual([
    { action: 'resolve', ids: ['owner-step:owner-issue%20acme/app#2', 'owner-step:owner-issue%20acme/app#3'] },
    {
      action: 'seen',
      ids: [1, 4, 5, 6].map((n) => `owner-step:owner-issue%20acme/app#${String(n)}`),
    },
  ]);
  // The dismissed rows keep their slots until the Inbox opens again.
  expect(await boxOf(table)).toEqual(tableBefore);
  await expect(
    panel.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Dismissed 2' }),
  ).toBeVisible();
});

test('the inbox shows the newest four warning and error lines of the log and links to the Logs tab of Health', async ({
  page,
}) => {
  await withLogLines(page, '/inbox?group=logs');
  const section = page.locator('#inbox-logs');
  await expect(section.getByRole('heading')).toHaveText('Latest warnings and errors');
  await expect(section.locator('tbody tr')).toHaveText([
    /^39 minutes ago.*Error.*acme\/notes#7.*\(HTTP 503\)1$/,
    /^44 minutes ago.*Warning.*machine check.*2$/,
    /secret-scanning.*3$/,
    /code-scanning.*3$/,
  ]);
  await section.getByRole('link', { name: 'All log lines' }).click();
  await expect(page).toHaveURL(new URL('/health?tab=logs', target.url).href);
  await expect(page.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
});

test('a critical owner gate asks before it approves, sends the head it named, and shows a refusal in its row', async ({
  page,
}) => {
  const head = '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d';
  const reason = 'acme/app#14: its gate is on an older head';
  const run = {
    runId: 'flow-acme-app-12',
    repo: 'acme/app',
    tracker: null,
    issue: 12,
    pr: 14,
    risk: 'critical',
    step: null,
    gates: { owner: { kind: 'owner', status: 'open', headSha: head, openedAt: '2026-11-19T05:00:00.000Z' } },
  };
  const posted: unknown[] = [];
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/journal': () => [
        200,
        { runs: [run, { ...run, runId: 'unrated', issue: 13, pr: 15, risk: null }], findings: [] },
      ],
      'POST /api/gate': (request) => {
        posted.push(request.postDataJSON());
        const params = { command: 'cedarloom gate approve acme/app#14 --json', exitCode: 2, message: reason };
        return [502, { code: 'command.failed', params }];
      },
    },
    '/inbox',
  );
  const row = page.getByRole('main').getByRole('row').filter({ hasText: 'acme/app#14' });
  await row.getByRole('button', { name: 'Approve' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(head);
  expect(posted).toEqual([]);
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(row.getByRole('alert')).toContainText(reason);
  // A gate of no known risk asks first too.
  await page
    .getByRole('main')
    .getByRole('row')
    .filter({ hasText: 'acme/app#15' })
    .getByRole('button', { name: 'Reject' })
    .click();
  await expect(dialog).toContainText('acme/app#15');
  expect(posted).toEqual([{ repo: 'acme/app', pr: 14, head, decision: 'approve' }]);
});
