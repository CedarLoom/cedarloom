import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { settingsRead } from './view-fixtures.ts';
import {
  target,
  type Answers,
  viewWith,
  machine,
  dashboards,
  accessibleInBoth,
  fitsEverywhere,
  fitsPhone,
  paneFits,
  sidePane,
} from './fixtures.ts';
import { stats } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const accountUse = (pct: number) => ({ pct, resetsAt: '2026-12-10T15:00:00.000Z' });
const accountRow = (id: string, active: boolean, disabled: boolean, pct: number) => ({
  id,
  name: null,
  active,
  disabled,
  kind: 'subscription',
  status: 'ok',
  readAt: '2026-12-10T11:58:00.000Z',
  fiveHour: accountUse(pct),
  sevenDay: accountUse(pct / 2),
  others: [],
  models: {},
  lines: { fiveHour: 90, weekly: 95, from: 'account' },
});
// Antigravity's signed-in account with two models in one quota group and one in another.
const antigravityAccounts = {
  agent: 'antigravity',
  provider: 'signed-in',
  reader: 'agy usage',
  vendor: 'google',
  signIn: { state: 'signed-in', command: 'agy', app: false },
  listed: true,
  state: 'read',
  accounts: [
    {
      ...accountRow('signed-in', true, false, 0),
      fiveHour: null,
      sevenDay: null,
      models: {
        'gemini-a': {
          fiveHour: accountUse(0.9985625743865967),
          sevenDay: accountUse(94.07892003655434),
          others: [],
          group: 'Gemini',
        },
        'gemini-b': {
          fiveHour: accountUse(0.9985625743865967),
          sevenDay: accountUse(94.07892003655434),
          others: [],
          group: 'Gemini',
        },
        'claude-x': { fiveHour: accountUse(0), sevenDay: accountUse(100), others: [], group: 'Claude' },
      },
    },
  ],
};
const opencodeAccounts = {
  agent: 'opencode',
  provider: 'signed-in',
  reader: 'opencode',
  vendor: null,
  signIn: {
    state: 'unread',
    why: 'OpenCode has no command that tells',
    command: 'opencode auth login',
    app: false,
  },
  listed: true,
  state: 'unknown',
  why: 'the accounts readers failed',
  accounts: [],
};
// The action whose place is Settings.
const setLimit = {
  name: 'set-limit',
  description: 'Switch away at this use.',
  slot: 'accounts.row',
  row: 'id',
  role: 'set-limit',
  when: { provider: 'cswap/cswap' },
  input: { type: 'number', minimum: 40, maximum: 99.9 },
};
const accountsAnswers: Answers = {
  ...machine,
  ...dashboards,
  'GET /api/accounts': () => [
    200,
    {
      past: [],
      agents: [
        {
          agent: 'claude',
          provider: 'cswap/cswap',
          reader: 'cswap/cswap',
          vendor: 'anthropic',
          signIn: null,
          listed: true,
          state: 'read',
          accounts: [
            {
              ...accountRow('1', true, false, 40),
              name: 'work',
              models: { fable: { fiveHour: null, sevenDay: accountUse(4), others: [], group: null } },
            },
            accountRow('2', false, true, 88),
          ],
        },
        {
          agent: 'codex',
          provider: 'signed-in',
          reader: 'codex-auth',
          vendor: 'openai',
          signIn: { state: 'signed-in', command: 'codex login', app: true },
          listed: true,
          state: 'read',
          accounts: [
            {
              ...accountRow('signed-in', true, false, 10),
              models: { 'gpt-6': { fiveHour: accountUse(12), sevenDay: null, others: [], group: null } },
            },
          ],
        },
        antigravityAccounts,
        opencodeAccounts,
      ],
    },
  ],
  'GET /api/extensions': () => [
    200,
    [
      {
        id: 'swap',
        version: '1.0.0',
        approved: true,
        views: [
          { name: 'pool', kind: 'stat', command: 'pool', slot: 'accounts.header' },
          { name: 'spent', kind: 'stat', command: 'spent', slot: 'accounts.section' },
        ],
        actions: [
          {
            name: 'use',
            description: 'Switch to this account.',
            slot: 'accounts.row',
            row: 'id',
            role: 'use',
            when: { provider: 'cswap/cswap' },
          },
          {
            name: 'turn-on',
            description: 'Switch this account on.',
            slot: 'accounts.row',
            row: 'id',
            role: 'turn-on',
            when: { provider: 'cswap/cswap' },
          },
          setLimit,
          { name: 'login', description: 'Sign in again.', slot: 'accounts.row', row: 'id', when: { vendor: 'openai' } },
        ],
        settings: [
          {
            name: 'threshold',
            description: 'Switch at this use.',
            schema: { type: 'integer', minimum: 1 },
            slot: 'accounts.header',
            value: 95,
          },
        ],
        themes: [],
      },
    ],
  ],
  'GET /api/extensions/swap/views/pool': () => stats('Pool', 3),
  'GET /api/extensions/swap/views/spent': () => stats('Spent today', 41),
};

test('accounts: a row per account with its name, state, whole-number meters and a meter per quota bucket, its actions placed by role where their when matches, and the header and section slots', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await viewWith(page, accountsAnswers, '/accounts');
  const main = page.getByRole('main');
  const claude = main.getByRole('table').first();
  await expect(claude.getByRole('row', { name: /^work 1 / }).first()).toContainText('Active');
  await expect(main.getByRole('meter', { name: 'claude account 1 fable: 7-day window' })).toHaveAttribute(
    'aria-valuenow',
    '4',
  );
  await expect(claude.getByRole('row', { name: /^2 / })).toContainText('Off');
  await expect(main.getByRole('meter', { name: 'claude account 2: 5-hour window' })).toHaveAttribute(
    'aria-valuenow',
    '88',
  );
  await expect(main.getByRole('meter', { name: 'codex account signed-in gpt-6: 5-hour window' })).toHaveAttribute(
    'aria-valuenow',
    '12',
  );
  // The account's buckets share its row; percents show whole; no action matches Antigravity, so it has no Action column.
  const antigravity = main.getByRole('table').nth(2);
  await expect(antigravity.getByRole('row')).toHaveCount(2);
  await expect(antigravity.getByRole('row').nth(1)).toContainText('1%');
  await expect(antigravity.getByRole('row').nth(1)).toContainText('94%');
  await expect(antigravity.getByRole('columnheader')).toHaveCount(3);
  await expect(main.getByText('Not read: the accounts readers failed')).toBeVisible();
  await fitsPhone(page);
  // use matches cswap's rows, off on the active account and on one that is off; login, with no role, stands in the side
  // column of the openai vendor's account.
  await expect(main.getByRole('button', { name: /^use for / })).toHaveText(['use', 'use']);
  await expect(main.getByRole('button', { name: 'use for 2' })).toHaveAttribute('aria-disabled', 'true');
  await expect(main.getByRole('switch', { name: 'Account 2 on' })).not.toBeChecked();
  const toolbar = main.getByRole('group', { name: 'Extension controls' });
  await expect(toolbar).toContainText('Pool 3');
  await expect(main.getByRole('heading', { name: 'spent' })).toBeVisible();
  // A section on an extension's provider has no sign-in of the app's own.
  await expect(main.getByRole('button', { name: 'Sign in to codex' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Sign in to claude' })).toHaveCount(0);
  await accessibleInBoth(page);

  await toolbar.getByRole('button', { name: 'swap settings' }).click();
  await expect(page.getByRole('dialog').getByRole('group', { name: 'threshold' })).toBeVisible();
});

test('accounts: a row action asks in the side column, one question at a time, and Cancel gives the focus back', async ({
  page,
}) => {
  await viewWith(page, accountsAnswers, '/accounts');
  const main = page.getByRole('main');
  // The switch of an account that is off asks to run turn-on.
  await main.getByRole('switch', { name: 'Account 2 on' }).click();
  const ask = page.getByRole('complementary', { name: 'turn-on of the extension swap' });
  await expect(ask.getByText(`cedarloom ext run swap turn-on --row '"2"' --confirm --json`)).toBeVisible();
  // An account takes the column from the question, and its own action asks above it.
  await main.getByRole('button', { name: 'signed-in' }).first().press('Enter');
  await expect(ask).toHaveCount(0);
  const codex = sidePane(page, 'codex signed-in');
  await codex.getByRole('button', { name: 'login for signed-in' }).click();
  const login = page.getByRole('complementary', { name: 'login of the extension swap' });
  await expect(login).toContainText(`cedarloom ext run swap login --row '"signed-in"' --confirm --json`);
  // Escape closes the question alone.
  await expect(login.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(login).toHaveCount(0);
  await expect(codex.getByRole('button', { name: 'login for signed-in' })).toBeFocused();
});

test('accounts: an account opens by keyboard in the side column with its other actions, and its limits are in Settings', async ({
  page,
}) => {
  await viewWith(page, accountsAnswers, '/accounts');
  const name = page.getByRole('main').getByRole('table').nth(1).getByRole('button', { name: 'signed-in' });
  await name.focus();
  await page.keyboard.press('Enter');
  const codex = sidePane(page, 'codex signed-in');
  await expect(codex.getByRole('button', { name: 'login for signed-in' })).toBeVisible();
  await accessibleInBoth(page);
  await paneFits(page, codex);
  await page.keyboard.press('Escape');
  await expect(codex).toHaveCount(0);
  await expect(name).toBeFocused();
});

test('accounts: the limit of an account is set in Settings alone, by keyboard and in the side column', async ({
  page,
}) => {
  // Before the windows of the answers reset, which empties them.
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await viewWith(page, { ...accountsAnswers, 'GET /api/settings': () => [200, settingsRead] }, '/accounts');
  const main = page.getByRole('main');
  await main.getByRole('table').first().getByRole('button', { name: 'work 1' }).press('Enter');
  await expect(sidePane(page, 'claude work')).toBeVisible();
  await expect(page.getByRole('button', { name: /^set-limit/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await main.getByRole('link', { name: 'Change the limits in Settings' }).first().press('Enter');
  await expect(page).toHaveURL(/\/settings\/limits$/);
  // The use now stands above the line it is held to.
  const line = main.getByRole('group', { name: 'usage.lines.claude.fiveHour', exact: true });
  await expect(line.getByRole('meter')).toHaveAttribute('aria-valuenow', '40');
  await main.getByRole('button', { name: 'set-limit for 1' }).press('Enter');
  const ask = page.getByRole('complementary', { name: 'set-limit of the extension swap' });
  await expect(ask.getByRole('spinbutton')).toHaveValue('90');
  await accessibleInBoth(page);
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'set-limit for 1' })).toBeFocused();
  await fitsEverywhere(page);
});

test('accounts: each account shows both windows and when it is full again or held until, and an agent without one says so', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  const held = {
    ...accountRow('3', false, false, 92),
    sevenDay: { pct: 30, resetsAt: '2026-12-14T09:00:00.000Z' },
  };
  const agent = {
    agent: 'claude',
    provider: 'signed-in',
    reader: 'claude',
    vendor: 'anthropic',
    signIn: { state: 'signed-in', command: 'claude auth login', app: true },
    listed: true,
    state: 'read',
    accounts: [{ ...accountRow('1', true, false, 40), name: 'work' }, held],
  };
  const empty = { ...antigravityAccounts, accounts: [] };
  await viewWith(
    page,
    { ...accountsAnswers, 'GET /api/accounts': () => [200, { past: [], agents: [agent, empty] }] },
    '/accounts',
  );
  await expect(page.getByRole('main').getByText('No accounts.')).toBeVisible();
  const rows = page.getByRole('main').getByRole('table').getByRole('row');
  const [five, seven] = [rows.nth(2).getByRole('cell').nth(1), rows.nth(2).getByRole('cell').nth(2)];
  await expect(five).toContainText('full again');
  await expect(seven).toContainText('full again');
  // From a day on with its weekday.
  await expect(seven).toContainText('Mon');
  await expect(rows.nth(2).getByRole('cell').first()).toContainText('At its line until');
  await expect(rows.nth(1).getByRole('cell').first()).not.toContainText('At its line until');
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

// An agent on the signed-in provider whose usage is unread, with the state of its sign-in.
const signedAgent = (agent: string, signIn: object, extra: object = {}) => ({
  agent,
  provider: 'signed-in',
  reader: agent,
  vendor: null,
  signIn,
  listed: true,
  state: 'unknown',
  why: `${agent} gave no usage`,
  accounts: [],
  ...extra,
});
const reportOf =
  (...agents: object[]) =>
  (): [number, unknown] => [200, { past: [], agents }];
const claudeOut = signedAgent('claude', { state: 'signed-out', command: 'claude auth login', app: true });
const claudeIn = signedAgent('claude', { state: 'signed-in', command: 'claude auth login', app: true });

test('accounts: system account state: each section says signed in, signed out, not installed or why it is unread, and the command to run by hand where the app cannot', async ({
  page,
}) => {
  const agents = [
    claudeOut,
    signedAgent('codex', { state: 'signed-in', command: 'codex login', app: true }),
    signedAgent('antigravity', { state: 'not-installed', command: 'agy', app: false }),
    signedAgent(
      'copilot',
      { state: 'unread', why: 'no command prints it', command: 'copilot login', app: false },
      { why: 'no command prints it' },
    ),
  ];
  await viewWith(page, { ...accountsAnswers, 'GET /api/accounts': reportOf(...agents) }, '/accounts');
  const main = page.getByRole('main');
  await expect(main.getByText('Signed out.')).toHaveCount(1);
  await expect(main.getByText('Signed in.')).toHaveCount(1);
  await expect(main.getByText('Not installed on this machine.')).toHaveCount(1);
  // The reason shows once, and only a signed-in agent also says why its usage is unread.
  await expect(main.getByText('Not read: no command prints it')).toHaveCount(1);
  await expect(main.getByText('Not read: codex gave no usage')).toBeVisible();
  await expect(main.getByText('Not read: claude gave no usage')).toHaveCount(0);
  await expect(main.getByText('copilot login', { exact: true })).toBeVisible();
  await expect(main.getByText('agy', { exact: true })).toHaveCount(0);
  await expect(main.getByRole('button', { name: /^Sign in to / })).toHaveCount(2);
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

const RUN = '3f2b8c1d-4e5a-4b6c-8d7e-9f0a1b2c3d4e';
const SIGN_IN_LINK = 'https://claude.com/cai/oauth/authorize?state=example';
const linkLine = { progress: `Open this link in a browser on this machine and sign in: ${SIGN_IN_LINK}` };
const askLine = { ask: 'Enter the code if the sign-in page shows one.' };

test('accounts: system account sign-in asks first, shows the link, sends the code once and says when it is signed in', async ({
  page,
}) => {
  let state = { run: RUN, lines: [linkLine, askLine], asking: true, ended: false } as object;
  let agent = claudeOut;
  const sent: [string, unknown][] = [];
  await viewWith(
    page,
    {
      ...accountsAnswers,
      'GET /api/accounts': () => reportOf(agent)(),
      'POST /api/accounts/claude/sign-in': () => [200, state],
      [`GET /api/extension-runs/${RUN}`]: () => [200, state],
      [`POST /api/extension-runs/${RUN}/reply`]: () => {
        agent = claudeIn;
        state = {
          run: RUN,
          lines: [linkLine, askLine],
          asking: false,
          ended: true,
          output: '{"done":"Claude Code is signed in."}',
        };
        return [200, state];
      },
    },
    '/accounts',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Sign in to claude' }).click();
  const ask = page.getByRole('complementary', { name: 'Sign in to claude' });
  await expect(ask.getByText('claude auth login', { exact: true })).toBeVisible();
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(ask.getByRole('link', { name: SIGN_IN_LINK })).toHaveAttribute('href', SIGN_IN_LINK);
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  const code = ask.getByLabel('Sign-in code', { exact: true });
  await expect(code).toHaveAttribute('type', 'password');
  await accessibleInBoth(page);
  await code.fill('abc#123');
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(ask.getByText('claude is signed in.')).toBeVisible();
  await expect(main.getByText('Signed in.', { exact: true })).toBeVisible();
  expect(sent).toEqual([
    ['/api/accounts/claude/sign-in', { confirm: true }],
    [`/api/extension-runs/${RUN}/reply`, { value: 'abc#123', ask: 1 }],
  ]);
});

test('accounts: system account sign-in can be stopped while it runs', async ({ page }) => {
  const going = { run: RUN, lines: [linkLine], asking: false, ended: false };
  let state: object = going;
  const command = 'cedarloom sign-in claude --confirm --json';
  await viewWith(
    page,
    {
      ...accountsAnswers,
      'GET /api/accounts': reportOf(claudeOut),
      'POST /api/accounts/claude/sign-in': () => [200, state],
      [`GET /api/extension-runs/${RUN}`]: () => [200, state],
      [`POST /api/extension-runs/${RUN}/stop`]: () => {
        state = { ...going, ended: true, refusal: { code: 'command.stopped', params: { command } } };
        return [200, state];
      },
    },
    '/accounts',
  );
  await page.getByRole('main').getByRole('button', { name: 'Sign in to claude' }).click();
  const ask = page.getByRole('complementary', { name: 'Sign in to claude' });
  await ask.getByRole('button', { name: 'Sign in', exact: true }).click();
  await ask.getByRole('button', { name: 'Stop' }).click();
  await expect(ask.getByText(command)).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
});
