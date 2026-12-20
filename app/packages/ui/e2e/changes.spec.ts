import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewLink,
  r1,
  HASH,
  steps,
  preview,
  diff,
  changesWith,
  inBothSchemes,
  at,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

test('the Changes view previews the undo of a change, applies it and shows its findings', async ({ page }) => {
  const recovered = { code: 'apply.recovered', severity: 'info', params: { change: 'x', path: '.claude/other.md' } };
  const undone = { ...r1, id: 'u1', kind: 'undo', action: 'undo', subject: 'r1', undoes: 'r1' };
  let sent: unknown;
  await changesWith(page, {
    'POST /api/changes/r1/undo': () => [200, { change: undone, findings: [recovered] }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('table')).toHaveCount(2);
  await accessible(page);
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await expect(page.locator(':focus')).toContainText('u1');
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('.claude/other.md');
  expect(sent).toEqual({ planHash: HASH });
  // Return to the top so the sticky top bar does not straddle the view's links during the axe target-size check.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessible(page);
});

test('the Changes view shows the diff of each step and withholds a credentials file', async ({ page }) => {
  await changesWith(page, {});
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('heading', { name: '.claude/notes.md', exact: true })).toBeVisible();
  await expect(page.getByText('+notes', { exact: false })).toBeVisible();
  await expect(page.getByText('This file holds credentials: its text is never shown.')).toBeVisible();
  await accessible(page);
});

test("a failed step's 500 shows the change it recorded in an alert that takes the focus", async ({ page }) => {
  await changesWith(page, {
    'POST /api/changes/r1/undo': () => [500, { code: 'api.internal', params: {}, change: 'u1' }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('u1');
});

test('Settle recovers an interrupted change, shows what it found and plans the undo again', async ({ page }) => {
  const unsettled = { code: 'undo.unsettled', params: { change: 'r1', unsettled: 'x' } };
  const recovered = { code: 'apply.recovered', severity: 'info', params: { change: 'x', path: '.claude/other.md' } };
  let settled = false;
  await changesWith(page, {
    'GET /api/changes/r1/undo': () =>
      settled ? [200, preview] : [200, { planHash: null, plan: null, refusals: [unsettled], findings: [] }],
    'POST /api/changes/settle': () => {
      settled = true;
      return [200, { findings: [recovered] }];
    },
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('button', { name: 'Undo this change' })).toHaveCount(0);
  await accessible(page);
  await page.getByRole('button', { name: 'Settle' }).click();
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('.claude/other.md');
  await expect(page.getByRole('button', { name: 'Undo this change' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settle' })).toHaveCount(0);
  await accessible(page);
});

test('a change that is gone shows an alert that takes the focus', async ({ page }) => {
  await changesWith(page, {
    'GET /api/changes/r1': () => [404, { code: 'change.not-found', params: { change: 'r1' } }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});

test('All changes that fails shows an alert that takes the focus', async ({ page }) => {
  let listed = 0;
  await changesWith(page, {
    'GET /api/changes': () =>
      listed++ === 0
        ? [200, { changes: [r1], repo: 'acme/app' }]
        : [500, { code: 'store.unreadable', params: { path: 'runs.sqlite' } }],
  });
  await page.getByRole('link', { name: 'r1' }).click();
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});

test('a change opened by URL stays on reload, and its list link focuses the change it left', async ({ page }) => {
  await changesWith(page, {}, '/changes/r1?clone=acme/app');
  await expect(viewLink(page, 'Changes')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('table')).toHaveCount(2);
  await accessible(page);
  await page.reload();
  await expect(page.getByRole('table')).toHaveCount(2);
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/changes\/r1\?clone=acme(%2F|\/)app$/);
  await expect(page.getByRole('table')).toHaveCount(2);
});

test('browser Back from a change focuses the link of the change it left', async ({ page }) => {
  await changesWith(page, {});
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('table')).toHaveCount(2);
  await page.goBack();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
});

test('without a clone, Changes lists the watched clones and walks one through its change, Settle and undo', async ({
  page,
}) => {
  // 30 days after r1, so the screenshot reads "30 days ago" on any day.
  await page.clock.install({ time: new Date('2026-12-19T10:00:00.000Z') });
  const unsettled = { code: 'undo.unsettled', params: { change: 'r1', unsettled: 'x' } };
  const undone = { ...r1, id: 'u1', kind: 'undo', action: 'undo', subject: 'r1', undoes: 'r1' };
  let settled = false;
  // Only a request that names the clone gets an answer: the defaults without it abort.
  await changesWith(
    page,
    {
      'GET /api/changes': undefined,
      'GET /api/watcher/repos': () => [
        200,
        {
          repos: [
            { repo: 'acme/docs', paused: false, clone: '/home/sam/src/docs' },
            { repo: 'acme/site', paused: false, clone: null },
          ],
          findings: [],
        },
      ],
      'GET /api/changes/r1': undefined,
      'GET /api/changes/r1/diff': undefined,
      'GET /api/changes/r1/undo': undefined,
      [`GET ${at('/api/changes')}`]: () => [200, { changes: [r1], repo: 'acme/docs' }],
      [`GET ${at('/api/changes/r1')}`]: () => [200, { ...r1, planHash: HASH, operations: steps, generatedFrom: [] }],
      [`GET ${at('/api/changes/r1/diff')}`]: () => [200, diff],
      [`GET ${at('/api/changes/r1/undo')}`]: () =>
        settled ? [200, preview] : [200, { planHash: null, plan: null, refusals: [unsettled], findings: [] }],
      [`POST ${at('/api/changes/settle')}`]: () => {
        settled = true;
        return [200, { findings: [] }];
      },
      [`POST ${at('/api/changes/r1/undo')}`]: () => [200, { change: undone, findings: [] }],
    },
    '/changes',
  );
  await expect(page.getByRole('heading', { name: 'Watched clones' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'acme/site' })).toHaveCount(0);
  await inBothSchemes(page, 'changes-clones');
  await page.getByRole('link', { name: 'acme/docs' }).click();
  await page.getByRole('link', { name: 'r1' }).click();
  await expect(page.getByRole('heading', { name: '.claude/notes.md', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Settle' }).click();
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await expect(page.locator(':focus')).toContainText('u1');
  await page.getByRole('link', { name: 'All changes' }).click();
  await expect(page.getByRole('link', { name: 'r1' })).toBeFocused();
  expect(new URL(page.url()).searchParams.get('clone')).toBe('acme/docs');
});
