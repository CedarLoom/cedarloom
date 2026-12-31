import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  viewWith,
  compared,
  machine,
  dashboards,
  accessibleInBoth,
  postedPaths,
  openPalette,
  fitsPhone,
} from './fixtures.ts';
import { settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const compatAnswer = (status: 'ok' | 'mismatch', version: string) => ({ status, version, app: '0.12.0' });

// The Tasks view of an app whose cedarloom is at 0.13.0, after Update CedarLoom answered `restart`; `restarted` says whether
// the app that followed answers on the port yet, with its proof and at 0.13.0. Returns the banner.
const updatedWith = async (page: Page, restart: unknown, restarted: () => boolean) => {
  await viewWith(
    page,
    {
      'GET /api/cli/compat': () => [
        200,
        restarted() ? { status: 'ok', version: '0.13.0', app: '0.13.0' } : compatAnswer('mismatch', '0.13.0'),
      ],
      'POST /api/cli/update': () => [200, { output: 'updated to 0.13.0\n', restart }],
      'GET /api/session/proof': () => [200, { proof: restarted() ? PROOF : null }],
      'POST /api/session': () => [200, { csrf: 'csrf', readOnly: false, key: 'renewed-key' }],
      'GET /api/tasks': () => [200, { tasks: [] }],
    },
    '/tasks',
  );
  const banner = page.getByRole('alert').first();
  await banner.getByRole('button', { name: 'Update CedarLoom' }).click();
  return banner;
};
const STEP = 'npx @cedarloom/app@0.13.0';
const PROOF = 'p'.repeat(43);

test('cli compat banner: a CLI at another version offers Update CedarLoom and reloads after updating', async ({
  page,
}) => {
  let updated = false;
  await viewWith(
    page,
    {
      'GET /api/cli/compat': () => [200, updated ? compatAnswer('ok', '0.12.0') : compatAnswer('mismatch', '0.11.0')],
      'POST /api/cli/update': () => {
        updated = true;
        return [200, { output: 'updated to 0.12.0\n', restart: null }];
      },
      'GET /api/tasks': () =>
        updated ? [200, { tasks: [] }] : [502, { code: 'cli.mismatch', params: { version: '0.11.0', app: '0.12.0' } }],
    },
    '/tasks',
  );
  const alerts = page.getByRole('alert');
  await expect(alerts.first()).toContainText('0.11.0');
  await accessibleInBoth(page);
  await fitsPhone(page);
  await alerts.first().getByRole('button', { name: 'Update CedarLoom' }).click();
  await expect(alerts).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('0 merged, 0 failed');
});

test('cli restart: an update to another version restarts the app, keeps the banner while it reconnects, then signs in there', async ({
  page,
}) => {
  let restarted = false;
  const exchanged: unknown[] = [];
  const token = 't'.repeat(43);
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/session')) exchanged.push(request.postDataJSON());
  });
  const restart = { kind: 'restarting', version: '0.13.0', step: STEP, token, proof: PROOF };
  const banner = await updatedWith(page, restart, () => restarted);
  await expect(banner.getByRole('status')).toHaveText(
    'Restarting CedarLoom at 0.13.0. This page reconnects by itself.',
  );
  await expect(banner).toContainText('updated to 0.13.0');
  await expect(banner.getByRole('button', { name: 'Update CedarLoom' })).toBeDisabled();
  // The harness answers no watcher read, as an app that restarts: the bar says so.
  await expect(
    page
      .getByRole('region', { name: 'Status' })
      .getByRole('link', { name: /^Needs a look This page lost its connection/ }),
  ).toBeVisible();
  await accessibleInBoth(page);
  expect(exchanged).toEqual([]);
  const signedIn = page.waitForRequest(
    (request) => request.url().includes('/api/tasks') && request.headers()['x-cedarloom-session'] === 'renewed-key',
  );
  restarted = true;
  await expect.poll(() => exchanged, { timeout: 10_000 }).toEqual([{ token }]);
  await signedIn;
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('cli restart: a tab whose CSRF value the restarted app refuses reads it again and keeps its state, so the next try works', async ({
  page,
}) => {
  // The app that followed holds `renewed`: the cookie and the key both tabs share are its own, while this tab still sends `csrf`.
  let restarted = false;
  const sent: (string | undefined)[] = [];
  const keys: (string | undefined)[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/cli/update')) return;
    sent.push(request.headers()['x-cedarloom-csrf']);
    keys.push(request.headers()['x-cedarloom-session']);
  });
  await viewWith(
    page,
    {
      'GET /api/session': () => [200, { csrf: restarted ? 'renewed' : 'csrf', readOnly: false }],
      'GET /api/cli/compat': () => [200, compatAnswer('mismatch', '0.13.0')],
      'POST /api/cli/update': () =>
        sent.at(-1) === 'renewed'
          ? [200, { output: 'updated to 0.13.0\n', restart: null }]
          : [403, { code: 'session.csrf', params: {} }],
      'GET /api/tasks': () => [200, { tasks: [] }],
    },
    '/tasks',
  );
  const banner = page.getByRole('alert').first();
  // A mark on the banner's element: a reload, or views that unmount while the session is read again, drop it.
  await banner.evaluate((element) => element.setAttribute('data-kept', ''));
  // Wait until the banner mounts so the opening GET /api/session has already answered with `csrf`.
  restarted = true;
  await page.evaluate(() => localStorage.setItem('cedarloom-session', 'renewed-key'));
  const renewed = page.waitForResponse((response) => response.url().endsWith('/api/session'));
  await banner.getByRole('button', { name: 'Update CedarLoom' }).click();
  await renewed;
  await banner.getByRole('button', { name: 'Update CedarLoom' }).click();
  await expect(banner).toContainText('updated to 0.13.0');
  // The second try sent the new value, so the client was built again before it.
  expect(sent).toEqual(['csrf', 'renewed']);
  // Both sent the key the other tab kept, with no reload of this one.
  expect(keys).toEqual(['renewed-key', 'renewed-key']);
  await expect(banner).toHaveAttribute('data-kept', '');
});

test('cli restart: an app that cannot restart itself says where it runs from and the step', async ({ page }) => {
  const from = '/opt/app/bin/cedarloom-app.js';
  const banner = await updatedWith(page, { kind: 'manual', version: '0.13.0', from, step: STEP }, () => false);
  await expect(banner).toContainText(from);
  await expect(banner).toContainText(STEP);
});

test('an update from a fix button or from the command palette runs Update CedarLoom and shows the restart that follows', async ({
  page,
}) => {
  const from = '/opt/app/bin/cedarloom-app.js';
  let restart: unknown = { kind: 'manual', version: '0.13.0', from, step: STEP };
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': () => [
        200,
        { checks: [{ id: 'plugin', status: 'warn', text: 'cedarloom 0.12.0; 0.13.0 available' }] },
      ],
      'POST /api/cli/update': () => [200, { output: 'updated to 0.13.0\n', restart }],
      // The restarted app never answers here, so the palette's update stays under way.
      'GET /api/session/proof': () => [200, { proof: null }],
    },
    '/health',
  );
  const sent = postedPaths(page);
  // A warning is advice, whose table comes before the one of every check.
  const row = page
    .getByRole('main')
    .getByRole('row', { name: /^CedarLoom plugin/ })
    .first();
  await row.getByRole('button', { name: 'Update CedarLoom' }).click();
  await expect(row).toContainText(STEP);
  restart = { kind: 'restarting', version: '0.13.0', step: STEP, token: 't'.repeat(43), proof: PROOF };
  const { palette, search } = await openPalette(page);
  await search.fill('plugin warns');
  await page.keyboard.press('Enter');
  await palette.getByRole('button', { name: 'Make the change' }).click();
  // While the app restarts, the palette shows what the update printed and the step to start the app by hand.
  await expect(palette).toContainText('updated to 0.13.0');
  await expect(palette).toContainText(STEP);
  expect(sent).toEqual(['/api/cli/update', '/api/cli/update']);
});

test('cli compat parse mismatch: a failure at the app version keeps the report link', async ({ page }) => {
  await viewWith(
    page,
    {
      'GET /api/tasks': () => [
        502,
        {
          code: 'command.shape',
          params: {
            command: 'cedarloom tasks --json',
            field: '$.0.score',
            expected: 'number',
            received: 'missing',
            version: '0.12.0',
            app: '0.12.0',
          },
        },
      ],
    },
    '/tasks',
  );
  const alerts = page.getByRole('alert');
  await expect(alerts).toHaveCount(1);
  const report = alerts.first().getByRole('link', { name: 'Report this problem' });
  await expect(report).toHaveAttribute('href', /template=bug\.yml&.*steps=1\.%20Open%20the%20page%20%60%2Ftasks%60/);
  await accessibleInBoth(page);
});

test('cli compat kept failure: retained answer with a shape failure header shows the report link', async ({ page }) => {
  const failure = encodeURIComponent(
    JSON.stringify({
      code: 'command.shape',
      params: {
        command: 'cedarloom config compare',
        field: '$.rows',
        expected: 'array',
        received: 'object',
        version: '0.41.0',
        app: '0.12.0',
      },
    }),
  );
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/config': () => [200, compared, { age: '30', 'cedarloom-failure': failure }],
      'GET /api/settings': () => [200, settingsRead],
    },
    '/settings/sessions',
  );
  const status = page.getByRole('status');
  await expect(status.getByRole('link', { name: 'Report this problem' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('features.monitor');
  await accessibleInBoth(page);
});

test('an update that needs the config rewritten shows the changes, and runs again only after the yes', async ({
  page,
}) => {
  const params = {
    changes: ['cedarloom.json: autonomy.actions.merge: (not set) → "ask"'],
    backups: ['/srv/sample/cedarloom.json.bak'],
  };
  await viewWith(
    page,
    {
      'GET /api/cli/compat': () => [200, compatAnswer('mismatch', '0.11.0')],
      'POST /api/cli/update': () => [502, { code: 'config.rewrite', params }],
      'POST /api/cli/update/rewrite': () => [200, { output: 'updated to 0.12.0\n', restart: null }],
      'GET /api/tasks': () => [200, { tasks: [] }],
    },
    '/tasks',
  );
  const sent = postedPaths(page);
  const banner = page.getByRole('alert').first();
  const update = banner.getByRole('button', { name: 'Update CedarLoom' });
  await update.click();
  await expect(banner).toContainText('autonomy.actions.merge');
  await expect(banner).toContainText('cedarloom.json.bak');
  await accessibleInBoth(page);
  await banner.getByRole('button', { name: 'Not now' }).click();
  await expect(banner).not.toContainText('autonomy.actions.merge');
  expect(sent).toEqual(['/api/cli/update']);
  await update.click();
  await banner.getByRole('button', { name: 'Rewrite the config and update' }).click();
  await expect(banner).toContainText('updated to 0.12.0');
  expect(sent).toEqual(['/api/cli/update', '/api/cli/update', '/api/cli/update/rewrite']);
});
