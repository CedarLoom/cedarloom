import { PullView } from '@cedarloom/core';
import { expect, type Locator, type Page, type Route, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { heldStore } from './held-store.ts';
import {
  target,
  type Answers,
  viewWith,
  machine,
  dashboards,
  accessible,
  accessibleInBoth,
  inBothSchemes,
  endedOverview,
  endedTask,
  overview,
  fits,
  fitsEverywhere,
  paneFits,
  marksStore,
  recordedRead,
  unmoved,
  withLogLines,
  boxOf,
  placesOf,
  polled,
} from './fixtures.ts';
import { nothingSetUp } from './nothing-set-up.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Six issues that need the owner in one repository, the first a plan.
const manySteps = {
  steps: [
    {
      kind: 'owner-issue',
      target: 'acme/app#1',
      reason: 'labeled needs-owner: Plan: split the catalog',
      page: 'https://github.com/acme/app/issues/1',
    },
    ...[2, 3, 4, 5, 6].map((n) => ({
      kind: 'owner-issue',
      target: `acme/app#${String(n)}`,
      reason: `labeled needs-owner: Issue ${String(n)}`,
      page: `https://github.com/acme/app/issues/${String(n)}`,
    })),
  ],
  findings: [],
};

// The dashboards at `path` on the machine's clock, with `answers` and the marks store, which it returns.
const dashboardsMarked = async (page: Page, answers: Answers, path: string): Promise<ReturnType<typeof marksStore>> => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const store = marksStore('2026-11-19T06:10:00.000Z');
  await viewWith(page, { ...machine, ...dashboards, ...store.answers, ...answers }, path);
  return store;
};

// An overdue poll and a failed check: each card is marked a problem; the failed check, the second, keeps its raw output behind Details.
const expectProblemCards = async (attention: Locator): Promise<void> => {
  await expect(attention).toHaveText([
    // Each card's marks keep their slots, the hidden ones as well.
    "Watcher poll overdueThe watcher's last poll ended 12 minutes ago, and it gave no sign of life for more than the 10 minutes of app.stalePollMinutes.Poll nowMark seenNewDismissRestore",
    'Setup check failedThe check disk did not pass.DetailsMark seenNewDismissRestore',
  ]);
  await expect(attention.first().getByRole('img', { name: 'Problem' })).toBeVisible();
  await attention.nth(1).getByRole('button', { name: 'Details' }).click();
  await expect(attention.nth(1).locator('pre')).toHaveText('free disk 12 GiB, at or below the floor of 20 GiB');
};

test('with nothing set up, the inbox names the command that logs in to GitHub in place of a page there', async ({
  page,
}) => {
  const main = page.getByRole('main');
  await viewWith(page, nothingSetUp, '/inbox');
  await expect(main.getByText('gh auth login', { exact: true }).first()).toBeVisible();
  await expect(main.getByRole('link', { name: 'Open on GitHub' })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

test('the inbox keeps the proposals link hidden while none wait, and shows it when they cannot be read', async ({
  page,
}) => {
  let refused = false;
  const failed = {
    code: 'command.failed',
    params: { command: 'cedarloom proposals list --json', exitCode: 1, message: 'x' },
  };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/proposals': () => (refused ? [502, failed] : [200, { proposals: [] }]),
    },
    '/inbox',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('navigation', { name: 'Groups' })).toBeVisible();
  await expect(panel.getByText('0 proposals waiting')).toHaveCount(1);
  await expect(panel.getByText('0 proposals waiting')).toBeHidden();
  refused = true;
  await page.reload();
  await expect(panel.getByRole('link', { name: 'Proposals could not be read' })).toHaveAttribute(
    'href',
    '/kaizen?tab=proposals',
  );
});

test('the inbox lists what waits for you in one table below its filters, and j and k move along its rows', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/todo': () => [200, manySteps] }, '/inbox');
  const panel = page.getByRole('main');
  const groups = panel.getByRole('navigation', { name: 'Groups' }).getByRole('link');
  await expect(groups).toHaveText([
    'Everything 8',
    'Questions 0',
    'Approvals 0',
    'Your steps 6',
    'Problems 2',
    'Tickets needing you 6',
    'Log warnings and errors',
    'Dismissed 0',
  ]);
  await expect(groups.and(panel.locator('[aria-current]'))).toHaveText(['Everything 8']);
  await expectProblemCards(panel.locator('.problem-card'));
  // The side bar's project filter narrows the list, so the Inbox draws no project tree of its own.
  await expect(panel.getByRole('navigation', { name: 'Projects' })).toHaveCount(0);
  // The filters stand above the list, not beside it.
  const lowest = await groups.evaluateAll((all) => Math.max(...all.map((one) => one.getBoundingClientRect().bottom)));
  expect((await boxOf(panel.locator('.inbox-ask-list'))).y).toBeGreaterThanOrEqual(lowest);
  await groups.nth(3).click();
  await expect(page).toHaveURL(new URL('/inbox?group=steps', target.url).href);
  await expect(panel.locator('.problem-card')).toHaveCount(0);
  await expect(panel.getByText('cedarloom todo --script owner-steps.sh')).toBeVisible();
  const asks = panel.getByRole('region', { name: 'What waits for your answer' });
  await expect(asks.getByRole('columnheader')).toHaveText(['Select', 'What', 'Project', 'Risk', 'Wait', 'Your steps']);
  const rows = asks.locator('tr[data-row]');
  // No read says the risk of a step or since when it waits, so both cells hold the dash of no value.
  await expect(rows).toHaveText([
    'Plan: split the catalogPlanacme/app#1–none–none',
    'Issue 2Needs youacme/app#2–none–none',
    'Issue 3Needs youacme/app#3–none–none',
    'Issue 4Needs youacme/app#4–none–none',
    'Issue 5Needs youacme/app#5–none–none',
    'Issue 6Needs youacme/app#6–none–none',
  ]);
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(rows.nth(1).getByRole('button')).toBeFocused();
  await page.keyboard.press('x');
  await expect(rows.nth(1).getByRole('checkbox')).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { name: 'Issue 2' })).toBeFocused();
  await expect(panel.getByRole('link', { name: 'acme/app#2' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/2',
  );
  await accessibleInBoth(page);
});

// A failed check of `cedarloom health`.
const failedCheck = (id: string, value: string | number, threshold: string) => ({
  id,
  area: 'resources',
  status: 'fail',
  value,
  threshold,
  command: 'cedarloom health',
  since: '2026-11-19T05:00:00.000Z',
  fix: null,
});

// The Inbox with failed health checks and many repositories, some with long names, below its filters.
const manyFilters = async (page: Page): Promise<void> => {
  const names = ['app', 'a-repository-with-a-long-name', 'another-repository-with-an-even-longer-name', 'docs', 'site'];
  const steps = ['acme', 'an-organization-with-a-long-name'].flatMap((owner) =>
    names.map((name, index) => ({
      kind: 'owner-issue',
      target: `${owner}/${name}#${String(index + 1)}`,
      reason: `labeled needs-owner: Issue ${String(index + 1)}`,
      page: `https://github.com/${owner}/${name}/issues/${String(index + 1)}`,
    })),
  );
  const checks = [
    failedCheck('cpu-busy', 100, '98% busy'),
    failedCheck('log-errors', 89, '5 of one pattern in 24 hours'),
    failedCheck('branch-red:acme/app', 3, 'green'),
    failedCheck('new-check', 7, '5'),
  ];
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/todo': () => [200, { steps, findings: [] }],
      'GET /api/health': () => [200, { schema_version: 1, at: '2026-11-19T06:10:00.000Z', checks }],
    },
    '/inbox',
  );
  await expect(page.locator('.problem-card')).toHaveCount(6);
};

test('the inbox names each problem and lists many repositories below its filters', async ({ page }) => {
  await manyFilters(page);
  await inBothSchemes(page, 'inbox-filters');
  await expect(page.locator('.problem-card').getByText('Problem', { exact: true })).toHaveCount(0);
});

for (const width of [1000, 1100, 1200, 1280, 1400]) {
  test(`the inbox keeps its filters above the list in a window ${String(width)} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await manyFilters(page);
    // What of the filters reaches below the list's top edge, and how far the page is wider than its window.
    const { over, past } = await page.locator('.inbox').evaluate((inbox) => {
      const top = inbox.querySelector('.inbox-rows')?.getBoundingClientRect().top ?? 0;
      return {
        over: [...inbox.querySelectorAll('.inbox-groups :is(a, span)')]
          .filter((one) => one.getBoundingClientRect().bottom > top)
          .map((one) => one.textContent),
        past: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect({ over, past }).toEqual({ over: [], past: 0 });
  });
}

test('attention: Mark seen keeps a card in its slot and takes it off the count, Dismiss takes it off the list, and Dismissed restores it', async ({
  page,
}) => {
  const store = await dashboardsMarked(page, { 'GET /api/overview': () => [200, endedOverview] }, '/inbox');
  const panel = page.getByRole('main');
  const count = (items: number) => page.getByRole('link', { name: `Inbox ${String(items)}`, exact: true });
  await expect(count(4)).toBeVisible();
  const card = panel.getByRole('listitem').filter({ hasText: 'Setup check failed' });
  const below = panel.getByRole('heading', { name: 'Latest warnings and errors' });
  // The card starts below the fold, where the press would scroll the page after its place is read.
  await card.getByRole('button', { name: 'Mark seen' }).scrollIntoViewIfNeeded();
  const before = [await boxOf(card), await boxOf(below)];
  await card.getByRole('button', { name: 'Mark seen' }).click();
  await expect(card.getByRole('button', { name: 'Restore' })).toBeVisible();
  await expect(card).toContainText('Seen');
  expect(store.sent).toEqual([{ action: 'seen', ids: ['check-failed:disk'] }]);
  // Marked, the card keeps its slot and nothing below it moves.
  await expect(count(3)).toBeVisible();
  const overdue = panel.getByRole('listitem').filter({ hasText: 'Watcher poll overdue' });
  await overdue.getByRole('button', { name: 'Mark seen' }).click();
  await expect(count(2)).toBeVisible();
  expect([await boxOf(card), await boxOf(below)]).toEqual(before);
  // The Inbox still lists the seen problem, which Dismiss takes off its list once it opens again.
  await page.goto(new URL('/inbox?group=problems', target.url).href);
  await expect(card).toContainText('Seen');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card).toContainText('Dismissed');
  const groups = panel.getByRole('navigation', { name: 'Groups' });
  await expect(groups.getByRole('link', { name: 'Dismissed 1' })).toBeVisible();
  await groups.getByRole('link', { name: 'Dismissed 1' }).click();
  await expect(card).toContainText('Dismissed');
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card.getByRole('button', { name: 'Mark seen' })).toBeVisible();
  expect(store.sent.slice(2)).toEqual([
    { action: 'resolve', ids: ['check-failed:disk'] },
    { action: 'restore', ids: ['check-failed:disk'] },
  ]);
  await accessibleInBoth(page);
});

test('attention: the Inbox marks every new item seen and dismisses the picked ones, its bulk line kept while nothing is picked', async ({
  page,
}) => {
  const store = await dashboardsMarked(page, { 'GET /api/todo': () => [200, manySteps] }, '/inbox?group=owner-issue');
  const panel = page.getByRole('main');
  const dismiss = panel.getByRole('button', { name: 'Dismiss selected (0)' });
  await expect(dismiss).toBeDisabled();
  const list = panel.locator('.inbox-ask-list');
  const listBefore = await boxOf(list);
  const pick = (title: string) => list.getByRole('row').filter({ hasText: title }).getByRole('checkbox');
  await pick('Issue 2').check();
  await pick('Issue 3').check();
  await panel.getByRole('button', { name: 'Dismiss selected (2)' }).click();
  await expect(dismiss).toBeDisabled();
  await panel.getByRole('button', { name: 'Mark all seen' }).click();
  await expect(panel.getByRole('button', { name: 'Mark all seen' })).toBeDisabled();
  expect(store.sent).toEqual([
    { action: 'resolve', ids: ['owner-step:owner-issue%20acme/app#2', 'owner-step:owner-issue%20acme/app#3'] },
    {
      action: 'seen',
      ids: [1, 4, 5, 6].map((n) => `owner-step:owner-issue%20acme/app#${String(n)}`),
    },
  ]);
  // The dismissed rows keep their slots until the Inbox opens again.
  expect(await boxOf(list)).toEqual(listBefore);
  await expect(
    panel.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Dismissed 2' }),
  ).toBeVisible();
});

// A failed task beside `overview` at `time`: the top bar and the Inbox's Problems list `entries`, after the setup's check.
const sameProblems = async (page: Page, time: string, watched: unknown, entries: RegExp[]): Promise<void> => {
  await page.clock.install({ time: new Date(time) });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/tasks': () => [200, { tasks: [endedTask('failed', '2026-11-19T05:00:00.000Z')] }],
      'GET /api/overview': () => [200, watched],
    },
    '/inbox?group=problems',
  );
  const all = [...entries, /Setup check failed/];
  await expect(page.getByRole('main').locator('.problem-card')).toHaveText(all);
  // Only the chosen filter is marked.
  await expect(page.getByRole('navigation', { name: 'Groups' }).locator('[aria-current]')).toHaveText(
    `Problems ${String(all.length)}`,
  );
  await expect(page.locator('.way[data-way="problems"]')).toHaveText(new RegExp(`^Problems ${String(all.length)}`));
  await page.keyboard.press('p');
  // One card after the other, each press on the one before.
  await all.reduce(async (before, entry, index) => {
    await before;
    const pane = page.getByRole('complementary', { name: `Problems: ${String(index + 1)} of ${String(all.length)}` });
    await expect(pane.locator('.problem-card')).toHaveText(entry);
    await page.keyboard.press('p');
  }, Promise.resolve());
};

test('the top bar and the Inbox list the same problems: a failed task and a stuck agent', async ({ page }) => {
  // The running job put its last line out at 05:57, 43 minutes before.
  const fresh = { ...overview, health: { ...overview.health, polled: '2026-11-19T06:39:00.000Z' } };
  await sameProblems(page, '2026-11-19T06:40:00.000Z', fresh, [/Task gave up/, /Agent stuck.*silent 43 min/]);
  await accessibleInBoth(page);
});

test('the top bar and the Inbox list the same problems: a stopped watcher and a failed task', async ({ page }) => {
  const stopped = { ...endedOverview, health: { ...endedOverview.health, running: false } };
  await sameProblems(page, '2026-11-19T06:10:00.000Z', stopped, [/Watcher stopped/, /Task gave up/]);
});

test('a stopped watcher stays under Problems while the tasks cannot be read, and the count says unknown', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  const stopped = { ...endedOverview, health: { ...endedOverview.health, running: false } };
  const params = { command: 'cedarloom tasks --json', exitCode: 2, message: 'broken tasks' };
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/tasks': () => [502, { code: 'command.failed', params }],
      'GET /api/overview': () => [200, stopped],
    },
    '/',
  );
  await expect(page.locator('.way[data-way="problems"]')).toHaveText(/^Problems –/);
  await page.keyboard.press('p');
  const pane = page.locator('.side-pane');
  await expect(pane.getByRole('alert')).toContainText('broken tasks');
  await expect(pane.locator('.problem-card')).toHaveCount(1);
});

test('q opens the first question, and p a task that is stuck', async ({ page }) => {
  // The running job put its last line out at 05:57.
  await page.clock.install({ time: new Date('2026-11-19T06:40:00.000Z') });
  const todo = { steps: [plainStep, askedStep], findings: [] };
  await viewWith(page, { ...machine, ...dashboards, 'GET /api/todo': () => [200, todo] }, '/');
  await expect(page.locator('.way[data-way="questions"]')).toHaveText(/^Questions 1/);
  await page.keyboard.press('q');
  const pane = page.locator('.side-pane');
  await expect(pane.getByRole('button', { name: /Start on Monday/ })).toBeVisible();
  // The overdue poll stands first.
  await page.keyboard.press('p');
  await expect(pane).toContainText('Watcher poll overdue');
  await page.keyboard.press('p');
  await expect(pane).toContainText('stuck, silent 43 min');
});

test('the inbox shows the newest four warning and error lines of the log and links to the Logs tab of Health', async ({
  page,
}) => {
  await withLogLines(page, '/inbox?group=logs');
  const section = page.locator('#inbox-logs');
  await expect(section.getByRole('heading')).toHaveText('Latest warnings and errors');
  await expect(section.locator('tbody tr')).toHaveText([
    /^39 minutes ago.*Error.*acme\/notes#7.*\(HTTP 503\)1$/,
    /^44 minutes ago.*Warning.*machine check.*2$/,
    /secret-scanning.*3$/,
    /code-scanning.*3$/,
  ]);
  await section.getByRole('link', { name: 'All log lines' }).click();
  await expect(page).toHaveURL(new URL('/health?tab=logs', target.url).href);
  await expect(page.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
});

// The commit each gate holds, and one its pull request got later.
const HEAD = '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d';
const NEWER = `f1${HEAD.slice(2)}`;

// A run with an open owner gate on pull request `pr` of acme/app.
const gateRun = (pr: number, risk: string | null, openedAt: string) => ({
  runId: `flow-${String(pr)}`,
  repo: 'acme/app',
  tracker: null,
  issue: null,
  pr,
  risk,
  step: null,
  gates: { owner: { kind: 'owner', status: 'open', headSha: HEAD, openedAt } },
});

const askedStep = {
  kind: 'owner-issue',
  target: 'acme/docs#9',
  reason: 'labeled cl:needs-decision: Pick the first day of the week',
  page: 'https://github.com/acme/docs/issues/9',
  question: {
    id: 'IC_kwDOA1b2',
    options: [
      { letter: 'A', label: 'Keep Sunday', recommended: true },
      { letter: 'B', label: 'Start on Monday' },
    ],
  },
};
const plainStep = {
  kind: 'merge',
  target: 'acme/site#12',
  reason: 'green and clean',
  command: ['gh', 'pr', 'merge', '12'],
};

const RUNS = [gateRun(15, 'high', '2026-11-19T03:00:00.000Z'), gateRun(14, 'critical', '2026-11-19T05:00:00.000Z')];
interface Waits {
  path?: string;
  runs?: typeof RUNS;
  refuse?: Parameters<typeof heldStore>[0];
}

// The Inbox with a high and a critical approval, a question and a step, whose answers it takes; what it was sent, and
// the pull requests merged since.
const waiting = async (page: Page, over: Answers = {}, { path = '/inbox', runs = RUNS, refuse }: Waits = {}) => {
  const merged = new Set<number>();
  const store = heldStore(refuse);
  const { sent } = store;
  const isDecided = (pr: number): boolean => sent.some((answer) => answer.kind === 'gate' && answer.pr === pr);
  const isAnswered = (): boolean => sent.some(({ kind }) => kind === 'question');
  const { question: _question, ...answeredStep } = askedStep;
  const pull = PullView.parse(recordedRead('pr.json'));
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/journal': () => [200, { runs: runs.filter(({ pr }) => !isDecided(pr)), findings: [] }],
      'GET /api/todo': () => [200, { steps: [plainStep, isAnswered() ? answeredStep : askedStep], findings: [] }],
      'GET /api/pulls/view': (request) => {
        const number = Number(new URL(request.url()).searchParams.get('ref')?.split('#')[1]);
        const status = merged.has(number) ? 'merged' : 'open';
        return [200, { ...pull, repo: 'acme/app', number, head: HEAD, status, findings: [] }];
      },
      ...store.answers,
      ...over,
    },
    path,
  );
  await expect(page.locator('.inbox-asks tr[data-row]').first()).toBeVisible();
  // Time goes by for the server and the page.
  const pass = async (ms: number): Promise<void> => {
    store.pass(ms);
    await page.clock.runFor(ms);
  };
  const rows = page.locator('.inbox-asks tr[data-row]');
  return { sent, answers: store.answers, end: store.end, pass, merged, rows, card: page.locator('.inbox-card') };
};
const approval = (pr: number) => ({ kind: 'gate', repo: 'acme/app', pr, head: HEAD, decision: 'approve' });

test('the critical approval stands first and alone asks a second time, with its full commit, before it is sent', async ({
  page,
}) => {
  const { sent, pass, rows, card } = await waiting(page);
  await expect(rows).toHaveText([/Critical approval/, /Question/, /Approval/, /Merge ready/]);
  await expect(page.locator('.inbox-asks .listing-group')).toHaveText([
    'Critical approvals',
    'Questions',
    'Approvals',
    'Your steps',
  ]);
  await expect(rows.first()).toContainText('Critical');
  await expect(rows.nth(2)).toContainText('High');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText(HEAD);
  expect(sent).toEqual([]);
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(card.getByRole('button', { name: 'Approve' })).toBeFocused();
  await card.getByRole('button', { name: 'Approve' }).click();
  await card.getByRole('button', { name: 'Yes, merge it' }).click();
  await expect(rows.first()).toContainText('Approved');
  expect(sent).toMatchObject([approval(14)]);
  await rows.nth(2).getByRole('button').click();
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(rows.nth(2)).toContainText('Approved');
  expect(sent).toHaveLength(1);
  await pass(10_000);
  await expect.poll(() => sent).toMatchObject([approval(14), approval(15)]);
});

test('an approval opened by its key stays while a more urgent one arrives, and a failed read counts as unknown', async ({
  page,
}) => {
  let runs = [gateRun(15, 'high', '2026-11-19T03:00:00.000Z')];
  let fails = false;
  let findings: unknown[] = [];
  const params = { command: 'cedarloom runs --json', exitCode: 2, message: 'broken journal' };
  const { sent, pass } = await waiting(page, {
    'GET /api/journal': () => (fails ? [502, { code: 'command.failed', params }] : [200, { runs, findings }]),
  });
  const approvals = page.locator('.way[data-way="approvals"]');
  await expect(approvals).toHaveText(/^Approvals 1, 0\scritical/);
  await page.keyboard.press('n');
  const pane = page.locator('.side-pane');
  await expect(pane.getByRole('heading', { name: 'Approvals: 1 of 1' })).toBeVisible();
  runs = [...runs, gateRun(14, 'critical', '2026-11-19T05:00:00.000Z')];
  await page.clock.runFor(61_000);
  await expect(approvals).toHaveText(/^Approvals 2, 1\scritical/);
  await expect(pane.getByRole('heading', { name: 'Approvals: 2 of 2' })).toBeVisible();
  await pane.getByRole('button', { name: 'Approve' }).click();
  // The answered card gives way to the critical one, which asks a second time.
  await expect(pane.locator('.inbox-card-kind')).toHaveText('Critical approval');
  await pass(10_000);
  expect(sent).toMatchObject([approval(15)]);
  await pane.getByRole('button', { name: 'Approve' }).click();
  await expect(pane).toContainText(HEAD);
  expect(sent).toHaveLength(1);
  // A run the journal could not read may hold an approval, so none is no zero.
  runs = [];
  findings = [{ code: 'journal.unreadable', severity: 'warning', params: { count: 1 } }];
  await page.reload();
  await expect(approvals).toHaveText(/^Approvals –, –\scritical/);
  await page.keyboard.press('n');
  await expect(pane).toContainText('cannot be read, so this view leaves it out');
  fails = true;
  await page.reload();
  await expect(approvals).toHaveText(/^Approvals –, –\scritical/);
});

test('an approval of no known risk asks like a critical one, and a refusal shows its reason on the card', async ({
  page,
}) => {
  const reason = 'acme/app#16: its gate is on an older head';
  const runs = [gateRun(16, null, '2026-11-19T05:00:00.000Z')];
  const { rows, card } = await waiting(page, {}, { runs, refuse: () => reason });
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText(HEAD);
  await card.getByRole('button', { name: 'Yes, merge it' }).click();
  await expect(card.getByRole('alert')).toContainText(reason);
  await expect(rows.first()).not.toContainText('Approved');
  await accessible(page);
});

test('an approval shows its proof and leaves out each line without data and the checks of another commit', async ({
  page,
}) => {
  const span = { start: '2026-11-19T04:00:00.000Z', end: '2026-11-19T04:10:00.000Z' };
  let pull = PullView.parse({
    ...PullView.parse(recordedRead('pr.json')),
    head: HEAD,
    status: 'open',
    reviews: [{ ...span, findings: { blocking: 0, important: 1, minor: 2 } }],
    task: { issue: 1, tracker: null, title: null, outcome: null, risk: 'medium', score: null, cost_usd: 2.31 },
  });
  const { card } = await waiting(page, { 'GET /api/pulls/view': () => [200, { ...pull, findings: [] }] });
  const facts = card.locator('dt');
  await expect(facts).toHaveText(['Risk', 'Commit', 'Checks', 'Review', 'Cost so far']);
  await expect(card).toContainText('$2.31');
  pull = { ...pull, head: NEWER, reviews: [], task: null };
  await page.reload();
  await expect(card.getByRole('note')).toContainText(NEWER.slice(0, 7));
  await expect(facts).toHaveText(['Risk', 'Commit']);
});

test('an approved change says Approved until its pull request is merged, moves nothing and offers no way back', async ({
  page,
}) => {
  const { merged, rows, card } = await waiting(page);
  await expect(card.locator('dt')).toContainText(['Commit', 'Checks']);
  await unmoved(page, () => card.getByRole('button', { name: 'Approve' }).click());
  await unmoved(page, async () => {
    await card.getByRole('button', { name: 'Yes, merge it' }).click();
    await expect(rows.first()).toContainText('Approved');
  });
  await expect(rows.first()).not.toContainText('Merged');
  merged.add(14);
  await page.clock.runFor(61_000);
  await expect(rows.first()).toContainText('Merged');
  await expect(page.getByRole('main').getByRole('button', { name: /revert/i })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
});

test('the card after an answer takes no press for half a second', async ({ page }) => {
  const { sent, pass, rows, card } = await waiting(page);
  await page.clock.pauseAt(new Date('2026-11-19T06:11:00.000Z'));
  await card.getByRole('button', { name: 'Approve' }).click();
  await page.clock.runFor(500);
  await card.getByRole('button', { name: 'Yes, merge it' }).click();
  await expect(card.getByRole('heading')).toBeFocused();
  const options = card.getByRole('group', { name: 'Answer options for acme/docs#9' });
  const monday = options.getByRole('button', { name: 'B: Start on Monday' });
  await page.clock.runFor(400);
  await expect(monday).toBeDisabled();
  await page.clock.runFor(100);
  await expect(monday).toBeEnabled();
  await monday.click();
  await expect(rows.nth(1)).toHaveText(/Question.*Answered/);
  // The page draws what the server holds only while its clock runs.
  await page.clock.resume();
  await expect(outbox(page)).toHaveText(/^1 goes out in/);
  const again = page.waitForResponse(/\/api\/todo$/);
  await pass(10_000);
  await again;
  await page.clock.runFor(100);
  // The step without its question keeps the row it was answered in, so nothing in it moves.
  await expect(rows.nth(1)).toHaveText(/Question.*Answered/);
  expect(sent.at(-1)).toMatchObject({ target: 'acme/docs#9', letter: 'B', question: 'IC_kwDOA1b2' });
});

test('a question shows why its answer was refused and takes one to the newer question', async ({ page }) => {
  const newer = { id: 'IC_kwDOA1c3', options: [{ letter: 'A', label: 'Start on Monday' }] };
  let step: object = askedStep;
  const { pass, card } = await waiting(
    page,
    { 'GET /api/todo': () => [200, { steps: [step], findings: [] }] },
    {
      path: '/inbox?group=questions',
      refuse: () => {
        step = { ...askedStep, question: newer };
        return 'a newer question exists';
      },
    },
  );
  await card.getByRole('button', { name: 'A: Keep Sunday (recommended)' }).click();
  await expect(card.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await pass(10_000);
  await expect(card.getByRole('alert')).toContainText('a newer question exists');
  await expect(card.getByRole('button', { name: 'A: Start on Monday' })).toBeEnabled();
  await accessible(page);
});

test('the steps of local files show first and keep their places when their questions arrive', async ({ page }) => {
  const github = Promise.withResolvers<void>();
  const { question: _question, ...local } = askedStep;
  const all = [{ ...plainStep, target: 'acme/site#13' }, askedStep, plainStep];
  const { rows, card } = await waiting(page, {
    'GET /api/journal': () => [200, { runs: [], findings: [] }],
    'GET /api/todo': async () => github.promise.then(() => [200, { steps: all, findings: [] }, { age: '0' }]),
    'GET /api/todo/rows': () => [200, { steps: [plainStep, local], findings: [] }],
  });
  await expect(rows).toHaveCount(2);
  const before = await placesOf(rows);
  github.resolve();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText('acme/site#13');
  expect((await placesOf(rows)).slice(0, 2)).toEqual(before);
  await rows.filter({ hasText: 'acme/docs#9' }).getByRole('button').click();
  await expect(card.getByRole('button', { name: 'B: Start on Monday' })).toBeVisible();
});

test('the inbox fits every width in English and German, its card in a sheet on a narrow window', async ({ page }) => {
  const { sent, rows } = await waiting(page);
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await rows.first().getByRole('button').focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Critical approval' });
  await sheet.getByRole('button', { name: 'Approve' }).focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toContainText(HEAD);
  await fits(page);
  // axe measures every target, so none may lie under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  const confirm = sheet.getByRole('button', { name: 'Yes, merge it' });
  await expect(confirm).toBeEnabled();
  await confirm.focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(rows.first()).toContainText('Approved');
  await expect(rows.first().getByRole('button')).toBeFocused();
  expect(sent).toHaveLength(1);
});

// The words at the end of the status line, which open what is not sent yet.
const outbox = (page: Page): Locator => page.locator('.status-line .sent');

// At every width the page fits and what the status line says is cut nowhere.
const wordsFit = async (page: Page): Promise<void> => {
  for (const width of [320, 390, 768, 1280, 1440]) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the widths in turn
    await page.setViewportSize({ width, height: 900 });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await fits(page);
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await outbox(page).evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
  }
};

test('an answer counts down in the status line, which moves nothing, and z takes the last one back', async ({
  page,
}) => {
  const { sent, pass, rows, card } = await waiting(page);
  await rows.nth(2).getByRole('button').click();
  const line = page.locator('.status-line');
  const places = () =>
    Promise.all([line.getByRole('button', { name: /^Undo/ }), page.locator('.keys-open'), outbox(page)].map(boxOf));
  const before = await places();
  await unmoved(page, async () => {
    await card.getByRole('button', { name: 'Approve' }).click();
    await expect(outbox(page)).toHaveText(/^1 goes out in (?:10|9|8) s$/);
    await pass(4000);
    await expect(outbox(page)).toHaveText(/^1 goes out in [1-6] s$/);
  });
  expect(await places()).toEqual(before);
  await expect(rows.nth(2)).toContainText('Approved');
  await page.keyboard.press('z');
  await expect(outbox(page)).toHaveText('Everything is sent');
  await expect(rows.nth(2)).not.toContainText('Approved');
  await pass(20_000);
  expect(sent).toEqual([]);
});

test('an answer on its way counts in the status line and leaves the focus on its card', async ({ page }) => {
  const taken = Promise.withResolvers<void>();
  const store = heldStore();
  const { rows, card } = await waiting(page, {
    ...store.answers,
    'POST /api/held': async (request) => {
      await taken.promise;
      return store.answers['POST /api/held']?.(request) ?? [500, {}];
    },
  });
  await rows.nth(2).getByRole('button').click();
  await card.getByRole('button', { name: 'Approve' }).press('Enter');
  await expect(outbox(page)).toHaveText('1 change is being sent');
  await expect(card.getByRole('heading')).toBeFocused();
  taken.resolve();
  await expect(outbox(page)).toHaveText(/^1 goes out in \d+ s$/);
});

test('on a phone Back closes the card of an entry and leaves the inbox open, as its close button does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { rows } = await waiting(page);
  const row = rows.first().getByRole('button');
  const sheet = page.getByRole('dialog', { name: 'Critical approval' });
  const entry = (): Promise<unknown> => page.evaluate(() => Object(window.history.state).panes);
  await row.click();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(row).toBeFocused();
  await row.click();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(entry).toBeUndefined();
});

test('an answer the server did not send before it ended waits again', async ({ page }) => {
  const { sent, end, rows, card } = await waiting(page);
  await rows.nth(2).getByRole('button').click();
  await card.getByRole('button', { name: 'Reject' }).click();
  await expect(rows.nth(2)).toContainText('Rejected');
  end();
  await page.clock.runFor(11_000);
  await expect(rows.nth(2)).not.toContainText('Rejected');
  await rows.nth(2).getByRole('button').click();
  await expect(card.getByRole('button', { name: 'Reject' })).toBeEnabled();
  expect(sent).toEqual([]);
});

test('an approval a newer commit overtook does not count, and the approval of the new commit says so', async ({
  page,
}) => {
  const [high] = RUNS;
  if (high === undefined) throw new Error('no run');
  let run = high;
  const { sent, pass, rows, card } = await waiting(
    page,
    { 'GET /api/journal': () => [200, { runs: [run], findings: [] }] },
    {
      path: '/inbox?group=approvals',
      refuse: () => {
        const { owner } = high.gates;
        run = { ...high, gates: { owner: { ...owner, headSha: NEWER, openedAt: '2026-11-19T06:10:05.000Z' } } };
        return 'its gate is on an older head';
      },
    },
  );
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(outbox(page)).toHaveText(/^1 goes out in/);
  await pass(10_000);
  await expect(rows).toHaveCount(2);
  await rows.nth(1).getByRole('button').click();
  await expect(card).toContainText('A new commit came before your approval was used');
  await expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled();
  expect(sent).toEqual([]);
});

test('approvals of low and medium risk are given in a group, which one Undo takes back; high and critical ones have no box', async ({
  page,
}) => {
  const runs = [
    ...RUNS,
    gateRun(21, 'low', '2026-11-19T01:00:00.000Z'),
    gateRun(22, 'medium', '2026-11-19T02:00:00.000Z'),
    gateRun(23, null, '2026-11-19T02:30:00.000Z'),
  ];
  const { sent, pass, rows } = await waiting(page, {}, { path: '/inbox?group=approvals', runs });
  await expect(rows).toHaveCount(5);
  const boxes = page.locator('.inbox-asks').getByRole('checkbox');
  await expect(boxes).toHaveCount(2);
  await expect(rows.filter({ hasText: /Low|Medium/ }).getByRole('checkbox')).toHaveCount(2);
  const approve = page.getByRole('main').getByRole('button', { name: /^Approve selected/ });
  await expect(approve).toBeDisabled();
  const give = async (): Promise<void> => {
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await expect(approve).toHaveText('Approve selected (2)');
    await approve.focus();
    await page.keyboard.press('Enter');
    await expect(outbox(page)).toHaveText(/^2 go out in \d+ s$/);
  };
  await give();
  await page.keyboard.press('z');
  await expect(outbox(page)).toHaveText('Everything is sent');
  await give();
  await pass(10_000);
  await expect.poll(() => sent).toMatchObject([approval(21), approval(22)]);
});

test('"Not sent yet" lists what is held and takes it back by keyboard, and fits every width in both languages', async ({
  page,
}) => {
  const { sent, pass, rows, card } = await waiting(page);
  await rows.nth(2).getByRole('button').click();
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(rows.nth(2)).toContainText('Approved');
  await fitsEverywhere(page);
  await wordsFit(page);
  await outbox(page).focus();
  await page.keyboard.press('Enter');
  const pane = page.getByRole('complementary', { name: 'Not sent yet' });
  await expect(pane.getByRole('listitem')).toHaveCount(1);
  await accessibleInBoth(page);
  await paneFits(page, pane);
  await pane.getByRole('button', { name: /^Undo: / }).focus();
  await page.keyboard.press('Enter');
  await expect(pane.getByRole('listitem')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(outbox(page)).toBeFocused();
  await pass(20_000);
  expect(sent).toEqual([]);
});

// The connection to the app: `lose` breaks it, which the page sees at its next read, and `back` brings it back.
const cut = (route: Route) => route.abort();
const connection = (page: Page) => {
  const note = page.getByRole('main').getByRole('alert').filter({ hasText: 'No connection since' });
  return {
    note,
    lose: async (): Promise<void> => {
      await page.route('**/api/**', cut);
      await polled(page);
      await expect(note).toBeVisible();
    },
    back: async (): Promise<void> => {
      await page.unroute('**/api/**', cut);
      await page.clock.runFor(6000);
      await expect(note).toHaveCount(0);
    },
  };
};
const notSent = (page: Page): Locator => page.getByRole('complementary', { name: 'Not sent yet' });

test('answers given without a connection stay in the browser over a reload and go out once when it is back', async ({
  page,
}) => {
  const { sent, pass, rows, card } = await waiting(page);
  const { lose, back } = connection(page);
  await lose();
  await rows.nth(2).getByRole('button').click();
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(rows.nth(2)).toContainText('Approved');
  await rows.nth(1).getByRole('button').click();
  await card.getByRole('button', { name: 'B: Start on Monday' }).click();
  await expect(outbox(page)).toHaveText('2 not sent, kept here');
  await pass(60_000);
  expect(sent).toEqual([]);
  await page.reload();
  await expect(outbox(page)).toHaveText('2 not sent, kept here');
  await outbox(page).click();
  await expect(notSent(page).getByRole('listitem')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await back();
  // The page had no session to send them with, so it opens anew.
  await page.reload();
  await expect(outbox(page)).toHaveText(/^2 go out in \d+ s$/);
  await pass(10_000);
  await expect.poll(() => sent).toHaveLength(2);
  expect(sent).toMatchObject([approval(15), { target: 'acme/docs#9', letter: 'B', question: 'IC_kwDOA1b2' }]);
  await pass(60_000);
  await expect(outbox(page)).toHaveText('Everything is sent');
  expect(sent).toHaveLength(2);
});

test('an answer whose request reached the app but not its reply goes out once', async ({ page }) => {
  const { sent, answers, pass, rows, card } = await waiting(page);
  const { back } = connection(page);
  await rows.nth(2).getByRole('button').click();
  await page.route('**/api/**', cut);
  await page.route('**/api/held', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') await answers['POST /api/held']?.(request);
    return route.abort();
  });
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(outbox(page)).toHaveText('1 not sent, kept here');
  await pass(10_000);
  expect(sent).toMatchObject([approval(15)]);
  await page.unroute('**/api/held');
  await back();
  await expect(outbox(page)).toHaveText('Everything is sent');
  await pass(60_000);
  expect(sent).toHaveLength(1);
});

test('without a connection a critical change cannot be approved, and each kept answer can be taken back', async ({
  page,
}) => {
  const { sent, pass, rows, card } = await waiting(page);
  const { lose, back } = connection(page);
  await expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled();
  await unmoved(page, lose);
  await expect(card).toContainText('Critical approval, needs the connection');
  await expect(card.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await rows.nth(2).getByRole('button').click();
  await unmoved(page, async () => {
    await card.getByRole('button', { name: 'Approve' }).click();
    await expect(outbox(page)).toHaveText('1 not sent, kept here');
  });
  await page.keyboard.press('z');
  await expect(rows.nth(2)).not.toContainText('Approved');
  await rows.nth(2).getByRole('button').click();
  await card.getByRole('button', { name: 'Reject' }).click();
  await outbox(page).focus();
  await page.keyboard.press('Enter');
  await notSent(page)
    .getByRole('button', { name: /^Undo: / })
    .focus();
  await page.keyboard.press('Enter');
  await expect(notSent(page).getByRole('listitem')).toHaveCount(0);
  await back();
  await pass(20_000);
  expect(sent).toEqual([]);
});

test('a kept approval is not used for a new commit, nor an answer to a question that was closed, and both say so', async ({
  page,
}) => {
  const [high] = RUNS;
  if (high === undefined) throw new Error('no run');
  let runs = [high];
  let steps: object[] = [askedStep];
  const { sent, pass, rows, card } = await waiting(page, {
    'GET /api/journal': () => [200, { runs, findings: [] }],
    'GET /api/todo': () => [200, { steps, findings: [] }],
  });
  const { lose, back } = connection(page);
  await lose();
  await rows.filter({ hasText: 'acme/app#15' }).getByRole('button').click();
  await card.getByRole('button', { name: 'Approve' }).click();
  await rows.filter({ hasText: 'acme/docs#9' }).getByRole('button').click();
  await card.getByRole('button', { name: 'A: Keep Sunday (recommended)' }).click();
  await expect(outbox(page)).toHaveText('2 not sent, kept here');
  const { owner } = high.gates;
  runs = [{ ...high, gates: { owner: { ...owner, headSha: NEWER, openedAt: '2026-11-19T06:12:00.000Z' } } }];
  steps = [];
  await back();
  await expect(outbox(page)).toHaveText('2 were not taken');
  await outbox(page).click();
  const ones = notSent(page).getByRole('listitem');
  await expect(ones).toContainText(['Look again', 'Not used']);
  await expect(ones.nth(1)).toContainText('answered or closed before your answer was sent');
  await accessibleInBoth(page);
  await paneFits(page, notSent(page));
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(3);
  await rows.last().getByRole('button').click();
  await expect(card).toContainText('A new commit came before your approval was used');
  await expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled();
  await pass(60_000);
  expect(sent).toEqual([]);
});

for (const language of ['en', 'de']) {
  test(`a page without a connection fits every width with what it keeps, by keyboard and in both themes, in ${language}`, async ({
    page,
  }) => {
    await page.addInitScript((preferred) => {
      Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [preferred] });
    }, language);
    const { rows, card } = await waiting(page);
    await page.route('**/api/**', cut);
    await polled(page);
    await expect(page.locator('.page-offline')).toBeVisible();
    await rows.nth(2).getByRole('button').focus();
    await page.keyboard.press('Enter');
    await card.getByRole('button', { name: /^(?:Reject|Ablehnen)$/ }).focus();
    await page.keyboard.press('Enter');
    await expect(outbox(page)).toHaveText(/^1 (?:not sent, kept here|nicht gesendet, hier behalten)$/);
    await accessibleInBoth(page);
    await wordsFit(page);
    await outbox(page).focus();
    await page.keyboard.press('Enter');
    const pane = page.locator('.side-pane');
    await expect(pane.getByRole('listitem')).toHaveCount(1);
    await accessibleInBoth(page);
    await paneFits(page, pane);
  });
}

test('an approval that would be refused for a missing sandbox says so on its card before the click', async ({
  page,
}) => {
  const gateRefusal = 'worker acme-1 ran without a sandbox';
  const runs = [{ ...gateRun(14, 'critical', '2026-11-19T05:00:00.000Z'), gateRefusal }];
  const { sent, card } = await waiting(page, { 'GET /api/journal': () => [200, { runs, findings: [] }] });
  await expect(card.getByRole('note').filter({ hasText: gateRefusal })).toBeVisible();
  expect(sent).toEqual([]);
  await accessible(page);
});
