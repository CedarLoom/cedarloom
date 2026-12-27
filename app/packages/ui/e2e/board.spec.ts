import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  viewWith,
  machine,
  start,
  overview,
  queue,
  dashboards,
  endedTask,
  accessibleInBoth,
  inBothSchemes,
  homeTasks,
  said,
  boxOf,
  placesOf,
  fitsEverywhere,
  type Answers,
  unmoved,
} from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The work board with a running job at 1.2M of its 2M tokens and a capped pull request, whose cedarloom cap answers
// `answers` in turn; `sent` collects the bodies of the requests the page posts.
const capBoard = async (page: Page, answers: [number, unknown][]) => {
  const sent: unknown[] = [];
  const capped = {
    ...overview,
    inProgress: overview.inProgress.map((job) => ({
      ...job,
      metrics: { tokens: { used: 1_200_000, cap: 2_000_000 } },
    })),
    pullRequests: overview.pullRequests.map((pull) => Object.assign({}, pull, { capped: true })),
  };
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': () => [200, capped],
      'POST /api/watcher/cap': () => answers.shift() ?? [500, {}],
    },
    '/board',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return { panel: page.getByRole('main'), sent };
};

test('hover, focus and filter clicks keep the controls of the factory map in place', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: homeTasks }] }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  const card = factory.locator('.factory-card');
  await expect(card).toContainText('All projects.');
  const factoryBefore = await boxOf(factory);
  const workingBtn = factory.getByRole('button', { name: 'Working', exact: true });
  const stuckBtn = factory.getByRole('button', { name: 'Stuck', exact: true });
  const siteChip = factory.locator('.factory-chip', { hasText: 'site' });
  const [workingBefore, stuckBefore, siteChipBefore] = await Promise.all([
    boxOf(workingBtn),
    boxOf(stuckBtn),
    boxOf(siteChip),
  ]);
  const square = factory.getByRole('button', { name: /acme\/app#20, In review/ });
  await square.hover();
  await expect(card).toContainText('Add the export');
  expect((await boxOf(factory)).height).toBe(factoryBefore.height);
  const [cardBox, ghBox] = await Promise.all([boxOf(card), boxOf(card.getByRole('link', { name: 'GitHub' }))]);
  expect(ghBox.y + ghBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height);
  await square.focus();
  expect((await boxOf(factory)).height).toBe(factoryBefore.height);
  await workingBtn.click();
  expect((await boxOf(workingBtn)).width).toBe(workingBefore.width);
  expect((await boxOf(stuckBtn)).x).toBe(stuckBefore.x);
  await factory.locator('.factory-chip', { hasText: 'app' }).click();
  expect((await boxOf(siteChip)).x).toBe(siteChipBefore.x);
});

// The start order as the watcher's poll left it: each start that did not start yet holds with its reason.
const held = {
  ...queue,
  starts: queue.starts.map((started) =>
    Object.assign({}, started, { held: started.held ?? 'held: no room under the worker cap' }),
  ),
};

// Both projects take new work, and the watcher polls. A mode set on the page stays.
const working = (): { answers: Answers; modes: Record<string, string> } => {
  const modes: Record<string, string> = { 'acme/app': 'build', 'acme/site': 'build', 'acme/zebra': 'watch' };
  return {
    modes,
    answers: {
      ...machine,
      ...dashboards,
      'GET /api/setup': () => [200, { checks: [] }],
      'GET /api/watcher/repos': () => [
        200,
        { repos: Object.entries(modes).map(([repo, workMode]) => ({ repo, workMode, clone: null })), findings: [] },
      ],
      'POST /api/watcher/mode': (request) => {
        const { repo, workMode }: { repo: string; workMode: string } = request.postDataJSON();
        modes[repo] = workMode;
        return [200, { output: '' }];
      },
    },
  };
};
const cellPane = (page: Page, name: string): Locator => page.getByRole('complementary', { name });

test('the board has one row per project, whose numbers list their tasks beside it, and no owner steps', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, { ...working().answers, 'GET /api/queue': () => [200, held] }, '/board');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('columnheader')).toHaveText([
    'Project',
    'Ready 2',
    'Working 2',
    'In review 1',
    'Needs you 0',
    'Merged, 24 h 1',
    'New work',
  ]);
  const projects = panel.getByRole('row').getByRole('link');
  await expect(projects).toHaveText(['app', 'site', 'zebra']);
  await expect(projects.first()).toHaveAttribute('href', '/projects/acme/app');
  await expect(panel).toContainText('Workers 1 of an automatic cap');
  await expect(panel).toContainText('Next start: acme/app#14 Sort the list');
  await accessibleInBoth(page);
  const ready = panel.getByRole('button', { name: 'acme/app, Ready: 2' });
  await unmoved(page, async () => {
    await ready.press('Enter');
    await expect(cellPane(page, 'app: Ready')).toContainText('Unblocks 2 issues');
  });
  await expect(cellPane(page, 'app: Ready').getByRole('link', { name: 'Blocked by #12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/12',
  );
  await accessibleInBoth(page);
  await page.keyboard.press('Escape');
  await expect(cellPane(page, 'app: Ready')).toHaveCount(0);
  await expect(ready).toBeFocused();
  await panel.getByRole('button', { name: 'acme/app, Working: 2' }).click();
  await expect(cellPane(page, 'app: Working')).toContainText('Fix the import');
  // Those are answered in the Inbox.
  await expect(panel.getByText(/owner step/i)).toHaveCount(0);
});

test('New work on the board is the mode of the project, set by one switch and taken back by Undo', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const { answers, modes } = working();
  await viewWith(page, { ...answers, 'GET /api/queue': () => [200, held] }, '/board');
  const app = page.getByRole('switch', { name: 'New work in acme/app' });
  await expect(app).toBeChecked();
  await expect(page.getByRole('switch', { name: 'New work in acme/zebra' })).not.toBeChecked();
  await expect(page.getByRole('main')).toContainText('Next start: acme/app#14');
  await unmoved(page, async () => {
    await app.press('Space');
    await expect(page.getByRole('status')).toHaveText('app: no new work, running tasks end');
  });
  await expect(app).not.toBeChecked();
  await expect(app).toBeFocused();
  expect(modes['acme/app']).toBe('fix');
  await expect(page.getByRole('main')).toContainText('Next start: none');
  await accessibleInBoth(page);
  await unmoved(page, async () => {
    await page.keyboard.press('z');
    await expect(app).toBeChecked();
  });
  expect(modes['acme/app']).toBe('build');
  await fitsEverywhere(page);
});

test('the work board shows the rows of local files first, and none moves when GitHub answers', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const github = Promise.withResolvers<void>();
  const local = {
    ...overview,
    merged: [],
    ready: overview.ready.map((group) => ({
      ...group,
      issues: group.issues.map((issue) => ({ ...issue, blocks: null, blocking: null })),
    })),
    findings: [],
  };
  // The merged pull request of the overview, whose row comes from its task record until GitHub answers.
  const footer = { ...endedTask('merged', '2026-11-19T04:00:00.000Z'), repo: 'acme/site', pr: 7 };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': async () => github.promise.then(() => [200, overview, { age: '0' }]),
      'GET /api/overview/rows': () => [200, local],
      'GET /api/tasks': () => [200, { tasks: [footer] }],
    },
    '/board',
  );
  const main = page.getByRole('main');
  const app = main.getByRole('row').filter({ has: page.getByRole('link', { name: 'app', exact: true }) });
  const total = main.getByRole('columnheader', { name: 'Merged, 24 h' });
  await expect(main.getByText('Reading pull requests from GitHub')).toBeVisible();
  await expect(total).toHaveText(/–$/);
  await expect(
    main.getByRole('row').filter({ has: page.getByRole('link', { name: 'site', exact: true }) }),
  ).toBeVisible();
  await app.getByRole('button', { name: /Ready/ }).click();
  const items = page.getByRole('complementary', { name: 'app: Ready' }).getByRole('listitem');
  const before = [await placesOf(app), await placesOf(items)];
  github.resolve();
  await expect(total).toHaveText(/ 1$/);
  await expect(items.first()).toContainText('Unblocks 2 issues');
  expect([await placesOf(app), await placesOf(items)]).toEqual(before);
});

const closes = async (page: Page, shown: Locator): Promise<void> => {
  await expect(shown).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shown).toHaveCount(0);
};

test("the work board shows each running job's tokens against its cap, and a job cap change asks before it lifts one", async ({
  page,
}) => {
  const refused = {
    code: 'command.failed',
    params: { command: 'cedarloom cap acme/app#12 unlimited', exitCode: 1, message: 'acme/app#12: no running job' },
  };
  const { panel, sent } = await capBoard(page, [
    [200, { output: said }],
    [502, refused],
    [200, { output: 'acme/app#20: usage cap of tokens 4000000\n' }],
  ]);
  const table = panel.getByRole('table');
  await table.getByRole('button', { name: /acme\/app, Working: 2/ }).click();
  const detail = page.getByRole('complementary', { name: /^app: / });
  const meter = detail.getByRole('meter', { name: 'Tokens of acme/app #12 #13 against its cap' });
  await expect(meter).toHaveAttribute('aria-valuetext', 'Tokens 1.2M of 2M');
  const job = detail.getByRole('listitem').filter({ has: page.getByRole('meter') });
  await job.getByRole('button', { name: 'Change cap of acme/app#12' }).click();
  const limits = page.getByRole('dialog');
  await limits.getByLabel('Token limit, in millions').fill('3');
  await limits.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(limits.getByText(said.trim())).toBeVisible();
  await limits.getByRole('button', { name: 'Lift', exact: true }).click();
  const question = limits.getByRole('group', { name: /^Lift the cap of acme\/app#12\?/ });
  await expect(question.getByText(/^Lift the cap of acme\/app#12\?/)).toBeFocused();
  await accessibleInBoth(page);
  await question.getByRole('button', { name: 'Keep the cap' }).click();
  await expect(question).toHaveCount(0);
  await expect(limits.getByRole('button', { name: 'Lift', exact: true })).toBeFocused();
  await limits.getByRole('button', { name: 'Lift', exact: true }).click();
  await question.getByRole('button', { name: 'Lift the cap' }).click();
  await expect(limits.getByRole('alert')).toHaveText(
    'cedarloom cap acme/app#12 unlimited stopped with exit code 1: acme/app#12: no running job',
  );
  await expect(limits.getByRole('alert')).toBeFocused();
  await closes(page, limits);
  // That Escape closed the dialog alone, this one the side column.
  await expect(job.getByRole('button', { name: 'Change cap of acme/app#12' })).toBeFocused();
  await closes(page, detail);
  await table.getByRole('button', { name: /acme\/app, Needs you: 1/ }).click();
  const pull = detail.getByRole('listitem').filter({ hasText: 'Approve more usage' });
  await pull.getByRole('button', { name: 'Approve more usage for acme/app#20' }).click();
  await limits.getByRole('button', { name: 'Double' }).click();
  await expect(limits.getByText('acme/app#20: usage cap of tokens 4000000')).toBeVisible();
  expect(sent).toEqual([
    { task: 'acme/app#12', value: 3_000_000 },
    { task: 'acme/app#12', value: 'unlimited' },
    { task: 'acme/app#20', value: 'x2' },
  ]);
});

const OVERRIDE_STEPS = ['build', 'review', 'verify'];
// The override texts of the task and of each step, as `cedarloom model choices` lists them.
const overrideValues = {
  model: ['fast', 'standard', 'frontier'],
  effort: ['high', 'xhigh', 'max'],
  vendor: ['claude', 'codex'],
};
const overrideChoices = ['', 'build:', 'review:', 'verify:'].flatMap((scope) =>
  Object.entries(overrideValues).flatMap(([kind, values]) => values.map((value) => `${kind}:${scope}${value}`)),
);
// Where each effort is valid: Max only with Claude.
const overrideEfforts = Object.fromEntries(
  overrideChoices
    .filter((text) => text.startsWith('effort:'))
    .map((text) => [text, { alone: true, vendors: text.endsWith(':max') ? ['claude'] : ['claude', 'codex'] }]),
);
const SET_AT = '2026-11-19T06:00:00.000Z';
const overrideGrades = {
  claude: { frontier: ['opus'], fast: ['haiku'] },
  codex: { frontier: ['gpt-6.2-sol'], fast: ['gpt-6-luna'] },
};

const overrideChoicesDoc = {
  risk: 'high',
  steps: OVERRIDE_STEPS,
  grades: overrideGrades,
  choices: overrideChoices,
  efforts: overrideEfforts,
};

const overridesOf = (texts: string[]): [number, unknown] => [
  200,
  {
    overrides: texts.length === 0 ? {} : { 'acme/app#14': { from: 'app', at: SET_AT, texts } },
    grades: { 'acme/app#14': overrideGrades },
  },
];

// A vendor, a model and an effort for the Build step of the override form.
const pickBuild = async (build: Locator): Promise<void> => {
  const pick = async (field: string, option: string): Promise<void> => {
    await build.getByRole('combobox', { name: `${field} of Build for acme/app#14` }).click();
    await build.getByRole('option', { name: option }).click();
  };
  await pick('Vendor', 'Codex');
  await pick('Model', 'Frontier (Codex GPT 6.2 Sol)');
  // Max is valid with Claude only: with Codex picked, the effort list does not offer it.
  await build.getByRole('combobox', { name: 'Effort of Build for acme/app#14' }).click();
  await expect(build.getByRole('option', { name: 'Max' })).toHaveCount(0);
  await build.getByRole('option', { name: 'Extra high' }).click();
};

// The Model control of a ticket: each step of the flow takes a vendor, a model and an effort of its own, set and cleared on its own.
test('the Queue view sets and clears the override of one step with a vendor, a model and an effort', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  let texts: string[] = [];
  const overrides = (): [number, unknown] => overridesOf(texts);
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      ...dashboards,
      'GET /api/models': overrides,
      'GET /api/model-choices': () => [200, overrideChoicesDoc],
      'POST /api/models': (request) => {
        const body: { issue: string; texts: string[]; expect: string } = request.postDataJSON();
        sent.push(body);
        texts = body.texts;
        return overrides();
      },
    },
    '/board?tab=queue',
  );
  await page.getByRole('button', { name: 'Sort the list' }).click();
  await page.getByRole('button', { name: 'Model of acme/app#14: Class default' }).click();
  const form = page.getByRole('dialog');
  const build = form.getByRole('group', { name: 'Build' });
  await pickBuild(build);
  const box = await form.boundingBox();
  await build.getByRole('button', { name: 'Set Build of acme/app#14' }).click();
  await expect
    .poll(() => sent)
    .toEqual([
      {
        issue: 'acme/app#14',
        texts: ['vendor:build:codex', 'model:build:frontier', 'effort:build:xhigh'],
        expect: 'none',
      },
    ]);
  // Setting a step moves nothing: the form keeps its size, and the other steps stay as they were.
  expect(await form.boundingBox()).toEqual(box);
  await expect(form.getByRole('button', { name: 'Clear Review of acme/app#14' })).toBeDisabled();
  await inBothSchemes(page, 'queue-model');
  await build.getByRole('button', { name: 'Clear Build of acme/app#14' }).click();
  // The clear is built from the override just set, so the watcher refuses it where another session changed it since.
  await expect.poll(() => sent.at(-1)).toEqual({ issue: 'acme/app#14', texts: [], expect: SET_AT });
  // The refetch after the clear shows no stored Build override, so its Clear is disabled.
  await expect(build.getByRole('button', { name: 'Clear Build of acme/app#14' })).toBeDisabled();
});

// A start order of two queued tickets and two ready ones, whose queue the page's edits change as cedarloom queue does.
const ordered = () => {
  const entries = ['acme/app#14', 'acme/app#15'];
  const sent: [string, unknown][] = [];
  const waits = 'not picked: it waits for room under the worker cap';
  const starts = [
    start(14, 'Sort the list', 'queue', waits),
    start(15, 'Name the files', 'queue', waits),
    { ...start(3, 'Draw the map', 'label'), repo: 'acme/site', issue: 'acme/site#3' },
    { ...start(9, 'Print the page', 'label', waits), repo: 'acme/zebra', issue: 'acme/zebra#9' },
  ];
  const now = () => ({ starts, queue: [...entries], unreached: [], findings: [] });
  const edits =
    (path: string, change: (issue: string, to: unknown) => void): Answers[string] =>
    (request) => {
      const body: { issue: string; to?: unknown } = request.postDataJSON();
      sent.push([path, body]);
      change(body.issue, body.to);
      return [200, now()];
    };
  const out = (issue: string): void => void entries.splice(entries.indexOf(issue), 1);
  const answers: Answers = {
    ...working().answers,
    'GET /api/queue': () => [200, now()],
    'POST /api/queue/add': edits('add', (issue) => entries.unshift(issue)),
    'POST /api/queue/move': edits('move', (issue, to) => {
      out(issue);
      const at: Record<string, number> = { top: 0, bottom: entries.length };
      entries.splice(at[String(to)] ?? Number(to) - 1, 0, issue);
    }),
    'POST /api/queue/remove': edits('remove', out),
    'POST /api/watcher/hold': (request) => {
      sent.push(['hold', request.postDataJSON()]);
      return [200, { output: 'held\n' }];
    },
  };
  return { answers, sent };
};
const titles = (page: Page): Locator => page.getByRole('main').locator('[data-row] [data-opens]');
const rowOf = (page: Page, title: string): Locator => page.getByRole('row').filter({ hasText: title });
const place = (page: Page, title: string): Locator => rowOf(page, title).getByRole('cell').nth(1);

test('Put first adds a ticket that is not in the queue, and its row stays and says its new place until the list is sorted', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 1440, height: 900 });
  const { answers, sent } = ordered();
  await viewWith(page, answers, '/board?tab=queue');
  const before = ['Sort the list', 'Name the files', 'Draw the map', 'Print the page'];
  await expect(titles(page)).toHaveText(before);
  await inBothSchemes(page, 'queue');
  const first = page.getByRole('button', { name: 'Put first: acme/site#3' });
  await unmoved(page, async () => {
    await first.press('Enter');
    await expect(page.getByRole('status')).toHaveText('acme/site#3: place 1 now');
  });
  await expect(first).toBeFocused();
  await expect(titles(page)).toHaveText(before);
  await expect(place(page, 'Draw the map')).toHaveText('1');
  await expect(rowOf(page, 'Draw the map')).toContainText('In your queue');
  await expect(place(page, 'Sort the list')).toHaveText('2');
  await accessibleInBoth(page);
  await page.getByRole('button', { name: 'Show in the new order' }).press('Enter');
  await expect(titles(page)).toHaveText(['Draw the map', 'Sort the list', 'Name the files', 'Print the page']);
  await page.keyboard.press('z');
  await expect(place(page, 'Sort the list')).toHaveText('1');
  await expect(titles(page).first()).toHaveText('Draw the map');
  await page.getByRole('button', { name: 'Put first: acme/app#15' }).click();
  await expect(page.getByRole('status')).toHaveText('acme/app#15: place 1 now');
  expect(sent).toEqual([
    ['add', { issue: 'acme/site#3', to: 'top' }],
    ['remove', { issue: 'acme/site#3' }],
    ['move', { issue: 'acme/app#15', to: 'top' }],
  ]);
});

test('Hold keeps the row in its place, in the list and beside it, and Release takes it back', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const { answers, sent } = ordered();
  await viewWith(page, answers, '/board?tab=queue');
  await expect(titles(page)).toHaveCount(4);
  const before = await titles(page).allTextContents();
  await page.getByRole('checkbox', { name: /acme\/app#14/ }).press('Space');
  const bar = page.getByRole('group', { name: 'Actions for the picked rows' });
  await unmoved(page, async () => {
    await bar.getByRole('button', { name: 'Hold' }).press('Enter');
    await expect(rowOf(page, 'Sort the list')).toContainText('Held');
  });
  await expect(page.getByRole('status')).toHaveText('acme/app#14: held, keeps its place');
  await expect(titles(page)).toHaveText(before);
  await expect(place(page, 'Sort the list')).toHaveText('1');
  await titles(page).first().press('Enter');
  const pane = page.getByRole('complementary', { name: 'Sort the list' });
  await accessibleInBoth(page);
  await pane.getByRole('button', { name: 'Release: acme/app#14' }).press('Enter');
  await expect(rowOf(page, 'Sort the list')).not.toContainText('Held');
  await page.keyboard.press('Escape');
  await expect(titles(page).first()).toBeFocused();
  expect(sent).toEqual([
    ['hold', { issue: 'acme/app#14', hold: true }],
    ['hold', { issue: 'acme/app#14', hold: false }],
  ]);
});

test('no ticket of a project without new work says that it starts now', async ({ page }) => {
  // Within the poll limit of the last poll, so the watcher runs.
  await page.clock.install({ time: new Date('2026-11-19T06:00:00.000Z') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, ordered().answers, '/board?tab=queue');
  const next = page.getByRole('complementary', { name: 'Free now' });
  await expect(rowOf(page, 'Draw the map')).toContainText('Starts now');
  await expect(next.getByRole('listitem').filter({ hasText: 'Draw the map' })).toContainText('Starts now');
  await expect(rowOf(page, 'Print the page')).toContainText('New work off');
  await page.getByRole('tab', { name: 'Board' }).click();
  await page.getByRole('switch', { name: 'New work in acme/site' }).press('Space');
  await expect(page.getByRole('status')).toHaveText('site: no new work, running tasks end');
  await page.getByRole('tab', { name: 'Start order' }).click();
  await expect(rowOf(page, 'Draw the map')).toContainText('New work off');
  await expect(next.getByRole('listitem').filter({ hasText: 'Draw the map' })).toContainText('New work off');
  await expect(page.getByText('Starts now')).toHaveCount(0);
});

test('the start order sorts, searches and filters its rows, and fits every width', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, { ...working().answers }, '/board?tab=queue');
  await expect(titles(page)).toHaveText(['Add the export', 'Sort the list', 'Name the files', 'acme/site#3']);
  await page.getByRole('columnheader', { name: 'Risk' }).getByRole('button').press('Enter');
  await expect(titles(page).first()).toHaveText('Name the files');
  await page.getByLabel('State').selectOption('waiting');
  await expect(titles(page)).toHaveText(['Name the files']);
  await page.getByLabel('State').selectOption('');
  await page.getByLabel('Title, project or number').fill('acme/site');
  await expect(titles(page)).toHaveText(['acme/site#3']);
  await page.getByLabel('Title, project or number').fill('nothing like it');
  await expect(page.getByRole('main')).toContainText('No ticket matches.');
  await fitsEverywhere(page);
});

test('each of the start order and Bench explains an empty view and what fills it', async ({ page }) => {
  await viewWith(page, {
    ...dashboards,
    'GET /api/queue': () => [200, { starts: [], queue: [], unreached: [], findings: [] }],
    'GET /api/bench/runs': () => [200, { runs: [], changed: null }],
  });
  const panel = page.getByRole('main');
  await page.goto(new URL('/board?tab=queue', target.url).href);
  await expect(panel).toContainText('No ticket is ready.');
  await accessibleInBoth(page);
  await page.goto(new URL('/bench', target.url).href);
  await expect(panel.getByRole('link', { name: 'Start a run' })).toBeVisible();
  await accessibleInBoth(page);
});

test('the Config view shows what cedarloom prints, with editable settings', async ({ page }) => {
  await viewWith(page, machine, '/settings?tab=config');
  const monitor = page.getByRole('group', { name: 'features.monitor' });
  await expect(monitor.getByRole('switch', { name: 'features.monitor' })).toBeChecked();
  await expect(monitor.getByRole('button', { name: 'Set recommended for features.monitor' })).toBeVisible();
  await accessible(page);
});
