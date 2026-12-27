import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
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
        {
          agent: 'opencode',
          provider: 'signed-in',
          reader: 'opencode',
          vendor: null,
          listed: true,
          state: 'unknown',
          why: 'opencode not on PATH',
          accounts: [],
        },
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
  await expect(main.getByText('Not read: opencode not on PATH')).toBeVisible();
  await fitsPhone(page);
  // use matches cswap's rows, off on the active account and on one that is off; login, with no role, stands in the side
  // column of the openai vendor's account.
  await expect(main.getByRole('button', { name: /^use for / })).toHaveText(['use', 'use']);
  await expect(main.getByRole('button', { name: 'use for 2' })).toHaveAttribute('aria-disabled', 'true');
  await expect(main.getByRole('switch', { name: 'Account 2 on' })).not.toBeChecked();
  const toolbar = main.getByRole('group', { name: 'Extension controls' });
  await expect(toolbar).toContainText('Pool 3');
  await expect(main.getByRole('heading', { name: 'spent' })).toBeVisible();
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

test('accounts: an account opens by keyboard in the side column with its lines and its other actions', async ({
  page,
}) => {
  await viewWith(page, accountsAnswers, '/accounts');
  const name = page.getByRole('main').getByRole('table').nth(1).getByRole('button', { name: 'signed-in' });
  await name.focus();
  await page.keyboard.press('Enter');
  const codex = sidePane(page, 'codex signed-in');
  await expect(codex.getByRole('button', { name: 'login for signed-in' })).toBeVisible();
  await expect(codex).toContainText('new work stops at');
  await accessibleInBoth(page);
  await paneFits(page, codex);
  await page.keyboard.press('Escape');
  await expect(codex).toHaveCount(0);
  await expect(name).toBeFocused();
});

test('accounts: each account shows both windows and when each is full again, and one at its line until when it is held', async ({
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
    listed: true,
    state: 'read',
    accounts: [{ ...accountRow('1', true, false, 40), name: 'work' }, held],
  };
  await viewWith(
    page,
    { ...accountsAnswers, 'GET /api/accounts': () => [200, { past: [], agents: [agent] }] },
    '/accounts',
  );
  const rows = page.getByRole('main').getByRole('table').getByRole('row');
  const [five, seven] = [rows.nth(2).getByRole('cell').nth(1), rows.nth(2).getByRole('cell').nth(2)];
  await expect(five).toContainText('full again');
  await expect(seven).toContainText('full again');
  // From a day on with its weekday.
  await expect(seven).toContainText('Mon');
  await expect(rows.nth(2).getByRole('cell').first()).toContainText('At its line until');
  await expect(rows.nth(1).getByRole('cell').first()).not.toContainText('At its line until');
  await fitsEverywhere(page);
});

test('accounts: an agent without an account says so', async ({ page }) => {
  const agent = { ...antigravityAccounts, accounts: [] };
  await viewWith(
    page,
    { ...accountsAnswers, 'GET /api/accounts': () => [200, { past: [], agents: [agent] }] },
    '/accounts',
  );
  await expect(page.getByRole('main').getByText('No accounts.')).toBeVisible();
  await accessibleInBoth(page);
});
