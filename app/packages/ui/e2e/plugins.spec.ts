import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  viewWith,
  machine,
  accessibleInBoth,
  postsOf,
  fitsEverywhere,
  fitsPhone,
  paneFits,
  sidePane,
} from './fixtures.ts';
import { extensionFixture, extensions, featuresOf } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// cswap, with switch-next granted or not.
const cswapGranting = (granted: boolean, more: { approved?: boolean; replaces?: string } = {}) => [
  {
    id: 'cswap',
    version: '1.0.0',
    approved: true,
    builtIn: true,
    views: [],
    actions: [
      { name: 'switch-next', description: 'Switch to the next account.', view: 'accounts', granted },
      { name: 'login', description: 'Sign in.', view: 'accounts', granted: false },
    ],
    settings: [],
    ...more,
  },
];

test('plugins page installed: a built-in extension has a switch in place of approve, update and remove', async ({
  page,
}) => {
  const sent = postsOf(page);
  let on = false;
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [
        200,
        cswapGranting(false, { approved: on, replaces: 'https://github.com/acme/old-cswap.git' }),
      ],
      'POST /api/features/switch': () => {
        on = true;
        return [200, { ...featuresOf(false, 'default'), findings: [] }];
      },
    },
    '/plugins',
  );
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'cswap' }).click();
  const cswap = sidePane(page, 'cswap');
  await expect(cswap.getByText('https://github.com/acme/old-cswap.git')).toBeVisible();
  await expect(cswap.getByRole('button')).toHaveCount(1);
  await accessibleInBoth(page);
  await paneFits(page, cswap);
  await cswap.getByRole('button', { name: 'Close' }).click();
  await fitsPhone(page);
  const toggle = main.getByRole('switch', { name: 'cswap' });
  await expect(toggle).not.toBeChecked();
  await toggle.click({ force: true });
  await expect(toggle).toBeChecked();
  await expect(main.getByRole('status')).toBeVisible();
  expect(sent).toEqual([['/api/features/switch', { feature: 'cswap', scope: 'user', on: true }]]);
});

test('plugins page installed: marks unapproved extensions and supports update, typed-id approve and remove', async ({
  page,
}) => {
  const sent = postsOf(page);
  const initialList = extensionFixture('ext-list.json');
  await viewWith(
    page,
    {
      ...extensions,
      'POST /api/extensions/standup/update': () => [200, initialList],
      'GET /api/extensions/standup/review/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b': () => [
        200,
        { output: 'hook Stop runs: "node stop.mjs"' },
      ],
      'POST /api/extensions/standup/approve': () => [200, initialList],
      'POST /api/extensions/standup/remove': () => [200, Array.isArray(initialList) ? initialList.slice(0, 1) : []],
    },
    '/plugins',
  );
  const main = page.getByRole('main');
  await expect(main.getByRole('row', { name: /standup/ })).toContainText('Not approved');
  await main.getByRole('button', { name: 'standup' }).click();
  const standup = sidePane(page, 'standup');
  await expect(standup.getByRole('button', { name: 'Approve' })).toBeVisible();
  await accessibleInBoth(page);

  await standup.getByRole('button', { name: 'Update' }).click();
  await standup.getByRole('form', { name: 'Confirm updating standup' }).getByRole('button', { name: 'Update' }).click();
  await expect(standup.getByRole('status')).toBeVisible();

  await standup.getByRole('button', { name: 'Approve' }).click();
  const approveBox = standup.getByRole('form', { name: 'Confirm approving standup' });
  await expect(approveBox.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await expect(standup.getByText('node stop.mjs')).toBeVisible();
  await paneFits(page, standup);
  await approveBox.getByRole('textbox', { name: 'Type standup to confirm' }).fill('standup');
  await approveBox.getByRole('button', { name: 'Approve' }).click();
  await expect(standup.getByRole('status')).toBeVisible();

  await standup.getByRole('button', { name: 'Remove' }).click();
  await standup.getByRole('form', { name: 'Confirm removing standup' }).getByRole('button', { name: 'Remove' }).click();
  await expect(main.getByRole('status').first()).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/standup/update', { confirm: true }],
    ['/api/extensions/standup/approve', { confirm: 'standup', commit: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b' }],
    ['/api/extensions/standup/remove', { confirm: true }],
  ]);
});

test('plugins page installed: an approved extension with a fetched update shows it and approves its commit', async ({
  page,
}) => {
  const sent = postsOf(page);
  const next = 'b'.repeat(40);
  const notes = {
    id: 'notes',
    version: '1.0.0',
    commit: 'a'.repeat(40),
    approved: true,
    views: [],
    actions: [],
    settings: [],
  };
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, [{ ...notes, update: { version: '2.0.0', commit: next } }]],
      [`GET /api/extensions/notes/review/${next}`]: () => [200, { output: 'changed: bin/notes.mjs' }],
      'POST /api/extensions/notes/approve': () => [200, [{ ...notes, version: '2.0.0', commit: next }]],
    },
    '/plugins',
  );
  await expect(page.getByRole('main').getByText('Version 2.0.0 waits for approval')).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'notes' }).click();
  const row = sidePane(page, 'notes');
  await row.getByRole('button', { name: 'Approve' }).click();
  const box = row.getByRole('form', { name: 'Confirm approving notes' });
  await expect(row.getByText('changed: bin/notes.mjs')).toBeVisible();
  await accessibleInBoth(page);
  await box.getByRole('textbox', { name: 'Type notes to confirm' }).fill('notes');
  await box.getByRole('button', { name: 'Approve' }).click();
  await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  expect(sent).toEqual([['/api/extensions/notes/approve', { confirm: 'notes', commit: next }]]);
});

test('plugins page installed: lists each action the app runs without asking, and Revoke has it ask again', async ({
  page,
}) => {
  const sent = postsOf(page);
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, cswapGranting(true)],
      'POST /api/extensions/cswap/actions/switch-next/revoke': () => [200, cswapGranting(false)],
    },
    '/plugins',
  );
  await page.getByRole('main').getByRole('button', { name: 'cswap' }).click();
  const cswap = sidePane(page, 'cswap');
  await expect(cswap.getByRole('button', { name: 'Revoke switch-next' })).toBeVisible();
  await expect(cswap.getByRole('button', { name: 'Revoke login' })).toHaveCount(0);
  await accessibleInBoth(page);
  await cswap.getByRole('button', { name: 'Revoke switch-next' }).click();
  await expect(cswap.getByRole('status')).toBeVisible();
  await expect(cswap.getByRole('button', { name: 'Revoke switch-next' })).toHaveCount(0);
  expect(sent).toEqual([['/api/extensions/cswap/actions/switch-next/revoke', { confirm: true }]]);
});

test('plugins page add from url: requires a typed id, then asks whether it may run', async ({ page }) => {
  const sent = postsOf(page);
  const initialList = extensionFixture('ext-list.json');
  let installed = false;
  const withNotes = [
    ...(Array.isArray(initialList) ? initialList : []),
    {
      id: 'notes',
      version: '0.1.0',
      commit: 'c'.repeat(40),
      approved: false,
      views: [],
      actions: [],
      settings: [],
    },
  ];
  await viewWith(
    page,
    {
      ...extensions,
      'POST /api/extensions/install-url': () => {
        installed = true;
        return [200, withNotes];
      },
      'GET /api/extensions': () => [200, installed ? withNotes : initialList],
      [`GET /api/extensions/notes/review/${'c'.repeat(40)}`]: () => [200, { output: 'runs: bin/notes.mjs' }],
    },
    '/plugins?tab=url',
  );
  const main = page.getByRole('main');
  await accessibleInBoth(page);
  await expect(main.getByRole('note')).toBeVisible();
  const installBtn = main.getByRole('button', { name: 'Install from URL' });
  await expect(installBtn).toBeDisabled();
  await main.getByRole('textbox', { name: 'Git repository URL' }).fill('https://github.com/acme/cedarloom-notes.git');
  await expect(installBtn).toBeDisabled();
  await main.getByRole('textbox', { name: 'Extension id' }).fill('notes');
  await expect(installBtn).toBeEnabled();
  await installBtn.click();
  await expect(main.getByRole('status')).toBeVisible();
  const notes = sidePane(page, 'notes');
  await expect(notes.getByText('runs: bin/notes.mjs')).toBeVisible();
  await expect(
    notes.getByRole('form', { name: 'Confirm approving notes' }).getByRole('button', { name: 'Approve' }),
  ).toBeDisabled();
  expect(sent).toEqual([
    ['/api/extensions/install-url', { url: 'https://github.com/acme/cedarloom-notes.git', id: 'notes' }],
  ]);
});

test('inventory: Plugins lists the skills, hooks, rules and approved extensions CedarLoom adds to the agents', async ({
  page,
}) => {
  const inventory = {
    skills: ['workflow', 'kaizen'],
    hooks: [
      { agent: 'claude-code', state: 'on', fix: null },
      { agent: 'codex', state: 'off', fix: 'trust hooks in Codex' },
    ],
    rules: [
      { name: 'organization', file: '/org/rules.md', error: 'EACCES' },
      { name: 'working rules', file: '/plugin/instructions/global.md', error: null },
    ],
    extensions: [{ id: 'ponytail', version: '0.2.0' }],
  };
  await viewWith(page, { ...machine, 'GET /api/inventory': () => [200, inventory] }, '/plugins?tab=inventory');
  const main = page.getByRole('main');
  await expect(main.getByRole('row', { name: /kaizen/ })).toContainText('Skills');
  const codex = main.getByRole('row', { name: /codex/ });
  await expect(codex.getByText('Off')).toBeVisible();
  await expect(codex.getByText('trust hooks in Codex')).toBeVisible();
  await expect(main.getByText('/plugin/instructions/global.md')).toBeVisible();
  await expect(main.getByRole('row', { name: /\/org\/rules\.md/ })).toContainText('EACCES');
  await expect(main.getByText('ponytail', { exact: true })).toBeVisible();
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

test('inventory: each empty part of the inventory says so', async ({ page }) => {
  const empty = { skills: [], hooks: [], rules: [], extensions: [] };
  await viewWith(page, { ...machine, 'GET /api/inventory': () => [200, empty] }, '/plugins?tab=inventory');
  const main = page.getByRole('main');
  // The header is a row too.
  await expect(main.getByRole('row')).toHaveCount(5);
  await expect(main.getByText('No extension is approved.')).toBeVisible();
  await accessibleInBoth(page);
});

test('plugins page installed: the list fits every width in both languages, and an empty one says so', async ({
  page,
}) => {
  await viewWith(page, extensions, '/plugins');
  await expect(page.getByRole('main').getByRole('button', { name: 'standup' })).toBeVisible();
  await fitsEverywhere(page);
  await viewWith(page, { ...extensions, 'GET /api/extensions': () => [200, []] }, '/plugins');
  await expect(page.getByRole('main').getByText('No extension is installed.')).toBeVisible();
});
