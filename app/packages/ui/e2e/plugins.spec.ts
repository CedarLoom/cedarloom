import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { target, viewWith, machine, accessibleInBoth } from './fixtures.ts';
import { postsOf } from './posts.ts';
import { extensionFixture, extensions } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// cswap, with switch-next granted or not.
const cswapGranting = (granted: boolean) => [
  {
    id: 'cswap',
    version: '1.0.0',
    approved: true,
    views: [],
    actions: [
      { name: 'switch-next', description: 'Switch to the next account.', view: 'accounts', granted },
      { name: 'login', description: 'Sign in.', view: 'accounts', granted: false },
    ],
    settings: [],
  },
];

test('plugins page installed: marks unapproved extensions and supports update, typed-id approve and remove', async ({
  page,
}) => {
  const sent = postsOf(page);
  const initialList = extensionFixture('ext-list.json');
  await viewWith(
    page,
    {
      ...extensions,
      'POST /api/extensions/cswap/update': () => [200, initialList],
      'POST /api/extensions/standup/approve': () => [200, initialList],
      'POST /api/extensions/standup/remove': () => [200, Array.isArray(initialList) ? initialList.slice(0, 1) : []],
    },
    '/plugins',
  );
  const main = page.getByRole('main');
  const cswap = main.getByRole('group', { name: 'cswap' });
  const standup = main.getByRole('group', { name: 'standup' });
  await expect(standup.getByRole('button', { name: 'Approve' })).toBeVisible();
  await accessibleInBoth(page);

  await cswap.getByRole('button', { name: 'Update' }).click();
  await cswap.getByRole('group', { name: 'Confirm updating cswap' }).getByRole('button', { name: 'Update' }).click();
  await expect(cswap.getByRole('status')).toBeVisible();

  await standup.getByRole('button', { name: 'Approve' }).click();
  const approveBox = standup.getByRole('group', { name: 'Confirm approving standup' });
  await expect(approveBox.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await approveBox.getByRole('textbox', { name: 'Type standup to confirm' }).fill('standup');
  await approveBox.getByRole('button', { name: 'Approve' }).click();
  await expect(standup.getByRole('status')).toBeVisible();

  await standup.getByRole('button', { name: 'Remove' }).click();
  await standup
    .getByRole('group', { name: 'Confirm removing standup' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(main.getByRole('status').first()).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/cswap/update', { confirm: true }],
    ['/api/extensions/standup/approve', { confirm: 'standup', commit: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b' }],
    ['/api/extensions/standup/remove', { confirm: true }],
  ]);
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
  const cswap = page.getByRole('main').getByRole('group', { name: 'cswap' });
  await expect(cswap.getByRole('button', { name: 'Revoke switch-next' })).toBeVisible();
  await expect(cswap.getByRole('button', { name: 'Revoke login' })).toHaveCount(0);
  await accessibleInBoth(page);
  await cswap.getByRole('button', { name: 'Revoke switch-next' }).click();
  await expect(cswap.getByRole('status')).toBeVisible();
  await expect(cswap.getByRole('button', { name: 'Revoke switch-next' })).toHaveCount(0);
  expect(sent).toEqual([['/api/extensions/cswap/actions/switch-next/revoke', { confirm: true }]]);
});

test('plugins page approved and add from url: catalog installs with one confirm, URL requires typed id', async ({
  page,
}) => {
  const sent = postsOf(page);
  const initialList = extensionFixture('ext-list.json');
  const catalogList = extensionFixture('ext-catalog.json');
  const withChangelog = [
    ...(Array.isArray(initialList) ? initialList : []),
    { id: 'changelog', version: '0.1.0', approved: true, catalog: 'match', views: [], actions: [], settings: [] },
  ];
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions/catalog': () => [200, catalogList],
      'POST /api/extensions/install-approved': () => [200, withChangelog],
      'POST /api/extensions/install-url': () => [200, withChangelog],
    },
    '/plugins?tab=approved',
  );
  const main = page.getByRole('main');
  await accessibleInBoth(page);
  const changelog = main.getByRole('group', { name: 'changelog', exact: true });
  await changelog.getByRole('button', { name: 'Install' }).click();
  const confirm = changelog.getByRole('group', { name: 'Confirm installing changelog' });
  await expect(confirm.locator('code')).toBeVisible();
  await confirm.getByRole('button', { name: 'Install' }).click();
  await expect(changelog.getByRole('status')).toBeVisible();
  await expect(changelog.getByRole('button', { name: 'Install', exact: true })).toBeDisabled();

  await main.getByRole('tab', { name: 'Add from URL' }).click();
  await accessibleInBoth(page);
  await expect(main.getByRole('note')).toBeVisible();
  const installBtn = main.getByRole('button', { name: 'Install and approve from URL' });
  await expect(installBtn).toBeDisabled();
  await main.getByRole('textbox', { name: 'Git repository URL' }).fill('https://github.com/acme/cedarloom-notes.git');
  await expect(installBtn).toBeDisabled();
  await main.getByRole('textbox', { name: 'Extension id' }).fill('notes');
  await expect(installBtn).toBeEnabled();
  await installBtn.click();
  await expect(main.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/install-approved', { id: 'changelog', confirm: true }],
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
  await expect(main.getByRole('heading', { name: 'Skills' })).toBeVisible();
  await expect(main.getByText('kaizen', { exact: true })).toBeVisible();
  const codex = main.getByRole('row', { name: /codex/ });
  await expect(codex.getByText('Off')).toBeVisible();
  await expect(codex.getByText('trust hooks in Codex')).toBeVisible();
  await expect(main.getByText('/plugin/instructions/global.md')).toBeVisible();
  await expect(
    main
      .getByRole('listitem')
      .filter({ hasText: '/org/rules.md' })
      .getByText(/EACCES/),
  ).toBeVisible();
  await expect(main.getByText('ponytail', { exact: true })).toBeVisible();
  await accessibleInBoth(page);
});

test('inventory: each empty part of the inventory says so', async ({ page }) => {
  const empty = { skills: [], hooks: [], rules: [], extensions: [] };
  await viewWith(page, { ...machine, 'GET /api/inventory': () => [200, empty] }, '/plugins?tab=inventory');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveCount(4);
  await expect(main.getByRole('table')).toHaveCount(0);
  await expect(main.getByRole('list')).toHaveCount(0);
  await expect(main.locator('code')).toHaveCount(0);
  await accessibleInBoth(page);
});
