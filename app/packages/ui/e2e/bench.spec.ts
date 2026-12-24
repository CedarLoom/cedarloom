import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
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

// The runs of the bench fixture, a bench.jsonl whose runs each follow a line break.
const benchRuns = readFileSync(new URL('../src/fixtures/bench.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .slice(1)
  .map((line): unknown => JSON.parse(line));

// The answers of the Bench view with one watched clone and its default suite, whose run sets the latest suite run running.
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
  let state: object | null = null;
  return {
    'GET /api/bench': () => [200, { runs: [], state, findings: [] }],
    'GET /api/features': () => [200, featuresOf(true, 'user')],
    'GET /api/watcher/repos': () => [
      200,
      { repos: [{ repo: 'acme/site', workMode: 'build', clone: '/home/me/src/site' }], findings: [] },
    ],
    'GET /api/bench/suites': () => [200, { suites, findings: [] }],
    'GET /api/flows': () => [200, recordedRead('flow-list.json')],
    'POST /api/bench/plan': () => [200, plan],
    'POST /api/bench/run': () => {
      state = { suite: 'default', started: '2026-12-19T07:00:00.000Z', running: true, stopped: null };
      return [200, { started: true }];
    },
  } satisfies Answers;
};

test('the bench view names its picks or says the top two are not separable, plots each configuration on the chosen axes and shows another suite', async ({
  page,
}) => {
  await viewWith(
    page,
    {
      'GET /api/bench': () => [200, { runs: benchRuns, state: null, findings: [] }],
      'GET /api/bench/suites': () => [200, ANSWERS['GET /api/bench/suites']],
      'POST /api/bench/plan': () => [200, ANSWERS['POST /api/bench/plan']],
      'GET /api/features': () => [200, featuresOf(true, 'user')],
    },
    '/bench',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByText('31 runs done', { exact: false })).toHaveText(
    '8.6M tokens over 31 runs done in this suite.',
  );
  // The top two differ on one task of three: their paired difference holds 0.
  await expect(panel.getByText('Highest solve rate').locator('..')).toContainText(
    'Not separableclaude/claude-opus-5-5/high/full differs from claude/claude-opus-5-5/high/no-review by 11% on the tasks both ran, and the 95% interval of that difference, -11% to 33%, does not lie above 0.',
  );
  await expect(panel.getByText('Fewest tokens per solved task').locator('..')).toContainText(
    'claude/claude-opus-5-5/high/no-review',
  );
  await expect(panel.getByText('Fewest tokens per run').locator('..')).toContainText(
    'claude/claude-sonnet-5-5/medium/full',
  );
  await expect(
    panel.getByRole('img', { name: 'pass@k against Tokens per solved task per configuration' }),
  ).toBeVisible();
  // A cell opens its runs in a drawer, from the keyboard too, and Escape closes it.
  const cell = panel.getByRole('button', { name: /Runs of acme\/site#7 in claude\/claude-sonnet-5-5\/medium\/full/ });
  await cell.focus();
  await page.keyboard.press('Enter');
  const runs = page.getByRole('dialog', { name: 'Runs of acme/site#7 in claude/claude-sonnet-5-5/medium/full' });
  await expect(runs.locator('tbody tr')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(runs).toBeHidden();
  await expect(panel.getByRole('table').last().locator('tbody tr').last()).toHaveText(
    'claude/claude-opus-5-5/high/full@v0.30.067%–none100%0%525K350K22 min3',
  );
  await accessibleInBoth(page);
  await panel.getByLabel('Horizontal axis').selectOption({ label: 'Wall time per run' });
  await expect(panel.getByRole('img', { name: 'pass@k against Wall time per run per configuration' })).toBeVisible();
  await panel.getByLabel('Suite').selectOption('smoke');
  await expect(panel.getByText('1 run done', { exact: false })).toHaveText('80K tokens over 1 run done in this suite.');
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
      'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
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
      'GET /api/bench': () => [200, { runs: [], state: null, findings: [] }],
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
