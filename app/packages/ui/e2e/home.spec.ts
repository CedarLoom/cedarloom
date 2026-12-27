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
  fitsEverywhere,
  homeTasks,
  polled,
  postedPaths,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The home view's counts, chart and checks of the tasks and setup above, at its clock.
const expectHomeFacts = async (panel: Locator): Promise<void> => {
  const facts = panel.locator('#overview-facts');
  await expect(facts).toContainText('1 merged in 24 hours');
  await expect(facts).toContainText('0 failed in 24 hours');
  await expect(facts).toContainText('$1.50 cost today');
  await expect(facts.getByRole('link', { name: '$4.50 cost in 7 days' })).toHaveAttribute('href', /^\/cost/);
  await expect(panel.getByRole('img', { name: /^Tasks per day; / })).toHaveCount(1);
  await expect(panel).toContainText('1 of 2 pass');
};

// The overview of a watcher with the worker cap `maxWorkers`.
const withCap = (maxWorkers: number) => ({ ...overview, health: { ...overview.health, maxWorkers } });

test('the home view starts with its counts, shows the watcher and keeps it while it asks again after a poll', async ({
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
  await expect(page.getByRole('link', { name: 'Inbox 4', exact: true })).toBeVisible();
  await expect(panel.locator('.problem-card')).toHaveCount(0);
  await expect(panel.locator('a[href^="/inbox"]')).toHaveCount(0);
  await expect(panel).toContainText('Worker capauto');
  await expect(panel).toContainText('Running since4 days ago');
  await expectHomeFacts(panel);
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
  await expect(panel).toContainText('Worker capauto');
  await expect(page.getByRole('status')).toHaveCount(0);
  again.resolve();
  await expect(panel).not.toContainText('Worker capauto');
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
  await expect(panel).not.toContainText('cedarloom todo --json');
  await page.getByRole('link', { name: /^Inbox/ }).click();
  await expect(page).toHaveURL(new URL('/inbox', target.url).href);
  await expect(panel).toContainText('cedarloom todo --json stopped with exit code 1');
});

test('the board matrix groups repositories by collapsible owner headers with GitHub links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards }, '/');
  await page.goto(new URL('/inbox?repo=acme/site&group=merge', target.url).href);
  await expect(
    page.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Ready to merge 1' }),
  ).toHaveAttribute('aria-current', 'page');
  await page.goto(new URL('/board', target.url).href);
  const table = page.getByRole('table', { name: 'Tasks by project and state' });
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

// A running job of acme/app's issue `number`, silent for `quiet` minutes at the clock below.
const running = (number: number, quiet: number) => ({
  ...overview.inProgress[0],
  numbers: [number],
  titles: [`Task ${String(number)}`],
  job: `build-acme-app-${String(number)}`,
  lastOutput: new Date(Date.parse('2026-11-19T06:10:00.000Z') - quiet * 60_000).toISOString(),
});

test('running agents open with the stuck one first, move no line later, and open beside the list', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 1280, height: 800 });
  const ten = Array.from({ length: 10 }, (_, index) => running(index + 1, index === 9 ? 47 : 2));
  let inProgress = ten;
  await viewWith(
    page,
    { ...machine, ...dashboards, 'GET /api/overview': () => [200, { ...overview, inProgress }] },
    '/',
  );
  const list = page.getByRole('region', { name: 'Running now' });
  const rows = list.locator('tbody tr');
  await expect(rows.first()).toContainText('Stuck, silent 47 min');
  await expect(rows.first()).toContainText('Task 10');
  await expect(rows.nth(9)).toBeInViewport({ ratio: 1 });
  // One job ends and another starts: the lines stay, and the new one waits until asked for.
  inProgress = [...ten.slice(1), running(11, 2)];
  await polled(page);
  await expect(rows.nth(1)).toContainText('Finished');
  await expect(rows).toHaveCount(10);
  await expect(list).not.toContainText('Task 11');
  await expect(page.getByText('1 finished and 1 started since you opened this list.')).toBeVisible();
  await page.getByRole('button', { name: 'Show them' }).click();
  await expect(list).toContainText('Task 11');
  await list.getByRole('button', { name: 'Stuck 1' }).click();
  await expect(rows).toHaveCount(1);
  const title = list.getByRole('button', { name: 'Task 10' });
  await title.press('Enter');
  const pane = page.getByRole('complementary', { name: 'Task' });
  await expect(pane).toContainText('No output for 47 minutes.');
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(title).toBeFocused();
  await list.getByRole('button', { name: 'All 10' }).click();
  await accessibleInBoth(page);
  await fitsEverywhere(page);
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
  await expect(panel).toContainText('Worker capauto');
  await hide(true);
  await polled(page);
  await hide(false);
  await expect(panel).toContainText('Worker cap55');
});
