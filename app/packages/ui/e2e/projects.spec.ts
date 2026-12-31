import { ProjectSettings, SettingsRead, settingFields, type WorkMode } from '@cedarloom/core';
import { expect, type Locator, type Page, test } from '@playwright/test';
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
import { type Watched, watchList } from './projects-modes.ts';
import { unmoved } from './unmoved.ts';
import { extensionFixture, projectAnswers, projectRelease, settingsRead, topicReads } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// Two active and a following project of acme, one of them with a setting of its own, and a quiet one.
const organization = () => {
  const sent: unknown[] = [];
  const answers: Answers = {
    ...projectAnswers,
    ...watchList(
      {
        owners: [{ owner: 'acme', workMode: 'maintain' }],
        repos: [
          { repo: 'acme/app', workMode: 'active', modeFrom: 'own', wouldStart: 0, clone: null },
          { repo: 'acme/site', workMode: 'maintain', modeFrom: 'owner', wouldStart: 2, clone: null },
          { repo: 'acme/zebra', workMode: 'maintain', modeFrom: 'owner', wouldStart: 0, clone: null },
        ],
      },
      sent,
    ),
  };
  return { answers, sent };
};
// An organization's switch goes on after its name, and a project's name starts with the organization's.
const modeSwitch = (page: Page, name: string): Locator =>
  page.getByRole('radiogroup', { name: new RegExp(`of ${name}(,|$)`) });
const mode = (page: Page, name: string, to: string): Locator =>
  modeSwitch(page, name).getByRole('radio', { name: to, exact: true });
const pressed = (page: Page, name: string): Locator => modeSwitch(page, name).locator('.stop:has(:checked)');
// Within a day of the merge of the fixtures, which keeps acme/site from being folded away.
const viewOrganization = async (page: Page, answers: Answers): Promise<void> => {
  await page.clock.install({ time: new Date('2026-11-19T06:10:00.000Z') });
  await viewWith(page, answers, '/projects');
};

test('projects: a project, its organization, Follow and Undo change what they say, and only the organization to Active asks', async ({
  page,
}) => {
  const { answers, sent } = organization();
  await viewOrganization(page, answers);
  const main = page.getByRole('main');
  const site = main.getByRole('row').filter({ has: page.getByRole('link', { name: 'site', exact: true }) });
  await expect(viewLink(page, 'Projects')).toHaveAttribute('aria-current', 'page');
  await expect(site).toContainText('2 tickets wait for Active');
  await expect(main.getByRole('row', { name: /^app/ })).toContainText('Main branch fails');
  // A quiet project is folded away.
  await expect(main.getByRole('link', { name: 'zebra', exact: true })).toHaveCount(0);
  await main.getByRole('button', { name: '1 more project with nothing to do' }).click();
  await expect(main.getByRole('link', { name: 'zebra', exact: true })).toBeVisible();

  await mode(page, 'acme/site', 'Active').click();
  await expect(site).toContainText('Own setting');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await site.getByRole('button', { name: 'site: Follow acme again' }).click();
  await expect(mode(page, 'acme/site', 'Maintain')).toBeFocused();
  await expect(site).not.toContainText('Own setting');
  await page.getByRole('button', { name: 'Undo: Work mode of acme/site' }).click();
  await expect(site).toContainText('Own setting');
  await expect(pressed(page, 'acme/site')).toHaveText('Active');
  await site.getByRole('button', { name: 'site: Follow acme again' }).click();

  sent.length = 0;
  await mode(page, 'acme', 'Off').click();
  await expect(pressed(page, 'acme/site')).toHaveText('Off');
  await expect(pressed(page, 'acme/app')).toHaveText('Active');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Set app to Off too' }).click();
  await expect(pressed(page, 'acme/app')).toHaveText('Off');
  // One Undo takes back both steps.
  await page.getByRole('button', { name: 'Undo: Work mode of acme' }).click();
  await expect(pressed(page, 'acme/app')).toHaveText('Active');
  await expect(pressed(page, 'acme/site')).toHaveText('Maintain');
  await expect(page.getByRole('status')).toHaveText('Undone. The work modes are as they were before.');

  sent.length = 0;
  await mode(page, 'acme', 'Active').click();
  const asked = page.getByRole('dialog', { name: 'Make acme Active?' });
  await expect(asked).toContainText('2 tickets wait in 1 of them.');
  await expect(asked).toContainText('app (Active)');
  await accessibleInBoth(page);
  await asked.getByRole('button', { name: 'Cancel' }).click();
  await expect(mode(page, 'acme', 'Active')).toBeFocused();
  expect(sent).toEqual([]);
  await mode(page, 'acme', 'Active').click();
  await asked.getByRole('button', { name: 'Make 2 projects Active' }).click();
  await expect(pressed(page, 'acme/site')).toHaveText('Active');
  expect(sent).toEqual([{ owner: 'acme', workMode: 'active' }]);
});

test('projects: the arrow keys move in the slider without setting a mode, and Enter sets it', async ({ page }) => {
  const { answers, sent } = organization();
  await viewOrganization(page, answers);
  await mode(page, 'acme/site', 'Maintain').focus();
  await page.keyboard.press('ArrowRight');
  await expect(mode(page, 'acme/site', 'Active')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(mode(page, 'acme/site', 'Off')).toBeFocused();
  await expect(pressed(page, 'acme/site')).toHaveText('Maintain');
  expect(sent).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(pressed(page, 'acme/site')).toHaveText('Off');
  expect(sent).toEqual([{ repo: 'acme/site', workMode: 'off' }]);
});

// 60 projects: a third has a main branch that fails, a third a pull request no agent made, and a third nothing to do.
const sixty = (): Answers => {
  const repos = Array.from({ length: 60 }, (_, at) => ({
    repo: `acme/service-with-a-long-name-${String(at).padStart(2, '0')}`,
    workMode: 'maintain' as const,
    modeFrom: at === 0 ? ('own' as const) : ('owner' as const),
    wouldStart: at % 2,
    clone: null,
  }));
  const states = repos.map(({ repo }, at) => ({
    repo,
    release: null,
    checks: at % 3 === 0 ? 'FAILURE' : 'SUCCESS',
    defaultBranch: 'main',
    unreleased: null,
    clone: null,
  }));
  const pullRequests = repos
    .filter((_, at) => at % 3 === 1)
    .map(({ repo }) => ({ repo, number: 5, title: 'Fix a typo', url: `https://github.com/${repo}/pull/5` }));
  return {
    ...projectAnswers,
    ...watchList({ owners: [{ owner: 'acme', workMode: 'maintain' }], repos }),
    'GET /api/projects': () => [200, { projects: states, findings: [] }],
    'GET /api/pulls': () => [200, { pullRequests, needsHuman: [], reads: [], findings: [] }],
  };
};

test('projects: 60 of them fit, pass axe and move nothing, on a phone and a wide screen', async ({ page }) => {
  test.slow();
  await viewWith(page, sixty(), '/projects');
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: '20 more projects with nothing to do' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'acme, In review: 20' })).toBeVisible();
  await fitsEverywhere(page);
  for (const language of ['de', 'en']) {
    for (const width of [390, 1440]) {
      // oxlint-disable-next-line no-await-in-loop -- one page takes the widths in turn
      await page.setViewportSize({ width, height: 900 });
      // oxlint-disable-next-line no-await-in-loop -- as above
      await reloadIn(page, language);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(main.getByRole('radiogroup')).toHaveCount(41);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await accessibleWhole(page);
    }
  }
  // A follower gets a setting of its own, another one at each width.
  for (const [at, width] of [390, 1440].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.setViewportSize({ width, height: 900 });
    const row = main
      .getByRole('row')
      .filter({ has: page.getByRole('radiogroup') })
      .nth(at + 2);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await row.getByRole('radio', { name: /^(Off|Aus)$/ }).focus();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await unmoved(page, async () => {
      await page.keyboard.press('Enter');
      await expect(row).toContainText('Own setting');
    });
  }
});

test('with nothing set up, Home and Projects name the command that sets a project up, and Pull requests leads to the first steps', async ({
  page,
}) => {
  const main = page.getByRole('main');
  await viewWith(page, nothingSetUp, '/');
  await expect(main.getByText('cedarloom setup', { exact: true })).toBeVisible();
  // The first steps in order, and nothing else of Home.
  await expect(main.getByRole('listitem')).toHaveText([
    /^Install the cedarloom command.*Done/,
    /^Set up your agents.*Done/,
    /^Log in to the repository host.*gh auth login/,
    /^Set up the first project.*cedarloom setup/,
    /^Let CedarLoom build there/,
    /^Start the watcher.*Start watcher/,
    /^Mark the first ticket ready.*Open Tickets/,
  ]);
  await expect(main.locator('#overview-facts, table')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await accessibleInBoth(page);
  await fitsEverywhere(page);
  await viewLink(page, 'Projects').click();
  await expect(page).toHaveURL(new URL('/projects', target.url).href);
  await expect(main.getByText('cedarloom setup', { exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Copy' }).first()).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await accessibleInBoth(page);
  await viewLink(page, 'Pull requests').click();
  await expect(main.getByRole('link', { name: 'Show the first steps' })).toBeVisible();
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

// acme/app in one mode, which the page changes.
const oneProject = (workMode: WorkMode) => {
  const repos: Watched[] = [{ repo: 'acme/app', workMode, modeFrom: 'own', wouldStart: 0, clone: null }];
  return { repos, answers: watchList({ owners: [], repos }) };
};

test('project: a change of the mode on its own page says so with Undo, and the page stays also in Off', async ({
  page,
}) => {
  const { repos, answers } = oneProject('maintain');
  await viewWith(page, { ...pageAnswers().answers, ...answers }, '/projects/acme/app');
  const maintain = mode(page, 'acme/app', 'Maintain');
  await mode(page, 'acme/app', 'Off').click();
  await expect(mode(page, 'acme/app', 'Off')).toBeChecked();
  await expect(page.getByRole('heading', { name: 'acme/app', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Undo: Work mode of acme/app' }).click();
  await expect(maintain).toBeChecked();
  expect(repos[0]?.workMode).toBe('maintain');
});

// acme is watched as a whole, with a limit for all its projects and one of acme/app alone, unless `reset`.
const configOf = (reset: boolean) => ({
  ...settingsRead,
  values: {
    ...settingsRead.values,
    user: {
      stacks: false,
      owners: { acme: { workMode: 'maintain', session: 'terminal', maxOpenPullRequests: 8 } },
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
    workMode: { value: 'maintain', layer: 'owner', key: [...ENTRY, 'workMode'] },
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
  await expect(mode(page, 'acme/app', 'Active')).toBeChecked();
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
const allowed = (scope: 'local' | 'owner'): string[] =>
  settingFields(SettingsRead.parse(configOf(false)), scope)
    .filter(({ path }) => path[0] !== 'models' && path[1] !== 'triggers' && path[1] !== 'gates')
    .map(({ path }) => path.join('.'));
// The keys of the entry at `path` in the user config, but the local copy's folder and `watched`, whose false takes the project off
// every page.
const entryKeys = (path: readonly string[]): string[] =>
  settingFields(SettingsRead.parse(configOf(false)), 'user').flatMap((field) =>
    field.path.length === path.length + 1 &&
    path.every((key, at) => field.path[at] === key) &&
    !['path', 'watched'].includes(field.path.at(-1) ?? '')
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

  expect(sent).toEqual([{ repo: 'acme/app', setting: 'maxWorkers', value: null }]);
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

test('project: the actions of autonomy have their rows', async ({ page }) => {
  const { answers, sent } = pageAnswers('medium');
  await viewWith(page, answers, settingsAt('/auto', 'acme/app'));
  await askAlways(page);
  expect(sent).toEqual([{ repo: 'acme/app', setting: 'autonomy.actions', value: { questions: 'ask' } }]);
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

test('projects: on a laptop screen a row without a state is at most two lines, in English and German', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewOrganization(page, organization().answers);
  const main = page.getByRole('main');
  for (const language of ['de', 'en']) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the languages in turn
    await reloadIn(page, language);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await main.getByRole('button', { name: /^1 (more project|weiteres Projekt)/ }).click();
    const row = main.locator('.projects-project').filter({ has: page.getByRole('link', { name: 'zebra' }) });
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect((await boxOf(row)).height, language).toBeLessThanOrEqual(110);
    const cells = row.locator('th, td');
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await cells.evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length)).toBe(0);
  }
});

test('a phone on its side shows the first project under the bar, in English and German', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await viewWith(page, projectAnswers, '/projects');
  for (const language of ['de', 'en']) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the languages in turn
    await reloadIn(page, language);
    const first = page.getByRole('main').locator('.projects-project').getByRole('link').first();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(first).toBeVisible();
    // Above the status line, which stands over the end of the window.
    // oxlint-disable-next-line no-await-in-loop -- as above
    const link = await boxOf(first);
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(link.y + link.height, language).toBeLessThanOrEqual((await boxOf(page.getByRole('contentinfo'))).y);
  }
});

const planOf = (name: string, path: string | null) => ({
  target: name,
  path,
  watched: false,
  workMode: null,
  repos: name.includes('/') ? [name] : ['other/one'],
  leftOut: name.includes('/') ? [] : [{ repo: 'other/copy', why: 'fork' }],
  ownModes: name.includes('/') ? [] : [{ repo: 'other/one', workMode: 'off' }],
  labels: [{ repo: name.includes('/') ? name : 'other/one', names: ['cl:ready'] }],
  unread: [],
});

// The organization with its changes of projects taken and listed in `changed`.
const changing = (more: Answers = {}) => {
  const changed: unknown[] = [];
  const { answers } = organization();
  return {
    changed,
    answers: {
      ...answers,
      'GET /api/projects/plan': () => [200, planOf('other/here', '/work/here')],
      'POST /api/projects/change': (request) => {
        changed.push(request.postDataJSON());
        return [200, { output: '' }];
      },
      ...more,
    } satisfies Answers,
  };
};

test('projects: Add project shows each way what changes, writes only after a yes, and starts at Maintain', async ({
  page,
}) => {
  const { answers, changed } = changing({
    'GET /api/projects/plan?name=other/site': () => [200, planOf('other/site', null)],
    'GET /api/projects/plan?name=other': () => [200, planOf('other', null)],
  });
  await viewOrganization(page, answers);
  const open = page.getByRole('main').getByRole('button', { name: 'Add project' });
  const dialog = page.getByRole('dialog', { name: 'Add project' });

  await open.click();
  await expect(dialog).toContainText('Folder: /work/here');
  await expect(dialog).toContainText('Labels created in other/here: cl:ready');
  await expect(dialog.getByRole('radio', { name: /^Maintain/ })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Off', exact: true })).toBeEnabled();
  await accessibleInBoth(page);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(changed).toEqual([]);

  await open.click();
  await dialog.getByRole('button', { name: 'Add project' }).click();
  await expect(dialog).toHaveCount(0);

  await open.click();
  await dialog.getByText('A repository', { exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Name or address of the repository' }).fill('other/site');
  await dialog.getByRole('button', { name: 'Show what changes' }).click();
  await dialog.getByRole('radio', { name: /^Active/ }).check();
  await dialog.getByRole('button', { name: 'Add project' }).click();
  await expect(dialog).toHaveCount(0);

  await open.click();
  await dialog.getByText('An account or organization', { exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Name or address of the account' }).fill('other');
  await dialog.getByRole('button', { name: 'Show what changes' }).click();
  await expect(dialog).toContainText('Comes in: other/one');
  await expect(dialog).toContainText('other/one keeps its own work mode: Off');
  await expect(dialog).toContainText('other/copy: a fork');
  await dialog.getByRole('button', { name: 'Add project' }).click();
  await expect(dialog).toHaveCount(0);

  expect(changed).toEqual([
    { change: 'add', target: 'other/here', path: '/work/here', workMode: 'maintain' },
    { change: 'add', target: 'other/site', path: null, workMode: 'active' },
    { change: 'add', target: 'other', path: null, workMode: 'maintain' },
  ]);
});

test('projects: Remove offers Undo, and Change folder asks before it writes', async ({ page }) => {
  const { answers, changed } = changing({
    'GET /api/projects/plan?folder=/work/app': () => [200, planOf('acme/app', '/work/app')],
  });
  await viewOrganization(page, answers);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Remove acme/app' }).click();
  await page.getByRole('button', { name: 'Undo: acme/app' }).click();
  await expect.poll(() => changed.length).toBe(2);

  // The fixture's projects have no clone.
  await main.getByRole('button', { name: 'Change folder of acme/app' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change folder of acme/app' });
  await dialog.getByRole('textbox', { name: 'Path of the folder' }).fill('/work/app');
  await dialog.getByRole('button', { name: 'Show what changes' }).click();
  await expect(dialog).toContainText('The folder of acme/app becomes /work/app.');
  expect(changed).toHaveLength(2);
  await dialog.getByRole('button', { name: 'Change folder' }).click();
  await expect(dialog).toHaveCount(0);

  expect(changed).toEqual([
    { change: 'remove', target: 'acme/app' },
    { change: 'restore', target: 'acme/app' },
    { change: 'folder', target: 'acme/app', path: '/work/app' },
  ]);
});

test('projects: an app that only reads offers no way to add, remove or move a project', async ({ page }) => {
  const { answers } = changing({ 'GET /api/session': () => [200, { csrf: 'csrf', readOnly: true }] });
  await viewOrganization(page, answers);
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'app', exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: /^(Add project|Remove |Change folder)/ })).toHaveCount(0);
});
