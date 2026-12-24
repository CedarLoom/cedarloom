import { readFile } from 'node:fs/promises';
import { BenchComparison, BenchExport, BenchRunList, BenchShow, BenchShowTry } from '@cedarloom/core';
import { expect, type Locator, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { ANSWERS } from './showcase-data.ts';
import {
  target,
  accessible,
  type Answers,
  viewWith,
  accessibleIn,
  tasksView,
  recordedRead,
  accessibleInBoth,
} from './fixtures.ts';
import { USER_CONFIG, featuresOf } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// The recorded run of three setups, the one before it, and its first try.
const benchRuns = BenchRunList.parse(recordedRead('bench-runs.json'));
const ended = BenchShow.parse(recordedRead('bench-show.json'));
const earlier = BenchShow.parse(recordedRead('bench-show-earlier.json'));
const firstTry = BenchShowTry.parse(recordedRead('bench-show-try.json'));
const RUN = '/bench/20261209070000000';
const RUN_API = '/api/bench/runs/20261209070000000';
const EARLIER = '20261208130000000';

// The answers of the pages of a run, whose document `show` gives anew for each read.
const showAnswers = (show: () => BenchShow = () => ended): Answers => ({
  'GET /api/features': () => [200, featuresOf(true, 'user')],
  'GET /api/bench/runs': () => [200, benchRuns],
  [`GET ${RUN_API}`]: () => [200, show()],
  [`GET /api/bench/runs/${EARLIER}`]: () => [200, earlier],
  [`GET ${RUN_API}/tries/1`]: () => [200, firstTry],
});

// The answers of the Bench view with one watched clone and its default suite, whose start adds a running run.
const benchRunAnswers = () => {
  const suites = [
    {
      name: 'default',
      scope: 'user',
      tasks: ['acme/site#7', 'acme/site#9'],
      configurations: [{ agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }],
    },
  ];
  const plan = {
    suite: 'default',
    tasks: ['acme/site#7'],
    configurations: ['claude/sonnet/high/full'],
    k: 2,
    runs: 2,
    estimate: { tokens: 1800, unestimated: ['claude/sonnet/high/full'] },
  };
  let runs: object[] = [];
  return {
    'GET /api/bench/runs': () => [200, { runs }],
    'GET /api/features': () => [200, featuresOf(true, 'user')],
    'GET /api/watcher/repos': () => [
      200,
      { repos: [{ repo: 'acme/site', workMode: 'build', clone: '/home/me/src/site' }], findings: [] },
    ],
    'GET /api/bench/suites': () => [200, { suites, findings: [] }],
    'GET /api/flows': () => [200, recordedRead('flow-list.json')],
    'POST /api/bench/plan': () => [200, plan],
    'POST /api/bench/run': () => {
      runs = [{ ...benchRuns.runs[0], started: new Date().toISOString(), ended: null, state: 'running' }];
      return [200, { started: true }];
    },
  } satisfies Answers;
};

test('the bench view lists every run, and one opens its page: what to use, how clear each measure is, and its place in the chart', async ({
  page,
}) => {
  await viewWith(page, { ...benchRunAnswers(), ...showAnswers() }, '/bench');
  const panel = page.getByRole('main');
  const rows = panel.getByRole('table').first().locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('default');
  await expect(rows.first()).toContainText('30 of 36');
  await expect(rows.last()).toContainText('Stopped');
  await expect(rows.last()).toContainText('6 of 8');
  await accessibleInBoth(page);
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`${RUN}$`));
  await expect(panel.getByRole('region', { name: 'Recommendation' })).toContainText('Use claude sonnet (medium)');
  await expect(panel.getByRole('term')).toHaveText(['Start', 'End', 'Duration', 'Cost (estimate)', 'Tasks', 'Tries']);
  const table = panel.getByRole('table').first();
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
  const chart = panel.getByRole('img', { name: 'Score against Cost per solved try per setup, with likely ranges' });
  await chart.focus();
  await chart.press('Home');
  await expect(page.getByRole('tooltip')).toContainText('claude sonnet (medium): Recommended');
  await expect(page.getByRole('tooltip')).toContainText('$1.25');
  await accessibleInBoth(page);
  await panel.getByLabel('Horizontal axis').selectOption({ label: 'Time per try' });
  await expect(page).toHaveURL(/x=time/);
});

test('a cell of the task grid opens its tries, and a try its checks, changes, findings, measures and log', async ({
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
  await expect(page).toHaveURL(new RegExp(`${RUN}/1$`));
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Export a survey as CSV');
  await expect(panel.getByText('The judge says: Does what the task asks', { exact: false })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Output of the checks' })).toContainText('9 passed');
  await accessibleInBoth(page);
  await panel.getByRole('tab', { name: 'Changes' }).click();
  await expect(panel.getByRole('region', { name: 'Changes' })).toContainText('+export const toCsv');
  await panel.getByRole('tab', { name: 'Measures' }).click();
  await expect(panel.getByRole('row', { name: /^Working time/ })).toBeVisible();
  await panel.getByRole('tab', { name: 'Log' }).click();
  await expect(panel.getByRole('region', { name: 'Log' })).toContainText('All 9 tests pass.');
});

test('a try says why it does not count, and that its files were deleted', async ({ page }) => {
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
  const panel = page.getByRole('main');
  await expect(
    panel.getByText('Not counted: its agent reached the usage limit or was signed out. usage limit reached'),
  ).toBeVisible();
  await expect(panel.getByText('The files of this try were deleted', { exact: false })).toBeVisible();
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
  await expect(panel.getByText('Nothing to compare yet')).toBeVisible();
  const parts = [
    panel.getByRole('heading', { name: 'How the setups compare' }),
    panel.getByRole('heading', { name: 'Score against cost, tokens or time' }),
    panel.getByRole('tablist'),
    panel.getByText('Each cell: the mean score', { exact: false }),
  ];
  const before = await topsOf(parts);
  shown = { ...ended, run: { ...ended.run, state: 'running', ended: null } };
  await page.clock.runFor(16_000);
  await expect(panel.getByRole('region', { name: 'Recommendation' })).toContainText('Use claude sonnet (medium)');
  expect(await topsOf(parts)).toEqual(before);
  await panel.getByRole('button', { name: 'Stop' }).click();
  const ask = page.getByRole('dialog', { name: 'Stop' });
  await expect(ask).toContainText('Its ended tries stay');
  expect(stops).toBe(0);
  shown = ended;
  await ask.getByRole('button', { name: 'Stop' }).click();
  await expect(panel.getByRole('button', { name: 'Run again' })).toBeVisible();
  expect(stops).toBe(1);
  await expect(panel.getByText('Stopping…')).toHaveCount(0);
  expect(await topsOf(parts)).toEqual(before);
});

test('an ended run runs again or is scored again once confirmed, and shows beside another run', async ({ page }) => {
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
  await panel.getByLabel('Compare with another run').selectOption(EARLIER);
  await expect(panel.getByRole('region', { name: 'Recommendation' })).toHaveCount(2);
  await page.reload();
  await expect(panel.getByRole('region', { name: 'Recommendation' })).toHaveCount(2);
  await accessible(page);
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
  await dialog.getByRole('button', { name: 'Save this file' }).click();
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
      ...benchRunAnswers(),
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
  await page.getByRole('option').first().click();
  await page.keyboard.press('Escape');
  const chosen = async (name: string, body: string): Promise<void> => {
    const choosing = page.waitForEvent('filechooser');
    await panel.getByLabel('Files', { exact: true }).click();
    await (await choosing).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
  };
  await chosen('notes.json', '[]');
  await compare.click();
  await expect(panel.getByRole('alert')).toContainText('notes.json is no file saved from a bench run.');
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
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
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

test('the bench Run panel plans the picked tasks and configurations in a clone, starts the run, and waits while a suite runs', async ({
  page,
}) => {
  const bodies: { path: string; body: unknown }[] = [];
  await viewWith(page, benchRunAnswers(), '/bench');
  page.on('request', (request) => {
    if (request.method() === 'POST')
      bodies.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  const panel = page.getByRole('main');
  await panel.getByLabel('Tasks').click();
  await page.getByRole('option', { name: 'acme/site#7' }).click();
  await page.keyboard.press('Escape');
  await panel.getByLabel('Configurations', { exact: true }).selectOption({ label: 'One grade per agent' });
  await panel.getByLabel('Grade').selectOption({ label: 'Fast' });
  await panel.getByRole('checkbox', { name: 'high', exact: true }).check();
  await panel.getByLabel('Runs per task and configuration (k)').fill('2');
  await expect(panel.getByLabel('Flow', { exact: true })).toBeDisabled();
  await panel.getByLabel('Mode').selectOption({ label: 'Flow run' });
  await panel.getByLabel('Flow', { exact: true }).selectOption({ label: 'builtin/implement-review' });
  await panel.getByLabel('Reviewer').fill('codex:gpt-5.6:high');
  await expect(panel.getByText('2 runs: 1 task × 1 configuration × 2.', { exact: false })).toBeVisible();
  await accessible(page);
  await panel.getByRole('button', { name: 'Start run' }).click();
  await expect(panel.getByText('The bench run started.', { exact: false })).toBeVisible();
  await expect(panel.getByText('The suite default has been running since', { exact: false })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start run' })).toBeDisabled();
  expect(bodies.at(-1)).toEqual({
    path: '/api/bench/run',
    body: {
      repo: 'acme/site',
      suite: 'default',
      tasks: ['acme/site#7'],
      configs: [],
      grade: 'fast',
      efforts: ['high'],
      k: 2,
      mode: 'flow',
      flow: 'builtin/implement-review',
      review: 'codex:gpt-5.6:high',
    },
  });
});

test('the bench Compare panel shows per risk class the pick or what would decide it, and applies the suggested change once confirmed', async ({
  page,
}) => {
  let sent: unknown;
  await viewWith(
    page,
    {
      ...benchRunAnswers(),
      'GET /api/bench/promote': () => [200, ANSWERS['GET /api/bench/promote']],
      'POST /api/bench/promote': (request) => {
        sent = request.postDataJSON();
        return [200, ANSWERS['GET /api/bench/promote']];
      },
    },
    '/bench',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByText('Pick: claude/claude-sonnet-5-5/medium/full')).toBeVisible();
  await expect(panel.getByText('At least k = 9 runs per task would decide it.', { exact: false })).toBeVisible();
  await panel.getByRole('button', { name: 'Apply' }).click();
  const confirm = panel.getByRole('group', { name: 'Apply' });
  await accessible(page);
  await confirm.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(panel.getByText('Set the routine models in your user config.')).toBeVisible();
  expect(sent).toEqual({
    repo: 'acme/site',
    suite: 'default',
    risk: 'routine',
    changes: [
      { key: 'models.build.routine', value: [{ agent: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' }] },
    ],
  });
});

test('Add to bench takes a new suite once its name is valid', async ({ page }) => {
  let sent: unknown;
  const panel = await tasksView(page, {
    'GET /api/bench/suites': () => [200, { suites: [], findings: [] }],
    'GET /api/bench/candidate': () => [
      200,
      {
        file: '/home/owner/.config/cedarloom/bench/nightly.json',
        kind: null,
        size: 'M',
        checks: ['true'],
        reason: null,
      },
    ],
    'POST /api/bench/add': () => [200, { output: 'added acme/site#7 to the nightly suite\n' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await panel.getByRole('button', { name: 'Add to bench' }).click();
  await panel.getByLabel('Suite', { exact: true }).selectOption({ label: 'New suite' });
  const add = panel.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  const name = panel.getByLabel('Name of the new suite');
  await name.fill('-x');
  await name.blur();
  await expect(panel.getByText('A suite name starts with a letter or digit')).toBeVisible();
  await expect(add).toBeDisabled();
  await name.fill('nightly');
  await name.press('Enter');
  await expect(
    panel.getByText("The watcher's task log holds no merge of this task, so it has no tries or score."),
  ).toBeVisible();
  await add.click();
  await expect(panel.getByText('added acme/site#7 to the nightly suite')).toBeVisible();
  expect(sent).toEqual({ issue: 'acme/site#7', suite: 'nightly', scope: 'user' });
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
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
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
  expect(estimated).toEqual(['task=acme%2Fsite%237', 'task=acme%2Fsite%237']);
  expect(posted).toEqual([{ tasks: ['acme/site#7'] }]);
  await score.click();
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(score).toBeFocused();
  expect(estimated).toHaveLength(3);
  expect(posted).toHaveLength(1);
});

test('Score action disables confirmation when no job is due for scoring', async ({ page }) => {
  const posted: unknown[] = [];
  const panel = await tasksView(page, {
    'GET /api/score/estimate': () => [200, { task: 'acme/site#7', jobs: [], tokens: 0 }],
    'POST /api/score': () => [200, { output: '' }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/score')
      posted.push(request.postDataJSON());
  });
  await panel.getByRole('button', { name: 'acme/site#7' }).click();
  await panel.getByRole('button', { name: 'Score', exact: true }).click();
  await expect(panel.getByText('Nothing to grade for acme/site#7: no due job needs scoring.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Run score', exact: true })).toBeDisabled();
  expect(posted).toEqual([]);
});

test('the Bench view says its feature is off, what it does, and turns it on in the picked scope once confirmed', async ({
  page,
}) => {
  let sent: unknown;
  let on = false;
  await viewWith(
    page,
    {
      'GET /api/bench/runs': () => [200, { runs: [] }],
      'GET /api/features': () => [200, on ? featuresOf(true, 'user') : featuresOf(false, 'default')],
      'POST /api/features/switch': () => {
        on = true;
        return [200, { ...featuresOf(true, 'user'), findings: [] }];
      },
    },
    '/bench',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  const notice = page.getByRole('group', { name: 'The bench feature is off' });
  const empty = page.getByRole('main').getByText('cedarloom bench run', { exact: true });
  await expect(notice.getByText('cedarloom config set', { exact: false })).toBeHidden();
  // While off, the notice stands alone in place of the view.
  await expect(notice).toBeVisible();
  await expect(empty).toHaveCount(0);
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
  await notice.getByRole('button', { name: 'Enable' }).click();
  await expect(notice.getByRole('radio', { name: /^User/ })).toBeChecked();
  await expect(notice).toContainText(USER_CONFIG);
  const project = notice.getByRole('radio', { name: /^Project/ });
  await expect(project).toBeDisabled();
  await expect(project).toHaveAccessibleDescription(/features\.bench.+project/);
  await notice.getByText('What this does').click();
  await expect(notice.getByText('cedarloom config set --scope user features.bench true')).toBeVisible();
  await notice.getByRole('radio', { name: /^Local/ }).check();
  await expect(notice.getByText('cedarloom config set --scope local features.bench true')).toBeVisible();
  await accessible(page);
  expect(sent).toBeUndefined();
  await notice.getByRole('button', { name: 'Turn it on' }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('main').locator(':focus')).toBeVisible();
  await expect(empty).toBeVisible();
  expect(sent).toEqual({ feature: 'bench', scope: 'local', on: true });
});

test('a feature is off notice shows the reason of a refused change, and disables a scope another layer would undo', async ({
  page,
}) => {
  const reason = 'not written: the loader refuses the result';
  let features = featuresOf(false, 'user');
  await viewWith(
    page,
    {
      'GET /api/bench/runs': () => [200, { runs: [] }],
      'GET /api/features': () => [200, features],
      'POST /api/features/switch': () => [409, { code: 'config.refused', params: { key: 'features.bench', reason } }],
    },
    '/bench',
  );
  const notice = page.getByRole('group', { name: 'The bench feature is off' });
  await notice.getByRole('button', { name: 'Enable' }).click();
  await notice.getByRole('button', { name: 'Turn it on' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('alert')).toContainText(reason);
  await accessible(page);
  features = featuresOf(false, 'local');
  await page.reload();
  await expect(notice).toContainText('local');
  await notice.getByRole('button', { name: 'Enable' }).click();
  const user = notice.getByRole('radio', { name: /^User/ });
  await expect(user).toBeDisabled();
  await expect(user).toHaveAccessibleDescription(/features\.bench.+user.+local/);
  await expect(notice.getByRole('radio', { name: /^Local/ })).toBeChecked();
  await accessible(page);
});
