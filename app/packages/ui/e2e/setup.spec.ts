import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { accessibleInBoth, fitsEverywhere, machineSetup, target, viewWith } from './fixtures.ts';
import { nothingSetUp } from './nothing-set-up.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const step = /^Set up your agents/;
const reason = 'claude plugin install failed: no network';

test('setup: with no agent the step links to install one', async ({ page }) => {
  await viewWith(page, { ...nothingSetUp, 'GET /api/setup/machine': () => [200, machineSetup([])] }, '/');
  const agents = page.getByRole('main').getByRole('listitem').filter({ hasText: step });
  await expect(agents).toContainText('Not done');
  await expect(agents.getByRole('link', { name: 'Install Codex' })).toHaveAttribute(
    'href',
    'https://developers.openai.com/codex/cli',
  );
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

test('setup: the plugin installs after a yes, a failure shows its reason and is tried again, then the step is done', async ({
  page,
}) => {
  let found = machineSetup([{ agent: 'claude', plugin: null }]);
  let installs = 0;
  await viewWith(
    page,
    {
      ...nothingSetUp,
      'GET /api/setup/machine': () => [200, found],
      'POST /api/setup/machine': () => {
        installs += 1;
        // The first one installs the plugin, then fails to set the models.
        found = machineSetup([{ agent: 'claude' }]);
        if (installs === 1)
          return [
            502,
            { code: 'command.failed', params: { command: 'cedarloom setup', exitCode: 1, message: reason } },
          ];
        return [200, { output: 'installed' }];
      },
    },
    '/',
  );
  const agents = page.getByRole('main').getByRole('listitem').filter({ hasText: step });
  await expect(agents).toContainText('Claude: without the plugin');
  await expect(agents.getByText('cedarloom setup --machine', { exact: true })).toBeVisible();
  const install = agents.getByRole('button', { name: 'Install the plugin' });
  await install.click();
  expect(installs).toBe(0);
  await accessibleInBoth(page);
  await install.click();
  await expect(agents).toContainText(reason);
  await install.click();
  await install.click();
  await expect(agents).toContainText('Claude: ready');
  await expect(agents).toContainText('Done');
  await expect(install).toHaveCount(0);
  await expect(agents.getByText('installed', { exact: true })).toBeFocused();
});

test('setup: an app that only reads shows the states and commands without buttons', async ({ page }) => {
  await viewWith(
    page,
    {
      ...nothingSetUp,
      'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }],
      'GET /api/setup/machine': () => [
        200,
        machineSetup([{ agent: 'codex', plugin: null, signedIn: false }], 'trust the CedarLoom hooks in Codex: /hooks'),
      ],
    },
    '/',
  );
  const agents = page.getByRole('main').getByRole('listitem').filter({ hasText: step });
  await expect(agents).toContainText('Codex: without the plugin, signed out');
  await expect(agents).toContainText('trust the CedarLoom hooks in Codex: /hooks');
  await expect(agents.getByText('codex login', { exact: true })).toBeVisible();
  await expect(agents.getByText('cedarloom setup --machine', { exact: true })).toBeVisible();
  await expect(agents.getByRole('button', { name: /^(Install|Sign in)/ })).toHaveCount(0);
});
