import { Improvements, ProposalList, RubricScores, TaskRecords } from '@cedarloom/core';
import { expect, type Locator, type Page, type Request, test } from '@playwright/test';
import { z } from 'zod';
import { appServer } from './app-server.ts';
import {
  target,
  viewLink,
  type Reply,
  type Answers,
  viewWith,
  accessibleInBoth,
  boxOf,
  marksStore,
  expectTips,
  fitsEverywhere,
  recordedRead,
  kaizenAnswers,
  postsOf,
} from './fixtures.ts';
import { linked } from './page-fixtures.ts';
import { featuresOf, settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The proposals of the fixture, the first with markup in its title, each one an answer named in the status it left, and the POSTs the Proposals tab sends.
const proposalsOn = async (page: Page, answers: Answers = {}) => {
  // Fixed clock so each proposal's relative age matches the committed baselines across runs.
  await page.clock.setFixedTime(new Date('2026-12-17T12:00:00.000Z'));
  const { proposals } = ProposalList.parse(recordedRead('proposals.json'));
  const [first, ...rest] = proposals;
  const listed = [{ ...first, title: 'Retry the <b>flaky</b> checkout test' }, ...rest];
  const sent: [string, unknown][] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  // The status each answer of 200 left, a filing's by default, recorded before the answer leaves, so the reread it starts lists it.
  const done = new Map<unknown, unknown>();
  const recorded = Object.entries(answers).map(([key, answer]) => [
    key,
    async (request: Request): Promise<Reply> => {
      const reply = await (answer ?? (() => [404, null]))(request);
      const [status, body] = reply;
      if (status === 200 && typeof body === 'object' && body !== null && 'id' in body) {
        done.set(body.id, 'status' in body ? body.status : 'filed');
      }
      return reply;
    },
  ]);
  const now = '2026-12-17T12:00:00.000Z';
  const all = () =>
    listed.map((proposal) => {
      const status = done.get(proposal.id);
      return status === undefined ? proposal : Object.assign(structuredClone(proposal), { status, updatedAt: now });
    });
  await viewWith(
    page,
    { 'GET /api/proposals': () => [200, { proposals: all() }], ...Object.fromEntries(recorded) },
    '/kaizen?tab=proposals',
  );
  const panel = page.getByRole('main');
  const pane = page.getByRole('complementary', { name: 'Proposal' });
  const openProposal = (name: string) => panel.getByRole('button', { name }).click();
  return { panel, pane, openProposal, sent };
};

// The check rows, failures by reason, runs per day and ranked causes of the recorded scores and improvements.
const expectKaizenScores = async (page: Page, panel: Locator): Promise<void> => {
  await expect(panel.getByRole('listitem').filter({ hasText: 'Scorer tokens' })).toHaveText(
    'Scorer tokens56K48.2K input, 1.4K output, 6.4K cache write (1 run unread)',
  );
  await expect(panel.getByRole('listitem').filter({ hasText: 'Tune tokens' })).toHaveText(
    'Tune tokens23.4K19.5K input, 2.1K output, 1.8K cache write',
  );
  await expectTips(page, panel.getByRole('img', { name: 'Passed and failed checks of No wasted tool calls per day' }), [
    'Dec 7, 2026Passed0Partly0Failed0',
    'Dec 8, 2026Passed2Partly1Failed1',
    'Dec 9, 2026Passed3Partly2Failed0',
    'Dec 10, 2026Passed0Partly0Failed0',
    'Dec 11, 2026Passed1Partly0Failed1',
    'Dec 12, 2026Passed0Partly0Failed0',
    'Dec 13, 2026Passed0Partly0Failed0',
    'Dec 14, 2026Passed0Partly0Failed0',
  ]);
  await panel.getByRole('img', { name: 'Passed and failed checks of No wasted tool calls per day' }).blur();
  await expect(
    panel.getByRole('img', { name: 'Passed and failed checks of Workflow steps followed per day' }),
  ).toBeVisible();
  const table = (index: number) => panel.locator('table:not(.chart-numbers table)').nth(index).locator('tbody tr');
  // Passed, partly, failed, the change to the window before and the tasks.
  await expect(table(0).locator('td:not(:first-child)')).toHaveText([
    '55%',
    '27%',
    '18%',
    '-15 points',
    '9',
    '50%',
    '17%',
    '33%',
    /none$/,
    '5',
  ]);
  await expect(table(0).first()).toContainText('Whether the run reached its result without wasted tool calls.');
  await expect(table(0).first()).toContainText('A script checks it');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Proposals' })).toHaveText('Proposals2');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Open tickets' })).toHaveText('Open tickets1');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Closed tickets' })).toHaveText('Closed tickets1');
  await expect(table(1)).toHaveText(['claude sonnet1275%', 'codex gpt-63too few to say']);
  await expect(table(2).locator('td:first-child')).toHaveText([
    'gate skipped before push',
    'repeated failing command',
    'unchanged files reread',
  ]);
  await expect(table(2).nth(0).getByRole('link', { name: '#1310 open' })).toHaveAttribute(
    'href',
    'https://github.com/acme/kaizen/issues/1310',
  );
};

// The Mishaps tab's tiles, then each ranked cause's cell after its pick.
const expectMishaps = async (panel: Locator, [week, fortnight]: [number, number], causes: string[]): Promise<void> => {
  const tile = (name: string) => panel.getByRole('listitem').filter({ hasText: name });
  await expect(tile('Seen in the last 7 days')).toHaveText(`Seen in the last 7 days${String(week)}`);
  await expect(tile('Seen in the last 14 days')).toHaveText(`Seen in the last 14 days${String(fortnight)}`);
  await expect(panel.getByRole('table').locator('tbody tr td:nth-child(2)')).toHaveText(causes);
};

// Three defaults CedarLoom took for the owner on the morning of 2026-12-14, newest first.
const choicesMade = [
  {
    at: '2026-12-14T14:52:07.311Z',
    task: 'acme/app#45',
    reason: 'review threads of a bot that the follow-up answered',
    ask: 'medium',
    asks: 'none',
    choice: 'resolve the review bot threads a follow-up answered',
    url: 'https://github.com/acme/app/pull/46#issuecomment-3301',
    risk: 'medium',
  },
  {
    at: '2026-12-14T11:20:43.090Z',
    task: 'acme/site#7',
    reason: 'checks passed and the change touches cedarloom.json',
    ask: 'full',
    asks: 'high',
    choice: 'merge',
    url: 'https://github.com/acme/site/pull/9#issuecomment-3288',
    risk: 'critical',
  },
  {
    at: '2026-12-14T09:03:55.402Z',
    task: 'acme/app#89',
    reason: 'the worker ran out of time with the tests red',
    ask: 'high',
    asks: 'medium',
    choice: 'go on by the usual rules without needs-owner',
    url: null,
    risk: 'high',
  },
];

test('attention: Choices made for you approves a choice, keeps it in its slot, and Show resolved lists it with Restore', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-14T15:10:00.000Z') });
  const store = marksStore('2026-12-14T15:10:00.000Z');
  await viewWith(
    page,
    { ...store.answers, 'GET /api/choices': () => [200, { choices: choicesMade }] },
    '/kaizen?tab=choices',
  );
  const panel = page.getByRole('main');
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByRole('button', { name: 'Approve' }).click();
  await expect(rows.nth(1)).toContainText('Approved');
  await expect(rows).toHaveCount(3);
  const toggle = panel.getByRole('checkbox', { name: 'Show resolved (1)' });
  await page.reload();
  await expect(rows).toHaveCount(2);
  await toggle.check();
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByRole('button', { name: 'Restore' }).click();
  await expect(panel.getByRole('checkbox', { name: 'Show resolved (0)' })).toBeChecked();
  expect(store.sent).toEqual([
    { action: 'resolve', ids: [expect.stringMatching(/^choice:acme\/site#7@/)] },
    { action: 'restore', ids: [expect.stringMatching(/^choice:acme\/site#7@/)] },
  ]);
});

test('kaizen proposals: the tab lists each open proposal as text, and File asks before it opens the ticket', async ({
  page,
}) => {
  const filed = { id: '3f9a1c0b7d2e', repo: 'acme/site', issue: 90, url: 'https://github.com/acme/site/issues/90' };
  const {
    panel,
    pane: card,
    openProposal,
    sent,
  } = await proposalsOn(page, {
    'POST /api/proposals/file': () => [200, filed],
  });
  await page.goto(new URL('/kaizen?tab=proposals&repo=acme/app', target.url).href);
  await expect(panel).toContainText('Filtered to acme/app');
  await expect(panel.getByRole('button', { name: 'Retry the <b>flaky</b> checkout test' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Drop the CSV export that no screen links to' })).toBeVisible();
  await page.goto(new URL('/kaizen?tab=proposals', target.url).href);
  await openProposal('Retry the <b>flaky</b> checkout test');
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('Retry the <b>flaky</b> checkout test');
  await expect(card).toContainText('acme/siteFrom kaizen');
  await expect(card.locator('time')).toHaveAttribute('datetime', '2026-12-01T09:12:00.000Z');
  await expect(card).toContainText('Why: Four fix jobs this week started');
  await expect(card).toContainText('Impact: Saves about 40 minutes of fix work a week.');
  await expect(card).toContainText('Evidence: acme/site#71, acme/site#74');
  await openProposal('Drop the CSV export that no screen links to');
  await expect(card).toContainText('Drops scope');
  await openProposal('Retry the <b>flaky</b> checkout test');
  await accessibleInBoth(page);
  await card.getByRole('button', { name: 'File as ticket' }).click();
  const dialog = page.getByRole('dialog', { name: 'File as ticket: Retry the <b>flaky</b> checkout test' });
  await expect(dialog).toContainText('This opens a new ticket in acme/site');
  await expect(dialog).toContainText('Run the checkout e2e test a second time');
  expect(sent).toEqual([]);
  await dialog.getByRole('button', { name: 'File the ticket' }).click();
  await expect(dialog.getByRole('link', { name: 'acme/site#90' })).toHaveAttribute('href', filed.url);
  expect(sent).toEqual([['/api/proposals/file', { id: '3f9a1c0b7d2e' }]]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  // Filed, the card keeps its slot as Approved until the tab opens again.
  await expect(card).toContainText('Approved');
  await expect(card.getByRole('button', { name: 'File as ticket' })).toBeHidden();
  await page.reload();
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await panel.getByRole('checkbox', { name: 'Show resolved (1)' }).check();
  await openProposal('Retry the <b>flaky</b> checkout test');
  await expect(card).toContainText('Approved');
  await expect(card.getByRole('button', { name: 'Restore' })).toBeHidden();
});

test('kaizen proposals: Dismiss asks why, shows a refusal, keeps the dismissed proposal in its slot, and Restore opens it again', async ({
  page,
}) => {
  const refused = {
    code: 'command.failed',
    params: {
      command: 'cedarloom proposals dismiss 8c41e2a95b07 --json',
      exitCode: 1,
      message: 'proposal 8c41e2a95b07 is already filed',
    },
  };
  let refuse = true;
  const {
    pane: card,
    openProposal,
    sent,
  } = await proposalsOn(page, {
    'POST /api/proposals/dismiss': () =>
      refuse ? [502, refused] : [200, { id: '8c41e2a95b07', status: 'dismissed', type: 'fixed' }],
    'POST /api/proposals/restore': () => [200, { id: '8c41e2a95b07', status: 'open' }],
  });
  await openProposal('Drop the CSV export that no screen links to');
  await expect(card).toContainText('5d0b7e31c4a9');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dismiss: Drop the CSV export that no screen links to' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual([]);
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('proposal 8c41e2a95b07 is already filed');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  refuse = false;
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await dialog.getByRole('radio', { name: 'Already fixed: propose it again if it comes back' }).check();
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(card).toContainText('Dismissed');
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card.getByRole('button', { name: 'Dismiss' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/proposals/dismiss', { id: '8c41e2a95b07', type: 'wontfix' }],
    ['/api/proposals/dismiss', { id: '8c41e2a95b07', type: 'fixed' }],
    ['/api/proposals/restore', { id: '8c41e2a95b07' }],
  ]);
});

test('kaizen: the view lists each check with its shares, plots its runs per day and ranks the causes', async ({
  page,
}) => {
  const asked: [string | null, string[]][] = [];
  page.on('request', (request) => {
    const sent = new URL(request.url());
    // The own scores card reads its 90 days for every repository.
    if (sent.pathname === '/api/scores' && sent.searchParams.get('since') !== '90d')
      asked.push([sent.searchParams.get('since'), sent.searchParams.getAll('repo')]);
  });
  await viewWith(page, { ...kaizenAnswers, ...linked }, '/kaizen?repo=acme/app');
  await expect(page).toHaveURL(/\/kaizen\?repo=acme(%2F|\/)app$/);
  await expect(viewLink(page, 'Kaizen')).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('main');
  await expectKaizenScores(page, panel);
  await accessibleInBoth(page);
  await panel.getByLabel('Window').selectOption({ label: 'Last 30 days' });
  await expect(panel.locator('table:not(.chart-numbers table)').first().locator('tbody tr')).toHaveCount(2);
  expect(asked).toEqual([
    ['7d', ['acme/app']],
    ['30d', ['acme/app']],
  ]);
});

test('mishaps: the Mishaps tab of Kaizen ranks the causes by their Seen lines and narrows them to the filter', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-14T12:00:00.000Z') });
  // Wide enough for every column.
  await page.setViewportSize({ width: 1920, height: 900 });
  await viewWith(page, kaizenAnswers, '/kaizen?tab=mishaps');
  await expect(page).toHaveURL(new URL('/kaizen?tab=mishaps', target.url).href);
  const panel = page.getByRole('main');
  await expect(panel.getByRole('tab', { name: 'Mishaps' })).toHaveAttribute('aria-selected', 'true');
  await expectMishaps(
    panel,
    [24, 26],
    [
      'ci-job-red-on-three-pull-requests',
      'background-timeout-default',
      'issue-started-before-precondition-met',
      'test-timeouts-under-host-load',
      'spec-allows-stopgap-over-native',
    ],
  );
  const row = (cause: string) => panel.getByRole('row', { name: new RegExp(cause) });
  await expect(row('ci-job-red').getByRole('img')).toHaveAccessibleName(
    'Per day of the last 14: 0, 0, 0, 0, 0, 0, 0, 0, 2, 5, 0, 4, 5, 3',
  );
  await expect(row('test-timeouts')).toHaveText(
    /^test-timeouts-under-host-loadFailureDone on Nov 1, 2026117.*1\.30\.3Mark seen/,
  );
  await expect(row('issue-started')).toHaveText(
    /^issue-started-before-precondition-metFailureAccepted on Dec 5, 2026123.*0\.5–noneMark seen/,
  );
  await accessibleInBoth(page);
  await page.goto(new URL('/kaizen?tab=mishaps&repo=acme/app', target.url).href);
  await expect(panel).toContainText(
    'Filtered to acme/app: the counts and lists cover 17 of 35 items. 6 items without a project are hidden.',
  );
  await expectMishaps(
    panel,
    [12, 12],
    ['ci-job-red-on-three-pull-requests', 'test-timeouts-under-host-load', 'background-timeout-default'],
  );
  await expect(row('test-timeouts')).toHaveText(/116.*10\.3Mark seen/);
  await panel.getByRole('tab', { name: 'Scores' }).click();
  await expect(page).toHaveURL(/\/kaizen\?repo=acme(%2F|\/)app$/);
  await expect(
    panel.getByRole('img', { name: 'Passed and failed checks of No wasted tool calls per day' }),
  ).toBeVisible();
});

test('choices view: newest first with level and risk, kept by risk, an empty window, in light and dark', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-14T15:10:00.000Z') });
  await viewWith(
    page,
    {
      ...linked,
      'GET /api/choices': () => [200, { choices: choicesMade }],
      'GET /api/choices?since=24h': () => [200, { choices: [] }],
    },
    '/kaizen?tab=choices',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('tab', { selected: true })).toHaveText('Choices made for you');
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveText([
    /^resolve the review bot threads.*acme\/app#45.*Medium.*autonomy medium.*18 minutes ago.*CommentMark seen/,
    /merge.*cedarloom\.json.*acme\/site#7.*Critical.*autonomy full.*CommentMark seen/,
    /go on by the usual rules.*tests red.*acme\/app#89.*High.*autonomy high.*noneMark seen/,
  ]);
  await accessibleInBoth(page);
  await expect(panel.getByRole('button', { name: /^Approve selected/ })).toBeDisabled();
  // Wide enough for every column.
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect(rows.first().getByRole('link', { name: 'Comment' })).toHaveAttribute(
    'href',
    'https://github.com/acme/app/pull/46#issuecomment-3301',
  );
  await panel.getByRole('combobox', { name: 'Risk' }).selectOption('Critical');
  await expect(rows).toHaveText([/acme\/site#7/]);
  await expect(page).toHaveURL(/[?&]risk=critical/);
  await panel.getByRole('combobox', { name: 'Risk' }).selectOption('Every risk');
  await panel.getByRole('combobox', { name: 'Window' }).selectOption('Last 24 hours');
  await expect(panel).toContainText('No choice was made for you in this window that the risk, level and filter keep.');
  await accessibleInBoth(page);
});

test('kaizen: "The judge was wrong" on a judge\'s row keeps that verdict, and the row says so', async ({ page }) => {
  const sent: unknown[] = [];
  const scores = RubricScores.parse(recordedRead('scores.json'));
  const [first, ...others] = scores.failed;
  const corrected = { ...scores, failed: [{ ...first, wrong: true }, ...others] };
  const panel = page.getByRole('main');
  await viewWith(
    page,
    {
      ...kaizenAnswers,
      'GET /api/scores': () => [200, sent.length === 0 ? scores : corrected],
      'POST /api/score/wrong': (request) => {
        sent.push(request.postDataJSON());
        return [200, { output: 'kept' }];
      },
    },
    '/kaizen',
  );
  await panel.getByRole('button', { name: 'No wasted tool calls', exact: true }).click();
  await panel.getByRole('button', { name: /same failing test command/ }).click();
  const row = runRows(panel, 'acme/app#42');
  await row.getByRole('button', { name: 'The judge was wrong' }).click();
  await expect(row).toContainText('You said the judge was wrong');
  expect(sent).toEqual([{ job: 'acme-app-42-1', scorer: 'efficiency' }]);
  // A local session has no job to name.
  await panel.getByRole('button', { name: 'Workflow steps followed', exact: true }).click();
  await panel.getByRole('button', { name: /pushed without running/ }).click();
  await expect(runRows(panel, 'local session')).toHaveCount(1);
  await expect(runRows(panel, 'local session').getByRole('button')).toHaveCount(0);
});

test('kaizen: failures stand by reason under their check, without a score, and opening one moves nothing above', async ({
  page,
}) => {
  const scores = RubricScores.parse(recordedRead('scores.json'));
  const [first] = scores.failed;
  // One cause seen three times, its counts apart.
  const failed = [12, 14, 31].map((waste, index) =>
    Object.assign({}, first, {
      job: `acme-app-42-${String(index)}`,
      reason: `${String(waste)} repeated calls, 0 of them a retry of a failed call.`,
    }),
  );
  await viewWith(page, { ...kaizenAnswers, 'GET /api/scores': () => [200, { ...scores, failed }] }, '/kaizen');
  const panel = page.getByRole('main');
  // A check without failures opens nothing.
  await expect(panel.getByRole('button', { name: 'Workflow steps followed', exact: true })).toHaveCount(0);
  const openAt = async (width: number): Promise<void> => {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    const check = panel.getByRole('button', { name: 'No wasted tool calls', exact: true });
    const heading = panel.getByRole('heading', { name: 'Checks', exact: true });
    // What still loads above would move them by itself.
    await expect(page.getByRole('status').and(page.locator(':not(.result-line)'))).toHaveCount(0);
    await check.scrollIntoViewIfNeeded();
    const above = [await boxOf(heading), await boxOf(check)];
    await check.click();
    const reason = panel.getByRole('button', { name: /N repeated calls, N of them/ });
    await expect(reason).toContainText('3 times');
    expect([await boxOf(heading), await boxOf(check)]).toEqual(above);
    await reason.click();
    await expect(runRows(panel, '31 repeated calls')).toBeVisible();
    await expect(panel.locator('table table thead th')).toHaveText(['Time', 'Task', 'Label', 'Reason', 'Action']);
    await expect(check).toHaveAttribute('aria-expanded', 'true');
    await accessibleInBoth(page);
  };
  await openAt(390);
  await openAt(1440);
  await fitsEverywhere(page);
});

// The runs under an opened reason; the check's detail row around them holds their text too.
const runRows = (panel: Locator, hasText: string): Locator => panel.locator('table table tbody tr').filter({ hasText });

// A check of a task as a score run prints it.
const checked = (passed: boolean) => ({ scorer: 'efficiency', passed });
// The tasks the score run takes.
const tasks = ['acme/site#7', 'acme/site#9'];

test('kaizen cards: a score run asks once with its tokens, shows each result as it comes, and Stop takes the place of its button', async ({
  page,
}) => {
  const sent = postsOf(page);
  const lines: unknown[] = [];
  let run: object = { running: false, of: [], lines };
  let unscored: [number, unknown] = [200, recordedRead('score-unscored.json')];
  await viewWith(
    page,
    {
      ...kaizenAnswers,
      'GET /api/score/unscored': () => unscored,
      'GET /api/kaizen-runs/score': () => [200, run],
      'POST /api/kaizen-runs/score': () => {
        run = { running: true, of: tasks, lines };
        return [200, run];
      },
      'POST /api/kaizen-runs/score/stop': () => {
        run = { running: false, of: tasks, lines, refusal: { code: 'command.stopped', params: { command: 'x' } } };
        return [200, run];
      },
    },
    '/kaizen',
  );
  const card = page.getByRole('region', { name: 'Score finished tasks' });
  await expect(card).toContainText('2 tasks of the last 7 days wait for a score.About 21K input tokens');
  await card.getByRole('button', { name: 'Score 2 tasks' }).click();
  const ask = page.getByRole('complementary', { name: 'Score 2 tasks' });
  await expect(ask).toContainText('Score 2 tasks? This takes about 21K input tokens');
  await accessibleInBoth(page);
  expect(sent).toEqual([]);
  await ask.getByRole('button', { name: 'Start' }).click();
  await expect(card.getByRole('status')).toHaveText('0 of 2 tasks done');
  const problems = ['acme-site-7-1: verbosity not graded: usage limit reached'];
  lines.push({ task: 'acme/site#7', rows: [checked(true), checked(false)], problems });
  await expect(card.getByRole('listitem')).toHaveText([
    'acme/site#7: 1 of 2 checks passedacme-site-7-1: verbosity not graded: usage limit reached',
  ]);
  unscored = [502, { code: 'command.missing', params: { command: 'cedarloom' } }];
  await page.reload();
  await expect(card.getByRole('status')).toHaveText('1 of 2 tasks done');
  unscored = [200, recordedRead('score-unscored.json')];
  await card.getByRole('button', { name: 'Stop' }).click();
  await expect(card.getByRole('status')).toContainText('Stopped. A task that ended before keeps its scores.');
  await expect(card.getByRole('button', { name: 'Score 2 tasks' })).toBeVisible();
  expect(sent).toEqual([
    ['/api/kaizen-runs/score', { tasks }],
    ['/api/kaizen-runs/score/stop', null],
  ]);
});

test('kaizen cards: finding causes runs for the picked project and reads the causes again, and a project that cannot run says why', async ({
  page,
}) => {
  const sent = postsOf(page);
  const report = Improvements.parse(recordedRead('improvements.json'));
  let run: object = { running: false, of: [], lines: [] };
  const done = { running: false, of: ['acme/app'], lines: [{ step: 'done', causes: 3, proposals: 1, notes: [] }] };
  await viewWith(
    page,
    {
      ...kaizenAnswers,
      'GET /api/improvements': () => [200, sent.length === 0 ? { ...report, causes: [] } : report],
      'GET /api/causes/plan': () => [
        200,
        {
          projects: [
            { repo: 'acme/site', failures: 2, waiting: 2, error: 'acme/site: no clone' },
            { repo: 'acme/app', failures: 4, waiting: 1, tokens: 21_000 },
          ],
        },
      ],
      'GET /api/kaizen-runs/causes': () => {
        const now = run;
        if (sent.length > 0) run = done;
        return [200, now];
      },
      'POST /api/kaizen-runs/causes': () => {
        run = { running: true, of: ['acme/app'], lines: [{ step: 'read' }] };
        return [200, run];
      },
    },
    '/kaizen',
  );
  const card = page.getByRole('region', { name: 'Find causes' });
  await expect(card).toContainText('3 new failures in this window since the last search.');
  await expect(card).toContainText('acme/site: no clone');
  await expect(card.getByRole('button', { name: 'Find causes' })).toBeDisabled();
  await card.getByLabel('Project').selectOption('acme/app');
  await card.getByRole('button', { name: 'Find causes' }).click();
  await page.getByRole('complementary', { name: 'Find causes' }).getByRole('button', { name: 'Start' }).click();
  await expect(card.getByRole('listitem')).toHaveText(['acme/app: 3 causes found, 1 new proposal']);
  await expect(page.getByRole('row', { name: /repeated failing command acme\/app/ })).toBeVisible();
  expect(sent).toEqual([['/api/kaizen-runs/causes', { repo: 'acme/app', since: '7d' }]]);
});

test('kaizen cards: own scores and proposals wait with their counts and no cost', async ({ page }) => {
  const [first] = TaskRecords.parse(recordedRead('tasks.json'));
  await page.clock.setFixedTime(new Date('2026-12-17T12:00:00.000Z'));
  const finished = { ...first, repo: 'acme/app', issue: 42, outcome: 'merged', end: '2026-12-16T12:00:00.000Z' };
  await viewWith(
    page,
    {
      ...kaizenAnswers,
      'GET /api/tasks/names?since=7d': () => [200, { tasks: [{ ...finished, inQueue: false }] }],
      'GET /api/proposals': () => [200, recordedRead('proposals.json')],
    },
    '/kaizen',
  );
  const own = page.getByRole('region', { name: 'Give your own scores' });
  await expect(own).toContainText('1 task finished in this window has no score of yours.Free: no model runs');
  await own.getByText('Show the tasks').click();
  await own.getByRole('button').click();
  await expect(page.getByRole('group', { name: /acme\/app#42/ })).toBeVisible();
  await page.keyboard.press('Escape');
  const decide = page.getByRole('region', { name: 'Decide proposals' });
  await expect(decide).toContainText('2 proposals wait for you.Free: no model runs');
  await decide.getByRole('link', { name: 'Show the proposals' }).click();
  await expect(page).toHaveURL(/tab=proposals/);
});

test('kaizen cards: while Kaizen is off, its switch stands in place of finding causes, which is not asked for', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await viewWith(
    page,
    { ...kaizenAnswers, 'GET /api/features': () => [200, { ...featuresOf(false, 'default'), user: null }] },
    '/kaizen',
  );
  const main = page.getByRole('main');
  const notice = main.getByRole('group', { name: 'The kaizen feature is off' });
  await expect(notice.getByRole('link', { name: 'Enable in Settings' })).toHaveAttribute(
    'href',
    /\/settings\/improve\?key=features\.kaizen$/,
  );
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(asked).not.toContain('/api/causes/plan');
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});

test('kaizen auto: switching it on asks for the tokens, and its rules show only then, with the stop at the limit', async ({
  page,
}) => {
  let auto: object | null = null;
  const settings: unknown[] = [];
  await viewWith(
    page,
    {
      ...kaizenAnswers,
      'GET /api/kaizen-auto': () => [
        200,
        auto === null
          ? { auto, spent: 0, limited: false, waits: { score: 1, causes: 0 } }
          : { auto, spent: 990_000, limited: true, waits: null },
      ],
      'POST /api/settings': (request) => {
        settings.push(request.postDataJSON());
        auto = { tokensPerWeek: 1_000_000, actions: ['score', 'causes'], repos: null, hours: null };
        return [200, settingsRead];
      },
    },
    '/kaizen',
  );
  const toggle = page.getByRole('switch', { name: 'Kaizen may work by itself' });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole('group', { name: 'What it does' })).toHaveCount(0);
  await toggle.click({ force: true });
  const on = page.getByRole('button', { name: 'Switch on' });
  await expect(on).toBeDisabled();
  await page.getByLabel('Tokens in 7 days').fill('1000000');
  await on.click();
  await expect(page.getByText('Stopped at the limit.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'What it does' })).toBeVisible();
  expect(settings).toEqual([{ path: ['kaizen', 'auto'], scope: 'user', value: { tokensPerWeek: 1_000_000 } }]);
});

test('kaizen: a mishap and a choice open in the side column with their cases', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-14T15:10:00.000Z') });
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      ...kaizenAnswers,
      ...marksStore('2026-12-14T15:10:00.000Z').answers,
      'GET /api/choices': () => [200, { choices: choicesMade }],
      // A level that asks nothing, so asking next time has a stricter one to set.
      'GET /api/settings': () => [
        200,
        { ...settingsRead, values: { ...settingsRead.values, user: { autonomy: { level: 'full' } } } },
      ],
      'POST /api/settings': (request) => {
        sent.push(request.postDataJSON());
        return [200, settingsRead];
      },
    },
    '/kaizen?tab=mishaps',
  );
  const panel = page.getByRole('main');
  await panel.locator('tbody [data-opens]').first().press('Enter');
  const mishap = page.getByRole('complementary', { name: 'Mishap' });
  await expect(mishap.getByRole('listitem').first()).toContainText(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);
  await accessibleInBoth(page);
  await page.keyboard.press('Escape');
  await expect(mishap).toBeHidden();
  await fitsEverywhere(page);

  await page.goto(new URL('/kaizen?tab=choices', target.url).href);
  await panel.getByRole('button', { name: 'merge', exact: true }).press('Enter');
  const choice = page.getByRole('complementary', { name: 'Choice' });
  await expect(choice).toContainText('checks passed and the change touches cedarloom.json');
  await expect(choice.getByRole('button', { name: 'Fine' })).toBeVisible();
  await expect(choice.getByRole('button', { name: /revert/i })).toHaveCount(0);
  await choice.getByRole('button', { name: 'Ask me next time' }).click();
  expect(sent).toEqual([]);
  await choice.getByRole('button', { name: 'Change the level' }).click();
  await expect.poll(() => sent).toEqual([{ path: ['autonomy', 'level'], scope: 'user', value: 'high' }]);
  await accessibleInBoth(page);
});

// The Checks tab with a model's and a script's built-in check, the switches and copies kept as the server keeps them.
const check = (name: string, kind: 'rubric' | 'script', tokens: number) => ({
  name,
  kind,
  from: 'built-in',
  project: null,
  on: true,
  locked: false,
  replaces: false,
  description: `Judges ${name}.`,
  rubric: kind === 'rubric' ? 'Grade how the run wrote.' : '',
  tokensPerTask: tokens,
  tokensPerWeek: tokens * 10,
  copyTokensPerWeek: 120_000,
});
const bodyOf = (request: Request) => z.record(z.string(), z.unknown()).parse(request.postDataJSON());
const written = (): Reply => [200, { output: '' }];
const trialRows = [42, 45].map((issue) => ({
  job: `job-${String(issue)}`,
  label: 'passed',
  passed: true,
  reason: `The text of ${String(issue)} names the test run.`,
  repo: 'acme/app',
  issue,
  pr: null,
}));

// The answers of the checks' routes over the state they change.
const checkAnswers = (elsewhere: string[] = []): Answers => {
  let scorers = [check('tests-run', 'script', 0), check('verbosity', 'rubric', 12_000)];
  let off: string[] = [];
  const settings = () => ({
    ...settingsRead,
    values: { ...settingsRead.values, user: { ...settingsRead.values.user, scoring: { off } } },
  });
  const edit = (name: string, change: object) =>
    (scorers = scorers.map((one) => (one.name === name ? { ...one, ...change } : one)));
  return {
    'GET /api/checks': () => {
      const read = {
        scorers: scorers.map((one) => ({ ...one, on: !off.includes(one.name) })),
        off,
        only: null,
        problems: [],
      };
      // Another window switches these off once this page has read the checks.
      off = [...new Set([...off, ...elsewhere])];
      return [200, read];
    },
    'GET /api/settings': () => [200, settings()],
    'POST /api/settings': (request) => {
      off = z.array(z.string()).parse(bodyOf(request)['value'] ?? []);
      return [200, settings()];
    },
    'POST /api/checks': (request) => {
      const name = String(bodyOf(request)['name']);
      scorers = [...scorers, { ...check(name, 'rubric', 9000), from: 'yours' }];
      return written();
    },
    'POST /api/checks/copy': (request) => {
      edit(String(bodyOf(request)['name']), { from: 'yours', replaces: true });
      return written();
    },
    'POST /api/checks/reset': (request) => {
      edit(String(bodyOf(request)['name']), { from: 'built-in', replaces: false });
      return written();
    },
    'GET /api/checks/trial': () => [200, { tokens: 90_000, jobs: [{ job: 'a' }, { job: 'b' }], problems: [] }],
    'POST /api/checks/trial': () => [200, { rows: trialRows, problems: [] }],
  };
};

const checksOn = async (page: Page, elsewhere?: string[]) => {
  const sent = postsOf(page);
  await viewWith(page, { ...kaizenAnswers, ...checkAnswers(elsewhere) }, '/kaizen?tab=checks');
  return { panel: page.getByRole('main'), sent };
};

test('kaizen checks: a check is added from a sentence, shows its cost, is tried without a saved score and switched on', async ({
  page,
}) => {
  const { panel, sent } = await checksOn(page);
  await panel.getByRole('button', { name: 'Add a check' }).click();
  await page.getByRole('button', { name: 'The pull request says how it was tested' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const name = 'the-pull-request-says-how-it-was-tested';
  const detail = page.getByRole('dialog', { name });
  await expect(detail).toContainText('about 90K input tokens. No score is saved.');
  await detail.getByRole('button', { name: 'Try it' }).click();
  await expect(detail.getByRole('status')).toHaveText('You agree with 2 of 2 (100%)');
  await expect(detail).toContainText('The text of 42 names the test run.');
  await detail.getByRole('checkbox', { name: 'Wrong' }).first().check();
  await expect(detail.getByRole('status')).toHaveText('You agree with 1 of 2 (50%)');
  await accessibleInBoth(page);
  await page.keyboard.press('Escape');

  const toggle = panel.getByRole('switch', { name: `Switch on ${name}` });
  await expect(toggle).not.toBeChecked();
  await toggle.click({ force: true });
  const ask = page.getByRole('dialog', { name: `Switch on ${name}` });
  await expect(ask).toContainText('About 90K tokens a week.');
  await ask.getByRole('button', { name: 'Switch on' }).click();
  await expect(toggle).toBeChecked();
  expect(sent).toEqual([
    ['/api/settings', { path: ['scoring', 'off'], scope: 'user', value: [name] }],
    ['/api/checks', { name, sentence: 'The pull request says how it was tested', partly: false }],
    ['/api/checks/trial', { name }],
    ['/api/settings', { path: ['scoring', 'off'], scope: 'user', value: null }],
  ]);
});

test('kaizen checks: a script switches without a question, and a copied built-in check returns in one press', async ({
  page,
}) => {
  const { panel, sent } = await checksOn(page);
  const toggle = panel.getByRole('switch', { name: 'Switch on tests-run' });
  await toggle.click({ force: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click({ force: true });
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await panel.getByRole('button', { name: 'verbosity', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'verbosity' });
  await detail.getByRole('button', { name: 'Copy and change' }).click();
  await expect(detail.getByRole('textbox', { name: 'What the model is asked' })).toHaveValue(
    'Grade how the run wrote.',
  );
  await detail.getByRole('button', { name: 'Back to the original' }).click();
  await expect(detail.getByRole('button', { name: 'Copy and change' })).toBeVisible();
  expect(sent.slice(2)).toEqual([
    ['/api/checks/copy', { name: 'verbosity' }],
    ['/api/checks/reset', { name: 'verbosity' }],
  ]);
  await fitsEverywhere(page);
});

test('kaizen checks: a switch keeps a check that another window switched off', async ({ page }) => {
  const { panel, sent } = await checksOn(page, ['verbosity']);
  await panel.getByRole('switch', { name: 'Switch on tests-run' }).click({ force: true });
  await expect(panel.getByRole('switch', { name: 'Switch on verbosity' })).not.toBeChecked();
  expect(sent).toEqual([
    ['/api/settings', { path: ['scoring', 'off'], scope: 'user', value: ['verbosity', 'tests-run'] }],
  ]);
});
