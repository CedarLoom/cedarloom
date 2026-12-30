import { ProjectSettings, SettingsRead, settingFields } from '@cedarloom/core';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import {
  accessibleInBoth,
  type Answers,
  fitsEverywhere,
  reloadIn,
  target,
  viewLink,
  viewWith,
  boxOf,
} from './fixtures.ts';
import { accessibleWhole, question } from './setting-question.ts';
import { nothingSetUp } from './nothing-set-up.ts';
import { extensionFixture, projectAnswers, projectRelease, settingsRead, topicReads } from './view-fixtures.ts';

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
    '/settings?place=acme',
  );
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await acme.getByRole('link', { name: 'app', exact: true }).press('Enter');
  await expect(page).toHaveURL(new URL('/projects/acme/app', target.url).href);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('acme/app');
});

test('with nothing set up, Home leads to Projects, which names the command that adds one, and Pull requests the login', async ({
  page,
}) => {
  const main = page.getByRole('main');
  await viewWith(page, nothingSetUp, '/');
  await expect(main.getByText('cedarloom watch add <owner/repo> <path>')).toBeVisible();
  // The first steps in order, and nothing else of Home.
  await expect(main.getByRole('listitem')).toHaveText([
    /^Log in to the repository host.*gh auth login/,
    /^Add a project.*cedarloom watch add/,
    'Set the project to Build',
    /^Start the watcher.*cedarloom start/,
    'Mark a ticket ready',
  ]);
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

test('a project page with no project watched leads to the first steps', async ({ page }) => {
  await viewWith(page, nothingSetUp, '/projects/acme/app');
  const main = page.getByRole('main');
  await expect(main.getByText('The watcher does not watch acme/app.')).toBeVisible();
  await main.getByRole('link', { name: 'Show the first steps' }).click();
  await expect(page).toHaveURL(new URL('/', target.url).href);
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
    values: { ...settingsRead.values, user: { repos: { 'acme/app': { path: '/work/app', ...held } } } },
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
      owners: { acme: { workMode: 'fix', session: 'terminal', maxOpenPullRequests: 8 } },
      repos: { 'acme/app': reset ? {} : { maxWorkers: 3 } },
    },
  },
});
const ENTRY = ['repos', 'acme/app'];
const site = ProjectSettings.parse(extensionFixture('project.json'));
const projectOf = (reset: boolean) => ({
  repo: 'acme/app',
  acts: site.acts,
  settings: {
    ...Object.fromEntries(
      Object.entries(site.settings).map(([name, setting]) => [name, { ...setting, key: [...ENTRY, name] }]),
    ),
    workMode: { value: 'fix', layer: 'owner', key: [...ENTRY, 'workMode'] },
    session: { value: 'terminal', layer: 'owner', key: [...ENTRY, 'session'] },
    maxWorkers: { value: reset ? 'auto' : 3, layer: reset ? 'default' : 'local', key: [...ENTRY, 'maxWorkers'] },
    maxOpenPullRequests: { value: 20, layer: 'default', key: [...ENTRY, 'maxOpenPullRequests'] },
  },
});

// The answers of acme's pages, with each change `sent`; `level` is the user's level of autonomy for all projects, none without one.
const pageAnswers = (level?: string): { answers: Answers; sent: unknown[] } => {
  const sent: unknown[] = [];
  let reset = false;
  const read = () => {
    const config = configOf(reset);
    const user = { ...config.values.user, ...(level !== undefined && { autonomy: { level } }) };
    return { ...config, values: { ...config.values, user } };
  };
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
      'GET /api/settings': () => [200, read()],
      'POST /api/settings': (request) => {
        sent.push(request.postDataJSON());
        return [200, read()];
      },
      ...topicReads,
      'GET /api/settings/overrides': () => [200, { overrides: [], findings: [] }],
    },
  };
};

// A step of acme/app, so what needs the owner has a row.
const appStep = { kind: 'needs-human', target: 'acme/app#9', reason: 'review threads', command: ['gh'] };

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
      'GET /api/todo': () => [200, { steps: [appStep], findings: [] }],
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
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('acme/app');
  await expect(main.getByRole('heading', { level: 2 })).toHaveText([
    'Needs you',
    'Who acts',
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

test('project: a row says the number alone, a step links its page once, and a wide page holds the facts in one line', async ({
  page,
}) => {
  const step = { kind: 'needs-human', target: 'acme/app#7', reason: 'review threads' };
  const url = 'https://github.com/acme/app/pull/7';
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(
    page,
    { ...pageAnswers().answers, 'GET /api/todo': () => [200, { steps: [{ ...step, page: url }], findings: [] }] },
    '/projects/acme/app',
  );
  const main = page.getByRole('main');
  const row = main.getByRole('row', { name: /acme\/app#7/ });
  await expect(row.getByRole('link')).toHaveCount(1);
  await expect(row.getByRole('link')).toHaveAttribute('href', url);
  await expect(row.getByText('#7', { exact: true })).toBeVisible();
  for (const language of ['de', 'en']) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the languages in turn
    await reloadIn(page, language);
    const facts = main.locator('.project-facts > *');
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(facts).toHaveCount(4);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const tops = await facts.evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
    expect(new Set(tops).size, language).toBe(1);
  }
});

// The address of a page of Settings at a project or an organization.
const settingsAt = (path: string, place: string): string => `/settings${path}?place=${encodeURIComponent(place)}`;

// Opens a topic by its link beside the settings, which keeps the place and what is picked there.
const openTopic = async (page: Page, name: RegExp): Promise<void> => {
  await page.getByRole('navigation', { name: 'Topics' }).getByRole('link', { name }).click();
  await expect(page.getByRole('main').getByRole('heading', { name, level: 2 })).toBeVisible();
};

const TOPIC_NAMES = [
  /^What runs without asking/,
  /^Review and merging/,
  /^Models/,
  /^Limits and accounts/,
  /^Guards/,
  /^Sessions and sandbox/,
  /^Connections and extensions/,
  /^Kaizen, grading and Bench/,
  /^This computer and browser/,
];

// The keys the topic pages offer a change of, with every rarely needed row open: the rows with a control.
const offered = async (page: Page): Promise<Set<string>> => {
  const main = page.getByRole('main');
  const keys = new Set<string>();
  /* oxlint-disable no-await-in-loop -- one page opens the topics in turn */
  for (const name of TOPIC_NAMES) {
    await openTopic(page, name);
    const folded = main.getByRole('button', { name: /^Rarely needed/, expanded: false });
    while ((await folded.count()) > 0) await folded.first().click();
    const rows = main.locator(
      '.setting-line[aria-label]:has(.setting-line-control :is(input, select, button, textarea, pre))',
    );
    for (const key of await rows.evaluateAll((all) => all.map((one) => one.getAttribute('aria-label') ?? '')))
      keys.add(key);
  }
  /* oxlint-enable no-await-in-loop */
  return keys;
};
// The rows of the gates, each a step of the review.
const STEPS = ['spec', 'securityReview', 'recheck', 'fixRounds', 'criticalFixRounds', 'review'].map(
  (gate) => `flow.gates.${gate}`,
);
// The keys of the schema the scope may set, but models, which have cards of their own, triggers, which have a page, and gates, whose
// rows STEPS names.
const allowed = (scope: 'local' | 'project' | 'owner'): string[] =>
  settingFields(SettingsRead.parse(configOf(false)), scope)
    .filter(({ path }) => path[0] !== 'models' && path[1] !== 'triggers' && path[1] !== 'gates')
    // The project's page names a limit by the setting of the entry it narrows.
    .map(({ path }) => path.join('.').replace(/^limits\.(maxWorkers|maxOpenPullRequests)$/, '$1'));
// The keys of the entry at `path` in the user config, but the local copy's folder.
const entryKeys = (path: readonly string[]): string[] =>
  settingFields(SettingsRead.parse(configOf(false)), 'user').flatMap((field) =>
    field.path.length === path.length + 1 &&
    path.every((key, at) => field.path[at] === key) &&
    field.path.at(-1) !== 'path'
      ? [field.path.at(-1) ?? '']
      : [],
  );
// axe measures every target, so the window takes the whole page: none lies under the top bar or the status line.
const wholePage = async (page: Page): Promise<void> => {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: 1280, height });
};

test('project: the settings offer every setting the project may hold, each with where its value comes from', async ({
  page,
}) => {
  const { answers, sent } = pageAnswers();
  await viewWith(page, answers, settingsAt('/limits', 'acme/app'));
  const main = page.getByRole('main');
  const workers = main.getByRole('group', { name: 'maxWorkers', exact: true });
  await expect(workers).toContainText('Set here');
  // The organization allows fewer than the default, so its limit is the one that counts.
  const pulls = main.getByRole('group', { name: 'maxOpenPullRequests', exact: true });
  await expect(pulls).toContainText('acme allows 8 across all its projects, which counts here.');
  await openTopic(page, /^Sessions and sandbox/);
  await expect(main.getByRole('group', { name: 'session', exact: true })).toContainText('From acme');
  await openTopic(page, /^Connections and extensions/);
  await expect(main.getByRole('group', { name: 'workMode', exact: true })).toContainText('From acme');
  const here = await offered(page);
  // A feature's setting shows as its switch, which `offered` does not collect.
  const wanted = [...allowed('local'), ...entryKeys(ENTRY), ...STEPS].filter((key) => key !== 'alerts.enabled');
  expect(wanted.filter((key) => !here.has(key))).toEqual([]);
  await openTopic(page, /^Review and merging/);
  await expect(main.getByRole('switch', { name: / alerts\.enabled$/ })).toBeVisible();
  await expect(main.getByText('No ticket is reviewed, so these steps change no ticket now.')).toBeVisible();
  await wholePage(page);
  await accessibleInBoth(page);

  await openTopic(page, /^Limits and accounts/);
  await workers.getByRole('button', { name: 'Back to Automatic: maxWorkers' }).press('Enter');
  await expect(workers).toContainText('Automatic');
  await expect(workers).toContainText('Default');
  await expect(workers.getByRole('button', { name: /^Back to .*: maxWorkers$/ })).toHaveCount(0);

  await main.getByRole('radio', { name: /^In the repository/ }).check();
  const project = await offered(page);
  expect(allowed('project').filter((key) => key !== 'alerts.enabled' && !project.has(key))).toEqual([]);
  await openTopic(page, /^Review and merging/);
  await expect(main.getByRole('switch', { name: / alerts\.enabled$/ })).toBeVisible();
  const stacks = main.getByRole('group', { name: 'stacks', exact: true });
  const back = stacks.getByRole('button', { name: 'Back to Off: stacks' });
  await back.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Then Off applies. No data is deleted.');
  await back.press('Enter');
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([
    { repo: 'acme/app', setting: 'maxWorkers', value: null },
    { path: ['stacks'], scope: 'project', value: null },
  ]);
});

test('project: on a wide screen name and control of a setting stay within 60rem', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1200 });
  await viewWith(page, pageAnswers().answers, settingsAt('/limits', 'acme/app'));
  const row = page.getByRole('main').getByRole('group', { name: 'maxWorkers', exact: true });
  const name = await boxOf(row.getByRole('heading'));
  const control = await boxOf(row.locator('.setting-line-control'));
  expect(control.x + control.width - name.x).toBeLessThanOrEqual(960);
});

test('project: a looser level picked for it alone is asked about with its own decisions before it is saved', async ({
  page,
}) => {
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
    settingsAt('/auto', 'acme/app'),
  );
  const level = page.getByRole('main').getByRole('group', { name: 'autonomy.level', exact: true });
  await level.getByRole('radio', { name: 'Low', exact: true }).click();
  await expect(question(page)).toContainText('In the last 30 days this would have made no decision without you.');
  expect(asked).toEqual(['?as=low&repo=acme%2Fapp']);
  expect(sent).toEqual([]);
});

// Takes every worker's question back to the user, in the actions of autonomy on the open page.
const askAlways = async (page: Page): Promise<void> => {
  const actions = page.getByRole('main').getByRole('group', { name: 'autonomy.actions', exact: true });
  await actions.getByRole('button', { name: 'Change autonomy.actions' }).click();
  const row = actions.getByRole('group', { name: 'autonomy.actions.questions', exact: true });
  await row.getByRole('radio', { name: 'Never', exact: true }).click();
  await accessibleWhole(page);
  await expect(page.getByRole('button', { name: 'Undo: autonomy.actions' })).toBeVisible();
};

test('project: the actions of autonomy have their rows, for this machine and in the repository', async ({ page }) => {
  const { answers, sent } = pageAnswers('medium');
  await viewWith(page, answers, settingsAt('/auto', 'acme/app'));
  await askAlways(page);
  await page.getByRole('radio', { name: /^In the repository/ }).check();
  await askAlways(page);
  // The repository only merges less than the level Medium of this machine.
  const merges = page.getByRole('group', { name: 'autonomy.actions.merge', exact: true });
  await expect(merges.getByRole('radio', { name: 'Medium', exact: true })).toBeChecked();
  await expect(merges.getByRole('radio', { name: 'Low', exact: true })).toBeEnabled();
  await expect(merges.getByRole('radio', { name: 'High', exact: true })).toBeDisabled();
  const value = { questions: 'ask' };
  // The first save's Undo still stands while the second one is on its way.
  await expect
    .poll(() => sent)
    .toEqual([
      { repo: 'acme/app', setting: 'autonomy.actions', value },
      { path: ['autonomy', 'actions'], scope: 'project', value },
    ]);
});

test('organization: the settings and the actions of autonomy hold for all its projects, in its entry', async ({
  page,
}) => {
  const { answers, sent } = pageAnswers('medium');
  await viewWith(page, answers, settingsAt('', 'acme'));
  const main = page.getByRole('main');
  await expect(main.getByRole('combobox', { name: 'Settings for' })).toHaveValue('acme');
  await main.getByRole('link', { name: 'Limits and accounts', exact: true }).click();
  const pulls = main.getByRole('group', { name: 'maxOpenPullRequests', exact: true });
  await expect(pulls).toContainText('Set here');
  const here = await offered(page);
  // A feature's setting shows as its switch, which `offered` does not collect.
  const wanted = [...allowed('owner'), ...entryKeys(['owners', 'acme'])].filter((key) => key !== 'alerts.enabled');
  expect(wanted.filter((key) => !here.has(key))).toEqual([]);
  await openTopic(page, /^Review and merging/);
  await expect(main.getByRole('switch', { name: / alerts\.enabled$/ })).toBeVisible();
  // What differs here is what the organization's entry sets, and nothing all projects set.
  await openTopic(page, /^Different here/);
  await expect(main.getByRole('group', { name: 'session', exact: true })).toBeVisible();
  await expect(main.getByRole('group', { name: 'stacks', exact: true })).toHaveCount(0);
  await wholePage(page);
  await accessibleInBoth(page);
  await openTopic(page, /^Limits and accounts/);
  await pulls.getByRole('button', { name: /^Back to .*: maxOpenPullRequests$/ }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(sent).toEqual([{ path: ['owners', 'acme', 'maxOpenPullRequests'], scope: 'user', value: null }]);
  await openTopic(page, /^What runs without asking/);
  await askAlways(page);
  await expect
    .poll(() => sent.slice(1))
    .toEqual([
      {
        path: ['owners', 'acme', 'autonomy', 'actions'],
        scope: 'user',
        value: { questions: 'ask' },
      },
    ]);
});

for (const path of [
  settingsAt('', 'acme/app'),
  settingsAt('/limits', 'acme/app'),
  `${settingsAt('/guards', 'acme')}&rule=github-merge`,
  settingsAt('/review', 'acme'),
]) {
  test(`${path} fits from a phone to a wide screen, in English and German`, async ({ page }) => {
    await viewWith(page, pageAnswers().answers, path);
    await expect(page.getByRole('main').getByRole('combobox', { name: 'Settings for' })).toHaveValue(/^acme/);
    await fitsEverywhere(page);
  });
}

test('a phone on its side shows the first project under the bar, in English and German', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await viewWith(page, projectAnswers, '/projects');
  for (const language of ['de', 'en']) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the languages in turn
    await reloadIn(page, language);
    const first = page.getByRole('main').getByRole('table').first().getByRole('link').first();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(first).toBeVisible();
    // Above the status line, which stands over the end of the window.
    // oxlint-disable-next-line no-await-in-loop -- as above
    const link = await boxOf(first);
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(link.y + link.height, language).toBeLessThanOrEqual((await boxOf(page.getByRole('contentinfo'))).y);
  }
});
