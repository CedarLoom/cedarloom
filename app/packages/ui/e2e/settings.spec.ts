import { ChatConnect, ChatServiceBody, ProjectBranchRules } from '@cedarloom/core';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  fits,
  target,
  accessible,
  type Reply,
  viewWith,
  accessibleInBoth,
  boxOf,
  fitsEverywhere,
  fitsPhone,
  recordedRead,
  sidePane,
  viewLink,
  dashboards,
  postedPaths,
} from './fixtures.ts';
import { unmoved } from './unmoved.ts';
import { accessibleWhole, question, questionFits } from './setting-question.ts';
import { shareAnswers } from './share-answers.ts';
import { linked } from './page-fixtures.ts';
import { agentsRead, featuresOf, settingsRead, lateSettings, topicReads } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Opens a topic with feature switches, with GET/POST /api/features mocked from `initial` and sequential `replies`, collecting POST bodies.
const featuresTab = async (
  page: Page,
  initial: ReturnType<typeof featuresOf>,
  replies: ReturnType<typeof featuresOf>[],
  path = '/settings/improve',
): Promise<unknown[]> => {
  const sent: unknown[] = [];
  let current = initial;
  const next = [...replies];
  const advance = () => (current = next.shift() ?? current);
  await viewWith(
    page,
    {
      'GET /api/features': () => [200, current],
      'GET /api/settings': () => [200, settingsRead],
      'GET /api/guard': () => [200, recordedRead('guard-list.json')],
      'GET /api/rule-texts': () => [200, { limit: 9500, texts: [] }],
      'GET /api/branch-rules': () => [200, { read: null }],
      'POST /api/features/switch': () => [200, { ...advance(), findings: [] }],
      // A switch back to the default takes the user's value out by a settings write.
      'POST /api/settings': () => {
        advance();
        return [200, settingsRead];
      },
    },
    path,
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return sent;
};

// The settings page at `path` with each POST answered by the next of `answers`, and the bodies of the POSTs it sent.
const settingsWith = async (page: Page, answers: Reply[], path: string): Promise<unknown[]> => {
  const sent: unknown[] = [];
  const post = (): Reply => answers.shift() ?? [500, {}];
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead], 'POST /api/settings': post }, path);
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return sent;
};

const editableCompare = {
  rows: [
    { agent: 'claude-code', key: 'version', suggested: '0.41.0', actual: '0.41.0', state: 'match' },
    { agent: 'claude-code', key: 'features.judge', suggested: false, actual: true, state: 'differs' },
    { agent: 'claude-code', key: 'features.kaizen', suggested: false, actual: true, state: 'differs' },
    { agent: 'claude-code', key: 'mode', suggested: 'here', actual: 'away', state: 'differs' },
    { agent: 'claude-code', key: 'daysKept', suggested: 7, actual: 14, state: 'differs' },
    { agent: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust hooks in Codex' },
    {
      agent: 'opencode',
      key: 'installed',
      suggested: true,
      actual: false,
      state: 'missing',
      fix: 'opencode plugin add cedarloom',
    },
  ],
};

const appliedChange = (path: string, body: unknown): [string, unknown] | null => {
  if (typeof body !== 'object' || body === null) return null;
  if (path === '/api/features/switch' && 'feature' in body && 'on' in body) {
    return [`features.${String(body.feature)}`, body.on];
  }
  if (path === '/api/settings' && 'path' in body && Array.isArray(body.path) && 'value' in body) {
    return [body.path.map(String).join('.'), body.value];
  }
  return null;
};

type EditableRow = {
  agent: string;
  key: string;
  suggested: unknown;
  actual: unknown;
  state: string;
  fix?: string;
};

// `at` with `value` at the place of the keys, null for nothing.
const put = (at: Record<string, unknown>, [key = '', ...rest]: string[], value: unknown): Record<string, unknown> => {
  const { [key]: held, ...others } = at;
  const under = typeof held === 'object' ? { ...held } : {};
  const next = rest.length === 0 ? value : put(under, rest, value);
  return next === null ? others : { ...others, [key]: next };
};

// Opens the sessions topic, where the suggestions are, with editable settings, mocked write routes, and recorded POST requests.
const editableConfig = async (page: Page): Promise<{ path: string; body: unknown }[]> => {
  const sent: { path: string; body: unknown }[] = [];
  const rows: EditableRow[] = structuredClone(editableCompare.rows);
  let user: Record<string, unknown> = settingsRead.values.user;
  const read = (): Reply => [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  await viewWith(
    page,
    {
      'GET /api/config': () => [200, { rows }],
      'GET /api/features': () => [200, featuresOf(false, 'default')],
      'GET /api/settings': read,
      'POST /api/features/switch': () => [200, { ...featuresOf(false, 'default'), findings: [] }],
      'POST /api/settings': read,
    },
    '/settings/sessions',
  );
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const path = new URL(request.url()).pathname;
    const body: unknown = request.postDataJSON();
    sent.push({ path, body });
    const change = appliedChange(path, body);
    if (change === null) return;
    const [key, value] = change;
    user = put(user, key.split('.'), value);
    for (const row of rows) {
      if (row.key !== key) continue;
      row.actual = value;
      row.state = row.actual === row.suggested ? 'match' : 'differs';
    }
  });
  return sent;
};

test('a topic of Settings switches a feature in the user config by keyboard', async ({ page }) => {
  const initial = featuresOf(false, 'default');
  const afterJudge = {
    ...initial,
    features: { ...initial.features, judge: { ...initial.features.judge, on: false, layer: 'default' } },
  };
  const sent = await featuresTab(page, initial, [afterJudge]);
  await expect(page).toHaveURL(/\/settings\/improve/);
  const judge = page.getByRole('group', { name: / features\.judge$/ }).getByRole('switch', { name: 'judge' });
  await accessibleInBoth(page);
  // The key press would scroll to a switch below the window, which is not the page moving.
  await judge.scrollIntoViewIfNeeded();
  await unmoved(page, async () => {
    await judge.press('Space');
    await expect(judge).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Undo: judge' })).toBeVisible();
  });
  // Off is the default, so switching to it takes the user's value out.
  expect(sent).toEqual([{ path: ['features', 'judge'], scope: 'user', value: null }]);
  await fitsEverywhere(page);
});

for (const locale of ['en', 'de'])
  test.describe(`in ${locale}`, () => {
    test.use({ locale });
    for (const width of [390, 1280])
      test(`settings: a switch of a topic moves nothing at ${String(width)} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const initial = featuresOf(false, 'default');
        const off = { ...initial.features.judge, on: false };
        await featuresTab(page, initial, [{ ...initial, features: { ...initial.features, judge: off } }]);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        const judge = page.getByRole('group', { name: / features\.judge$/ }).getByRole('switch', { name: 'judge' });
        // The key press would scroll to a switch below the window, which is not the page moving.
        await judge.scrollIntoViewIfNeeded();
        await unmoved(page, async () => {
          await judge.press('Space');
          await expect(judge).not.toBeChecked();
        });
      });
  });

const withPartOn = (
  states: ReturnType<typeof featuresOf>,
  name: 'alerts' | 'schedules',
  key: string,
  layer: string,
) => ({
  ...states,
  features: {
    ...states.features,
    [name]: {
      ...states.features[name],
      ...(name === 'alerts' ? {} : { on: true }),
      parts: states.features[name].parts.map((part) => (part.key === key ? { ...part, on: true, layer } : part)),
    },
  },
});

// Turns the switch of what uses a model on by `control`, itself or Undo, which asks first.
const turnOn = async (page: Page, toggle: Locator, control: Locator): Promise<void> => {
  await control.click();
  await question(page).getByRole('button', { name: 'Turn it on' }).click();
  await expect(toggle).toBeChecked();
};

test('the review topic of Settings shows each automatic run under its feature and switches features and parts', async ({
  page,
}) => {
  const before = featuresOf(true, 'user');
  const afterAlertsOff = {
    ...before,
    features: {
      ...before.features,
      alerts: { ...before.features.alerts, on: false, layer: 'user' },
    },
  };
  const afterAlertsFix = withPartOn(afterAlertsOff, 'alerts', 'flow.triggers.alerts.enabled', 'user');
  const afterSchedule = withPartOn(afterAlertsFix, 'schedules', 'flow.triggers.maintain.enabled', 'user');
  const sent = await featuresTab(page, before, [afterAlertsOff, afterAlertsFix, afterSchedule], '/settings/review');
  const alerts = page
    .getByRole('group', { name: / alerts\.enabled$/ })
    .getByRole('switch', { name: / alerts\.enabled$/ });
  await alerts.click();
  await expect(alerts).not.toBeChecked();
  const alertsFix = page
    .getByRole('group', { name: 'flow.triggers.alerts.enabled' })
    .getByRole('switch', { name: 'flow.triggers.alerts.enabled' });
  await turnOn(page, alertsFix, alertsFix);
  const maintain = page
    .getByRole('group', { name: 'flow.triggers.maintain.enabled' })
    .getByRole('switch', { name: 'flow.triggers.maintain.enabled' });
  await turnOn(page, maintain, maintain);
  expect(sent).toEqual([
    { feature: 'alerts', scope: 'user', on: false },
    { feature: 'alerts', part: 'flow.triggers.alerts.enabled', scope: 'user', on: true },
    { feature: 'schedules', part: 'flow.triggers.maintain.enabled', scope: 'user', on: true },
  ]);
});

test('settings: the review choice is in sight as its topic opens, and a saved secret says so', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await featuresTab(page, featuresOf(false, 'default'), [], '/settings/review');
  await expect(page.getByRole('group', { name: 'Second agent reviews from', exact: true })).toBeInViewport();
  await page.goto(new URL('/settings/computer', target.url).href);
  const secret = page.getByRole('group', { name: 'notify.ntfy', exact: true });
  await expect(secret).toContainText('Saved, not shown');
});

test('a topic of Settings asks at the row before it turns a protection off', async ({ page }) => {
  const before = featuresOf(false, 'default');
  const after = {
    ...before,
    features: { ...before.features, guard: { ...before.features.guard, on: false, layer: 'user' } },
  };
  const sent = await featuresTab(page, before, [after], '/settings/guards');
  const guard = page.getByRole('group', { name: / features\.guard$/ });
  const toggle = guard.getByRole('switch', { name: 'guard' });
  await toggle.click();
  expect(sent).toEqual([]);
  await expect(toggle).toBeChecked();
  const confirm = question(page);
  await expect(confirm).toContainText('Critical work is included.');
  await expect(confirm.getByRole('button', { name: 'Keep it on' })).toBeFocused();
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Keep it on' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(sent).toEqual([]);
  await toggle.click();
  await confirm.getByRole('button', { name: 'Turn it off' }).click();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator(':focus')).toContainText('It holds from now on.');
  expect(sent).toEqual([{ feature: 'guard', scope: 'user', on: false }]);
});

test('settings: the entry page leads to the topics, and its search jumps to a setting, whose key is copied', async ({
  page,
}) => {
  // Records what is copied, on every load: a browser lets a test read its clipboard only in Chromium.
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (value) => {
      document.body.dataset['copied'] = value;
    };
  });
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead] }, '/settings');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('All settings');
  await expect(page.getByRole('main').getByRole('link', { name: 'Models', exact: true })).toHaveAttribute(
    'href',
    '/settings/models',
  );
  await fitsPhone(page);
  await accessibleInBoth(page);
  const search = page.getByLabel('Search settings');
  await search.fill('days to keep logs');
  await page.getByRole('link', { name: 'Days to keep logs', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/computer\?key=watch\.logDays$/);
  const days = page.getByRole('group', { name: 'watch.logDays' });
  await expect(days.getByRole('heading')).toHaveText('Days to keep logs');
  await expect(days.getByRole('heading')).toBeFocused();
  await expect(days.getByRole('heading')).toBeInViewport();
  await days.getByRole('button', { name: 'Copy watch.logDays' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'watch.logDays');
  // Long keys, on a phone.
  await page.setViewportSize({ width: 390, height: 900 });
  await search.fill('flow.');
  await fits(page);
});

test('settings: the entry page, what is changed and every topic fit, pass axe and open by keyboard', async ({
  page,
}) => {
  // Eleven pages, each at six widths in two languages and six times through axe.
  test.setTimeout(240_000);
  await viewWith(
    page,
    {
      'GET /api/settings': () => [200, settingsRead],
      ...topicReads,
    },
    '/settings',
  );
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'Models', exact: true }).press('Enter');
  await expect(page).toHaveURL(/\/settings\/models$/);
  await page.getByLabel('Search settings').fill('days to keep logs');
  await main.getByRole('link', { name: 'Days to keep logs', exact: true }).press('Enter');
  await expect(main.getByRole('heading', { name: 'Days to keep logs' })).toBeFocused();
  // A switch of a feature is found too, and a folded row opens.
  await page.getByLabel('Search settings').fill('working rules');
  await main.getByRole('link', { name: 'Working rules in sessions', exact: true }).press('Enter');
  await expect(page).toHaveURL(/\/settings\/guards\?key=features\.rules$/);
  await expect(main.getByRole('heading', { name: 'Working rules in sessions' })).toBeFocused();
  // The guard's rules, which load after it, do not push it away.
  await expect(main.getByRole('button', { name: /^GitHub \d+ rules$/ })).toBeAttached();
  await expect(main.getByRole('heading', { name: 'Working rules in sessions' })).toBeInViewport();
  const pages = ['', 'changed', 'auto', 'review', 'models', 'limits', 'guards', 'sessions', 'connect', 'improve'];
  /* oxlint-disable no-await-in-loop -- one page visits the addresses in turn */
  for (const name of [...pages, 'computer']) {
    await page.goto(new URL(`/settings/${name}`, target.url).href);
    await expect(page.getByLabel('Search settings')).toBeVisible();
    await fitsEverywhere(page, { scan: true });
    await accessibleInBoth(page);
  }
  /* oxlint-enable no-await-in-loop */
});

test('settings: an old address leads to the page that holds its setting now', async ({ page }) => {
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead] }, '/settings?tab=display');
  await expect(page).toHaveURL(new URL('/settings/computer', target.url).href);
  await page.goto(new URL('/settings?tab=features&key=judge', target.url).href);
  await expect(page).toHaveURL(new URL('/settings/improve?key=features.judge', target.url).href);
  await page.goto(new URL('/plugins?tab=url', target.url).href);
  await expect(page).toHaveURL(new URL('/settings/connect?tab=url', target.url).href);
});

test('settings: a setting that a project or organization sets itself links to it there', async ({ page }) => {
  const overrides = [
    { key: 'stacks', by: ['acme', 'acme/app'] },
    { key: 'features.judge', by: ['acme/app'] },
  ];
  await viewWith(
    page,
    {
      'GET /api/settings': () => [200, { ...settingsRead, repo: null }],
      'GET /api/settings/overrides': () => [200, { overrides, findings: [] }],
      'GET /api/features': () => [200, featuresOf(false, 'default')],
    },
    '/settings/review',
  );
  const stacks = page.getByRole('group', { name: 'stacks', exact: true }).last();
  await expect(stacks.getByRole('link', { name: 'acme', exact: true })).toHaveAttribute(
    'href',
    // The router may name the parameters in either order.
    /^\/settings\/review\?(?=.*key=stacks)(?=.*place=acme(&|$))/,
  );
  await expect(stacks.getByRole('link', { name: 'acme/app' })).toHaveAttribute(
    'href',
    /^\/settings\/review\?(?=.*key=stacks)(?=.*place=acme(%2F|\/)app)/,
  );
  await accessible(page);
  await page.goto(new URL('/settings/improve', target.url).href);
  const judge = page.getByRole('group', { name: / features\.judge$/ });
  await expect(judge.getByRole('link', { name: 'acme/app' })).toHaveAttribute(
    'href',
    /^\/settings\/improve\?(?=.*key=features\.judge)(?=.*place=acme(%2F|\/)app)/,
  );
  await expect(page.getByRole('group', { name: / features\.kaizen$/ }).getByRole('link')).toHaveCount(0);
});

test('settings: a looser change asks first and a stricter one saves at once; refused either keeps the text entered', async ({
  page,
}) => {
  const reason = 'watch.logDays: must be at least 1';
  const refused: Reply = [409, { code: 'config.refused', params: { key: 'watch.logDays', reason } }];
  const user = { ...settingsRead.values.user, workerPermissionMode: 'dontAsk' };
  const saved: Reply = [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  const sent = await settingsWith(page, [refused, refused, saved], '/settings/computer');
  const logDays = page.getByRole('group', { name: 'watch.logDays' });
  await logDays.getByLabel('watch.logDays', { exact: true }).fill('0');
  await logDays.getByLabel('watch.logDays', { exact: true }).press('Enter');
  await expect(logDays.getByLabel('watch.logDays', { exact: true })).toBeDisabled();
  await question(page).getByRole('button', { name: 'Change to 0' }).click();
  await expect(page.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays', { exact: true })).toHaveValue('0');
  await logDays.getByRole('button', { name: 'Back to 90: watch.logDays' }).click();
  await expect(page.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays', { exact: true })).toHaveValue('0');
  expect(sent).toEqual([
    { path: ['watch', 'logDays'], scope: 'user', value: 0 },
    { path: ['watch', 'logDays'], scope: 'user', value: null },
  ]);

  await page.goto(new URL('/settings/sessions', target.url).href);
  const mode = page.getByRole('group', { name: 'workerPermissionMode', exact: true }).last();
  await mode.getByLabel('workerPermissionMode', { exact: true }).selectOption('dontAsk');
  await expect(page.getByRole('status')).toHaveText('Saved. It holds for tasks that start from now on.');
  expect(sent.at(-1)).toEqual({ path: ['workerPermissionMode'], scope: 'user', value: 'dontAsk' });
  await mode.getByLabel('workerPermissionMode', { exact: true }).selectOption('bypassPermissions');
  await expect(question(page)).toContainText('Critical work is included.');
  await expect(mode.getByLabel('workerPermissionMode', { exact: true })).toHaveValue('"dontAsk"');
  await page.keyboard.press('Escape');
  await expect(question(page)).toHaveCount(0);
  expect(sent).toHaveLength(3);
});

// Tab leads to the key, which the saved line hides. On a fresh page no earlier line hides it, so Tab reaches it.
const tabbedAway = async (page: Page, input: Locator, value: string) => {
  await page.reload();
  await input.fill(value);
  await input.press('Tab');
};

test('settings: a change is saved as its field is left, and Undo writes the former value or takes the setting out', async ({
  page,
}) => {
  const sent: unknown[] = [];
  let user: object = settingsRead.values.user;
  const read = (): Reply => [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  await viewWith(
    page,
    {
      'GET /api/settings': read,
      'POST /api/settings': (request) => {
        const { value }: { value: number | null } = request.postDataJSON();
        sent.push(request.postDataJSON());
        user = value === null ? settingsRead.values.user : { ...settingsRead.values.user, daysKept: value };
        return read();
      },
    },
    '/settings/sessions',
  );
  const days = page.getByRole('group', { name: 'daysKept', exact: true }).last();
  const input = days.getByLabel('daysKept', { exact: true });
  const undo = page.getByRole('button', { name: 'Undo: daysKept' });
  await input.fill('30');
  await unmoved(page, async () => {
    await input.press('Enter');
    await expect(undo).toBeVisible();
  });
  await expect(page.getByRole('status')).toHaveText('Saved. It holds from now on.');
  await undo.click();
  // Fewer days delete more, so the way back asks.
  await question(page).getByRole('button', { name: 'Change to 7' }).click();
  await expect(page.getByRole('status')).toHaveText('As it was before.');
  await expect(undo).toHaveCount(0);
  // The default shows as the value in force, and typing it takes the own value out instead of storing it.
  await expect(input).toHaveValue('7');
  await expect(days).toContainText('Default');
  await input.fill('30');
  await input.press('Enter');
  await expect(undo).toBeVisible();
  await expect(days).toContainText('Set here');
  await input.fill('7');
  await input.press('Tab');
  await question(page).getByRole('button', { name: 'Change to 7' }).click();
  await expect(days).toContainText('Default');
  await undo.click();
  // The field shows 30 before it is saved; a reload would cut that save off.
  await expect(page.getByRole('status')).toHaveText('As it was before.');
  await tabbedAway(page, input, '60');
  await expect(days.getByRole('status')).toBeFocused();
  await accessible(page);
  expect(sent).toEqual([30, null, 30, null, 30, 60].map((value) => ({ path: ['daysKept'], scope: 'user', value })));
});

test('settings: a field left for another page says there that it is saved, and Undo works there unless the value changed since', async ({
  page,
}) => {
  // The save ends only once the page is left.
  let left = Promise.withResolvers<void>();
  const { answers, sent, hold } = lateSettings(() => left.promise);
  await viewWith(page, answers, '/settings/sessions');
  const input = page.getByLabel('daysKept', { exact: true }).last();
  const undo = page.getByRole('button', { name: 'Undo: daysKept' });
  const said = page.locator('.page-said').getByRole('status');
  const leaveWith = async (days: string): Promise<void> => {
    left = Promise.withResolvers();
    await input.fill(days);
    await viewLink(page, 'Projects').click();
    await expect(input).toHaveCount(0);
    left.resolve();
    await expect(said).toHaveText('Saved daysKept in the user config. It holds from now on.');
  };
  await leaveWith('30');
  await undo.click();
  await question(page).getByRole('button', { name: 'Change to 7' }).click();
  await expect(said).toHaveText('daysKept is as it was before.');
  await expect(said).toBeFocused();
  await expect(undo).toHaveCount(0);
  await viewLink(page, 'Settings').click();
  await page.getByRole('main').getByRole('link', { name: 'Sessions and sandbox', exact: true }).click();
  await expect(said).toHaveCount(0);
  await leaveWith('40');
  hold(5);
  await undo.click();
  await question(page).getByRole('button', { name: 'Change to 7' }).click();
  await expect(page.locator('.page-said').getByRole('alert')).toHaveText('No Undo: daysKept changed since, to 5.');
  expect(sent).toEqual([30, null, 40]);
});

test('settings: a value changed outside shows, a field with an unsaved draft keeps it, and Undo says why not', async ({
  page,
}) => {
  let user: object = settingsRead.values.user;
  let refused = false;
  const read = (): Reply =>
    refused
      ? [502, { code: 'setting.file', params: { path: '/home/cedarloom.json', reason: 'json' } }]
      : [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  await viewWith(
    page,
    {
      'GET /api/settings': read,
      'POST /api/settings': (request) => {
        const { value }: { value: number } = request.postDataJSON();
        user = { ...user, daysKept: value };
        return read();
      },
    },
    '/settings/sessions',
  );
  // The server's event, as the tab that holds the stream passes it on.
  const changedOutside = () =>
    page.evaluate(() => {
      const channel = new BroadcastChannel('cedarloom-events');
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
      channel.postMessage('settings.changed');
      channel.close();
    });
  const days = page.getByRole('group', { name: 'daysKept', exact: true }).last();
  const input = days.getByLabel('daysKept', { exact: true });
  await input.fill('30');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Undo: daysKept' })).toBeVisible();

  user = { ...user, daysKept: 7 };
  await changedOutside();
  await expect(input).toHaveValue('7');
  await expect(page.getByRole('status')).toContainText('No Undo: daysKept changed since, to 7.');
  await expect(page.getByRole('button', { name: 'Undo: daysKept' })).toHaveCount(0);

  await input.fill('90');
  user = { ...user, daysKept: 14 };
  await changedOutside();
  await expect(days).toContainText('The saved value changed meanwhile to 14.');
  await expect(input).toHaveValue('90');
  await accessible(page);

  refused = true;
  await changedOutside();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(input).toHaveValue('90');
});

// A topic of Settings over a user config that holds what is written to it, with the bodies of the writes.
const editedSettings = async (page: Page, path: string, own: Record<string, unknown> = {}): Promise<unknown[]> => {
  const sent: unknown[] = [];
  const saved: Record<string, Record<string, unknown>> = { user: { ...settingsRead.values.user, ...own }, host: {} };
  const read = (): Reply => {
    const { user, host: values } = saved;
    return [200, { ...settingsRead, values: { ...settingsRead.values, user }, host: { ...settingsRead.host, values } }];
  };
  await viewWith(
    page,
    {
      'GET /api/settings': read,
      'GET /api/agents': () => [200, agentsRead],
      'POST /api/settings': (request) => {
        const body: { path: string[]; scope: string; value: unknown } = request.postDataJSON();
        sent.push(body);
        saved[body.scope] = put(saved[body.scope] ?? {}, body.path, body.value);
        return read();
      },
    },
    path,
  );
  return sent;
};

for (const width of [390, 1280])
  test(`settings: no row moves as a value is changed, refused or undone, and Back to works, at ${String(width)} px`, async ({
    page,
  }) => {
    const reason = 'daysKept: must be at least 1';
    const refused: Reply = [409, { code: 'config.refused', params: { key: 'daysKept', reason } }];
    const user = { ...settingsRead.values.user, daysKept: 30 };
    const saved: Reply = [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
    await page.setViewportSize({ width, height: 900 });
    await settingsWith(page, [saved, refused, [200, settingsRead]], '/settings/sessions');
    const days = page.getByRole('group', { name: 'daysKept', exact: true }).last();
    const input = days.getByLabel('daysKept', { exact: true });
    const back = days.getByRole('button', { name: /^Back to .*: daysKept$/ });
    // The refusal hangs below the row and takes the focus: centered, no scroll shows it, which would move the top bar.
    await days.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await unmoved(page, async () => {
      await input.fill('30');
      await input.press('Enter');
      await expect(days.getByRole('status')).toHaveText('Saved. It holds from now on.');
    });
    await unmoved(page, async () => {
      await input.fill('60');
      await input.press('Enter');
      await expect(days.getByRole('alert')).toContainText(reason);
    });
    await unmoved(page, async () => {
      await back.click();
      // Fewer days delete more, so the way back asks.
      await question(page).getByRole('button', { name: 'Change to 7' }).click();
      await expect(input).toHaveValue('7');
    });
  });

test('settings: the limits and accounts stay short on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await editedSettings(page, '/settings/limits');
  await expect(page.getByRole('group', { name: 'maxWorkers', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(4200);
});

test.describe('in German', () => {
  test.use({ locale: 'de' });

  test('settings: limits and accounts name no setting in English and fit at 320 px, and the search takes either name', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await editedSettings(page, '/settings/limits');
    const row = page.getByRole('group', { name: 'maxWorkers', exact: true });
    await expect(row.getByRole('heading', { name: 'Höchstzahl gleichzeitiger Worker' })).toBeVisible();
    // The rarely needed settings stay folded.
    const english = JSON.stringify(settingsRead.schema).matchAll(/"title":"([^"]*)"/g);
    const titles = new Set([...english].map(([, title]) => title));
    const headings = await page.getByRole('main').getByRole('heading').allInnerTexts();
    expect(headings.filter((name) => titles.has(name))).toEqual([]);
    await fits(page);
    for (const name of ['Höchstzahl gleichzeitiger Worker', 'Most workers at once']) {
      // oxlint-disable-next-line no-await-in-loop -- one page takes the searches in turn
      await page.goto(new URL('/settings', target.url).href);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.getByLabel('Einstellungen suchen').fill(name);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(
        page
          .getByRole('main')
          .getByRole('link', { name: /Höchstzahl gleichzeitiger Worker/ })
          .first(),
      ).toBeVisible();
    }
  });
});

test('settings: an entry of a map is added and undone, and a repository to watch is not added here', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await editedSettings(page, '/settings/models?key=modelServers');
  const servers = page.getByRole('group', { name: 'modelServers', exact: true }).last();
  const key = servers.getByRole('textbox', { name: 'New key for modelServers' });
  await key.fill('Not a key');
  await key.press('Enter');
  await expect(servers).toContainText('Not a key does not fit modelServers');
  await key.fill('local');
  await key.press('Enter');
  const value = servers.getByRole('textbox', { name: 'Value of local in modelServers' });
  await expect(value).toBeFocused();
  await value.fill('llama/server');
  await servers.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Undo: modelServers' }).click();
  await expect(value).toHaveCount(0);
  const path = ['modelServers', 'local'];
  await expect
    .poll(() => sent)
    .toEqual([
      { path, scope: 'user', value: 'llama/server' },
      { path, scope: 'user', value: null },
      { path: ['modelServers'], scope: 'user', value: null },
    ]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(new URL('/settings/connect', target.url).href);
  const repos = page.getByRole('group', { name: 'repos', exact: true });
  // A project is added on Projects, which shows what that writes first.
  await expect(repos).toBeVisible();
  await expect(repos.getByRole('textbox', { name: 'New key for repos' })).toHaveCount(0);
});

test('settings: a row of a table is added by its kind, a rule moves by keyboard, and both are saved', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  // The row is rarely needed: its address opens the fold.
  const sent = await editedSettings(page, '/settings/review?key=flow.points.ready.before');
  const checks = page.getByRole('group', { name: 'flow.points.ready.before', exact: true });
  await checks.getByRole('button', { name: 'Add a row to flow.points.ready.before' }).click();
  const picked = checks.getByRole('group', { name: 'Row 1 of flow.points.ready.before' });
  await picked.getByLabel('Kind').selectOption('ext');
  await picked.getByLabel('ext').fill('acme/check');
  await fits(page);
  // axe measures every target, so none may lie under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessible(page);
  await checks.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    { path: ['flow', 'points', 'ready', 'before'], scope: 'user', value: [{ ext: 'acme/check' }] },
  ]);
  await page.goto(new URL('/settings/review?key=flow.select', target.url).href);
  const rules = page.getByRole('group', { name: 'flow.select', exact: true });
  const add = rules.getByRole('button', { name: 'Add a row to flow.select' });
  const row = (n: number) => rules.getByRole('group', { name: `Row ${n} of flow.select` });
  await add.click();
  await row(1).getByLabel('template').fill('builtin/implement');
  await add.click();
  await row(2).getByLabel('template').fill('builtin/shape');
  const item = row(2).getByLabel('New item for when.labels');
  await item.fill('docs');
  await item.press('Enter');
  await item.fill('spike');
  await item.press('Enter');
  await fits(page);
  // axe measures every target, so none may lie under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessible(page);
  await row(2).getByRole('button', { name: 'Remove docs from when.labels' }).press('Enter');
  await row(2).getByRole('button', { name: 'Move up row 2 of flow.select' }).press('Enter');
  await expect(row(1).getByRole('button', { name: 'Move up row 1 of flow.select' })).toBeFocused();
  await rules.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect.poll(() => sent).toHaveLength(2);
  const value = [
    { when: { labels: ['spike'] }, template: 'builtin/shape' },
    { when: {}, template: 'builtin/implement' },
  ];
  expect(sent[1]).toEqual({ path: ['flow', 'select'], scope: 'user', value });
});

const stopOf = (row: Locator, name: string): Locator => row.getByRole('radio', { name, exact: true });

// The page in `language`, whatever the browser's own.
const inLanguage = (page: Page, language: string) =>
  page.addInitScript((preferred) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [preferred] });
  }, language);

type Change = (control: Locator) => Promise<unknown>;
// The question before `change` of `control` moves nothing, fits, passes axe, and Escape leaves it with the focus on the control.
const asksInPlace = async (page: Page, control: Locator, change: Change): Promise<void> => {
  // By its class, as its name is in the page's language.
  const asked = page.locator('.setting-question');
  // In the middle of the window, so the question scrolls nothing.
  await control.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await control.focus();
  await unmoved(page, async () => {
    await change(control);
    await expect(asked).toBeVisible();
  });
  await questionFits(page, asked);
  await accessibleWhole(page);
  await page.keyboard.press('Escape');
  await expect(asked).toHaveCount(0);
  await expect(control).toBeFocused();
};

const REVIEWED = 'builtin/implement-review';
// The rule that lets a second agent review from high risk up.
const FROM_HIGH = { when: { risk: ['high', 'critical'] }, template: REVIEWED };
const stopsOf = (page: Page): Locator => page.getByRole('group', { name: 'Second agent reviews from', exact: true });
// The row of a step of the review, by its gate.
const stepRow = (page: Page, gate: string): Locator =>
  page.getByRole('group', { name: `flow.gates.${gate}`, exact: true });

// The write of a gate.
const gate = (name: string, value: unknown) => ({
  path: ['flow', 'gates', ...name.split('.')],
  scope: 'user',
  value,
});

test('settings: the slider of the second agent writes the flow settings, and a rule of one’s own stays', async ({
  page,
}) => {
  // The rules are rarely needed: the address opens the fold.
  const sent = await editedSettings(page, '/settings/review?key=flow.select');
  const stops = stopsOf(page);
  await expect(stopOf(stops, 'Never')).toBeChecked();
  // While no ticket is reviewed, the steps say so, and a button changes it.
  const idle = page.getByText('No effect on tickets now').filter({ visible: true });
  await expect(idle).toHaveCount(6);
  const set = page.getByRole('button', { name: 'Review from high risk up' });
  await set.press('Enter');
  await expect(stopOf(stops, 'High')).toBeChecked();
  await expect(idle).toHaveCount(0);
  await expect(set).toBeHidden();
  // The security review and the check after fixes start no lower than the second agent.
  for (const step of ['securityReview', 'recheck']) {
    // oxlint-disable-next-line no-await-in-loop -- one page
    await expect(stopOf(stepRow(page, step), 'Medium')).toBeDisabled();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(stopOf(stepRow(page, step), 'High')).toBeEnabled();
  }
  await expect(stopOf(stepRow(page, 'spec'), 'Low')).toBeEnabled();
  await stopOf(stops, 'High').press('ArrowLeft');
  await expect(stopOf(stops, 'Medium')).toBeChecked();
  await stopOf(stops, 'Low').click();
  await expect
    .poll(() => sent)
    .toEqual([
      { path: ['flow', 'select'], scope: 'user', value: [FROM_HIGH] },
      {
        path: ['flow', 'select'],
        scope: 'user',
        value: [{ when: { risk: ['medium', 'high', 'critical'] }, template: REVIEWED }],
      },
      { path: ['flow', 'default'], scope: 'user', value: REVIEWED },
      { path: ['flow', 'select'], scope: 'user', value: null },
    ]);
  // A rule of one's own is left alone.
  const rules = page.getByRole('group', { name: 'flow.select', exact: true });
  await rules.getByRole('button', { name: 'Add a row to flow.select' }).click();
  await rules.getByLabel('template').fill('builtin/shape');
  await rules.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(stops).toContainText('Custom');
  await expect(stops.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(stops.getByRole('radio', { disabled: false })).toHaveCount(0);
  await expect(set).toHaveCount(0);
});

test('settings: the slider of the second agent writes over what the config holds by then', async ({ page }) => {
  const sent = await editedSettings(page, '/settings/review', { flow: { default: REVIEWED, select: [FROM_HIGH] } });
  const stops = stopsOf(page);
  await expect(stopOf(stops, 'Low')).toBeChecked();
  await stopOf(stops, 'High').click();
  // Another page removes the rule, which leaves the choice as it was.
  await page.evaluate(() =>
    fetch('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ path: ['flow', 'select'], scope: 'user', value: null }),
    }),
  );
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect
    .poll(() => sent.slice(1))
    .toEqual([
      { path: ['flow', 'select'], scope: 'user', value: [FROM_HIGH] },
      { path: ['flow', 'default'], scope: 'user', value: null },
    ]);
});

test('settings: a step of the review writes its own setting, and fewer checks ask first', async ({ page }) => {
  const gates = { recheck: { from: 'low' } };
  const sent = await editedSettings(page, '/settings/review?key=flow.gates', { flow: { default: REVIEWED, gates } });
  const recheck = stepRow(page, 'recheck');
  await expect(stopOf(recheck, 'Low')).toBeChecked();
  await stopOf(recheck, 'Medium').click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(stopOf(recheck, 'Medium')).toBeChecked();
  // The stop shows as picked while its setting is still written.
  await expect.poll(() => sent).toEqual([gate('recheck.from', 'medium')]);
  await recheck.getByRole('combobox').selectOption('never');
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect.poll(() => sent.slice(1)).toEqual([gate('recheck.below', 'never')]);
  await stopOf(stepRow(page, 'fixRounds'), '3').click();
  await expect(stopOf(stepRow(page, 'fixRounds'), '3')).toBeChecked();
  await expect.poll(() => sent.slice(2)).toEqual([gate('fixRounds', 3)]);
  await stopOf(stepRow(page, 'criticalFixRounds'), '4').click();
  await expect(stopOf(stepRow(page, 'criticalFixRounds'), '4')).toBeChecked();
  await expect.poll(() => sent.slice(3)).toEqual([gate('criticalFixRounds', 4)]);
});

for (const language of ['en', 'de'])
  for (const width of [390, 1280])
    test(`settings: the steps of a review fit, pass axe and stay in place as they change, at ${String(width)} px in ${language}`, async ({
      page,
    }) => {
      // Eight scans.
      test.slow();
      await page.setViewportSize({ width, height: 844 });
      await inLanguage(page, language);
      await editedSettings(page, '/settings/review?key=flow.gates');
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      // By class and key, as the names are in the page's language.
      const main = page.locator('.setting-line:not([aria-label])');
      const saved = page.locator('.setting-line-said').getByRole('status');
      const set = page.locator('.review-head button');
      // The row the address names scrolls into view as it is drawn, which would put a later scan's top under the bar.
      await expect(set).toBeVisible();
      await accessibleWhole(page);
      await set.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await unmoved(page, async () => {
        await set.press('Enter');
        await expect(saved).toBeFocused();
      });
      const looser: [Locator, Change][] = [
        [main.locator('input[value="never"]'), (stop) => stop.press('Space')],
        [stepRow(page, 'recheck').getByRole('combobox'), (select) => select.selectOption('never')],
        [stepRow(page, 'criticalFixRounds').locator('input[value="0"]'), (rounds) => rounds.press('Space')],
      ];
      // oxlint-disable-next-line no-await-in-loop -- one page takes the controls in turn
      for (const [control, change] of looser) await asksInPlace(page, control, change);
    });

for (const width of [390, 1280])
  test(`settings: the branch rules are read from the host by the button alone, and no row moves, at ${String(width)} px`, async ({
    page,
  }) => {
    const { branchRules } = ProjectBranchRules.parse(recordedRead('project-branch-rules.json'));
    let asked = 0;
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
    await viewWith(
      page,
      {
        'GET /api/settings': () => [200, settingsRead],
        'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', workMode: 'off' }], findings: [] }],
        'POST /api/branch-rules': () => {
          asked += 1;
          return [200, { read: { ...branchRules, at: '2026-12-10T11:50:00.000Z' } }];
        },
      },
      '/settings/review?key=branchRules',
    );
    const table = page.getByRole('group', { name: 'Branch rules of acme/site' });
    const checks = table.getByRole('group', { name: 'branchRules.requiredChecks', exact: true });
    await expect(checks).toContainText('The host requires');
    const ask = page.getByRole('button', { name: 'Read from the host' });
    await ask.scrollIntoViewIfNeeded();
    expect(asked).toBe(0);
    await unmoved(page, async () => {
      await ask.click();
      await expect(checks).toContainText('In force: test, license. CedarLoom and the host differ.');
    });
    await expect(table.getByRole('group', { name: 'branchRules.pathLimits', exact: true })).toContainText(
      'Not readable',
    );
    expect(asked).toBe(1);
    await page.getByRole('button', { name: /^Notes on the host's rules/ }).click();
    await expect(page.getByText('This login may not read: classic branch protection')).toBeVisible();
    await fits(page);
    await accessibleWhole(page);
  });

test('settings: a limit is none or a number in one control, saved only with its number, and a switch writes false or a value', async ({
  page,
}) => {
  const sent = await editedSettings(page, '/settings/limits');
  const waits = page.getByRole('group', { name: 'caps.waits', exact: true });
  const waitsFor = waits.getByRole('combobox');
  await expect(waits.getByRole('spinbutton')).toHaveValue('24');
  await waitsFor.selectOption('No limit');
  await expect(waits).toContainText('Set here');
  await expect(waits.getByRole('spinbutton')).toBeDisabled();
  await waitsFor.selectOption('At most');
  await expect(waits.getByRole('spinbutton')).toHaveValue('24');
  await expect(waits).toContainText('Default');
  await page.goto(new URL('/settings/auto', target.url).href);
  const hours = page.getByRole('group', { name: 'mergeHours', exact: true }).last();
  await hours.getByRole('switch').press('Space');
  await expect(hours.getByRole('switch')).toBeChecked();
  await accessible(page);
  await hours.getByRole('textbox').fill('22:00-06:00');
  await hours.getByRole('textbox').press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(sent).toEqual([
    { path: ['caps', 'waits'], scope: 'user', value: false },
    { path: ['caps', 'waits'], scope: 'user', value: null },
    { path: ['mergeHours'], scope: 'user', value: '22:00-06:00' },
  ]);
  await page.goto(new URL('/settings/limits', target.url).href);
  const workers = page.getByRole('group', { name: 'maxWorkers', exact: true }).first();
  const limit = workers.getByRole('spinbutton');
  await expect(limit).toBeDisabled();
  await unmoved(page, async () => {
    await workers.getByRole('combobox').selectOption('At most');
    await expect(workers).toContainText('Not saved yet');
  });
  await expect(limit).toHaveValue('');
  await limit.press('Enter');
  await expect(limit).toBeVisible();
  expect(sent).toHaveLength(3);
  await limit.fill('4');
  await limit.press('Enter');
  await expect(workers).toContainText('Set here');
  expect(sent.slice(3)).toEqual([{ path: ['maxWorkers'], scope: 'user', value: 4 }]);
});

test('settings: a limit of this computer is saved in host.json and undone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  // Rarely needed: its address opens the fold.
  const sent = await editedSettings(page, '/settings/computer?key=cpu.holdPct');
  const host = page.getByRole('group', { name: 'This computer', exact: true });
  const hold = host.getByRole('group', { name: 'cpu.holdPct', exact: true });
  await expect(hold).toContainText('Default');
  await expect(hold.getByRole('spinbutton')).toHaveValue('85');
  await hold.getByRole('spinbutton').fill('90');
  await hold.getByRole('spinbutton').press('Enter');
  await expect(hold).toContainText('Set here');
  await fits(page);
  // The sticky status line can cover part of a row's button at the window's end, which axe counts against its size.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await accessible(page);
  await page.getByRole('button', { name: 'Undo: cpu.holdPct' }).press('Enter');
  await expect(hold.getByRole('spinbutton')).toHaveValue('85');
  await page.goto(new URL('/settings/limits?key=usage.enabled', target.url).href);
  const usage = host.getByRole('group', { name: 'usage.enabled', exact: true });
  await usage.getByRole('combobox').selectOption('Off');
  await question(page).getByRole('button', { name: 'Turn it off' }).click();
  await expect(usage).toContainText('Set here');
  expect(sent).toEqual([
    { path: ['cpu', 'holdPct'], scope: 'host', value: 90 },
    { path: ['cpu', 'holdPct'], scope: 'host', value: null },
    { path: ['usage', 'enabled'], scope: 'host', value: false },
  ]);
});

test('settings: a host.json the watcher refuses says why, and shows nothing that could write over it', async ({
  page,
}) => {
  const error = 'host.json cpu.hardPct must be at least cpu.holdPct';
  const refused = { ...settingsRead, host: { ...settingsRead.host, error } };
  await viewWith(page, { 'GET /api/settings': () => [200, refused] }, '/settings/computer');
  const host = page.getByRole('group', { name: 'This computer', exact: true });
  await expect(host.getByRole('alert')).toContainText(error);
  await expect(host.getByRole('alert')).toContainText(settingsRead.host.file);
  await expect(host.getByRole('spinbutton')).toHaveCount(0);
  await expect(host.getByRole('switch')).toHaveCount(0);
});

test('settings: a token source and a secret list are each saved whole by their Save button', async ({ page }) => {
  const sent = await settingsWith(
    page,
    [
      [200, settingsRead],
      [200, settingsRead],
    ],
    '/settings/sessions?key=workers.tokens.github',
  );
  const github = page.getByRole('group', { name: 'workers.tokens.github' });
  await github.getByRole('combobox', { name: 'workers.tokens.github' }).selectOption('App');
  await github.getByLabel('Client ID of the app').fill('Iv1.example');
  await github.getByLabel('Private key of the app').selectOption('File');
  await github.getByLabel('Path of the file').fill('ghp_example');
  await expect(github.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await github.getByLabel('Path of the file').fill('/keys/app.pem');
  await accessible(page);
  await github.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  const value = { app: { client: 'Iv1.example', key: { file: '/keys/app.pem' } } };
  expect(sent).toEqual([{ path: ['workers', 'tokens', 'github'], scope: 'user', value }]);
  await page.goto(new URL('/settings/computer', target.url).href);
  const command = page.getByRole('group', { name: 'notify.command' });
  const item = command.getByLabel('New item for notify.command');
  await item.fill('/usr/bin/curl');
  await item.press('Enter');
  await item.fill('-d');
  await item.press('Enter');
  await command.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(sent[1]).toEqual({ path: ['notify', 'command'], scope: 'user', value: ['/usr/bin/curl', '-d'] });
});

test('a topic of Settings: Undo takes a switch out of the config where it held none, else switches it back', async ({
  page,
}) => {
  const sent: unknown[] = [];
  let state = { on: false, layer: 'default' };
  const read = () => {
    const { features, ...rest } = featuresOf(false, 'default');
    return { ...rest, features: { ...features, judge: { ...features.judge, ...state } } };
  };
  await viewWith(
    page,
    {
      'GET /api/features': () => [200, read()],
      'GET /api/settings': () => [200, settingsRead],
      'POST /api/features/switch': (request) => {
        sent.push(request.postDataJSON());
        state = { on: !state.on, layer: 'user' };
        return [200, { ...read(), findings: [] }];
      },
      'POST /api/settings': (request) => {
        sent.push(request.postDataJSON());
        state = { on: false, layer: 'default' };
        return [200, settingsRead];
      },
    },
    '/settings/improve',
  );
  const judge = page.getByRole('group', { name: / features\.judge$/ });
  const toggle = judge.getByRole('switch', { name: 'judge' });
  const undo = page.getByRole('button', { name: 'Undo: judge' });
  await turnOn(page, toggle, toggle);
  await undo.click();
  await expect(toggle).not.toBeChecked();
  await turnOn(page, toggle, toggle);
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await turnOn(page, toggle, undo);
  await expect(undo).toHaveCount(0);
  const change = { feature: 'judge', scope: 'user' };
  expect(sent).toEqual([
    { ...change, on: true },
    { path: ['features', 'judge'], scope: 'user', value: null },
    { ...change, on: true },
    // Off is the default, so switching back to it takes the switch out.
    { path: ['features', 'judge'], scope: 'user', value: null },
    { ...change, on: true },
  ]);
});

test('the Suggestions tab picks agents via sub-tabs with differing counts, edits inputs in place, and asks before a looser write', async ({
  page,
}) => {
  const sent = await editableConfig(page);
  // The page also has the settings' own rows.
  const suggested = page.locator('.config-agent-tabs');
  const agentsList = page.getByRole('tablist', { name: 'Agents' });
  await accessibleInBoth(page);
  await suggested
    .getByRole('group', { name: 'features.judge' })
    .getByRole('button', { name: 'Set recommended for features.judge' })
    .click();
  await expect(suggested.getByRole('group', { name: 'features.judge' }).getByRole('switch')).not.toBeChecked();
  await suggested.getByRole('group', { name: 'mode' }).getByRole('combobox').selectOption('"here"');
  const days = suggested.getByRole('group', { name: 'daysKept' });
  await days.getByRole('textbox').fill('7');
  await days.getByRole('textbox').press('Enter');
  await question(page).getByRole('button', { name: 'Change to 7' }).click();
  await expect(question(page)).toHaveCount(0);
  const kaizen = suggested.getByRole('group', { name: 'features.kaizen' });
  await kaizen.getByRole('button', { name: 'Set recommended for features.kaizen' }).click();
  await expect(kaizen.getByRole('switch')).not.toBeChecked();
  await kaizen.getByRole('switch').click();
  await accessibleInBoth(page);
  await question(page).getByRole('button', { name: 'Keep it off' }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(agentsList.getByRole('tab', { name: /claude-code/ })).toHaveText('claude-code0');
  await agentsList.getByRole('tab', { name: /opencode/ }).click();
  await expect(suggested.getByRole('group', { name: 'installed' }).getByRole('button', { name: 'Copy' })).toBeVisible();
  expect(sent).toEqual([
    { path: '/api/features/switch', body: { feature: 'judge', scope: 'user', on: false } },
    { path: '/api/settings', body: { path: ['mode'], scope: 'user', value: 'here' } },
    { path: '/api/settings', body: { path: ['daysKept'], scope: 'user', value: 7 } },
    { path: '/api/features/switch', body: { feature: 'kaizen', scope: 'user', on: false } },
  ]);
});

test('the Suggestions tab Set all recommended lists every change for the agent and applies them once confirmed, and Undo takes all back', async ({
  page,
}) => {
  const sent = await editableConfig(page);
  await page.getByRole('button', { name: 'Set all recommended' }).click();
  const confirm = sidePane(page, 'Set all recommended');
  expect(sent).toEqual([]);
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Apply all (4)' }).click();
  await expect(page.getByText('Applied 4 recommended settings for claude-code.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set all recommended' })).toBeDisabled();
  await page.getByRole('button', { name: 'Undo: claude-code' }).click();
  const undo = sidePane(page, 'Confirm the change');
  await expect(undo).toContainText('cedarloom config set --scope user features.kaizen null');
  await undo.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('button', { name: 'Set all recommended' })).toBeEnabled();
  expect(sent).toEqual([
    { path: '/api/features/switch', body: { feature: 'judge', scope: 'user', on: false } },
    { path: '/api/features/switch', body: { feature: 'kaizen', scope: 'user', on: false } },
    { path: '/api/settings', body: { path: ['mode'], scope: 'user', value: 'here' } },
    { path: '/api/settings', body: { path: ['daysKept'], scope: 'user', value: 7 } },
    { path: '/api/settings', body: { path: ['features', 'judge'], scope: 'user', value: null } },
    { path: '/api/settings', body: { path: ['features', 'kaizen'], scope: 'user', value: null } },
    { path: '/api/settings', body: { path: ['mode'], scope: 'user', value: null } },
    { path: '/api/settings', body: { path: ['daysKept'], scope: 'user', value: null } },
  ]);
});

test('the models topic edits model roles in the user config', async ({ page }) => {
  const sent: [string, unknown][] = [];
  await viewWith(
    page,
    {
      'GET /api/agents': () => [200, agentsRead],
      'GET /api/settings': () => [200, settingsRead],
      'POST /api/settings': () => [200, settingsRead],
    },
    '/settings/models',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  await expect(page.getByRole('group', { name: 'Review' })).toContainText('review-bot');
  await expect(page.getByRole('group', { name: 'Verify' })).toContainText('codex / gpt-6 / xhigh');
  await expect(page.getByRole('button', { name: /^Change [A-Z]/ })).toHaveCount(9);
  await expect(page.getByRole('group', { name: 'Light tasks' })).toContainText('Default');
  await accessibleInBoth(page);

  await page.getByRole('button', { name: 'Change Light tasks' }).click();
  const light = sidePane(page, 'Light tasks');
  await light.getByRole('combobox', { name: 'In the user config' }).selectOption('Grade');
  await light.getByRole('combobox', { name: 'Grade', exact: true }).selectOption('fast');
  await light.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved. It holds for tasks that start from now on.');
  await expect(light).toHaveCount(0);
  // One risk of a role gets another model than the others.
  const build = page.getByRole('group', { name: 'Build', exact: true });
  await expect(build.getByRole('checkbox', { name: 'Different per risk' })).toBeChecked();
  await build.getByRole('combobox', { name: 'Low', exact: true }).selectOption('Fast');
  await expect(build.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/settings', { path: ['models', 'light'], scope: 'user', value: 'fast' }],
    ['/api/settings', { path: ['models', 'build'], scope: 'user', value: { low: 'fast' } }],
  ]);
});

// What another level would have done: two of seven decisions otherwise, and 41 that cannot be compared.
const replayed = Object(recordedRead('choices-as.json'));

// The topic of what runs without asking, with the autonomy group of a user config, and what it watches, that a POST changes as `cedarloom config set` does, and
// the bodies it was sent.
const autonomyWith = async (page: Page, autonomy: object, watched: object = {}) => {
  const sent: unknown[] = [];
  let user = { ...settingsRead.values.user, ...watched, autonomy };
  const read = (): Reply => [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  await viewWith(
    page,
    {
      ...linked,
      'GET /api/settings': read,
      'POST /api/settings': (request) => {
        const { path, value }: { path: string[]; value: unknown } = request.postDataJSON();
        sent.push({ path: path.join('.'), value });
        user = { ...user };
        let holder: Record<string, unknown> = user;
        for (const key of path.slice(0, -1)) {
          const next: Record<string, unknown> = { ...Object(holder[key]) };
          holder[key] = next;
          holder = next;
        }
        const last = path.at(-1) ?? '';
        if (value === null) delete holder[last];
        else holder[last] = value;
        return read();
      },
      'GET /api/choices/as': (request) => [200, { ...replayed, as: new URL(request.url()).searchParams.get('as') }],
    },
    '/settings/auto',
  );
  return { sent, set: (next: object) => (user = { ...user, autonomy: next }) };
};

// The row of the action `name`, whose stops or answers are radio buttons.
const actionRow = (page: Page, name: string, key = 'autonomy.actions'): Locator =>
  page.getByRole('group', { name: `${key}.${name}`, exact: true });

// Presses on the stop `from` of a slider and moves to `to`, a little past its middle, without letting go.
const dragTo = async (page: Page, from: Locator, to: Locator): Promise<void> => {
  await from.scrollIntoViewIfNeeded();
  const [start, end] = [await boxOf(from), await boxOf(to)];
  const y = start.y + start.height / 3;
  await page.mouse.move(start.x + start.width / 2, y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x + end.width) / 2, y);
  await page.mouse.move(end.x + end.width / 2 + 4, y);
};

for (const [way, change] of Object.entries({
  'a drag': async (page: Page, from: Locator, to: Locator) => {
    await dragTo(page, from, to);
    await page.mouse.up();
  },
  'a tap': (_page: Page, _from: Locator, to: Locator) => to.click(),
  'an arrow key': (_page: Page, from: Locator) => from.press('ArrowLeft'),
}))
  test(`autonomy: ${way} on a slider writes the whole row of its stop`, async ({ page }) => {
    const { sent } = await autonomyWith(page, { level: 'medium' });
    const row = actionRow(page, 'questions');
    // A scroll sticks the topics to the top, which is no move of the slider's.
    await stopOf(row, 'Medium').scrollIntoViewIfNeeded();
    await unmoved(
      page,
      async () => {
        await change(page, stopOf(row, 'Medium'), stopOf(row, 'Low'));
        await expect(row).toContainText('Saved. Decide worker questions: Low risk.');
      },
      '.setting-line-state, .setting-line-said',
    );
    await expect(stopOf(row, 'Low')).toBeChecked();
    await expect(stopOf(row, 'Low')).toBeFocused();
    expect(sent).toEqual([{ path: 'autonomy.actions.questions', value: { upTo: 'low' } }]);
  });

test('autonomy: a drag only previews, and one that is given up writes nothing', async ({ page }) => {
  const { sent } = await autonomyWith(page, { level: 'medium' });
  const row = actionRow(page, 'merge');
  const [medium, low] = [stopOf(row, 'Medium'), stopOf(row, 'Low')];
  const previewed = row.locator('.stop[data-shown]');
  await dragTo(page, medium, low);
  await expect(previewed).toHaveText('Low');
  await expect(medium).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(previewed).toHaveCount(0);
  await page.mouse.up();
  await expect(medium).toBeChecked();

  // Back to where it began.
  await dragTo(page, medium, low);
  const { x, y, width, height } = await boxOf(medium);
  await page.mouse.move(x + width / 2, y + height / 3);
  await page.mouse.up();

  // A scroll takes the pointer from a touch. The mouse's id is the browser's to choose, so it is read from the drag.
  const track = row.locator('.stop-track');
  const held = await track.evaluateHandle((element) => {
    const ids: number[] = [];
    element.addEventListener('gotpointercapture', (event) => {
      if (event instanceof PointerEvent) ids.push(event.pointerId);
    });
    return ids;
  });
  await dragTo(page, medium, low);
  await track.evaluate((element, [pointerId]) => {
    if (pointerId === undefined || !element.hasPointerCapture(pointerId)) throw new Error('the drag holds no pointer');
    element.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId }));
  }, held);
  await expect(previewed).toHaveCount(0);
  await page.mouse.up();
  await expect(medium).toBeChecked();
  await expect(question(page)).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('autonomy: a looser stop asks, critical in red, and the way back, telling and Undo write what they say', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium' });
  const row = actionRow(page, 'cappedStop');
  const ask = question(page);
  await expect(row.getByRole('radio')).toHaveCount(3);
  await expect(row).toContainText('From the level');
  await stopOf(row, 'Critical').click();
  await expect(ask).toContainText('Continue after a cap: Every risk, critical too.');
  await expect(ask).toContainText('Critical work is included.');
  await expect(stopOf(row, 'Medium')).toBeChecked();
  await expect(stopOf(row, 'Critical')).toBeFocused();
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Keep as it is' }).click();
  await expect(stopOf(row, 'Critical')).toBeFocused();
  await stopOf(row, 'Critical').click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(row.getByText('Saved. Continue after a cap: Every risk, critical too.')).toBeFocused();
  await expect(row).toContainText('Set here');

  await row.getByRole('button', { name: 'More: Continue after a cap' }).click();
  await row.getByRole('switch', { name: 'Tells you each time' }).click();
  await expect(ask).toContainText('Continue after a cap: Every risk, critical too, without telling you.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(row).toContainText('Alone at every risk, critical too, and only logs it.');
  await fits(page);
  await row.getByRole('button', { name: 'Back to the inherited value: autonomy.actions.cappedStop' }).click();
  await expect(row.getByText('Saved. Continue after a cap follows the level.')).toBeFocused();
  await page.getByRole('button', { name: 'Undo: autonomy.actions' }).click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Taken back. Continue after a cap')).toBeVisible();
  await expect(stopOf(row, 'Critical')).toBeChecked();
  // axe reads a target half under a sticky bar as too small.
  await accessibleWhole(page);
  expect(sent).toEqual([
    { path: 'autonomy.actions.cappedStop', value: { upTo: 'critical' } },
    { path: 'autonomy.actions.cappedStop', value: { upTo: 'critical', answer: 'allow' } },
    { path: 'autonomy.actions.cappedStop', value: null },
    { path: 'autonomy.actions.cappedStop', value: { upTo: 'critical', answer: 'allow' } },
  ]);
});

test('autonomy: an action judged at one risk is Ask, Tell or Do, and what no level reaches is folded', async ({
  page,
}) => {
  const { sent } = await autonomyWith(page, { level: 'full', actions: { closes: 'ask' } });
  const closes = actionRow(page, 'closes');
  await expect(closes.getByRole('radio')).toHaveCount(3);
  await stopOf(closes, 'Do').click();
  await expect(question(page)).toContainText('Close finished issues: Do.');
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  // The row shows the answer before the save is sent.
  await expect(page.getByText('Saved. Close finished issues: Do.')).toBeVisible();
  await expect(stopOf(closes, 'Do')).toBeChecked();
  await expect(actionRow(page, 'release')).toHaveCount(0);
  await page.getByRole('button', { name: /^Only when you allow it/ }).click();
  await expect(stopOf(actionRow(page, 'release'), 'Ask')).toBeChecked();
  expect(sent).toEqual([{ path: 'autonomy.actions.closes', value: 'allow' }]);
});

test('autonomy: a looser level asks with its past decisions while the old one stays chosen, and a stricter one saves at once', async ({
  page,
}) => {
  const levels = { careful: { questions: { upTo: 'low', answer: 'allow' } } };
  const { sent } = await autonomyWith(page, { level: 'medium', levels });
  const level = (name: string) => stopOf(page.getByRole('radiogroup', { name: /autonomy\.level$/ }), name);
  const replay = page.getByRole('region', { name: 'What would have happened?' });
  const ask = question(page);
  await expect(replay).toContainText('Pick another level');
  await unmoved(page, async () => {
    await level('Medium').press('ArrowDown');
    await expect(ask).toContainText('41 could not be compared.');
  });
  await expect(level('High')).toBeFocused();
  await expect(level('Medium')).toBeChecked();
  await expect(replay).toContainText(
    /With High, 2 of the 7 decisions .*: 2 with Ask, 0 with Tell, 0 with Do\. 41 decisions cannot be compared/,
  );
  await expect(replay.getByRole('listitem').first()).toContainText('Merges by itself at Medium: Ask instead of Tell');
  await expect(replay.getByRole('link', { name: 'acme/app#45' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/46',
  );
  // The arrow keys go on to the next level.
  await level('High').press('ArrowDown');
  await expect(ask).toContainText('Critical work is included.');
  await page.keyboard.press('Escape');
  await expect(replay).toContainText('Pick another level');
  expect(sent).toEqual([]);

  await level('None').click();
  await expect(page.getByText('Saved. The level is None.')).toBeVisible();
  await expect(level('None')).toBeFocused();
  await level('careful').click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. The level is careful.')).toBeFocused();
  await expect(actionRow(page, 'questions')).toContainText('Alone at low risk, and only logs it.');
  expect(sent).toEqual([
    { path: 'autonomy.level', value: 'none' },
    { path: 'autonomy.level', value: 'careful' },
  ]);
});

for (const language of ['en', 'de'])
  for (const width of [390, 1280])
    test(`settings: the question fits beside its row, moves nothing and is left by keyboard, at ${String(width)} px in ${language}`, async ({
      page,
    }) => {
      // Eight scans of a whole topic.
      test.slow();
      await page.setViewportSize({ width, height: 844 });
      await inLanguage(page, language);
      const { sent } = await autonomyWith(page, { level: 'medium' });
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      const mode = page.getByRole('group', { name: 'workerPermissionMode', exact: true }).last();
      const controls: [string, Locator, Change][] = [
        ['auto', page.locator('.autonomy-level input[value="full"]'), (level) => level.press('Space')],
        ['auto', actionRow(page, 'questions').locator('input[value="high"]'), (stop) => stop.press('Space')],
        ['auto', actionRow(page, 'closes').locator('input[value="notify"]'), (answer) => answer.press('Space')],
        ['sessions', mode.getByRole('combobox'), (select) => select.selectOption('bypassPermissions')],
      ];
      for (const [topic, control, change] of controls) {
        /* oxlint-disable no-await-in-loop -- one page takes the controls in turn */
        await page.goto(new URL(`/settings/${topic}`, target.url).href);
        await asksInPlace(page, control, change);
        /* oxlint-enable no-await-in-loop */
      }
      expect(sent).toEqual([]);
    });

test('autonomy: the actions of a watched organization have the same rows, and a pick, a list and Undo write them whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium' }, { owners: { acme: { workMode: 'maintain' } } });
  // What a project or organization is allowed lies under the connections.
  await page.goto(new URL('/settings/connect', target.url).href);
  const key = 'owners.acme.autonomy.actions';
  const actions = page.getByRole('group', { name: key, exact: true });
  await actions.getByRole('button', { name: `Change ${key}` }).press('Enter');
  const row = actionRow(page, 'questions', key);
  await expect(stopOf(row, 'Medium')).toBeChecked();
  await stopOf(row, 'High').click();
  const ask = question(page);
  await expect(ask).toContainText('Decide worker questions: Up to high risk.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  // The row reads so before the save ends, whose line then takes the focus and with it a key pressed meanwhile.
  await expect(page.getByText('Saved. Decide worker questions: Up to high risk.')).toBeFocused();
  await expect(row).toContainText('Set here');

  await actions.getByRole('button', { name: 'More: Start other workflows' }).press('Enter');
  const block = actions.getByRole('group', { name: 'Start other workflows: always ask about these' });
  await block.getByRole('button', { name: `Add a row to ${key}.dispatch.block` }).click();
  await expect(block.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await block.getByRole('textbox').fill('deploy.yml');
  await fits(page);
  await accessibleWhole(page);
  await block.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved. Start other workflows has its lists changed.')).toBeFocused();
  await page.getByRole('button', { name: `Undo: ${key}` }).click();
  await expect(page.getByText('Taken back. Start other workflows')).toBeVisible();
  await expect(block.getByRole('textbox')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await accessibleWhole(page);
  const questions = { upTo: 'high' };
  expect(sent).toEqual([
    { path: key, value: { questions } },
    { path: key, value: { questions, dispatch: { block: [{ workflow: 'deploy.yml' }] } } },
    { path: key, value: { questions } },
  ]);
});

test('autonomy: an own level is added by its name, gets its answers in the same rows and is removed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium' });
  const name = page.getByRole('textbox', { name: 'Name of the new level' });
  await name.fill('high');
  await name.press('Enter');
  await expect(page.getByText('high cannot be the name of a level')).toBeVisible();
  await name.fill('careful');
  await name.press('Enter');
  const ask = question(page);
  const level = page.getByRole('group', { name: 'careful', exact: true });
  const row = actionRow(page, 'questions', 'autonomy.levels.careful');
  await expect(stopOf(row, 'Never')).toBeChecked();
  await stopOf(row, 'Low').click();
  await expect(ask).toContainText('careful: Decide worker questions: Low risk.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(row).toContainText('Set here');
  await fits(page);
  await accessibleInBoth(page);
  await level.getByRole('button', { name: 'Remove careful from autonomy.levels' }).click();
  await expect(page.getByText('Saved. careful: The level is removed.')).toBeVisible();
  await expect(level).toHaveCount(0);
  expect(sent).toEqual([
    { path: 'autonomy.levels.careful', value: {} },
    { path: 'autonomy.levels.careful', value: { questions: { upTo: 'low' } } },
    { path: 'autonomy.levels.careful', value: null },
  ]);
});

const PROJECT_LIMITS = '/settings/limits?place=acme%2Fapp';
const rowOf = (page: Page, key: string): Locator =>
  page.getByRole('main').getByRole('group', { name: key, exact: true });

for (const [language, words] of Object.entries({
  en: { share: 'Share with the team', keep: 'Keep it only for me', write: 'Write it to the file' },
  de: { share: 'Mit dem Team teilen', keep: 'Nur für mich behalten', write: 'In die Datei schreiben' },
}))
  for (const width of [390, 1280])
    test(`project: a limit is shared by the keyboard and taken back, and nothing moves, at ${String(width)} px in ${language}`, async ({
      page,
    }) => {
      test.slow();
      await page.setViewportSize({ width, height: 844 });
      await inLanguage(page, language);
      const { answers, sent } = shareAnswers();
      await viewWith(page, answers, PROJECT_LIMITS);
      const share = rowOf(page, 'maxWorkers').getByRole('button', { name: words.share });
      const undo = page.locator('.setting-line-said > button');
      const asked = page.locator('.setting-question');
      await share.focus();
      await unmoved(page, async () => {
        await page.keyboard.press('Enter');
        await expect(asked.getByRole('button', { name: words.keep })).toBeFocused();
      });
      await questionFits(page, asked);
      await accessibleWhole(page);
      await page.keyboard.press('Escape');
      await expect(share).toBeFocused();
      expect(sent).toEqual([]);
      await page.keyboard.press('Enter');
      await unmoved(
        page,
        async () => {
          await asked.getByRole('button', { name: words.write }).press('Enter');
          await expect(undo).toBeVisible();
        },
        '.setting-line-where',
      );
      // The user's own value stays as it is.
      const written = { path: ['limits', 'maxWorkers'], scope: 'project' };
      expect(sent).toEqual([{ ...written, value: 3 }]);
      await fits(page);
      await accessibleWhole(page);
      await unmoved(
        page,
        async () => {
          await undo.press('Enter');
          await expect(share).toBeVisible();
        },
        '.setting-line-where',
      );
      expect(sent.slice(1)).toEqual([{ ...written, value: null }]);
    });

test('project: a shared limit says until when it holds only for the user, whose own value goes once the file is merged', async ({
  page,
}) => {
  const { answers, sent, commit, merge } = shareAnswers();
  await viewWith(page, answers, PROJECT_LIMITS);
  const workers = rowOf(page, 'maxWorkers');
  await expect(workers).toContainText('Set here, only for you');
  await workers.getByRole('button', { name: /^Share with the team/ }).click();
  await question(page).getByRole('button', { name: 'Write it to the file' }).click();
  await expect(page.getByRole('status')).toHaveText('Written to cedarloom.json. Commit it to share it.');
  await page.reload();
  await expect(workers).toContainText('Set here and in cedarloom.json · not committed');
  commit();
  await page.reload();
  await expect(workers).toContainText('Set here and in cedarloom.json · not merged yet');
  expect(sent).toHaveLength(1);
  merge();
  await page.reload();
  await expect(workers).toContainText('From cedarloom.json');
  expect(sent.slice(1)).toEqual([{ repo: 'acme/app', setting: 'maxWorkers', value: null }]);
});

test('project: what cedarloom.json may not hold has no button and says why, and without a local copy the button does', async ({
  page,
}) => {
  await viewWith(page, shareAnswers().answers, PROJECT_LIMITS);
  await expect(rowOf(page, 'maxOpenPullRequests')).toContainText('cedarloom.json can only make things stricter.');
  await expect(rowOf(page, 'maxTokensPerWeek')).toContainText('cedarloom.json cannot hold this.');
  await expect(page.getByRole('main').getByRole('button', { name: /^Share with the team/ })).toHaveCount(1);
  await viewWith(page, shareAnswers({ cloned: false }).answers, PROJECT_LIMITS);
  await expect(
    rowOf(page, 'maxWorkers').getByRole('button', { name: 'Share with the team: no copy on this computer' }),
  ).toBeDisabled();
});

test('settings: approve plans first writes the class, and a looser choice asks first', async ({ page }) => {
  const { sent } = await autonomyWith(page, { level: 'medium' });
  const choice = page.getByRole('combobox', { name: 'Approve plans first' });
  await expect(choice).toHaveValue('never');
  await expect(choice.getByRole('option')).toHaveText([
    'Never',
    'Only critical risk',
    'From high risk',
    'From medium risk',
    'Always',
  ]);
  // More waits for the owner, so it saves at once.
  await choice.selectOption('Always');
  await expect.poll(() => sent).toEqual([{ path: 'autonomy.approvePlans', value: 'low' }]);
  await choice.selectOption('Only critical risk');
  await question(page).getByRole('button', { name: 'Change to Only critical risk' }).click();
  await expect.poll(() => sent.slice(1)).toEqual([{ path: 'autonomy.approvePlans', value: 'critical' }]);
});

test('project: approve plans first names where its class comes from and writes it for the project', async ({
  page,
}) => {
  const { answers, sent } = shareAnswers();
  await viewWith(page, answers, '/settings/auto?place=acme%2Fapp');
  const row = rowOf(page, 'autonomy.approvePlans');
  await expect(row).toContainText('Default');
  await row.getByRole('combobox').selectOption('From high risk');
  await expect(row).toContainText('Set here');
  expect(sent).toEqual([{ repo: 'acme/app', setting: 'autonomy.approvePlans', value: 'high' }]);
  await row.getByRole('combobox').selectOption('Only critical risk');
  await question(page).getByRole('button', { name: 'Change to Only critical risk' }).click();
  await expect
    .poll(() => sent.slice(1))
    .toEqual([{ repo: 'acme/app', setting: 'autonomy.approvePlans', value: 'critical' }]);
});

test('autonomy: a stop asked about is not written once the actions changed elsewhere', async ({ page }) => {
  const { sent, set } = await autonomyWith(page, { level: 'medium' });
  await stopOf(actionRow(page, 'questions'), 'High').click();
  set({ level: 'medium', actions: { closes: 'ask' } });
  await page.evaluate(() => {
    const channel = new BroadcastChannel('cedarloom-events');
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
    channel.postMessage('settings.changed');
    channel.close();
  });
  await expect(page.getByText('This changed elsewhere meanwhile, so nothing was saved. Pick again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make the change' })).toBeDisabled();
  expect(sent).toEqual([]);

  // Also a change the page has not read yet.
  await page.getByRole('button', { name: 'Keep as it is' }).click();
  await stopOf(actionRow(page, 'questions'), 'High').click();
  set({ level: 'medium', actions: { closes: 'allow' } });
  await page.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('This changed elsewhere meanwhile, so nothing was saved. Pick again.')).toBeVisible();
  expect(sent).toEqual([]);
});

const testedSender = (name: string, failed: string | null): Reply => [
  200,
  { name, url: `http://127.0.0.1:4318/hooks/${name}`, failed },
];

const hooksRead: Reply = [
  200,
  {
    senders: [
      { name: 'ci', url: 'http://127.0.0.1:4318/hooks/ci', repo: 'acme/app' },
      { name: 'backup', url: 'http://127.0.0.1:4318/hooks/backup', repo: 'acme/app' },
    ],
  },
];

test('computer: a test notice shows for each place whether it was sent, and the line that removes CedarLoom', async ({
  page,
}) => {
  const places = [
    { to: 'desktop', failed: null },
    { to: 'command', failed: 'exit 3' },
  ];
  await viewWith(
    page,
    { 'GET /api/settings': () => [200, settingsRead], 'POST /api/notify/test': () => [200, { places }] },
    '/settings/computer',
  );
  await page.getByRole('button', { name: 'Send a test notice' }).click();
  await expect(page.getByText('desktop: sent')).toBeVisible();
  await expect(page.getByText('command: not sent: exit 3')).toBeVisible();
  await expect(page.getByText('cedarloom uninstall')).toBeVisible();
  await accessibleInBoth(page);
});

test('connect: each sender of webhooks shows its address to copy, and its test passes or fails', async ({ page }) => {
  // A browser lets a test read its clipboard only in Chromium.
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (value) => {
      document.documentElement.dataset['copied'] = value;
    };
  });
  await viewWith(
    page,
    {
      'GET /api/settings': () => [200, settingsRead],
      'GET /api/hooks': () => hooksRead,
      'POST /api/hooks/ci/test': () => testedSender('ci', null),
      'POST /api/hooks/backup/test': () => testedSender('backup', 'not listening for backup'),
    },
    '/settings/connect',
  );
  await page.getByRole('button', { name: 'Test ci' }).click();
  await expect(page.getByText('ci: passed, the watcher listens at this address.')).toBeVisible();
  await page.getByRole('button', { name: 'Test backup' }).click();
  await expect(page.getByText('backup: failed: not listening for backup')).toBeVisible();
  await page
    .getByText('http://127.0.0.1:4318/hooks/ci', { exact: true })
    .locator('..')
    .getByRole('button', { name: 'Copy' })
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-copied', 'http://127.0.0.1:4318/hooks/ci');
  await accessibleInBoth(page);
});

test('an app that only reads shows the addresses and the removal line, but no tests', async ({ page }) => {
  const answers = {
    'GET /api/session': (): Reply => [200, { csrf: 'csrf', readOnly: true }],
    'GET /api/settings': (): Reply => [200, settingsRead],
    'GET /api/hooks': () => hooksRead,
  };
  await viewWith(page, answers, '/settings/connect');
  await expect(page.getByText('http://127.0.0.1:4318/hooks/ci', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Test / })).toHaveCount(0);
  await viewWith(page, answers, '/settings/computer');
  await expect(page.getByText('cedarloom uninstall')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send a test notice' })).toHaveCount(0);
});

const MIGRATION = {
  changes: ['cedarloom.json: repos.acme/site.workMode: "fix" → "maintain"'],
  backups: ['/srv/sample/cedarloom.json.bak'],
  refused: [],
};
const REFUSED = { code: 'command.failed', params: { command: 'cedarloom config show', exitCode: 1, message: null } };

test('a refused config shows what the rewrite changes, and Settings writes it only after the yes', async ({ page }) => {
  let rewritten = false;
  await viewWith(
    page,
    {
      'GET /api/settings': () => (rewritten ? [200, settingsRead] : [502, REFUSED]),
      'GET /api/config/migration': () => [200, MIGRATION],
      'POST /api/config/migrate': () => {
        rewritten = true;
        return [200, { output: 'written\n' }];
      },
    },
    '/settings',
  );
  const sent = postedPaths(page);
  const main = page.getByRole('main');
  await expect(main).toContainText('repos.acme/site.workMode');
  await expect(main).toContainText('cedarloom.json.bak');
  await accessibleInBoth(page);
  expect(sent).toEqual([]);
  await main.getByRole('button', { name: 'Rewrite the config' }).click();
  await expect(main).not.toContainText('repos.acme/site.workMode');
  expect(sent).toEqual(['/api/config/migrate']);
});

test('the config check on Health shows the changes, without the button in an app that only reads', async ({ page }) => {
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }],
      'GET /api/setup': () => [200, { checks: [{ id: 'config', status: 'fail', text: 'user config: refused' }] }],
      'GET /api/config/migration': () => [200, MIGRATION],
    },
    '/health',
  );
  const main = page.getByRole('main');
  await expect(main).toContainText('repos.acme/site.workMode');
  await expect(main.getByRole('button', { name: 'Rewrite the config' })).toHaveCount(0);
});

test('a refused config that no rewrite mends names the file, the key and what is wrong', async ({ page }) => {
  const line = '/srv/sample/cedarloom.json: maxWorkers: must be a number';
  await viewWith(
    page,
    {
      'GET /api/settings': () => [502, REFUSED],
      'GET /api/config/migration': () => [200, { changes: [], backups: [], refused: [line] }],
    },
    '/settings',
  );
  const main = page.getByRole('main');
  await expect(main).toContainText(line);
  await expect(main.getByRole('button', { name: 'Rewrite the config' })).toHaveCount(0);
});

const SERVICES = [
  ['telegram', 'Telegram'],
  ['discord', 'Discord'],
  ['slack', 'Slack'],
] as const;

// The chat services as the app sees them: a connect waits with a code until `arrive`, which connects the service.
const chats = async (page: Page) => {
  const links: Record<string, { account: string }> = {};
  const sent: unknown[] = [];
  let pairing: Record<string, unknown> = { running: false, connected: false };
  await viewWith(
    page,
    {
      'GET /api/settings': () => [
        200,
        { ...settingsRead, values: { ...settingsRead.values, user: { ...settingsRead.values.user, chat: links } } },
      ],
      'GET /api/chat/pairing': () => [200, pairing],
      'GET /api/chat/slack-app': () => [200, { app: '{"display_information":{"name":"CedarLoom"}}' }],
      'POST /api/chat/pairing': (request) => {
        const body = ChatConnect.parse(request.postDataJSON());
        sent.push(body);
        const said = { code: 'ABCDEFGH23', bot: '@example_bot', reach: null };
        pairing = { running: true, service: body.service, said, connected: false };
        return [200, pairing];
      },
      'POST /api/chat/pairing/stop': () => {
        sent.push('stop');
        pairing = { running: false, connected: false };
        return [200, pairing];
      },
      'POST /api/chat/disconnect': (request) => {
        const { service } = ChatServiceBody.parse(request.postDataJSON());
        sent.push({ disconnect: service });
        delete links[service];
        return [200, { output: 'disconnected' }];
      },
    },
    '/settings/connect',
  );
  const arrive = (service: string) => {
    links[service] = { account: '4242' };
    pairing = { running: false, service, connected: true };
  };
  return { sent, arrive };
};

for (const [service, name] of SERVICES) {
  test(`connect: ${name} is cancelled, connected with its code and disconnected after a yes`, async ({ page }) => {
    const { sent, arrive } = await chats(page);
    const row = page.getByRole('group', { name, exact: true });
    const connect = async () => {
      await row.getByRole('button', { name: `Connect ${name}` }).click();
      await row.getByLabel('Full path of the token file').fill('/home/name/token');
      await row.getByRole('button', { name: 'Connect', exact: true }).click();
      await expect(row.getByText('ABCDEFGH23')).toBeVisible();
    };
    await expect(row.getByText('Not connected')).toBeVisible();
    await connect();
    await accessibleInBoth(page);
    await row.getByRole('button', { name: 'Cancel' }).click();
    await expect(row.getByRole('button', { name: `Connect ${name}` })).toBeVisible();

    await connect();
    arrive(service);
    await expect(row.getByText('Connected', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Send a test notice' })).toBeVisible();

    await row.getByRole('button', { name: `Disconnect ${name}` }).click();
    await expect(row.getByText(`Disconnect ${name}?`)).toBeVisible();
    await row.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(row.getByRole('button', { name: `Connect ${name}` })).toBeVisible();
    const body = { service, tokenFile: '/home/name/token' };
    expect(sent).toEqual([body, 'stop', body, { disconnect: service }]);
  });
}

test('connect: an app that only reads shows the state of each chat service alone', async ({ page }) => {
  await viewWith(
    page,
    {
      'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }],
      'GET /api/settings': () => [200, settingsRead],
    },
    '/settings/connect',
  );
  await expect(page.getByRole('group', { name: 'Telegram', exact: true }).getByText('Not connected')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(?:Connect|Disconnect) / })).toHaveCount(0);
});
