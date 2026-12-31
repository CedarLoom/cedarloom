import { CostedTasks, RunShow, TaskRecords } from '@cedarloom/core';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { nothingSetUp } from './nothing-set-up.ts';
import {
  target,
  accessible,
  viewLink,
  type Answers,
  type Reply,
  viewWith,
  machine,
  overview,
  dashboards,
  accessibleInBoth,
  tasks,
  tasksView,
  held,
  boxOf,
  recordedRead,
  postsOf,
  fits,
  fitsEverywhere,
} from './fixtures.ts';
import { unmoved } from './unmoved.ts';
import { linked } from './page-fixtures.ts';
import { fitsNarrow, triedPosts, triedPull } from './tried-pull.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// A ready issue the start order holds behind an open blocker: its record holds only its queued time.
const queuedTask = {
  ...TaskRecords.parse(tasks)[0],
  issue: 15,
  pr: null,
  outcome: null,
  start: '2026-11-19T05:00:00.000Z',
  end: null,
  phases: {
    queued: { start: '2026-11-19T05:00:00.000Z', end: null },
    claimed: null,
    build: null,
    push: null,
    ci: [],
    review: [],
    fix: [],
    owner: [],
    merge: null,
  },
  jobs: [],
  score: null,
};

// Copies of the first fixture task, each an issue of its own that started a minute after the one before.
const manyTasks = (count: number): unknown[] => {
  const first: unknown = Array.isArray(tasks) ? tasks[0] : null;
  if (typeof first !== 'object' || first === null) throw new Error('the fixture holds no task');
  return Array.from({ length: count }, (_, index) => ({
    ...first,
    issue: 100 + index,
    start: new Date(Date.parse('2026-11-23T08:00:00.000Z') + index * 60_000).toISOString(),
  }));
};
const merges = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    repo: 'acme/site',
    number: 100 + index,
    title: `Change ${String(index)}`,
    url: `https://github.com/acme/site/pull/${String(100 + index)}`,
    mergedAt: '2026-11-19T04:00:00Z',
  }));
const blocked = Array.from({ length: 11 }, (_, index) => ({
  number: 300 + index,
  title: `Blocked ${String(index)}`,
  priority: null,
  size: null,
  blockers: ['#12'],
  blocks: 0,
  blocking: [],
  labels: null,
  assignees: null,
  hold: null,
  risk: null,
  goal: null,
  done: null,
}));
// An overview with 12 merged pull requests, 11 held starts and 11 blocked issues.
const longOverview = {
  ...overview,
  merged: merges(12),
  held,
  ready: [{ repo: 'acme/app', read: '2026-11-19T05:58:00.000Z', issues: blocked }],
};

// The page of a merged task with a follow-up, whose second worker cost `followUp`.
const costView = async (page: Page, followUp: number | null) => {
  const [, merged] = CostedTasks.parse(tasks);
  if (merged === undefined) throw new Error('the fixture holds no second task');
  const jobs = merged.jobs.map((job, index) =>
    index === 0 ? job : { ...job, tokens: job.tokens?.map((row) => ({ ...row, cost_usd: followUp })) ?? null },
  );
  await viewWith(
    page,
    { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: [{ ...merged, jobs }] }] },
    `/tasks/${encodeURIComponent(`${merged.repo} ${String(merged.issue)} ${String(merged.pr)} ${merged.start}`)}`,
  );
  return page.getByRole('main');
};

for (const [name, followUp, total, job] of [
  ['known prices', 0.5, '$1.00', '$0.50'],
  ['an unknown price', null, '$0.50 and an unknown part', 'unknown'],
] as const) {
  test(`a task page shows the cost of the task, its jobs and steps with ${name}`, async ({ page }) => {
    const main = await costView(page, followUp);
    await main.getByRole('tab', { name: 'Scores' }).click();
    await expect(main.getByText(`Cost (estimate): ${total}.`)).toBeVisible();
    await main.getByRole('tab', { name: 'Metadata' }).click();
    const tables = main.getByRole('tabpanel').getByRole('table');
    const [jobs, steps] = [tables.first(), tables.last()];
    await expect(jobs.locator('tbody tr td:last-child')).toHaveText(['$0.50', job]);
    await expect(steps.locator('tbody tr td:last-child')).toHaveText(['$0.50', job]);
  });
}

test('the Tasks view sorts and filters the tasks and shows weekly trends', async ({ page }) => {
  const panel = await tasksView(page);
  const trends = panel.getByRole('table').last();
  await expect(trends.locator('tbody tr')).toHaveText([
    'Nov 23, 202698100%2M',
    'Nov 30, 2026450%3.9M',
    'Dec 7, 202699100%1M',
  ]);
  await accessibleInBoth(page);
  // The list of tasks.
  const listed = panel.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'State' }) });
  await panel.getByLabel('Sort').selectOption({ label: 'Lowest score first' });
  await expect(listed.getByRole('button').first()).toHaveText('Update the runner image');
  await panel.getByText('Working 1', { exact: true }).click();
  await expect(listed.getByRole('button')).toHaveText(['Show the size of each file']);
  await panel.getByText('All 5', { exact: true }).click();
  await panel.getByRole('button', { name: 'More filters' }).click();
  await page.getByLabel('Model').selectOption('gpt-6');
  await expect(listed.getByRole('button')).toHaveText(['Export hangs on an empty page', 'Your score', '']);
});

for (const width of [1280, 390]) {
  test(`the task filters combine, stay in the address, clear at once and move nothing at ${String(width)} px`, async ({
    page,
  }) => {
    const panel = await tasksView(page);
    const listed = panel.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'State' }) });
    const names = listed.locator('td[data-label="Task"]').getByRole('button');
    await page.setViewportSize({ width, height: 844 });
    await expect(names).toHaveCount(5);
    // The filters down to the count above the list, each from the first filter, as a click may scroll the page.
    const places = async () => {
      const parts = [panel.getByLabel('Search'), panel.getByLabel('Period'), panel.getByText(/of 5 tasks$/)];
      const boxes = await Promise.all(parts.map(async (part) => boxOf(part)));
      return boxes.map(({ x, y, width: wide, height }) => [x, y - (boxes[0]?.y ?? 0), wide, height].map(Math.round));
    };
    const before = await places();
    await unmoved(
      page,
      async () => {
        await panel.getByText('Merged 3', { exact: true }).click();
        await expect(names).toHaveText([
          'Sort the list by date',
          'Export hangs on an empty page',
          'Name the files after their title',
        ]);
      },
      // The bar of the ticked rows, the numbers and the trends follow the list.
      'tbody, .listing-bar, :has(> [aria-label="Key numbers"]), :has(> [aria-label="Key numbers"]) ~ *',
    );
    await panel.getByRole('button', { name: 'More filters' }).click();
    await page.getByLabel('Problem').selectOption({ label: 'First checks red (1)' });
    await expect(names).toHaveText(['Export hangs on an empty page']);
    expect(await places()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\?status=merged&problem=first-checks-red$/);
    await page.reload();
    await expect(panel.getByText('1 of 5 tasks')).toBeVisible();
    await panel.getByLabel('Search').fill('nothing has this');
    await expect(names).toHaveCount(0);
    expect(await places()).toEqual(before);
    await panel.getByRole('button', { name: 'Clear filters' }).click();
    await expect(names).toHaveCount(5);
    await expect(page).toHaveURL(/\/tasks$/);
    expect(await places()).toEqual(before);
    await panel.getByRole('button', { name: 'More filters' }).click();
    await accessibleInBoth(page);
  });
}

test('a queued task shows its board card: title, state, blockers, place in the start order and why it has no timeline', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-19T06:10:00.000Z'));
  await viewWith(
    page,
    { ...machine, ...dashboards, 'GET /api/tasks': () => [200, { tasks: [queuedTask] }] },
    `/tasks/${encodeURIComponent('acme/app 15 null 2026-11-19T05:00:00.000Z')}`,
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('heading', { name: 'Name the files' })).toBeVisible();
  await expect(panel).toContainText('acme/app#15');
  await expect(panel).toContainText('Blocked');
  await expect(panel).toContainText('Size M');
  await expect(panel).toContainText('Place 1 in the start order');
  await expect(panel.getByRole('link', { name: '#12', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/issues/12',
  );
  await expect(panel.getByRole('link', { name: 'Start order' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Hold the start of acme/app#15' })).toBeVisible();
  await expect(panel).toContainText('Assigned to ada');
  await expect(panel).toContainText('area:files');
  await expect(panel).toContainText('Medium');
  await expect(panel).toContainText('Goal: Each exported file is named after its content.');
  await expect(panel.getByRole('list', { name: 'Done when' }).getByRole('listitem')).toHaveText([
    'The export names each file after its title.',
    'A name clash adds a number.',
  ]);
  await expect(panel.getByRole('tabpanel')).toHaveText('No run yet: blocked by #12.');
  await accessibleInBoth(page);
});

// A step of a review loop's round that ended well, named as its worker in the recorded task, which has none for `fix`.
const loopStep = (name: string, round: number, startedAt: string, endedAt: string) => ({
  step: name,
  status: 'ok',
  kind: 'skill',
  round,
  startedAt,
  endedAt,
});

test('the runs of a task show each round of a review loop with its findings and tokens, and why the loop ended', async ({
  page,
}) => {
  const { state } = RunShow.parse(recordedRead('run-show.json'));
  const verdict = (recordedAt: string, taken: number, raised: number) => ({
    ...state.verdicts[0],
    step: 'review',
    reviewer: 'review-loop',
    verdict: 'fail',
    recordedAt,
    findings: { blocking: 0, important: taken, minor: 0 },
    raised: { blocking: 0, important: raised, minor: 0 },
  });
  const run = {
    ...state,
    outcome: 'escalated',
    reason: 'finding r1-1 (src/stations.ts:40) is still there after its fix in round 1',
    startedAt: '2026-11-30T09:00:00.000Z',
    endedAt: '2026-12-01T08:00:00.000Z',
    steps: [
      loopStep('build', 1, '2026-11-30T09:01:00.000Z', '2026-11-30T10:00:00.000Z'),
      loopStep('fix', 1, '2026-11-30T10:00:00.000Z', '2026-11-30T11:01:00.000Z'),
      loopStep('follow-up', 2, '2026-12-01T07:29:00.000Z', '2026-12-01T07:59:00.000Z'),
    ],
    verdicts: [verdict('2026-11-30T09:59:00.000Z', 2, 3), verdict('2026-12-01T07:58:00.000Z', 1, 1)],
  };
  const panel = await tasksView(page, {
    'GET /api/task-runs': () => [200, { runs: [RunShow.parse({ state: run }).state], findings: [] }],
  });
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await panel.getByRole('tab', { name: 'Runs' }).click();
  await expect(panel.getByText('is still there after its fix in round 1')).toBeVisible();
  const rounds = panel
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: 'Round', exact: true }) });
  // The worker of the first fix is not listed yet, so its round gives no sum of the other alone.
  await expect(rounds.getByRole('row').nth(1)).toContainText(/^1.*2 h2 of 3 taken–none$/);
  await expect(rounds.getByRole('row').nth(2)).toContainText(/^2.*30 min1 of 1 taken1M$/);
  await accessibleInBoth(page);
  // A column head out of sight is 1 px wide: at 768 px the runs stand as tables.
  await page.setViewportSize({ width: 768, height: 900 });
  expect((await boxOf(rounds.getByRole('columnheader', { name: 'Round', exact: true }))).width).toBeGreaterThan(20);
});

test("the owner's score of a task is kept in two taps from its row, then its reasons and note", async ({ page }) => {
  // Tall enough that nothing scrolls: scrolled to the row, a heading of the list lies half under the bar that stays on top.
  await page.setViewportSize({ width: 1280, height: 2000 });
  const sent: unknown[] = [];
  const panel = await tasksView(page, {
    'GET /api/scores': () => [200, recordedRead('scores.json')],
    'POST /api/score/mine': (request) => {
      sent.push(request.postDataJSON());
      return [200, { output: 'kept' }];
    },
  });
  const row = (name: RegExp) => panel.getByRole('row', { name });
  await row(/acme\/site#7/)
    .getByRole('button', { name: 'Your score' })
    .click();
  const form = page.getByRole('dialog', { name: 'Your score' });
  await form.getByRole('button', { name: 'Bad' }).click();
  await expect(form.getByRole('button', { name: 'Bad' })).toHaveAttribute('aria-pressed', 'true');
  await form.getByRole('checkbox', { name: 'Too much code' }).check();
  await form.getByRole('textbox', { name: 'Note (optional)' }).fill('Two helpers nobody calls.');
  await accessibleInBoth(page);
  await form.getByRole('button', { name: 'Save reasons and note' }).click();
  await expect(form.getByRole('status')).toHaveText('Saved');
  const task = { task: 'acme/site#7', verdict: 'bad' };
  await expect
    .poll(() => sent)
    .toEqual([
      { ...task, reasons: [], note: '' },
      { ...task, reasons: ['too-much-code'], note: 'Two helpers nobody calls.' },
    ]);
  // The recorded score of another task shows on its row.
  await page.keyboard.press('Escape');
  await expect(row(/acme\/app#12/).getByRole('button', { name: 'Your score: Usable' })).toBeVisible();
});

// The tab of a task is in the address and holds after a reload.
const expectTabKept = async (page: Page, panel: Locator): Promise<void> => {
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await panel.getByRole('tab', { name: 'Metadata' }).click();
  await expect(page).toHaveURL(/tab=metadata/);
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'Metadata' })).toHaveAttribute('aria-selected', 'true');
};

test('a task opens on its timeline, with tabs of its scores, artifacts and metadata', async ({ page }) => {
  const panel = await tasksView(page, {
    ...linked,
    'GET /api/task-runs': () => [200, { runs: [RunShow.parse(recordedRead('run-show.json')).state], findings: [] }],
  });
  await panel.getByRole('button', { name: 'More filters' }).click();
  await page.getByLabel('Model').selectOption('gpt-6');
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await expect(page).toHaveURL(/\/tasks\/acme%2Fsite%207%209%20.*\?model=gpt-6$/);
  await expect(panel.getByRole('tabpanel').getByRole('row')).toHaveText([
    'PhaseTimeTimeline',
    'Build1.5 h',
    'Review1.1 h',
    'Follow-up and conflict fixes1.5 h',
    'CI45 min',
    'Waiting for you5 h',
    'Merge6.8 h',
    'Waiting20 hIdle for 20 h',
  ]);
  await accessibleInBoth(page);
  await panel.getByRole('tab', { name: 'Runs' }).click();
  await expect(panel.getByRole('row', { name: /src\/stations\.ts:40/ }).first()).toContainText('Blocking');
  await expect(panel.getByRole('row', { name: /src\/readings\.ts:7/ }).first()).toContainText('Rejected');
  await panel.getByRole('tab', { name: 'Artifacts' }).click();
  await expect(panel.getByRole('link', { name: 'Ticket acme/site#7' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/7',
  );
  await expect(panel.getByRole('link', { name: 'Pull request acme/site#9' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/pull/9',
  );
  await panel.getByRole('tab', { name: 'Scores' }).click();
  await expect(panel.getByRole('row', { name: /^Waiting for you/ })).toContainText('16%');
  await expect(panel.getByRole('row', { name: /^Follow-up and conflict fixes/ })).toContainText('1M');
  await panel.getByRole('tab', { name: 'Metadata' }).click();
  const jobRows = panel.getByRole('tabpanel').getByRole('table').first().locator('tbody tr');
  await expect(jobRows).toHaveText(['buildcodexgpt-6–none2.9M$0.50', 'follow-upcodexgpt-6–none1M$0.50']);
  await accessible(page);
  await panel.getByRole('button', { name: 'All tasks' }).click();
  await expect(panel.getByRole('button', { name: 'Export hangs on an empty page' })).toBeFocused();
  // The browser's Back returns to the list with its filter as well.
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await page.goBack();
  await expect(panel.getByRole('button', { name: 'More filters (1)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export hangs on an empty page' })).toBeFocused();
  await expectTabKept(page, panel);
});

const minuteAt = (minute: number): string => `2026-11-19T05:${String(minute).padStart(2, '0')}:00.000Z`;

test("a task's timeline lists its events by step, filters them by kind and folds a long group", async ({ page }) => {
  const refusals = Array.from({ length: 9 }, (_, index) => ({
    at: minuteAt(index + 1),
    kind: 'refusal',
    step: null,
    by: 'claude',
    detail: `gh-merge: gh pr merge ${String(index)}`,
  }));
  const events = [
    { at: minuteAt(0), kind: 'step', step: 'build', by: 'claude opus', detail: 'ok', cost_usd: 2 },
    ...refusals,
    { at: minuteAt(20), kind: 'ci', step: null, by: 'CI', detail: 'green' },
  ];
  const panel = await tasksView(page, {
    ...linked,
    'GET /api/task-events': () => [200, { goneBefore: null, goneFrom: '2027-02-17T06:00:00.000Z', unread: 0, events }],
  });
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  const group = panel.getByRole('group', { name: 'build' });
  await expect(panel.getByText(/^Some details may be deleted from/)).toBeVisible();
  await expect(group.getByRole('listitem')).toHaveCount(8);
  await fitsEverywhere(page);
  await page.setViewportSize({ width: 900, height: 900 });
  expect(await lowTargets(group, 40)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await group.getByRole('button', { name: /more/i }).click();
  await expect(group.getByRole('listitem')).toHaveCount(11);
  await panel.getByRole('radiogroup', { name: 'Events by kind' }).getByText('CI result').click();
  await expect(group.getByRole('listitem')).toHaveText([/CI resultgreenCI$/]);
  await accessibleInBoth(page);
});

// A PNG of one pixel.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// The page fetches the image with the session's key and shows it from memory, which the CSP has to allow.
test('an image artifact of a task shows in its dialog', async ({ page }) => {
  const { state } = RunShow.parse(recordedRead('run-show.json'));
  const artifacts = [{ id: 'art-1', name: 'shot.png', kind: 'result', bytes: PIXEL.length, step: 'build' }];
  const panel = await tasksView(page, {
    ...linked,
    'GET /api/task-runs': () => [200, { runs: [{ ...state, artifacts }], findings: [] }],
  });
  await page.route('**/api/artifact?*', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL }));
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await panel.getByRole('tab', { name: 'Artifacts' }).click();
  await panel
    .getByRole('row', { name: /shot\.png/ })
    .getByRole('button', { name: 'Open' })
    .click();
  const image = page.getByRole('dialog').getByRole('img', { name: 'shot.png' });
  await expect.poll(() => image.evaluate((shown) => shown instanceof HTMLImageElement && shown.naturalWidth)).toBe(1);
});

test('long lists show their first 50 tasks and 10 done and blocked cards, then show more', async ({ page }) => {
  const panel = await tasksView(page, { 'GET /api/tasks': () => [200, { tasks: manyTasks(60) }] });
  const listed = panel
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: 'State' }) })
    .locator('tbody tr');
  await expect(listed).toHaveCount(50);
  await expect(listed.first()).toContainText('acme/app#159');
  await panel.getByRole('button', { name: 'Show 10 more of 60' }).click();
  await expect(listed).toHaveCount(60);
  await expect(panel.getByRole('button', { name: /^Show \d+ more/ })).toHaveCount(0);
  await expect(listed.last()).toContainText('acme/app#100');
  // A task opened past the first 50 shows again on the way back, its button focused.
  await page.reload();
  await panel.getByRole('button', { name: 'Show 10 more of 60' }).click();
  await listed.last().getByRole('button').first().press('Enter');
  await panel.getByRole('button', { name: 'All tasks' }).click();
  await expect(listed.last().getByRole('button').first()).toBeFocused();

  await page.clock.setFixedTime(new Date('2026-11-19T06:10:00.000Z'));
  await viewWith(page, { ...machine, ...dashboards, ...linked, 'GET /api/overview': () => [200, longOverview] }, '/');
  await viewLink(page, 'Projects').click();
  const projectsTable = panel.getByRole('table');
  const detail = page.getByRole('complementary', { name: /^(site|app): / });
  await projectsTable.getByRole('button', { name: /acme\/site, Merged, 24 h: 12/ }).click();
  await expect(detail.locator('li')).toHaveCount(10);
  await detail.getByRole('button', { name: 'Show 2 more of 12' }).click();
  await expect(detail.locator('li')).toHaveCount(12);
  await page.keyboard.press('Escape');
  await projectsTable.getByRole('button', { name: /acme\/app, Ready: 12/ }).click();
  await expect(detail.locator('li')).toHaveCount(10);
  await accessible(page);
  await detail.getByRole('button', { name: 'Show 2 more of 12' }).click();
  await expect(detail.locator('li')).toHaveCount(12);
});

// An agent at work on acme/app#12 with 1.5M of its 2.5M tokens used, on its task's page.
const RUNNING = { ...queuedTask, issue: 12 };
const RUNNING_PATH = `/tasks/${encodeURIComponent(`acme/app 12 null ${RUNNING.start}`)}`;
const withJob = (status: string) => ({
  ...overview,
  inProgress: overview.inProgress.map((job) => ({
    ...job,
    status,
    metrics: { tokens: { used: 1_500_000, cap: 2_500_000 } },
  })),
});
const runningView = async (page: Page, answers: Answers = {}, path = RUNNING_PATH) => {
  await page.clock.setFixedTime(new Date('2026-11-19T06:10:00.000Z'));
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      ...linked,
      'GET /api/tasks': () => [200, { tasks: [RUNNING] }],
      'GET /api/overview': () => [200, withJob('running')],
      ...answers,
    },
    path,
  );
  return page.getByRole('main');
};
const STOP = 'Stop the agent of acme/app#12';
const TELL = 'Send a note to the agent of acme/app#12';
const refusedStop: Reply = [
  502,
  {
    code: 'command.failed',
    params: {
      command: 'cedarloom cancel acme/app#12 --job coordinator-acme-app-12',
      exitCode: 1,
      message: 'acme/app#12: worker coordinator-acme-app-12 not stopped: provider refuses stop',
    },
  },
];

test('stopping an agent asks once by keyboard, shows a refusal as an error and never as stopped, then stops that job alone', async ({
  page,
}) => {
  const replies: Reply[] = [refusedStop, [200, { output: 'acme/app#12: job coordinator-acme-app-12 cancelled\n' }]];
  const panel = await runningView(page, { 'POST /api/watcher/stop': () => replies.shift() ?? [500, {}] });
  const sent = postsOf(page);
  const stop = panel.getByRole('button', { name: STOP });
  const dialog = page.getByRole('complementary', { name: 'Stop this agent?' });
  await expect(stop).toBeVisible();
  await stop.focus();
  await unmoved(page, async () => {
    await page.keyboard.press('Enter');
    await expect(dialog).toContainText('The step it is in on acme/app#12 is lost and cannot be brought back.');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(stop).toBeFocused();
    expect(sent).toEqual([]);
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Stop it' }).press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('not stopped: provider refuses stop');
    await expect(dialog.getByRole('alert')).toBeFocused();
    await expect(page.getByText('Stopped', { exact: true }).filter({ visible: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Stop it' }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Stopped: the agent of acme/app#12' })).toBeFocused();
  });
  const body = { task: 'acme/app#12', job: 'coordinator-acme-app-12' };
  expect(sent).toEqual([
    ['/api/watcher/stop', body],
    ['/api/watcher/stop', body],
  ]);
});

test('the task page sends a note to the agent, keeps a refused one in its field, and says when it is sent', async ({
  page,
}) => {
  let running = true;
  const refusal = 'acme/app#12: its session provider terminal cannot continue a worker: nothing stopped, no note sent';
  const command = 'cedarloom tell --job coordinator-acme-app-12 -- acme/app#12';
  const refused: Reply = [502, { code: 'command.failed', params: { command, exitCode: 1, message: refusal } }];
  const replies: Reply[] = [refused, [200, { output: 'acme/app#12: job coordinator-acme-app-12 stopped' }]];
  const panel = await runningView(page, {
    'GET /api/overview': () => [200, running ? withJob('running') : { ...overview, inProgress: [] }],
    'POST /api/watcher/tell': () => {
      running = replies.length > 1;
      return replies.shift() ?? [500, {}];
    },
  });
  const sent = postsOf(page);
  const tell = panel.getByRole('button', { name: TELL });
  await tell.press('Enter');
  const pane = page.getByRole('complementary', { name: 'Send a note' });
  const note = pane.getByLabel('Your note');
  const send = pane.getByRole('button', { name: 'Stop and send' });
  await expect(note).toBeFocused();
  await expect(send).toBeDisabled();
  await note.fill('- Keep the old parser.\n- Add no dependency.');
  await send.press('Enter');
  await expect(pane.getByRole('alert')).toContainText('cannot continue a worker');
  await expect(note).toHaveValue('- Keep the old parser.\n- Add no dependency.');
  await send.press('Enter');
  await expect(pane.getByText('job coordinator-acme-app-12 stopped')).toBeFocused();
  await expect(note).toHaveValue('');
  await expect(tell).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(panel.locator(':focus')).toHaveCount(1);
  const body = {
    task: 'acme/app#12',
    job: 'coordinator-acme-app-12',
    note: '- Keep the old parser.\n- Add no dependency.',
  };
  expect(sent).toEqual([
    ['/api/watcher/tell', body],
    ['/api/watcher/tell', body],
  ]);
});

const TAKE = 'Take over acme/app#12';
const GIVE_BACK = 'Give back acme/app#12';

test('the task page takes a running task over and shows where its work lies, and a no takes nothing', async ({
  page,
}) => {
  let status = 'running';
  const panel = await runningView(page, {
    'GET /api/overview': () => [200, withJob(status)],
    'POST /api/watcher/take': () => {
      status = 'taken';
      return [200, { worktree: '/work/app-12', session: { open: 'claude --resume 1a2b' } }];
    },
  });
  const sent = postsOf(page);
  const take = panel.getByRole('button', { name: TAKE });
  const pane = page.getByRole('complementary', { name: 'Take over this task?' });
  await take.press('Enter');
  await expect(pane).toContainText('The agent of acme/app#12 stops.');
  await expect(pane.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pane).toHaveCount(0);
  expect(sent).toEqual([]);
  await take.press('Enter');
  await accessibleInBoth(page);
  await pane.getByRole('button', { name: 'Take over' }).press('Enter');
  await expect(pane.getByText('/work/app-12')).toBeVisible();
  await expect(pane.getByText('claude --resume 1a2b')).toBeVisible();
  await expect(panel.getByText('the watcher waits')).toBeVisible();
  await expect(panel.getByRole('button', { name: GIVE_BACK })).toBeVisible();
  await expect(take).toHaveCount(0);
  expect(sent).toEqual([['/api/watcher/take', { task: 'acme/app#12' }]]);
});

test('the task page gives a taken task back with each choice, keeps a refused one, and asks before a discard', async ({
  page,
}) => {
  const refusal = 'acme/app#12: a push git refused: nothing handed back';
  const refused: Reply = [
    502,
    { code: 'command.failed', params: { command: 'cedarloom handback acme/app#12', exitCode: 1, message: refusal } },
  ];
  const replies: Reply[] = [refused];
  const panel = await runningView(page, {
    'GET /api/overview': () => [200, withJob('taken')],
    'POST /api/watcher/handback': () => replies.shift() ?? [200, { output: 'acme/app#12: handed back' }],
  });
  const sent = postsOf(page);
  const pane = page.getByRole('complementary', { name: 'Give back' });
  const send = pane.getByRole('button', { name: 'Give back', exact: true });
  const stage = pane.getByLabel('Goes on at');
  const open = () => panel.getByRole('button', { name: GIVE_BACK }).press('Enter');
  const answered = async () => {
    await expect(pane.getByText('acme/app#12: handed back')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pane).toHaveCount(0);
  };

  await open();
  await accessibleInBoth(page);
  await pane.getByRole('radio', { name: 'Push' }).check();
  await stage.selectOption({ label: 'Review' });
  await pane.getByLabel('What you did (optional)').fill('Fixed the parser.');
  await send.press('Enter');
  await expect(pane.getByRole('alert')).toContainText('nothing handed back');
  await expect(pane.getByRole('radio', { name: 'Push' })).toBeChecked();
  await send.press('Enter');
  await answered();

  await open();
  await send.press('Enter');
  await answered();

  await open();
  await stage.selectOption({ label: 'Merge' });
  await send.press('Enter');
  await answered();

  const task = 'acme/app#12';
  const pushed = { task, changes: 'push', stage: 'review', summary: 'Fixed the parser.' };
  const bodies = [pushed, pushed, { task, changes: 'keep' }, { task, changes: 'keep', stage: 'merge' }];
  expect(sent).toEqual(bodies.map((body) => ['/api/watcher/handback', body]));
});

test('giving a task back asks once more before a discard, and a no sends nothing', async ({ page }) => {
  const panel = await runningView(page, {
    'GET /api/overview': () => [200, withJob('taken')],
    'POST /api/watcher/handback': () => [200, { output: 'acme/app#12: handed back' }],
  });
  const sent = postsOf(page);
  const pane = page.getByRole('complementary', { name: 'Give back' });
  const send = pane.getByRole('button', { name: 'Give back', exact: true });
  await panel.getByRole('button', { name: GIVE_BACK }).press('Enter');
  await pane.getByRole('radio', { name: 'Discard' }).check();
  await pane.getByLabel('Goes on at').selectOption({ label: 'Build' });
  await send.press('Enter');
  await expect(pane).toContainText('cannot be brought back');
  await expect(pane.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pane.getByRole('radio', { name: 'Discard' })).toBeChecked();
  expect(sent).toEqual([]);
  await send.press('Enter');
  await pane.getByRole('button', { name: 'Discard and give back' }).press('Enter');
  await expect(pane.getByText('acme/app#12: handed back')).toBeFocused();
  const body = { task: 'acme/app#12', changes: 'discard', stage: 'build' };
  expect(sent).toEqual([['/api/watcher/handback', body]]);
});

test('an app that only reads has no Take over and no Give back', async ({ page }) => {
  for (const status of ['running', 'taken']) {
    // oxlint-disable-next-line no-await-in-loop -- one page shows the answers in turn
    const panel = await runningView(page, {
      'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }],
      'GET /api/overview': () => [200, withJob(status)],
    });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('heading', { name: 'Add the export' })).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('button', { name: /^(Take over|Give back)/ })).toHaveCount(0);
  }
});

// acme/app#12, whose last job failed, on its page.
const FAILED = { ...RUNNING, outcome: 'failed', end: '2026-11-19T05:40:00.000Z' };
const RETRY = 'Retry acme/app#12';
const failedView = (over: object = {}): Answers => ({
  'GET /api/tasks': () => [200, { tasks: [{ ...FAILED, ...over }] }],
  'GET /api/overview': () => [200, { ...overview, inProgress: [] }],
});

test('the task page retries a failed task with a note, from its commits or fresh, and keeps a refused note', async ({
  page,
}) => {
  const refusal = 'acme/app#12: nothing pushed: push the kept branch yourself';
  const refused: Reply = [
    502,
    { code: 'command.failed', params: { command: 'cedarloom retry acme/app#12', exitCode: 1, message: refusal } },
  ];
  const replies: Reply[] = [refused, [200, { output: 'acme/app#12: starts again from the start' }]];
  const panel = await runningView(page, {
    ...failedView(),
    'POST /api/watcher/retry': () => replies.shift() ?? [500, {}],
  });
  const sent = postsOf(page);
  await panel.getByRole('button', { name: RETRY }).press('Enter');
  const pane = page.getByRole('complementary', { name: 'Retry' });
  const note = pane.getByLabel('Note for the agent (optional)');
  const send = pane.getByRole('button', { name: 'Retry' });
  await expect(note).toBeFocused();
  await note.fill('The lockfile was stale.');
  await accessibleInBoth(page);
  await send.press('Enter');
  await expect(pane.getByRole('alert')).toContainText('push the kept branch yourself');
  await expect(note).toHaveValue('The lockfile was stale.');
  await note.fill('');
  await pane.getByRole('checkbox', { name: 'Start from the beginning' }).check();
  await send.press('Enter');
  await expect(pane.getByText('starts again from the start')).toBeFocused();
  expect(sent).toEqual([
    ['/api/watcher/retry', { task: 'acme/app#12', fresh: false, note: 'The lockfile was stale.' }],
    ['/api/watcher/retry', { task: 'acme/app#12', fresh: true }],
  ]);
});

test('a task at work, one of an outside tracker and an app that only reads have no Retry, and a pull request no fresh start', async ({
  page,
}) => {
  // The board names a task at work by its job's title, any other by its record's.
  for (const [title, answers] of [
    ['Add the export', {}],
    ['Name the files', failedView({ tracker: 'acme/planning' })],
    ['Name the files', { ...failedView(), 'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }] }],
  ] satisfies [string, Answers][]) {
    // oxlint-disable-next-line no-await-in-loop -- one page shows the answers in turn
    const panel = await runningView(page, answers);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('heading', { name: title })).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('button', { name: RETRY })).toHaveCount(0);
  }
  const panel = await runningView(page, failedView({ pr: 20 }), RUNNING_PATH.replace('null', '20'));
  await panel.getByRole('button', { name: RETRY }).click();
  const pane = page.getByRole('complementary', { name: 'Retry' });
  await expect(pane.getByText('gets one more follow-up')).toBeVisible();
  await expect(pane.getByRole('checkbox')).toHaveCount(0);
});

test('a task tries its open pull request and shows the line that sets the commands where none are set', async ({
  page,
}) => {
  const line = `cedarloom config set repos.acme/app.try '[["pnpm", "dev", "--port", "{port}"]]'`;
  const run = '8d2e3f4a-5b6c-4d7e-9f8a-1b2c3d4e5f6a';
  const unset = {
    run,
    lines: [],
    asking: false,
    ended: true,
    refusal: {
      code: 'command.failed',
      params: { command: 'cedarloom try acme/app#20 --json', exitCode: 1, message: `no commands to try: ${line}` },
    },
  };
  const tried = triedPull('acme/app#20');
  let set = false;
  const panel = await runningView(
    page,
    {
      'GET /api/tasks': () => [200, { tasks: [{ ...RUNNING, pr: 20 }] }],
      ...tried,
      [`GET /api/extension-runs/${run}`]: () => [200, unset],
      'POST /api/pulls/try': (request) => (set ? (tried['POST /api/pulls/try']?.(request) ?? [500, {}]) : [200, unset]),
    },
    RUNNING_PATH.replace('null', '20'),
  );
  const sent = postsOf(page);
  const pane = page.getByRole('complementary', { name: 'Try acme/app#20' });
  // The board's answer adds its actions to the header, which is not of the click.
  await expect(panel.getByRole('button', { name: STOP })).toBeVisible();
  await unmoved(page, async () => {
    await panel.getByRole('button', { name: 'Try this change' }).click();
    await expect(pane.getByRole('alert')).toContainText(line);
  });
  await fitsNarrow(page);
  set = true;
  await pane.getByRole('button', { name: 'Try again' }).click();
  // Closed before Start, it waits for nothing any more.
  await expect(pane.getByRole('button', { name: 'Start' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  const [start, , stop] = triedPosts('acme/app#20');
  await expect.poll(() => sent).toEqual([start, start, stop]);
});

test('a merged task and an app that only reads try no pull request', async ({ page }) => {
  const path = RUNNING_PATH.replace('null', '20');
  for (const answers of [
    { ...failedView({ pr: 20, outcome: 'merged' }) },
    { ...failedView({ pr: 20 }), 'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }] },
  ] satisfies Answers[]) {
    // oxlint-disable-next-line no-await-in-loop -- one page shows the answers in turn
    const panel = await runningView(page, answers, path);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('tab', { name: 'Timeline' })).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('button', { name: 'Try this change' })).toHaveCount(0);
  }
});

test('Projects stops an agent from its side panel, which takes the focus once the agent is gone', async ({ page }) => {
  let running = true;
  const panel = await runningView(
    page,
    {
      'GET /api/overview': () => [200, running ? withJob('running') : { ...overview, inProgress: [] }],
      'POST /api/watcher/stop': () => {
        running = false;
        return [200, { output: 'acme/app#12: job coordinator-acme-app-12 cancelled\n' }];
      },
    },
    '/projects',
  );
  await panel.getByRole('button', { name: /acme\/app, Working: 2/ }).click();
  const cell = page.getByRole('complementary', { name: 'app: Working' });
  await cell.getByRole('button', { name: STOP }).click();
  await page.getByRole('complementary', { name: 'Stop this agent?' }).getByRole('button', { name: 'Stop it' }).click();
  await expect(cell.getByRole('button', { name: /the agent of acme\/app#12/ })).toHaveCount(0);
  await expect(cell.locator(':focus')).toHaveCount(1);
});

test('a task without a running agent and an app that only reads have no Stop and no note', async ({ page }) => {
  for (const answers of [
    { 'GET /api/overview': () => [200, withJob('paused')] },
    { 'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }] },
  ] satisfies Answers[]) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes both in turn
    const panel = await runningView(page, answers);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('button', { name: 'Change cap of acme/app#12' })).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('button', { name: STOP })).toHaveCount(0);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(panel.getByRole('button', { name: TELL })).toHaveCount(0);
  }
});

test('the token limit offers no number at or under what is used and says after how many more tokens it stops', async ({
  page,
}) => {
  const panel = await runningView(page, { 'POST /api/watcher/cap': () => [200, { output: 'cap set' }] });
  const sent = postsOf(page);
  await panel.getByRole('button', { name: 'Change cap of acme/app#12' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change cap of acme/app#12' });
  const limit = dialog.getByLabel('Token limit, in millions');
  const less = dialog.getByRole('button', { name: 'Token limit: less' });
  const set = dialog.getByRole('button', { name: 'Set', exact: true });
  await expect(limit).toBeFocused();
  await expect(dialog).toContainText('1.5M used. At a limit of 2.5M it stops after 1M more.');
  await unmoved(page, async () => {
    await less.press('Enter');
    await expect(limit).toHaveValue('2');
    await expect(dialog).toContainText('At a limit of 2M it stops after 500K more.');
    await expect(less).toHaveAttribute('aria-disabled', 'true');
    await less.press('Enter');
    await expect(limit).toHaveValue('2');
    await limit.fill('1.5');
    await expect(dialog).toContainText('1.5M used. The limit must be higher than that. The steps start at 2M.');
    await expect(set).toBeDisabled();
    await limit.press('Enter');
    await limit.fill('1.6');
  });
  await limit.press('Enter');
  await expect(dialog.getByText('cap set')).toBeVisible();
  expect(sent).toEqual([['/api/watcher/cap', { task: 'acme/app#12', value: 1_600_000 }]]);
});

for (const [locale, open] of [
  ['en-US', { stop: STOP, tell: TELL, limit: 'Change cap of acme/app#12' }],
  [
    'de-DE',
    {
      stop: 'Beenden: den Agenten von acme/app#12',
      tell: 'Hinweis senden: dem Agenten von acme/app#12',
      limit: 'Limit ändern von acme/app#12',
    },
  ],
] as const) {
  test.describe(`a running task in ${locale}`, () => {
    test.use({ locale });
    for (const width of [320, 390, 768, 1280, 1440]) {
      test(`the page, the question before a stop, the note and the token limit fit ${String(width)} px and pass axe`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        const panel = await runningView(page, { 'POST /api/watcher/stop': () => refusedStop });
        await expect(panel.getByRole('button', { name: open.stop })).toBeVisible();
        await fits(page);
        await accessibleInBoth(page);
        for (const name of [open.stop, open.tell, open.limit]) {
          // The question before a stop and the note stand in the side column, the token limit in a dialog.
          const dialog = name === open.limit ? page.getByRole('dialog').last() : page.locator('.side-pane');
          // oxlint-disable-next-line no-await-in-loop -- one page shows the dialogs in turn
          await panel.getByRole('button', { name }).click();
          if (name === open.stop) {
            // oxlint-disable-next-line no-await-in-loop -- as above
            await dialog.getByRole('button', { name: /^(Stop it|Beenden)$/ }).click();
            // oxlint-disable-next-line no-await-in-loop -- as above
            await expect(dialog.getByRole('alert')).toBeVisible();
          }
          // What of the dialog is cut or lies past its edge, and each target under 24 px, or 40 px on a narrow page.
          // oxlint-disable-next-line no-await-in-loop -- as above
          const wrong = await dialog.evaluate(
            (box, least) => {
              const edge = box.getBoundingClientRect().right;
              return [box, ...box.querySelectorAll('*')].flatMap((one) => {
                const { right, height } = one.getBoundingClientRect();
                // One pixel is rounding: Firefox rounds the two widths of a button of fractional width apart.
                const cut = right > edge + 1 || (one.matches('button, input') && one.scrollWidth > one.clientWidth + 1);
                return cut || (one.matches('button, input') && height < least) ? [one.outerHTML.slice(0, 120)] : [];
              });
            },
            width <= 900 ? 40 : 24,
          );
          expect(wrong).toEqual([]);
          // oxlint-disable-next-line no-await-in-loop -- as above
          await accessibleInBoth(page);
          // oxlint-disable-next-line no-await-in-loop -- as above
          await page.keyboard.press('Escape');
          // oxlint-disable-next-line no-await-in-loop -- as above
          await expect(dialog).toHaveCount(0);
        }
      });
    }
  });
}

// The list of tasks, among the page's tables.
const listedIn = (panel: Locator): Locator =>
  panel.getByRole('table').filter({ has: panel.page().getByRole('columnheader', { name: 'State' }) });
const tickOf = (listed: Locator, task: string): Locator => listed.getByRole('checkbox', { name: `Select: ${task}` });

test('a task row opens its task beside the list and its page, and back returns to the row', async ({ page }) => {
  const panel = await tasksView(page);
  const row = listedIn(panel).getByRole('row', { name: /acme\/site#7/ });
  // Its box and buttons keep their own action.
  await tickOf(row, 'acme/site#7').click();
  await row.getByRole('button', { name: 'Your score' }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/tasks$/);
  // The cell of the state holds no control.
  await row.locator('td[data-label="State"]').click();
  await expect(page).toHaveURL(/\/tasks\?sel=acme/);
  await expect(page.getByRole('complementary', { name: 'Task', exact: true })).toContainText('acme/site#7');
  // By keyboard: the name opens the pane, Enter the page, and back returns to the row.
  await page.goto(new URL('/tasks', target.url).href);
  const name = panel.getByRole('button', { name: 'Export hangs on an empty page' });
  const pane = page.getByRole('complementary', { name: 'Task', exact: true });
  await name.click();
  await expect(pane).toContainText('acme/site#7');
  await expect(page).toHaveURL(/\/tasks\?sel=/);
  await expect(pane.getByRole('button', { name: 'Open the task' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(name).toBeFocused();
  await name.press('Space');
  await expect(pane.getByRole('button', { name: 'Open the task' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tasks\/acme%2Fsite%207%20/);
  await page.goBack();
  await expect(name).toBeFocused();
  await expect(pane).toHaveCount(0);
});

test('a failed task says why in words, with its last output', async ({ page }) => {
  const panel = await tasksView(page, {
    'GET /api/task-runs': () => [200, { runs: [RunShow.parse(recordedRead('run-show.json')).state], findings: [] }],
  });
  const chunk = JSON.stringify({ step: 'follow-up', text: 'the tests failed\n', next: 17 });
  await page.route('**/api/live/runs/*/log', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: `event: log\ndata: ${chunk}\n\nevent: end\ndata: {}\n\n` }),
  );
  await panel.getByRole('button', { name: 'Update the runner image' }).click();
  const pane = page.getByRole('complementary', { name: 'Task', exact: true });
  await expect(pane).toContainText('It did not work: ended failed without a pull request');
  await expect(pane).toContainText('Bot');
  await expect(pane.getByRole('log')).toContainText('the tests failed');
  await page.keyboard.press('Enter');
  await expect(panel).toContainText('It did not work: ended failed without a pull request');
  await expect(panel.getByRole('log')).toContainText('the tests failed');
  await accessibleInBoth(page);
});

test("a running task shows its agent's lines, or that the agent sends none", async ({ page }) => {
  const run = { runId: 'run-12', repo: 'acme/app', tracker: null, issue: 12, pr: null, step: 'build', gates: {} };
  const answer = async (chunk: { text: string; next: number; streams: boolean }) => {
    const data = JSON.stringify({ step: 'build', ...chunk });
    await page.route('**/api/live/runs/run-12/log', (route) =>
      route.fulfill({ contentType: 'text/event-stream', body: `event: log\ndata: ${data}\n\n` }),
    );
  };
  const panel = await runningView(page, { 'GET /api/journal': () => [200, { runs: [run], findings: [] }] }, '/tasks');
  // After the answers of the view, so this route is asked first.
  await answer({ text: 'I read the brief.\nBash: pnpm test\n', next: 90, streams: true });
  await panel.getByRole('button', { name: 'Name the files after their title' }).press('Enter');
  const log = panel.getByRole('log', { name: 'Live output of step build' });
  await expect(log.locator('.live-log-line')).toHaveText(['I read the brief.', 'Bash: pnpm test']);
  await accessibleInBoth(page);
  await answer({ text: '', next: 0, streams: false });
  await page.reload();
  await expect(log).toHaveText('This agent runs in a window of its own, which sends no output here.');
});

test('the token limit and Stop stand beside the list, and Escape of the limit keeps the task open', async ({
  page,
}) => {
  const panel = await runningView(page, {}, '/tasks');
  await panel.getByRole('button', { name: 'Name the files after their title' }).click();
  const pane = page.getByRole('complementary', { name: 'Task', exact: true });
  await expect(pane.getByRole('button', { name: STOP })).toBeVisible();
  const change = pane.getByRole('button', { name: 'Change cap of acme/app#12' });
  await change.click();
  await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused();
  // As in the tick before the dialog takes the focus: Escape comes from the pane.
  await change.focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(pane).toBeVisible();
});

test('j, k, x and Enter move, tick and open a task, and the focus stays after an action', async ({ page }) => {
  const panel = await tasksView(page);
  const listed = listedIn(panel);
  const names = listed.locator('td[data-label="Task"]').getByRole('button');
  await expect(names).toHaveText([
    'Show the size of each file',
    'Sort the list by date',
    'Update the runner image',
    'Export hangs on an empty page',
    'Name the files after their title',
  ]);
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(names.nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(names.nth(0)).toBeFocused();
  await page.keyboard.press('j');
  await page.keyboard.press('x');
  await expect(tickOf(listed, 'acme/site#11')).toBeChecked();
  await expect(names.nth(1)).toBeFocused();
  const score = panel
    .getByRole('group', { name: 'Actions for the picked rows' })
    .getByRole('button', { name: 'Score' });
  await score.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Score' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(score).toBeFocused();
  const clear = panel.getByRole('button', { name: 'Clear ticks' });
  await clear.press('Enter');
  await expect(tickOf(listed, 'acme/site#11')).not.toBeChecked();
  await expect(clear).toBeFocused();
  await names.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tasks\/acme%2Fsite%2011%20/);
  await panel.getByRole('button', { name: 'All tasks' }).click();
  await expect(names.nth(1)).toBeFocused();
});

// Each control of the list and its bar that is lower than `least` pixels.
const lowTargets = (panel: Locator, least: number): Promise<string[]> =>
  panel.evaluate((main, height) => {
    const controls = main.querySelectorAll('.listing :is(a, button, label), .listing-bar button');
    return [...controls].flatMap((one) =>
      one.getBoundingClientRect().height < height ? [one.outerHTML.slice(0, 120)] : [],
    );
  }, least);

test('targets of the list are 24 px, up to 900 px 40 px, and a narrow box makes a row lines', async ({ page }) => {
  const panel = await tasksView(page);
  const box = tickOf(listedIn(panel), 'acme/site#7');
  const { width, height } = await boxOf(box);
  expect([width, height]).toEqual([24, 24]);
  await page.setViewportSize({ width: 1024, height: 800 });
  const actions = listedIn(panel).getByRole('row', { name: /acme\/site#7/ });
  const own = await boxOf(actions.getByRole('button', { name: /^Your score/ }));
  const menu = await boxOf(actions.getByRole('button', { name: /^More for/ }));
  expect(menu.x).toBeGreaterThanOrEqual(own.x + own.width);
  await page.setViewportSize({ width: 900, height: 900 });
  expect(await lowTargets(panel, 40)).toEqual([]);
  // Lines in place of columns, with each column head still in the table.
  await page.setViewportSize({ width: 700, height: 900 });
  const listed = listedIn(panel);
  const cells = listed.getByRole('row', { name: /acme\/site#7/ }).getByRole('cell');
  const [name, score] = [await boxOf(cells.nth(2)), await boxOf(cells.nth(3))];
  expect(score.y).toBeGreaterThanOrEqual(name.y + name.height);
  await expect(listed.getByRole('columnheader')).toHaveText([
    'Select',
    'State',
    'Task',
    'Score',
    'Tokens',
    'Started',
    'Action',
  ]);
});

test('the bar for ticked rows sticks only while a row is ticked, covers no last row, and show more adds rows below', async ({
  page,
}) => {
  const panel = await tasksView(page, { 'GET /api/tasks': () => [200, { tasks: manyTasks(60) }] });
  const rows = listedIn(panel).locator('tbody tr');
  const first = await rows.first().innerText();
  await panel.getByRole('button', { name: 'Show 10 more of 60' }).click();
  await expect(rows).toHaveCount(60);
  expect(await rows.first().innerText()).toBe(first);
  const bar = panel.getByRole('group', { name: 'Actions for the picked rows' });
  const middle = rows.nth(30).getByRole('checkbox');
  await middle.scrollIntoViewIfNeeded();
  await expect(bar).not.toBeInViewport();
  const before = await boxOf(rows.nth(30));
  await middle.check();
  await expect(bar).toBeInViewport();
  expect(await boxOf(rows.nth(30))).toEqual(before);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const last = await boxOf(rows.last());
  expect((await boxOf(bar)).y).toBeGreaterThanOrEqual(last.y + last.height - 1);
});

test('at 390 px a task takes at most 200 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await tasksView(page);
  const rows = listedIn(panel).locator('tbody tr');
  await expect(rows).toHaveCount(5);
  for (const { height } of await Promise.all((await rows.all()).map(boxOf))) expect(height).toBeLessThanOrEqual(200);
});

test('the list of tasks holds rows of their height while it loads', async ({ page }) => {
  const read = Promise.withResolvers<void>();
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  const answers = {
    'GET /api/tasks': async (): Promise<Reply> => read.promise.then((): Reply => [200, { tasks: manyTasks(9) }]),
  };
  // The view waits until no loader shows, so the list is reached from another page.
  await viewWith(page, answers, '/history');
  await viewLink(page, 'Tasks').click();
  const loading = page.getByRole('main').locator('[aria-hidden] tbody tr');
  await expect(loading).toHaveCount(9);
  for (const { height } of await Promise.all((await loading.all()).map(boxOf))) expect(height).toBeGreaterThan(48);
  read.resolve();
  await expect(loading).toHaveCount(0);
});

for (const locale of ['en-US', 'de-DE']) {
  test.describe(`the list of tasks in ${locale}`, () => {
    test.use({ locale });
    for (const width of [320, 390, 768, 1280, 1440]) {
      test(`and a task beside it fit ${String(width)} px, move nothing and pass axe`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const panel = await tasksView(page);
        await expect(page.locator('html')).toHaveAttribute('lang', locale.slice(0, 2));
        const box = panel.getByRole('checkbox', { name: /acme\/site#7/ });
        await box.focus();
        // The bar of the ticked rows comes into reach.
        await unmoved(
          page,
          async () => {
            await page.keyboard.press('Space');
            await expect(box).toBeChecked();
          },
          '.listing-bar',
        );
        await fits(page);
        // The whole page at once, as a bar that stays in sight can cover half of a row's button.
        await page.setViewportSize({ width, height: 8000 });
        await accessibleInBoth(page);
        await page.setViewportSize({ width, height: 900 });
        await panel.getByRole('button', { name: 'Export hangs on an empty page' }).focus();
        await unmoved(page, async () => {
          await page.keyboard.press('Space');
          await expect(page.getByRole('complementary', { name: /^(Task|Aufgabe)$/ })).toBeVisible();
        });
        await fits(page);
        await page.setViewportSize({ width, height: 8000 });
        await accessibleInBoth(page);
      });
    }
  });
}

const loggedAt = (hour: number, extra: object) => ({
  at: `2026-12-10T0${String(hour)}:00:00.000Z`,
  agent: null,
  session: null,
  outcome: null,
  reason: null,
  config: null,
  ...extra,
});

test('history shows the refusals and decisions of runs, and a task and its history link to each other', async ({
  page,
}) => {
  const entries = [
    loggedAt(3, {
      kind: 'decision',
      actor: 'owner',
      command: 'approved',
      repo: 'acme/site',
      task: 'acme/site#7',
      target: 'acme/site#7',
    }),
    loggedAt(2, {
      kind: 'refusal',
      actor: 'agent',
      command: 'git.force-push',
      repo: null,
      task: null,
      target: 'git push -f',
      outcome: 'refused',
    }),
  ];
  const panel = await tasksView(page, { 'GET /api/history': () => [200, { entries }] });
  await page.goto(new URL('/history', target.url).href);
  const rows = panel.getByRole('row');
  await expect(rows).toHaveCount(3);
  // A refusal names no task, so it has no link.
  await expect(rows.nth(2).getByRole('link')).toHaveCount(0);
  await rows.nth(1).getByRole('link', { name: 'Open task acme/site#7' }).click();
  await expect(panel.getByRole('heading', { name: 'Export hangs on an empty page' })).toBeVisible();
  await panel.getByRole('link', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/history\?.*task=acme/);
  await expect(page.getByLabel('Task', { exact: true })).toHaveValue('acme/site#7');
  await expect(rows).toHaveCount(2);
  await accessibleInBoth(page);
});

test('with no project watched, the tasks, without filters, lead to the first steps', async ({ page }) => {
  await viewWith(page, nothingSetUp, '/tasks');
  const main = page.getByRole('main');
  await expect(main.getByText('The watcher watches no project yet.')).toBeVisible();
  await expect(main.getByRole('textbox').or(main.getByRole('combobox'))).toHaveCount(0);
  await accessibleInBoth(page);
  await main.getByRole('link', { name: 'Show the first steps' }).click();
  await expect(main.getByRole('listitem').nth(1)).toContainText('Log in to the repository host');
});

for (const [locale, plain, filtered] of [
  ['en-US', 'The watcher has run no task yet.', 'No task matches the filters.'],
  ['de-DE', 'Der Watcher hat noch keine Aufgabe ausgeführt.', 'zu den Filtern.'],
] as const) {
  test.describe(`the empty list of tasks in ${locale}`, () => {
    test.use({ locale });

    test('blames a filter only when one hid the tasks', async ({ page }) => {
      await viewWith(page, { ...machine, 'GET /api/tasks': () => [200, { tasks: [] }] }, '/tasks');
      await expect(page.getByRole('main').getByText(plain).first()).toBeVisible();
      await viewWith(page, { ...machine, 'GET /api/tasks': () => [200, { tasks }] }, '/tasks?repo=acme/none');
      await expect(page.getByRole('main').getByText(filtered).first()).toBeVisible();
    });
  });
}
