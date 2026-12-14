import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { ANSWERS, NOW, SHOWN } from './showcase-data.ts';

// The screenshots of README.md and the site, one per view and color scheme, rendered from the showcase data.
const served = appServer();

// In the order of the app's navigation (VIEWS in src/views.tsx), which the Web UI page follows.
const SHOTS: { name: string; path: string; open?: (page: Page) => Promise<void> }[] = [
  { name: 'home', path: '/' },
  { name: 'board', path: '/board' },
  { name: 'board-filtered', path: `/board?repo=${SHOWN.repo}` },
  { name: 'changes', path: '/changes' },
  {
    name: 'change',
    path: `/changes/${SHOWN.change}`,
    // A change opened by URL focuses its list link; the screenshot shows the view at rest.
    open: (page) => page.getByRole('link', { name: 'All changes' }).blur(),
  },
  { name: 'tasks', path: '/tasks' },
  {
    name: 'task',
    path: '/tasks',
    open: (page) => page.getByRole('main').getByRole('button', { name: SHOWN.task }).click(),
  },
  { name: 'cost', path: '/cost' },
  { name: 'flow', path: '/flow' },
  { name: 'bench', path: '/bench' },
  { name: 'health', path: '/health' },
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

test('README.md, the Web UI and the Getting started page show each screenshot in both schemes', () => {
  const shown = ['README.md', 'site/docs/web-ui.md', 'site/docs/getting-started.md']
    .map((file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'))
    .join('\n');
  for (const { name } of SHOTS) {
    for (const scheme of SCHEMES) expect(shown).toContain(`img/screenshots/${name}-${scheme}.png`);
  }
});

test('the Web UI page shows the screenshots in the order of the navigation', () => {
  const page = readFileSync(new URL('../../../site/docs/web-ui.md', import.meta.url), 'utf8');
  const at = SHOTS.map(({ name }) => page.indexOf(`img/screenshots/${name}-light.png`));
  expect(at).not.toContain(-1);
  expect(at).toEqual(at.toSorted((a, b) => a - b));
});
