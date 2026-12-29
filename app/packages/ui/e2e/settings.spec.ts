import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  fits,
  target,
  accessible,
  type Reply,
  viewWith,
  accessibleInBoth,
  fitsEverywhere,
  fitsPhone,
  recordedRead,
  sidePane,
  unmoved,
  viewLink,
} from './fixtures.ts';
import { accessibleWhole, question, questionFits } from './setting-question.ts';
import { linked } from './page-fixtures.ts';
import { agentsRead, featuresOf, settingsRead } from './view-fixtures.ts';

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
  const judge = page.getByRole('group', { name: / features\.judge$/ });
  await accessibleInBoth(page);
  await unmoved(page, async () => {
    await judge.getByRole('switch', { name: 'judge' }).press('Space');
    await expect(judge.getByRole('switch', { name: 'judge' })).not.toBeChecked();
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
      'GET /api/features': () => [200, featuresOf(false, 'default')],
      'GET /api/agents': () => [200, agentsRead],
      'GET /api/guard': () => [200, recordedRead('guard-list.json')],
      'GET /api/rule-texts': () => [200, { limit: 9500, texts: [] }],
      'GET /api/branch-rules': () => [200, { read: null }],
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
    '/projects/acme?key=stacks',
  );
  await expect(stacks.getByRole('link', { name: 'acme/app' })).toHaveAttribute(
    'href',
    '/projects/acme/app?tab=settings&key=stacks',
  );
  await accessible(page);
  await page.goto(new URL('/settings/improve', target.url).href);
  const judge = page.getByRole('group', { name: / features\.judge$/ });
  await expect(judge.getByRole('link', { name: 'acme/app' })).toHaveAttribute(
    'href',
    '/projects/acme/app?tab=settings&key=features.judge',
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
  await expect(page.getByRole('status')).toHaveText(
    'Saved workerPermissionMode in the user config. It holds for tasks that start from now on.',
  );
  expect(sent.at(-1)).toEqual({ path: ['workerPermissionMode'], scope: 'user', value: 'dontAsk' });
  await mode.getByLabel('workerPermissionMode', { exact: true }).selectOption('bypassPermissions');
  await expect(question(page)).toContainText('Critical work is included.');
  await expect(mode.getByLabel('workerPermissionMode', { exact: true })).toHaveValue('"dontAsk"');
  await page.keyboard.press('Escape');
  await expect(question(page)).toHaveCount(0);
  expect(sent).toHaveLength(3);
});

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
  await expect(page.getByRole('status')).toHaveText('Saved daysKept in the user config. It holds from now on.');
  await undo.click();
  // Fewer days delete more, so the way back asks.
  await question(page).getByRole('button', { name: 'Change to 7' }).click();
  await expect(page.getByRole('status')).toHaveText('daysKept is as it was before.');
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
  await expect(input).toHaveValue('30');
  await accessible(page);
  expect(sent).toEqual([30, null, 30, null, 30].map((value) => ({ path: ['daysKept'], scope: 'user', value })));
});

test('settings: a field left for another page says there that it is saved, and Undo works there unless the value changed since', async ({
  page,
}) => {
  const sent: unknown[] = [];
  const held = settingsRead.values.user;
  let user: object = held;
  const read = (): Reply => [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  // The save ends only once the page is left.
  let left = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      'GET /api/settings': read,
      'POST /api/settings': async (request) => {
        const { value }: { value: number | null } = request.postDataJSON();
        sent.push(value);
        if (value !== null) await left.promise;
        user = value === null ? held : { ...held, daysKept: value };
        return read();
      },
    },
    '/settings/sessions',
  );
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
  user = { ...held, daysKept: 5 };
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

test('settings: an entry of a map is added and undone, and a watched repository is added and removed', async ({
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
  const repos = page.getByRole('group', { name: 'watch.repos', exact: true });
  await repos.getByRole('textbox', { name: 'New key for watch.repos' }).fill('acme/site.io');
  await repos.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(repos.getByRole('textbox', { name: 'path' })).toBeFocused();
  await repos.getByRole('textbox', { name: 'path' }).fill('/work/site.io');
  await repos.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('group', { name: 'watch.repos.acme/site.io.path' })).toBeVisible();
  await repos.getByRole('button', { name: 'Remove acme/site.io from watch.repos' }).click();
  await expect(page.getByRole('group', { name: 'watch.repos.acme/site.io.path' })).toHaveCount(0);
  const repoPath = ['watch', 'repos', 'acme/site.io'];
  expect(sent.slice(3)).toEqual([
    { path: repoPath, scope: 'user', value: { path: '/work/site.io' } },
    { path: repoPath, scope: 'user', value: null },
  ]);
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

test('settings: the choice of what a second agent reviews writes the flow settings, and shows the gates it uses', async ({
  page,
}) => {
  // The rules are rarely needed: the address opens the fold.
  const sent = await editedSettings(page, '/settings/review?key=flow.select');
  const reviews = page.getByRole('group', { name: 'Second agent reviews' });
  const pick = reviews.getByRole('combobox');
  const gate = (key: string) => page.getByRole('group', { name: `flow.gates.${key}`, exact: true });
  const idle = (risks: string) => page.getByText(`tickets of these risk levels: ${risks}. The review settings`);
  await expect(pick).toHaveValue('none');
  await expect(gate('review')).toHaveCount(0);
  await expect(idle('Low, Medium, High, Critical')).toBeVisible();
  await pick.selectOption('high');
  await expect(gate('review')).toBeVisible();
  await expect(gate('criticalFixRounds')).toBeVisible();
  await expect(idle('Low, Medium')).toBeVisible();
  // axe measures every target, so none may lie under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessible(page);
  await pick.selectOption('all');
  await expect(page.getByText('tickets of these risk levels')).toHaveCount(0);
  const review = 'builtin/implement-review';
  expect(sent).toEqual([
    { path: ['flow', 'select'], scope: 'user', value: [{ when: { risk: ['high', 'critical'] }, template: review }] },
    { path: ['flow', 'default'], scope: 'user', value: review },
    { path: ['flow', 'select'], scope: 'user', value: null },
  ]);
  // A rule of one's own is left alone.
  const rules = page.getByRole('group', { name: 'flow.select', exact: true });
  await rules.getByRole('button', { name: 'Add a row to flow.select' }).click();
  await rules.getByLabel('template').fill('builtin/shape');
  await rules.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(pick).toHaveValue('custom');
  await expect(pick).toBeDisabled();
});

test('settings: the choice of what a second agent reviews writes over what the config holds by then', async ({
  page,
}) => {
  const review = 'builtin/implement-review';
  const select = [{ when: { risk: ['high', 'critical'] }, template: review }];
  const sent = await editedSettings(page, '/settings/review', { flow: { default: review, select } });
  const pick = page.getByRole('group', { name: 'Second agent reviews' }).getByRole('combobox');
  await expect(pick).toHaveValue('all');
  await pick.selectOption('high');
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
      { path: ['flow', 'select'], scope: 'user', value: select },
      { path: ['flow', 'default'], scope: 'user', value: null },
    ]);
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
  await expect(page.getByRole('status').filter({ hasText: 'mergeHours' })).toBeVisible();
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

test('settings: a limit of this computer is saved in host.json and undone, beside the user config that wins over one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await editedSettings(page, '/settings/limits', { maxWorkers: 3 });
  const host = page.getByRole('group', { name: 'This computer', exact: true });
  const wins = 'Your user config sets maxWorkers to 3, which wins over the value here.';
  await expect(host.getByRole('group', { name: 'maxWorkers', exact: true })).toContainText(wins);
  // Rarely needed: its address opens the fold.
  await page.goto(new URL('/settings/computer?key=cpu.holdPct', target.url).href);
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
  await page.goto(new URL('/settings/limits', target.url).href);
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
  await expect(page.getByRole('status')).toBeVisible();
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
  await expect(page.getByRole('status')).toBeVisible();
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
  await expect(page.getByRole('status')).toHaveText(
    'Saved Light tasks in the user config. It holds for tasks that start from now on.',
  );
  await expect(light).toHaveCount(0);
  // One risk of a role gets another model than the others.
  const build = page.getByRole('group', { name: 'Build', exact: true });
  await expect(build.getByRole('checkbox', { name: 'Different per risk' })).toBeChecked();
  await build.getByRole('combobox', { name: 'Low', exact: true }).selectOption('Fast');
  await expect(page.getByRole('status').filter({ hasText: 'Saved Build' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/settings', { path: ['models', 'light'], scope: 'user', value: 'fast' }],
    ['/api/settings', { path: ['models', 'build'], scope: 'user', value: { low: 'fast' } }],
  ]);
});

// What another level would have done: two of seven decisions otherwise, and 41 that cannot be compared.
const replayed = Object(recordedRead('choices-as.json'));

// The topic of what runs without asking, with the autonomy group of a user config, and what it watches, that a POST changes as `cedarloom config set` does, and
// the bodies it was sent.
const autonomyWith = async (page: Page, autonomy: object, watch: object = {}) => {
  const sent: unknown[] = [];
  let user = { ...settingsRead.values.user, watch, autonomy };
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

// Where a control lies on the page, however far it is scrolled, and its size.
const placeOf = (locator: Locator) =>
  locator.evaluate((element) => {
    const { top, height, width } = element.getBoundingClientRect();
    return [top + window.scrollY, height, width].map(Math.round);
  });

test('autonomy: a looser answer asks, is written with its risk and comes back with Undo, and one read at one risk is written alone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium', actions: { closes: 'ask' } });
  const pick = page.getByRole('combobox', { name: 'Decide worker questions' });
  const table = page.getByRole('table', { name: 'What runs without asking' });
  await expect(pick).toHaveValue('notify medium');
  await fits(page);
  const before = await placeOf(table);

  await pick.selectOption('notify high');
  const ask = question(page);
  await expect(ask).toContainText('Decide worker questions: Tell up to high risk.');
  await expect(pick).toHaveValue('notify medium');
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Keep as it is' }).click();
  await expect(pick).toHaveValue('notify medium');
  await expect(pick).toBeFocused();
  await pick.selectOption('notify high');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. Decide worker questions: Tell up to high risk.')).toBeFocused();
  await expect(pick).toHaveAccessibleName('Decide worker questions, your own answer');
  expect(await placeOf(table)).toEqual(before);
  await page.getByRole('button', { name: 'Undo: autonomy.actions' }).click();
  await expect(pick).toHaveValue('notify medium');

  // An action read at one risk has one choice.
  await page.getByRole('combobox', { name: 'Close finished issues, your own answer' }).selectOption('allow');
  await expect(ask).toContainText('Close finished issues: Do.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await page.getByRole('button', { name: 'Use level: Close finished issues' }).click();
  await expect(page.getByText('Saved. Close finished issues follows the level.')).toBeVisible();
  // axe reads a target half under a sticky bar as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  expect(sent).toEqual([
    { path: 'autonomy.actions.questions', value: { upTo: 'high' } },
    { path: 'autonomy.actions.questions', value: null },
    { path: 'autonomy.actions.closes', value: 'allow' },
    { path: 'autonomy.actions.closes', value: null },
  ]);
});

// Picks what merges by itself, and saves it, after a question where it `asks`.
const pickMerges = async (page: Page, choice: string, said: string, asks: boolean): Promise<void> => {
  await page.getByRole('combobox', { name: 'Merges by itself' }).selectOption(choice);
  if (asks) await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText(`Saved. Merges by itself: ${said}.`)).toBeFocused();
};

test('autonomy: an action read at several risks has an answer up to each, or asks, and goes back to the level', async ({
  page,
}) => {
  const { sent } = await autonomyWith(page, { level: 'medium' });
  const merges = page.getByRole('combobox', { name: 'Merges by itself' });
  await expect(merges).toHaveValue('notify medium');
  await expect(merges.getByRole('option')).toHaveText([
    'Ask',
    'Tell at low risk',
    'Tell up to medium risk',
    'Tell up to high risk',
    'Tell at every risk',
    'Do at low risk',
    'Do up to medium risk',
    'Do up to high risk',
    'Do at every risk',
  ]);
  await expect(page.getByRole('combobox', { name: 'Continue after a cap' }).getByRole('option')).toHaveCount(5);
  await pickMerges(page, 'allow high', 'Do up to high risk', true);
  await pickMerges(page, 'ask', 'Ask', false);
  await expect(merges).toHaveAccessibleName('Merges by itself, your own answer');
  await page.getByRole('button', { name: 'Use level: Merges by itself' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  // The select reads so before the save ends.
  await expect(page.getByText('Saved. Merges by itself follows the level.')).toBeVisible();
  await expect(merges).toHaveValue('notify medium');
  expect(sent).toEqual([
    { path: 'autonomy.actions.merge', value: { upTo: 'high', answer: 'allow' } },
    { path: 'autonomy.actions.merge', value: 'ask' },
    { path: 'autonomy.actions.merge', value: null },
  ]);
});

test('autonomy: a looser level asks with its past decisions while the old one stays chosen, and a stricter one saves at once', async ({
  page,
}) => {
  const levels = { careful: { questions: { upTo: 'low', answer: 'allow' } } };
  const { sent } = await autonomyWith(page, { level: 'medium', levels });
  const level = (name: string) => page.getByRole('radio', { name, exact: true });
  const questions = page.getByRole('combobox', { name: 'Decide worker questions' });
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
  await expect(page.getByText('Saved. The level is None.')).toBeFocused();
  await level('careful').click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. The level is careful.')).toBeFocused();
  await expect(questions).toHaveValue('allow low');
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
      // Six scans of a whole topic.
      test.slow();
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((preferred) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [preferred] });
      }, language);
      const { sent } = await autonomyWith(page, { level: 'medium' });
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      // By its class, as its name is in the page's language.
      const asked = page.locator('.setting-question');
      const mode = page.getByRole('group', { name: 'workerPermissionMode', exact: true }).last();
      const controls: [string, Locator, (control: Locator) => Promise<unknown>][] = [
        ['auto', page.locator('input[type="radio"][value="full"]'), (level) => level.press('Space')],
        [
          'auto',
          page.locator('select:has(option[value="notify high"])').nth(1),
          (pick) => pick.selectOption('notify high'),
        ],
        ['sessions', mode.getByRole('combobox'), (select) => select.selectOption('bypassPermissions')],
      ];
      for (const [topic, control, change] of controls) {
        /* oxlint-disable no-await-in-loop -- one page takes the controls in turn */
        await page.goto(new URL(`/settings/${topic}`, target.url).href);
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
        /* oxlint-enable no-await-in-loop */
      }
      expect(sent).toEqual([]);
    });

test('autonomy: the actions of a watched organization have the same table, and a pick, a list and Undo write them whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium' }, { owners: { acme: { repos: {} } } });
  // What a project or organization is allowed lies under the connections.
  await page.goto(new URL('/settings/connect', target.url).href);
  const key = 'watch.owners.acme.autonomy.actions';
  const actions = page.getByRole('group', { name: key, exact: true });
  await actions.getByRole('button', { name: `Change ${key}` }).press('Enter');
  const pick = actions.getByRole('combobox', { name: 'Decide worker questions' });
  await expect(pick).toHaveValue('notify medium');
  await pick.selectOption('notify high');
  const ask = question(page);
  await expect(ask).toContainText('Decide worker questions: Tell up to high risk.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  // The answer reads so before the save ends, whose line then takes the focus and with it a key pressed meanwhile.
  await expect(page.getByText('Saved. Decide worker questions: Tell up to high risk.')).toBeFocused();
  await expect(pick).toHaveAccessibleName('Decide worker questions, set here');

  const lists = actions.getByRole('button', { name: 'Lists: Start other workflows' });
  await lists.press('Enter');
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

test('autonomy: an own level is added by its name, gets its answers in the same table and is removed', async ({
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
  const pick = level.getByRole('combobox', { name: 'Decide worker questions' });
  await expect(pick).toHaveValue('ask');
  await pick.selectOption('allow low');
  await expect(ask).toContainText('careful: Decide worker questions: Do at low risk.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(pick).toHaveAccessibleName('Decide worker questions, set here');
  await fits(page);
  await accessibleInBoth(page);
  await level.getByRole('button', { name: 'Remove careful from autonomy.levels' }).click();
  await expect(page.getByText('Saved. careful: The level is removed.')).toBeVisible();
  await expect(level).toHaveCount(0);
  expect(sent).toEqual([
    { path: 'autonomy.levels.careful', value: {} },
    { path: 'autonomy.levels.careful', value: { questions: { upTo: 'low', answer: 'allow' } } },
    { path: 'autonomy.levels.careful', value: null },
  ]);
});

test('autonomy: an answer asked about is not written once the actions changed elsewhere', async ({ page }) => {
  const { sent, set } = await autonomyWith(page, { level: 'medium' });
  await page.getByRole('combobox', { name: 'Decide worker questions' }).selectOption('notify high');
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
  await page.getByRole('combobox', { name: 'Decide worker questions' }).selectOption('notify high');
  set({ level: 'medium', actions: { closes: 'allow' } });
  await page.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('This changed elsewhere meanwhile, so nothing was saved. Pick again.')).toBeVisible();
  expect(sent).toEqual([]);
});
