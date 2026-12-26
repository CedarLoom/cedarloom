import { GuardList } from '@cedarloom/core';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  accessibleInBoth,
  type Answers,
  boxOf,
  inBothSchemes,
  machine,
  recordedRead,
  type Reply,
  target,
  viewWith,
} from './fixtures.ts';
import { settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const answers: Answers = {
  ...machine,
  'GET /api/guard': () => [200, recordedRead('guard-list.json')],
  'GET /api/settings': () => [200, settingsRead],
};

type Sent = { path: string[]; scope: string; value: unknown };

// The Guards tab with `rule` open over a user config that takes what is written to it, unless `refused`; the bodies of the writes.
const withRule = async (page: Page, rule: string, refused?: Reply): Promise<Sent[]> => {
  const list = GuardList.parse(recordedRead('guard-list.json'));
  const sent: Sent[] = [];
  let entry: { enabled: boolean } | null = null;
  const settings = (): Reply => {
    const user = { ...settingsRead.values.user, guard: { rules: entry === null ? {} : { [rule]: entry } } };
    return [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  };
  const rules = (): Reply => {
    const off = { action: 'allow', layer: 'user', state: 'off' };
    return [
      200,
      {
        ...list,
        rules: list.rules.map((one) =>
          one.id === rule && entry?.enabled === false ? Object.assign({}, one, off) : one,
        ),
      },
    ];
  };
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/guard': rules,
      'GET /api/settings': settings,
      'POST /api/settings': (request) => {
        const body: Sent = request.postDataJSON();
        sent.push(body);
        if (refused !== undefined) return refused;
        if (body.value === null) entry = null;
        else entry = { enabled: body.value === true };
        return settings();
      },
    },
    `/settings?tab=guards&rule=${rule}`,
  );
  return sent;
};

// Where the list, the test box and the open rule lie in the window.
const places = async (page: Page) => [
  await boxOf(page.getByRole('region', { name: 'Rules' })),
  await boxOf(page.getByRole('region', { name: 'Test a command or a path' })),
  await boxOf(page.getByRole('region', { name: 'Open rule' })),
];

test('Guards: a filter leaves the list and the test box in place, and a link with filters opens the same view', async ({
  page,
}) => {
  await viewWith(page, answers, '/settings?tab=guards');
  const rules = page.getByRole('region', { name: 'Rules' });
  const testBox = page.getByRole('region', { name: 'Test a command or a path' });
  await expect(rules.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  const before = [await boxOf(rules), await boxOf(testBox)];
  await rules.getByLabel('Provider', { exact: true }).selectOption('jira');
  await expect(rules.getByRole('link', { name: 'github-merge', exact: true })).toHaveCount(0);
  await rules.getByLabel('Search', { exact: true }).fill('no such rule');
  await expect(rules).toContainText('No rule matches the search and the filters.');
  expect([await boxOf(rules), await boxOf(testBox)]).toEqual(before);

  await page.goto(new URL('/settings?tab=guards&provider=github&search=merge&rule=github-merge', target.url).href);
  await expect(rules.getByLabel('Provider', { exact: true })).toHaveValue('github');
  await expect(rules.getByLabel('Search', { exact: true })).toHaveValue('merge');
  await expect(page.getByRole('region', { name: 'Open rule' })).toContainText('gh pr merge 5 --squash');
  await inBothSchemes(page, 'guards');

  await page.goto(new URL('/settings?tab=guards&search=github-ready&rule=github-ready', target.url).href);
  const setting = page.getByRole('region', { name: 'Open rule' }).getByRole('link', { name: 'Settings', exact: true });
  await setting.scrollIntoViewIfNeeded();
  await inBothSchemes(page, 'guards-setting');
});

test('Guards: a rule shows how often it refused something and its newest examples, and a log without a count no zero', async ({
  page,
}) => {
  await viewWith(page, answers, '/settings?tab=guards&rule=github-merge');
  const count = page
    .getByRole('region', { name: 'Rules' })
    .getByRole('row', { name: /github-merge/ })
    .getByRole('cell')
    .nth(3);
  const open = page.getByRole('region', { name: 'Open rule' });
  await expect(count).toHaveText('2');
  await expect(open).toContainText('git push origin feat/x\ngh pr merge 3');

  const list = GuardList.parse(recordedRead('guard-list.json'));
  const problem = 'the action log holds no file of the last seven days';
  const unknown = {
    ...list,
    refusals: { ...list.refusals, problem },
    rules: list.rules.map((rule) => Object.assign({}, rule, { refusals: null })),
  };
  await viewWith(
    page,
    { ...answers, 'GET /api/guard': () => [200, unknown] },
    '/settings?tab=guards&rule=github-merge',
  );
  await expect(page.getByRole('region', { name: 'Rules' })).toContainText(problem);
  await expect(count).not.toHaveText(/\d/);
  await expect(open).not.toContainText('in the last seven days');
});

test('Guards: the test box names the rule that decides, and keeps the answer until the next', async ({ page }) => {
  const asked: unknown[] = [];
  const held = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      ...answers,
      'POST /api/guard/test': async (request) => {
        asked.push(request.postDataJSON());
        if (asked.length === 2) await held.promise;
        return [200, recordedRead('guard-test.json')];
      },
    },
    '/settings?tab=guards',
  );
  await page.getByRole('textbox', { name: 'Command' }).fill('gh pr merge 5 --squash');
  const result = page.getByRole('region', { name: 'Test result' });
  await expect(result.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  await expect(result).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('textbox', { name: 'Command' }).fill('gh pr merge 6');
  await expect.poll(() => asked.length).toBe(2);
  await expect(result).toHaveAttribute('aria-busy', 'true');
  await expect(result.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  held.resolve();
  await expect(result).toHaveAttribute('aria-busy', 'false');
  expect(asked).toEqual([
    { kind: 'command', text: 'gh pr merge 5 --squash' },
    { kind: 'command', text: 'gh pr merge 6' },
  ]);
  await result.getByRole('link', { name: 'github-merge', exact: true }).click();
  await expect(page).toHaveURL(/rule=github-merge/);
  await expect(page.getByRole('region', { name: 'Open rule' })).toContainText('a merge outside the merge path');
});

test('Guards: a rule goes off only after the question, and on and back to built-in without one, and nothing moves', async ({
  page,
}) => {
  const sent = await withRule(page, 'shell-unread');
  const open = page.getByRole('region', { name: 'Open rule' });
  const control = open.getByRole('switch', { name: 'Rule is on' });
  const row = page.getByRole('region', { name: 'Rules' }).getByRole('row', { name: /shell-unread/ });
  const said = open.getByRole('region', { name: 'Last change' });
  await expect(control).toBeEnabled();
  await expect(open.getByRole('button', { name: 'Reset' })).toBeDisabled();
  const before = await places(page);

  await control.click();
  const question = open.getByRole('group', { name: 'Switch the rule off' });
  await expect(question).toContainText('gh pr "$VERB" 5');
  await expect(question.getByRole('alert')).toContainText('The guard then misses commands it cannot read');
  expect(await places(page)).toEqual(before);
  await expect(question.getByRole('button', { name: 'Switch the rule off' })).toBeInViewport({ ratio: 1 });
  await inBothSchemes(page, 'guards-off');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(control).toBeFocused();
  await expect(control).toBeChecked();
  expect(sent).toEqual([]);

  await control.click();
  await question.getByRole('button', { name: 'Switch the rule off' }).click();
  await expect(said).toHaveText('Saved: off in your config.');
  await expect(control).not.toBeChecked();
  await expect(row).toContainText('Off');
  expect(await places(page)).toEqual(before);

  await control.click();
  await expect(said).toHaveText('Saved: on in your config.');
  await expect(row).not.toContainText('Off');
  await open.getByRole('button', { name: 'Reset' }).click();
  await expect(said).toHaveText('Reset: your config no longer sets this rule.');
  await expect(open.getByRole('button', { name: 'Reset' })).toBeDisabled();
  expect(await places(page)).toEqual(before);
  expect(sent).toEqual([
    { path: ['guard', 'rules', 'shell-unread'], scope: 'user', value: { enabled: false } },
    { path: ['guard', 'rules', 'shell-unread', 'enabled'], scope: 'user', value: true },
    { path: ['guard', 'rules', 'shell-unread'], scope: 'user', value: null },
  ]);
});

test('Guards: on a narrow window, where the page scrolls and not the pane, a switch at the lower edge brings its question into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await withRule(page, 'shell-unread');
  const open = page.getByRole('region', { name: 'Open rule' });
  const control = open.getByRole('switch', { name: 'Rule is on' });
  const question = open.getByRole('group', { name: 'Switch the rule off' });
  await expect(control).toBeEnabled();
  await control.evaluate((node) => node.scrollIntoView({ block: 'end' }));
  await control.click();
  await expect(question.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(question.getByRole('button', { name: 'Switch the rule off' })).toBeInViewport({ ratio: 1 });
});

test('Guards: a refused switch says why in place and leaves the rule on', async ({ page }) => {
  const reason = 'not written: the loader refuses the result: '.repeat(6);
  const params = { key: 'guard.rules.github-merge', reason };
  await withRule(page, 'github-merge', [409, { code: 'config.refused', params }]);
  const open = page.getByRole('region', { name: 'Open rule' });
  const control = open.getByRole('switch', { name: 'Rule is on' });
  await expect(control).toBeEnabled();
  const before = await places(page);
  await control.click();
  await open.getByRole('button', { name: 'Switch the rule off' }).click();
  await expect(open.getByRole('region', { name: 'Last change' })).toContainText('the loader refuses the result');
  await expect(control).toBeChecked();
  expect(await places(page)).toEqual(before);
});

test('Guards: a locked rule, and every rule under a lock of the guard, has no switch and says why', async ({
  page,
}) => {
  await withRule(page, 'guard-files');
  const open = page.getByRole('region', { name: 'Open rule' });
  await expect(open).toContainText('This rule protects the guard itself');
  await expect(open.getByRole('switch')).toHaveCount(0);
  const list = GuardList.parse(recordedRead('guard-list.json'));
  const lock = [{ agent: 'claude', state: 'open', problems: [] }];
  await viewWith(
    page,
    { ...answers, 'GET /api/guard': () => [200, { ...list, lock }] },
    '/settings?tab=guards&rule=github-merge',
  );
  await expect(open).toContainText("An administrator's lock decides on this machine");
  await expect(open.getByRole('switch')).toHaveCount(0);
});

test('Guards: a project that keeps a rule on is named beside the switch', async ({ page }) => {
  const project = { guard: { rules: { 'github-merge': { enabled: true } } } };
  const user = { guard: { rules: { 'github-merge': { enabled: false } } } };
  const overrides = [{ key: 'guard.rules.github-merge.enabled', by: ['acme/app'] }];
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/settings': () => [200, { ...settingsRead, values: { ...settingsRead.values, user, project } }],
      'GET /api/settings/overrides': () => [200, { overrides, findings: [] }],
    },
    '/settings?tab=guards&rule=github-merge',
  );
  const open = page.getByRole('region', { name: 'Open rule' });
  await expect(open.getByRole('switch', { name: 'Rule is on' })).not.toBeChecked();
  await expect(open).toContainText("The project's config keeps this rule on here");
  await expect(open.getByRole('link', { name: 'acme/app' })).toBeVisible();
});

for (const [path, query, tested, looks] of [
  ['/projects/acme/app', '?clone=acme%2Fapp', 1, (page: Page) => inBothSchemes(page, 'guards-project')],
  ['/projects/acme/site', '?repo=acme%2Fsite', 0, accessibleInBoth],
  ['/projects/acme', '?owner=acme', 0, accessibleInBoth],
] as const) {
  test(`Guards: ${path} shows the rules that hold there without a switch, with the way to your own`, async ({
    page,
  }) => {
    const list = GuardList.parse(recordedRead('guard-list.json'));
    const byOwner = list.rules.map((one) =>
      one.id === 'shell-unread' ? Object.assign({}, one, { layer: 'owner' }) : one,
    );
    const repos = [
      { repo: 'acme/app', workMode: 'build', clone: '/work/app' },
      { repo: 'acme/site', workMode: 'watch', clone: null },
    ];
    const asked: string[] = [];
    await viewWith(
      page,
      {
        ...answers,
        'GET /api/watcher/repos': () => [200, { repos, findings: [] }],
        'GET /api/guard': (request) => {
          asked.push(new URL(request.url()).search);
          return [200, { ...list, rules: byOwner }];
        },
      },
      `${path}?tab=guards`,
    );
    const rules = page.getByRole('region', { name: 'Rules' });
    const open = page.getByRole('region', { name: 'Open rule' });
    await rules.getByRole('link', { name: 'shell-unread', exact: true }).click();
    // The router may name the parameters in another order.
    await expect(page).toHaveURL(
      ({ pathname, searchParams }) =>
        pathname === path && searchParams.get('tab') === 'guards' && searchParams.get('rule') === 'shell-unread',
    );
    await expect(rules.getByRole('row', { name: /shell-unread/ })).toContainText('Organization');
    const own = open.getByRole('link', { name: 'Open it there' });
    await expect(own).toHaveAttribute('href', '/settings?tab=guards&rule=shell-unread');
    await expect(open.getByRole('switch')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Test a command or a path' })).toHaveCount(tested);
    expect(new Set(asked)).toEqual(new Set([query]));
    await looks(page);
  });
}
