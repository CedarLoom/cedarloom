import { PullList, PullView } from '@cedarloom/core';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  type Answers,
  dashboards,
  inBothSchemes,
  machine,
  placesOf,
  recordedRead,
  target,
  tasks,
  tilesOf,
  viewWith,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const open = PullView.parse(recordedRead('pr.json'));
const answers: Answers = {
  ...machine,
  ...dashboards,
  'GET /api/tasks': () => [200, { tasks }],
  'GET /api/pulls': () => [200, { ...PullList.parse(recordedRead('pr-list.json')), findings: [] }],
  'GET /api/pulls/view': () => [200, { ...open, findings: [] }],
};
const show = async (page: Page, path: string, more: Answers = {}): Promise<void> => {
  await page.clock.install({ time: new Date('2026-12-10T12:00:00.000Z') });
  await viewWith(page, { ...answers, ...more }, path);
};
// Neither the page nor a table in it scrolls sideways at the viewport's 1280 px.
const fits = async (page: Page): Promise<void> => {
  const wide = await page
    .getByRole('main')
    .evaluate(
      (main) =>
        document.documentElement.scrollWidth > document.documentElement.clientWidth ||
        [main, ...main.querySelectorAll('*')].some(
          (box) => box.scrollWidth > box.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(box).overflowX),
        ),
    );
  expect(wide).toBe(false);
};

test('the pull requests view lists those that need the owner first and leads to a pull request page', async ({
  page,
}) => {
  await show(page, '/pulls');
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('Needs you');
  await expect(rows.nth(1)).toContainText('acme/site#31');
  await expect(rows.nth(2)).toContainText('Failed');
  await expect(rows.nth(2)).toContainText('Follow-up, claude-opus-5-5');
  await expect(rows.nth(3).getByRole('link', { name: 'Open to merge' })).toBeVisible();
  await fits(page);
  await inBothSchemes(page, 'pulls');
  await rows.nth(2).getByRole('link', { name: 'Show the size of each file' }).click();
  await expect(page).toHaveURL(/\/pulls\/acme\/app\/22$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Show the size of each file' })).toBeVisible();
});

test('the pull requests of local files show first and keep their places when GitHub answers', async ({ page }) => {
  const { pullRequests } = PullList.parse(recordedRead('pr-list.json'));
  const github = Promise.withResolvers<void>();
  const changed = pullRequests.map((pull) => (pull.number === 22 ? { ...pull, checks: 'success' } : pull));
  await show(page, '/pulls', {
    'GET /api/pulls': async () => github.promise.then(() => [200, { pullRequests: changed, findings: [] }]),
    'GET /api/pulls/rows': () => [
      200,
      { pullRequests: pullRequests.map((pull) => Object.assign({}, pull, { followUps: null })), findings: [] },
    ],
  });
  const main = page.getByRole('main');
  const rows = main.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(2)).toContainText('Failed');
  await expect(main.getByText('Reading pull requests from GitHub')).toBeVisible();
  const before = await placesOf(rows);
  github.resolve();
  await expect(rows.nth(2)).not.toContainText('Failed');
  expect(await placesOf(rows)).toEqual(before);
});

test('an open pull request page shows what it waits for, its worker and what is not known yet', async ({ page }) => {
  await show(page, '/pulls/acme/app/22');
  const main = page.getByRole('main');
  await expect(main).toContainText('unit-tests is not green');
  await expect(main.getByRole('row', { name: /5b7e9a02/ })).toContainText('Not known while it runs');
  // Failed checks come first; a skipped one is not a failure.
  await expect(main.getByRole('row', { name: /^CI \// })).toContainText(['Failed', 'Pending', 'Passed', 'Skipped']);
  await expect(main).toContainText('Not known yet: reviews and review bot threads are recorded once');
  await expect(main.getByRole('link', { name: 'Code changes on GitHub' })).toHaveAttribute('href', open.url);
  await fits(page);
  await inBothSchemes(page, 'pull-open');
});

test('a merged pull request page shows its reviews, bot threads and whole timeline', async ({ page }) => {
  const [start, end] = ['2026-12-09T11:00:00.000Z', '2026-12-09T11:20:00.000Z'];
  const findings = { blocking: 0, important: 2, minor: 1 };
  const merged = PullView.parse({
    ...open,
    status: 'merged',
    unmet: null,
    watcher: null,
    workers: [],
    task: { ...open.task, outcome: 'merged', score: 86 },
    reviews: [{ start, end, findings }],
    botThreads: [
      { bot: 'review-bot', addressed: true },
      { bot: 'review-bot', addressed: false },
    ],
    timeline: [
      { at: '2026-12-09T10:00:00Z', end: null, event: 'opened', detail: null },
      { at: '2026-12-09T10:01:00Z', end: '2026-12-09T10:10:00Z', event: 'ci', detail: 'red' },
      { at: end, end: null, event: 'review', detail: 'blocking 0, important 2, minor 1' },
      { at: '2026-12-09T16:00:00Z', end: null, event: 'merged', detail: null },
    ],
  });
  await show(page, '/pulls/acme/app/22', { 'GET /api/pulls/view': () => [200, { ...merged, findings: [] }] });
  const main = page.getByRole('main');
  await expect(main.getByRole('row', { name: /^review-bot 2 1$/ })).toBeVisible();
  await expect(main.getByText('0 blocking, 2 important, 1 minor')).toHaveCount(2);
  await expect(tilesOf(main).nth(2)).toContainText('86');
  await expect(main).not.toContainText('What it waits for');
  await fits(page);
  await inBothSchemes(page, 'pull-merged');
});

test('pictures of the pull requests before GitHub answers', async ({ page }) => {
  const never = new Promise<[number, unknown]>(() => undefined);
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(page, { ...answers, 'GET /api/pulls': () => never }, '/pulls');
  await expect(page.getByText('Reading pull requests from GitHub')).toBeVisible();
  await expect.soft(page).toHaveScreenshot('rows-pulls-before.png');
  await page.unrouteAll();
  const rows = { ...PullList.parse(recordedRead('pr-list.json')), findings: [] };
  await viewWith(
    page,
    { ...answers, 'GET /api/pulls': () => never, 'GET /api/pulls/rows': () => [200, rows] },
    '/pulls',
  );
  await expect(page.getByRole('table')).toBeVisible();
  await expect.soft(page).toHaveScreenshot('rows-pulls-after.png');
});
