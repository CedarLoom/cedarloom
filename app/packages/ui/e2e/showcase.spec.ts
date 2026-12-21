import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { ANSWERS, SHOWN } from './showcase-data.ts';
import { NOW } from './showcase-tasks.ts';

// The screenshots of README.md and the app's docs, one per view and color scheme, rendered from the showcase data.
const served = appServer();

// In the order of the app's navigation (VIEWS in src/views.tsx).
const SHOTS: { name: string; path: string; open?: (page: Page) => Promise<void> }[] = [
  { name: 'home', path: '/' },
  { name: 'inbox', path: '/inbox' },
  {
    name: 'inbox-gate',
    path: '/inbox',
    // A critical owner gate asks before it approves.
    open: (page) => page.getByRole('main').getByRole('button', { name: 'Approve' }).click(),
  },
  { name: 'board', path: '/board' },
  { name: 'board-filtered', path: `/board?repo=${SHOWN.repo}` },
  { name: 'projects', path: '/projects' },
  { name: 'changes', path: `/changes?clone=${SHOWN.app}` },
  {
    name: 'change',
    path: `/changes/${SHOWN.change}?clone=${SHOWN.app}`,
    // A change opened by URL focuses its list link; the screenshot shows the view at rest.
    open: (page) => page.getByRole('link', { name: 'All changes' }).blur(),
  },
  { name: 'tasks', path: '/tasks' },
  {
    name: 'task',
    path: '/tasks',
    open: (page) => page.getByRole('main').getByRole('button', { name: SHOWN.task }).click(),
  },
  {
    name: 'task-runs',
    path: '/tasks',
    open: async (page) => {
      await page.getByRole('main').getByRole('button', { name: SHOWN.task }).click();
      await page.getByRole('main').getByRole('tab', { name: 'Runs' }).click();
    },
  },
  {
    name: 'task-artifact',
    path: '/tasks',
    open: async (page) => {
      await page.getByRole('main').getByRole('button', { name: SHOWN.task }).click();
      await page.getByRole('main').getByRole('tab', { name: 'Artifacts' }).click();
      await page.getByRole('main').getByRole('button', { name: 'Open' }).first().click();
    },
  },
  { name: 'cost', path: '/cost' },
  { name: 'metrics', path: '/metrics' },
  { name: 'bench', path: '/bench' },
  { name: 'health', path: '/health' },
  { name: 'logs', path: '/health?tab=logs' },
  { name: 'kaizen', path: '/kaizen' },
  { name: 'mishaps', path: '/kaizen?tab=mishaps' },
  { name: 'proposals', path: '/kaizen?tab=proposals' },
  { name: 'settings', path: `/settings?clone=${SHOWN.app}` },
];
const SCHEMES = ['light', 'dark'] as const;

for (const { name, path, open } of SHOTS) {
  for (const colorScheme of SCHEMES) {
    test(`${name} in the ${colorScheme} scheme`, async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.emulateMedia({ colorScheme });
      await page.route('**/api/**', (route) => {
        const request = route.request();
        const json = ANSWERS[`${request.method()} ${new URL(request.url()).pathname}`];
        if (typeof json === 'string') return route.fulfill({ body: json, contentType: 'text/plain; charset=utf-8' });
        return json === undefined ? route.abort() : route.fulfill({ json });
      });
      await page.goto(new URL(path, served()).href);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await open?.(page);
      await expect(page.getByRole('status')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect(page).toHaveScreenshot(`${name}-${colorScheme}.png`);
    });
  }
}
