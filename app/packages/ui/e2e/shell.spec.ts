import { expect, type Page, type Route, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewLink,
  opened,
  viewWith,
  compared,
  machine,
  queue,
  usage,
  dashboards,
  overview,
  endedTask,
  accessibleInBoth,
  fitsEverywhere,
  stubOpen,
  boxOf,
  tasksView,
  usageAccount,
  usageAgent,
  start,
  polled,
  type Answers,
  type Reply,
  resources,
  postsOf,
  unmoved,
  recordedRead,
} from './fixtures.ts';
import { ANSWERS, KAIZEN } from './showcase-data.ts';
import { NOW } from './showcase-tasks.ts';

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

// The palette's groups, its search by > and by the letters of each word, a pick under Suggested and a shortcut hint.
const checkPalette = async (page: Page, bugHref: string): Promise<void> => {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const listBefore = await boxOf(palette.locator('.palette-list'));
  const list = palette.getByRole('listbox', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search views, actions, pull requests and settings' });
  await expect(search).toBeFocused();
  // Without a query each group shows its first four entries and a row for the rest.
  const viewGroup = list.getByRole('group', { name: 'View' });
  await expect(viewGroup.getByRole('option')).toHaveCount(5);
  await viewGroup.getByRole('option', { name: /Show all \(26\)/ }).click();
  await expect(viewGroup.getByRole('option')).toHaveCount(26);
  await search.fill('> bug');
  expect((await boxOf(palette.locator('.palette-list'))).height).toBe(listBefore.height);
  await expect(list.getByRole('option')).toHaveCount(1);
  await accessibleInBoth(page);
  await stubOpen(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-opened', bugHref);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  // The letters of each word in order find a view; the pick shows under Suggested next time.
  await search.fill('brd');
  await expect(list.getByRole('option').first()).toHaveAccessibleName(/^Board/);
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page).toHaveURL(new URL('/board', target.url).href);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  // What needs the owner comes first, then the recent picks.
  await expect(list.getByRole('group', { name: 'Suggested' }).getByRole('option')).toHaveText([
    /Inbox$/,
    /Inbox$/,
    /Inbox$/,
    /^Board/,
    /^Report a bug/,
  ]);
  await expect(list.getByRole('option', { name: /(Dark|Light) theme/ })).toHaveAttribute('aria-keyshortcuts', 't');
};

const DRAWER_LINKS = [
  'Home',
  'Inbox 2',
  'Board',
  'Pull requests',
  'Tasks',
  'Projects',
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
  // The printed link opened again: its token is spent, the cookie of the first opening holds.
  const again = await page.context().newPage();
  await again.goto(target.url);
  await viewLink(again, 'Bench').click();
  await expect(again.getByRole('main').getByRole('heading', { level: 1, name: 'Bench' })).toBeVisible();
});

test.describe('with a browser that prefers German', () => {
  test.use({ locale: 'de-DE' });

  test('the page and the refusal of the server speak German', async ({ page }) => {
    await page.goto(new URL('/', target.url).href);
    await expect(page.getByRole('alert')).toContainText('Keine gültige Sitzung.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await accessible(page);
  });
});

test('without the token the session is refused and no view renders', async ({ page }) => {
  await page.goto(new URL('/', target.url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('main').getByRole('table')).toHaveCount(0);
  await accessible(page);
});

test('a view whose script does not load shows an alert in the shell that takes the focus', async ({ page }) => {
  await viewWith(page, {});
  // Wait for the shell and its shared chunks to load before aborting the lazy settings chunk.
  await expect(viewLink(page, 'Settings')).toBeVisible();
  await page.route('**/assets/settings-*.js', (route) => route.abort());
  await viewLink(page, 'Settings').click();
  await expect(page.getByRole('main').getByRole('alert')).toBeFocused();
  await expect(viewLink(page, 'Settings')).toHaveAttribute('aria-current', 'page');
});

// The machine at 1440 px with a ticket that can start and one the watcher holds, on a view without a card of its own.
const freeView = async (page: Page, workMode = 'build', over: Answers = {}): Promise<void> => {
  // Within the poll limit of the last poll, so the watcher runs.
  await page.clock.install({ time: new Date('2026-11-19T06:00:00.000Z') });
  await page.setViewportSize({ width: 1440, height: 900 });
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
      ...over,
    },
    '/settings?tab=display',
  );
};

test('the numbers and the column move nothing as their reads arrive', async ({ page }) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const late = (path: string, body: unknown): Answers => ({
    [`GET /api/${path}`]: () => promise.then((): Reply => [200, body]),
  });
  await freeView(page, 'build', {
    ...late('accounts', limitedUsage),
    ...late('journal', { runs: [], findings: [] }),
    // A title of several lines, which the list scrolls instead of moving the usage below it.
    ...late('queue', { ...queue, starts: [...queue.starts, start(16, 'A long title '.repeat(20), 'queue')] }),
    ...late('resources', resources),
  });
  const column = page.getByRole('complementary', { name: 'Free now' });
  await expect(page.locator('.way[data-way="approvals"]')).toHaveText(/^Approvals –/);
  await expect(page.locator('.way[data-way="problems"]')).toHaveText(/^Problems \d/);
  await expect(page.locator('.way[data-way="steps"]')).toHaveText(/^Your steps –/);
  await unmoved(page, async () => {
    resolve();
    await expect(column.getByRole('meter', { name: /^codex/ })).toBeVisible();
    await expect(column.getByRole('listitem').filter({ hasText: 'A long title' })).toHaveCount(1);
    await expect(page.locator('.way[data-way="approvals"]')).toHaveText(/^Approvals 0/);
  });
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
      /^Questions 0/,
      /^Approvals 0, 0\scritical/,
      /^Your steps [1-9]/,
      /^Problems \d/,
    ]);
    await page.keyboard.press('s');
    const pane = page.getByRole('complementary', { name: /^Your steps: 1 of/ });
    await expect(pane).toBeVisible();
    await accessibleInBoth(page);
    await pane.getByRole('button', { name: 'Close' }).press('Enter');
    await expect(pane).toHaveCount(0);
  });

  test('no ticket starts now while every project only watches', async ({ page }) => {
    await freeView(page, 'watch');
    const ready = page.getByRole('listitem').filter({ hasText: 'Ready ticket' });
    await expect(ready).toContainText('New work off');
    await expect(ready).not.toContainText('Starts now');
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
  });
});

test('the sidebar footer stays pinned at short heights and exposes the footer links, version notes and privacy-safe bug reports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/cli/compat': () => [200, compatOk] }, '/');
  expect((await page.getByRole('heading', { name: 'Running now' }).boundingBox())?.y).toBeLessThan(900);
  const links = page.getByRole('navigation', { name: 'Links' });
  await expect(links.getByRole('link')).toHaveText(['GitHub', 'Support this project', "What's new", 'Report a bug']);
  await expect(links.getByRole('link', { name: 'GitHub', exact: true })).toBeVisible();
  await expect(links.getByRole('link', { name: 'Support this project' })).toHaveAttribute(
    'href',
    'https://cedarloom.github.io/sponsor',
  );
  await expect(links).toContainText('v0.15.0');
  await expect(links.getByRole('link', { name: "What's new" })).toHaveAttribute('href', /\/tag\/v0\.15\.0$/);
  const bugHref = (await links.getByRole('link', { name: 'Report a bug' }).getAttribute('href')) ?? '';
  const bugBody = new URL(bugHref).searchParams.get('environment') ?? '';
  expect(bugBody).toMatch(/- App: 0\.15\.0[\s\S]*- CedarLoom: 0\.15\.0[\s\S]*- OS:[\s\S]*- Watcher: watching/);
  expect(bugBody).not.toContain('acme');
  await checkPinnedSidebar(page, 901, 600);
  await checkPinnedSidebar(page, 1280, 500);
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(await listScrolls(page)).toBe(false);
  await accessibleInBoth(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await checkPalette(page, bugHref);
});

test('in tables numbers align right, an empty cell reads none and references link to GitHub', async ({ page }) => {
  const panel = await tasksView(page);
  const listed = panel.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'State' }) });
  await expect(listed.getByRole('columnheader', { name: 'Score' })).toHaveCSS('text-align', 'right');
  const running = listed.getByRole('row', { name: /acme\/app#18/ });
  await expect(running.getByRole('cell').nth(4)).toHaveCSS('text-align', 'right');
  await expect(running.getByRole('cell').nth(4)).toHaveCSS('font-variant-numeric', 'tabular-nums');
  await expect(running.getByRole('cell', { name: 'none', exact: true }).first()).toBeVisible();
  await accessibleInBoth(page);

  const fixes = {
    rows: [
      ...compared.rows,
      {
        agent: 'codex',
        key: 'version',
        suggested: '0.25.0',
        actual: '0.24.0',
        state: 'differs',
        fix: 'latest release not read: HTTP 403',
      },
    ],
  };
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/config': () => [200, fixes] }, '/settings?tab=config');
  await expect(
    page.getByRole('group', { name: 'features.monitor' }).getByRole('button', { name: /Set recommended/ }),
  ).toBeVisible();
  await page.getByRole('tablist', { name: 'Agents' }).getByRole('tab', { name: /codex/ }).click();
  const version = page.getByRole('group', { name: 'version' });
  await expect(version).toContainText('latest release not read: HTTP 403');
  await expect(version.getByRole('button', { name: 'Copy' })).toHaveCount(0);
  await accessibleInBoth(page);

  await opened(page, '/board?tab=queue', 'Board');
  await expect(page.getByRole('link', { name: '#14' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/14',
  );
  await expect(page.getByRole('link', { name: '#3', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/3',
  );
  await accessibleInBoth(page);

  await opened(page, '/inbox', 'Inbox');
  await expect(page.getByRole('link', { name: 'acme/site#12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/12',
  );
  await accessibleInBoth(page);
});

test('at phone width a top bar opens the views in a drawer, and the views read in the dark scheme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 740 });
  await viewWith(page, { ...machine, 'GET /api/queue': () => [200, queue] }, '/settings?tab=config');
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
  await drawer.getByRole('link', { name: 'Board' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(new URL('/board', target.url).href);
  await expect(page.getByRole('main')).toBeFocused();
  // A link in a table is a control too: at least 44 px tall on a phone.
  await page.goto(new URL('/board?tab=queue', target.url).href);
  const box = await page.getByRole('link', { name: '#14' }).boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
});

test('the pages group into Work, Automate, Improve and System, the main content takes the focus, and t switches the theme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await viewWith(page, dashboards, '/');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.getByRole('group', { name: 'Work' }).getByRole('link')).toHaveText([
    'Home',
    'Inbox 3',
    'Board',
    'Pull requests',
    'Tasks',
    'Projects',
  ]);
  await expect(nav.getByRole('group', { name: 'Automate' }).getByRole('link')).toHaveText(['Flows']);
  await expect(nav.getByRole('group', { name: 'Improve' }).getByRole('link')).toHaveText([
    'Kaizen',
    'Bench',
    'Metrics and usage',
  ]);
  await expect(nav.getByRole('group', { name: 'System' }).getByRole('link')).toHaveText(['Health', 'Settings']);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await viewLink(page, 'Board').click();
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto(new URL('/settings?tab=display', target.url).href);
  await page.getByRole('button', { name: 'Light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Dark theme' })).toBeVisible();
  await page.getByText('% left', { exact: true }).click();
  await page.reload();
  await expect(page.getByRole('radio', { name: '% left' })).toBeChecked();
  await accessible(page);
  await fitsEverywhere(page);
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
    ['/settings?tab=features', 'Settings', 'Features'],
    ['/settings?tab=guards&state=off', 'Settings', 'Guards'],
    ['/accounts', 'Settings', 'Accounts'],
    ['/plugins?tab=url', 'Settings', 'Plugins'],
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
  await expect(page).toHaveURL(new URL('/settings?tab=display', target.url).href);
  await expect(shown).toHaveText('Display');
  await expect(shown).toBeFocused();
});

test('an address without a page says so in the shell, and a load breaks no Content Security Policy', async ({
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
});

test('full chip: every view says that CedarLoom decides on its own, linking to the setting; none without it', async ({
  page,
}) => {
  let full = true;
  await viewWith(page, { 'GET /api/autonomy-full': () => [200, { full }] });
  const badge = page.getByRole('region', { name: 'Status' }).getByRole('link', { name: /^Decides on its own/ });
  await expect(badge).toBeVisible();
  await accessibleInBoth(page);
  await badge.click();
  await expect(page).toHaveURL(new URL('/settings?key=autonomy.level', target.url).href);
  await expect(badge).toBeVisible();
  full = false;
  await page.reload();
  await expect(page.getByRole('main').getByRole('tab', { selected: true })).toBeVisible();
  await expect(badge).toHaveCount(0);
});

test('a lost connection keeps the last list, says since when in the line under the title and sends no change', async ({
  page,
}) => {
  await viewWith(page, { ...machine, 'GET /api/queue': () => [200, queue] }, '/board?tab=queue');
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

// The board, read once before the connection went.
const cutBoard = async (page: Page): Promise<void> => {
  await viewWith(page, { ...machine, 'GET /api/queue': () => [200, queue] }, '/board?tab=queue');
  await expect(page.getByRole('link', { name: '#14' })).toBeVisible();
  await page.route('**/api/**', cut);
  await polled(page);
};

test('without a connection a page opened anew says so in the line under the title alone', async ({ page }) => {
  await cutBoard(page);
  const alerts = page.getByRole('alert');
  await expect(alerts).toHaveText(/^No connection since/);
  await viewLink(page, 'Health').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Health');
  await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
  await expect(alerts).toHaveText(/^No connection since/);
  await expect(page.getByText('The CedarLoom app does not answer')).toHaveCount(0);
});

test('the line under the title goes once the app answers again, and nothing moves', async ({ page }) => {
  await cutBoard(page);
  const note = page.getByRole('main').getByRole('alert');
  await expect(note).toBeVisible();
  await accessibleInBoth(page);
  await page.unroute('**/api/**', cut);
  await unmoved(page, async () => {
    await note.getByRole('button', { name: 'Connect again' }).press('Enter');
    await expect(note).toHaveCount(0);
  });
});

test('? lists the keys, and Settings switches the keys of one character off', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await viewWith(page, dashboards, '/settings?tab=display');
  const list = page.getByRole('dialog', { name: 'Keys' });
  const toggle = page.getByRole('switch', { name: 'Keys of a single character' });
  await expect(toggle).toBeChecked();
  await page.keyboard.press('?');
  await expect(list.locator('kbd')).toHaveCount(14);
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

test('unmoved names a control that was drawn anew in another place', async ({ page }) => {
  await viewWith(page, dashboards, '/settings?tab=display');
  await expect(page.getByRole('switch')).toBeVisible();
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
    'GET /api/autonomy-full': () => [200, { full: true }],
    'GET /api/watcher/runs': () => [
      200,
      { running: false, started: null, polled: null, began: null, beat: null, scopes: [], runs: [], findings: [] },
    ],
  });
  await expect(page.getByRole('button', { name: 'Free now' })).toBeVisible();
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
      '/board',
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
  await viewWith(page, machine, '/settings?tab=config');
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
