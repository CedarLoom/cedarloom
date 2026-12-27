import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { accessibleInBoth, type Answers, fits, fitsEverywhere, target, viewWith } from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const at = (minutes: number): string =>
  new Date(Date.parse('2026-12-11T14:20:00.000Z') - minutes * 60_000).toISOString();
const action = (minutes: number, extra: object) => ({
  at: at(minutes),
  kind: 'action',
  actor: 'cli',
  repo: null,
  command: 'config set',
  target: 'user daysKept',
  outcome: 'ok',
  reason: null,
  config: null,
  ...extra,
});
const edit = { scope: 'user', key: 'daysKept', before: 14, after: 7, redacted: false };
const secret = { scope: 'user', key: 'notify.ntfy', before: null, after: null, redacted: true };
const entries = [
  action(5, { actor: 'app', config: edit }),
  action(30, { target: 'user notify.ntfy', config: secret }),
  action(60, {
    command: 'cap',
    target: 'acme/app#5',
    repo: 'acme/app',
    outcome: 'refused',
    reason: 'no job is running',
  }),
  {
    at: at(90),
    kind: 'task',
    actor: 'watcher',
    repo: 'acme/site',
    command: 'closed',
    target: 'acme/site#7',
    outcome: 'merged',
    reason: null,
    config: null,
  },
];
const answers: Answers = { 'GET /api/history': () => [200, { entries }] };

test('history: lists what was done and filters by actor and kind', async ({ page }) => {
  await viewWith(page, answers, '/history');
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveCount(5);
  await fitsEverywhere(page);
  await page.getByRole('radiogroup', { name: 'Actor' }).getByText('Watcher').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('acme/site#7');
  await page.getByRole('radiogroup', { name: 'Actor' }).getByText('All actors').click();
  await page.getByLabel('Kind').selectOption('action');
  await expect(rows).toHaveCount(4);
  await accessibleInBoth(page);
});

test('history: a long list starts with 100 rows and shows more', async ({ page }) => {
  const many = Array.from({ length: 130 }, (_, index) => action(index, { target: `user key${String(index)}` }));
  await viewWith(page, { 'GET /api/history': () => [200, { entries: many }] }, '/history');
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveCount(101);
  await page.getByRole('button', { name: 'Show 30 more of 130' }).click();
  await expect(rows).toHaveCount(131);
});

test('history: the repository filter keeps the entries of the repository', async ({ page }) => {
  await viewWith(page, answers, '/history?repo=acme/site');
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('acme/site#7');
});

test('history: an edit that a later one of a key above it followed has no revert', async ({ page }) => {
  const config = { scope: 'user', key: 'models.build.model', before: 'opus', after: 'sonnet', redacted: false };
  const older = action(20, { target: 'user models.build.model', config });
  const newer = action(10, {
    target: 'user models.build',
    config: { ...config, key: 'models.build', before: { model: 'sonnet' }, after: { model: 'haiku' } },
  });
  await viewWith(page, { 'GET /api/history': () => [200, { entries: [newer, older] }] }, '/history');
  const dialog = page.getByRole('complementary', { name: 'What was done' });
  const revert = dialog.getByRole('button', { name: 'Revert this change' });
  await page.getByRole('button', { name: 'user models.build', exact: true }).click();
  await expect(revert).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'user models.build.model' }).click();
  await expect(dialog).toContainText('+ "sonnet"');
  await expect(revert).toHaveCount(0);
});

test('history: a config write shows its values before and after, and revert sends the entry to the server', async ({
  page,
}) => {
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      ...answers,
      'POST /api/history/revert': async (request) => {
        sent.push(request.postDataJSON());
        return [200, { output: 'written\n' }];
      },
    },
    '/history',
  );
  await page.getByRole('button', { name: 'user daysKept' }).first().click();
  const dialog = page.getByRole('complementary', { name: 'What was done' });
  await expect(dialog).toContainText('- 14');
  await expect(dialog).toContainText('+ 7');
  await dialog.getByRole('button', { name: 'Revert this change' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('main')).toContainText('Reverted. The config holds the earlier value again.');
  expect(sent).toEqual([{ at: entries[0]?.at, target: 'user daysKept' }]);
});

test('history: a secret value is not shown and has no revert', async ({ page }) => {
  await viewWith(page, answers, '/history');
  await page.getByRole('button', { name: 'user notify.ntfy' }).click();
  const dialog = page.getByRole('complementary', { name: 'What was done' });
  await expect(dialog).toContainText('The value is a secret and is not shown.');
  await expect(dialog.getByRole('button', { name: 'Revert this change' })).toHaveCount(0);
});

for (const language of ['de', 'en']) {
  test(`history: open details fit, are accessible and give the focus back (${language})`, async ({ page }) => {
    await page.addInitScript((preferred) => {
      Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [preferred] });
    }, language);
    await viewWith(page, answers, '/history');
    const details = page.getByRole('button', { name: 'user daysKept' });
    await details.press('Enter');
    const pane = page.getByRole('complementary', { name: /^(What was done|Was geschah)$/ });
    for (const width of [320, 390, 768, 1280, 1440]) {
      // oxlint-disable-next-line no-await-in-loop -- one page takes the widths in turn
      await page.setViewportSize({ width, height: 900 });
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(pane).toBeVisible();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await fits(page);
    }
    await accessibleInBoth(page);
    await page.keyboard.press('Escape');
    await expect(pane).toBeHidden();
    await expect(details).toBeFocused();
  });
}
