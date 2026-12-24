import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  opened,
  type Reply,
  viewWith,
  ownerSteps,
  machine,
  start,
  overview,
  queue,
  dashboards,
  accessibleInBoth,
  inBothSchemes,
  homeTasks,
  said,
  boxOf,
  placesOf,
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

test('hover, focus and filter clicks keep the factory map and board matrix controls in place', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: homeTasks }] }, '/');
  const factory = page.locator('section[aria-labelledby="factory-heading"]');
  const card = factory.locator('.factory-card');
  await expect(card).toContainText('All repositories.');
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
  await page.goto(new URL('/board', target.url).href);
  await expect(page.getByRole('table', { name: 'Tasks by repository and state' })).toBeVisible();
  const boardStuck = page.getByRole('button', { name: 'Stuck', exact: true });
  const boardStuckBefore = await boxOf(boardStuck);
  await page.getByRole('button', { name: /Needs you/ }).click();
  expect((await boxOf(boardStuck)).x).toBe(boardStuckBefore.x);
});

test('the work board shows the repository by state matrix, squares, side panel, worker slots and owner steps', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  // The start order as the watcher's poll left it: each start that did not start yet holds with its reason.
  const held = {
    ...queue,
    starts: queue.starts.map((started) => ({ ...started, held: started.held ?? 'held: no room under the worker cap' })),
  };
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/queue': () => [200, held] }, '/board');
  const panel = page.getByRole('main');
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('columnheader')).toHaveText([
    'Repository',
    'Ready',
    'Working',
    'Review',
    'Waiting on you',
    'Done, 24 h',
  ]);
  await expect(panel).toContainText('Workers 1 of an automatic cap');
  await expect(panel).toContainText('Next start: acme/app#14 Sort the list');
  await accessibleInBoth(page);
  await table.getByRole('button', { name: /acme\/app, Ready: 2/ }).click();
  const detail = panel.getByRole('complementary');
  await expect(detail).toContainText('app · Ready');
  await expect(detail).toContainText('Unblocks 2 issues');
  await expect(detail.getByRole('link', { name: 'Blocked by #12' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/12',
  );
  await table.getByRole('button', { name: /acme\/app, Working: 2/ }).click();
  await expect(detail).toContainText('Fix the import');
  await expect(detail.locator('a[href="https://github.com/acme/app/issues/13"]').first()).toBeVisible();
  await panel.getByRole('link', { name: '2 owner steps' }).click();
  await expect(page).toHaveURL(new URL('/board?tab=steps', target.url).href);
});

test('the work board shows its matrix before the owner steps arrive', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const todo = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/todo': async () => todo.promise.then(() => [200, { ...ownerSteps, findings: [] }]),
    },
    '/board',
  );
  const panel = page.getByRole('main');
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('columnheader')).toHaveCount(6);
  await expect(panel.getByRole('link', { name: /owner step/ })).toHaveCount(0);
  todo.resolve();
  await expect(panel.getByRole('link', { name: '2 owner steps' })).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveCount(6);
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
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/overview': async () => github.promise.then(() => [200, overview]),
      'GET /api/overview/rows': () => [200, local],
    },
    '/board',
  );
  const main = page.getByRole('main');
  const app = main.getByRole('row').filter({ has: page.getByRole('link', { name: 'app', exact: true }) });
  const total = main.getByRole('row').last().getByRole('cell').last();
  await expect(main.getByText('Reading pull requests from GitHub')).toBeVisible();
  await expect(total).toHaveText('–');
  await app.getByRole('button', { name: /Ready/ }).click();
  const items = main.getByRole('complementary').getByRole('listitem');
  const before = [await placesOf(app), await placesOf(items)];
  github.resolve();
  await expect(total).toHaveText('1');
  await expect(items.first()).toContainText('Unblocks 2 issues');
  expect([await placesOf(app), await placesOf(items)]).toEqual(before);
});

// An owner's step on a pull request of acme/docs.
const pullStep = (kind: string, number: number, reason: string) => ({
  kind,
  target: `acme/docs#${number}`,
  reason,
  page: `https://github.com/acme/docs/pull/${number}`,
});

test('the owner steps of local files show first and keep their places when their questions arrive', async ({
  page,
}) => {
  const github = Promise.withResolvers<void>();
  const merge = pullStep('merge', 7, 'green and clean');
  const conflict = pullStep('needs-human', 8, 'a merge conflict');
  const question = { id: 'IC_kwDOA1b2', options: [{ letter: 'A', label: 'Rebase it' }] };
  const all = [pullStep('owner-issue', 9, 'Pick a name'), { ...conflict, question }, merge];
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/todo': async () => github.promise.then(() => [200, { steps: all, findings: [] }]),
      'GET /api/todo/rows': () => [200, { steps: [merge, conflict], findings: [] }],
    },
    '/board?tab=steps',
  );
  const main = page.getByRole('main');
  const rows = main.locator('tbody').getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(main.getByText('Reading the owner steps from GitHub')).toBeVisible();
  const before = await placesOf(rows);
  github.resolve();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1).getByRole('button', { name: 'A: Rebase it' })).toBeVisible();
  await expect(rows.nth(2)).toContainText('Pick a name');
  expect((await placesOf(rows)).slice(0, 2)).toEqual(before);
});

test('the work board keeps its matrix when the owner steps fail to load', async ({ page }) => {
  const todo = Promise.withResolvers<void>();
  await viewWith(
    page,
    { ...machine, ...dashboards, 'GET /api/todo': async () => todo.promise.then(() => [503, {}]) },
    '/board',
  );
  const panel = page.getByRole('main');
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await expect(table.getByRole('columnheader')).toHaveCount(6);
  todo.resolve();
  await expect(panel.getByRole('alert')).toHaveCount(1);
  await expect(table.getByRole('columnheader')).toHaveCount(6);
});

test('Owner steps after Board answers from the cache while it asks again in the background', async ({ page }) => {
  let asked = 0;
  // After the first answer, the owner steps never arrive.
  const held = new Promise<Reply>(() => undefined);
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/todo': () => (asked++ === 0 ? [200, { ...ownerSteps, findings: [] }] : held),
    },
    '/board',
  );
  const panel = page.getByRole('main');
  await panel.getByRole('link', { name: '2 owner steps' }).click();
  await expect(page).toHaveURL(new URL('/board?tab=steps', target.url).href);
  await expect(panel.getByText('gh pr merge 12')).toBeVisible();
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect.poll(() => asked).toBe(2);
});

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
  const table = panel.getByRole('table', { name: 'Tasks by repository and state' });
  await table.getByRole('button', { name: /acme\/app, Working: 2/ }).click();
  const detail = panel.getByRole('complementary');
  const meter = detail.getByRole('meter', { name: 'Tokens of acme/app #12 #13 against its cap' });
  await expect(meter).toHaveAttribute('aria-valuetext', 'Tokens 1.2M of 2M');
  const job = detail.getByRole('listitem').filter({ has: page.getByRole('meter') });
  await job.getByRole('button', { name: 'Change cap of acme/app#12' }).click();
  await job.getByLabel('Tokens cap').fill('3000000');
  await job.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(job.getByText(said.trim())).toBeVisible();
  await job.getByRole('button', { name: 'Lift', exact: true }).click();
  const question = job.getByRole('group', { name: /^Lift the cap of acme\/app#12\?/ });
  await expect(question.getByText(/^Lift the cap of acme\/app#12\?/)).toBeFocused();
  // Return to the top so the sticky top bar does not straddle an upper matrix row during the axe target-size check.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  await question.getByRole('button', { name: 'Keep the cap' }).click();
  await expect(question).toHaveCount(0);
  await expect(job.getByRole('button', { name: 'Lift', exact: true })).toBeFocused();
  await job.getByRole('button', { name: 'Lift', exact: true }).click();
  await question.getByRole('button', { name: 'Lift the cap' }).click();
  await expect(job.getByRole('alert')).toHaveText(
    'cedarloom cap acme/app#12 unlimited stopped with exit code 1: acme/app#12: no running job',
  );
  await expect(job.getByRole('alert')).toBeFocused();
  await table.getByRole('button', { name: /acme\/app, Waiting on you: 1/ }).click();
  const pull = detail.getByRole('listitem').filter({ hasText: 'Approve more usage' });
  await pull.getByRole('button', { name: 'Approve more usage for acme/app#20' }).click();
  await pull.getByRole('button', { name: 'Double' }).click();
  await expect(pull.getByText('acme/app#20: usage cap of tokens 4000000')).toBeVisible();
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
  risk: 'elevated',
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

// The Model control of a queue row: each step of the flow takes a vendor, a model and an effort of its own, set and cleared on its own.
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

test('the Queue view moves local entries to the top or the bottom with the queue command', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const sent: unknown[] = [];
  const reordered = { ...queue, unreached: [] };
  await viewWith(page, { ...dashboards, 'POST /api/queue/move': () => [200, reordered] }, '/board?tab=queue');
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  const panel = page.getByRole('main');
  await expect(panel.getByRole('table')).toHaveCount(2);
  await expect(panel.getByRole('button', { name: 'To top: acme/app#20' })).toHaveCount(0);
  await inBothSchemes(page, 'queue');
  await panel.getByRole('button', { name: 'To top: acme/site#3' }).click();
  await expect(page.locator(':focus')).toContainText('acme/site#3');
  await expect(panel.getByRole('table')).toHaveCount(1);
  await panel.getByRole('button', { name: 'To bottom: acme/app#14' }).click();
  await expect(page.locator(':focus')).toContainText('acme/app#14');
  expect(sent).toEqual([
    { issue: 'acme/site#3', to: 'top' },
    { issue: 'acme/app#14', to: 'bottom' },
  ]);
});

test('the Queue view renders a sortable, filterable table with state pills', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const multi = {
    starts: [
      { ...start(20, 'Add the export', 'follow-up'), repo: 'acme/site', priority: 'low' },
      {
        ...start(14, 'Sort the list', 'queue', 'not picked: blocked by acme/app#12'),
        repo: 'acme/app',
        priority: 'high',
      },
      {
        ...start(15, 'Name the files', 'queue', 'not picked: it waits for room under the worker cap'),
        repo: 'acme/app',
      },
    ],
    unreached: [],
    findings: [],
  };
  await viewWith(page, { ...dashboards, 'GET /api/queue': () => [200, multi] }, '/board?tab=queue');
  const panel = page.getByRole('main');
  const table = panel.getByRole('table').first();
  await expect(table.getByRole('columnheader')).toHaveText([
    'Repository',
    'Issue',
    'Priority',
    'Risk',
    'State',
    'Age',
    'Model',
    'Move',
  ]);
  await table.getByRole('button', { name: 'Priority' }).click();
  await expect(table.locator('tbody tr').first()).toContainText('#14');
  await expect(table.locator('tbody tr').first()).toContainText('Blocked');
  await panel.getByLabel('Repository').selectOption('acme/site');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody tr').first()).toContainText('Started');
  await panel.getByLabel('Repository').selectOption('');
  await panel.getByLabel('State').selectOption('waiting');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody tr').first()).toContainText('#15');
  await accessibleInBoth(page);
});

test('each of Queue and Bench explains an empty view and what fills it', async ({ page }) => {
  await viewWith(page, {
    ...dashboards,
    'GET /api/queue': () => [200, { ...queue, starts: [] }],
    'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
  });
  const panel = page.getByRole('main');
  await page.goto(new URL('/board?tab=queue', target.url).href);
  // The empty start order sits under its heading, above the unreached entry.
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText([
    'Start order',
    'Queued, not reached by the last poll',
  ]);
  await accessibleInBoth(page);
  await page.goto(new URL('/bench', target.url).href);
  await expect(panel.getByText('cedarloom bench run', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Copy' })).toBeVisible();
  await accessibleInBoth(page);
});

test('the Queue view offers no move for the only entry of the local queue', async ({ page }) => {
  const one = { ...queue, starts: queue.starts.slice(0, 2), unreached: [] };
  await viewWith(page, { ...dashboards, 'GET /api/queue': () => [200, one] }, '/board?tab=queue');
  const panel = page.getByRole('main');
  await expect(panel.getByRole('button', { name: 'To top: acme/app#14' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'To bottom: acme/app#14' })).toBeDisabled();
});

test('the Config and Owner steps views show what cedarloom prints, with editable settings and copyable commands', async ({
  page,
}) => {
  await viewWith(page, machine, '/settings?tab=config');
  const monitor = page.getByRole('group', { name: 'features.monitor' });
  await expect(monitor.getByRole('switch', { name: 'features.monitor' })).toBeChecked();
  await expect(monitor.getByRole('button', { name: 'Set recommended for features.monitor' })).toBeVisible();
  await accessible(page);
  await opened(page, '/board?tab=steps', 'Board');
  await expect(page.getByText('gh pr merge 12')).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://github.com/acme/docs/pull/7' })).toBeVisible();
  await expect(page.getByText('cedarloom todo --script owner-steps.sh')).toBeVisible();
  await inBothSchemes(page, 'steps');
});

test('an Owner step with an open question posts the pressed option as the answer to that question', async ({
  page,
}) => {
  const sent: unknown[] = [];
  const asked = {
    kind: 'owner-issue',
    target: 'acme/docs#9',
    reason: 'labeled cl:needs-decision: week start',
    page: 'https://github.com/acme/docs/issues/9',
    question: {
      id: 'IC_kwDOA1b2',
      options: [
        { letter: 'A', label: 'Keep Sunday', recommended: true },
        { letter: 'B', label: 'Start on Monday' },
      ],
    },
  };
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/todo': () => [200, { steps: [asked], findings: [] }],
      'POST /api/answer': () => [200, { output: 'acme/docs#9: answered B (Start on Monday)\n' }],
    },
    '/board?tab=steps',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/answer')) sent.push(request.postDataJSON());
  });
  const options = page.getByRole('group', { name: 'Answer options for acme/docs#9' });
  await expect(options.getByRole('button', { name: 'A: Keep Sunday (recommended)' })).toBeVisible();
  await accessible(page);
  await options.getByRole('button', { name: 'B: Start on Monday' }).click();
  await expect(page.getByText('acme/docs#9: answered B (Start on Monday)')).toBeVisible();
  expect(sent).toEqual([{ target: 'acme/docs#9', letter: 'B', question: 'IC_kwDOA1b2' }]);
  await expect(options.getByRole('button', { name: 'A: Keep Sunday (recommended)' })).toBeDisabled();
});

test('an Owner step shows a refused answer in its row and reads the steps again', async ({ page }) => {
  const step = {
    kind: 'owner-issue',
    target: 'acme/docs#9',
    reason: 'r',
    page: 'https://github.com/acme/docs/issues/9',
  };
  const first = { id: 'IC_kwDOA1b2', options: [{ letter: 'A', label: 'Keep Sunday' }] };
  const newer = { id: 'IC_kwDOA1c3', options: [{ letter: 'A', label: 'Start on Monday' }] };
  let question = first;
  const command = 'cedarloom answer acme/docs#9 A --question IC_kwDOA1b2';
  await viewWith(
    page,
    {
      ...machine,
      'GET /api/todo': () => [200, { steps: [{ ...step, question }], findings: [] }],
      'POST /api/answer': () => {
        question = newer;
        return [502, { code: 'command.failed', params: { command, exitCode: 1, message: 'a newer question exists' } }];
      },
    },
    '/board?tab=steps',
  );
  const options = page.getByRole('group', { name: 'Answer options for acme/docs#9' });
  await options.getByRole('button', { name: 'A: Keep Sunday' }).click();
  await expect(page.getByText(`${command} stopped with exit code 1: a newer question exists`)).toBeVisible();
  await expect(options.getByRole('button', { name: 'A: Start on Monday' })).toBeEnabled();
  await accessible(page);
});

test('pictures of Board and the owner steps before GitHub answers', async ({ page }) => {
  const never = new Promise<Reply>(() => undefined);
  const held = { ...machine, ...dashboards, 'GET /api/overview': () => never, 'GET /api/todo': () => never };
  const rows = {
    ...held,
    'GET /api/overview/rows': (): Reply => [200, { ...overview, merged: [], findings: [] }],
    'GET /api/todo/rows': (): Reply => [200, { ...ownerSteps, findings: [] }],
  };
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(page, held, '/board');
  await expect(page.getByText('Reading pull requests from GitHub')).toBeVisible();
  await expect.soft(page).toHaveScreenshot('rows-board-before.png');
  await page.goto(new URL('/board?tab=steps', target.url).href);
  await expect(page.getByText('Reading the owner steps from GitHub')).toBeVisible();
  await expect.soft(page).toHaveScreenshot('rows-steps-before.png');
  await page.unrouteAll();
  await viewWith(page, rows, '/board');
  await expect(page.getByRole('table')).toBeVisible();
  await expect.soft(page).toHaveScreenshot('rows-board-after.png');
  await page.goto(new URL('/board?tab=steps', target.url).href);
  await expect(page.getByRole('table')).toBeVisible();
  await expect.soft(page).toHaveScreenshot('rows-steps-after.png');
});
