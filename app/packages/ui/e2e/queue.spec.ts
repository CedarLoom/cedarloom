import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { watchList } from './projects-modes.ts';
import {
  target,
  viewWith,
  machine,
  start,
  overview,
  boxOf,
  viewLink,
  dashboards,
  accessibleInBoth,
  said,
  fitsEverywhere,
  type Answers,
} from './fixtures.ts';
import { unmoved } from './unmoved.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Projects with a running job at 1.2M of its 2M tokens and a capped pull request, whose cedarloom cap answers
// `answers` in turn; `sent` collects the bodies of the requests the page posts.
const capped = async (page: Page, answers: [number, unknown][]) => {
  const sent: unknown[] = [];
  const atCap = {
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
      ...working().answers,
      'GET /api/overview': () => [200, atCap],
      'POST /api/watcher/cap': () => answers.shift() ?? [500, {}],
    },
    '/projects',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(request.postDataJSON());
  });
  return { panel: page.getByRole('main'), sent };
};

// Two projects are active and one is off, and the watcher polls. A mode set on the page stays.
const working = (): { answers: Answers } => ({
  answers: {
    ...machine,
    ...dashboards,
    'GET /api/setup': () => [200, { checks: [] }],
    ...watchList({
      owners: [],
      repos: (['acme/app', 'acme/site', 'acme/zebra'] as const).map((repo) => ({
        repo,
        workMode: repo === 'acme/zebra' ? 'off' : 'active',
        modeFrom: 'own',
        wouldStart: 0,
        clone: null,
      })),
    }),
  },
});

const closes = async (page: Page, shown: Locator): Promise<void> => {
  await expect(shown).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shown).toHaveCount(0);
};

test("Projects shows each running job's tokens against its cap, and a job cap change asks before it lifts one", async ({
  page,
}) => {
  const refused = {
    code: 'command.failed',
    params: { command: 'cedarloom cap acme/app#12 unlimited', exitCode: 1, message: 'acme/app#12: no running job' },
  };
  const { panel, sent } = await capped(page, [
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
      // No work mode, so each start shows the state of the start order and not the watcher's.
      'GET /api/watcher/repos': () => [
        200,
        { repos: ['acme/app', 'acme/site'].map((repo) => ({ repo, workMode: null, clone: null })), findings: [] },
      ],
      'GET /api/models': overrides,
      'GET /api/model-choices': () => [200, overrideChoicesDoc],
      'POST /api/models': (request) => {
        const body: { issue: string; texts: string[]; expect: string } = request.postDataJSON();
        sent.push(body);
        texts = body.texts;
        return overrides();
      },
    },
    '/tickets',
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
  await expect(form).toContainText('Build effort: Extra high');
  await accessibleInBoth(page);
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
      return [200, { changed: true, output: 'held' }];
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
  await viewWith(page, answers, '/tickets');
  const before = ['Sort the list', 'Name the files', 'Draw the map', 'Print the page'];
  await expect(titles(page)).toHaveText(before);
  await expect(rowOf(page, 'Sort the list')).toContainText('Waiting');
  await expect(rowOf(page, 'Name the files')).toContainText('Medium');
  await expect(rowOf(page, 'Draw the map')).toContainText('Needs a look');
  await expect(page.getByRole('button', { name: 'Put first: acme/app#14' })).toBeDisabled();
  await accessibleInBoth(page);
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
  await viewWith(page, answers, '/tickets');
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

test('no ticket of a project that is not set to Active says that it starts now', async ({ page }) => {
  // Within the poll limit of the last poll, so the watcher runs.
  await page.clock.install({ time: new Date('2026-11-19T06:00:00.000Z') });
  await page.setViewportSize({ width: 1600, height: 900 });
  await viewWith(page, ordered().answers, '/tickets');
  const next = page.getByRole('complementary', { name: 'Free now' });
  await expect(rowOf(page, 'Draw the map')).toContainText('Starts now');
  await expect(next.getByRole('listitem').filter({ hasText: 'Draw the map' })).toContainText('Starts now');
  await expect(rowOf(page, 'Print the page')).toContainText('Not set to Active');
  await viewLink(page, 'Projects').click();
  const site = page.getByRole('radiogroup', { name: 'Work mode of acme/site' });
  await site.getByRole('radio', { name: 'Maintain' }).click();
  await expect(site.getByRole('radio', { name: 'Maintain' })).toBeChecked();
  await viewLink(page, 'Tickets').click();
  await expect(rowOf(page, 'Draw the map')).toContainText('Not set to Active');
  await expect(next.getByRole('listitem').filter({ hasText: 'Draw the map' })).toContainText('Not set to Active');
  await expect(page.getByText('Starts now')).toHaveCount(0);
});

test('the start order fits every width and keeps the room a long title needs', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, working().answers, '/tickets');
  await expect(titles(page)).toHaveCount(4);
  await fitsEverywhere(page);
  // Beside the side column.
  await page.setViewportSize({ width: 1600, height: 900 });
  expect((await boxOf(page.getByRole('columnheader', { name: 'Ticket' }))).width).toBeGreaterThan(240);
});
