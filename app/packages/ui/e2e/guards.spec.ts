import { GuardList, ProjectBranchRules } from '@cedarloom/core';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  accessibleInBoth,
  type Answers,
  boxOf,
  fitsEverywhere,
  fitsPhone,
  machine,
  paneFits,
  recordedRead,
  type Reply,
  sidePane,
  target,
  viewWith,
} from './fixtures.ts';
import { unmoved } from './unmoved.ts';
import { settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const answers: Answers = {
  ...machine,
  'GET /api/guard': () => [200, recordedRead('guard-list.json')],
  'GET /api/settings': () => [200, settingsRead],
  'GET /api/rule-texts': () => [200, { limit: 9500, texts: [] }],
  'GET /api/branch-rules': () => [200, { read: null }],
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
    `/settings/guards?rule=${rule}`,
  );
  return sent;
};

const rulesOf = (page: Page) => page.getByRole('region', { name: 'Rules', exact: true });

// Opens a folded group of the rules.
const openGroup = (page: Page, name: string): Promise<void> =>
  rulesOf(page)
    .getByRole('button', { name: new RegExp(`^${name} \\d+ rules?$`) })
    .press('Enter');

test('Guards: a filter moves nothing but the rows, and a link with filters opens the same view', async ({ page }) => {
  // The topic's rows stand above the rules: a window this high shows their filters without a scroll.
  await page.setViewportSize({ width: 1280, height: 1200 });
  await viewWith(page, answers, '/settings/guards');
  const rules = rulesOf(page);
  await openGroup(page, 'GitHub');
  await expect(rules.getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  const field = rules.getByLabel('Search', { exact: true });
  const before = await boxOf(field);
  await rules.getByLabel('Provider', { exact: true }).selectOption('jira');
  await expect(rules.getByRole('link', { name: 'github-merge', exact: true })).toHaveCount(0);
  await field.fill('no such rule');
  await expect(rules).toContainText('No rule matches the search and the filters.');
  expect(await boxOf(field)).toEqual(before);

  await page.goto(new URL('/settings/guards?provider=github&search=merge&rule=github-merge', target.url).href);
  await expect(rules.getByLabel('Provider', { exact: true })).toHaveValue('github');
  await expect(rules.getByLabel('Search', { exact: true })).toHaveValue('merge');
  await expect(sidePane(page, 'github-merge')).toContainText('gh pr merge 5 --squash');
  await accessibleInBoth(page);

  await page.goto(new URL('/settings/guards?search=github-ready&rule=github-ready', target.url).href);
  const setting = sidePane(page, 'github-ready').getByRole('link', { name: 'Settings', exact: true });
  await expect(setting).toHaveAttribute('href', /[?&]key=autonomy\.actions$/);
  await accessibleInBoth(page);
});

test('Guards: the list and an open rule fit every width in both languages', async ({ page }) => {
  await viewWith(page, answers, '/settings/guards');
  await openGroup(page, 'GitHub');
  await expect(rulesOf(page).getByRole('link', { name: 'github-merge', exact: true })).toBeVisible();
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await viewWith(page, answers, '/settings/guards?rule=shell-unread');
  const pane = sidePane(page, 'shell-unread');
  await expect(pane.getByRole('switch')).toBeEnabled();
  await paneFits(page, pane);
  await pane.getByRole('switch').click();
  await expect(pane.getByRole('group', { name: 'Switch the rule off' })).toBeVisible();
  await paneFits(page, pane);
  // On a phone the question and its buttons are in view.
  await page.setViewportSize({ width: 390, height: 800 });
  await withRule(page, 'shell-unread');
  const phone = sidePane(page, 'shell-unread');
  const phoneSwitch = phone.getByRole('switch', { name: 'Rule is on' });
  const asked = phone.getByRole('group', { name: 'Switch the rule off' });
  await expect(phoneSwitch).toBeEnabled();
  await phoneSwitch.click();
  await expect(asked.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(asked.getByRole('button', { name: 'Switch the rule off' })).toBeInViewport({ ratio: 1 });
});

test('Guards: a rule opens, asks and closes by keyboard, and the focus returns to its row', async ({ page }) => {
  await viewWith(page, answers, '/settings/guards?search=shell-unread');
  const link = rulesOf(page).getByRole('link', { name: 'shell-unread', exact: true });
  await link.focus();
  await page.keyboard.press('Enter');
  const pane = sidePane(page, 'shell-unread');
  const control = pane.getByRole('switch', { name: 'Rule is on' });
  await expect(control).toBeEnabled();
  await control.focus();
  await page.keyboard.press('Space');
  await expect(pane.getByRole('button', { name: 'Cancel' })).toBeFocused();
  // The first Escape takes the question back, the second closes the column.
  await page.keyboard.press('Escape');
  await expect(control).toBeFocused();
  await expect(control).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(link).toBeFocused();
});

test('Guards: a rule that is off comes first, and one switched on again stays there', async ({ page }) => {
  const list = GuardList.parse(recordedRead('guard-list.json'));
  let state = 'off';
  const rules = () =>
    list.rules.map((one) => (one.id === 'github-merge' ? Object.assign({}, one, { layer: 'user', state }) : one));
  const user = { ...settingsRead.values.user, guard: { rules: { 'github-merge': { enabled: false } } } };
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/guard': () => [200, { ...list, rules: rules() }],
      'GET /api/settings': () => [200, { ...settingsRead, values: { ...settingsRead.values, user } }],
      'POST /api/settings': () => {
        state = 'on';
        return [200, settingsRead];
      },
    },
    '/settings/guards',
  );
  const first = rulesOf(page).getByRole('group').first();
  await expect(first).toHaveAccessibleName('Turned off');
  await first.getByRole('switch', { name: 'github-merge', exact: true }).press('Space');
  await expect(page.getByText('github-merge: Saved: on in your config.')).toBeVisible();
  await expect(first.getByRole('switch', { name: 'github-merge', exact: true })).toBeChecked();
});

test('Guards: a rule shows how often it refused something and its newest examples, and a log without a count no zero', async ({
  page,
}) => {
  await viewWith(page, answers, '/settings/guards?rule=github-merge');
  const count = rulesOf(page)
    .getByRole('row', { name: /github-merge/ })
    .getByRole('cell')
    .nth(3);
  const open = sidePane(page, 'github-merge');
  await expect(count).toHaveText('2');
  await expect(open).toContainText('git push origin feat/x\ngh pr merge 3');

  const list = GuardList.parse(recordedRead('guard-list.json'));
  const problem = 'the action log holds no file of the last seven days';
  const unknown = {
    ...list,
    refusals: { ...list.refusals, problem },
    rules: list.rules.map((rule) => Object.assign({}, rule, { refusals: null })),
  };
  await viewWith(page, { ...answers, 'GET /api/guard': () => [200, unknown] }, '/settings/guards?rule=github-merge');
  await expect(rulesOf(page)).toContainText(problem);
  await expect(count).not.toHaveText(/\d/);
  await expect(open).not.toContainText('in the last seven days');
});

test('Guards: the test above the rules says that nothing runs, names the rule that decides, and keeps the answer until the next', async ({
  page,
}) => {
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
    '/settings/guards',
  );
  const testBox = page.getByRole('region', { name: 'Test a command or a path' });
  const rules = rulesOf(page);
  await expect(rules).toBeVisible();
  const [above, below] = [await boxOf(testBox), await boxOf(rules)];
  expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(below?.y ?? 0);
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
  await expect(sidePane(page, 'github-merge')).toContainText('a merge outside the merge path');
});

// A refused switch says why in place and leaves the rule on.
const refusedSwitchStaysOn = async (page: Page): Promise<void> => {
  const reason = 'not written: the loader refuses the result: '.repeat(6);
  const params = { key: 'guard.rules.github-merge', reason };
  await withRule(page, 'github-merge', [409, { code: 'config.refused', params }]);
  const merge = sidePane(page, 'github-merge');
  const kept = merge.getByRole('switch', { name: 'Rule is on' });
  await expect(kept).toBeEnabled();
  await kept.click();
  await unmoved(page, async () => {
    await merge.getByRole('button', { name: 'Switch the rule off' }).click();
    await expect(merge.getByRole('region', { name: 'Last change' })).toContainText('the loader refuses the result');
  });
  await expect(kept).toBeChecked();
};

test('Guards: a rule goes off only after the question in the foot, and on and back to built-in without one, and nothing moves', async ({
  page,
}) => {
  const sent = await withRule(page, 'shell-unread');
  const open = sidePane(page, 'shell-unread');
  const control = open.getByRole('switch', { name: 'Rule is on' });
  const row = rulesOf(page).getByRole('row', { name: /shell-unread/ });
  const said = open.getByRole('region', { name: 'Last change' });
  const question = open.getByRole('group', { name: 'Switch the rule off' });
  await expect(control).toBeEnabled();
  await expect(open.getByRole('button', { name: 'Reset' })).toBeDisabled();

  await unmoved(page, async () => {
    await control.click();
    await expect(question).toContainText('Every agent can then do this without you');
  });
  await expect(question.getByRole('alert')).toContainText('The guard then misses commands it cannot read');
  await expect(question.getByRole('button', { name: 'Switch the rule off' })).toBeInViewport({ ratio: 1 });
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await accessibleInBoth(page);
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(control).toBeFocused();
  await expect(control).toBeChecked();
  expect(sent).toEqual([]);

  await control.click();
  await unmoved(page, async () => {
    await question.getByRole('button', { name: 'Switch the rule off' }).click();
    await expect(said).toHaveText('Saved: off in your config.');
    await expect(row).toContainText('Off');
  });
  await expect(control).not.toBeChecked();

  await control.click();
  await expect(said).toHaveText('Saved: on in your config.');
  await expect(row).not.toContainText('Off');
  await open.getByRole('button', { name: 'Reset' }).click();
  await expect(said).toHaveText('Reset: your config no longer sets this rule.');
  await expect(open.getByRole('button', { name: 'Reset' })).toBeDisabled();
  expect(sent).toEqual([
    { path: ['guard', 'rules', 'shell-unread'], scope: 'user', value: { enabled: false } },
    { path: ['guard', 'rules', 'shell-unread', 'enabled'], scope: 'user', value: true },
    { path: ['guard', 'rules', 'shell-unread'], scope: 'user', value: null },
  ]);
  await refusedSwitchStaysOn(page);
});

test('Guards: the switch in the list asks in the side column before a rule goes off, and turns it on at once', async ({
  page,
}) => {
  const sent = await withRule(page, 'shell-unread');
  const listed = rulesOf(page).getByRole('switch', { name: 'shell-unread', exact: true });
  const open = sidePane(page, 'shell-unread');
  const question = open.getByRole('group', { name: 'Switch the rule off' });
  await expect(listed).toBeEnabled();
  await open.getByRole('button', { name: 'Close' }).click();
  await expect(open).toHaveCount(0);
  await listed.click();
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(listed).toBeChecked();
  expect(sent).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);
  await expect(listed).toBeFocused();
  await rulesOf(page).getByRole('link', { name: 'shell-unread', exact: true }).click();
  await expect(open.getByRole('button', { name: 'Reset' })).toBeVisible();
  await expect(question).toHaveCount(0);
  // Asked again about the rule that is open, by key, as the side column covers the switch at this width.
  await listed.press('Space');
  await question.getByRole('button', { name: 'Switch the rule off' }).click();
  await expect(listed).not.toBeChecked();
  await open.getByRole('button', { name: 'Close' }).click();
  await listed.click();
  await expect(listed).toBeChecked();
  await expect(page.getByText('shell-unread: Saved: on in your config.')).toBeVisible();
  await expect(open).toHaveCount(0);
  expect(sent.map(({ value }) => value)).toEqual([{ enabled: false }, true]);
});

// The Guards tab over a user config that refuses the first write of a rule for its example, and takes the next; the bodies of the writes.
const withNewRule = async (page: Page): Promise<Sent[]> => {
  const list = GuardList.parse(recordedRead('guard-list.json'));
  const sent: Sent[] = [];
  let rules: Record<string, unknown> = {};
  const added = {
    ...list.rules[0],
    id: 'custom-live',
    provider: 'own',
    kind: 'pattern',
    description: 'a change of the live servers',
    match: [{ check: 'A command that names terraform destroy' }, { command: 'terraform destroy' }],
    origin: 'user',
    layer: 'user',
    state: 'on',
  };
  const settings = (): Reply => {
    const user = { ...settingsRead.values.user, guard: { rules } };
    return [200, { ...settingsRead, values: { ...settingsRead.values, user } }];
  };
  const reason =
    'not written: the loader refuses the result:\n/config/cedarloom.json: guard.rules.custom-live.examples.refused[0]: the rule does not match the command "terraform apply", which it should refuse';
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/guard': () => [200, { ...list, rules: 'custom-live' in rules ? [added, ...list.rules] : list.rules }],
      'GET /api/settings': settings,
      'POST /api/settings': (request) => {
        const body: Sent = request.postDataJSON();
        sent.push(body);
        if (sent.length === 1)
          return [409, { code: 'config.refused', params: { key: 'guard.rules.custom-live', reason } }];
        rules = { 'custom-live': body.value };
        return settings();
      },
    },
    '/settings/guards',
  );
  return sent;
};

test('Guards: a rule is added in the form, a refusal shows at its field, and nothing moves', async ({ page }) => {
  const sent = await withNewRule(page);
  await page.getByRole('link', { name: 'Add a rule' }).click();
  const open = sidePane(page, 'Add a rule');
  const example = (list: string) => open.getByRole('group', { name: list }).getByRole('textbox', { name: 'Example 1' });
  const caught = example('It must catch');
  const save = open.getByRole('button', { name: 'Save' });
  const said = open.getByRole('region', { name: 'Last change' });
  await open.getByLabel('Name', { exact: true }).fill('live');
  await open.getByLabel('What it stops').fill('a change of the live servers');
  await open.getByRole('textbox', { name: 'Command', exact: true }).fill('terraform destroy');
  await open.getByLabel('What a session is told, in your words').fill('Ask me first.');
  await example('It must let pass').fill('terraform plan');
  await caught.fill('terraform apply');
  await unmoved(page, async () => {
    await save.click();
    await expect(said).toHaveText('Nothing is saved: the fields marked in red say why.');
    await expect(caught).toHaveAccessibleDescription('The rule does not catch this');
  });
  await accessibleInBoth(page);
  await fitsPhone(page);
  await paneFits(page, open);

  await caught.fill('terraform destroy');
  await save.click();
  const added = sidePane(page, 'custom-live');
  await expect(added.getByRole('region', { name: 'Last change' })).toHaveText('Added: the rule holds from now on.');
  await expect(page).toHaveURL(
    ({ searchParams }) => searchParams.get('rule') === 'custom-live' && searchParams.get('layer') === 'user',
  );
  await expect(rulesOf(page).getByRole('row', { name: /custom-live/ })).toBeVisible();
  await expect(added.getByRole('switch', { name: 'Rule is on' })).toBeChecked();
  expect(sent[1]).toEqual({
    path: ['guard', 'rules', 'custom-live'],
    scope: 'user',
    value: {
      description: 'a change of the live servers',
      match: [{ command: 'terraform destroy' }],
      action: 'refuse',
      reason: 'Ask me first.',
      examples: { refused: ['terraform destroy'], passes: ['terraform plan'] },
    },
  });
});

test('Guards: a switch off limits under a lock, or kept on by a project, says why', async ({ page }) => {
  await withRule(page, 'guard-files');
  const locked = sidePane(page, 'guard-files');
  await expect(locked).toContainText('This rule protects the guard itself');
  await expect(locked.getByRole('switch')).toBeDisabled();
  const row = rulesOf(page).getByRole('row', { name: /guard-files/ });
  await expect(row.getByRole('switch')).toBeDisabled();
  await expect(rulesOf(page).getByRole('group', { name: 'Protects the guard itself' })).toContainText(
    'so nothing can switch it off',
  );
  const list = GuardList.parse(recordedRead('guard-list.json'));
  const lock = [{ agent: 'claude', state: 'open', problems: [] }];
  await viewWith(
    page,
    { ...answers, 'GET /api/guard': () => [200, { ...list, lock }] },
    '/settings/guards?rule=github-merge',
  );
  const open = sidePane(page, 'github-merge');
  await expect(open).toContainText("An administrator's lock decides on this machine");
  await expect(open.getByRole('switch')).toBeDisabled();
  await accessibleInBoth(page);
  // A project that keeps a rule on is named beside the switch.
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
    '/settings/guards?rule=github-merge',
  );
  const kept = sidePane(page, 'github-merge');
  await expect(kept.getByRole('switch', { name: 'Rule is on' })).not.toBeChecked();
  await expect(kept).toContainText("The project's config keeps this rule on here");
  await expect(kept.getByRole('link', { name: 'acme/app' })).toBeVisible();
});

test('Guards: a project and an organization show the rules that hold there without a switch, with the way to your own', async ({
  page,
}) => {
  /* oxlint-disable no-await-in-loop -- one page takes the cases in turn */
  for (const [path, query, tested] of [
    ['/projects/acme/app', '?clone=acme%2Fapp', 1],
    ['/projects/acme/site', '?repo=acme%2Fsite', 0],
    ['/projects/acme', '?owner=acme', 0],
  ] as const) {
    // Away first, so the page before asks nothing of this one's answers.
    await page.goto('about:blank');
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
    const rules = rulesOf(page);
    const open = sidePane(page, 'shell-unread');
    for (const name of ['General', 'GitHub', 'Protects the guard itself']) await openGroup(page, name);
    await rules.getByRole('link', { name: 'shell-unread', exact: true }).click();
    // The router may name the parameters in another order.
    await expect(page).toHaveURL(
      ({ pathname, searchParams }) =>
        pathname === path && searchParams.get('tab') === 'guards' && searchParams.get('rule') === 'shell-unread',
    );
    await expect(rules.getByRole('row', { name: /shell-unread/ })).toContainText('Organization');
    const own = open.getByRole('link', { name: 'Open it there' });
    await expect(own).toHaveAttribute('href', '/settings/guards?rule=shell-unread');
    await expect(page.getByRole('switch')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Test a command or a path' })).toHaveCount(tested);
    expect(new Set(asked)).toEqual(new Set([query]));
    await expect(rules.getByRole('row', { name: /github-merge/ })).toContainText('On');
    await expect(rules.getByRole('row', { name: /guard-files/ })).toContainText('Locked');
    await accessibleInBoth(page);
  }
  /* oxlint-enable no-await-in-loop */
});

// The texts a session gets, one of them over the limit.
const tooLong =
  '/home/me/.config/cedarloom/rules/app.md: has 9800 bytes, more than the 8000 the session context has room for';
const ruleTexts = [
  { name: 'working rules', file: '/plugin/instructions/global.md', bytes: 706, error: null, text: '# Working rules' },
  { name: 'organization', file: '/rules/all.md', bytes: 120, error: null, text: 'Write in plain words.' },
  { name: 'local', file: '/rules/app.md', bytes: 9800, error: tooLong, text: null },
];

test('Guards: the rule texts show what a session gets, one over the limit its error alone, and an own one opens', async ({
  page,
}) => {
  const opened: unknown[] = [];
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/rule-texts': () => [200, { limit: 9500, texts: ruleTexts }],
      'POST /api/rule-texts/open': (request) => {
        opened.push(request.postDataJSON());
        return [200, { name: 'organization' }];
      },
    },
    '/settings/guards?part=texts',
  );
  const section = page.getByRole('region', { name: 'Rule texts' });
  await expect(section.getByRole('meter')).toHaveCount(3);
  await expect(section).toContainText(tooLong);
  await expect(section.getByText('What a session gets')).toHaveCount(2);
  await section.getByText('What a session gets').last().click();
  await expect(section.getByText('Write in plain words.')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Open the file' })).toHaveCount(2);
  await section.getByRole('button', { name: 'Open the file' }).first().click();
  await expect(section).toContainText('Opened on this machine.');
  expect(opened).toEqual([{ name: 'organization' }]);
});

test('Guards: the branch rules are read by the button alone, into the same 13 rows at the same place', async ({
  page,
}) => {
  const { branchRules } = ProjectBranchRules.parse(recordedRead('project-branch-rules.json'));
  let asked = 0;
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/watcher/repos': () => [
        200,
        { repos: [{ repo: 'acme/site', workMode: 'build', clone: '/work/site' }], findings: [] },
      ],
      'POST /api/branch-rules': () => {
        asked += 1;
        return [200, { read: { ...branchRules, at: '2026-12-10T11:50:00.000Z' } }];
      },
    },
    '/projects/acme/site?tab=guards&part=branch',
  );
  const table = page.getByRole('group', { name: 'Branch rules of acme/site' });
  // The header is a row too.
  await expect(table.getByRole('row')).toHaveCount(14);
  // A click scrolls to its button.
  const ask = page.getByRole('button', { name: 'Read from the host' });
  await ask.scrollIntoViewIfNeeded();
  const before = await boxOf(table);
  expect(asked).toBe(0);
  await ask.click();
  await expect(table.getByRole('row', { name: /Required checks/ }).getByRole('cell')).toHaveText([
    'Required checks',
    'test',
    'license',
    'test, license',
    'Differs',
  ]);
  await expect(table.getByRole('row', { name: /Path and file limits/ })).toContainText('Not readable');
  await expect(table.getByRole('row')).toHaveCount(14);
  expect(await boxOf(table)).toEqual(before);
  expect(asked).toBe(1);
  await accessibleInBoth(page);
});
