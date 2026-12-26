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
  resources,
  accessibleInBoth,
  fitsEverywhere,
  inBothSchemes,
  stubOpen,
  boxOf,
  tasksView,
  usageAccount,
  usageAgent,
  polled,
  postsOf,
  unmoved,
} from './fixtures.ts';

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

// Every agent as cedarloom accounts gives it: Claude with eight accounts and an API key, Codex with one 30-day window,
// Antigravity with a quota per model group, OpenCode with its keys and Copilot, which prints no usage.
const none = { fiveHour: null, sevenDay: null };
const quota = (group: string, fiveHour: number, sevenDay: number) => {
  const windows = usageAccount('1', fiveHour, sevenDay);
  return { fiveHour: windows.fiveHour, sevenDay: windows.sevenDay, others: [], group };
};
const everyAgent = {
  agents: [
    usageAgent('claude', [
      ...Array.from({ length: 8 }, (_, index) => usageAccount(String(index + 1), index * 5, 90 - index * 10)),
      usageAccount('9', 0, 0, { ...none, kind: 'api-key', status: 'api_key', readAt: null }),
    ]),
    usageAgent('codex', [
      usageAccount('signed-in', 0, 0, {
        ...none,
        others: [{ minutes: 43_200, pct: 0, resetsAt: '2026-12-16T06:00:00.000Z' }],
      }),
    ]),
    usageAgent('antigravity', [
      usageAccount('signed-in', 0, 0, {
        ...none,
        models: { 'gemini-pro': quota('Gemini Models', 0, 12), opus: quota('Claude and GPT models', 35, 40) },
      }),
    ]),
    usageAgent('opencode', [usageAccount('api-keys', 0, 0, { ...none, kind: 'api-key' })]),
    usageAgent('copilot', [], { state: 'unknown', why: 'Copilot CLI has no command that prints its usage' }),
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
  'Inbox',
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

test.describe('the usage chip in UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('the top bar has one usage chip for every agent, whose card meters each account', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
    await viewWith(page, { ...machine, ...dashboards, 'GET /api/accounts': () => [200, limitedUsage] }, '/');
    const bar = page.getByRole('region', { name: 'Status' });
    // The chip names the most constrained agent; its card meters each account of Claude, its section after Codex's.
    const usageChip = bar.getByRole('link', { name: /^Codex limited until 7:30 AM/ });
    await expect(usageChip).toHaveAttribute('href', '/cost?tab=usage');
    await expect(usageChip).toHaveAttribute('data-tone', 'bad');
    await usageChip.focus();
    const card = page.getByRole('tooltip');
    await expect(card.getByRole('meter', { name: 'claude account 1: 5-hour window' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    await expect(card.getByRole('meter', { name: 'claude account 1: 7-day window' })).toHaveAttribute(
      'aria-valuenow',
      '60',
    );
    await expect(card).toContainText(/Claude OK.*Codex limited until 7:30 AM/);
    await accessibleInBoth(page);
  });

  test('the usage card holds every agent and account, and scrolls inside itself', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
    await viewWith(page, { ...machine, ...dashboards, 'GET /api/accounts': () => [200, everyAgent] }, '/');
    await page
      .getByRole('region', { name: 'Status' })
      .getByRole('link', { name: /^Claude/ })
      .hover();
    const card = page.getByRole('tooltip');
    await expect(card.locator('.usage-account')).toHaveCount(13);
    await expect(card.getByRole('meter', { name: 'codex account 1: 30d window' })).toHaveAttribute(
      'aria-valuenow',
      '0',
    );
    const last = card.getByText('Copilot CLI has no command that prints its usage');
    await expect(last).not.toBeInViewport();
    await inBothSchemes(page, 'usage-card');
    // The pointer moves onto the card, which stays open and scrolls while the page stays.
    await card.hover();
    await page.mouse.wheel(0, 2000);
    await expect(last).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

const gate = (id: string, percent: number, limit: number, state = 'ok') => ({ id, percent, limit, state, by: 'use' });
const machineChip = (page: Page) => page.getByRole('region', { name: 'Status' }).locator('a.top-machine');
// The width of the computer chip while the server answers with `gates`, once it shows `label` in `tone`.
const chipWidth = async (page: Page, gates: unknown[], label: string, tone: string) => {
  await page.unrouteAll();
  await viewWith(
    page,
    { ...machine, ...dashboards, 'GET /api/resources': () => [200, Object.assign({}, resources, { gates })] },
    '/',
  );
  const chip = machineChip(page);
  await expect(chip).toContainText(label);
  await expect(chip).toHaveAttribute('data-tone', tone);
  return (await boxOf(chip)).width;
};

test('the computer chip names the resource nearest to its limit, keeps its width and opens the resources', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const cpu = gate('cpu', 40, 85);
  const width = await chipWidth(page, [gate('cpu', 8, 85), gate('disk', 6, 96), gate('memory', 5, 90)], 'CPU 8%', 'ok');
  const held = gate('disk', 97, 96, 'hold');
  expect(await chipWidth(page, [held, gate('memory', 80, 90), cpu], 'Disk 97%', 'warn')).toBe(width);
  expect(await chipWidth(page, [gate('memory', 100, 90, 'hard'), held, cpu], 'Memory 100%', 'bad')).toBe(width);
  const chip = machineChip(page);
  await chip.focus();
  await expect(page.getByRole('tooltip')).toContainText(/CPU.*Memory.*Disk.*Workers.*Watcher.*Sandbox/);
  await inBothSchemes(page, 'machine-card');
  await chip.click();
  await expect(page).toHaveURL(new URL('/health?tab=resources', target.url).href);
});

test.describe('in UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('the top bar shows the watcher and what waits for you on every view', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
    await viewWith(
      page,
      {
        ...machine,
        ...dashboards,
        'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', workMode: 'build' }], findings: [] }],
        'GET /api/accounts': () => [200, limitedUsage],
      },
      '/',
    );
    const bar = page.getByRole('region', { name: 'Status' });
    // The failed disk check stops new work, so the chip asks for a look and names it in plain words, without an id.
    const watcher = bar.locator('.top-watcher > a');
    await expect(watcher).toHaveAttribute('data-tone', 'warn');
    await expect(watcher).toContainText('Needs a look');
    await expect(watcher).toContainText('2 tasks running, 3 waiting. The computer is busy.');
    await expect(watcher).toContainText('To fix: Free disk space');
    await expect(watcher).not.toContainText(/4242|plain|worker/i);
    await expect(page.locator('#overview-watcher')).toContainText(/disk.*12 GiB.*20 GiB/);
    const bell = bar.getByRole('link', { name: '5 items wait for you, 2 of them problems' });
    await expect(bell).toHaveText('5');
    await expect(page.getByRole('link', { name: 'Inbox 5' })).toBeVisible();
    await accessibleInBoth(page);
    await page.getByRole('link', { name: 'Settings' }).click();
    // The bell opens the Inbox from any view and focuses main.
    await bell.click();
    await expect(page).toHaveURL(new URL('/inbox', target.url).href);
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await watcher.click();
    await expect(page).toHaveURL(new URL('/health', target.url).href);
  });
});

test('the sidebar footer stays pinned at short heights and exposes the footer links, version notes and privacy-safe bug reports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/cli/compat': () => [200, compatOk] }, '/');
  expect((await page.getByRole('heading', { name: 'Factory' }).boundingBox())?.y).toBeLessThan(900);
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
  const listed = panel.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Outcome' }) });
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
  await expect(page.getByRole('link', { name: 'acme/site#3' })).toHaveAttribute(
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
    'Inbox 2',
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
  }
  await shown.press('ArrowRight');
  await expect(page).toHaveURL(new URL('/settings?tab=display', target.url).href);
  await expect(shown).toHaveText('Display');
  await expect(shown).toBeFocused();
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
  const again = note.getByRole('button', { name: 'Connect again' });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await again.evaluate((button) => button.scrollWidth - button.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  // The app answers again, but the page still shows the old list: a move on it is not sent.
  const sent = postsOf(page);
  await page.getByRole('button', { name: 'To top: acme/app#14' }).click();
  await expect(page.getByRole('tabpanel').getByText('The CedarLoom app does not answer.')).toBeVisible();
  expect(sent).toEqual([]);
  await fitsEverywhere(page);
});

const cut = (route: Route) => route.abort();

test('the line under the title goes once the app answers again, and nothing moves', async ({ page }) => {
  await viewWith(page, { ...machine, 'GET /api/queue': () => [200, queue] }, '/board?tab=queue');
  await expect(page.getByRole('link', { name: '#14' })).toBeVisible();
  await page.route('**/api/**', cut);
  await polled(page);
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
  await expect(list.locator('kbd')).toHaveCount(9);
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
