import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  fits,
  target,
  accessible,
  type Reply,
  viewWith,
  compared,
  accessibleIn,
  accessibleInBoth,
  inBothSchemes,
  fitsEverywhere,
  fitsPhone,
  paneFits,
  question,
  recordedRead,
  sidePane,
  unmoved,
  viewLink,
} from './fixtures.ts';
import { linked } from './page-fixtures.ts';
import { agentsRead, featuresOf, settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Opens the Features tab with GET/POST /api/features mocked from `initial` and sequential `replies`, collecting POST bodies.
const featuresTab = async (
  page: Page,
  initial: ReturnType<typeof featuresOf>,
  replies: ReturnType<typeof featuresOf>[],
  path = '/settings?tab=features',
): Promise<unknown[]> => {
  const sent: unknown[] = [];
  let current = initial;
  const next = [...replies];
  await viewWith(
    page,
    {
      'GET /api/features': () => [200, current],
      'GET /api/settings': () => [200, settingsRead],
      'POST /api/features/switch': () => {
        current = next.shift() ?? current;
        return [200, { ...current, findings: [] }];
      },
    },
    path,
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return sent;
};

// The settings view with each POST answered by the next of `answers`, and the bodies of the POSTs it sent.
const settingsWith = async (page: Page, answers: Reply[]): Promise<unknown[]> => {
  const sent: unknown[] = [];
  const post = (): Reply => answers.shift() ?? [500, {}];
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead], 'POST /api/settings': post }, '/settings');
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
  set?: { scope: 'user'; key: string; value: unknown };
};

// `at` with `value` at the place of the keys, null for nothing.
const put = (at: Record<string, unknown>, [key = '', ...rest]: string[], value: unknown): Record<string, unknown> => {
  const { [key]: held, ...others } = at;
  const under = typeof held === 'object' ? { ...held } : {};
  const next = rest.length === 0 ? value : put(under, rest, value);
  return next === null ? others : { ...others, [key]: next };
};

// Opens the Suggestions tab with editable settings, mocked write routes, and recorded POST requests.
const editableConfig = async (
  page: Page,
  initial: EditableRow[] = editableCompare.rows,
): Promise<{ path: string; body: unknown }[]> => {
  const sent: { path: string; body: unknown }[] = [];
  const rows: EditableRow[] = structuredClone(initial);
  let user: Record<string, unknown> = settingsRead.values.user;
  const read = (): Reply => [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  await viewWith(
    page,
    {
      'GET /api/config': () => [200, { rows }],
      'GET /api/settings': read,
      'POST /api/features/switch': () => [200, { ...featuresOf(false, 'default'), findings: [] }],
      'POST /api/settings': read,
    },
    '/settings?tab=config',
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
      if (row.key !== key && row.set?.key !== key) continue;
      row.actual = row.set !== undefined ? row.suggested : value;
      row.state = row.actual === row.suggested ? 'match' : 'differs';
      delete row.set;
    }
  });
  return sent;
};

const rowWithSet = (
  key: string,
  pair: readonly [suggested: unknown, actual: unknown],
  fix: string,
  set?: EditableRow['set'],
): EditableRow => ({
  agent: 'claude-code',
  key,
  suggested: pair[0],
  actual: pair[1],
  state: 'differs',
  fix,
  ...(set ? { set } : {}),
});

const structuredCompareRows: EditableRow[] = [
  rowWithSet('models.build', ['opus high', 'sonnet high'], 'cedarloom config set grades.claude.frontier null', {
    scope: 'user',
    key: 'grades.claude.frontier',
    value: null,
  }),
  rowWithSet('models.review', ['frontier opus high', 'claude opus max'], 'cedarloom config set models.review null', {
    scope: 'user',
    key: 'models.review',
    value: null,
  }),
  rowWithSet('features.away', [true, false], 'cedarloom config set features.away true', {
    scope: 'user',
    key: 'features.away',
    value: true,
  }),
  rowWithSet('hooks', [true, false], 'claude plugin enable cedarloom'),
];

test('the features tab of Settings groups compact rows with toggles, shows config source only when set, and switches in the user config', async ({
  page,
}) => {
  const initial = featuresOf(false, 'default');
  const afterJudge = {
    ...initial,
    features: { ...initial.features, judge: { ...initial.features.judge, on: false, layer: 'user' } },
  };
  const sent = await featuresTab(page, initial, [afterJudge]);
  await expect(page).toHaveURL(/\/settings\?tab=features/);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Sessions and safety',
    'Scoring',
    'Bench and kaizen',
  ]);
  const guard = page.getByRole('group', { name: 'guard' });
  const judge = page.getByRole('group', { name: 'judge' });
  await expect(guard.getByText('Set in', { exact: false })).toHaveCount(0);
  await expect(guard.getByText('No config sets it')).toHaveCount(0);
  await expect(judge.getByText('Set in user config')).toBeVisible();
  await expect(page.getByRole('group', { name: 'rules' }).getByText('Affects security')).toBeVisible();
  await expect(page.getByRole('group', { name: 'kaizen' }).getByText('Affects security')).toBeVisible();
  await expect(judge.getByText('Affects security')).toHaveCount(0);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await unmoved(page, async () => {
    await judge.getByRole('switch', { name: 'judge' }).press('Space');
    await expect(judge.getByRole('switch', { name: 'judge' })).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Undo: judge' })).toBeVisible();
  });
  expect(sent).toEqual([{ feature: 'judge', scope: 'user', on: false }]);
  await fitsEverywhere(page);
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

test('the features tab of Settings shows each automatic run under its feature and switches features and parts', async ({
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
  const sent = await featuresTab(
    page,
    before,
    [afterAlertsOff, afterAlertsFix, afterSchedule],
    '/settings?tab=features',
  );
  const alerts = page
    .getByRole('group', { name: / alerts\.enabled$/ })
    .getByRole('switch', { name: / alerts\.enabled$/ });
  await alerts.click();
  await expect(alerts).not.toBeChecked();
  const alertsFix = page
    .getByRole('group', { name: 'flow.triggers.alerts.enabled' })
    .getByRole('switch', { name: 'flow.triggers.alerts.enabled' });
  await alertsFix.click();
  await expect(alertsFix).toBeChecked();
  const maintain = page
    .getByRole('group', { name: 'flow.triggers.maintain.enabled' })
    .getByRole('switch', { name: 'flow.triggers.maintain.enabled' });
  await maintain.click();
  await expect(maintain).toBeChecked();
  expect(sent).toEqual([
    { feature: 'alerts', scope: 'user', on: false },
    { feature: 'alerts', part: 'flow.triggers.alerts.enabled', scope: 'user', on: true },
    { feature: 'schedules', part: 'flow.triggers.maintain.enabled', scope: 'user', on: true },
  ]);
});

test('the features tab of Settings asks for confirmation before turning off a security-affecting feature', async ({
  page,
}) => {
  const before = featuresOf(false, 'default');
  const after = {
    ...before,
    features: { ...before.features, guard: { ...before.features.guard, on: false, layer: 'user' } },
  };
  const sent = await featuresTab(page, before, [after], '/settings?tab=features');
  const guard = page.getByRole('group', { name: 'guard' });
  const toggle = guard.getByRole('switch', { name: 'guard' });
  await toggle.click();
  expect(sent).toEqual([]);
  await expect(toggle).toBeChecked();
  const confirm = question(page);
  await expect(confirm.getByText('cedarloom config set --scope user features.guard false')).toBeVisible();
  await expect(confirm.locator(':focus')).toContainText('affects security');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await paneFits(page, confirm);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(sent).toEqual([]);
  await toggle.click();
  await confirm.getByRole('button', { name: 'Turn guard off' }).click();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator(':focus')).toContainText('It holds from now on.');
  expect(sent).toEqual([{ feature: 'guard', scope: 'user', on: false }]);
});

test('settings: All settings shows the settings of the user config, with its secrets hidden', async ({ page }) => {
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead] }, '/settings');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('All settings');
  await expect(page.getByRole('link', { name: 'Edit models in the Agents tab' })).toHaveAttribute(
    'href',
    '/settings?tab=agents',
  );
  await fitsPhone(page);
  await expect(page.getByRole('group', { name: 'notify.ntfy' })).toContainText(
    'Set here, and hidden because it is a secret.',
  );
  const merge = page.getByRole('group', { name: 'merge', exact: true }).last();
  await expect(merge).toContainText('Off here.');
  await page.getByLabel('Only set in this config').click();
  await expect(page.getByRole('group', { name: 'daysKept' })).toHaveCount(0);
  await page.getByLabel('Only set in this config').click();
  await page.getByLabel('Search settings').fill('logDays');
  await expect(page.getByRole('group', { name: 'watch.logDays' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'notify.ntfy' })).toHaveCount(0);
  await page.getByLabel('Search settings').fill('');
  await accessibleInBoth(page);
});

test('settings: each setting is headed by its title, its key copies, and the search finds both', async ({ page }) => {
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead] }, '/settings');
  // Records what is copied: a browser lets a test read its clipboard only in Chromium.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (value) => {
      document.body.dataset['copied'] = value;
    };
  });
  const search = page.getByLabel('Search settings');
  const days = page.getByRole('group', { name: 'watch.logDays' });
  await search.fill('days to keep logs');
  await expect(days.getByRole('heading')).toHaveText('Days to keep logs');
  await search.fill('watch.logDays');
  await days.getByRole('button', { name: 'Copy watch.logDays' }).click();
  await expect(days.getByRole('button', { name: 'Copied watch.logDays' })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'watch.logDays');
  // The setting named so leads those that only mention the word.
  await search.fill('workers');
  await expect(page.getByRole('main').getByRole('heading', { level: 3 }).first()).toHaveText('Most workers at once');
  // Long keys, on a phone.
  await page.setViewportSize({ width: 390, height: 900 });
  await search.fill('flow.');
  await fits(page);
});

test('settings: a setting that a project or organization sets itself links to it there', async ({ page }) => {
  const overrides = [
    { key: 'merge', by: ['acme', 'acme/app'] },
    { key: 'features.judge', by: ['acme/app'] },
  ];
  await viewWith(
    page,
    {
      'GET /api/settings': () => [200, { ...settingsRead, repo: null }],
      'GET /api/settings/overrides': () => [200, { overrides, findings: [] }],
      'GET /api/features': () => [200, featuresOf(false, 'default')],
    },
    '/settings',
  );
  const merge = page.getByRole('group', { name: 'merge', exact: true }).last();
  await expect(merge.getByRole('link', { name: 'acme', exact: true })).toHaveAttribute(
    'href',
    '/projects/acme?key=merge',
  );
  await expect(merge.getByRole('link', { name: 'acme/app' })).toHaveAttribute(
    'href',
    '/projects/acme/app?tab=settings&key=merge',
  );
  await expect(page.getByRole('group', { name: 'daysKept' }).getByRole('link')).toHaveCount(0);
  await accessible(page);
  await page.getByRole('tab', { name: 'Features' }).click();
  await expect(page.getByRole('group', { name: 'judge' }).getByRole('link', { name: 'acme/app' })).toHaveAttribute(
    'href',
    '/projects/acme/app?tab=settings&key=features.judge',
  );
  await expect(page.getByRole('group', { name: 'guard' }).getByRole('link')).toHaveCount(0);
});

test('settings: a refused change or Use the default keeps the text entered, after asking as the setting affects merging', async ({
  page,
}) => {
  const reason = 'watch.logDays: must be at least 1';
  const refused: Reply = [409, { code: 'config.refused', params: { key: 'watch.logDays', reason } }];
  const sent = await settingsWith(page, [refused, refused]);
  const logDays = page.getByRole('group', { name: 'watch.logDays' });
  await logDays.getByLabel('watch.logDays', { exact: true }).fill('0');
  await logDays.getByLabel('watch.logDays', { exact: true }).press('Enter');
  await expect(question(page)).toContainText('It affects security and merging.');
  await expect(logDays.getByLabel('watch.logDays', { exact: true })).toBeDisabled();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays', { exact: true })).toHaveValue('0');
  await logDays.getByRole('button', { name: 'Use the default: watch.logDays' }).click();
  await expect(question(page)).toContainText('This removes watch.logDays');
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays', { exact: true })).toHaveValue('0');
  expect(sent).toEqual([
    { path: ['watch', 'logDays'], scope: 'user', value: 0 },
    { path: ['watch', 'logDays'], scope: 'user', value: null },
  ]);
});

test('settings: a change that affects security asks first, then says it is saved', async ({ page }) => {
  const user = { ...settingsRead.values.user, workerPermissionMode: 'dontAsk' };
  const sent = await settingsWith(page, [[200, { ...settingsRead, values: { ...settingsRead.values, user } }]]);
  const mode = page.getByRole('group', { name: 'workerPermissionMode', exact: true }).last();
  await mode.getByLabel('workerPermissionMode', { exact: true }).selectOption('dontAsk');
  await expect(question(page)).toContainText(
    'This sets workerPermissionMode to "dontAsk" in your user config. It affects security.',
  );
  await accessible(page);
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Saved workerPermissionMode in the user config. It holds for tasks that start from now on.',
  );
  expect(sent).toEqual([{ path: ['workerPermissionMode'], scope: 'user', value: 'dontAsk' }]);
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
    '/settings',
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
  await expect(page.getByRole('status')).toHaveText('daysKept is as it was before.');
  await expect(undo).toHaveCount(0);
  await expect(input).toHaveValue('');
  await input.fill('30');
  await input.press('Enter');
  await expect(undo).toBeVisible();
  await input.fill('7');
  await input.press('Tab');
  await expect(days).toContainText('7 here.');
  await undo.click();
  await expect(input).toHaveValue('30');
  await accessible(page);
  expect(sent).toEqual([30, null, 30, 7, 30].map((value) => ({ path: ['daysKept'], scope: 'user', value })));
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
    '/settings',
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
  await expect(said).toHaveText('daysKept is as it was before.');
  await expect(said).toBeFocused();
  await expect(undo).toHaveCount(0);
  await viewLink(page, 'Settings').click();
  await expect(said).toHaveCount(0);
  await leaveWith('40');
  user = { ...held, daysKept: 5 };
  await undo.click();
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
    '/settings',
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

// All settings over a user config that holds what is written to it, with the bodies of the writes.
const editedSettings = async (page: Page, own: Record<string, unknown> = {}): Promise<unknown[]> => {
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
      'POST /api/settings': (request) => {
        const body: { path: string[]; scope: string; value: unknown } = request.postDataJSON();
        sent.push(body);
        saved[body.scope] = put(saved[body.scope] ?? {}, body.path, body.value);
        return read();
      },
    },
    '/settings',
  );
  return sent;
};

test('settings: an entry is added to an empty map and undone, and a key that does not fit is refused unsent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await editedSettings(page);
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
});

test('settings: a watched repository is added by its name and path after asking, then has settings of its own', async ({
  page,
}) => {
  const sent = await editedSettings(page);
  const repos = page.getByRole('group', { name: 'watch.repos', exact: true });
  await repos.getByRole('textbox', { name: 'New key for watch.repos' }).fill('acme/site.io');
  await repos.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(repos.getByRole('textbox', { name: 'path' })).toBeFocused();
  await repos.getByRole('textbox', { name: 'path' }).fill('/work/site.io');
  await repos.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('group', { name: 'watch.repos.acme/site.io.path' })).toBeVisible();
  await repos.getByRole('button', { name: 'Remove acme/site.io from watch.repos' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('group', { name: 'watch.repos.acme/site.io.path' })).toHaveCount(0);
  const path = ['watch', 'repos', 'acme/site.io'];
  expect(sent).toEqual([
    { path, scope: 'user', value: { path: '/work/site.io' } },
    { path, scope: 'user', value: null },
  ]);
});

test('settings: a row of a table picks its kind first, which decides its fields', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await editedSettings(page);
  const checks = page.getByRole('group', { name: 'flow.points.ready.before', exact: true });
  await checks.getByRole('button', { name: 'Add a row to flow.points.ready.before' }).click();
  const row = checks.getByRole('group', { name: 'Row 1 of flow.points.ready.before' });
  await expect(row.getByLabel('ext')).toHaveCount(0);
  await row.getByLabel('Kind').selectOption('ext');
  await expect(row.getByLabel('New item for run')).toHaveCount(0);
  await row.getByLabel('ext').fill('acme/check');
  await fits(page);
  // axe measures every target, so none may lie under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessible(page);
  await checks.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    { path: ['flow', 'points', 'ready', 'before'], scope: 'user', value: [{ ext: 'acme/check' }] },
  ]);
});

test('settings: a rule moves by keyboard and is saved in its new place, and an item of its lists is removed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await editedSettings(page);
  const rules = page.getByRole('group', { name: 'flow.select', exact: true });
  await expect(rules).toContainText('The first row that matches wins.');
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
  await expect(page.getByRole('status')).toBeVisible();
  const value = [
    { when: { labels: ['spike'] }, template: 'builtin/shape' },
    { when: {}, template: 'builtin/implement' },
  ];
  expect(sent).toEqual([{ path: ['flow', 'select'], scope: 'user', value }]);
});

test('settings: a switch turned off writes false, and turned on its first value or, without one, the value entered', async ({
  page,
}) => {
  const sent = await editedSettings(page);
  const waits = page.getByRole('group', { name: 'caps.waits', exact: true });
  const waitsOn = waits.getByRole('switch');
  await expect(waitsOn).toBeChecked();
  await waitsOn.press('Space');
  await expect(waits).toContainText('Off here.');
  await expect(waits.getByRole('spinbutton')).toHaveCount(0);
  await waitsOn.press('Space');
  await expect(waits.getByRole('spinbutton')).toHaveValue('24');
  await expect(waits).toContainText('24 here.');
  const hours = page.getByRole('group', { name: 'mergeHours', exact: true }).last();
  await hours.getByRole('switch').press('Space');
  await expect(hours.getByRole('switch')).toBeChecked();
  await accessible(page);
  await hours.getByRole('textbox').fill('22:00-06:00');
  await hours.getByRole('textbox').press('Enter');
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    { path: ['caps', 'waits'], scope: 'user', value: false },
    { path: ['caps', 'waits'], scope: 'user', value: 24 },
    { path: ['mergeHours'], scope: 'user', value: '22:00-06:00' },
  ]);
});

test('settings: a limit switched from auto starts empty, and nothing is saved until a number is entered', async ({
  page,
}) => {
  const sent = await editedSettings(page);
  const workers = page.getByRole('group', { name: 'maxWorkers', exact: true }).first();
  const limit = workers.getByRole('spinbutton');
  await expect(limit).toHaveCount(0);
  await workers.getByRole('switch').press('Space');
  await expect(limit).toHaveValue('');
  await limit.press('Enter');
  await expect(limit).toBeVisible();
  expect(sent).toEqual([]);
  await limit.fill('4');
  await limit.press('Enter');
  await expect(workers).toContainText('4 here.');
  expect(sent).toEqual([{ path: ['maxWorkers'], scope: 'user', value: 4 }]);
});

test('settings: a limit of this computer is saved in host.json and undone, beside the user config that wins over one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await editedSettings(page, { maxWorkers: 3 });
  const host = page.getByRole('group', { name: 'This computer', exact: true });
  const wins = 'Your user config sets maxWorkers to 3, which wins over the value here.';
  await expect(host.getByRole('group', { name: 'maxWorkers', exact: true })).toContainText(wins);
  const hold = host.getByRole('group', { name: 'cpu.holdPct', exact: true });
  await expect(hold).toContainText('Not set here. Default: 85.');
  await hold.getByRole('spinbutton').fill('90');
  await hold.getByRole('spinbutton').press('Enter');
  await expect(hold).toContainText('90 here.');
  await fits(page);
  // The sticky status line can cover part of a row's button at the window's end, which axe counts against its size.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await accessible(page);
  await page.getByRole('button', { name: 'Undo: cpu.holdPct' }).press('Enter');
  await expect(hold).toContainText('Not set here.');
  await host.getByRole('combobox').selectOption('Off');
  await expect(host.getByRole('group', { name: 'usage.enabled', exact: true })).toContainText('Off here.');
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
  await viewWith(page, { 'GET /api/settings': () => [200, refused] }, '/settings');
  const host = page.getByRole('group', { name: 'This computer', exact: true });
  await expect(host.getByRole('alert')).toContainText(error);
  await expect(host.getByRole('alert')).toContainText(settingsRead.host.file);
  await expect(host.getByRole('spinbutton')).toHaveCount(0);
  await expect(host.getByRole('switch')).toHaveCount(0);
});

test('settings: the source of a token is saved by its Save button once its fields fit', async ({ page }) => {
  const sent = await settingsWith(page, [[200, settingsRead]]);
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
});

test('settings: a secret list is saved whole by its Save button', async ({ page }) => {
  const sent = await settingsWith(page, [[200, settingsRead]]);
  const command = page.getByRole('group', { name: 'notify.command' });
  const item = command.getByLabel('New item for notify.command');
  await item.fill('/usr/bin/curl');
  await item.press('Enter');
  await item.fill('-d');
  await item.press('Enter');
  await command.getByRole('button', { name: 'Save' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([{ path: ['notify', 'command'], scope: 'user', value: ['/usr/bin/curl', '-d'] }]);
});

test('the features tab of Settings: Undo takes a switch out of the config where it held none, else switches it back', async ({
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
    '/settings?tab=features',
  );
  const judge = page.getByRole('group', { name: / features\.judge$/ });
  const toggle = judge.getByRole('switch', { name: 'judge' });
  const undo = page.getByRole('button', { name: 'Undo: judge' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await undo.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await undo.click();
  await expect(toggle).toBeChecked();
  await expect(undo).toHaveCount(0);
  const change = { feature: 'judge', scope: 'user' };
  expect(sent).toEqual([
    { ...change, on: true },
    { path: ['features', 'judge'], scope: 'user', value: null },
    { ...change, on: true },
    { ...change, on: false },
    { ...change, on: true },
  ]);
});

test('settings: the Suggestions and Agents tabs open from their addresses', async ({ page }) => {
  await viewWith(
    page,
    {
      'GET /api/config': () => [200, compared],
      'GET /api/agents': () => [200, agentsRead],
      'GET /api/settings': () => [200, settingsRead],
    },
    '/settings?tab=config',
  );
  await expect(page.getByRole('tablist').first().getByRole('tab', { selected: true })).toHaveText('Suggestions');
  await expect(page.getByRole('tablist', { name: 'Agents' })).toBeVisible();
  await accessibleInBoth(page);
  await page.goto(new URL('/settings?tab=agents', target.url).href);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Agents');
  await expect(page.getByRole('group', { name: 'Light tasks' })).toBeVisible();
  await accessibleInBoth(page);
});

test('the Suggestions tab picks agents via sub-tabs with differing counts, edits inputs in place, and asks before security writes', async ({
  page,
}) => {
  const sent = await editableConfig(page);
  const agentsList = page.getByRole('tablist', { name: 'Agents' });
  await expect(agentsList.getByRole('tab')).toHaveText(['claude-code4', 'codex1', 'opencode1']);
  await accessibleInBoth(page);
  await page
    .getByRole('group', { name: 'features.judge' })
    .getByRole('button', { name: 'Set recommended for features.judge' })
    .click();
  await expect(page.getByRole('group', { name: 'features.judge' }).getByRole('switch')).not.toBeChecked();
  await page.getByRole('group', { name: 'mode' }).getByRole('combobox').selectOption('"here"');
  const days = page.getByRole('group', { name: 'daysKept' });
  await days.getByRole('textbox').fill('7');
  await days.getByRole('textbox').press('Enter');
  const kaizen = page.getByRole('group', { name: 'features.kaizen' });
  await kaizen.getByRole('button', { name: 'Set recommended for features.kaizen' }).click();
  const confirm = question(page);
  await expect(confirm).toContainText('cedarloom config set --scope user features.kaizen false');
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await kaizen.getByRole('switch').click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(agentsList.getByRole('tab', { name: /claude-code/ })).toHaveText('claude-code0');
  await agentsList.getByRole('tab', { name: /opencode/ }).click();
  await expect(page.getByRole('group', { name: 'installed' }).getByRole('button', { name: 'Copy' })).toBeVisible();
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
  await expect(confirm).toContainText('Apply 4 recommended changes for claude-code?');
  await expect(confirm).toContainText('cedarloom config set --scope user features.kaizen false');
  await expect(confirm.getByText('Affects security')).toBeVisible();
  expect(sent).toEqual([]);
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Apply all (4)' }).click();
  await expect(page.getByText('Applied 4 recommended settings for claude-code.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set all recommended' })).toBeDisabled();
  await page.getByRole('button', { name: 'Undo: claude-code' }).click();
  await expect(question(page)).toContainText('cedarloom config set --scope user features.kaizen null');
  await question(page).getByRole('button', { name: 'Make the change' }).click();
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

test('the Suggestions tab applies structured set targets with null resets while keeping vendor rows copyable', async ({
  page,
}) => {
  const sent = await editableConfig(page, structuredCompareRows);
  const hooksRow = page.getByRole('group', { name: 'hooks' });
  await expect(hooksRow.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(hooksRow.getByRole('button', { name: /Set recommended/ })).toHaveCount(0);

  const buildRow = page.getByRole('group', { name: 'models.build' });
  await buildRow.getByRole('button', { name: 'Set recommended for models.build' }).click();
  const buildConfirm = question(page);
  await expect(buildConfirm).toContainText('cedarloom config set --scope user grades.claude.frontier null');
  await buildConfirm.getByRole('button', { name: 'Make the change' }).click();
  await expect(buildRow).toContainText('Matches');

  await page.getByRole('button', { name: 'Set all recommended' }).click();
  const confirm = sidePane(page, 'Set all recommended');
  await expect(confirm).toContainText('cedarloom config set --scope user models.review null');
  await expect(confirm).toContainText('cedarloom config set --scope user features.away true');
  await confirm.getByRole('button', { name: 'Apply all (2)' }).click();
  await expect(page.getByText('Applied 2 recommended settings for claude-code.')).toBeVisible();
  expect(sent).toEqual([
    { path: '/api/settings', body: { path: ['grades', 'claude', 'frontier'], scope: 'user', value: null } },
    { path: '/api/settings', body: { path: ['models', 'review'], scope: 'user', value: null } },
    { path: '/api/features/switch', body: { feature: 'away', scope: 'user', on: true } },
  ]);
});

test('the view of agents edits model roles in the user config', async ({ page }) => {
  const sent: [string, unknown][] = [];
  await viewWith(
    page,
    {
      'GET /api/agents': () => [200, agentsRead],
      'GET /api/settings': () => [200, settingsRead],
      'POST /api/settings': () => [200, settingsRead],
    },
    '/settings?tab=agents',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  await expect(page.getByRole('group', { name: 'Review' })).toContainText('review-bot');
  await expect(page.getByRole('group', { name: 'Verify' })).toContainText('codex / gpt-6 / xhigh');
  await inBothSchemes(page, 'agents');

  await page.getByRole('button', { name: 'Change Light tasks' }).click();
  const light = sidePane(page, 'Light tasks');
  await light.getByRole('combobox', { name: 'In the user config' }).selectOption('Grade');
  await light.getByRole('combobox', { name: 'Grade', exact: true }).selectOption('fast');
  await light.getByRole('button', { name: 'Save' }).click();
  expect(sent).toEqual([]);
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Saved Light tasks in the user config. It holds for tasks that start from now on.',
  );
  await expect(light).toHaveCount(0);
  expect(sent).toEqual([['/api/settings', { path: ['models', 'light'], scope: 'user', value: 'fast' }]]);
});

// What another level would have done: two of seven decisions otherwise, and 41 that cannot be compared.
const replayed = Object(recordedRead('choices-as.json'));

// All settings with the autonomy group of a user config, and what it watches, that a POST changes as `cedarloom config set` does, and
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
    '/settings?key=autonomy',
  );
  return { sent, set: (next: object) => (user = { ...user, autonomy: next }) };
};

// Where a control lies on the page, however far it is scrolled, and its size.
const placeOf = (locator: Locator) =>
  locator.evaluate((element) => {
    const { top, height, width } = element.getBoundingClientRect();
    return [top + window.scrollY, height, width].map(Math.round);
  });

test('autonomy: a picked cell asks, is written alone and comes back with Undo; a row of one answer is written whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium', actions: { closes: 'ask' } });
  const cell = page.getByRole('combobox', { name: 'Merge risky changes, High' });
  const table = page.getByRole('table', { name: 'What runs without asking' });
  await expect(cell).toHaveValue('ask');
  await expect(cell.getByRole('option', { name: 'Do (change Low first)' })).toBeDisabled();
  await fits(page);
  const before = await placeOf(table);

  await cell.selectOption('notify');
  const ask = question(page);
  await expect(ask.locator(':focus')).toContainText('Merge risky changes at High: Tell.');
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(cell).toHaveValue('ask');
  await expect(cell).toBeFocused();
  await cell.selectOption('notify');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. Merge risky changes at High: Tell.')).toBeFocused();
  await expect(cell).toHaveAccessibleName('Merge risky changes, High, your own answer');
  expect(await placeOf(table)).toEqual(before);
  await page.getByRole('button', { name: 'Undo: autonomy.actions' }).click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(cell).toHaveValue('ask');

  await page.getByRole('combobox', { name: 'Close finished issues, Low' }).selectOption('allow');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await page.getByRole('button', { name: 'Use level: Close finished issues' }).click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. Close finished issues follows the level.')).toBeVisible();
  // axe reads a target half under a sticky bar as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  expect(sent).toEqual([
    { path: 'autonomy.actions.merge.high', value: 'notify' },
    { path: 'autonomy.actions.merge', value: null },
    { path: 'autonomy.actions.closes', value: { low: 'allow', medium: 'ask', high: 'ask', critical: 'ask' } },
    { path: 'autonomy.actions.closes', value: null },
  ]);
});

test('autonomy: a picked level shows its answers before it is saved, moves nothing, and an own level can be picked', async ({
  page,
}) => {
  const levels = { careful: { merge: { low: 'allow' } } };
  const { sent } = await autonomyWith(page, { level: 'medium', levels });
  const low = page.getByRole('combobox', { name: 'Merge risky changes, Low' });
  const table = page.getByRole('table', { name: 'What runs without asking' });
  await expect(page.getByRole('radio', { name: 'Medium' })).toBeChecked();
  const before = await placeOf(table);
  await page.getByRole('radio', { name: 'Medium' }).press('ArrowUp');
  await expect(page.getByRole('radio', { name: 'Low' })).toBeFocused();
  await page.getByRole('radio', { name: 'None' }).check();
  await expect(low).toHaveValue('ask');
  await expect(low).toBeDisabled();
  expect(await placeOf(table)).toEqual(before);
  await page.getByRole('radio', { name: 'careful' }).check();
  await expect(low).toHaveValue('allow');
  expect(await placeOf(table)).toEqual(before);
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. The level is careful.')).toBeFocused();
  expect(sent).toEqual([{ path: 'autonomy.level', value: 'careful' }]);
});

test('autonomy: the actions of a watched organization have the same table, and a pick, a list and Undo write them whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { sent } = await autonomyWith(page, { level: 'medium' }, { owners: { acme: { repos: {} } } });
  const key = 'watch.owners.acme.autonomy.actions';
  const actions = page.getByRole('group', { name: key, exact: true });
  await actions.getByRole('button', { name: `Change ${key}` }).press('Enter');
  const cell = actions.getByRole('combobox', { name: 'Merge risky changes, High' });
  await expect(cell).toHaveValue('ask');
  await cell.selectOption('notify');
  const ask = question(page);
  await expect(ask.locator(':focus')).toContainText('Merge risky changes at High: Tell.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  // The cell reads so before the save ends, whose line then takes the focus and with it a key pressed meanwhile.
  await expect(page.getByText('Saved. Merge risky changes at High: Tell.')).toBeFocused();
  await expect(cell).toHaveAccessibleName('Merge risky changes, High, set here');

  const lists = actions.getByRole('button', { name: 'Lists: Start other workflows' });
  await lists.press('Enter');
  const block = actions.getByRole('group', { name: 'Start other workflows: always ask about these' });
  await block.getByRole('button', { name: `Add a row to ${key}.dispatch.block` }).click();
  await expect(block.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await block.getByRole('textbox').fill('deploy.yml');
  await fits(page);
  // The sticky status line can cover part of a row's button at the window's end, which axe counts against its size.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await accessibleInBoth(page);
  await block.getByRole('button', { name: 'Save' }).click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('Saved. Start other workflows has its lists changed.')).toBeFocused();
  await page.getByRole('button', { name: `Undo: ${key}` }).click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(block.getByRole('textbox')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  // Where the page is scrolled, the sticky top bar can cover part of a select, which axe counts against its size.
  await page.evaluate(() => window.scrollTo(0, 0));
  await inBothSchemes(page, 'autonomy');
  const merge = { high: 'notify' };
  expect(sent).toEqual([
    { path: key, value: { merge } },
    { path: key, value: { merge, dispatch: { block: [{ workflow: 'deploy.yml' }] } } },
    { path: key, value: { merge } },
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
  await ask.getByRole('button', { name: 'Make the change' }).click();
  const level = page.getByRole('group', { name: 'careful', exact: true });
  const cell = level.getByRole('combobox', { name: 'Merge risky changes, Low' });
  await expect(cell).toHaveValue('ask');
  await cell.selectOption('allow');
  await expect(ask).toContainText('careful: Merge risky changes at Low: Do.');
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(cell).toHaveAccessibleName('Merge risky changes, Low, set here');
  await fits(page);
  await accessibleInBoth(page);
  await level.getByRole('button', { name: 'Remove careful from autonomy.levels' }).click();
  await ask.getByRole('button', { name: 'Make the change' }).click();
  await expect(level).toHaveCount(0);
  expect(sent).toEqual([
    { path: 'autonomy.levels.careful', value: {} },
    { path: 'autonomy.levels.careful', value: { merge: { low: 'allow' } } },
    { path: 'autonomy.levels.careful', value: null },
  ]);
});

test('autonomy: a cell asked about is not written once the actions changed elsewhere', async ({ page }) => {
  const { sent, set } = await autonomyWith(page, { level: 'medium' });
  await page.getByRole('combobox', { name: 'Merge risky changes, High' }).selectOption('notify');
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
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('combobox', { name: 'Merge risky changes, High' }).selectOption('notify');
  set({ level: 'medium', actions: { closes: 'allow' } });
  await page.getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByText('This changed elsewhere meanwhile, so nothing was saved. Pick again.')).toBeVisible();
  expect(sent).toEqual([]);
});

test('autonomy: an open replay takes in a new decision, and keeps what it shows until then', async ({ page }) => {
  await autonomyWith(page, { level: 'medium' });
  const replay = page.getByRole('region', { name: 'What would have happened?' });
  // Two decisions of one command share their time, task and action.
  const [newer, older] = replayed.changed;
  await page.route('**/api/choices/as?*', (route) =>
    route.fulfill({ json: { ...replayed, as: 'none', changed: [older, older] } }),
  );
  await page.getByRole('radio', { name: 'None' }).check();
  await expect(replay).toContainText('With None, 2 of the 7 decisions');
  const again = Promise.withResolvers<void>();
  const asked = page.waitForRequest('**/api/choices/as?*');
  await page.route('**/api/choices/as?*', async (route) => {
    await again.promise;
    await route.fulfill({ json: { ...replayed, as: 'none', changed: [newer, older, older] } });
  });
  // The server's event, as the tab that holds the stream passes it on.
  await page.evaluate(() => {
    const channel = new BroadcastChannel('cedarloom-events');
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
    channel.postMessage('choices.changed');
    channel.close();
  });
  await asked;
  await expect(replay).toContainText('With None, 2 of the 7 decisions');
  await expect(replay.getByRole('listitem')).toHaveCount(2);
  again.resolve();
  await expect(replay).toContainText('With None, 3 of the 8 decisions');
  await expect(replay.getByRole('listitem')).toHaveCount(3);
});

test('autonomy: a picked level shows which decisions it would have taken otherwise, and how many cannot be compared', async ({
  page,
}) => {
  const { sent } = await autonomyWith(page, { level: 'medium' });
  const replay = page.getByRole('region', { name: 'What would have happened?' });
  await expect(replay).toContainText('Pick another level');
  const before = await placeOf(replay);
  await page.getByRole('radio', { name: 'None' }).check();
  await expect(replay).toContainText(
    /With None, 2 of the 7 decisions .*: 2 with Ask, 0 with Tell, 0 with Do\. 41 decisions cannot be compared/,
  );
  await expect(replay.getByRole('listitem').first()).toContainText(
    'Merge risky changes at Medium: Ask instead of Tell',
  );
  await expect(replay.getByRole('link', { name: 'acme/app#45' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/46',
  );
  expect(await placeOf(replay)).toEqual(before);
  await accessibleInBoth(page);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(replay).toContainText('Pick another level');
  expect(sent).toEqual([]);
});
