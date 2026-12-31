import { readFileSync } from 'node:fs';
import { HoldChange, TicketReady, Tickets } from '@cedarloom/core';
import { expect, type Page, type Route, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { accessibleInBoth, dashboards, fitsEverywhere, machine, target, viewWith } from './fixtures.ts';
import { unmoved } from './unmoved.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

const recorded = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}.json`, import.meta.url), 'utf8'));

// The open tickets over the recorded tickets, whose holds answer; `sent` collects what the page posts.
const open = async (page: Page) => {
  const { tickets } = Tickets.parse(recorded('tickets'));
  const sent: [string, unknown][] = [];
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/tickets': () => [200, { tickets, findings: [] }],
      'GET /api/tickets/view': () => [200, recorded('issue-view')],
      'POST /api/watcher/hold': (request) => {
        const { issue, hold } = HoldChange.parse(request.postDataJSON());
        for (const ticket of tickets) if (`${ticket.repo}#${ticket.number}` === issue) ticket.held = hold;
        return [200, { changed: true, output: '' }];
      },
      'POST /api/tickets/ready': (request) => {
        const { refine } = TicketReady.parse(request.postDataJSON());
        return [200, { added: [...(refine ? ['cl:refine'] : []), 'cl:ready-for-agent'] }];
      },
      'POST /api/tickets/unready': () => [200, { output: '' }],
    },
    '/tickets?tab=open',
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/metrics')) {
      sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
    }
  });
  await expect(page.getByRole('main').getByRole('table')).toBeVisible();
  return { panel: page.getByRole('main'), sent };
};

const tick = (page: Page, ref: string) => page.getByRole('checkbox', { name: new RegExp(`${ref}$`) }).check();
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).press('Enter');

// Ticks the tickets, runs the action and takes it back by keyboard; answers what the page posted for both.
const actAndUndo = async (page: Page, sent: [string, unknown][], name: string, refs: readonly string[]) => {
  sent.length = 0;
  // oxlint-disable-next-line no-await-in-loop -- one after the other
  for (const ref of refs) await tick(page, ref);
  // The list is read anew after the action before.
  await expect(page.getByRole('button', { name, exact: true })).toBeEnabled();
  await press(page, name);
  await page.getByRole('button', { name: /^Undo: / }).press('Enter');
  await expect.poll(() => sent.length).toBe(refs.length * 2);
  await page.getByRole('button', { name: 'Clear ticks' }).click();
  return [...sent];
};

test('the page Tickets holds the start order under the free slots, and the open tickets', async ({ page }) => {
  const { panel } = await open(page);
  await expect(panel.getByRole('tab')).toHaveText(['Start order', 'Open tickets']);
  await panel.getByRole('tab', { name: 'Start order' }).click();
  await expect(page).toHaveURL(new URL('/tickets', target.url).href);
  await expect(panel).toContainText('Workers 1 of an automatic cap');
  await expect(panel.getByRole('columnheader', { name: 'Ticket' })).toBeVisible();
});

test('lists the tickets by state with counts and reasons, and the address keeps search and chip', async ({ page }) => {
  const { panel } = await open(page);
  await expect(panel.getByRole('radiogroup', { name: 'State' })).toContainText('To refine 2');
  await panel.getByRole('radio', { name: 'To refine 2' }).focus();
  await page.keyboard.press('Space');
  await expect(panel.getByRole('row')).toHaveCount(3);
  await panel.getByRole('searchbox').fill('accents');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(page).toHaveURL(/q=accents/);
  await expect(page).toHaveURL(/state=refine/);
  await page.reload();
  await expect(panel.getByRole('searchbox')).toHaveValue('accents');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('cell', { name: 'too thin at its last triage: Which page it means.' })).toBeVisible();

  await panel.getByRole('button', { name: 'Search finds nothing for words with accents' }).press('Enter');
  const pane = page.getByRole('complementary');
  await expect(pane).toContainText('ready check: no Done when section');
  await expect(pane).toContainText('The menu stays open');
  await expect(pane).toContainText('Blocked by acme/site#38');
  await expect(pane.getByRole('link', { name: 'acme/site#44' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/issues/44',
  );
  await page.keyboard.press('Escape');
  await expect(pane).toBeHidden();
});

test('Refine and build and Mark ready work for one and several tickets, and Undo takes them back', async ({ page }) => {
  const { sent } = await open(page);
  for (const [name, refine, labels] of [
    ['Refine and build', true, ['cl:refine', 'cl:ready-for-agent']],
    ['Mark ready', false, ['cl:ready-for-agent']],
  ] as const) {
    for (const refs of [['acme/site#41'], ['acme/site#41', 'acme/app#12']]) {
      // oxlint-disable-next-line no-await-in-loop -- one round after the other
      expect(await actAndUndo(page, sent, name, refs)).toEqual([
        ...refs.map((issue) => ['/api/tickets/ready', { issue, refine }]),
        ...refs.toReversed().map((issue) => ['/api/tickets/unready', { issue, labels }]),
      ]);
    }
  }
});

test('Put off and Release work for one and several tickets, and Undo takes them back', async ({ page }) => {
  const { sent } = await open(page);
  for (const [name, refs, hold] of [
    ['Put off', ['acme/site#41'], true],
    ['Put off', ['acme/site#41', 'acme/app#12'], true],
    ['Release', ['acme/site#29'], false],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one round after the other
    const posted = await actAndUndo(page, sent, name, refs);
    expect(posted.map(([, body]) => body)).toEqual([
      ...refs.map((issue) => ({ issue, hold })),
      ...refs.toReversed().map((issue) => ({ issue, hold: !hold })),
    ]);
  }
});

test('a refusal midway shows why and keeps Undo for the tickets done before it', async ({ page }) => {
  const { sent } = await open(page);
  await page.route('**/api/tickets/ready', (route) =>
    route.request().postDataJSON().issue === 'acme/app#12'
      ? route.fulfill({ status: 502, json: { code: 'api.internal', params: {} } })
      : route.fallback(),
  );
  await tick(page, 'acme/site#41');
  await tick(page, 'acme/app#12');
  await press(page, 'Mark ready');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Undo: acme/site#41: marked ready' }).press('Enter');
  await expect
    .poll(() => sent.at(-1))
    .toEqual(['/api/tickets/unready', { issue: 'acme/site#41', labels: ['cl:ready-for-agent'] }]);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an idea is filed once per press: a refusal and a lost answer keep the text, a filed one clears it', async ({
  page,
}) => {
  const { sent } = await open(page);
  const answers: ((route: Route) => Promise<void>)[] = [
    (route) => route.fulfill({ status: 502, json: { code: 'command.missing', params: { command: 'cedarloom' } } }),
    (route) => route.abort(),
    (route) => route.fulfill({ json: { output: 'https://github.com/acme/site/issues/52\n' } }),
  ];
  await page.route('**/api/tickets/idea', (route) => answers.shift()?.(route));
  const field = page.getByRole('textbox', { name: 'Idea' });
  await field.fill('Sort the widgets');
  await unmoved(page, async () => {
    await press(page, 'Plan it');
    await expect(page.getByRole('status')).toContainText('cedarloom');
  });
  await expect(field).toHaveValue('Sort the widgets');
  await press(page, 'File as it is');
  await expect(page.getByRole('status')).toContainText('Check Tickets first');
  await expect(field).toHaveValue('Sort the widgets');
  await press(page, 'Plan it');
  await expect(page.getByRole('link', { name: 'https://github.com/acme/site/issues/52' })).toBeVisible();
  await expect(field).toHaveValue('');
  const idea = { repo: 'acme/site', text: 'Sort the widgets' };
  expect(sent).toEqual([
    ['/api/tickets/idea', { ...idea, plan: true }],
    ['/api/tickets/idea', { ...idea, plan: false }],
    ['/api/tickets/idea', { ...idea, plan: true }],
  ]);
});

test('fits from 320 to 1440 px, moves nothing on a tick and passes axe', async ({ page }) => {
  await open(page);
  // The bar of the ticked rows comes into reach on a tick and leaves it once none is ticked.
  await unmoved(page, () => tick(page, 'acme/site#41'), '.listing-bar');
  // The focus of the sticky bar's button scrolls on its own, so it comes first.
  await page.getByRole('button', { name: 'Put off', exact: true }).focus();
  await unmoved(
    page,
    async () => {
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: /^Undo: / })).toBeVisible();
    },
    '.listing-bar',
  );
  await fitsEverywhere(page);
  await accessibleInBoth(page);
  await page.getByRole('button', { name: /accents/ }).click();
  await accessibleInBoth(page);
});

test('Run triage starts nothing on a no, and on a yes shows the run, also after a reload, then its result', async ({
  page,
}) => {
  let running = false;
  let last: unknown = null;
  let starts = 0;
  await viewWith(
    page,
    {
      ...machine,
      ...dashboards,
      'GET /api/triage': () => [200, { last }],
      'GET /api/triage-run': () => [200, { running }],
      'POST /api/triage-run': () => {
        starts += 1;
        running = true;
        return [200, { running }];
      },
    },
    '/kaizen?tab=triage',
  );
  const run = page.getByRole('button', { name: 'Run triage' }).first();
  await run.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(run).toBeFocused();
  expect(starts).toBe(0);

  await run.click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Triage is running.').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Triage is running.').first()).toBeVisible();
  last = recorded('triage-last');
  running = false;
  await expect(page.getByRole('cell', { name: 'Too thin to build from' }).first()).toBeVisible();
  expect(starts).toBe(1);
});
