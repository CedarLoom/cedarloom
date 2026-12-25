import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewWith,
  machine,
  overview,
  dashboards,
  accessibleInBoth,
  endedOverview,
  homeTasks,
  polled,
  postedPaths,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The home view's tiles, chart and checks of the tasks and setup above, at its clock.
const expectHomeTiles = async (panel: Locator): Promise<void> => {
  await expect(panel.getByRole('link', { name: /^Waits for you/ })).toHaveAttribute('href', '#overview-pulls');
  await expect(panel.getByRole('link', { name: /^In progress/ })).toContainText('1cap auto');
  await expect(panel.getByRole('link', { name: /^Merged in 24 hours/ })).toContainText('hours1');
  await expect(panel.getByRole('link', { name: /^Failed tasks in 7 days/ })).toContainText('11 the week before');
  await expect(panel.getByRole('img', { name: /^Tasks per day; / })).toHaveCount(1);
  await expect(panel).toContainText('1 of 2 pass');
};

const bell = (page: Page): Locator => page.locator('.top-bell');

// The overview of a watcher with the worker cap `maxWorkers`.
const withCap = (maxWorkers: number) => ({ ...overview, health: { ...overview.health, maxWorkers } });

test('the home view starts with its tiles, shows the watcher and keeps it while it asks again after a poll', async ({
  page,
}) => {
  // Twelve minutes after the last poll, two more than the threshold.
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  let asked = 0;
  const again = Promise.withResolvers<void>();
  const stopped = { ...overview, health: { ...overview.health, running: false, pid: null, maxWorkers: 7 } };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': async () => [200, asked++ === 0 ? endedOverview : await again.promise.then(() => stopped)],
      'GET /api/tasks': () => [200, { tasks: homeTasks }],
    },
    '/',
  );
  const panel = page.getByRole('main');
  // The failed check and the overdue poll are the Inbox's, as are the groups of what waits.
  await expect(bell(page)).toHaveAccessibleName('4 items wait for you, 2 of them problems');
  await expect(panel.locator('.problem-card')).toHaveCount(0);
  await expect(panel.locator('a[href^="/inbox"]')).toHaveCount(0);
  await expect(panel).toContainText('cap auto');
  await expect(panel).toContainText('Running since4 days ago');
  await expectHomeTiles(panel);
  await expect(panel.locator('time[datetime="2026-11-19T05:30:00.000Z"]')).toContainText('40 minutes ago');
  await expect(panel).toContainText('signal SIGTERM after 9.5 h, 2 workers alive');
  await expect(panel.locator('time[datetime="2026-11-19T05:58:00.000Z"]')).toContainText('12 minutes ago');
  await expect(panel.getByRole('listitem').filter({ hasText: 'cedarloom overview --json' })).toHaveCount(1);
  await expect(panel.locator('#overview-pulls').getByRole('link', { name: 'acme/app#20' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/20',
  );
  await expect(panel).toContainText('not picked: blocked by acme/app#12');
  await accessibleInBoth(page);
  // Without a poll it reads nothing again.
  await page.clock.runFor(61_000);
  expect(asked).toBe(1);
  await polled(page);
  await expect.poll(() => asked).toBe(2);
  // While the second answer is open, the first stays and no loader shows.
  await expect(panel).toContainText('cap auto');
  await expect(page.getByRole('status')).toHaveCount(0);
  again.resolve();
  await expect(panel).not.toContainText('cap auto');
});

test("a watcher in its first round after a start reads the same on its chip and on Home's card", async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // An update ended the run before; the last poll is of that run.
  const ended = '2026-11-19T06:06:30.000Z info ended: update';
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => [200, { ...overview, health: { ...overview.health, ended } }],
      'GET /api/setup': () => [200, { checks: [{ id: 'disk', status: 'pass', text: 'free disk 90 GiB' }] }],
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', workMode: 'build' }], findings: [] }],
      'GET /api/watcher/runs': () => [
        200,
        {
          running: true,
          started: '2026-11-19T06:07:00.000Z',
          polled: '2026-11-19T05:58:00.000Z',
          began: '2026-11-19T06:07:00.000Z',
          beat: '2026-11-19T06:09:00.000Z',
          waiting: 0,
          scopes: [{ name: 'host', workers: 0 }],
          runs: [
            { start: '2026-11-19T05:00:00.000Z', end: '2026-11-19T06:06:30.000Z', cause: 'update', planned: true },
            { start: '2026-11-19T06:07:00.000Z', end: null, cause: null, planned: null },
          ],
          findings: [],
        },
      ],
    },
    '/',
  );
  await expect(page.locator('.top-watcher a')).toContainText('Waiting');
  const card = page.locator('#overview-watcher');
  await expect(card).toContainText('WatcherWaiting');
  await expect(card).toContainText('First look for workRunning for 3 min');
  // The process, the session provider and the reason of a planned end stand on Health.
  await expect(card).not.toContainText(/4242|plain|update|Last poll/);
});

// A read of the command that failed.
const failed = (command: string) => ({
  code: 'command.failed',
  params: { command, exitCode: 1, message: 'x' },
});

test('Home says that a read of its own failed, and leaves a failed read of the Inbox to the Inbox', async ({
  page,
}) => {
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/tasks': () => [502, failed('cedarloom tasks --json')],
      'GET /api/todo': () => [502, failed('cedarloom todo --json')],
    },
    '/',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('cedarloom tasks --json stopped with exit code 1');
  await expect(bell(page)).toHaveAccessibleName(/in the reads so far; the Inbox reads the rest$/);
  await expect(panel).not.toContainText('cedarloom todo --json');
  await bell(page).click();
  await expect(page).toHaveURL(new URL('/inbox', target.url).href);
  await expect(panel).toContainText('cedarloom todo --json stopped with exit code 1');
});

test('the factory map and the board matrix group repositories by collapsible owner headers with GitHub links', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  await expect(factory.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme',
  );
  await expect(factory.getByRole('link', { name: 'acme/app on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await page.goto(new URL('/inbox?repo=acme/site&group=merge', target.url).href);
  await expect(
    page.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Ready to merge 1' }),
  ).toHaveAttribute('aria-current', 'page');
  await page.goto(new URL('/board', target.url).href);
  const table = page.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute('href', 'https://github.com/acme');
  await expect(table.getByRole('link', { name: 'app', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/app',
  );
  await table.getByRole('button', { name: /^acme \d+$/ }).click();
  await expect(table.getByRole('link', { name: 'app', exact: true })).toHaveCount(0);
  await accessibleInBoth(page);
  await table.getByRole('button', { name: /^acme \d+$/ }).click();
  await expect(table.getByRole('link', { name: 'app', exact: true })).toBeVisible();
});

test('fix buttons run CLI fixes, open GitHub for owner steps, guide hooks warnings and omit unfixable rows', async ({
  page,
}) => {
  const checksWithFixes = {
    checks: [
      { id: 'plugin', status: 'warn', text: 'cedarloom 0.40.0; 0.41.0 available' },
      {
        id: 'hooks:codex',
        status: 'fail',
        text: 'codex hooks: hooks false: trust the CedarLoom hooks in Codex: /hooks',
      },
      { id: 'ruleset:acme/docs', status: 'fail', text: 'acme/docs: no ruleset' },
      { id: 'disk', status: 'fail', text: 'free disk 12 GiB' },
    ],
  };
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/setup': () => [200, checksWithFixes],
      'POST /api/cli/update': () => [200, { output: 'updated cedarloom\n', restart: null }],
    },
    '/health',
  );
  const sent = postedPaths(page);
  const panel = page.getByRole('main');
  const problems = panel.getByRole('table').first();
  const advice = panel.getByRole('table').nth(1);
  await advice
    .getByRole('row', { name: /^CedarLoom plugin/ })
    .getByRole('button', { name: 'Update CedarLoom' })
    .click();
  await expect(advice.getByText('updated cedarloom')).toBeVisible();
  expect(sent).toEqual(['/api/cli/update']);
  const rulesetRow = problems.getByRole('row', { name: /^Protection of the default branch: acme\/docs/ });
  await expect(rulesetRow.getByRole('link', { name: 'Open rulesets' })).toHaveAttribute(
    'href',
    'https://github.com/acme/docs/settings/rules',
  );
  const hooksRow = problems.getByRole('row', { name: /^Hooks of the agent: codex/ });
  await hooksRow.getByRole('button', { name: 'How to fix' }).click();
  await expect(hooksRow.locator('pre')).toContainText('/hooks');
  const diskRow = problems.getByRole('row', { name: /^Free disk space/ });
  await expect(diskRow.getByRole('button')).toHaveCount(0);
  await expect(diskRow.getByRole('link')).toHaveCount(0);
  expect(sent).toHaveLength(1);
  await accessible(page);
});

test('the home factory map filters tasks, fades other repositories and opens task details from a square', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: homeTasks }] }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  await expect(factory).toContainText('6 tasks across 2 repositories');
  const square = factory.getByRole('button', { name: /acme\/app#20, In review/ });
  await square.focus();
  await expect(factory.locator('.factory-card')).toContainText('acme/app#20');
  await expect(factory.locator('.factory-card')).toContainText('Add the export');
  await expect(factory.locator('.factory-card')).toContainText('In review');
  // Focusing an acme/app square fades squares of other repositories (acme/site).
  await expect(factory.getByRole('button', { name: /acme\/site#7/ })).toHaveAttribute('data-dim', 'true');
  await factory.getByRole('button', { name: 'Working', exact: true }).click();
  await expect(factory.getByRole('button', { name: /acme\/app#14/ })).toHaveAttribute('data-dim', 'true');
  await factory.getByRole('button', { name: 'All', exact: true }).click();
  await factory.locator('.factory-chip', { hasText: 'site' }).click();
  await expect(factory.locator('.factory-card')).toContainText('Showing acme/site.');
  await accessibleInBoth(page);
});

test('the home view pauses in a hidden tab and asks again once it shows', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // The page is hidden while its session storage says so.
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', {
      get: () => (sessionStorage.getItem('hidden') === 'true' ? 'hidden' : 'visible'),
    });
  });
  // After the first, the overview a request gets names another worker cap while the page is hidden than once it shows.
  let hidden = false;
  let asked = false;
  const hide = (value: boolean) => {
    hidden = value;
    return page.evaluate((stored) => {
      sessionStorage.setItem('hidden', String(stored));
      // As a browser fires it: at the document, bubbling to the window, where TanStack Query listens.
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }, value);
  };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => {
        const first = !asked;
        asked = true;
        return [200, first ? overview : withCap(hidden ? 11 : 55)];
      },
    },
    '/',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('cap auto');
  await hide(true);
  await polled(page);
  await hide(false);
  await expect(panel).toContainText('1of 55');
});
