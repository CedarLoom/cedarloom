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
  task: null,
  actor: 'cli',
  agent: null,
  session: null,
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
  action(45, {
    actor: 'agent',
    agent: 'claude',
    session: 's1',
    command: 'cap',
    target: 'acme/app#6',
    task: 'acme/app#6',
    repo: 'acme/app',
  }),
  action(60, {
    command: 'cap',
    target: 'acme/app#5',
    task: 'acme/app#5',
    repo: 'acme/app',
    outcome: 'refused',
    reason: 'no job is running',
  }),
  {
    at: at(90),
    kind: 'task',
    actor: 'watcher',
    agent: null,
    session: null,
    repo: 'acme/site',
    command: 'closed',
    target: 'acme/site#7',
    task: 'acme/site#7',
    outcome: 'merged',
    reason: null,
    config: null,
  },
];
const answers: Answers = { 'GET /api/history': () => [200, { entries }] };

test('history: lists what was done and filters by actor, kind and repository', async ({ page }) => {
  await viewWith(page, answers, '/history');
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveCount(6);
  await fitsEverywhere(page);
  await page.getByRole('radiogroup', { name: 'Actor' }).getByText('Watcher').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('acme/site#7');
  await page.getByRole('radiogroup', { name: 'Actor' }).getByText('Agent').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('acme/app#6');
  await page.getByRole('radiogroup', { name: 'Actor' }).getByText('All actors').click();
  await page.getByLabel('Kind').selectOption('action');
  await expect(rows).toHaveCount(5);
  await accessibleInBoth(page);
  await page.goto(new URL('/history?repo=acme/site', target.url).href);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('acme/site#7');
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

for (const [locale, plain, filtered] of [
  ['en-US', 'Nothing was recorded in this window.', 'Nothing in this window matches the actor, kind, task and project'],
  ['de-DE', 'In diesem Zeitraum wurde nichts erfasst.', 'zu den Filtern für Akteur, Art, Aufgabe und Projekt'],
] as const) {
  test.describe(locale, () => {
    test.use({ locale });

    test('history blames a filter for its empty list only when one hid the entries', async ({ page }) => {
      await viewWith(page, { 'GET /api/history': () => [200, { entries: [] }] }, '/history');
      await expect(page.getByRole('main')).toContainText(plain);
      await viewWith(page, answers, '/history?actor=telegram');
      await expect(page.getByRole('main')).toContainText(filtered);
    });
  });
}
