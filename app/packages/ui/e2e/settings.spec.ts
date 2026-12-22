import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  type Reply,
  viewWith,
  compared,
  machine,
  accessibleIn,
  accessibleInBoth,
  inBothSchemes,
} from './fixtures.ts';
import { featuresOf, settingsRead, usageAnswer } from './view-fixtures.ts';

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
  set?: { scope: 'user' | 'local' | 'project'; key: string; value: unknown };
};

// Opens the Config tab with editable settings, mocked write routes, and recorded POST requests.
const editableConfig = async (
  page: Page,
  initial: EditableRow[] = editableCompare.rows,
): Promise<{ path: string; body: unknown }[]> => {
  const sent: { path: string; body: unknown }[] = [];
  const rows: EditableRow[] = structuredClone(initial);
  await viewWith(
    page,
    {
      'GET /api/config': () => [200, { rows }],
      'GET /api/settings': () => [200, settingsRead],
      'GET /api/watcher/repos': () => [
        200,
        { repos: [{ repo: 'acme/app', paused: false, clone: '/home/sam/src/app' }], findings: [] },
      ],
      // Only a write to the picked clone gets an answer.
      'POST /api/features/switch?clone=acme/app': () => [200, { ...featuresOf(false, 'default'), findings: [] }],
      'POST /api/settings?clone=acme/app': () => [200, settingsRead],
    },
    '/settings?tab=config&clone=acme/app',
  );
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const path = new URL(request.url()).pathname;
    const body: unknown = request.postDataJSON();
    sent.push({ path, body });
    const change = appliedChange(path, body);
    if (change === null) return;
    const [key, value] = change;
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
  rowWithSet(
    'models.review',
    ['frontier opus high', 'claude opus max'],
    'cedarloom config set --scope project models.review null',
    { scope: 'project', key: 'models.review', value: null },
  ),
  rowWithSet('features.away', [true, false], 'cedarloom config set --scope local features.away true', {
    scope: 'local',
    key: 'features.away',
    value: true,
  }),
  rowWithSet('hooks', [true, false], 'claude plugin enable cedarloom'),
];

// Model roles with a command reviewer and derived verifier.
const agents = {
  repo: 'acme/app',
  agents: ['claude', 'codex', 'antigravity', 'opencode'],
  knownModels: {
    claude: ['opus', 'sonnet', 'haiku'],
    codex: ['gpt-6.2-sol', 'gpt-6.1-terra'],
    antigravity: ['gemini-4-neon-high'],
    opencode: [],
  },
  roles: [
    {
      role: 'light',
      reviewer: null,
      candidates: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }],
      command: null,
      layer: 'default',
    },
    {
      role: 'review',
      reviewer: 0,
      candidates: [],
      command: 'review-bot',
      layer: 'project',
    },
  ],
  verifier: { agent: 'codex', model: 'gpt-6', effort: 'xhigh' },
};

const agentsAfterRole = {
  ...agents,
  roles: [
    {
      role: 'light',
      reviewer: null,
      candidates: [
        { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
        { agent: 'claude', model: 'sonnet', effort: 'medium' },
      ],
      command: null,
      layer: 'local',
    },
    agents.roles[1],
  ],
};

test('the features tab of Settings groups compact rows with toggles, shows config source only when set, and switches in the chosen scope', async ({
  page,
}) => {
  const initial = featuresOf(false, 'default');
  const afterJudge = {
    ...initial,
    features: { ...initial.features, judge: { ...initial.features.judge, on: false, layer: 'user' } },
  };
  const afterScores = {
    ...afterJudge,
    features: { ...afterJudge.features, scores: { ...afterJudge.features.scores, on: true, layer: 'local' } },
  };
  const sent = await featuresTab(page, initial, [afterJudge, afterScores]);
  await expect(page).toHaveURL(/\/settings\?tab=features/);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Sessions and safety',
    'Scoring',
    'Bench and kaizen',
  ]);
  const guard = page.getByRole('group', { name: 'guard' });
  const judge = page.getByRole('group', { name: 'judge' });
  const scores = page.getByRole('group', { name: 'scores' });
  await expect(guard.getByText('Set in', { exact: false })).toHaveCount(0);
  await expect(guard.getByText('No config sets it')).toHaveCount(0);
  await expect(judge.getByText('Set in user config')).toBeVisible();
  await expect(scores.getByText('Set in local config')).toBeVisible();
  await expect(page.getByRole('group', { name: 'rules' }).getByText('Affects security')).toBeVisible();
  await expect(page.getByRole('group', { name: 'kaizen' }).getByText('Affects security')).toBeVisible();
  await expect(judge.getByText('Affects security')).toHaveCount(0);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await expect(scores.getByRole('switch', { name: 'scores' })).toBeDisabled();
  await judge.getByRole('switch', { name: 'judge' }).click();
  await expect(judge.getByRole('switch', { name: 'judge' })).not.toBeChecked();
  await page.getByRole('radio', { name: /^Local:/ }).check();
  await expect(scores.getByRole('switch', { name: 'scores' })).toBeEnabled();
  await scores.getByRole('switch', { name: 'scores' }).click();
  await expect(scores.getByRole('switch', { name: 'scores' })).toBeChecked();
  expect(sent).toEqual([
    { feature: 'judge', scope: 'user', on: false },
    { feature: 'scores', scope: 'local', on: true },
  ]);
});

const withPartOn = (
  states: ReturnType<typeof featuresOf>,
  name: 'bench' | 'alerts' | 'schedules',
  key: string,
  layer: string,
) => ({
  ...states,
  features: {
    ...states.features,
    [name]: {
      ...states.features[name],
      ...(name === 'schedules' ? { on: true } : {}),
      parts: states.features[name].parts.map((part) => (part.key === key ? { ...part, on: true, layer } : part)),
    },
  },
});

test('the features tab of Settings shows each automatic run under its feature and switches features and parts at the organization scope', async ({
  page,
}) => {
  const before = featuresOf(true, 'user');
  const afterBenchAuto = withPartOn(before, 'bench', 'bench.auto', 'user');
  const afterAlertsOff = {
    ...afterBenchAuto,
    features: {
      ...afterBenchAuto.features,
      alerts: { ...afterBenchAuto.features.alerts, on: false, layer: 'owner' },
    },
  };
  const afterAlertsFix = withPartOn(afterAlertsOff, 'alerts', 'alerts.fix', 'owner');
  const afterSchedule = withPartOn(afterAlertsFix, 'schedules', 'flow.triggers.maintain.enabled', 'owner');
  const sent = await featuresTab(
    page,
    before,
    [afterBenchAuto, afterAlertsOff, afterAlertsFix, afterSchedule],
    '/settings?tab=features',
  );
  const auto = page.getByRole('group', { name: 'bench.auto' }).getByRole('switch', { name: 'bench.auto' });
  await page.getByRole('radio', { name: /^Local:/ }).check();
  await expect(auto).toBeDisabled();
  await page.getByRole('radio', { name: /^User:/ }).check();
  await auto.click();
  await expect(auto).toBeChecked();
  await page.getByRole('radio', { name: /^Organization:/ }).check();
  const alerts = page
    .getByRole('group', { name: 'alerts', exact: true })
    .getByRole('switch', { name: 'alerts', exact: true });
  await alerts.click();
  await expect(alerts).not.toBeChecked();
  const alertsFix = page.getByRole('group', { name: 'alerts.fix' }).getByRole('switch', { name: 'alerts.fix' });
  await alertsFix.click();
  await expect(alertsFix).toBeChecked();
  const maintain = page
    .getByRole('group', { name: 'flow.triggers.maintain.enabled' })
    .getByRole('switch', { name: 'flow.triggers.maintain.enabled' });
  await maintain.click();
  await expect(maintain).toBeChecked();
  expect(sent).toEqual([
    { feature: 'bench', part: 'bench.auto', scope: 'user', on: true },
    { feature: 'alerts', scope: 'owner', on: false },
    { feature: 'alerts', part: 'alerts.fix', scope: 'owner', on: true },
    { feature: 'schedules', part: 'flow.triggers.maintain.enabled', scope: 'owner', on: true },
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
  const confirm = guard.getByRole('group', { name: 'Confirm the change' });
  await expect(confirm.getByText('cedarloom config set --scope user features.guard false')).toBeVisible();
  await expect(confirm.locator(':focus')).toContainText('affects security');
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(sent).toEqual([]);
  await toggle.click();
  await confirm.getByRole('button', { name: 'Turn guard off' }).click();
  await expect(toggle).not.toBeChecked();
  await expect(guard.locator(':focus')).toBeVisible();
  expect(sent).toEqual([{ feature: 'guard', scope: 'user', on: false }]);
});

test('settings: All settings shows the settings of a scope, with the config that decides each and its secrets hidden', async ({
  page,
}) => {
  await viewWith(page, { 'GET /api/settings': () => [200, settingsRead] }, '/settings');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('All settings');
  await expect(page.getByRole('tab')).toHaveText([
    'All settings',
    'Features',
    'Agents',
    'Config',
    'Shortcuts',
    'Extensions',
  ]);
  await expect(page.getByRole('radio', { name: /^Project/ })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Edit models in the Agents tab' })).toHaveAttribute(
    'href',
    '/settings?tab=agents',
  );
  await expect(page.getByRole('group', { name: 'notify.ntfy' })).toContainText(
    'its value is a secret and stays hidden',
  );
  const merge = page.getByRole('group', { name: 'merge', exact: true }).last();
  await expect(merge).toContainText('Your user config decides it.');
  await expect(merge.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await merge.getByRole('switch', { name: 'merge' }).click();
  await expect(merge.getByRole('button', { name: 'Save' })).toBeVisible();
  await page.getByLabel('Only set in this config').click();
  await expect(page.getByRole('group', { name: 'daysKept' })).toHaveCount(0);
  await page.getByLabel('Only set in this config').click();
  await page.getByLabel('Search settings').fill('logDays');
  await expect(page.getByRole('group', { name: 'watch.logDays' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'notify.ntfy' })).toHaveCount(0);
  await page.getByLabel('Search settings').fill('');
  await accessibleInBoth(page);
});

test('settings: the repository picked reads its clone, and without one only the user config can be changed', async ({
  page,
}) => {
  const repos = [
    { repo: 'acme/app', paused: false, clone: '/home/sam/src/app' },
    { repo: 'acme/site', paused: false, clone: null },
  ];
  await viewWith(
    page,
    {
      'GET /api/watcher/repos': () => [200, { repos, findings: [] }],
      'GET /api/settings': () => [200, { ...settingsRead, repo: null }],
      'GET /api/settings?clone=acme/app': () => [200, settingsRead],
    },
    '/settings',
  );
  const repository = page.getByLabel('Repository', { exact: true });
  await expect(repository).toHaveValue('');
  await expect(repository.locator('option')).toHaveCount(2);
  expect(
    await repository.locator('option').evaluateAll((options) => options.map((option) => option.getAttribute('value'))),
  ).toEqual(['', 'acme/app']);
  await expect(page.getByRole('radio', { name: /^Project/ })).toBeDisabled();
  await repository.selectOption('acme/app');
  await expect(page).toHaveURL(/[?&]clone=acme%2Fapp/);
  await expect(page.getByRole('radio', { name: /^Project/ })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Edit models in the Agents tab' })).toHaveAttribute(
    'href',
    /clone=acme%2Fapp/,
  );
});

test('settings: a refused Save or Remove keeps the text entered, after asking as the setting affects merging', async ({
  page,
}) => {
  const reason = 'watch.logDays: must be at least 1';
  const refused: Reply = [409, { code: 'config.refused', params: { key: 'watch.logDays', reason } }];
  const sent = await settingsWith(page, [refused, refused]);
  const logDays = page.getByRole('group', { name: 'watch.logDays' });
  await logDays.getByLabel('watch.logDays').fill('0');
  await logDays.getByRole('button', { name: 'Save' }).click();
  await expect(logDays.getByRole('group', { name: 'Confirm the change' })).toContainText(
    'It affects security and merging.',
  );
  await expect(logDays.getByLabel('watch.logDays')).toBeDisabled();
  await logDays.getByRole('button', { name: 'Make the change' }).click();
  await expect(logDays.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays')).toHaveValue('0');
  await logDays.getByRole('button', { name: 'Remove' }).click();
  await expect(logDays.getByRole('group', { name: 'Confirm the change' })).toContainText('This removes watch.logDays');
  await logDays.getByRole('button', { name: 'Make the change' }).click();
  await expect(logDays.getByRole('alert')).toContainText(reason);
  await expect(logDays.getByLabel('watch.logDays')).toHaveValue('0');
  expect(sent).toEqual([
    { path: ['watch', 'logDays'], scope: 'user', value: 0 },
    { path: ['watch', 'logDays'], scope: 'user', value: null },
  ]);
});

test('settings: a change that affects security asks first, then says it is saved', async ({ page }) => {
  const user = { ...settingsRead.values.user, workerPermissionMode: 'dontAsk' };
  const sent = await settingsWith(page, [[200, { ...settingsRead, values: { ...settingsRead.values, user } }]]);
  const mode = page.getByRole('group', { name: 'workerPermissionMode', exact: true }).last();
  await mode.getByLabel('workerPermissionMode').selectOption('dontAsk');
  await mode.getByRole('button', { name: 'Save' }).click();
  await expect(mode.getByRole('group', { name: 'Confirm the change' })).toContainText(
    'This sets workerPermissionMode to "dontAsk" in your user config. It affects security.',
  );
  await accessible(page);
  await mode.getByRole('button', { name: 'Make the change' }).click();
  await expect(mode.getByRole('status')).toHaveText('Saved workerPermissionMode in the user config.');
  expect(sent).toEqual([{ path: ['workerPermissionMode'], scope: 'user', value: 'dontAsk' }]);
});

test('settings: the Config and Agents tabs open from their addresses', async ({ page }) => {
  await viewWith(
    page,
    { 'GET /api/config': () => [200, compared], 'GET /api/agents': () => [200, agents] },
    '/settings?tab=config',
  );
  await expect(page.getByRole('tablist').first().getByRole('tab', { selected: true })).toHaveText('Config');
  await expect(page.getByRole('tablist', { name: 'Agents' })).toBeVisible();
  await accessibleInBoth(page);
  await page.goto(new URL('/settings?tab=agents', target.url).href);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Agents');
  await expect(page.getByRole('group', { name: 'light' })).toBeVisible();
  await accessibleInBoth(page);
});

test('the Config tab picks agents via sub-tabs with differing counts, edits inputs in place, and confirms security writes', async ({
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
  await days.getByRole('button', { name: 'Save' }).click();
  const kaizen = page.getByRole('group', { name: 'features.kaizen' });
  await kaizen.getByRole('button', { name: 'Set recommended for features.kaizen' }).click();
  const confirm = kaizen.getByRole('group', { name: 'Confirm the change' });
  await expect(confirm).toContainText('cedarloom config set --scope user features.kaizen false');
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await kaizen.getByRole('switch').click();
  await kaizen.getByRole('button', { name: 'Make the change' }).click();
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

test('the Config tab Set all recommended lists every change for the agent and applies them once confirmed', async ({
  page,
}) => {
  const sent = await editableConfig(page);
  await page.getByRole('button', { name: 'Set all recommended' }).click();
  const confirm = page.getByRole('group', { name: 'Set all recommended' });
  await expect(confirm).toContainText('Apply 4 recommended changes for claude-code?');
  await expect(confirm).toContainText('cedarloom config set --scope user features.kaizen false');
  await expect(confirm.getByText('Affects security')).toBeVisible();
  expect(sent).toEqual([]);
  await accessibleInBoth(page);
  await confirm.getByRole('button', { name: 'Apply all (4)' }).click();
  await expect(page.getByText('Applied 4 recommended settings for claude-code.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set all recommended' })).toHaveCount(0);
  expect(sent).toEqual([
    { path: '/api/features/switch', body: { feature: 'judge', scope: 'user', on: false } },
    { path: '/api/features/switch', body: { feature: 'kaizen', scope: 'user', on: false } },
    { path: '/api/settings', body: { path: ['mode'], scope: 'user', value: 'here' } },
    { path: '/api/settings', body: { path: ['daysKept'], scope: 'user', value: 7 } },
  ]);
});

test('the Config tab applies structured set targets with null resets and scopes while keeping vendor rows copyable', async ({
  page,
}) => {
  const sent = await editableConfig(page, structuredCompareRows);
  const hooksRow = page.getByRole('group', { name: 'hooks' });
  await expect(hooksRow.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(hooksRow.getByRole('button', { name: /Set recommended/ })).toHaveCount(0);

  const buildRow = page.getByRole('group', { name: 'models.build' });
  await buildRow.getByRole('button', { name: 'Set recommended for models.build' }).click();
  const buildConfirm = buildRow.getByRole('group', { name: 'Confirm the change' });
  await expect(buildConfirm).toContainText('cedarloom config set --scope user grades.claude.frontier null');
  await buildConfirm.getByRole('button', { name: 'Make the change' }).click();
  await expect(buildRow).toContainText('Matches');

  await page.getByRole('button', { name: 'Set all recommended' }).click();
  const confirm = page.getByRole('group', { name: 'Set all recommended' });
  await expect(confirm).toContainText('cedarloom config set --scope project models.review null');
  await expect(confirm).toContainText('cedarloom config set --scope local features.away true');
  await confirm.getByRole('button', { name: 'Apply all (2)' }).click();
  await expect(page.getByText('Applied 2 recommended settings for claude-code.')).toBeVisible();
  expect(sent).toEqual([
    { path: '/api/settings', body: { path: ['grades', 'claude', 'frontier'], scope: 'user', value: null } },
    { path: '/api/settings', body: { path: ['models', 'review'], scope: 'project', value: null } },
    { path: '/api/features/switch', body: { feature: 'away', scope: 'local', on: true } },
  ]);
});

test('the view of agents edits model roles in the picked config layer', async ({ page }) => {
  const sent: [string, unknown][] = [];
  await viewWith(
    page,
    {
      'GET /api/agents': () => [200, agents],
      'POST /api/agents/role': () => [200, agentsAfterRole],
    },
    '/settings?tab=agents',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  await expect(page.getByRole('group', { name: 'review' })).toContainText('review-bot');
  await expect(page.getByRole('group', { name: 'verifier' })).toContainText('codex / gpt-6 / xhigh');
  await inBothSchemes(page, 'agents');

  await page.getByRole('radio', { name: /^Local:/ }).click();
  const light = page.getByRole('group', { name: 'light' });
  await light.getByRole('button', { name: 'Add agent' }).click();
  await light.getByRole('button', { name: 'Move up 2' }).click();
  await light.getByRole('button', { name: 'Save' }).click();
  await expect(light.getByRole('status')).toHaveText('Saved light in the local config.');
  expect(sent).toEqual([
    [
      '/api/agents/role',
      {
        role: 'light',
        reviewer: null,
        scope: 'local',
        candidates: [
          { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
          { agent: 'claude', model: 'sonnet', effort: 'medium' },
        ],
      },
    ],
  ]);
});

test('the Shortcuts view pauses a repository, shows the log lines while the status fails and leads to the Usage report view', async ({
  page,
}) => {
  let sent: unknown;
  let paused = false;
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/watcher': () => [
        502,
        { code: 'command.failed', params: { command: 'cedarloom status', exitCode: 1, message: null } },
      ],
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused }], findings: [] }],
      'POST /api/watcher/pause': () => {
        paused = true;
        return [200, { output: 'paused acme/site\n' }];
      },
      'GET /api/report': () => [200, usageAnswer],
    },
    '/settings?tab=shortcuts',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/pause')) sent = request.postDataJSON();
  });
  await expect(page.getByRole('alert')).toContainText('cedarloom status');
  await expect(page.getByText('polled acme/site')).toBeVisible();
  await expect(page.getByText('no workers')).toBeVisible();
  const row = page.getByRole('row', { name: /acme\/site/ });
  await expect(row).toContainText('Active');
  await expect(page.getByRole('link', { name: 'acme/docs#7' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(page.getByText('paused acme/site')).toBeVisible();
  await expect(row).toContainText('Paused');
  expect(sent).toEqual({ repo: 'acme/site' });
  await accessible(page);
  await page.getByRole('link', { name: 'Open the usage report' }).click();
  await expect(page).toHaveURL(new URL('/cost?tab=usage', target.url).href);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Usage report');
  await expect(page.getByRole('row', { name: /flaky-test/ })).toBeVisible();
});

test('the needs-owner search of Shortcuts asks again when the repositories read anew name another owner', async ({
  page,
}) => {
  let repos = [{ repo: 'acme/site', paused: false }];
  const owners: string[][] = [];
  page.on('request', (request) => {
    const asked = new URL(request.url());
    if (asked.pathname === '/api/needs-owner') owners.push(asked.searchParams.getAll('owner'));
  });
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/watcher/repos': () => [200, { repos, findings: [] }],
      'POST /api/watcher/pause': () => {
        repos = [
          { repo: 'acme/site', paused: true },
          { repo: 'beta/api', paused: false },
        ];
        return [200, { output: 'paused acme/site\n' }];
      },
    },
    '/settings?tab=shortcuts',
  );
  await expect.poll(() => owners).toEqual([['acme']]);
  await page.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(page.getByRole('row', { name: /beta\/api/ })).toBeVisible();
  await expect.poll(() => owners).toEqual([['acme'], ['acme', 'beta']]);
});

test('a paused repository on Shortcuts shows Paused and only Resume, then Active and only Pause once it resumes', async ({
  page,
}) => {
  let paused = true;
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', paused }], findings: [] }],
      'POST /api/watcher/resume': () => {
        paused = false;
        return [200, { output: 'resumed acme/site\n' }];
      },
    },
    '/settings?tab=shortcuts',
  );
  const row = page.getByRole('row', { name: /acme\/site/ });
  await expect(row).toContainText('Paused');
  await expect(row.getByRole('button')).toHaveText(['Resume']);
  await row.getByRole('button', { name: 'Resume acme/site' }).click();
  await expect(row).toContainText('resumed acme/site');
  await expect(row).toContainText('Active');
  await expect(row.getByRole('button')).toHaveText(['Pause']);
  await expect(row.getByRole('button', { name: 'Pause acme/site' })).toBeEnabled();
  await accessible(page);
});

test('a pause whose read of the repositories anew failed offers Resume beside Pause on Shortcuts', async ({ page }) => {
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom watch list --json', exitCode: 1, message: null },
  };
  let headers: Record<string, string> | undefined;
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/watcher/repos': () =>
        headers === undefined
          ? [200, { repos: [{ repo: 'acme/site', paused: false }], findings: [] }]
          : [200, { repos: [{ repo: 'acme/site', paused: false }], findings: [] }, headers],
      'POST /api/watcher/pause': () => {
        headers = { age: '30', 'cedarloom-failure': encodeURIComponent(JSON.stringify(failed)) };
        return [200, { output: 'paused acme/site\n' }];
      },
    },
    '/settings?tab=shortcuts',
  );
  const row = page.getByRole('row', { name: /acme\/site/ });
  await expect(row.getByRole('button')).toHaveText(['Pause']);
  await row.getByRole('button', { name: 'Pause acme/site' }).click();
  await expect(row).toContainText('paused acme/site');
  await expect(row.getByRole('button')).toHaveText(['Pause', 'Resume']);
  await accessible(page);
});
