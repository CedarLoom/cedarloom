import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  dashboards,
  accessibleInBoth,
  fitsEverywhere,
  machine,
  recordedRead,
  target,
  viewWith,
  type Answers,
} from './fixtures.ts';
import { agentsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// A trigger as `cedarloom triggers list --json` prints it: shipped, on by default, its flow from the default layer.
const shipped = (name: string, trigger: string, flow: string, set: Record<string, unknown>) => ({
  name,
  layer: 'default',
  enabledLayer: 'default',
  workMode: null,
  flowLayer: 'default',
  builtin: true,
  enabled: true,
  supported: true,
  unsupportedReason: null,
  cursor: null,
  trigger,
  flow,
  flowName: null,
  step: null,
  at: null,
  count: null,
  filter: null,
  activeHours: null,
  timezone: null,
  maxRunsPerWindow: null,
  models: null,
  precheck: null,
  nextDue: null,
  mergesLeft: null,
  ...set,
});
const TRIGGERS = [
  shipped('alerts', 'alert.opened', 'builtin/implement', {
    flowName: 'Implement',
    enabled: false,
  }),
  shipped('implement', 'issue.labeled', 'builtin/implement-review', {
    flowName: 'Implement with review',
    layer: 'user',
    flowLayer: 'user',
    filter: { labels: ['cl:ready-for-agent'] },
  }),
  shipped('maintain', 'schedule', 'builtin/maintain', {
    flowName: 'Maintain',
    layer: 'owner',
    enabledLayer: 'owner',
    at: 'Mon 04:00',
    nextDue: '2026-12-28T04:00:00.000Z',
  }),
  shipped('red-main', 'branch.red', 'quick-fix', {
    flowName: 'Quick fix',
    layer: 'local',
    enabledLayer: 'user',
    flowLayer: 'local',
    activeHours: '08:00-20:00',
  }),
];
// What each config layer sets on the triggers.
const values = {
  user: { flow: { triggers: { implement: { flow: 'builtin/implement-review' }, 'red-main': { enabled: true } } } },
  owner: { flow: { triggers: { maintain: { enabled: true } } } },
  local: { flow: { triggers: { 'red-main': { flow: 'quick-fix', activeHours: '08:00-20:00' } } } },
  project: {},
};
const answers: Answers = {
  ...machine,
  ...dashboards,
  'GET /api/watcher/repos': () => [
    200,
    { repos: [{ repo: 'acme/app', workMode: 'build', clone: '/home/sam/src/app' }], findings: [] },
  ],
  'GET /api/triggers': () => [200, { repo: 'acme/app', triggers: TRIGGERS }],
  'GET /api/triggers/events': () => [200, recordedRead('triggers-events.json')],
  'GET /api/flows': () => [200, recordedRead('flow-list.json')],
  'GET /api/agents': () => [200, agentsRead],
  'GET /api/settings': () => [
    200,
    {
      schema: {},
      values,
      hidden: { user: [], owner: [], local: [], project: [] },
      sources: {},
      resolved: { 'autonomy.actions': {} },
      repo: 'acme/app',
    },
  ],
};

test('the Triggers page shows and edits the state and flow of each shipped trigger per scope', async ({ page }) => {
  const puts: unknown[] = [];
  await viewWith(
    page,
    {
      ...answers,
      'PUT /api/triggers/red-main': (request) => {
        puts.push(request.postDataJSON());
        return [200, { repo: 'acme/app', triggers: TRIGGERS }];
      },
    },
    '/triggers?clone=acme/app',
  );
  const redMain = page.getByRole('group', { name: 'red-main' });
  await expect(redMain).toContainText('Set by the user config');
  await expect(redMain).toContainText('Quick fix');
  await expect(redMain).toContainText('Set by the local config');
  await expect(redMain).toContainText('08:00-20:00');
  await expect(page.getByRole('group', { name: 'alerts' })).toContainText('Off');
  await expect(page.getByRole('group', { name: 'implement' })).toContainText('cl:ready-for-agent');
  const maintain = page.getByRole('group', { name: 'maintain' });
  await expect(maintain).toContainText('Set by the organization config');
  await expect(maintain).toContainText('Every Monday at 04:00');
  await accessibleInBoth(page);
  // The CLI starts red-main and alerts by hand for no one.
  const runNow = { name: 'Try it now' };
  await expect(redMain.getByRole('button', runNow)).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'alerts' }).getByRole('button', runNow)).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'maintain' }).getByRole('button', runNow)).toHaveCount(1);
  await page.getByRole('radio', { name: /^Local/ }).check();
  await expect(redMain).toContainText('quick-fix, activeHours');
  await redMain.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('dialog', { name: 'Edit trigger' });
  await expect(form.getByLabel('State')).toHaveValue('');
  await expect(form.getByRole('textbox', { name: 'Name' })).toBeDisabled();
  // axe measures the targets behind the form too, so none may lie under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  await form.getByLabel('State').selectOption('off');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  expect(puts).toEqual([{ scope: 'local', enabled: false, flow: 'quick-fix', activeHours: '08:00-20:00' }]);
});

test('a trigger the work mode holds keeps its own switch, and the mode that holds it stands beside it', async ({
  page,
}) => {
  let enabled = true;
  const held = () =>
    shipped('red-main', 'branch.red', 'quick-fix', { enabled: false, workMode: enabled ? 'watch' : null });
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/triggers': () => [200, { repo: 'acme/app', triggers: [held()] }],
      'POST /api/triggers/red-main/disable': () => {
        enabled = false;
        return [200, { name: 'red-main', scope: 'user', enabled: false, effective: false }];
      },
      'POST /api/triggers/red-main/enable': () => {
        enabled = true;
        return [200, { name: 'red-main', scope: 'user', enabled: true, effective: false }];
      },
    },
    '/triggers?clone=acme/app',
  );
  const card = page.getByRole('group', { name: 'red-main' });
  const own = card.getByRole('switch');
  const holds = card.getByText("Held by the project's work mode Watch");
  await expect(own).toBeChecked();
  await expect(holds).toBeVisible();
  await accessibleInBoth(page);
  await own.press('Space');
  await expect(own).not.toBeChecked();
  await expect(holds).toHaveCount(0);
  await own.press('Space');
  await expect(own).toBeChecked();
  await expect(holds).toBeVisible();
});

// The server of the form, which records in `sent` what a save and a run send.
const formServer = () => {
  const sent: { path: string; body: unknown }[] = [];
  const kept = (path: string, answer: unknown) => (request: { postDataJSON: () => unknown }) => {
    sent.push({ path, body: request.postDataJSON() });
    return [200, answer] as [number, unknown];
  };
  const hash = '1'.repeat(64);
  const routes: Answers = {
    ...answers,
    'GET /api/flows/catalog': () => [200, recordedRead('flow-catalog.json')],
    'POST /api/triggers/preview': () => [
      200,
      {
        repo: 'acme/app',
        trigger: 'pr.opened',
        state: false,
        since: null,
        matches: [],
        nextDue: null,
        mergesLeft: null,
      },
    ],
    'POST /api/flows/save': kept('save', { id: 'x1', file: 'x1.json', previousPlanHash: null, planHash: hash }),
    'PUT /api/triggers/greet': kept('put', { repo: 'acme/app', triggers: TRIGGERS }),
    'POST /api/triggers/greet/run': kept('run', {
      name: 'greet',
      repo: 'acme/app',
      started: true,
      runId: 'flow-1',
      flow: 'x1',
      step: null,
      cursor: null,
    }),
  };
  return { sent, routes };
};

test('the trigger form asks when first, then saves one instruction as a flow of one step with its trigger', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // High enough to show the whole form.
  await page.setViewportSize({ width: 1280, height: 1400 });
  const { sent, routes } = formServer();
  await viewWith(page, routes, '/triggers?clone=acme/app');
  await page.getByRole('button', { name: 'Add trigger' }).click();
  const form = page.getByRole('dialog', { name: 'Add trigger' });
  await expect(form.getByLabel('Step')).toHaveCount(0);
  await form.getByText('When something happens').click();
  await form.getByRole('combobox', { name: 'Event' }).click();
  await page.getByRole('option', { name: /^pr\.opened/ }).click();
  await form.getByText('One skill').click();
  await expect(form.getByRole('combobox', { name: 'Skill' })).toBeVisible();
  await accessibleInBoth(page);
  await form.getByText('One instruction').click();
  await form.getByLabel('Instruction', { exact: false }).last().fill('Say what the change does.');
  await form.getByLabel('Name').fill('greet');
  await form.getByRole('button', { name: 'Try it now' }).click();
  expect(sent).toEqual([]);
  await form.getByRole('group', { name: 'Try trigger greet' }).getByRole('button', { name: 'Try it now' }).click();
  await expect(page.getByText('Started run flow-1.')).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(['save', 'put', 'run']);
  const id = expect.stringMatching(/^trigger-greet-[0-9a-f]{8}$/) as unknown;
  expect(sent[0]?.body).toMatchObject({ scope: 'user', expect: 'none', template: { id } });
  expect(sent[1]?.body).toMatchObject({ scope: 'user', enabled: true, trigger: 'pr.opened', flow: id });
});

test('the focus goes back to the button after a confirm or cancel on a trigger card, and to the result after a delete', async ({
  page,
}) => {
  const greet = shipped('greet', 'schedule', 'quick-fix', { builtin: false, layer: 'user', enabledLayer: 'user' });
  let triggers = [...TRIGGERS, greet];
  await viewWith(
    page,
    {
      ...formServer().routes,
      'GET /api/triggers': () => [200, { repo: 'acme/app', triggers }],
      'POST /api/triggers/greet/remove': () => {
        triggers = TRIGGERS;
        return [200, { removed: true }];
      },
    },
    '/triggers?clone=acme/app',
  );
  const card = page.getByRole('group', { name: 'greet', exact: true });
  const tryNow = card.getByRole('button', { name: 'Try it now' }).first();
  const remove = card.getByRole('button', { name: 'Delete' }).first();
  await tryNow.press('Enter');
  await card.getByRole('group').getByRole('button', { name: 'Try it now' }).press('Enter');
  await expect(card).toContainText('flow-1');
  await expect(tryNow).toBeFocused();
  await remove.press('Enter');
  await card.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(remove).toBeFocused();
  await remove.press('Enter');
  await card.getByRole('group').getByRole('button', { name: 'Delete' }).press('Enter');
  await expect(card).toHaveCount(0);
  await expect(page.locator(':focus')).toHaveText('Deleted greet from the user config.');
});

test('the Triggers page fits from a phone to a wide screen, in English and German', async ({ page }) => {
  await viewWith(page, answers, '/triggers?clone=acme/app');
  await expect(page.getByRole('group', { name: 'red-main' })).toBeVisible();
  await fitsEverywhere(page);
});

test('a trigger says in words when it starts, and saving it moves nothing', async ({ page }) => {
  await viewWith(
    page,
    { ...answers, 'PUT /api/triggers/red-main': () => [200, { repo: 'acme/app', triggers: TRIGGERS }] },
    '/triggers?clone=acme/app',
  );
  const redMain = page.getByRole('group', { name: 'red-main' });
  await expect(redMain).toContainText('When the checks of a branch fail');
  const edit = redMain.getByRole('button', { name: 'Edit' });
  await edit.scrollIntoViewIfNeeded();
  const places = () =>
    page
      .locator('main [role="group"][aria-labelledby]')
      .evaluateAll((cards) => cards.map((card) => JSON.stringify(card.getBoundingClientRect())));
  const before = await places();
  await edit.click();
  const form = page.getByRole('dialog', { name: 'Edit trigger' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(places).toEqual(before);
});
