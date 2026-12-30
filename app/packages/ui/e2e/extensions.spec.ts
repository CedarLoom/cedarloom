import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  type Answers,
  viewWith,
  machine,
  dashboards,
  accessibleInBoth,
  tasksView,
  postsOf,
  fitsEverywhere,
  fitsPhone,
} from './fixtures.ts';
import { extensionFixture, extensions, settingsRead, stats } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// An approved extension with parts in the Home, Projects and Settings slots and a view of its own, and an unapproved one with
// a Home widget.
const slottedList = [
  {
    id: 'pulse',
    version: '1.0.0',
    approved: true,
    views: [
      { name: 'today', kind: 'stat', command: 'today', slot: 'home.widgets' },
      { name: 'open', kind: 'stat', command: 'open', slot: 'projects.toolbar' },
      { name: 'own', kind: 'list', command: 'own' },
    ],
    actions: [
      { name: 'sync', description: 'Sync the board.', slot: 'projects.toolbar', when: { repo: 'acme/app' } },
      { name: 'reread', description: 'Read the board again.', slot: 'projects.toolbar' },
      { name: 'escalate', description: 'Ask for a second review.', slot: 'task.detail', when: { risk: 'high' } },
    ],
    settings: [
      {
        name: 'days',
        description: 'Days to count.',
        schema: { type: 'integer', minimum: 1 },
        slot: 'settings.section',
        value: 7,
      },
    ],
    themes: [],
  },
  {
    id: 'held',
    version: '0.1.0',
    approved: false,
    views: [{ name: 'waiting', kind: 'stat', command: 'waiting', slot: 'home.widgets' }],
    actions: [],
    settings: [],
    themes: [],
  },
];
const slotAnswers: Answers = {
  ...machine,
  'GET /api/extensions': () => [200, slottedList],
  'GET /api/extensions/pulse/views/today': () => stats('Merged today', 4),
  'GET /api/extensions/pulse/views/open': () => stats('Open now', 12),
};

// An extension with a cards view: a card per project with linked items, and buttons that open a link, copy a value, run
// one of the view's actions or name one it lacks.
// The extension tidy, with the actions the owner granted.
const tidy = (granted: readonly string[]) => [
  {
    id: 'tidy',
    version: '1.0.0',
    approved: true,
    views: [{ name: 'boards', kind: 'cards', command: 'boards' }],
    actions: [
      {
        name: 'open-board',
        description: 'Open the local board.',
        view: 'boards',
        granted: granted.includes('open-board'),
      },
      { name: 'sweep', description: 'Sweep the ledger.', view: 'boards', granted: granted.includes('sweep') },
    ],
    settings: [],
    themes: [],
  },
];
const cardsAnswers: Answers = {
  ...machine,
  'GET /api/extensions': () => [200, tidy([])],
  'GET /api/extensions/tidy/views/boards': () => [
    200,
    {
      kind: 'cards',
      data: {
        cards: [
          {
            title: 'Local task board',
            detail: 'Ready',
            buttons: [
              { label: 'Open board', action: 'open-board' },
              { label: 'Copy path', copy: 'file:///home/me/board.html' },
            ],
          },
          {
            title: 'acme/app',
            detail: '2 shortcuts, oldest 2026-03-02',
            stats: [
              { label: 'Shortcuts', value: 2 },
              { label: 'Sessions', value: 1250 },
            ],
            items: [
              {
                label: 'src/cache.ts:12',
                detail: 'one process only',
                url: 'https://github.com/acme/app/blob/HEAD/src/cache.ts#L12',
              },
              { label: 'src/list.ts:40', detail: 'first 100 rows' },
            ],
            buttons: [
              { label: 'Open on GitHub', url: 'https://github.com/acme/app' },
              { label: 'Archive', action: 'archive' },
            ],
          },
        ],
      },
    },
  ],
};

// The cswap extension with two row actions on its accounts view, read as the fixture's accounts, then after a switch in
// another order.
const withRowActions = async (page: Page): Promise<void> => {
  const after = {
    columns: ['Account', 'Active', '5-hour usage', 'Weekly usage', '5-hour limit'],
    rows: [
      ['2', true, '18%', '27%', '85%'],
      ['3', false, '0%', '9%', 'uses global'],
      ['1', false, '62%', '41%', 'uses global'],
    ],
  };
  const reads = [extensionFixture('ext-run-accounts.json'), after];
  const listed = extensionFixture('ext-list.json');
  if (!Array.isArray(listed)) throw new Error('ext-list.json holds no list');
  const actions = [
    { name: 'use', description: 'Make this account the active one.', view: 'accounts', row: 'Account' },
    {
      name: 'set-limit',
      description: "This account's own 5-hour limit, in percent.",
      view: 'accounts',
      row: 'Account',
      input: { type: 'number', minimum: 0, maximum: 100 },
    },
  ];
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, [{ ...listed[0], actions }, ...listed.slice(1)]],
      'GET /api/extensions/cswap/views/accounts': () => [200, { kind: 'table', data: reads.shift() ?? after }],
      'POST /api/extensions/cswap/actions/use': () => [200, { output: '{\n  "active": "2"\n}' }],
      'POST /api/extensions/cswap/actions/set-limit': () => [200, { output: '{\n  "limit": 80\n}' }],
    },
    '/x/cswap/accounts',
  );
};

// A run of cswap's long-running login as the app server answers it at its start.
const startedRun = (run: string): Record<string, unknown> => ({ run, lines: [], asking: false, ended: false });

// The runs of cswap's long-running login as the app server answers them: each start takes the next id, a reply ends the
// question, a stop ends the run as stopped, and `at` sets what the next read answers. A start answers once `answerAfter` settles.
const loginRuns = (answerAfter: Promise<void> = Promise.resolve()) => {
  const ids = ['6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10', '0c9a7a8e-1d2b-4e3f-8a5b-6c7d8e9f0a1b'] as const;
  const unused: string[] = [...ids];
  let now = startedRun(ids[0]);
  const answers: Answers = {
    'POST /api/extensions/cswap/actions/login/runs': async () => {
      await answerAfter;
      now = startedRun(unused.shift() ?? ids[1]);
      return [200, now];
    },
  };
  for (const run of ids) {
    answers[`GET /api/extension-runs/${run}`] = () => [200, now];
    answers[`POST /api/extension-runs/${run}/reply`] = () => {
      now = { ...now, asking: false };
      return [200, now];
    };
    answers[`POST /api/extension-runs/${run}/stop`] = () => {
      const command = 'cedarloom ext run cswap login --confirm --json';
      now = { ...startedRun(run), ended: true, refusal: { code: 'command.stopped', params: { command } } };
      return [200, now];
    };
  }
  return { ids, answers, at: (state: Record<string, unknown>) => (now = state) };
};

// The cswap accounts view with a long-running login whose runs `runs` answers and whose replies `reply` describes, its
// confirmation open; answers the confirmation and the area of its lines.
const withLogin = async (
  page: Page,
  runs: ReturnType<typeof loginRuns>,
  reply: Record<string, unknown> = { type: 'string' },
) => {
  const listed = extensionFixture('ext-list.json');
  if (!Array.isArray(listed)) throw new Error('ext-list.json holds no list');
  const login = { name: 'login', description: 'Sign in.', view: 'accounts', timeout: 600, reply };
  const reread = { name: 'reread', description: 'Read the accounts again.', view: 'accounts' };
  await viewWith(
    page,
    {
      ...extensions,
      ...runs.answers,
      'GET /api/extensions': () => [200, [{ ...listed[0], actions: [login, reread] }, ...listed.slice(1)]],
    },
    '/x/cswap/accounts',
  );
  await page.getByRole('main').getByRole('button', { name: 'login' }).click();
  const ask = page.getByRole('complementary', { name: 'Confirm the action login' });
  return { ask, lines: ask.getByRole('log', { name: 'Lines of login' }) };
};

// cswap's login run from its confirmation, whose start answers once `answerAfter` settles; answers the posts the page sends,
// the runs and the confirmation.
const runLogin = async (page: Page, answerAfter?: Promise<void>) => {
  const sent = postsOf(page);
  const runs = loginRuns(answerAfter);
  const { ask } = await withLogin(page, runs);
  await ask.getByRole('button', { name: 'Run' }).click();
  return { sent, runs, ask };
};

// The posts of `count` runs, each started and then stopped.
const startedAndStopped = (runs: ReturnType<typeof loginRuns>, count: number) =>
  runs.ids.slice(0, count).flatMap((run) => [
    ['/api/extensions/cswap/actions/login/runs', { confirm: true }],
    [`/api/extension-runs/${run}/stop`, null],
  ]);

test('slot: approved extensions mount their slot parts on Home, the Projects toolbar and Settings; their own tab keeps the rest', async ({
  page,
}) => {
  await viewWith(page, slotAnswers, '/');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'today' })).toBeVisible();
  await expect(main.getByText('Merged today')).toBeVisible();
  await expect(main.getByRole('heading', { name: 'waiting' })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.getByRole('group', { name: 'Extensions' }).getByRole('link')).toHaveText(['own pulse']);
  await accessibleInBoth(page);
  await fitsPhone(page);

  await viewWith(page, slotAnswers, '/projects');
  const toolbar = main.getByRole('group', { name: 'Extension controls' });
  await expect(toolbar).toContainText('Open now 12');
  // sync shows only where the filter keeps acme/app.
  await expect(toolbar.getByRole('button')).toHaveText(['reread']);
  await accessibleInBoth(page);
  await toolbar.getByRole('button', { name: 'reread' }).click();
  const dialog = page.getByRole('complementary', { name: 'reread of the extension pulse' });
  await expect(dialog).toContainText('cedarloom ext run pulse reread --confirm --json');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  // An organization and one of its repositories keep that one repository.
  await viewWith(page, slotAnswers, '/projects?org=acme&repo=acme%2Fapp');
  await expect(toolbar.getByRole('button')).toHaveText(['sync', 'reread']);

  await viewWith(page, { ...slotAnswers, 'GET /api/settings': () => [200, settingsRead] }, '/settings/connect');
  await expect(main.getByRole('group', { name: 'pulse' }).getByRole('group', { name: 'days' })).toBeVisible();

  // escalate matches the risk of the open run for acme/site#7.
  await tasksView(page, {
    ...slotAnswers,
    'GET /api/journal': () => [
      200,
      {
        runs: [
          {
            runId: 'run-7',
            repo: 'acme/site',
            tracker: null,
            issue: 7,
            pr: null,
            risk: 'high',
            step: 'build',
            gates: {},
          },
        ],
        findings: [],
      },
    ],
  });
  await main.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await expect(main.getByRole('button', { name: 'escalate' })).toBeVisible();
});

test('extension views: one Extensions group links the approved views, each kind drawn by the app, its text as text', async ({
  page,
}) => {
  await viewWith(page, extensions, '/x/cswap/accounts');
  const nav = page.getByRole('navigation', { name: 'Views' });
  const main = page.getByRole('main');
  await expect(nav.getByRole('group', { name: 'Extensions' }).getByRole('link')).toHaveText([
    'accounts cswap',
    'usage cswap',
    'switches cswap',
    'usage-trend cswap',
  ]);
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('accounts');
  await expect(main.getByRole('columnheader')).toHaveText([
    'Account',
    'Active',
    '5-hour usage',
    'Weekly usage',
    '5-hour limit',
  ]);
  await expect(main.getByRole('row').nth(1).getByRole('cell')).toHaveText(['1', 'Yes', '62%', '41%', 'uses global']);
  await accessibleInBoth(page);
  await fitsEverywhere(page);

  await nav.getByRole('link', { name: 'usage cswap' }).click();
  await expect(main).toBeFocused();
  // An extension's view keeps its own name beside the app's views of the same name.
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('usage');
  await expect(main.getByRole('list', { name: 'Key numbers' }).getByRole('listitem')).toHaveText([
    'Active account1since 09:40',
    '5-hour usage62%global limit 90%',
    'Weekly usage41%global limit 95%',
  ]);
  await accessibleInBoth(page);

  await nav.getByRole('link', { name: 'switches cswap' }).click();
  await expect(main.getByRole('listitem')).toHaveText([
    /Switched to account 1.*reached its 5-hour limit/,
    /Switched to account 3.*reached its weekly limit/,
    /for account 2.*yesterday 18:05/,
  ]);
  // Markup an extension prints stays its text.
  await expect(main.getByText('<b>Login</b> for account 2')).toBeVisible();
  await expect(main.locator('b')).toHaveCount(0);
  await accessibleInBoth(page);

  await nav.getByRole('link', { name: 'usage-trend cswap' }).click();
  await expect(main.getByRole('img', { name: 'usage-trend' })).toBeVisible();
  await expect(main).toContainText('Account 1');
  await expect(main).toContainText('Account 2');
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

test('extension cards: each card with its figures, linked items and buttons; a card action asks in a dialog and leaves the list of actions', async ({
  page,
}) => {
  const sent = postsOf(page);
  // After the grant the list marks the action granted, as the server's does.
  let granted: string[] = [];
  await viewWith(
    page,
    {
      ...cardsAnswers,
      'GET /api/extensions': () => [200, tidy(granted)],
      'POST /api/extensions/tidy/actions/open-board': () => {
        granted = ['open-board'];
        return [200, { output: '{\n  "opened": true\n}' }];
      },
    },
    '/x/tidy/boards',
  );
  const main = page.getByRole('main');
  await expect(main.getByRole('article')).toHaveCount(2);
  const project = main.getByRole('article', { name: 'acme/app' });
  await expect(project).toContainText('2 shortcuts, oldest 2026-03-02');
  await expect(project).toContainText('Shortcuts2Sessions1,250');
  await expect(project).toContainText('first 100 rows');
  await expect(main.getByRole('button', { name: 'Copy path' })).toBeVisible();
  await expect(project.getByRole('link', { name: 'src/cache.ts:12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/blob/HEAD/src/cache.ts#L12',
  );
  await expect(project.getByRole('link', { name: 'src/list.ts:40' })).toHaveCount(0);
  await expect(project.getByRole('link', { name: 'Open on GitHub' })).toHaveAttribute('target', '_blank');
  await expect(project.getByRole('button', { name: 'Archive' })).toBeDisabled();
  // The action a card runs is not listed again under the view; the one no card names is.
  await expect(main.getByRole('button', { name: 'open-board' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'sweep' })).toBeVisible();
  await accessibleInBoth(page);
  await main.getByRole('article', { name: 'Local task board' }).getByRole('button', { name: 'Open board' }).click();
  const dialog = page.getByRole('complementary', { name: 'open-board of the extension tidy' });
  await expect(dialog).toContainText('cedarloom ext run tidy open-board --confirm --json');
  // Do not ask again sends the grant with the confirmation; nothing is granted before that Run.
  await dialog.getByRole('checkbox', { name: 'Do not ask again for this action' }).check();
  // The list read after the grant marks the action granted; the dialog and its answer stay.
  const reread = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/extensions');
  await dialog.getByRole('button', { name: 'Run' }).click();
  await reread;
  await expect(dialog).toContainText('"opened": true');
  expect(sent).toEqual([['/api/extensions/tidy/actions/open-board', { confirm: true, remember: true }]]);
});

test('extension cards: a granted card action runs on a click without its dialog, and its answer shows in a toast', async ({
  page,
}) => {
  const sent = postsOf(page);
  await viewWith(
    page,
    {
      ...cardsAnswers,
      'GET /api/extensions': () => [200, tidy(['open-board', 'sweep'])],
      'POST /api/extensions/tidy/actions/open-board': () => [200, { output: '{\n  "opened": true\n}' }],
      'POST /api/extensions/tidy/actions/sweep': () => [200, { output: '{\n  "swept": 3\n}' }],
    },
    '/x/tidy/boards',
  );
  const main = page.getByRole('main');
  await main.getByRole('article', { name: 'Local task board' }).getByRole('button', { name: 'Open board' }).click();
  const toast = page.getByRole('status').filter({ hasText: '"opened": true' });
  await expect(toast).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'open-board of the extension tidy' })).toHaveCount(0);
  await toast.getByRole('button', { name: 'Close' }).click();
  await expect(toast).toHaveCount(0);
  await main.getByRole('button', { name: 'sweep' }).click();
  await expect(page.getByRole('status').filter({ hasText: '"swept": 3' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/extensions/tidy/actions/open-board', {}],
    ['/api/extensions/tidy/actions/sweep', {}],
  ]);
});

test('extension action asks first: Run sends the confirmed action, Cancel sends nothing, the view reads again', async ({
  page,
}) => {
  const sent = postsOf(page);
  // The accounts before the switch, then after it, with account 2 active.
  const after = {
    columns: ['Account', 'Active', '5-hour usage', 'Weekly usage', '5-hour limit'],
    rows: [
      ['1', false, '62%', '41%', 'uses global'],
      ['2', true, '18%', '27%', '85%'],
      ['3', false, '0%', '9%', 'uses global'],
    ],
  };
  const reads = [extensionFixture('ext-run-accounts.json'), after];
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions/cswap/views/accounts': () => [200, { kind: 'table', data: reads.shift() ?? after }],
      'POST /api/extensions/cswap/actions/switch-next': () => [200, { output: '{\n  "active": "2"\n}' }],
    },
    '/x/cswap/accounts',
  );
  const actions = page.getByRole('complementary', { name: 'Confirm the action switch-next' });
  await page.getByRole('button', { name: 'switch-next' }).click();
  await expect(actions).toBeVisible();
  await expect(actions).toContainText('cedarloom ext run cswap switch-next --confirm --json');
  await accessibleInBoth(page);
  await actions.getByRole('button', { name: 'Cancel' }).click();
  await expect(actions).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'switch-next' })).toBeFocused();
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'switch-next' }).click();
  await actions.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('main').locator(':focus')).toContainText('"active": "2"');
  expect(sent).toEqual([['/api/extensions/cswap/actions/switch-next', { confirm: true }]]);
  await expect(page.getByRole('main').getByRole('row').nth(2).getByRole('cell').nth(1)).toHaveText('Yes');
});

test('extension row action asks first: each row runs it for its own key, with the value its confirmation asks for', async ({
  page,
}) => {
  const sent = postsOf(page);
  await withRowActions(page);
  const main = page.getByRole('main');
  // The view's own actions section shows none of them: each sits on its row.
  await expect(main.getByRole('heading', { name: 'Actions' })).toHaveCount(0);
  await main.getByRole('button', { name: 'use for 2' }).click();
  const use = page.getByRole('complementary', { name: 'Confirm the action use for 2' });
  await expect(use).toContainText(`cedarloom ext run cswap use --row '"2"' --confirm --json`);
  await use.getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toEqual([]);
  // One question stands in the column at a time, and each row asks for its own key after the rows changed places.
  await main.getByRole('button', { name: 'use for 2' }).click();
  await use.getByRole('button', { name: 'Run' }).click();
  await expect(main.getByRole('row').nth(1).getByRole('cell').first()).toHaveText('2');
  // The answer stays on the row of its key, which moved.
  await expect(main.getByRole('row').nth(1)).toContainText('"active": "2"');
  await main.getByRole('button', { name: 'set-limit for 3' }).click();
  const limit = page.getByRole('complementary', { name: 'Confirm the action set-limit for 3' });
  await expect(limit.getByRole('button', { name: 'Run' })).toBeDisabled();
  await limit.getByRole('spinbutton', { name: 'set-limit' }).fill('80');
  await expect(limit).toContainText(`cedarloom ext run cswap set-limit --row '"3"' --input '80' --confirm --json`);
  await accessibleInBoth(page);
  await limit.getByRole('button', { name: 'Run' }).click();
  await expect(main.locator(':focus')).toContainText('"limit": 80');
  expect(sent).toEqual([
    ['/api/extensions/cswap/actions/use', { confirm: true, row: '2' }],
    ['/api/extensions/cswap/actions/set-limit', { confirm: true, row: '3', input: 80 }],
  ]);
});

test('extension action input: a schema with a required key beside its key pattern has no control, so its confirmation names the command that runs it', async ({
  page,
}) => {
  const listed = extensionFixture('ext-list.json');
  if (!Array.isArray(listed)) throw new Error('ext-list.json holds no list');
  const input = { type: 'object', patternProperties: { '^x': { type: 'string' } }, required: ['account'] };
  const tag = { name: 'tag', description: 'Tag an account.', view: 'accounts', input };
  await viewWith(
    page,
    {
      ...extensions,
      'GET /api/extensions': () => [200, [{ ...listed[0], actions: [tag] }, ...listed.slice(1)]],
    },
    '/x/cswap/accounts',
  );
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'tag' }).click();
  const ask = page.getByRole('complementary', { name: 'Confirm the action tag' });
  await expect(ask.getByRole('textbox')).toHaveCount(0);
  await expect(ask).toContainText("cedarloom ext run cswap tag --input '<value as JSON>' --confirm --json");
  await expect(ask.getByRole('button', { name: 'Run' })).toBeDisabled();
});

test('extension long-running action: its confirmation lists its lines and links, asks for its reply in place, and nothing above its lines moves', async ({
  page,
}) => {
  const sent = postsOf(page);
  const runs = loginRuns();
  const { ask, lines } = await withLogin(page, runs);
  // The lines' area is there before Run, so what arrives moves nothing above it.
  await expect(lines).toBeVisible();
  await expect(lines.getByRole('link')).toHaveCount(0);
  // Where the lines sit in the confirmation and the button in the column, and the lines' size, in whole pixels: the
  // output taking the focus may scroll the column's body.
  const cancel = ask.getByRole('button', { name: 'Cancel' });
  const placed = async (): Promise<number[]> => {
    const confirmation = ask.getByRole('group', { name: 'Confirm the action login' });
    const [box, area, button] = [
      await confirmation.boundingBox(),
      await lines.boundingBox(),
      await cancel.boundingBox(),
    ];
    return [(area?.y ?? Number.NaN) - (box?.y ?? Number.NaN), area?.height, button?.y].map((value) =>
      Math.round(value ?? Number.NaN),
    );
  };
  const before = await placed();
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  const [link, local, faq] = ['https://example.test/device', 'http://[::1]', 'https://example.test/Docs_(FAQ)'];
  const shown = [{ progress: `Open ${link}, ${local} or (${faq}).` }, { ask: 'Enter the code' }];
  runs.at({ run: runs.ids[0], lines: shown.slice(0, 1), asking: false, ended: false });
  await expect(lines.getByRole('link', { name: link })).toHaveAttribute('href', link);
  await expect(lines.getByRole('link', { name: local })).toHaveAttribute('href', local);
  await expect(lines.getByRole('link', { name: faq })).toHaveAttribute('href', faq);
  runs.at({ run: runs.ids[0], lines: shown, asking: true, ended: false });
  const code = ask.getByRole('textbox', { name: 'login' });
  await expect(code).toBeVisible();
  expect(await placed()).toEqual(before);
  await code.fill('1234');
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(code).toBeHidden();
  await expect(lines).toBeFocused();
  runs.at({ run: runs.ids[0], lines: shown, asking: false, ended: true, output: '{\n  "account": 2\n}' });
  await expect(ask.locator(':focus')).toContainText('"account": 2');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  expect(await placed()).toEqual(before);
  expect(sent).toEqual([
    ['/api/extensions/cswap/actions/login/runs', { confirm: true }],
    [`/api/extension-runs/${runs.ids[0]}/reply`, { value: '1234', ask: 1 }],
  ]);
});

test('extension long-running action: a secret reply is typed masked, offers no saved password and is emptied once no longer asked for or sent', async ({
  page,
}) => {
  const sent = postsOf(page);
  const runs = loginRuns();
  const { ask } = await withLogin(page, runs, { type: 'string', writeOnly: true });
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  runs.at({ run: runs.ids[0], lines: [{ ask: 'Paste the key' }], asking: true, ended: false });
  const key = ask.getByLabel('login', { exact: true });
  await expect(key).toBeVisible();
  await expect(key).toHaveAttribute('type', 'password');
  await expect(key).toHaveAttribute('autocomplete', 'new-password');
  await key.fill('sk-ant-api03-unsent');
  runs.at({ run: runs.ids[0], lines: [{ ask: 'Paste the key' }], asking: false, ended: false });
  await expect(key).toBeHidden();
  await expect(key).toHaveValue('');
  runs.at({ run: runs.ids[0], lines: [{ ask: 'Paste the key' }], asking: true, ended: false });
  await expect(key).toBeVisible();
  await expect(key).toHaveValue('');
  await key.fill('sk-ant-api03-secret');
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(key).toBeHidden();
  await expect(key).toHaveValue('');
  expect(sent).toEqual([
    ['/api/extensions/cswap/actions/login/runs', { confirm: true }],
    [`/api/extension-runs/${runs.ids[0]}/reply`, { value: 'sk-ant-api03-secret', ask: 0 }],
  ]);
});

test('extension long-running action: Stop stops its run, another action leaves it going, and leaving the page stops the run it left', async ({
  page,
}) => {
  const { sent, runs, ask } = await runLogin(page);
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  // The column holds one question: that of a run under way stays, and takes the focus.
  await page.getByRole('main').getByRole('button', { name: 'reread' }).click();
  await expect(page.getByRole('complementary', { name: 'Confirm the action reread' })).toHaveCount(0);
  await expect(ask.locator(':focus')).toHaveCount(1);
  expect(sent).toHaveLength(1);
  await ask.getByRole('button', { name: 'Stop' }).click();
  await expect(ask.getByRole('alert')).toContainText('cedarloom ext run cswap login --confirm --json');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  await ask.getByRole('button', { name: 'Run' }).click();
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(4);
  expect(sent).toEqual(startedAndStopped(runs, 2));
});

test('extension long-running action: the document going away, as on a reload, stops the run it left', async ({
  page,
}) => {
  const { sent, runs, ask } = await runLogin(page);
  await expect(ask.getByRole('button', { name: 'Stop' })).toBeVisible();
  // The event a reload or a closed tab fires: Chromium sends a stop that outlives its document past Playwright's view.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual(startedAndStopped(runs, 1));
});

test('extension long-running action: a run that starts after its page was left is stopped', async ({ page }) => {
  const answer = Promise.withResolvers<void>();
  const { sent, runs, ask } = await runLogin(page, answer.promise);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(ask).toHaveCount(0);
  answer.resolve();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual(startedAndStopped(runs, 1));
});

test('extension settings form: each setting by its schema, a change goes through ext set', async ({ page }) => {
  const sent = postsOf(page);
  await viewWith(
    page,
    {
      ...extensions,
      'POST /api/extensions/cswap/settings/threshold': () => [200, extensionFixture('ext-list.json')],
      'POST /api/extensions/cswap/settings/account-thresholds': () => [200, extensionFixture('ext-list.json')],
    },
    '/settings/connect',
  );
  const cswap = page.getByRole('group', { name: 'cswap' });
  const threshold = cswap.getByRole('spinbutton', { name: 'threshold', exact: true });
  await expect(threshold).toHaveValue('90');
  await expect(threshold).toHaveAttribute('max', '100');
  await expect(cswap.getByRole('spinbutton', { name: 'weekly-threshold' })).toHaveValue('');
  // The per-account limits edit as one row per account.
  const limits = cswap.getByRole('group', { name: 'account-thresholds' });
  await expect(limits.getByRole('spinbutton', { name: 'Value of 2 in account-thresholds' })).toHaveValue('85');
  await expect(limits.getByRole('button', { name: 'Remove' })).toBeVisible();
  // The extension without settings has no section.
  await expect(page.getByRole('group', { name: 'standup' })).toHaveCount(0);
  await accessibleInBoth(page);
  await threshold.fill('85');
  await threshold.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Saved threshold. It holds from now on.');
  const newKey = limits.getByRole('textbox', { name: 'New key for account-thresholds' });
  await newKey.fill('0');
  await limits.getByRole('button', { name: 'Add' }).click();
  await expect(limits).toContainText('0 does not fit account-thresholds');
  await newKey.fill('4');
  await limits.getByRole('button', { name: 'Add' }).click();
  await limits.getByRole('spinbutton', { name: 'Value of 4 in account-thresholds' }).fill('75');
  await limits.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved account-thresholds. It holds from now on.');
  expect(sent).toEqual([
    ['/api/extensions/cswap/settings/threshold', { value: 85 }],
    ['/api/extensions/cswap/settings/account-thresholds', { value: { '2': 85, '4': 75 } }],
  ]);
});

// An extension with two settings, one of which takes null, whose saves leave what `cedarloom ext set` would: null takes days out.
const savedPulse = (): Answers => {
  let held: Record<string, unknown> = { days: 7 };
  const saves = [{}, { days: 7 }, {}, { days: 5 }, {}, { label: 'Team' }];
  const list = (): [number, unknown] => {
    const settings = [
      { name: 'days', description: 'Days to count.', schema: { type: 'integer', default: 30 }, value: held['days'] },
      { name: 'label', description: 'Its label.', schema: { enum: ['Team', null] }, value: held['label'] },
    ];
    return [200, [{ id: 'pulse', version: '1.0.0', approved: true, views: [], actions: [], settings, themes: [] }]];
  };
  const save = () => {
    held = saves.shift() ?? {};
    return list();
  };
  return {
    ...extensions,
    'GET /api/extensions': list,
    'POST /api/extensions/pulse/settings/days': save,
    'POST /api/extensions/pulse/settings/label': save,
  };
};

test('extension settings: a value goes back to the default and Undo takes the first one out, unless the schema takes null', async ({
  page,
}) => {
  const sent = postsOf(page);
  await viewWith(page, savedPulse(), '/settings/connect');
  const days = page.getByRole('group', { name: 'days', exact: true });
  const input = days.getByRole('spinbutton');
  const back = days.getByRole('button', { name: 'Back to 30: days' });
  const undo = page.getByRole('button', { name: 'Undo: days' });
  await back.click();
  await expect(page.getByRole('status')).toHaveText('Removed the value of days. It holds from now on.');
  await expect(input).toHaveValue('30');
  await expect(back).toHaveCount(0);
  await undo.click();
  await expect(input).toHaveValue('7');
  await back.click();
  await expect(input).toHaveValue('30');
  await input.fill('5');
  await input.press('Enter');
  await expect(back).toBeVisible();
  await undo.click();
  await expect(input).toHaveValue('30');
  await expect(back).toHaveCount(0);

  const label = page.getByRole('group', { name: 'label', exact: true });
  await label.getByRole('combobox').selectOption('Team');
  await expect(label).toContainText('Set here');
  await expect(label.getByRole('button', { name: /^Back to/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo: label' })).toHaveCount(0);
  expect(sent).toEqual([
    ['/api/extensions/pulse/settings/days', { value: null }],
    ['/api/extensions/pulse/settings/days', { value: 7 }],
    ['/api/extensions/pulse/settings/days', { value: null }],
    ['/api/extensions/pulse/settings/days', { value: 5 }],
    ['/api/extensions/pulse/settings/days', { value: null }],
    ['/api/extensions/pulse/settings/label', { value: 'Team' }],
  ]);
});

test('an extension that fails says so in its place, on Home and in its own view', async ({ page }) => {
  const failing = { code: 'extension.kind', params: { id: 'pulse', view: 'today', kind: 'map' } };
  const two = slottedList.map((one) => Object.assign({}, one, { approved: true }));
  await viewWith(
    page,
    {
      ...dashboards,
      ...slotAnswers,
      'GET /api/extensions': () => [200, two],
      'GET /api/extensions/pulse/views/today': () => [502, failing],
      'GET /api/extensions/held/views/waiting': () => stats('Waiting', 2),
    },
    '/',
  );
  const main = page.getByRole('main');
  await expect(main.getByRole('alert')).toHaveCount(1);
  await expect(main.getByRole('heading', { name: 'today' })).toBeVisible();
  await expect(main.getByRole('list', { name: 'Key numbers' }).last()).toContainText('Waiting');
  await accessibleInBoth(page);
  await fitsPhone(page);

  const refused = { code: 'extension.kind', params: { id: 'cswap', view: 'accounts', kind: 'map' } };
  await viewWith(
    page,
    { ...extensions, 'GET /api/extensions/cswap/views/accounts': () => [502, refused] },
    '/x/cswap/accounts',
  );
  await expect(main.getByRole('alert')).toBeVisible();
  await expect(main.getByRole('table')).toHaveCount(0);
  await accessibleInBoth(page);
});
