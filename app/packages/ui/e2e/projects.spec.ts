import { ProjectSettings, SettingsRead, settingFields } from '@cedarloom/core';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  accessibleInBoth,
  type Answers,
  fitsEverywhere,
  question,
  recordedRead,
  target,
  viewLink,
  viewWith,
} from './fixtures.ts';
import { nothingSetUp } from './nothing-set-up.ts';
import {
  agentsRead,
  extensionFixture,
  featuresOf,
  projectAnswers,
  projectRelease,
  settingsRead,
} from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

test('projects: each repository shows its work mode, its one state and its open pull requests, and opens its page', async ({
  page,
}) => {
  await viewWith(page, projectAnswers, '/projects');
  await expect(viewLink(page, 'Projects')).toHaveAttribute('aria-current', 'page');
  const acme = page.getByRole('region', { name: 'acme' });
  await expect(acme.getByRole('row')).toHaveCount(3);
  await expect(acme.getByRole('row', { name: /^app/ }).getByRole('cell')).toHaveText([
    'app',
    /^Build/,
    'Main branch fails',
    '1',
  ]);
  await expect(acme.getByRole('row', { name: /^site/ }).getByRole('cell')).toHaveText([
    'site',
    /^Build/,
    'Needs you: 1 step',
    '0',
  ]);
  await expect(page.getByRole('region', { name: 'beta' }).getByRole('row', { name: /^docs/ })).toContainText(
    'Nothing to do',
  );
  await expect(acme.getByRole('link', { name: 'Settings for all acme projects' })).toHaveAttribute(
    'href',
    '/projects/acme',
  );
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await acme.getByRole('link', { name: 'app', exact: true }).press('Enter');
  await expect(page).toHaveURL(new URL('/projects/acme/app', target.url).href);
  await expect(page.getByRole('heading', { name: 'acme/app', level: 2 })).toBeVisible();
});

test('with nothing set up, Home leads to Projects, which names the command that adds one, and Pull requests the login', async ({
  page,
}) => {
  const main = page.getByRole('main');
  await viewWith(page, nothingSetUp, '/');
  await expect(main.getByText('cedarloom watch add <owner/repo> <path>')).toBeVisible();
  // The command and the two steps after it, and nothing else of Home.
  await expect(main.getByRole('listitem')).toHaveText(['Set the project to Build', 'Mark a ticket ready']);
  await expect(main.locator('#overview-facts, table')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await main.getByRole('link', { name: 'Set the project to Build' }).click();
  await expect(page).toHaveURL(new URL('/projects', target.url).href);
  await expect(main.getByText('cedarloom watch add <owner/repo> <path>')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Copy' }).first()).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await accessibleInBoth(page);
  await viewLink(page, 'Pull requests').click();
  await expect(main.getByText('gh auth login', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await accessibleInBoth(page);
});

test('projects: the menu of a row sets the work mode of its repository', async ({ page }) => {
  let workMode = 'build';
  const sent: unknown[] = [];
  const answered = Promise.withResolvers<void>();
  await viewWith(
    page,
    {
      ...projectAnswers,
      'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/app', workMode, clone: null }], findings: [] }],
      'POST /api/watcher/mode': async (request) => {
        sent.push(request.postDataJSON());
        await answered.promise;
        ({ workMode } = request.postDataJSON());
        return [200, { output: `mode ${workMode} acme/app\n` }];
      },
    },
    '/projects',
  );
  await page.getByRole('button', { name: 'Build: work mode of acme/app' }).click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(4);
  await accessibleInBoth(page);
  await page.getByRole('menuitemradio', { name: /^Fix/ }).click();
  await expect(page.getByRole('button', { name: 'Build: work mode of acme/app' })).toBeFocused();
  answered.resolve();
  await expect(page.getByRole('button', { name: 'Fix: work mode of acme/app' })).toBeFocused();
  expect(sent).toEqual([{ repo: 'acme/app', workMode: 'fix' }]);
  await page.getByRole('button', { name: 'Undo: Work mode of acme/app' }).click();
  await expect(page.getByRole('button', { name: 'Build: work mode of acme/app' })).toBeVisible();
  expect(sent).toEqual([
    { repo: 'acme/app', workMode: 'fix' },
    { repo: 'acme/app', workMode: 'build' },
  ]);
});

test('projects: the mode a failed reread still shows as checked is sent when picked', async ({ page }) => {
  const sent: unknown[] = [];
  const failure = JSON.stringify({ code: 'api.internal', params: {} });
  await viewWith(
    page,
    {
      ...projectAnswers,
      'GET /api/watcher/repos': () => [
        200,
        { repos: [{ repo: 'acme/app', workMode: 'build', clone: null }], findings: [] },
        sent.length === 0 ? {} : { age: '30', 'cedarloom-failure': failure },
      ],
      'POST /api/watcher/mode': (request) => {
        sent.push(request.postDataJSON());
        return [200, { output: '' }];
      },
    },
    '/projects',
  );
  const button = page.getByRole('button', { name: 'Build: work mode of acme/app' });
  await button.click();
  await page.getByRole('menuitemradio', { name: /^Watch/ }).click();
  await expect(button).toHaveAttribute('aria-busy', 'false');
  await button.click();
  // The menu opens on the current mode, so a quick Enter never switches the repository off.
  await expect(page.getByRole('menuitemradio', { name: /^Build/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect
    .poll(() => sent)
    .toEqual([
      { repo: 'acme/app', workMode: 'watch' },
      { repo: 'acme/app', workMode: 'build' },
    ]);
});

// acme/app in one mode, which the page changes: as cedarloom answers, the list leaves it out while it is off.
const oneProject = (start: string) => {
  const held = { workMode: start };
  const answers: Answers = {
    'GET /api/watcher/repos': () => [
      200,
      { repos: held.workMode === 'off' ? [] : [{ repo: 'acme/app', ...held, clone: null }], findings: [] },
    ],
    'POST /api/watcher/mode': (request) => {
      held.workMode = request.postDataJSON().workMode;
      return [200, { output: '' }];
    },
  };
  return { held, answers };
};

test('projects: one set to Off stays in the list, folded under Off, and its menu there brings it back', async ({
  page,
}) => {
  const { held, answers } = oneProject('build');
  const settings = () => ({
    ...settingsRead,
    values: { ...settingsRead.values, user: { watch: { repos: { 'acme/app': { path: '/work/app', ...held } } } } },
  });
  await viewWith(page, { ...projectAnswers, ...answers, 'GET /api/settings': () => [200, settings()] }, '/projects');
  await page.getByRole('button', { name: 'Build: work mode of acme/app' }).click();
  await page.getByRole('menuitemradio', { name: /^Off/ }).click();
  await expect(page.getByRole('status')).toHaveText('app: work mode is Off');
  await expect(page.getByRole('status')).toBeFocused();
  await page.reload();
  const fold = page.getByRole('main').getByRole('button', { name: 'Off 1', exact: true });
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.press('Enter');
  await accessibleInBoth(page);
  await page.getByRole('button', { name: 'Off: work mode of acme/app' }).click();
  await page.getByRole('menuitemradio', { name: /^Watch/ }).click();
  await expect(page.getByRole('region', { name: 'acme' })).toContainText('Watch');
  await expect(fold).toHaveCount(0);
  await fitsEverywhere(page);
});

test('project: a change of the mode on its own page says so with Undo, also to Off, where the page has no more to show', async ({
  page,
}) => {
  const { held, answers } = oneProject('watch');
  await viewWith(page, { ...pageAnswers().answers, ...answers }, '/projects/acme/app');
  const watch = page.getByRole('button', { name: 'Watch: work mode of acme/app' });
  await watch.click();
  await page.getByRole('menuitemradio', { name: /^Off/ }).click();
  await expect(page.getByRole('main')).toContainText('The watcher does not watch acme/app.');
  await page.getByRole('button', { name: 'Undo: Work mode of acme/app' }).click();
  await expect(watch).toBeVisible();
  expect(held.workMode).toBe('watch');
});

// acme is watched as a whole, with a limit for all its projects and one of acme/app alone, unless `reset`.
const configOf = (reset: boolean) => ({
  ...settingsRead,
  values: {
    ...settingsRead.values,
    user: {
      stacks: false,
      watch: {
        owners: {
          acme: { session: 'terminal', maxOpenPullRequests: 8, repos: { 'acme/app': reset ? {} : { maxWorkers: 3 } } },
        },
      },
    },
  },
});
const ENTRY = ['watch', 'owners', 'acme', 'repos', 'acme/app'];
const site = ProjectSettings.parse(extensionFixture('project.json'));
const projectOf = (reset: boolean) => ({
  repo: 'acme/app',
  acts: site.acts,
  settings: {
    ...Object.fromEntries(
      Object.entries(site.settings).map(([name, setting]) => [name, { ...setting, key: [...ENTRY, name] }]),
    ),
    session: { value: 'terminal', layer: 'user', key: [...ENTRY, 'session'] },
    maxWorkers: { value: reset ? 'auto' : 3, layer: reset ? 'default' : 'user', key: [...ENTRY, 'maxWorkers'] },
    maxOpenPullRequests: { value: 20, layer: 'default', key: [...ENTRY, 'maxOpenPullRequests'] },
  },
});

// The answers of acme's pages, with each change `sent`.
const pageAnswers = (): { answers: Answers; sent: unknown[] } => {
  const sent: unknown[] = [];
  let reset = false;
  return {
    sent,
    answers: {
      ...projectAnswers,
      'GET /api/projects/settings': () => [200, projectOf(reset)],
      'POST /api/projects/setting': (request) => {
        sent.push(request.postDataJSON());
        reset = true;
        return [200, { saved: true }];
      },
      'GET /api/settings': () => [200, configOf(reset)],
      'POST /api/settings': (request) => {
        sent.push(request.postDataJSON());
        return [200, configOf(reset)];
      },
      'GET /api/features': () => [200, featuresOf(false, 'default')],
      'GET /api/agents': () => [200, agentsRead],
    },
  };
};

test('project: the overview holds its mode, facts, cost and open work, and one not watched says so', async ({
  page,
}) => {
  const figures = { merges: 2, median: 1.5, parts: { build: 1.5, review: 0, fix: 0, other: 0 } };
  const unit = { ...figures, tenth: null, unmerged: 0, unknown: 0 };
  const units = { usd: unit, tokens: unit };
  const week = { since: '2026-11-16T00:00:00.000Z', changes: [], unsized: 0 };
  await viewWith(
    page,
    {
      ...pageAnswers().answers,
      'GET /api/cost': () => [
        200,
        { weeks: [{ ...week, sizes: { all: units, small: units, large: units } }], repos: ['acme/app'] },
      ],
    },
    '/projects/acme/app',
  );
  await expect(page.getByRole('link', { name: 'All projects' })).toBeFocused();
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Build: work mode of acme/app' })).toBeVisible();
  await expect(main.getByRole('heading', { level: 2 })).toHaveText([
    'acme/app',
    'Who acts',
    'Needs you',
    'In progress',
    'In the queue',
    'Open pull requests',
    'Findings',
  ]);
  await expect(main.getByText('Name the files')).toBeVisible();
  await expect(main.getByText('Add the export').first()).toBeVisible();
  await expect(main.getByText('$1.50')).toBeVisible();
  await expect(main.getByText('6 unreleased commits')).toBeVisible();
  await expect(main.getByRole('link', { name: 'v1.4.0' })).toHaveAttribute('href', projectRelease.url);
  await expect(main.getByRole('link', { name: 'History' })).toHaveAttribute(
    'href',
    /^\/history\?repo=acme(%2F|\/)app$/,
  );
  await expect(main.getByRole('link', { name: 'Cost', exact: true })).toHaveAttribute(
    'href',
    /^\/cost\?repo=acme(%2F|\/)app$/,
  );
  await fitsEverywhere(page);
  await accessibleInBoth(page);
  await page.goto(new URL('/projects/acme/other', target.url).href);
  await expect(page.getByRole('main')).toContainText('The watcher does not watch acme/other.');
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveCount(0);
});

// The keys the page offers a change of, with every group open.
const offered = async (page: Page): Promise<string[]> => {
  const change = page.getByRole('main').getByRole('button', { name: /^Change \S/ });
  await expect(change.first()).toBeVisible();
  return change.evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? '').slice('Change '.length)));
};
// The keys of the schema the scope may set, but models, which have cards of their own, triggers, which have a page, and gates, which
// hide while no flow with a review can run.
const allowed = (scope: 'local' | 'project' | 'owner'): string[] =>
  settingFields(SettingsRead.parse(configOf(false)), scope)
    .filter(({ path }) => path[0] !== 'models' && path[1] !== 'triggers' && path[1] !== 'gates')
    // The project's page names a limit by the setting of the watch entry it narrows.
    .map(({ path }) => path.join('.').replace(/^limits\.(maxWorkers|maxOpenPullRequests)$/, '$1'));
// The keys of the entry at `path` in the user config, but what it watches: the local copy's folder and the repositories.
const entryKeys = (path: readonly string[]): string[] =>
  settingFields(SettingsRead.parse(configOf(false)), 'user').flatMap((field) =>
    field.path.length === path.length + 1 &&
    path.every((key, at) => field.path[at] === key) &&
    !['path', 'repos'].includes(field.path.at(-1) ?? '')
      ? [field.path.at(-1) ?? '']
      : [],
  );
const openGroups = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Flows and triggers/ }).click();
  await page.getByRole('button', { name: /^Models/ }).click();
  await page.getByRole('button', { name: /^Features/ }).click();
  await page.getByRole('button', { name: /^Everything else/ }).click();
  await expect(page.getByRole('main').getByRole('group', { name: 'Review', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('switch', { name: 'guard' })).toBeVisible();
  await expect(page.getByText('Not shown now: Low, Medium, High, Critical.')).toBeVisible();
};

test('project: the settings offer every setting the project may hold, each with where its value comes from', async ({
  page,
}) => {
  const { answers, sent } = pageAnswers();
  await viewWith(page, answers, '/projects/acme/app?tab=settings');
  const main = page.getByRole('main');
  const workers = main.getByRole('group', { name: 'maxWorkers', exact: true });
  await expect(workers).toContainText('Set here, on this machine');
  await expect(main.getByRole('group', { name: 'session', exact: true })).toContainText('From acme');
  await expect(main.getByRole('group', { name: 'workMode', exact: true })).toContainText('Default');
  await openGroups(page);
  const here = new Set(await offered(page));
  expect([...allowed('local'), ...entryKeys(ENTRY)].filter((key) => !here.has(key))).toEqual([]);
  await accessibleInBoth(page);

  await workers.getByRole('button', { name: 'Use the default: maxWorkers' }).press('Enter');
  expect(sent).toEqual([]);
  await question(page).getByRole('button', { name: 'Make the change' }).press('Enter');
  await expect(workers).toContainText('Automatic');
  await expect(workers).toContainText('Default');
  await expect(workers.getByRole('button', { name: 'Use the default: maxWorkers' })).toHaveCount(0);

  await main.getByRole('radio', { name: /^In the repository/ }).check();
  const stacks = main.getByRole('group', { name: 'stacks', exact: true });
  const back = stacks.getByRole('button', { name: 'Use my own setting: stacks' });
  await back.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Then Off applies. No data is deleted.');
  const project = new Set(await offered(page));
  expect(allowed('project').filter((key) => !project.has(key))).toEqual([]);
  await back.press('Enter');
  await expect(question(page)).toContainText('merging');
  expect(sent).toHaveLength(1);
  await question(page).getByRole('button', { name: 'Make the change' }).press('Enter');
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    { repo: 'acme/app', setting: 'maxWorkers', value: null },
    { path: ['stacks'], scope: 'project', value: null },
  ]);
});

test('project: a level typed for it alone is replayed for its own decisions before it is saved', async ({ page }) => {
  const { answers, sent } = pageAnswers();
  const asked: string[] = [];
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/choices/as': (request) => {
        asked.push(new URL(request.url()).search);
        return [
          200,
          { as: 'low', repo: 'acme/app', since: '2026-11-14T15:10:00.000Z', changed: [], same: 5, notReplayable: 0 },
        ];
      },
    },
    '/projects/acme/app?tab=settings',
  );
  const level = page.getByRole('main').getByRole('group', { name: 'autonomy.level', exact: true });
  await level.getByRole('button', { name: 'Change autonomy.level' }).click();
  await level.getByRole('combobox').fill('low');
  await level.getByRole('combobox').press('Enter');
  await expect(question(page).getByRole('region', { name: 'What would have happened?' })).toContainText(
    'With Low, all 5 decisions',
  );
  expect(asked).toEqual(['?as=low&repo=acme%2Fapp']);
  expect(sent).toEqual([]);
});

// Picks what the actions of autonomy on the open page answer for a worker's question at high risk.
const pickHigh = async (page: Page, answer: 'ask' | 'notify'): Promise<void> => {
  const actions = page.getByRole('main').getByRole('group', { name: 'autonomy.actions', exact: true });
  await actions.getByRole('button', { name: 'Change autonomy.actions' }).click();
  await actions.getByRole('combobox', { name: 'Decide worker questions, High' }).selectOption(answer);
  await accessibleInBoth(page);
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('button', { name: 'Undo: autonomy.actions' })).toBeVisible();
};

test('project: the actions of autonomy have their table, for this machine and in the repository', async ({ page }) => {
  const { answers, sent } = pageAnswers();
  await viewWith(page, answers, '/projects/acme/app?tab=settings');
  await pickHigh(page, 'ask');
  await page.getByRole('radio', { name: /^In the repository/ }).check();
  await pickHigh(page, 'ask');
  // The repository only merges less than the level None of this machine, which merges nothing.
  const merges = page.getByRole('combobox', { name: 'Merges by itself' });
  await expect(merges).toHaveValue('none');
  await expect(merges.getByRole('option', { name: 'Low risk' })).toBeDisabled();
  const value = { questions: { high: 'ask' } };
  // The first save's Undo still stands while the second one is on its way.
  await expect
    .poll(() => sent)
    .toEqual([
      { repo: 'acme/app', setting: 'autonomy.actions', value },
      { path: ['autonomy', 'actions'], scope: 'project', value },
    ]);
});

test('organization: the settings and the actions of autonomy hold for all its projects, in its watch entry', async ({
  page,
}) => {
  const { answers, sent } = pageAnswers();
  await viewWith(page, answers, '/projects/acme');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'acme', level: 2 })).toBeVisible();
  const pulls = main.getByRole('group', { name: 'maxOpenPullRequests', exact: true });
  await expect(pulls).toContainText('Set here');
  await openGroups(page);
  const here = new Set(await offered(page));
  expect([...allowed('owner'), ...entryKeys(['watch', 'owners', 'acme'])].filter((key) => !here.has(key))).toEqual([]);
  await accessibleInBoth(page);
  await pulls.getByRole('button', { name: 'Use the default: maxOpenPullRequests' }).click();
  await question(page).getByRole('button', { name: 'Make the change' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([{ path: ['watch', 'owners', 'acme', 'maxOpenPullRequests'], scope: 'user', value: null }]);
  await pickHigh(page, 'ask');
  await expect
    .poll(() => sent.slice(1))
    .toEqual([
      {
        path: ['watch', 'owners', 'acme', 'autonomy', 'actions'],
        scope: 'user',
        value: { questions: { high: 'ask' } },
      },
    ]);
});

for (const path of [
  '/projects/acme/app?tab=settings',
  '/projects/acme?tab=guards&rule=github-merge',
  '/projects/acme',
]) {
  test(`${path} fits from a phone to a wide screen, in English and German`, async ({ page }) => {
    const rules: Answers = {
      'GET /api/guard': () => [200, recordedRead('guard-list.json')],
      'GET /api/rule-texts': () => [200, { limit: 9500, texts: [] }],
      'GET /api/branch-rules': () => [200, { read: null }],
    };
    await viewWith(page, { ...pageAnswers().answers, ...rules }, path);
    await expect(page.getByRole('main').getByText('acme').first()).toBeVisible();
    await fitsEverywhere(page);
  });
}
