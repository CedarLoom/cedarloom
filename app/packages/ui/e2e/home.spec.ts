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
  fitsEverywhere,
  endedTask,
  boxOf,
  polled,
  postedPaths,
} from './fixtures.ts';
import { linked } from './page-fixtures.ts';
import { unmoved } from './unmoved.ts';

// The tasks of the home view: merged an hour before its clock, failed two and nine days before.
const homeTasks = [
  endedTask('merged', '2026-11-19T05:10:00.000Z'),
  endedTask('failed', '2026-11-17T06:00:00.000Z'),
  endedTask('failed', '2026-11-10T06:00:00.000Z'),
];

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The home view's counts of the tasks and setup above, at its clock.
const expectHomeFacts = async (panel: Locator): Promise<void> => {
  const facts = panel.locator('#overview-facts');
  await expect(facts).toContainText('1 merged in 24 hours');
  await expect(facts).toContainText('0 failed in 24 hours');
  await expect(facts).toContainText('$1.50 cost today');
  await expect(facts.getByRole('link', { name: '$4.50 cost in 7 days' })).toHaveAttribute('href', '/cost?tab=groups');
};

// The overview of a watcher whose running job has the title `title`.
const titled = (title: string) => ({ ...overview, inProgress: [{ ...overview.inProgress[0], titles: [title] }] });

test('the home view starts with its counts, ends after Finished and keeps both while it asks again after a poll', async ({
  page,
}) => {
  // Twelve minutes after the last poll, two more than the threshold.
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  let asked = 0;
  const again = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': async () => [
        200,
        asked++ === 0 ? endedOverview : await again.promise.then(() => titled('Renewed title')),
      ],
      'GET /api/tasks': () => [200, { tasks: homeTasks }],
    },
    '/',
  );
  const panel = page.getByRole('main');
  // The failed check and the overdue poll are the Inbox's, as are the groups of what waits.
  await expect(page.getByRole('link', { name: 'Inbox 4', exact: true })).toBeVisible();
  await expect(panel.locator('.problem-card')).toHaveCount(0);
  await expect(panel.locator('a[href^="/inbox"]')).toHaveCount(0);
  await expectHomeFacts(panel);
  await expect(panel.getByRole('listitem').filter({ hasText: 'cedarloom overview --json' })).toHaveCount(1);
  // Finished is the last part, before the findings of the reads: the overview's pull requests, held and next starts and
  // health stay away.
  await expect(panel.getByRole('heading', { level: 2 }).nth(-2)).toHaveText('Finished');
  await expect(panel.getByRole('heading', { level: 2 }).last()).toHaveText('Findings');
  await expect(panel).not.toContainText('not picked: blocked by acme/app#12');
  await accessibleInBoth(page);
  await polled(page);
  await expect.poll(() => asked).toBe(2);
  // While the second answer is open, the first stays and no loader shows.
  await expect(panel).toContainText('Add the export');
  await expect(page.getByRole('status')).toHaveCount(0);
  again.resolve();
  await expect(panel).toContainText('Renewed title');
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
      { id: 'node', status: 'fail', text: 'Node.js 20' },
    ],
  };
  await viewWith(
    page,
    {
      ...dashboards,
      ...linked,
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
  await expect(diskRow.getByRole('button')).toHaveText(['Clean up']);
  await expect(problems.getByRole('row', { name: /^Node\.js/ }).locator('button, a')).toHaveCount(0);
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
  // On a laptop the list has no room for agent and model.
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(list.getByRole('columnheader', { name: 'Tokens' })).toBeVisible();
  await expect(list.getByRole('columnheader', { name: /^(Agent|Model)$/ })).toHaveCount(0);
  // On a phone a running agent is short and leads with its title.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows).toHaveCount(10);
  const first = rows.first();
  expect((await boxOf(first)).height).toBeLessThanOrEqual(180);
  const [name, badge] = [await boxOf(first.locator('td[data-name]')), await boxOf(first.locator('td').first())];
  expect(name.y + name.height).toBeLessThanOrEqual(badge.y);
});

const factoryOf = (page: Page) => page.getByRole('region', { name: 'Factory' });
const squaresOf = (page: Page) => factoryOf(page).getByRole('group', { name: 'Factory tasks' }).getByRole('button');
// Each square's box under its task, as the squares' order in the page is that of their places.
const boxesOf = async (squares: Locator) =>
  Object.fromEntries(
    await Promise.all(
      (await squares.all()).map(
        async (square) =>
          [/[\w-]+\/[\w-]+#\d+/.exec((await square.textContent()) ?? '')?.[0], await boxOf(square)] as const,
      ),
    ),
  );

// Home at its clock with the map's overview, where the first job waits for the owner once `waits` says so.
const viewMap = async (page: Page, waits: () => boolean = () => false) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => {
        const [first, ...rest] = overview.inProgress;
        return [200, waits() ? { ...overview, inProgress: [{ ...first, status: 'needs-you' }, ...rest] } : overview];
      },
    },
    '/',
  );
};

test('the factory map stands first with one square per task in its state', async ({ page }) => {
  await viewMap(page);
  const map = factoryOf(page);
  const squares = squaresOf(page);
  // Ready, working, in review and merged, each in its own mark.
  await expect(squares).toHaveText([
    /acme\/app#14, Ready/,
    /acme\/app#15, Ready/,
    /acme\/app#12, Working/,
    /acme\/app#13, Working/,
    /acme\/app#20, In review/,
    /acme\/site#7, Merged/,
  ]);
  expect(
    await squares
      .locator('.factory-square')
      .evaluateAll((marks) => marks.map((mark) => mark.getAttribute('data-state'))),
  ).toEqual(['queued', 'queued', 'working', 'working', 'review', 'shipped']);
  expect((await boxOf(map)).y).toBeLessThan((await boxOf(page.locator('#overview-facts'))).y);
  await accessibleInBoth(page);
});

test('nothing moves on hover, a filter of the factory map or a new state', async ({ page }) => {
  let waits = false;
  await viewMap(page, () => waits);
  const map = factoryOf(page);
  const squares = squaresOf(page);
  await expect(squares).toHaveCount(6);
  const places = await boxesOf(squares);
  const review = squares.filter({ hasText: 'acme/app#20' });
  await unmoved(page, async () => {
    await review.hover();
    await expect(map.getByRole('link', { name: 'GitHub', exact: true })).toBeVisible();
  });
  await expect(squares.filter({ hasText: 'acme/site#7' })).toHaveAttribute('data-dim', 'true');
  await unmoved(page, async () => {
    await map.getByRole('button', { name: 'Stuck', exact: true }).click();
    await expect(review).toHaveAttribute('data-dim', 'true');
  });
  await map.getByRole('button', { name: 'All', exact: true }).click();
  await unmoved(page, async () => {
    waits = true;
    await polled(page);
    await expect(squares.filter({ hasText: 'Needs you' })).toHaveCount(2);
  });
  expect(await boxesOf(squares)).toEqual(places);
});

test('the factory map works by keyboard and on a phone with 300 tasks', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 390, height: 844 });
  const [group] = overview.ready;
  const issues = Array.from({ length: 300 }, (_, index) => ({ ...group?.issues[0], number: index + 1 }));
  const many = { ...overview, inProgress: [], pullRequests: [], merged: [], ready: [{ ...group, issues }] };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => [200, many],
      'GET /api/tasks': () => [200, { tasks: [{ ...homeTasks[0], issue: 2 }] }],
    },
    '/',
  );
  const squares = squaresOf(page);
  await expect(squares).toHaveCount(300);
  // Closer squares without letters, so what follows stays near.
  await expect(squares.first().locator('.factory-code')).toBeHidden();
  expect((await boxOf(factoryOf(page).getByRole('group', { name: 'Factory tasks' }))).height).toBeLessThan(700);
  await squares.first().focus();
  await page.keyboard.press('Tab');
  await expect(squares.nth(1)).toBeFocused();
  await expect(factoryOf(page).getByTitle('acme/app#2', { exact: true })).toBeVisible();
  await accessible(page);
  await fitsEverywhere(page);
  await squares.nth(1).press('Enter');
  await expect(page).toHaveURL(/\/tasks\//);
});

test('the home view pauses in a hidden tab and asks again once it shows', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // The page is hidden while its session storage says so.
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', {
      get: () => (sessionStorage.getItem('hidden') === 'true' ? 'hidden' : 'visible'),
    });
  });
  // After the first, the overview a request gets names another title while the page is hidden than once it shows.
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
        return [200, first ? overview : titled(hidden ? 'Read while hidden' : 'Read once shown')];
      },
    },
    '/',
  );
  const panel = page.getByRole('main');
  await expect(panel).toContainText('Add the export');
  await hide(true);
  await polled(page);
  await hide(false);
  await expect(panel).toContainText('Read once shown');
});
