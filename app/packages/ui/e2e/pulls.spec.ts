import { PullList, PullView } from '@cedarloom/core';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { heldStore } from './held-store.ts';
import {
  accessibleInBoth,
  type Answers,
  boxOf,
  dashboards,
  machine,
  placesOf,
  postsOf,
  recordedRead,
  target,
  tasks,
  tilesOf,
  viewWith,
  fitsEverywhere,
} from './fixtures.ts';
import { fitsNarrow, TRIED_ADDRESS, TRIED_COMMIT, triedPosts, triedPull } from './tried-pull.ts';
import { unmoved } from './unmoved.ts';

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

test('the pull requests view lists those that need the owner first and leads to a pull request page', async ({
  page,
}) => {
  await show(page, '/pulls');
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('Needs you');
  await expect(rows.nth(1)).toContainText('acme/site#31');
  await expect(rows.nth(1)).toContainText('2 days ago');
  await expect(rows.nth(2)).toContainText('Blocked');
  await expect(rows.nth(2)).toContainText('follow-up: its checks are red');
  await expect(rows.nth(2)).toContainText('Failed');
  await expect(rows.nth(3)).toContainText('acme/docs#7');
  await fitsEverywhere(page);
  await accessibleInBoth(page);
  // A click on the row opens the side column, Escape gives the focus back.
  const title = rows.nth(2).getByRole('button', { name: 'Show the size of each file' });
  await title.press('Enter');
  const pane = page.getByRole('complementary', { name: 'Pull request' });
  await expect(pane).toContainText(/Checks.*Review.*Risk.*Size.*unit-tests is not green.*Follow-up, claude-opus-5-5/s);
  await expect(pane.getByRole('heading', { name: 'Show the size of each file' })).toBeFocused();
  await accessibleInBoth(page);
  await page.keyboard.press('Escape');
  await expect(title).toBeFocused();
  await page.getByRole('main').getByText('Checks run 0').click();
  await expect(page.getByRole('main')).toContainText('No pull request is in this state.');
  await page.getByRole('main').getByText('All 3').click();
  await title.click();
  await pane.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(page).toHaveURL(/\/pulls\/acme\/app\/22$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Show the size of each file' })).toBeVisible();
});

// The journal's run with the owner gate of the pull request the lists hold, open on `headSha`.
const gateRun = (risk: string, headSha: string, openedAt: string) => {
  const gates = { owner: { kind: 'owner', status: 'open', headSha, openedAt } };
  return { schemaVersion: 1, issue: null, risk, steps: {}, repo: 'acme/app', pr: 22, gates };
};

test('an open gate is approved from the side column with the card of the Inbox', async ({ page }) => {
  const store = heldStore();
  const { sent } = store;
  const run = gateRun('medium', open.head, '2026-12-10T10:00:00.000Z');
  await show(page, '/pulls', {
    'GET /api/journal': () => [200, { runs: sent.length === 0 ? [run] : [], findings: [] }],
    ...store.answers,
  });
  await page.getByRole('main').getByRole('button', { name: 'Show the size of each file' }).click();
  const pane = page.getByRole('complementary', { name: 'Pull request' });
  await page.clock.runFor(1000);
  await expect(pane.getByRole('button', { name: 'Approve' })).toBeEnabled();
  await pane.getByRole('button', { name: 'Approve' }).press('Enter');
  await expect(pane).toContainText('Approved');
  await expect(pane.getByRole('button', { name: 'Undo' })).toBeEnabled();
  expect(sent).toEqual([]);
  store.pass(10_000);
  await page.clock.runFor(10_000);
  expect(sent).toMatchObject([{ kind: 'gate', repo: 'acme/app', pr: 22, head: open.head, decision: 'approve' }]);
  // The focus stays in the column, so Escape still closes it.
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
});

test('the question before a critical merge does not carry over to a newer commit', async ({ page }) => {
  const [first, second] = ['a'.repeat(40), 'b'.repeat(40)];
  let runs = [gateRun('critical', first, '2026-12-10T10:00:00.000Z')];
  await show(page, '/pulls', { 'GET /api/journal': () => [200, { runs, findings: [] }] });
  await page.getByRole('main').getByRole('button', { name: 'Show the size of each file' }).click();
  const pane = page.getByRole('complementary', { name: 'Pull request' });
  await page.clock.runFor(1000);
  await pane.getByRole('button', { name: 'Approve' }).click();
  await expect(pane).toContainText(first);
  runs = [gateRun('critical', second, '2026-12-10T11:00:00.000Z')];
  await page.clock.runFor(61_000);
  await expect(pane).toContainText(second.slice(0, 7));
  await expect(pane.getByRole('button', { name: 'Yes, merge it' })).toHaveCount(0);
});

test('long text, tables and code of a pull request stay in their own box', async ({ page }) => {
  const long = 'x'.repeat(400);
  const wide = PullView.parse({
    ...open,
    title: long,
    unmet: long,
    watcher: long,
    runs: open.runs.map((one) => ({ ...one, name: long })),
  });
  const pulls = PullList.parse(recordedRead('pr-list.json')).pullRequests.map((pull) =>
    Object.assign(pull, { title: long }),
  );
  await show(page, '/pulls', {
    'GET /api/pulls': () => [200, { pullRequests: pulls, findings: [] }],
    'GET /api/pulls/view': () => [200, { ...wide, findings: [] }],
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole('main').getByRole('button', { name: long }).first().click();
  const pane = page.getByRole('complementary', { name: 'Pull request' });
  await expect(pane).toContainText('Size');
  expect(
    await pane.evaluate(
      (node) =>
        [...node.querySelectorAll('*'), node].filter((one) => one.getBoundingClientRect().right > window.innerWidth + 1)
          .length,
    ),
  ).toBe(0);
  await pane.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('main')).toContainText('What it waits for');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
    0,
  );
});

test('the pull requests of local files show first and keep their places when GitHub answers', async ({ page }) => {
  const { pullRequests } = PullList.parse(recordedRead('pr-list.json'));
  const github = Promise.withResolvers<void>();
  const changed = pullRequests.map((pull) => (pull.number === 22 ? { ...pull, checks: 'success' } : pull));
  await show(page, '/pulls', {
    'GET /api/pulls': async () =>
      github.promise.then(() => [200, { pullRequests: changed, findings: [] }, { age: '0' }]),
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
  await expect(main).toContainText('1 of 3 passed');
  await expect(main).toContainText('4 changed paths');
  await expect(tilesOf(main)).toContainText([/2/, /\$1\.00/, /Not known/]);
  await expect(main.getByRole('row', { name: /^review-bot/ })).toContainText('Pending');
  await expect(main.getByRole('row', { name: /^(Build|Follow-up) Done/ })).toContainText([
    /Build.*\$0\.50/,
    /Follow-up.*\$0\.50/,
  ]);
  await expect(main.getByRole('row', { name: /5b7e9a02/ })).toContainText('Not known while it runs');
  // Failed checks come first; a skipped one is not a failure.
  await expect(main.getByRole('row', { name: /^CI \// })).toContainText(['Failed', 'Pending', 'Passed', 'Skipped']);
  await expect(main).toContainText('Not known yet: reviews and review bot threads are recorded once');
  await expect(main.getByRole('link', { name: 'Code changes on GitHub' })).toHaveAttribute('href', open.url);
  await fitsEverywhere(page);
  await accessibleInBoth(page);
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
  // The timeline, oldest first.
  const events = page.getByRole('cell', { name: /^(Opened|CI round|Review|Merged)$/ });
  await expect(main.getByRole('row').filter({ has: events })).toContainText([
    /Opened/,
    /CI round.*Failed/,
    /Review/,
    /Merged/,
  ]);
  await fitsEverywhere(page);
  await accessibleInBoth(page);
});

test('a tried pull request waits for Start, goes on as the page changes and stops, and moves nothing', async ({
  page,
}) => {
  await show(page, '/pulls/acme/app/22', triedPull('acme/app#22'));
  const sent = postsOf(page);
  const pane = page.getByRole('complementary', { name: 'Try acme/app#22' });
  const button = page.getByRole('main').getByRole('button', { name: 'Try this change' });
  const start = pane.getByRole('button', { name: 'Start' });
  await unmoved(page, async () => {
    await button.press('Enter');
    await expect(start).toBeEnabled();
  });
  await expect(pane.getByRole('group', { name: 'What runs' })).toContainText(
    `by samCommit ${TRIED_COMMIT}Commands:["pnpm","install"]["pnpm","dev","--port","{port}"]`,
  );
  await fitsNarrow(page);
  await accessibleInBoth(page);
  const foot = await boxOf(start);
  const lines = pane.getByRole('log');
  const area = await boxOf(lines);
  expect(sent).toEqual(triedPosts('acme/app#22').slice(0, 1));
  const address = pane.getByRole('link', { name: TRIED_ADDRESS });
  const stop = pane.getByRole('button', { name: 'Stop' });
  await unmoved(page, async () => {
    await start.press('Enter');
    await expect(address).toHaveAttribute('href', TRIED_ADDRESS);
    await expect(stop).toBeEnabled();
  });
  expect([await boxOf(stop), await boxOf(lines)]).toEqual([foot, area]);
  await page.getByRole('main').getByRole('link', { name: 'All pull requests' }).click();
  await expect(page).toHaveURL(/\/pulls$/);
  await expect(address).toBeVisible();
  // The address changes before the page does.
  await expect(button).toHaveCount(0);
  // The page and the button that opened the column are gone.
  await lines.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(page.getByRole('main')).toBeFocused();
  await page.goBack();
  await button.click();
  await expect(address).toBeVisible();
  const end = async (): Promise<void> => {
    await stop.press('Enter');
    await expect(pane.getByRole('status')).toContainText('its folder is deleted');
  };
  // The longer label takes more of its button, whose own box is checked below.
  await unmoved(page, end, '.mantine-Button-label');
  expect([await boxOf(pane.getByRole('button', { name: 'Try again' })), await boxOf(lines)]).toEqual([foot, area]);
  await expect(lines).toBeFocused();
  await accessibleInBoth(page);
  expect(sent).toEqual(triedPosts('acme/app#22'));
});
