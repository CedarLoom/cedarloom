import { writeFileSync } from 'node:fs';
import { GuardList, PullView, StartQueueResult } from '@cedarloom/core';
import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { type Answers, recordedRead, sidePane, target, viewLink, viewWith } from './fixtures.ts';
import { heldStore } from './held-store.ts';
import { ANSWERS } from './showcase-data.ts';
import { manyAgents, STUCK } from './showcase-many.ts';
import { CLI, NOW, TIDE } from './showcase-tasks.ts';

// A measurement, not a check of speed: what a user's main tasks cost in steps and time, each from Home by the shortest
// way a user finds. It writes tasks-<agents>.json and fails only where a task can no longer be done.

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});
test.use({ viewport: { width: 1366, height: 768 }, locale: 'en-US', timezoneId: 'UTC' });

// Far above any answer: a slow machine writes a high time and does not fail.
const PATIENCE = 15_000;

/** What a task took: `pages` counts changes of the address's path, `screens` the window heights scrolled to what is used or read. */
interface Cost {
  clicks: number;
  keys: number;
  pages: number;
  screens: number;
}

// The user's hands and eyes on a page, counted.
const userOf = (page: Page) => {
  const cost: Cost = { clicks: 0, keys: 0, pages: 0, screens: 0 };
  let path = new URL(page.url()).pathname;
  page.on('framenavigated', () => {
    const next = new URL(page.url()).pathname;
    if (next !== path) cost.pages += 1;
    path = next;
  });
  const reach = async (shown: Locator): Promise<void> => {
    await expect(shown).toBeVisible({ timeout: PATIENCE });
    const box = await shown.boundingBox();
    const height = page.viewportSize()?.height ?? 768;
    const past = box === null ? 0 : Math.max(box.y + Math.min(box.height, height) - height, -box.y, 0);
    cost.screens = Math.round((cost.screens + past / height) * 10) / 10;
    await shown.scrollIntoViewIfNeeded();
  };
  return {
    cost,
    see: reach,
    click: async (shown: Locator): Promise<void> => {
      await reach(shown);
      await shown.click();
      cost.clicks += 1;
    },
    type: async (field: Locator, typed: string): Promise<void> => {
      await reach(field);
      await field.pressSequentially(typed);
      cost.keys += typed.length;
    },
    press: async (key: string): Promise<void> => {
      await page.keyboard.press(key);
      cost.keys += 1;
    },
    // A native select: one click opens it, one picks.
    pick: async (field: Locator, option: string): Promise<void> => {
      await reach(field);
      await field.selectOption(option);
      cost.clicks += 2;
    },
  };
};
type User = ReturnType<typeof userOf>;

const guards = GuardList.parse(recordedRead('guard-list.json'));
const LOG = ['pnpm run test:e2e', 'waiting for the upload server on port 4100', 'still waiting after 13 h 40 min'];

// What the tasks ask for beside the showcase data, and what the app answers to each change.
const answersOf = (agents: number): Answers => {
  const read = { ...ANSWERS, ...manyAgents(agents) };
  const settings = read['GET /api/settings'];
  const pull = PullView.parse(recordedRead('pr.json'));
  return {
    ...Object.fromEntries(Object.entries(read).map(([asked, json]) => [asked, () => [200, json] as [number, unknown]])),
    'GET /api/guard': () => [200, guards],
    'GET /api/pulls/view': () => [
      200,
      { ...pull, repo: TIDE, number: 106, title: 'Paginate the station readings endpoint', findings: [] },
    ],
    'GET /api/cost/groups': () => [
      200,
      {
        groups: [
          {
            name: 'cedarloom',
            tokens: 41_000_000,
            cacheReads: 310_000_000,
            wallMs: 90_000_000,
            costUsd: 86.4,
            unpricedTokens: 0,
            estimated: true,
          },
        ],
      },
    ],
    'POST /api/bench/compare': () => [200, recordedRead('bench-compare.json')],
    ...heldStore().answers,
    'POST /api/watcher/stop': () => [200, { output: 'job cancelled' }],
    'POST /api/watcher/mode': () => [200, { output: 'mode set' }],
    'POST /api/queue/move': () => [200, read['GET /api/queue']],
    'POST /api/settings': () => [200, settings],
  };
};

interface Task {
  name: string;
  /** The request that shows the change was made, for a task that changes something. */
  sends?: string;
  run: (user: User, page: Page, agents: number) => Promise<void>;
}
const main = (page: Page): Locator => page.getByRole('main');
// The button that opens the stuck task, on its line of Home's running agents.
const stuckLine = (page: Page): Locator =>
  main(page)
    .getByRole('region', { name: 'Running now' })
    .getByRole('row')
    .filter({ hasText: 'Stuck,' })
    .getByRole('button');
const tab = (page: Page, name: string): Locator => main(page).getByRole('tab', { name, exact: true });

const TASKS: Task[] = [
  {
    name: 'approve the change that waits for you',
    sends: '/api/held',
    run: async (user, page) => {
      await user.click(page.getByRole('link', { name: /^Inbox \d+$/ }));
      await user.click(main(page).getByRole('button', { name: 'Approve', exact: true }));
      await user.click(main(page).getByRole('button', { name: 'Yes, merge it' }));
    },
  },
  {
    name: 'answer the question of an agent',
    sends: '/api/held',
    run: async (user, page) => {
      await user.click(page.getByRole('link', { name: /^Inbox \d+$/ }));
      await user.click(
        main(page)
          .getByRole('button', { name: /Question/ })
          .first(),
      );
      await user.click(
        main(page)
          .getByRole('button', { name: /^A: Yes/ })
          .first(),
      );
    },
  },
  {
    name: 'find the stuck task and see why',
    run: async (user, page) => {
      await user.click(main(page).getByRole('button', { name: /^Stuck \d+$/ }));
      await user.click(stuckLine(page));
      await user.see(page.getByRole('log').getByText('still waiting after'));
    },
  },
  {
    name: 'stop one agent',
    sends: '/api/watcher/stop',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Board'));
      await user.click(main(page).getByRole('button', { name: /survey-cli, Working/ }));
      const panel = page.getByRole('complementary', { name: 'survey-cli: Working' });
      await user.click(panel.getByRole('button', { name: `Stop the agent of ${STUCK}` }));
      await user.click(page.getByRole('complementary').getByRole('button', { name: 'Stop it' }));
    },
  },
  {
    name: 'let a ready ticket start next',
    sends: '/api/queue/move',
    run: async (user, page, agents) => {
      const last = StartQueueResult.parse(manyAgents(agents)['GET /api/queue']).starts.at(-1);
      await user.click(viewLink(page, 'Board'));
      await user.click(tab(page, 'Start order'));
      await user.click(main(page).getByLabel('Title, project or number'));
      await user.type(main(page).getByLabel('Title, project or number'), last?.issue ?? '');
      await user.click(main(page).getByRole('button', { name: `Put first: ${last?.issue}` }));
    },
  },
  {
    name: 'let more agents work at once',
    sends: '/api/settings',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Settings'));
      await user.click(main(page).getByRole('link', { name: 'Limits and accounts', exact: true }));
      const limit = main(page).getByRole('group', { name: 'maxWorkers', exact: true }).first().getByRole('spinbutton');
      await user.click(limit);
      await user.press('ControlOrMeta+A');
      await user.type(limit, '5');
      await user.press('Enter');
    },
  },
  {
    name: 'see what this week cost',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Metrics and usage'));
      await user.click(tab(page, 'Cost by group'));
      await user.see(main(page).getByText('$86.40').first());
    },
  },
  {
    name: 'compare two bench runs',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Bench'));
      await user.click(main(page).getByLabel('Your runs'));
      await user.click(page.getByRole('option').nth(0));
      await user.click(page.getByRole('option').nth(1));
      await user.press('Escape');
      await user.click(main(page).getByRole('button', { name: 'Compare', exact: true }));
      await user.see(main(page).getByText('The tasks are the same, so the numbers can be compared.'));
    },
  },
  {
    name: 'switch a guard rule off',
    sends: '/api/settings',
    run: async (user, page) => {
      await user.press('ControlOrMeta+K');
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await user.type(palette.getByRole('combobox'), 'github-merge');
      await user.see(palette.getByRole('option', { name: /^github-merge: / }).and(palette.getByRole('option').first()));
      await user.press('Enter');
      await user.click(sidePane(page, 'github-merge').getByRole('switch', { name: 'Rule is on' }));
      await user.click(page.getByRole('button', { name: 'Switch the rule off' }));
    },
  },
  {
    name: 'read what an agent did and what its review found',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Tasks'));
      await user.click(main(page).getByLabel('Search'));
      await user.type(main(page).getByLabel('Search'), 'retired station');
      await user.click(main(page).getByRole('button', { name: 'Return 404 for a retired station instead of 500' }));
      await user.click(page.getByRole('complementary').getByRole('button', { name: 'Open the task' }));
      await user.click(tab(page, 'Runs'));
      await user.see(main(page).getByText('The page size has no upper bound.'));
    },
  },
  {
    name: 'find why a pull request does not merge',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Pull requests'));
      await user.click(main(page).getByRole('button', { name: 'Paginate the station readings endpoint' }));
      await user.see(page.getByRole('complementary', { name: 'Pull request' }).getByText('unit-tests is not green'));
    },
  },
  {
    name: 'see which account has usage left',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Settings'));
      await user.click(tab(page, 'Accounts'));
      await user.see(main(page).getByText('38%').first());
    },
  },
  {
    name: 'let a project start no new work',
    sends: '/api/watcher/mode',
    run: async (user, page) => {
      await user.click(viewLink(page, 'Projects'));
      await user.click(main(page).getByRole('button', { name: `Active: work mode of ${CLI}` }));
      await user.click(page.getByRole('menuitemradio', { name: /^Maintain/ }));
    },
  },
];

const measure = async (context: BrowserContext, answers: Answers, task: Task, agents: number) => {
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
  await page.clock.setFixedTime(NOW);
  await viewWith(page, answers, '/');
  await page.route('**/api/live/runs/**', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `event: log\ndata: ${JSON.stringify({ step: 'build', text: `${LOG.join('\n')}\n`, next: 1 })}\n\nevent: end\ndata: {}\n\n`,
    }),
  );
  await expect(stuckLine(page)).toBeVisible();
  const posted: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posted.push(new URL(request.url()).pathname);
  });
  const user = userOf(page);
  const began = performance.now();
  let failed: string | null = null;
  try {
    await task.run(user, page, agents);
    if (task.sends !== undefined) await expect.poll(() => posted, { timeout: PATIENCE }).toContain(task.sends);
  } catch (error) {
    failed = String(error);
  }
  const ms = Math.round(performance.now() - began);
  await page.close();
  const { clicks, keys, pages, screens } = user.cost;
  return { task: task.name, steps: clicks + keys + pages, clicks, keys, pages, screens, ms, failed };
};

for (const agents of [10, 100]) {
  test(`a user's main tasks with ${agents} agents at work, in steps and time`, async ({ context }, info) => {
    test.setTimeout(180_000);
    const answers = answersOf(agents);
    const measured = [];
    // oxlint-disable-next-line no-await-in-loop -- tasks run in turn, so none slows another's time
    for (const task of TASKS) measured.push(await measure(context, answers, task, agents));
    writeFileSync(info.outputPath(`tasks-${agents}.json`), `${JSON.stringify({ agents, tasks: measured }, null, 2)}\n`);
    expect(measured.filter(({ failed }) => failed !== null)).toEqual([]);
  });
}
