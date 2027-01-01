import { readFileSync } from 'node:fs';
import { expect, type Page, type Route, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewLink,
  opened,
  viewWith,
  machine,
  queue,
  usage,
  dashboards,
  overview,
  endedTask,
  accessibleInBoth,
  fitsEverywhere,
  boxOf,
  usageAccount,
  usageAgent,
  start,
  polled,
  type Answers,
  type Reply,
  resources,
  postsOf,
  recordedRead,
} from './fixtures.ts';
import { unmoved } from './unmoved.ts';
import { ANSWERS, KAIZEN } from './showcase-data.ts';
import { NOW } from './showcase-tasks.ts';
import { lateSettings, projectAnswers, settingsRead } from './view-fixtures.ts';

const cost = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/measures-cost.json', import.meta.url), 'utf8'),
) as unknown;

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Claude well under its lines, Codex at its 5-hour line.
const limitedUsage = {
  agents: [
    ...usage.agents,
    usageAgent('codex', [usageAccount('1', 97, 50, { fiveHour: { pct: 97, resetsAt: '2026-11-19T07:30:00.000Z' } })]),
  ],
  past: [],
};

const compatOk = { status: 'ok', version: '0.15.0', app: '0.15.0' };

const listScrolls = (page: Page): Promise<boolean> =>
  page.locator('.side-scroll').evaluate((el) => el.scrollHeight > el.clientHeight);

const checkPinnedSidebar = async (page: Page, width: number, height: number): Promise<void> => {
  await page.setViewportSize({ width, height });
  const brand = page.locator('.brand');
  const footer = page.locator('.side-footer');
  const brandBefore = await boxOf(brand);
  const footerBox = await boxOf(footer);
  const bugBox = await boxOf(footer.getByRole('link', { name: 'Report a bug' }));
  expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(height);
  expect(bugBox.y + bugBox.height).toBeLessThanOrEqual(height);
  expect(await listScrolls(page)).toBe(true);
  await viewLink(page, 'Settings').scrollIntoViewIfNeeded();
  const settingsBox = await boxOf(viewLink(page, 'Settings'));
  expect(settingsBox.y + settingsBox.height).toBeLessThanOrEqual(footerBox.y + 1);
  expect((await boxOf(brand)).y).toBe(brandBefore.y);
  expect((await boxOf(footer)).y).toBe(footerBox.y);
};

const DRAWER_LINKS = [
  'Home',
  'Inbox 2',
  'Projects',
  'Pull requests',
  'Tasks',
  'Tickets',
  'Flows',
  'Kaizen',
  'Bench',
  'Metrics and usage',
  'Health',
  'Settings',
  'GitHub',
  'Support this project',
  "What's new",
  'Report a bug',
];

test('the token in the fragment opens the session, leaves the address and each view renders', async ({ page }) => {
  // The printed link pasted into a tab that already shows the page without a session.
  await page.goto(new URL('/', target.url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('main').getByRole('table')).toHaveCount(0);
  await accessible(page);
  await page.goto(target.url);
  await expect(page).toHaveURL(new URL('/', target.url).href);
  await expect(viewLink(page, 'Home')).toHaveAttribute('aria-current', 'page');
  await viewLink(page, 'Tasks').click();
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Tasks' })).toBeVisible();
  await accessible(page);
  await opened(page, '/bench', 'Bench');
  await accessible(page);
  await opened(page, '/history', 'Tasks');
  // A view's link changes the URL, and Back returns to the view before it.
  await viewLink(page, 'Bench').click();
  await expect(page).toHaveURL(new URL('/bench', target.url).href);
  await page.goBack();
  await expect(page).toHaveURL(new URL('/history', target.url).href);
  await expect(viewLink(page, 'Tasks')).toHaveAttribute('aria-current', 'page');
  // A reload keeps the session, whose live stream the server accepts too.
  const stream = page.waitForResponse((response) => response.url().endsWith('/api/events'));
  await page.reload();
  expect((await stream).status()).toBe(200);
  await expect(viewLink(page, 'Tasks')).toHaveAttribute('aria-current', 'page');
  // The printed link opened again: its token is spent, the session of the first opening holds in a second tab.
  const again = await page.context().newPage();
  await again.goto(target.url);
  await viewLink(again, 'Bench').click();
  await expect(again.getByRole('main').getByRole('heading', { level: 1, name: 'Bench' })).toBeVisible();
  // The cookie alone opens nothing: the page asks for the link.
  await again.evaluate(() => localStorage.removeItem('cedarloom-session'));
  await again.goto(new URL('/', target.url).href);
  await expect(again.getByRole('alert')).toContainText('Open the link that cedarloom-app printed.');
});

// The machine at 1600 px with a ticket that can start and one the watcher holds, on a view without a card of its own.
const freeView = async (page: Page, workMode = 'active', over: Answers = {}): Promise<void> => {
  // Within the poll limit of the last poll, so the watcher runs.
  await page.clock.install({ time: new Date('2026-11-19T06:00:00.000Z') });
  await page.setViewportSize({ width: 1600, height: 900 });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/accounts': () => [200, limitedUsage],
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/app', workMode }], findings: [] }],
      'GET /api/setup': () => [200, { checks: [] }],
      // A ticket that can start, and one the watcher holds.
      'GET /api/queue': () => [
        200,
        {
          starts: [start(14, 'Ready ticket', 'label'), start(15, 'Held ticket', 'label', 'blocked by #14')],
          queue: [],
          unreached: [],
          findings: [],
        },
      ],
      'GET /api/settings': () => [200, settingsRead],
      ...over,
    },
    '/settings/computer',
  );
};

test('the numbers and the column move nothing as their reads arrive', async ({ page }) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const late = (path: string, body: unknown): Answers => ({
    [`GET /api/${path}`]: () => promise.then((): Reply => [200, body]),
  });
  await freeView(page, 'active', {
    ...late('accounts', limitedUsage),
    ...late('journal', { runs: [], findings: [] }),
    // A title of several lines, which the list scrolls instead of moving the usage below it.
    ...late('queue', { ...queue, starts: [...queue.starts, start(16, 'A long title '.repeat(20), 'queue')] }),
    ...late('resources', resources),
  });
  const column = page.getByRole('complementary', { name: 'Free now' });
  await expect(page.locator('.way[data-way="approvals"]')).toHaveText(/^Approvals –/);
  await expect(page.locator('.way[data-way="problems"]')).toHaveText(/^Problems\s*$/);
  await expect(page.locator('.way[data-way="steps"]')).toHaveText(/^Your steps –/);
  await unmoved(page, async () => {
    resolve();
    await expect(column.getByRole('meter', { name: /^codex/ })).toBeVisible();
    await expect(column.getByRole('listitem').filter({ hasText: 'A long title' })).toHaveCount(1);
    await expect(page.locator('.way[data-way="approvals"]')).toHaveText(/^Approvals\s*$/);
  });
  // The check itself: a control drawn anew in another place is named.
  const redraw = () =>
    page.evaluate(() => {
      const old = document.querySelector('h1');
      const anew = old?.cloneNode(true);
      if (!(anew instanceof HTMLElement)) return;
      anew.style.marginLeft = '20px';
      old?.replaceWith(anew);
    });
  await expect(unmoved(page, redraw)).rejects.toThrow(/H1 Settings/);
});

test("a stuck agent's card watches, stops and opens its task by keyboard", async ({ page }) => {
  // The running job put its last line out at 05:57, 43 minutes before.
  await page.clock.install({ time: new Date('2026-11-19T06:40:00.000Z') });
  const running = { ...endedTask('failed', '2026-11-19T05:40:00.000Z'), issue: 12, pr: null, outcome: null, end: null };
  // A second agent on the same task is at work, so Stop must name the stuck one.
  const atWork = overview.inProgress.map((job) => ({
    ...job,
    job: 'review-acme-app-12',
    lastOutput: '2026-11-19T06:39:00.000Z',
  }));
  const watched = {
    ...overview,
    health: { ...overview.health, polled: '2026-11-19T06:39:00.000Z' },
    inProgress: [...overview.inProgress, ...atWork],
  };
  const stops: unknown[] = [];
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => [200, watched],
      'GET /api/setup': () => [200, { checks: [] }],
      'GET /api/tasks': () => [200, { tasks: [running] }],
      'POST /api/watcher/stop': (request) => {
        stops.push(request.postDataJSON());
        return [200, { output: '' }];
      },
    },
    '/',
  );
  await expect(page.locator('.way[data-way="problems"]')).toHaveText(/^Problems 1/);
  await page.keyboard.press('p');
  const card = page.getByRole('complementary', { name: 'Problems: 1 of 1' }).locator('.problem-card');
  await expect(card.getByRole('link', { name: 'Watch' })).toHaveAttribute('href', /acme\/app\/issues\/12$/);
  await card.getByRole('button', { name: 'Stop the agent of acme/app#12' }).press('Enter');
  const ask = page.getByRole('complementary', { name: 'Stop this agent?' });
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Stop it' }).press('Enter');
  await expect(ask).toHaveCount(0);
  expect(stops).toEqual([{ task: 'acme/app#12', job: 'coordinator-acme-app-12' }]);
  await card.getByRole('link', { name: 'Details' }).press('Enter');
  await expect(page).toHaveURL(/\/tasks\//);
});

test.describe('in UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('every view counts what waits for you, and a key opens its first card', async ({ page }) => {
    await freeView(page);
    const ways = page.getByRole('group', { name: 'Waiting for you' });
    await expect(ways.getByRole('button')).toHaveText([
      /^Questions\s*$/,
      /^Approvals\s*$/,
      /^Your steps [1-9]/,
      /^Problems\s*$/,
    ]);
    await page.keyboard.press('s');
    const pane = page.getByRole('complementary', { name: /^Your steps: 1 of/ });
    await expect(pane).toBeVisible();
    await accessibleInBoth(page);
    await pane.getByRole('button', { name: 'Close' }).press('Enter');
    await expect(pane).toHaveCount(0);
  });

  test('the column at rest shows what is free and what could start, and a phone opens it by its button', async ({
    page,
  }) => {
    await freeView(page);
    const column = page.getByRole('complementary', { name: 'Free now' });
    await expect(column).toContainText(/Agents at once.*This computer, free.*Could start next.*Usage spent/);
    await expect(column.getByRole('listitem').filter({ hasText: 'Ready ticket' })).toContainText('Starts now');
    await expect(column.getByRole('listitem').filter({ hasText: 'Held ticket' })).not.toContainText('Starts now');
    // Codex by its 5-hour window, which has less left than its 7-day one.
    await expect(column.getByRole('meter', { name: 'codex account 1: 5-hour window' })).toHaveAttribute(
      'aria-valuenow',
      '97',
    );
    await accessibleInBoth(page);
    await fitsEverywhere(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(column).toHaveCount(0);
    await page.getByRole('button', { name: 'Free now' }).press('Enter');
    await expect(column).toContainText('Could start next');
    await accessibleInBoth(page);
    // Left open, the pane would step back in the history as the window widens, which aborts the next page load.
    await column.getByRole('button', { name: 'Close' }).press('Enter');
    await expect(column).toHaveCount(0);
    // While every project is off, no ticket starts now.
    await freeView(page, 'off');
    const ready = column.getByRole('listitem').filter({ hasText: 'Ready ticket' });
    await expect(ready).toContainText('Not set to Active');
    await expect(ready).not.toContainText('Starts now');
  });
});

test('Free now stands beside the page from 1600 px, and no page but Flows is wider than 100rem', async ({ page }) => {
  await page.setViewportSize({ width: 1599, height: 900 });
  await viewWith(page, { ...machine, ...dashboards }, '/');
  const column = page.getByRole('complementary', { name: 'Free now' });
  await expect(page.getByRole('button', { name: 'Free now' })).toBeVisible();
  await expect(column).toHaveCount(0);
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(column).toBeVisible();
  await expect(page.getByRole('button', { name: 'Free now' })).toHaveCount(0);
  await page.setViewportSize({ width: 3440, height: 1440 });
  const main = page.getByRole('main');
  await expect.poll(async () => (await boxOf(main)).width).toBe(1600);
  await viewLink(page, 'Flows').click();
  await expect.poll(async () => (await boxOf(main)).width).toBeGreaterThan(1600);
});

test('the sidebar footer stays pinned at short heights', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/cli/compat': () => [200, compatOk] }, '/');
  await checkPinnedSidebar(page, 901, 600);
  await checkPinnedSidebar(page, 1280, 500);
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(await listScrolls(page)).toBe(false);
  await accessibleInBoth(page);
});

test('at phone width a top bar opens the views in a drawer, and the views read in the dark scheme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 740 });
  await viewWith(
    page,
    { ...machine, 'GET /api/settings': () => [200, settingsRead], 'GET /api/queue': () => [200, queue] },
    '/settings/sessions',
  );
  await expect(page.getByRole('group', { name: 'features.monitor' })).toBeVisible();
  // One band: the views and the filter wait in the drawer.
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Filter' })).toHaveCount(0);
  await accessible(page);
  const menu = page.getByRole('button', { name: 'Open the views' });
  expect((await menu.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await menu.click();
  const drawer = page.getByRole('dialog', { name: 'CedarLoom' });
  await expect(drawer.getByRole('link')).toHaveText(DRAWER_LINKS);
  await expect(drawer.getByRole('group', { name: 'Filter' })).toBeVisible();
  await accessible(page);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await drawer.getByRole('link', { name: 'Tickets' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(new URL('/tickets', target.url).href);
  await expect(page.getByRole('main')).toBeFocused();
  // A link in a table is a control too: at least 44 px tall on a phone.
  const box = await page.getByRole('link', { name: '#14' }).boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
});

test('the main content takes the focus, t switches the theme and Display keeps its choices', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await viewWith(page, { ...dashboards, 'GET /api/settings': () => [200, settingsRead] }, '/');
  // A Tab pressed before the shell renders reaches nothing.
  await expect(viewLink(page, 'Projects')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await viewLink(page, 'Projects').click();
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto(new URL('/settings/computer', target.url).href);
  await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue('dark');
  await page.keyboard.press('t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByText('% left', { exact: true }).click();
  await page.reload();
  await expect(page.getByRole('radio', { name: '% left' })).toBeChecked();
  await accessible(page);
  await fitsEverywhere(page);
});

// Each entry of the list with the scheme it shows in on a light system, and the data-cl-theme it sets.
for (const [name, scheme, named] of [
  ['Light', 'light', null],
  ['Dark', 'dark', null],
  ['Midnight', 'dark', 'midnight'],
  ['Paper', 'light', 'paper'],
  ['High contrast', 'dark', 'contrast'],
] as const) {
  test(`the theme ${name} is picked, survives a reload and passes axe on Home, a project and a chart`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    const answers = {
      ...dashboards,
      ...projectAnswers,
      'GET /api/cost': (): Reply => [200, cost],
      'GET /api/settings': (): Reply => [200, settingsRead],
    };
    await viewWith(page, answers, '/settings/computer');
    const html = page.locator('html');
    const list = page.getByRole('combobox', { name: 'Theme' });
    const shows = async (): Promise<void> => {
      await expect(html).toHaveAttribute('data-theme', scheme);
      if (named === null) await expect(html).not.toHaveAttribute('data-cl-theme');
      else await expect(html).toHaveAttribute('data-cl-theme', named);
      await expect(html).toHaveCSS('color-scheme', scheme);
    };
    await expect(list).toHaveValue('auto');
    await unmoved(page, async () => {
      await list.selectOption({ label: name });
      await shows();
    });
    await page.reload();
    await expect(list.locator('option:checked')).toHaveText(name);
    await shows();
    for (const path of ['/', '/projects/acme/app', '/cost']) {
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await page.goto(new URL(path, target.url).href);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await shows();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await accessible(page);
    }
    await expect(page.getByRole('img', { name: 'Median cost per merged pull request and week' })).toBeVisible();
  });
}

test('the button and the key t go to the theme used last on the other side', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await viewWith(page, { ...dashboards, 'GET /api/settings': () => [200, settingsRead] }, '/settings/computer');
  const html = page.locator('html');
  const list = page.getByRole('combobox', { name: 'Theme' });
  await list.selectOption('paper');
  await list.selectOption('midnight');
  await list.blur();
  await page.keyboard.press('t');
  await expect(list).toHaveValue('paper');
  await expect(html).toHaveAttribute('data-cl-theme', 'paper');
  await page.getByRole('region', { name: 'Status' }).getByRole('button', { name: 'Dark theme' }).click();
  await expect(list).toHaveValue('midnight');
  // As the system follows the computer between Light and Dark, whatever was used last.
  await list.selectOption('auto');
  await expect(html).not.toHaveAttribute('data-cl-theme');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).not.toHaveAttribute('data-cl-theme');
});

test('each address of a view that is a tab opens it on its page, and a pick keeps the focus on the tabs', async ({
  page,
}) => {
  await viewWith(page, { ...machine, ...dashboards }, '/');
  const shown = page.getByRole('main').getByRole('tablist').first().getByRole('tab', { selected: true });
  for (const [path, view, tab] of [
    ['/tasks', 'Tasks', 'Tasks'],
    ['/history', 'Tasks', 'History'],
    ['/flows', 'Flows', 'Flows'],
    ['/triggers', 'Flows', 'Triggers'],
    ['/metrics', 'Metrics and usage', 'Metrics'],
    ['/cost', 'Metrics and usage', 'Cost'],
    ['/cost?tab=usage', 'Metrics and usage', 'Usage report'],
    ['/cost?tab=groups', 'Metrics and usage', 'Cost by group'],
    ['/settings', 'Settings', 'All settings'],
    ['/accounts', 'Settings', 'Accounts'],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one page visits the addresses in turn
    await page.goto(new URL(path, target.url).href);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(shown).toHaveText(tab);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(viewLink(page, view)).toHaveAttribute('aria-current', 'page');
    // The browser tab names what is open, a page's first tab by its page.
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(page).toHaveTitle(`${tab === 'Metrics' || tab === 'All settings' ? view : tab} · CedarLoom`);
  }
  await shown.press('ArrowRight');
  await expect(page).toHaveURL(new URL('/settings', target.url).href);
  await expect(shown).toHaveText('All settings');
  await expect(shown).toBeFocused();
});

test('an address without a page and a view whose script does not load say so in the shell, within the CSP', async ({
  page,
}) => {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (message.text().toLowerCase().includes('security policy')) refused.push(message.text());
  });
  await viewWith(page, { ...machine, ...dashboards }, '/nowhere');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page).toHaveTitle('Page not found · CedarLoom');
  await accessible(page);
  await main.getByRole('link', { name: 'Go to Home' }).click();
  await expect(page).toHaveTitle('Home · CedarLoom');
  expect(refused).toEqual([]);
  // A failed script shows an alert that takes the focus.
  await page.route('**/assets/settings-*.js', (route) => route.abort());
  await viewLink(page, 'Settings').click();
  await expect(main.getByRole('alert')).toBeFocused();
  await expect(viewLink(page, 'Settings')).toHaveAttribute('aria-current', 'page');
});

test('a lost connection keeps the last list, says since when in the line under the title and sends no change', async ({
  page,
}) => {
  await viewWith(page, { ...machine, 'GET /api/queue': () => [200, queue] }, '/tickets');
  const link = page.getByRole('link', { name: '#14' });
  await expect(link).toBeVisible();
  const status = page.getByRole('contentinfo');
  await expect(status).toContainText('Everything is sent');
  await expect(status.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await page.route('**/api/**', (route) => route.abort());
  const note = page.getByRole('main').getByRole('alert');
  await unmoved(page, async () => {
    await polled(page);
    await expect(note).toContainText('No connection since');
  });
  await expect(link).toBeVisible();
  await expect(status).toContainText('Nothing can be sent');
  // The label cuts its words, not the button around it.
  const again = note.getByRole('button', { name: 'Connect again' }).getByText('Connect again');
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await again.evaluate((label) => label.scrollWidth - label.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  // The app answers again, but the page still shows the old list: a move on it is not sent.
  const sent = postsOf(page);
  const first = page.getByRole('button', { name: 'Put first: acme/app#15' });
  await expect(first).toBeDisabled();
  await first.press('Enter');
  expect(sent).toEqual([]);
  await fitsEverywhere(page);
});

const cut = (route: Route) => route.abort();

// The start order, read once before the connection went.
const cutStartOrder = async (page: Page): Promise<void> => {
  await viewWith(page, { ...machine, 'GET /api/queue': () => [200, queue] }, '/tickets');
  await expect(page.getByRole('link', { name: '#14' })).toBeVisible();
  await page.route('**/api/**', cut);
  await polled(page);
};

test('without a connection every page says so in the line under the title alone, until the app answers again', async ({
  page,
}) => {
  await cutStartOrder(page);
  const note = page.getByRole('main').getByRole('alert');
  await expect(note).toBeVisible();
  await accessibleInBoth(page);
  await page.unroute('**/api/**', cut);
  await unmoved(page, async () => {
    await note.getByRole('button', { name: 'Connect again' }).press('Enter');
    await expect(note).toHaveCount(0);
  });
  // Cut again, a page not read before.
  await page.route('**/api/**', cut);
  await polled(page);
  const alerts = page.getByRole('alert');
  await expect(alerts).toHaveText(/^No connection since/);
  await viewLink(page, 'Health').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Health');
  await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
  await expect(alerts).toHaveText(/^No connection since/);
  await expect(page.getByText('The CedarLoom app does not answer')).toHaveCount(0);
});

test('? lists the keys, and Settings switches the keys of one character off', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await viewWith(page, { ...dashboards, 'GET /api/settings': () => [200, settingsRead] }, '/settings/computer');
  const list = page.getByRole('dialog', { name: 'Keys' });
  const toggle = page.getByRole('switch', { name: 'Keys of a single character' });
  await expect(toggle).toBeChecked();
  await page.keyboard.press('?');
  await expect(list).toBeVisible();
  await accessibleInBoth(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await toggle.press('Space');
  await expect(toggle).not.toBeChecked();
  await toggle.blur();
  await page.keyboard.press('?');
  await page.keyboard.press('t');
  await expect(list).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // The list stays reachable by its button.
  await page.getByRole('contentinfo').getByRole('button', { name: 'Keys' }).press('Enter');
  await expect(list).toBeVisible();
});

test("the bar's entries have no border at rest, and its theme button keeps the choice on a phone too", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await viewWith(page, { ...machine, ...dashboards }, '/');
  const bar = page.getByRole('region', { name: 'Status' });
  const problems = bar.getByRole('button', { name: /^Problems/ });
  await expect(problems).toBeVisible();
  const bordered = await bar
    .locator('a, button')
    .evaluateAll((all) =>
      all.filter((one) => getComputedStyle(one).borderTopWidth !== '0px').map((one) => one.textContent),
    );
  expect(bordered).toEqual([]);
  await bar.getByRole('button', { name: 'Dark theme' }).press('Enter');
  await expect(bar.getByRole('button', { name: 'Light theme' })).toHaveCSS('outline-style', 'solid');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(bar.getByRole('button', { name: 'Light theme' })).toBeVisible();
});

/** What is drawn past the edges of the top bar's box, by its text. */
const outsideTopBar = (page: Page): Promise<string[]> =>
  page.locator('.top-bar').evaluate((bar) => {
    const box = bar.getBoundingClientRect();
    return [...bar.querySelectorAll('*')].flatMap((one) => {
      const { top, bottom, left, right, width, height } = one.getBoundingClientRect();
      // What only a screen reader reads is a box of one pixel.
      const out = top < box.top || bottom > box.bottom || left < box.left || right > box.right;
      return width > 1 && height > 1 && out ? [`${one.tagName} ${one.textContent}`] : [];
    });
  });

/** The layout shift of the page since its load, which Chromium alone records. */
const layoutShift = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      new Promise<number>((done) => {
        new PerformanceObserver((list) => {
          done(list.getEntries().reduce((sum, entry) => sum + Number(Reflect.get(entry, 'value')), 0));
        }).observe({ type: 'layout-shift', buffered: true });
        // A page without any shift calls no observer.
        setTimeout(() => done(0), 100);
      }),
  );

test('nothing leaves the box of the top bar, from a small phone to 768 px', async ({ page }) => {
  // The watcher's Start button and the full autonomy chip make the bar its widest.
  await viewWith(page, {
    ...machine,
    ...dashboards,
    'GET /api/thresholds': () => [
      200,
      { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5, stuckMinutes: 30, full: true },
    ],
    'GET /api/watcher/runs': () => [
      200,
      { running: false, started: null, polled: null, began: null, beat: null, scopes: [], runs: [], findings: [] },
    ],
  });
  await expect(page.getByRole('button', { name: 'Free now' })).toBeVisible();
  // Full autonomy shows on the bar, linking to its setting.
  await expect(
    page.getByRole('region', { name: 'Status' }).getByRole('link', { name: /^Decides on its own/ }),
  ).toHaveAttribute('href', '/settings/auto?key=autonomy.level');
  await accessibleInBoth(page);
  for (const width of [320, 390, 500, 640, 768]) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the widths in turn
    await page.setViewportSize({ width, height: 844 });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect.poll(() => outsideTopBar(page), `at ${String(width)} px`).toEqual([]);
  }
});

// Between 50 and 450 ms, the same for a request in every run, so the reads arrive in one order.
const delayOf = (asked: string): number =>
  50 + (Buffer.from(asked).reduce((sum, byte) => (sum * 31 + byte) % 100_003, 7) % 401);

const late = (asked: string, json: unknown) => async (): Promise<Reply> => {
  await new Promise((done) => setTimeout(done, delayOf(asked)));
  return [200, json];
};

// The showcase data, so each page has something to show.
const arriving: Answers = Object.fromEntries(
  Object.entries({
    ...ANSWERS,
    ...KAIZEN,
    'GET /api/pulls': { ...Object(recordedRead('pr-list.json')), findings: [] },
    'GET /api/pulls/rows': { pullRequests: [], findings: [] },
    'GET /api/triage': recordedRead('triage-last.json'),
    'GET /api/resources/past': {
      ...Object(recordedRead('resources.json')),
      ...Object(recordedRead('resources-past.json')),
    },
  }).map(([asked, json]) => [asked, late(asked, json)]),
);

test('pages whose answers arrive late shift less than 0.02', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium alone records layout shifts.');
  test.slow();
  await page.clock.setFixedTime(NOW);
  const shifts: Record<string, number> = {};
  for (const width of [390, 1280]) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the widths in turn
    await page.setViewportSize({ width, height: 844 });
    for (const path of [
      '/',
      '/inbox',
      '/projects',
      '/pulls',
      '/tasks',
      '/kaizen',
      '/kaizen?tab=triage',
      '/health',
      '/health?tab=resources',
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      await viewWith(page, arriving, path);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.waitForLoadState('networkidle');
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(page.getByRole('status').and(page.locator(':not(.result-line)'))).toHaveCount(0);
      // oxlint-disable-next-line no-await-in-loop -- as above
      shifts[`${path} at ${String(width)} px`] = await layoutShift(page);
    }
  }
  expect(Object.entries(shifts).filter(([, shift]) => shift >= 0.02)).toEqual([]);
});

test('Escape closes "Not sent yet", opened by a click or by a key', async ({ page }) => {
  await viewWith(page, { ...machine, 'GET /api/settings': () => [200, settingsRead] }, '/settings/sessions');
  const words = page.locator('.status-line .sent');
  const pane = page.getByRole('complementary', { name: 'Not sent yet' });
  const closes = async (): Promise<void> => {
    await expect(pane).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pane).toHaveCount(0);
    await expect(words).toBeFocused();
  };
  await words.click();
  await closes();
  await words.press('Enter');
  await closes();
});

test('at 390 px with large text the counts stand two by two, clear of the title, and the menu works by keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await viewWith(page, { ...machine, ...dashboards }, '/');
  const ways = page.getByRole('group', { name: 'Waiting for you' }).getByRole('button');
  await expect(ways).toHaveCount(4);
  // Through the CSSOM, which the CSP allows, unlike a style element.
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const boxes = await Promise.all([...(await ways.all()), page.getByRole('heading', { level: 1 })].map(boxOf));
  for (const [at, one] of boxes.entries()) {
    for (const other of boxes.slice(at + 1)) {
      const apart =
        one.x + one.width <= other.x ||
        other.x + other.width <= one.x ||
        one.y + one.height <= other.y ||
        other.y + other.height <= one.y;
      expect(apart, JSON.stringify([one, other])).toBe(true);
    }
  }
  expect(new Set(boxes.slice(0, 4).map(({ x }) => Math.round(x))).size).toBe(2);
  expect(new Set(boxes.slice(0, 4).map(({ y }) => Math.round(y))).size).toBe(2);
  // Nothing of a count spills out of its button, over a neighbor.
  expect(await ways.evaluateAll((all) => all.filter((way) => way.scrollHeight > way.clientHeight).length)).toBe(0);
  const menu = page.getByRole('region', { name: 'Status' }).getByRole('button', { name: 'Open the views' });
  await menu.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'CedarLoom' });
  await expect(drawer.getByRole('link', { name: 'Projects' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
});

// Leaves a settings field while it saves, for Projects at `width`; `end` ends the save, so that page says it.
const savedOnAnotherPage = async (page: Page, width: number): Promise<{ end: () => void; sent: unknown[] }> => {
  const left = Promise.withResolvers<void>();
  const { answers, sent } = lateSettings(() => left.promise);
  await viewWith(page, { ...machine, ...dashboards, ...answers }, '/settings/sessions');
  const input = page.getByLabel('daysKept', { exact: true }).last();
  await input.fill('30');
  await page.locator('.side a[href="/projects"]').click();
  await expect(input).toHaveCount(0);
  // So low that a message lies where the page's content ends.
  await page.setViewportSize({ width, height: 360 });
  await expect(page.locator('.side')).toHaveCount(0);
  return { end: left.resolve, sent };
};

// The message of that save on a phone, found by its place, as its words are the catalog's.
const messageOnPhone = async (page: Page, width: number): Promise<void> => {
  const { end, sent } = await savedOnAnotherPage(page, width);
  const used = page.getByRole('main').getByRole('link', { name: 'site', exact: true });
  // The page's last read is there, so the link stands where it stays.
  await expect(page.getByRole('main')).toContainText('cedarloom overview --json');
  await used.focus();
  // So low that the link stands where the message comes, just above the status line: it is too near the top to scroll there.
  const place = await boxOf(used);
  await page.setViewportSize({ width, height: Math.ceil(place.y + place.height + 60) });
  expect(await page.locator('.page-note').evaluate((note) => note.getBoundingClientRect().height)).toBe(0);
  const said = page.locator('.page-said').getByRole('status');
  await unmoved(page, async () => {
    end();
    await expect(said).toBeVisible();
  });
  const [message, link] = [await boxOf(page.locator('.page-box')), await boxOf(used)];
  expect(message.y + message.height).toBeLessThanOrEqual(link.y);
  const words = await said.innerText();
  const close = page.locator('.page-close');
  await close.press('Enter');
  await expect(close).toBeHidden();
  await expect(used).toBeFocused();
  await page.locator('.status-line .undo-slot button').press('Enter');
  // A new message shows again, here with its question, whose second button makes the change.
  await page.locator('.setting-question-buttons button').last().press('Enter');
  await expect(said).not.toHaveText(words);
  await expect(close).toBeVisible();
  expect(sent).toEqual([30, null]);
};

for (const { locale, width } of [
  { locale: 'en-US', width: 390 },
  { locale: 'de-DE', width: 320 },
]) {
  test.describe(`on a phone in ${locale}`, () => {
    test.use({ locale });

    test('no line stands empty, and a message lies clear over the page, closes by keyboard and undoes', async ({
      page,
    }) => {
      await messageOnPhone(page, width);
    });
  });
}
