import { expect, type Locator, test } from '@playwright/test';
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

// Each card is marked a problem; the failed check, the second, keeps its raw output behind Details.
const expectProblemCards = async (attention: Locator): Promise<void> => {
  await expect(attention.first().getByRole('img', { name: 'Problem' })).toBeVisible();
  await attention.nth(1).getByRole('button', { name: 'Details' }).click();
  await expect(attention.nth(1).locator('pre')).toHaveText('free disk 12 GiB, at or below the floor of 20 GiB');
};

const WATCHER_STOPPED_TEXT =
  'Watcher stoppedThe watcher is not running. Start it with cedarloom start.Start watcherMark seenNewDismissRestore';

// The overview of a watcher with process `pid`.
const withPid = (pid: number) => ({ ...overview, health: { ...overview.health, pid } });

test('the home view states what needs you, shows the watcher and keeps it while it asks again after a poll', async ({
  page,
}) => {
  // Twelve minutes after the last poll, two more than the threshold.
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  let asked = 0;
  const again = Promise.withResolvers<void>();
  const stopped = { ...overview, health: { ...overview.health, running: false, pid: null } };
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
  await expect(panel.getByRole('heading', { level: 2 }).first()).toHaveText('2 problems, 2 items wait for you.');
  const attention = panel.getByRole('list').first().getByRole('listitem');
  await expect(attention).toHaveText([
    // Each card's marks keep their slots, the hidden ones as well.
    "Watcher poll overdueThe watcher's last poll ended 12 minutes ago, and it gave no sign of life for more than the 10 minutes of app.stalePollMinutes.Poll nowMark seenNewDismissRestore",
    'Setup check failedThe check disk did not pass.DetailsMark seenNewDismissRestore',
  ]);
  await expect(panel.getByRole('link', { name: 'Ready to merge 1' })).toHaveAttribute('href', '/inbox?group=merge');
  await expect(panel.getByRole('link', { name: 'Pull requests needing you 1' })).toHaveAttribute('href', /owner$/);
  await expect(panel).toContainText('4242');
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
  await expectProblemCards(attention);
  // Without a poll it reads nothing again.
  await page.clock.runFor(61_000);
  expect(asked).toBe(1);
  await polled(page);
  await expect.poll(() => asked).toBe(2);
  // While the second answer is open, the first stays and no loader shows.
  await expect(panel).toContainText('4242');
  await expect(page.getByRole('status')).toHaveCount(0);
  again.resolve();
  await expect(panel).not.toContainText('4242');
  await expect(attention.first()).toHaveText(WATCHER_STOPPED_TEXT);
});

test('Home drawer, factory map and board matrix group repositories by collapsible owner headers with GitHub links', async ({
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
  await page.locator('.top-bell').click();
  const drawer = page.getByRole('dialog', { name: 'Inbox' });
  const drawerRepos = drawer.getByRole('navigation', { name: 'Repositories' });
  await expect(drawerRepos.getByRole('link', { name: 'acme on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme',
  );
  await expect(drawerRepos.getByRole('link', { name: 'docs 1' })).toHaveAttribute(
    'href',
    'https://github.com/acme/docs',
  );
  await drawerRepos.getByRole('button', { name: 'acme 2' }).click();
  await expect(drawerRepos.getByRole('link', { name: 'docs 1' })).toHaveCount(0);
  await drawerRepos.getByRole('button', { name: 'acme 2' }).click();
  await expect(drawerRepos.getByRole('link', { name: 'docs 1' })).toBeVisible();
  await page.keyboard.press('Escape');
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
  // After the first, the overview a request gets names another process while the page is hidden than once it shows.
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
        return [200, first ? overview : withPid(hidden ? 1111 : 5555)];
      },
    },
    '/',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('4242');
  await hide(true);
  await polled(page);
  await hide(false);
  await expect(panel).toContainText('5555');
});
