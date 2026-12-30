import { readFile } from 'node:fs/promises';
import { BenchComparison, BenchExport, BenchRunList, BenchShow, BenchShowTry, BenchUse } from '@cedarloom/core';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { ANSWERS } from './showcase-data.ts';
import {
  target,
  accessible,
  type Answers,
  viewWith,
  tasksView,
  recordedRead,
  accessibleInBoth,
  fitsEverywhere,
  fitsPhone,
  fits,
} from './fixtures.ts';
import { unmoved } from './unmoved.ts';
import { featuresOf, settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The recorded run of three setups, the one before it, and its first try.
const benchRuns = BenchRunList.parse(recordedRead('bench-runs.json'));
const ended = BenchShow.parse(recordedRead('bench-show.json'));
const firstTry = BenchShowTry.parse(recordedRead('bench-show-try.json'));
const earlier = BenchShow.parse(recordedRead('bench-show-earlier.json'));
const RUN = '/bench/20261209070000000';
const RUN_API = '/api/bench/runs/20261209070000000';
const diff = recordedRead('bench-diff.json');

// The answers of the pages of a run, whose document `show` gives anew for each read.
const showAnswers = (show: () => BenchShow = () => ended): Answers => ({
  'GET /api/features': () => [200, featuresOf(true, 'user')],
  'GET /api/bench/runs': () => [200, benchRuns],
  'GET /api/bench/diff': () => [200, diff],
  [`GET ${RUN_API}`]: () => [200, show()],
  [`GET ${RUN_API}/tries/1`]: () => [200, firstTry],
  'GET /api/bench/runs/20261208130000000': () => [200, earlier],
});

// The answers of the page that starts a run, with one watched clone and its default suite, whose start adds a running run.
const startAnswers = () => {
  let { runs } = benchRuns;
  return {
    'GET /api/features': () => [200, featuresOf(true, 'user')],
    'GET /api/bench/runs': () => [200, { runs, changed: null, regressions: [] }],
    'GET /api/bench/diff': () => [200, diff],
    'GET /api/watcher/repos': () => [
      200,
      { repos: [{ repo: 'acme/site', workMode: 'active', clone: '/home/me/src/site' }], findings: [] },
    ],
    'GET /api/flows': () => [200, recordedRead('flow-list.json')],
    'GET /api/bench/suites': () => [200, ANSWERS['GET /api/bench/suites']],
    'GET /api/bench/today': () => [200, ANSWERS['GET /api/bench/today']],
    'GET /api/bench/suggested': () => [200, ANSWERS['GET /api/bench/suggested']],
    'POST /api/bench/plan': () => [200, ANSWERS['POST /api/bench/plan']],
    'POST /api/bench/run': () => {
      const [last] = benchRuns.runs;
      if (last !== undefined)
        runs = [{ ...last, started: new Date().toISOString(), ended: null, state: 'running' }, ...benchRuns.runs];
      return [200, { started: true }];
    },
  } satisfies Answers;
};

// The form for a whole suite, behind the switch.
const allOptions = (page: Page): Promise<void> => page.getByRole('switch', { name: 'All options' }).press('Space');

const RUN_FACTS = ['Start', 'End', 'Duration', 'Cost (estimate)', 'Tasks', 'Tries'];
const NAMED = ['Best', 'Cheapest that is as good', 'Fastest that is as good'];

test('the bench view lists every run, and one opens its page: its result in words, the setups against the run before, how clear each measure is, and its place in the chart', async ({
  page,
}) => {
  await viewWith(page, showAnswers(), '/bench');
  const panel = page.getByRole('main');
  await expect(panel.getByText('Changed since the last run: new model Claude Opus 5.6 and your models.')).toBeVisible();
  const rows = panel.getByRole('table').first().locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('default');
  await expect(rows.first()).toContainText('30 of 36');
  await expect(rows.last()).toContainText('Stopped');
  await expect(rows.last()).toContainText('6 of 8');
  await accessibleInBoth(page);
  await fitsPhone(page);
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`${RUN}$`));
  await expect(panel.getByRole('region', { name: 'Recommendation' })).toContainText('Use claude sonnet (medium)');
  await expect(panel.getByRole('term')).toHaveText([...NAMED, ...RUN_FACTS]);
  const measured = panel.getByRole('table', { name: 'The setups, measured' });
  await expect(measured.getByRole('rowheader')).toHaveCount(3);
  await measured.getByRole('button', { name: 'claude opus (high)' }).click();
  await expect(panel.getByRole('region', { name: 'The tries of claude opus (high)' })).toBeVisible();
  await panel.getByRole('button', { name: 'Close the tries of this setup' }).click();
  await expect(panel.getByLabel('Against', { exact: true })).toHaveValue('20261208130000000');
  const against = panel.getByRole('table').nth(1);
  await expect(against.getByRole('row', { name: /^claude opus/ })).toContainText('worse, −8');
  await expect(against.getByRole('row', { name: /^claude sonnet/ })).toContainText('not in that run');
  await fitsEverywhere(page);
  const table = panel.getByRole('table').nth(2);
  const headings = table.getByRole('columnheader');
  await expect(headings.nth(1)).toContainText('Today');
  await expect(headings.nth(2)).toContainText('Recommended');
  await expect(table.getByRole('row', { name: /^Quality/ })).toContainText('Too closeAt least 36 more tries');
  await expect(table.getByRole('row', { name: /^Cost/ }).getByRole('cell')).toHaveText([
    /^\$5\.05/,
    /Best/,
    /^\$3\.11/,
    /^Clear/,
  ]);
  await expect(table.getByRole('row', { name: /^Median time/ })).toHaveCount(0);
  await table.getByRole('button', { name: 'Time', exact: true }).click();
  await expect(table.getByRole('row', { name: /^Median time/ })).toBeVisible();
  await panel.getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
  await accessibleInBoth(page);
  // A stopped run says how far it came.
  await viewWith(page, showAnswers(), '/bench/20261208130000000');
  await expect(page.getByRole('main').getByText('The run stopped after 6 of 8 tries.')).toBeVisible();
});

test('a cell of the task grid opens its tries, and a try opens in the side column with its steps, output and files', async ({
  page,
}) => {
  await viewWith(page, showAnswers(), RUN);
  const panel = page.getByRole('main');
  await expect(
    panel.getByRole('link', { name: /^Retry a failed upload twice with codex gpt-6 \(high\): 0\.00/ }),
  ).toBeVisible();
  await panel
    .getByRole('link', { name: /^Export a survey as CSV with claude opus \(high\): 0\.93, 2 of 2 solved/ })
    .click();
  const tries = panel.getByRole('tabpanel').locator('tbody tr');
  await expect(tries).toHaveCount(2);
  await tries.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`${RUN}/1\\?tab=tries`));
  const side = page.getByRole('complementary', { name: 'Try 1' });
  await expect(side.getByRole('heading', { name: 'Export a survey as CSV' })).toBeVisible();
  await expect(side.getByText('The judge says: Does what the task asks', { exact: false })).toBeVisible();
  // Its steps, output and files, one below the other.
  await expect(side.getByRole('listitem').first()).toContainText('Check 1');
  await expect(side.getByRole('region', { name: 'Output of the checks' })).toContainText('9 passed');
  await expect(side.getByRole('region', { name: 'Changes' })).toContainText('+export const toCsv');
  await expect(side.getByRole('region', { name: 'Log' })).toContainText('All 9 tests pass.');
  // From the top: scrolled to the grid, the chart's axis lies half under the bar that stays on top.
  await panel.getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await side.press('Escape');
  await expect(side).toBeHidden();
  await expect(page).toHaveURL(/tab=tries/);
  // A try that does not count says why, and that its files were deleted.
  const lost: BenchShowTry = {
    ...firstTry,
    try: {
      ...firstTry.try,
      state: 'limit',
      uncounted: 'limit',
      error: 'usage limit reached',
      score: null,
      kept: 'deleted',
      output: null,
      changes: null,
      log: null,
    },
  };
  await viewWith(page, { ...showAnswers(), [`GET ${RUN_API}/tries/1`]: () => [200, lost] }, `${RUN}/1`);
  const uncounted = page.getByRole('complementary', { name: 'Try 1' });
  await expect(
    uncounted.getByText('Not counted: its agent reached the usage limit or was signed out. usage limit reached'),
  ).toBeVisible();
  // Once each for the output, the changes and the log.
  await expect(uncounted.getByText('The files of this try were deleted', { exact: false })).toHaveCount(3);
  await accessible(page);
});

// The run before its first try: every setup and task of the plan, and no value yet.
const begun: BenchShow = {
  ...ended,
  run: { ...ended.run, state: 'running', ended: null, tries: 0, solved: 0, tokens: 0, usd: null },
  advice: { kind: 'alone', setup: null, reason: null, measure: null, value: null, other: null },
  setups: ended.setups.map(({ setup, configuration }) => ({
    setup,
    configuration,
    state: 'waiting',
    tries: 0,
    msLeft: null,
    unbeaten: false,
    worse: false,
    today: false,
    models: [],
    reviewModels: [],
    cedarloom: null,
    agentVersions: [],
  })),
  tasks: ended.tasks.map(({ task, cells }) => ({
    task,
    heading: null,
    risk: null,
    size: null,
    language: null,
    cells: cells.map(({ setup, planned }) => ({ setup, planned, tries: [], counted: 0, solved: 0, score: null })),
  })),
  parts: ended.parts.map(({ by, name, groups, measures }) => ({
    by,
    name,
    groups,
    setups: [],
    measures: measures.map(({ key, group, unit, better }) => ({
      key,
      group,
      unit,
      better,
      best: null,
      verdict: null,
      more: null,
      setups: [],
    })),
  })),
  tries: [],
};

const topsOf = (parts: readonly Locator[]) => Promise.all(parts.map(async (part) => (await part.boundingBox())?.y));

test('a running bench fills in without moving the page, and stops once confirmed', async ({ page }) => {
  let shown = begun;
  let stops = 0;
  await page.clock.install({ time: new Date('2026-12-09T09:00:00.000Z') });
  await viewWith(
    page,
    {
      ...showAnswers(() => shown),
      [`POST ${RUN_API}/stop`]: () => {
        stops += 1;
        return [200, { output: 'stopped\n' }];
      },
    },
    RUN,
  );
  const panel = page.getByRole('main');
  await expect(panel.getByText('Not decided yet')).toBeVisible();
  await expect(panel.getByText('The bench still runs: 0 of 36 tries ended', { exact: false })).toBeVisible();
  const rows = panel.getByRole('table', { name: 'The setups, measured' }).getByRole('rowheader');
  const parts = [
    rows.first(),
    rows.last(),
    panel.getByRole('heading', { name: 'How the setups compare' }),
    panel.getByRole('tablist'),
    panel.getByText('Each cell: the mean score', { exact: false }),
  ];
  const before = await topsOf(parts);
  shown = { ...ended, run: { ...ended.run, state: 'running', ended: null } };
  await page.clock.runFor(16_000);
  await expect(rows.first()).toContainText('claude opus (high)');
  await expect(panel.getByText('The bench still runs: 36 of 36 tries ended', { exact: false })).toBeVisible();
  expect(await topsOf(parts)).toEqual(before);
  await panel.getByRole('button', { name: 'Stop' }).click();
  const ask = page.getByRole('dialog', { name: 'Stop' });
  await expect(ask).toContainText('Its ended tries stay');
  expect(stops).toBe(0);
  shown = ended;
  await ask.getByRole('button', { name: 'Stop' }).click();
  await expect(panel.getByRole('button', { name: 'Run again' })).toBeVisible();
  expect(stops).toBe(1);
  await expect(panel.getByRole('region', { name: 'Recommendation' })).toContainText('Use claude sonnet (medium)');
  await expect(panel.getByText('Stopping…')).toHaveCount(0);
  expect(await topsOf(parts)).toEqual(before);
});

test('an ended run runs again or is scored again once confirmed, and leads to its comparison with others', async ({
  page,
}) => {
  const sent: unknown[] = [];
  const at = `POST ${RUN_API}`;
  await viewWith(
    page,
    {
      ...showAnswers(),
      [`${at}/again`]: (request) => {
        sent.push(['again', request.postDataJSON()]);
        return [200, { started: true }];
      },
      [`${at}/rescore`]: (request) => {
        sent.push(['rescore', request.postDataJSON()]);
        return [409, { code: 'bench.running', params: { suite: 'default', started: '2026-12-10T07:00:00.000Z' } }];
      },
    },
    RUN,
  );
  const panel = page.getByRole('main');
  await panel.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByRole('dialog')).toContainText('36 tries');
  await page.getByRole('dialog').getByRole('button', { name: 'Run again' }).click();
  await expect(panel.getByText('Started, see all runs.')).toBeVisible();
  await panel.getByRole('button', { name: 'Score again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Score again' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await accessible(page);
  await page.keyboard.press('Escape');
  const body = { repo: 'larkspur-studio/field-notes' };
  expect(sent).toEqual([
    ['again', body],
    ['rescore', body],
  ]);
  await panel.getByRole('link', { name: 'Compare with another run' }).click();
  await expect(panel.getByRole('heading', { name: 'Compare runs and files' })).toBeInViewport();
  await expect(panel.locator('#bench-compare').getByText('default, Dec 9, 2026', { exact: false })).toBeInViewport();
});

test('a run is saved as a file: its whole text first, and with titles the warning that they can hold names', async ({
  page,
}) => {
  const file = BenchExport.parse(recordedRead('bench-export.json'));
  const asked: (string | null)[] = [];
  await viewWith(page, { ...showAnswers(), [`GET ${RUN_API}/export`]: () => [200, file] }, RUN);
  page.on('request', (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === `${RUN_API}/export`) asked.push(searchParams.get('titles'));
  });
  await page.getByRole('button', { name: 'Save as file' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('This is the whole file.');
  await dialog.getByRole('switch', { name: "Add the tasks' titles" }).click();
  await expect(dialog).toContainText('Titles can hold names');
  await expect(dialog).toContainText('Fix list 1');
  expect([...new Set(asked)]).toEqual(['without', 'with']);
  await accessible(page);
  const saving = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Save this file' }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe('cedarloom-bench-20261209070000000.json');
  expect(JSON.parse(await readFile(await saved.path(), 'utf8'))).toEqual(file);
});

test('runs and files compare in one table, and in one each with a warning where their tasks differ', async ({
  page,
}) => {
  const same = BenchComparison.parse(recordedRead('bench-compare.json'));
  let answer: BenchComparison = same;
  let sent: unknown;
  await viewWith(
    page,
    {
      ...showAnswers(),
      'POST /api/bench/compare': (request) => {
        sent = request.postDataJSON();
        return [200, answer];
      },
    },
    '/bench',
  );
  const panel = page.getByRole('main');
  const compare = panel.getByRole('button', { name: 'Compare', exact: true });
  await expect(compare).toBeDisabled();
  await panel.getByLabel('Your runs').click();
  await page.getByRole('listbox').getByRole('option').first().click();
  await page.keyboard.press('Escape');
  const chosen = async (name: string, body: string): Promise<void> => {
    const choosing = page.waitForEvent('filechooser');
    await panel.getByLabel('Files', { exact: true }).click();
    await (await choosing).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
  };
  await chosen('notes.json', '[]');
  await compare.click();
  await expect(panel.getByText('notes.json is no file saved from a bench run.')).toBeVisible();
  const file = recordedRead('bench-export.json');
  await chosen('colleague.json', JSON.stringify(file));
  await compare.click();
  await expect(panel.getByText('The tasks are the same, so the numbers can be compared.')).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ hasText: 'colleague.json' })).toBeVisible();
  expect(sent).toEqual({ runs: ['20261209070000000'], files: [file] });
  await accessible(page);
  const [part] = same.parts;
  if (part === undefined) throw new Error('the recorded comparison has no part');
  answer = { ...same, tasks: 'different', parts: [part, { ...part, name: 'file 2' }] };
  await compare.click();
  await expect(panel.getByText('The tasks differ, so the numbers cannot be compared.', { exact: false })).toBeVisible();
  await expect(panel.getByRole('heading', { name: '2. colleague.json' })).toBeVisible();
});

test('Add to bench picks a suite and scope, shows why the task is a candidate, and adds it with cedarloom bench add', async ({
  page,
}) => {
  let sent: unknown;
  const asked: string[] = [];
  const suites = [
    { name: 'smoke', scope: 'user' },
    { name: 'ui', scope: 'project' },
  ];
  const candidate = {
    file: '/home/owner/src/site/.cedarloom/bench/ui.json',
    kind: 'feat',
    size: null,
    checks: ['pnpm exec vitest run src/footer.test.ts', 'pnpm run build'],
    reason: 'first try, score 0.92, merged 2026-12-10',
  };
  const panel = await tasksView(page, {
    'GET /api/bench/suites': () => [200, { suites, findings: [] }],
    'GET /api/bench/candidate': () => [200, candidate],
    'POST /api/bench/add': () => [200, { output: 'added acme/site#7 to the ui suite\n' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
    const { pathname, search } = new URL(request.url());
    if (pathname === '/api/bench/candidate') asked.push(new URLSearchParams(search).toString());
  });
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await panel.getByRole('button', { name: 'Add to bench' }).click();
  const suite = panel.getByLabel('Suite', { exact: true });
  await expect(suite.locator('option')).toHaveText(['default', 'smoke', 'ui', 'New suite']);
  await suite.selectOption('ui');
  await expect(panel.getByRole('radio', { name: /^Project/ })).toBeChecked();
  await expect(panel.getByText('Adds the task to /home/owner/src/site/.cedarloom/bench/ui.json.')).toBeVisible();
  await expect(panel.getByText('Kind: feat. Size: none.')).toBeVisible();
  await expect(panel.getByText('Why it is a candidate: first try, score 0.92, merged 2026-12-10.')).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ has: page.locator('code') })).toHaveText(candidate.checks);
  expect(asked).toContain('issue=acme%2Fsite%237&suite=ui&scope=project');
  await accessible(page);
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(panel.getByText('added acme/site#7 to the ui suite')).toBeVisible();
  expect(sent).toEqual({ issue: 'acme/site#7', suite: 'ui', scope: 'project' });
  await expect(suite).toBeHidden();
});

// What the run below starts with: today's setup beside one with settings of its own, on the medium tasks.
const PICKED = {
  repo: 'acme/site',
  suite: 'default',
  tasks: ['larkspur-studio/tidepool-api#61', 'larkspur-studio/tidepool-api#64'],
  configs: [
    { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
    {
      agent: 'claude',
      model: 'sonnet',
      effort: 'medium',
      variant: 'full',
      flow: 'builtin/implement-review',
      tokenCap: 900_000,
      settings: {
        models: { verify: [{ agent: 'claude', model: 'opus', effort: 'high' }] },
        rules: { extra: '/home/me/rules.md' },
        flow: {
          gates: { fixRounds: 2, criticalFixRounds: 2 },
        },
      },
    },
  ],
  k: 3,
};

// Gives a setup a checker, fix rounds, rule texts and a token limit of its own.
const setOthers = async (page: Page, setup: Locator): Promise<void> => {
  await setup.getByRole('button', { name: 'Other settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Other settings: Setup 2' });
  await dialog.getByRole('checkbox', { name: 'Another model checks the fixes' }).check();
  await dialog.getByLabel('Fix rounds after a review (0 to 5)').fill('2');
  await dialog.getByLabel('File with your rule texts').fill('/home/me/rules.md');
  await dialog.getByLabel('Token limit per try').fill('900000');
  await accessible(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
};

test("a run starts with today's setup beside others, once its tries, tokens, cost and time show, and waits while it runs", async ({
  page,
}) => {
  const bodies: { path: string; body: unknown }[] = [];
  await viewWith(page, startAnswers(), '/bench');
  page.on('request', (request) => {
    if (request.method() === 'POST')
      bodies.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  const panel = page.getByRole('main');
  await panel.getByRole('link', { name: 'Start a run' }).click();
  await expect(page).toHaveURL(/\/bench\/start$/);
  await allOptions(page);
  const today = panel.getByRole('row', { name: "Today's setup" });
  await expect(today).toContainText('claude opus');
  await expect(today.getByLabel('Flow')).toBeDisabled();
  const plan = page.getByRole('complementary', { name: 'This run' });
  await expect(plan.getByText('$61.40', { exact: true })).toBeVisible();
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await panel.getByRole('button', { name: 'Remove: Setup 3' }).click();
  const second = panel.getByRole('row', { name: 'Setup 2' });
  await second.getByLabel('Flow').selectOption('builtin/implement-review');
  await setOthers(page, second);
  await panel.getByRole('checkbox', { name: 'High (2 of 2)' }).uncheck();
  await panel.getByRole('checkbox', { name: 'Sign in with a passkey' }).uncheck();
  await unmoved(page, async () => {
    await panel.getByLabel('Tries per task').fill('3');
    await expect(plan.getByText(/tries, about \$61\.40/)).toBeVisible();
  });
  const start = panel.getByRole('button', { name: 'Start', exact: true });
  await start.press('Enter');
  await expect(plan.getByText(/^Start \d+ tries for about \$61\.40\?$/)).toBeVisible();
  // The focus is on Cancel, so a second Enter starts nothing.
  await page.keyboard.press('Enter');
  await expect(start).toBeFocused();
  expect(bodies.filter(({ path }) => path === '/api/bench/run')).toEqual([]);
  await start.press('Enter');
  await plan.getByRole('button', { name: 'Start the run' }).press('Enter');
  await expect(panel.getByText('The suite default has been running since', { exact: false })).toBeVisible();
  await expect(start).toBeDisabled();
  expect(bodies.at(-1)).toEqual({ path: '/api/bench/run', body: PICKED });
});

test('models of two agents are added with one tap each and marked in the list, none twice, also by keyboard at 390 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await viewWith(page, startAnswers(), '/bench/start');
  await allOptions(page);
  const panel = page.getByRole('main');
  const setups = panel.getByRole('table').getByRole('row', { name: /setup/i });
  await expect(setups).toHaveCount(3);
  const open = panel.getByRole('button', { name: 'Add models' });
  await open.scrollIntoViewIfNeeded();
  const list = page.getByRole('dialog', { name: 'Add models' });
  await unmoved(page, async () => {
    await open.press('Enter');
    await expect(list).toBeVisible();
  });
  const at = (agent: string, model: string, effort: string) =>
    list
      .getByRole('group', { name: agent })
      .getByRole('group', { name: model })
      .getByRole('button', { name: effort, exact: true });
  // What is a setup already is marked.
  await expect(at('Claude', 'opus', 'high')).toHaveAttribute('aria-pressed', 'true');
  await at('Claude', 'sonnet', 'high').click();
  await at('Codex', 'gpt-6', 'medium').press('Space');
  await expect(at('Claude', 'sonnet', 'high')).toHaveAttribute('aria-pressed', 'true');
  await expect(at('Codex', 'gpt-6', 'medium')).toHaveAttribute('aria-pressed', 'true');
  // A model typed as a setup already is cannot be added again.
  const typed = list.getByRole('group', { name: 'Another model' });
  await typed.getByLabel('Model').fill('opus');
  await typed.getByLabel('Effort').selectOption('high');
  await expect(typed.getByRole('button', { name: 'Add' })).toBeDisabled();
  await accessible(page);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(setups).toHaveCount(5);
  await fitsPhone(page);
  // A second tap takes it out; today's own comes back as today's.
  await open.click();
  await at('Claude', 'sonnet', 'high').click();
  await at('Claude', 'opus', 'high').click();
  await at('Claude', 'opus', 'high').click();
  await page.keyboard.press('Escape');
  await expect(setups).toHaveCount(4);
  await expect(panel.getByRole('row', { name: "Today's setup" })).toContainText('claude opus');
  await expect(panel.getByRole('button', { name: "Add today's setup" })).toBeDisabled();
});

test('the suggested tasks go into the suite one by one, and one that is refused says why', async ({ page }) => {
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      ...startAnswers(),
      'POST /api/bench/add': (request) => {
        sent.push(request.postDataJSON());
        return sent.length === 1
          ? [200, { output: 'added\n' }]
          : [409, { code: 'bench.running', params: { suite: 'default', started: '2026-12-10T07:00:00.000Z' } }];
      },
    },
    '/bench/start',
  );
  await allOptions(page);
  const panel = page.getByRole('main');
  await panel.getByRole('checkbox', { name: 'feat(map): Show the tide at a tapped spot' }).check();
  await panel.getByRole('checkbox', { name: 'fix(table): Keep the header while the list scrolls' }).check();
  await panel.getByRole('button', { name: 'Add to bench' }).click();
  await expect(panel.getByText('Added 1 task to the suite default.')).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText('larkspur-studio/tidepool-api#81: ');
  await expect(panel.getByRole('checkbox', { name: 'feat(map): Show the tide at a tapped spot' })).toHaveCount(0);
  expect(sent).toEqual([
    { issue: 'larkspur-studio/tidepool-api#88', suite: 'default', scope: 'user' },
    { issue: 'larkspur-studio/tidepool-api#81', suite: 'default', scope: 'user' },
  ]);
});

// The one-task form, with what it posts.
const oneTask = async (page: Page, answers: Answers = {}): Promise<{ path: string; body: unknown }[]> => {
  const sent: { path: string; body: unknown }[] = [];
  await viewWith(
    page,
    { ...startAnswers(), 'POST /api/bench/add': () => [200, { output: 'added\n' }], ...answers },
    '/bench/start',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  return sent;
};
const RECORDED = 'feat(map): Show the tide at a tapped spot';
const UNRECORDED = 'fix(table): Keep the header while the list scrolls';

test('a run starts from one finished task and another risk level without typing, and adds the task to the suite', async ({
  page,
}) => {
  const sent = await oneTask(page);
  const panel = page.getByRole('main');
  // It reloads the page, so before the picks.
  await fitsEverywhere(page);
  await panel.getByRole('radio', { name: RECORDED }).check();
  await expect(panel.getByRole('button', { name: /^As medium risk/ })).toBeDisabled();
  await panel.getByRole('button', { name: /^As low risk/ }).click();
  await accessibleInBoth(page);
  await fitsPhone(page);
  const plan = page.getByRole('complementary', { name: 'This run' });
  await plan.getByRole('button', { name: 'Start', exact: true }).click();
  await plan.getByRole('button', { name: 'Start the run' }).click();
  await expect(panel.getByText('The suite default has been running since', { exact: false })).toBeVisible();
  const issue = 'larkspur-studio/tidepool-api#88';
  expect(sent).toEqual([
    { path: '/api/bench/add', body: { issue, suite: 'default', scope: 'user' } },
    {
      path: '/api/bench/run',
      body: {
        repo: 'acme/site',
        suite: 'default',
        tasks: [issue],
        configs: [
          { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
          { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
        ],
        k: 2,
      },
    },
  ]);
});

test('"As it ran" shows the recorded setup of the picked task, and says so when none is recorded', async ({ page }) => {
  await oneTask(page);
  const panel = page.getByRole('main');
  const first = page
    .getByRole('complementary', { name: 'This run' })
    .getByRole('list', { name: 'Setups to compare' })
    .getByRole('listitem')
    .first();
  await panel.getByRole('radio', { name: RECORDED }).check();
  await expect(first).toContainText('claude opus (high)');
  await panel.getByRole('radio', { name: UNRECORDED }).check();
  await expect(first).toContainText('No setup is recorded for this task.');
});

test('four models at three efforts take seven presses of a key', async ({ page }) => {
  const models = ['opus', 'sonnet', 'haiku', 'fable'].map((model) => ({ agent: 'claude', model }));
  await oneTask(page, {
    'GET /api/bench/today': () => [
      200,
      {
        suite: 'default',
        today: null,
        levels: { low: null, medium: null, high: null, critical: null },
        models,
        efforts: { claude: ['low', 'medium', 'high'] },
        k: 2,
        prices: [],
      },
    ],
  });
  const table = page.getByRole('main').getByRole('table', { name: 'Claude' });
  const cell = (model: string, effort: string) =>
    table.getByRole('button', { name: new RegExp(`^claude ${model} \\(${effort}\\):`) });
  // oxlint-disable-next-line no-await-in-loop -- one press after another
  for (const effort of ['low', 'medium', 'high']) await cell('opus', effort).press('Enter');
  // oxlint-disable-next-line no-await-in-loop -- one press after another
  for (const model of ['sonnet', 'haiku', 'fable']) await cell(model, 'low').press('Enter');
  await page.getByRole('button', { name: 'Same efforts for every picked model' }).press('Enter');
  await expect(page.getByRole('complementary', { name: 'This run' })).toContainText('12 of 20 setups');
  await fitsPhone(page);
});

test('Use for builds shows each setting now and then, warns where the data is thin, sets them once confirmed, says from when and undoes it', async ({
  page,
}) => {
  let sent: unknown;
  const written: unknown[] = [];
  const use = BenchUse.parse(ANSWERS[`GET ${RUN_API}/use`]);
  await viewWith(
    page,
    {
      ...showAnswers(),
      [`GET ${RUN_API}/use`]: () => [200, use],
      [`POST ${RUN_API}/use`]: (request) => {
        sent = request.postDataJSON();
        return [200, { ...use, set: [] }];
      },
      'GET /api/settings': () => [200, settingsRead],
      'POST /api/settings': (request) => {
        written.push(request.postDataJSON());
        return [200, settingsRead];
      },
    },
    RUN,
  );
  await page.getByRole('main').getByRole('button', { name: 'Use for builds' }).click();
  const dialog = page.getByRole('dialog', { name: 'Use for builds' });
  await expect(dialog.getByRole('region', { name: 'Medium' })).toContainText(
    'claude opus (high) → claude sonnet (medium), codex gpt-6 (high) for size XS',
  );
  await expect(dialog.getByRole('region', { name: 'High' })).toContainText('Too little data to be sure');
  await accessibleInBoth(page);
  expect(sent).toBeUndefined();
  await dialog.getByRole('button', { name: 'Set these' }).click();
  await expect(
    page.getByRole('main').getByText(/^Set in your user config\. Builds started from .+ on use it\.$/),
  ).toBeVisible();
  expect(sent).toEqual({ repo: 'larkspur-studio/field-notes', set: use.set });
  await page.getByRole('button', { name: 'Undo: Use for builds' }).click();
  await expect(page.getByRole('main').getByText('Taken back.', { exact: false })).toBeVisible();
  expect(written).toHaveLength(use.set.length);
  expect(written[0]).toMatchObject({ path: use.set[0]?.key.split('.'), scope: 'user' });
});

// No suite yet, and a task the watcher's log holds no merge of.
const noSuite = {
  'GET /api/bench/suites': () => [200, { suites: [], findings: [] }],
  'GET /api/bench/candidate': () => [
    200,
    { file: '/home/owner/bench/nightly.json', kind: null, size: 'M', checks: ['true'], reason: null },
  ],
} satisfies Answers;

test('a finished task is scored from its row menu and added to the bench there or into a new suite', async ({
  page,
}) => {
  let sent: unknown;
  const panel = await tasksView(page, {
    ...noSuite,
    'POST /api/bench/add': (request) => {
      sent = request.postDataJSON();
      return [200, { output: 'added acme/site#7 to the default suite\n' }];
    },
    'GET /api/score/estimate': () => [200, recordedRead('score-estimate.json')],
  });
  const more = panel.getByRole('button', { name: 'More for acme/site#7' });
  await more.click();
  await page.getByRole('menuitem', { name: 'Add to bench' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('added acme/site#7 to the default suite')).toBeVisible();
  expect(sent).toEqual({ issue: 'acme/site#7', suite: 'default', scope: 'user' });
  await accessible(page);
  await page.keyboard.press('Escape');
  await more.click();
  await page.getByRole('menuitem', { name: 'Score' }).click();
  await expect(page.getByRole('dialog').getByText('Score acme/site#7?', { exact: false })).toBeVisible();
  // A new suite is taken once its name is valid.
  const tasks = await tasksView(page, {
    ...noSuite,
    'POST /api/bench/add': () => [200, { output: 'added acme/site#7 to the nightly suite\n' }],
  });
  let named: unknown;
  page.on('request', (request) => {
    if (request.method() === 'POST') named = request.postDataJSON();
  });
  await tasks.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  await tasks.getByRole('button', { name: 'Add to bench' }).click();
  await tasks.getByLabel('Suite', { exact: true }).selectOption({ label: 'New suite' });
  const add = tasks.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  const name = tasks.getByLabel('Name of the new suite');
  await name.fill('-x');
  await name.blur();
  await expect(tasks.getByText('A suite name starts with a letter or digit')).toBeVisible();
  await expect(add).toBeDisabled();
  await name.fill('nightly');
  await name.press('Enter');
  await expect(
    tasks.getByText("The watcher's task log holds no merge of this task, so it has no tries or score."),
  ).toBeVisible();
  await add.click();
  await expect(tasks.getByText('added acme/site#7 to the nightly suite')).toBeVisible();
  expect(named).toEqual({ issue: 'acme/site#7', suite: 'nightly', scope: 'user' });
});

test('Score action shows the estimated tokens and starts nothing until confirmed', async ({ page }) => {
  const posted: unknown[] = [];
  const estimated: string[] = [];
  const panel = await tasksView(page, {
    'GET /api/score/estimate': () => [200, recordedRead('score-estimate.json')],
    'POST /api/score': () => [200, { output: 'acme-site-7-1: efficiency efficient (1, passed): Clean.\n' }],
  });
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    if (request.method() === 'GET' && pathname === '/api/score/estimate')
      estimated.push(new URLSearchParams(search).toString());
    if (request.method() === 'POST' && pathname === '/api/score') posted.push(request.postDataJSON());
  });
  await panel.getByRole('button', { name: 'Export hangs on an empty page' }).press('Enter');
  const score = panel.getByRole('button', { name: 'Score', exact: true });
  await score.click();
  await expect(
    panel.getByText('Score acme/site#7? Estimated input tokens: 21K (output tokens are not counted).'),
  ).toBeVisible();
  await expect(panel.getByText('acme-site-7-1: efficiency, procedure-compliance (14.2K tokens)')).toBeVisible();
  await expect(panel.getByText('acme-site-7-2: efficiency (6.8K tokens)')).toBeVisible();
  expect(estimated).toEqual(['task=acme%2Fsite%237']);
  expect(posted).toEqual([]);
  await accessible(page);
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(score).toBeFocused();
  expect(posted).toEqual([]);
  await score.click();
  await panel.getByRole('button', { name: 'Run score', exact: true }).click();
  await expect(panel.getByText('acme-site-7-1: efficiency efficient (1, passed): Clean.')).toBeVisible();
  expect(posted).toEqual([{ tasks: ['acme/site#7'] }]);
});

test('the Bench view says its feature is off, what it does, and leads to its switch in Settings', async ({ page }) => {
  let on = false;
  const sent: unknown[] = [];
  await viewWith(
    page,
    {
      'GET /api/bench/runs': () => [200, { runs: [], changed: null }],
      'GET /api/features': () => [200, on ? featuresOf(true, 'user') : featuresOf(false, 'default')],
      'GET /api/settings': () => [200, settingsRead],
      'POST /api/features/switch': (request) => {
        sent.push(request.postDataJSON());
        on = true;
        return [200, { ...featuresOf(true, 'user'), findings: [] }];
      },
    },
    '/bench',
  );
  const notice = page.getByRole('group', { name: 'The bench feature is off' });
  const empty = page.getByRole('main').getByText('No bench runs yet.', { exact: false });
  // While off, the notice stands alone in place of the view.
  await expect(notice).toBeVisible();
  await expect(empty).toHaveCount(0);
  await accessibleInBoth(page);
  await notice.getByRole('link', { name: 'Enable in Settings' }).click();
  await expect(page).toHaveURL(/\/settings\/improve\?key=features\.bench$/);
  const bench = page
    .getByRole('group', { name: / features\.bench$/ })
    .getByRole('switch', { name: / features\.bench$/ });
  await bench.click();
  await expect(bench).toBeChecked();
  expect(sent).toEqual([{ feature: 'bench', scope: 'user', on: true }]);
  await page.goBack();
  await expect(empty).toBeVisible();
  await expect(notice).toHaveCount(0);
});

// The recorded run with its three setups told apart by effort until it holds `count`, each a little dearer and better.
const withSetups = (count: number): BenchShow => {
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'none'];
  const copies = Array.from({ length: count }, (_, index) => {
    const from = ended.setups[index % 3];
    if (from === undefined) throw new Error('the recorded run holds three setups');
    const effort = efforts[Math.floor(index / 3)] ?? 'low';
    const setup = `${from.setup} ${index}`;
    return { from, index, copy: { ...from, setup, configuration: { ...from.configuration, effort } } };
  });
  return BenchShow.parse({
    ...ended,
    advice: { ...ended.advice, setup: copies[1]?.copy.setup },
    named: ended.named.map((one) => ({ ...one, setup: copies[1]?.copy.setup })),
    setups: copies.map(({ copy, index }) => ({
      ...copy,
      unbeaten: index < 2,
      worse: index >= count - 2,
      today: false,
    })),
    parts: ended.parts.map((part) => ({
      ...part,
      measures: part.measures.map((measure) => ({
        ...measure,
        setups: copies.map(({ copy, index }) => {
          const value = measure.unit === 'score' ? 0.4 + index / 40 : index + 1;
          return { setup: copy.setup, value, low: value, high: value };
        }),
      })),
    })),
  });
};

test('from seven setups on the result has a chart for pointer and keys, and a ranked table with its worse setups folded', async ({
  page,
}) => {
  await viewWith(
    page,
    showAnswers(() => withSetups(16)),
    RUN,
  );
  const panel = page.getByRole('main');
  const dots = panel.getByRole('group', { name: 'Score against Cost per solved try' }).getByRole('button');
  await expect(dots).toHaveCount(16);
  await dots.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(dots.nth(1)).toBeFocused();
  await dots.last().click();
  await expect(panel.getByRole('region', { name: /^The tries of/ })).toBeVisible();
  const table = panel.getByRole('table', { name: 'The setups, ranked' });
  await expect(table.getByRole('rowheader')).toHaveCount(14);
  await panel.getByRole('button', { name: 'Show them' }).click();
  await expect(table.getByRole('rowheader')).toHaveCount(16);
  await panel.getByLabel('Order of the setups').selectOption({ label: 'Cost per solved try' });
  await expect(table.getByRole('rowheader').first()).toContainText('low');
  await expect(panel.getByRole('heading', { name: 'Did more effort pay off?' })).toBeVisible();
  await accessibleInBoth(page);
  await fitsEverywhere(page, { scan: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await accessible(page);
});

test('a run without a winner says nothing can be concluded, and its settling tries only fill the start page', async ({
  page,
}) => {
  const close: BenchShow = { ...ended, advice: { ...ended.advice, kind: 'close', reason: null } };
  await viewWith(page, { ...startAnswers(), ...showAnswers(() => close) }, RUN);
  const answer = page.getByRole('region', { name: 'Recommendation' });
  await expect(answer).toContainText('Nothing can be concluded yet');
  await expect(answer).toContainText('At least 36 tries in all');
  await accessibleInBoth(page);
  await fitsEverywhere(page, { scan: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await accessible(page);
  await answer.getByRole('button', { name: /^Set up \d tries each$/ }).click();
  await expect(page).toHaveURL(/\/bench\/start$/);
});

test('a bench run names no run by its id, shows each task in full and keeps on the page with text at 200 %', async ({
  page,
}) => {
  await viewWith(page, showAnswers(), RUN);
  const main = page.getByRole('main');
  // The number, risk and size below a task's name.
  const about = main.locator('.bench-task small');
  await expect(about.first()).toBeVisible();
  await expect(main.getByRole('heading', { name: 'What changed' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Setups', exact: true }).click();
  await expect(main).not.toContainText(/\d{17}/);
  await page.getByRole('tab', { name: 'Tasks', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await fits(page);
  expect(
    await about.evaluateAll((lines) =>
      lines.filter((line) => line.scrollWidth > line.clientWidth).map((line) => line.textContent),
    ),
  ).toEqual([]);
  await page.goto(new URL('/bench', target.url).href);
  await expect(main.getByRole('heading', { name: 'What changed' })).toBeVisible();
  await expect(main.getByText('claude/opus/high/full')).toHaveCount(0);
  await expect(main).not.toContainText(/\d{17}/);
});
