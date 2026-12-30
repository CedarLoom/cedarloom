import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { ANSWERS, KAIZEN, PROJECT, REPLAY, SHOWN } from './showcase-data.ts';
import * as extensions from './showcase-extensions.ts';
import { NOW, tasks } from './showcase-tasks.ts';
import { taskAnswer } from './task-answers.ts';

// The screenshots of README.md and the app's docs, one per view and color scheme, rendered from the showcase data.
const served = appServer();

// In the order of the app's navigation (VIEWS in src/views.tsx).
const SHOTS: {
  name: string;
  path: string;
  // What the server answers in place of the showcase data, or beside it.
  answers?: Record<string, unknown>;
  open?: (page: Page) => Promise<void>;
}[] = [
  { name: 'home', path: '/' },
  {
    name: 'inbox',
    path: '/inbox',
    // A card takes no press for its first half second.
    open: (page) => expect(page.getByRole('main').getByRole('button', { name: 'Approve', exact: true })).toBeEnabled(),
  },
  {
    name: 'inbox-gate',
    path: '/inbox',
    // A critical owner gate asks before it approves.
    open: async (page) => {
      await page.getByRole('main').getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(page.getByRole('main').getByRole('button', { name: 'Yes, merge it' })).toBeEnabled();
    },
  },
  { name: 'board', path: '/board' },
  { name: 'board-filtered', path: `/board?repo=${SHOWN.repo}` },
  { name: 'projects', path: '/projects' },
  { name: 'project', path: `/projects/${SHOWN.app}`, answers: PROJECT },
  { name: 'project-settings', path: `/settings/limits?place=${encodeURIComponent(SHOWN.app)}`, answers: PROJECT },
  { name: 'organization', path: '/settings?place=larkspur-studio', answers: PROJECT },
  { name: 'history', path: '/history' },
  { name: 'tasks', path: '/tasks' },
  {
    name: 'task',
    path: '/tasks',
    open: (page) => page.getByRole('main').getByRole('button', { name: SHOWN.task }).press('Enter'),
  },
  {
    name: 'task-runs',
    path: '/tasks',
    open: async (page) => {
      await page.getByRole('main').getByRole('button', { name: SHOWN.task }).press('Enter');
      await page.getByRole('main').getByRole('tab', { name: 'Runs' }).click();
    },
  },
  {
    name: 'task-artifact',
    path: '/tasks',
    open: async (page) => {
      await page.getByRole('main').getByRole('button', { name: SHOWN.task }).press('Enter');
      await page.getByRole('main').getByRole('tab', { name: 'Artifacts' }).click();
      await page.getByRole('main').getByRole('button', { name: 'Open' }).first().click();
    },
  },
  { name: 'cost', path: '/cost' },
  { name: 'metrics', path: '/metrics' },
  { name: 'bench', path: '/bench' },
  { name: 'bench-start', path: '/bench/start' },
  { name: 'bench-run', path: `/bench/${SHOWN.benchRun}` },
  { name: 'bench-try', path: `/bench/${SHOWN.benchRun}/1` },
  { name: 'health', path: '/health' },
  { name: 'logs', path: '/health?tab=logs' },
  { name: 'kaizen', path: '/kaizen', answers: KAIZEN },
  { name: 'mishaps', path: '/kaizen?tab=mishaps' },
  { name: 'proposals', path: '/kaizen?tab=proposals' },
  { name: 'settings', path: '/settings' },
  {
    name: 'settings-replay',
    path: '/settings/auto',
    answers: REPLAY,
    // The decisions a picked level would have taken differently, before it is saved.
    open: async (page) => {
      const main = page.getByRole('main');
      await main
        .getByRole('radiogroup', { name: /autonomy\.level$/ })
        .getByRole('radio', { name: 'Medium' })
        .click();
      await main.getByRole('link', { name: `${SHOWN.app}#87` }).scrollIntoViewIfNeeded();
    },
  },
  // The extension docs: each place an extension adds to, and Plugins with one that waits for approval.
  {
    name: 'extension-home',
    path: '/',
    answers: extensions.HOME,
    open: (page) => page.getByText('until 2027-01-31').scrollIntoViewIfNeeded(),
  },
  { name: 'extension-page', path: '/x/trails/visitors', answers: extensions.PAGE },
  {
    name: 'extension-action',
    path: '/board',
    answers: extensions.BOARD,
    // The confirmation the app shows before it runs an action.
    open: (page) => page.getByRole('main').getByRole('button', { name: 'deploy', exact: true }).click(),
  },
  { name: 'extension-board', path: '/board', answers: extensions.BOARD },
  {
    name: 'extension-task',
    path: '/tasks',
    answers: extensions.TASK,
    open: async (page) => {
      await page
        .getByRole('main')
        .getByRole('button', { name: 'Keep the map position when a note is reopened' })
        .press('Enter');
      await page.getByRole('main').getByRole('button', { name: 'second-review' }).scrollIntoViewIfNeeded();
    },
  },
  { name: 'extension-accounts', path: '/accounts', answers: extensions.ACCOUNTS },
  {
    name: 'extension-settings',
    path: '/settings/connect',
    answers: extensions.SETTINGS,
    open: (page) => page.getByRole('main').getByRole('group', { name: 'from', exact: true }).scrollIntoViewIfNeeded(),
  },
  {
    name: 'extension-installed',
    path: '/settings/connect',
    answers: extensions.INSTALLED,
    // The extensions stand after the topic's rows.
    open: (page) =>
      page
        .getByRole('main')
        .getByRole('row', { name: /deploys/ })
        .scrollIntoViewIfNeeded(),
  },
];
const SCHEMES = ['light', 'dark'] as const;

for (const { name, path, answers, open } of SHOTS) {
  for (const colorScheme of SCHEMES) {
    test(`${name} in the ${colorScheme} scheme`, async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.emulateMedia({ colorScheme });
      await page.route('**/api/**', (route) => {
        const request = route.request();
        const address = new URL(request.url());
        const asked = `${request.method()} ${address.pathname}`;
        const json = address.pathname.startsWith('/api/tasks/')
          ? taskAnswer(address, tasks, NOW)
          : (answers?.[asked] ?? ANSWERS[asked]);
        if (typeof json === 'string') return route.fulfill({ body: json, contentType: 'text/plain; charset=utf-8' });
        return json === undefined ? route.abort() : route.fulfill({ json });
      });
      await page.goto(new URL(path, served()).href);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await open?.(page);
      // The live log keeps its note in place, empty while it follows.
      await expect(page.getByRole('status').and(page.locator(':not(.live-log-note:empty)'))).toHaveCount(0);
      // A question before a looser change is read out as an alert.
      await expect(page.getByRole('alert').and(page.locator(':not(.setting-question *)'))).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect(page).toHaveScreenshot(`${name}-${colorScheme}.png`);
    });
  }
}
