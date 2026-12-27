import { readdirSync, readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { z } from 'zod';
import { appServer } from './app-server.ts';
import {
  target,
  accessible,
  accessibleInBoth,
  endedTask,
  fitsEverywhere,
  HASH,
  inBothSchemes,
  type Reply,
  type Answers,
  templateRuns,
  viewWith,
} from './fixtures.ts';
import { settingsRead } from './view-fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// A flow with side outcomes into end steps: a built-in copy, read-only, and a user copy, editable.
const FLOW_STEPS = [
  {
    id: 'ready',
    kind: 'script',
    writeAccess: 'read-only',
    script: 'ready-check',
    transitions: { ok: 'build', rejected: 'not-ready', fail: 'failed' },
  },
  {
    id: 'build',
    kind: 'skill',
    skill: 'workflow',
    writeAccess: 'workspace',
    transitions: { ok: 'gate', fail: 'failed' },
  },
  {
    id: 'gate',
    kind: 'gate',
    writeAccess: 'read-only',
    gateKind: 'owner',
    transitions: { approved: 'merged', rejected: 'failed' },
  },
  { id: 'merged', kind: 'end', writeAccess: 'read-only', outcome: 'merged' },
  { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  { id: 'not-ready', kind: 'end', writeAccess: 'read-only', outcome: 'not-ready' },
];
const flowShown = (id: string, name: string, layer: 'builtin' | 'extension' | 'user') => ({
  id,
  layer,
  file: `/flows/${name}.flow.json`,
  planHash: HASH,
  template: {
    schemaVersion: 1,
    id,
    name,
    description: 'From a ready issue to a merge.',
    entry: 'ready',
    steps: FLOW_STEPS,
  },
  extensionChecks: [],
  usedBy: { chains: [], triggers: [], defaults: [], unread: [] },
  resolvedSteps: null,
  resolvedInstructions: null,
  resolveError: null,
});
// The flows list's templates: Implement with review and the user's Quick.
const FLOW_TEMPLATES = [
  {
    id: 'builtin/implement-review',
    name: 'Implement with review',
    layer: 'builtin',
    file: '/flows/implement-review.flow.json',
    planHash: HASH,
    steps: FLOW_STEPS.map(({ id, kind }) => ({ id, kind })),
  },
  {
    id: 'quick',
    name: 'Quick',
    layer: 'user',
    file: '/flows/Quick.flow.json',
    planHash: HASH,
    steps: [
      { id: 'check', kind: 'skill' },
      { id: 'done', kind: 'end' },
    ],
  },
  {
    id: 'builtin/shape',
    name: 'Shape',
    layer: 'builtin',
    file: '/flows/shape.flow.json',
    planHash: HASH,
    steps: [{ id: 'plan', kind: 'skill' }],
  },
];
const flowAnswers: Answers = {
  'GET /api/flows': () => [
    200,
    {
      templates: FLOW_TEMPLATES,
    },
  ],
  'GET /api/flows/show?id=builtin/implement-review': () => [
    200,
    flowShown('builtin/implement-review', 'Implement with review', 'builtin'),
  ],
  'GET /api/flows/show?id=quick': () => [200, flowShown('quick', 'Quick', 'user')],
  'GET /api/flows/catalog': () => [200, { skills: [], scripts: [], modelRoles: [], instructions: [], variables: [] }],
  'GET /api/journal': () => [200, { runs: [], findings: [] }],
};

// Wide enough that the step panel sits beside the canvas.
const FLOW_VIEWPORT = { width: 1600, height: 1000 };
// Polled: after a resize the sidebar takes its phone layout one render later than the styles.
const fitsWidth = (page: Page): Promise<void> =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
const flowCard = (page: Page, id: string): Locator => page.locator(`.react-flow__node[data-id="${id}"]`);
// Drags with the mouse from the center of `from` to the center of `to`, in steps, as React Flow's handlers expect,
// once the canvas has left React Flow's initial viewport for the opening view.
const dragBetween = async (page: Page, from: Locator, to: Locator): Promise<void> => {
  await expect(page.locator('.react-flow__viewport')).not.toHaveAttribute('style', /translate\(0px, 0px\) scale\(1\)/);
  await from.hover();
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (a === null || b === null) throw new Error('a drag end is not visible');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
};

// The canvas's transform once it has left React Flow's initial one, for the opening view.
const openedViewport = async (page: Page): Promise<{ viewport: Locator; placed: string | null }> => {
  const viewport = page.locator('.react-flow__viewport');
  await expect(viewport).not.toHaveAttribute('style', /translate\(0px, 0px\) scale\(1\)/);
  return { viewport, placed: await viewport.getAttribute('style') };
};

const flowPanel = (page: Page): Locator => page.getByRole('complementary', { name: 'Step and flow settings' });

test('flows canvas: a built-in flow shows its steps as cards in stages, names its ends on them and fades other lines on hover', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, flowAnswers, '/flows?id=builtin/implement-review&tab=steps');
  const canvas = page.getByRole('application', { name: 'Flow diagram for Implement with review' });
  await expect(canvas.getByRole('group', { name: /^Step ready \(script\)/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  await expect(canvas.locator('.flows-stage-name')).toHaveText(['Prepare', 'Build']);
  await expect(canvas.locator('.flows-card-title')).toHaveText(['Ready', 'Build', 'Gate']);
  await expect(flowCard(page, 'ready')).toContainText('ends: Not ready');
  await expect(canvas.locator('.react-flow__handle.connectable')).toHaveCount(0);
  await flowCard(page, 'gate').hover();
  await expect(page.locator('.react-flow__edge[data-id="ready:build"]')).toHaveClass(/flows-edge-faded/);
  await expect(page.locator('.react-flow__edge[data-id="build:gate"]')).not.toHaveClass(/flows-edge-faded/);
  await canvas.getByRole('group', { name: /^Step gate/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/step=gate/);
  await accessible(page);
});

test('flows canvas: the wheel scrolls the page, a selected step keeps it in place, Full screen zooms and pans', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await viewWith(page, flowAnswers, '/flows?id=builtin/implement-review&tab=steps');
  const { viewport, placed } = await openedViewport(page);
  await flowCard(page, 'ready').hover();
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  expect(await viewport.getAttribute('style')).toBe(placed);
  await flowCard(page, 'build').hover();
  const scrolled = await page.evaluate(() => window.scrollY);
  await flowCard(page, 'build').click();
  await expect(page).toHaveURL(/step=build/);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(page.locator('.react-flow__minimap')).toBeVisible();
  await expect.poll(() => viewport.getAttribute('style')).not.toBe(placed);
  const opening = await viewport.getAttribute('style');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => viewport.getAttribute('style')).not.toBe(opening);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  await expect.poll(() => viewport.getAttribute('style')).toBe(placed);
});

// The flows the plugin ships, as the CLI reads them.
const SHIPPED = new URL('../../../../plugins/cedarloom/skills/workflow/assets/flows/', import.meta.url);
const ShippedFlow = z.looseObject({ id: z.string(), name: z.string() });
const shipped = (file: string) => ShippedFlow.parse(JSON.parse(readFileSync(new URL(file, SHIPPED), 'utf8')));
const shippedAnswers = (template: z.infer<typeof ShippedFlow>, layer: 'builtin' | 'user'): Answers => ({
  ...flowAnswers,
  [`GET /api/flows/show?id=${template.id}`]: () => [200, { ...flowShown(template.id, template.name, layer), template }],
});

// Each line that runs through a card, as drawn, by the line and the card; both are placed in the canvas's own pixels.
const crossings = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('.react-flow__node-step')].map((node) => {
      const { m41: x, m42: y } = new DOMMatrix(node.style.transform);
      const card = node.querySelector<HTMLElement>('.flows-card') ?? node;
      return { id: node.dataset['id'], x, y, right: x + card.offsetWidth, bottom: y + card.offsetHeight };
    });
    return [...document.querySelectorAll<SVGPathElement>('path.react-flow__edge-path')].flatMap((path) => {
      const points = Array.from({ length: Math.ceil(path.getTotalLength() / 2) }, (_, at) =>
        path.getPointAtLength(at * 2),
      );
      return cards
        .filter((card) =>
          // A pixel inside the border, where a line starts and ends.
          points.some(({ x, y }) => x > card.x + 1 && x < card.right - 1 && y > card.y + 1 && y < card.bottom - 1),
        )
        .map((card) => `${path.id} runs through ${String(card.id)}`);
    });
  });

const SHOWN = readdirSync(SHIPPED)
  .filter((name) => name.endsWith('.flow.json'))
  .flatMap((file) => [
    { file, layer: 'builtin' as const, use: 'read' },
    { file, layer: 'user' as const, use: 'edit' },
  ]);
for (const { file, layer, use } of SHOWN) {
  test(`flows lines: no line of ${file}, open to ${use}, crosses a card at 1600 or 390 pixels`, async ({ page }) => {
    const template = shipped(file);
    await page.setViewportSize(FLOW_VIEWPORT);
    await viewWith(page, shippedAnswers(template, layer), `/flows?id=${template.id}&tab=steps`);
    await expect(page.locator('.react-flow__node-step').first()).toBeVisible();
    expect(await crossings(page)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.locator('.flows-scroll').evaluate((box) => box.clientWidth)).toBeLessThan(390);
    expect(await crossings(page)).toEqual([]);
    await fitsWidth(page);
  });
}

// A run of `template` that went through `steps` and is at the last one, 20 minutes before 12:00 on 10 December.
// The branch each review of implement-review runs in.
const BRANCH: Partial<Record<string, string[]>> = { review: ['reviews:code'], security: ['reviews:security'] };

const runThrough = (template: string, issue: number, steps: string[], more: object = {}) => ({
  runId: `run-${String(issue)}`,
  repo: 'acme/app',
  tracker: null,
  issue,
  pr: null,
  template,
  risk: 'high',
  step: steps.at(-1),
  status: 'open',
  gates: {},
  steps: steps.map((step, index) => ({
    step,
    branchPath: BRANCH[step],
    status: index === steps.length - 1 ? 'running' : 'ok',
    startedAt: '2026-12-10T11:40:00.000Z',
    endedAt: index === steps.length - 1 ? null : '2026-12-10T11:40:00.000Z',
  })),
  ...more,
});

test('flows tasks: a step shows its running tasks, stuck ones first, and the lines they took are marked', async ({
  page,
}) => {
  const template = shipped('implement-review.flow.json');
  const building = ['ready', 'classify', 'spec', 'build'];
  const runs = [
    ...Array.from({ length: 10 }, (_, index) => runThrough(template.id, index + 1, building)),
    runThrough(template.id, 11, building, { waiting: { kind: 'question', reason: 'Which currency?' } }),
    runThrough(template.id, 12, [...building, 'stale', 'behavior', 'review', 'security', 'fix', 'recheck', 'fix']),
  ];
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(
    page,
    { ...shippedAnswers(template, 'builtin'), 'GET /api/journal': () => [200, { runs, findings: [] }] },
    `/flows?id=${template.id}&tab=steps`,
  );
  const build = flowCard(page, 'build');
  await expect(build).toHaveAccessibleName(/11 active runs \(1 stuck\)/);
  await expect(build.locator('.flows-task')).toHaveCount(8);
  await expect(build.locator('.flows-task').first()).toHaveAttribute('data-mark', 'stuck');
  await expect(build.locator('.flows-tasks')).toContainText('+3');
  await expect(flowCard(page, 'fix').locator('.flows-task')).toHaveAttribute('data-mark', 'again');
  await accessible(page);
  await inBothSchemes(page, 'flow-steps');
  // As high as the whole page: Chromium draws the icons of the scaled canvas a fraction of a pixel apart by how far the page is scrolled.
  await page.setViewportSize({ width: 390, height: 4000 });
  await inBothSchemes(page, 'flow-steps-narrow');
});

// Forty tasks spread over the steps of implement-review, two of them with an open question.
const fortyRuns = (template: string) => {
  const way = ['ready', 'classify', 'spec', 'build', 'stale', 'behavior', 'review', 'security', 'fix', 'recheck'];
  const counts = [2, 1, 3, 18, 0, 1, 3, 2, 2, 2];
  const at = [...way.map((_, index) => way.slice(0, index + 1)), [...way, 'gate']];
  return [...counts, 6].flatMap((count, index) =>
    Array.from({ length: count }, (_, nth) =>
      runThrough(
        template,
        index * 20 + nth + 1,
        at[index] ?? [],
        nth === 0 && count > 5 ? { waiting: { kind: 'question', reason: 'Which currency?' } } : {},
      ),
    ),
  );
};

test('flows overview: it opens first with 40 tasks on one screen, its stages side by side, and a click opens a step', async ({
  page,
}) => {
  const template = shipped('implement-review.flow.json');
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await page.setViewportSize({ width: 1440, height: 900 });
  const runs = fortyRuns(template.id);
  await viewWith(
    page,
    { ...shippedAnswers(template, 'builtin'), 'GET /api/journal': () => [200, { runs, findings: [] }] },
    `/flows?id=${template.id}`,
  );
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('40 tasks', { exact: true })).toBeVisible();
  const overview = page.getByRole('group', { name: 'Overview of Implement with review' });
  const boxes = (): Promise<{ x: number; bottom: number }[]> =>
    overview.locator('.flows-overview-stage').evaluateAll((stages) =>
      stages.map((stage) => {
        const { x, bottom } = stage.getBoundingClientRect();
        return { x, bottom };
      }),
    );
  await expect(overview.locator('.flows-stage-name')).toHaveText(['Prepare', 'Build', 'Review', 'Merge']);
  expect(new Set((await boxes()).map(({ x }) => x)).size).toBe(4);
  expect(Math.max(...(await boxes()).map(({ bottom }) => bottom))).toBeLessThanOrEqual(900);
  await expect(overview.getByRole('button', { name: /^Gate/ })).toContainText('findings: Recheck');
  await inBothSchemes(page, 'flow-overview');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => new Set((await boxes()).map(({ x }) => x)).size).toBe(1);
  await fitsWidth(page);
  await inBothSchemes(page, 'flow-overview-narrow');
  await overview.getByRole('button', { name: /^Build/ }).click();
  await expect(page).toHaveURL(/step=build/);
  await expect(page).toHaveURL(/tab=steps/);
  await expect(flowCard(page, 'build').locator('.flows-card')).toHaveAttribute('data-selected', 'true');
  await expect(flowCard(page, 'build')).toBeInViewport();
});

test('flows overview: ten tasks arrive and their list opens without moving a card or changing its height', async ({
  page,
}) => {
  const template = shipped('implement-review.flow.json');
  const now = new Date('2026-12-10T12:00:00.000Z');
  const runs: object[] = [];
  await page.clock.install({ time: now });
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewWith(
    page,
    { ...shippedAnswers(template, 'builtin'), 'GET /api/journal': () => [200, { runs, findings: [] }] },
    `/flows?id=${template.id}`,
  );
  const overview = page.getByRole('group', { name: 'Overview of Implement with review' });
  const count = page.locator('.flows-legend .flows-card-note');
  const cards = () =>
    overview.locator('.flows-card').evaluateAll((all) =>
      all.map((card) => {
        const { x, y, width, height } = card.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  await expect(count).toHaveText('0 tasks');
  const before = await cards();
  expect(before).toHaveLength(13);
  const way = ['ready', 'classify', 'spec', 'build'];
  runs.push(...Array.from({ length: 10 }, (_, nth) => runThrough(template.id, nth + 1, way)));
  await page.clock.runFor(60_000);
  await expect(count).toHaveText('10 tasks');
  expect(await cards()).toEqual(before);
  await overview.getByRole('button', { name: '+5 more tasks at Build' }).press('Enter');
  const list = page.getByRole('dialog', { name: 'Build' });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  await expect(list).toContainText('acme/app#10');
  expect(await cards()).toEqual(before);
  await accessible(page);
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  runs.length = 0;
  await page.clock.runFor(60_000);
  await expect(count).toHaveText('0 tasks');
  expect(await cards()).toEqual(before);
});

const inBranch = (id: string) => ({
  id,
  entry: 'run',
  steps: [
    { id: 'run', kind: 'instruction', writeAccess: 'read-only', text: 'Check it.', transitions: { ok: 'done' } },
    { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
  ],
});
// A flow with a parallel step of two branches, then one of five, which starts folded.
const PARALLEL_FLOW = {
  ...flowShown('quick', 'Quick', 'user').template,
  entry: 'reviews',
  steps: [
    {
      id: 'reviews',
      kind: 'parallel',
      writeAccess: 'read-only',
      branches: ['code', 'security'].map(inBranch),
      transitions: { ok: 'checks', fail: 'failed' },
    },
    {
      id: 'checks',
      kind: 'parallel',
      writeAccess: 'read-only',
      branches: ['lint', 'types', 'unit', 'browser', 'links'].map(inBranch),
      transitions: { ok: 'gate', fail: 'failed' },
    },
    ...FLOW_STEPS.filter(({ id }) => !['ready', 'build', 'not-ready'].includes(id)),
  ],
};

test('flows unsaved: a changed flow is kept over another flow, another page and a reload, and the page says so', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, stepKindAnswers({}), '/flows?id=quick&tab=steps');
  const list = page.getByRole('list', { name: 'Flows', exact: true });
  const added = flowCard(page, 'gate-1');
  const line = page.getByRole('status').filter({ hasText: 'Not saved' });
  await page.getByRole('button', { name: /^Add step Gate/ }).press('Enter');
  await expect(line).toContainText('when you leave the page');
  await list.getByRole('button', { name: /^Shape/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Not saved: Quick' }).click();
  await expect(added).toHaveCount(1);
  await page.getByRole('tab', { name: 'Runs', exact: true }).click();
  await expect(page).toHaveURL(/\/flows\/runs/);
  await page.goBack();
  await expect(added).toHaveCount(1);
  await page.reload();
  await expect(added).toHaveCount(1);
  await inBothSchemes(page, 'flow-unsaved');
  await line.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click();
  await expect(added).toHaveCount(0);
});

for (const width of [1600, 768])
  test(`flows side column: at ${width}px a step opens beside the drawing, which keeps its place and zoom`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await viewWith(page, flowAnswers, '/flows?id=builtin/implement-review&tab=steps');
    const { viewport, placed } = await openedViewport(page);
    // In view before it is measured, so the key's focus does not scroll to it.
    await flowCard(page, 'ready').scrollIntoViewIfNeeded();
    const before = await flowCard(page, 'ready').boundingBox();
    await flowCard(page, 'ready').press('Enter');
    await expect(flowPanel(page)).toContainText('ready');
    expect(await viewport.getAttribute('style')).toBe(placed);
    expect(await flowCard(page, 'ready').boundingBox()).toEqual(before);
  });

const cutLabels = (page: Page): Promise<(string | null)[]> =>
  page
    .getByRole('main')
    .locator('.flows-card-title, .flows-card-line, .flows-card-note, .flows-edge-words > span')
    .evaluateAll((labels) =>
      labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent),
    );

for (const locale of ['en', 'de'])
  test.describe(`in ${locale}`, () => {
    test.use({ locale });
    for (const width of [320, 390, 768, 900, 1280, 1440])
      test(`flows labels: at ${width}px no label is cut in Steps and in Overview`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await viewWith(page, flowAnswers, '/flows?id=builtin/implement-review&tab=steps');
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(flowCard(page, 'ready')).toBeVisible();
        await expect.poll(() => cutLabels(page)).toEqual([]);
        await fitsWidth(page);
        await page
          .getByRole('tab')
          .filter({ hasText: /^(Overview|Übersicht)$/ })
          .click();
        await expect(page.locator('.flows-overview-card').first()).toBeVisible();
        await expect.poll(() => cutLabels(page)).toEqual([]);
        await fitsWidth(page);
      });
  });

test('flows risk: a picked risk level greys out the steps it skips, in both views', async ({ page }) => {
  const shown = flowShown('quick', 'Quick', 'user');
  const gates = { review: 0, fixRounds: 0, recheck: 'never', spec: false, securityReview: false };
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(
    page,
    {
      ...flowAnswers,
      'GET /api/flows/show?id=quick': () => [
        200,
        {
          ...shown,
          template: {
            ...shown.template,
            gates: { low: gates },
            steps: FLOW_STEPS.map((step) => (step.id === 'build' ? { ...step, role: 'review' } : step)),
          },
        },
      ],
      'GET /api/settings': () => [200, settingsRead],
    },
    '/flows?id=quick',
  );
  const skipped = page.locator('[data-skipped]');
  await expect(skipped).toHaveCount(0);
  await page.getByLabel('Risk level').selectOption('low');
  await expect(skipped).toContainText(['Skipped']);
  await page.getByRole('tab', { name: 'Steps', exact: true }).click();
  await expect(skipped).toContainText(['Skipped']);
  await accessibleInBoth(page);
});

test('flows parallel: branches share a box in both views, five start folded, and a step inside opens and is edited', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, shippedAnswers(PARALLEL_FLOW, 'user'), '/flows?id=quick');
  const overview = page.getByRole('group', { name: 'Overview of Quick' });
  await expect(overview.getByRole('group', { name: 'Reviews' }).getByRole('button', { name: /^Run/ })).toHaveCount(2);
  const folded = overview.getByRole('group', { name: 'Checks' });
  await expect(folded.getByRole('button', { name: /^Run/ })).toHaveCount(0);
  await folded.getByRole('button', { name: 'Show all' }).click();
  await expect(folded.getByRole('button', { name: /^Run/ })).toHaveCount(5);
  await accessible(page);
  await page.getByRole('tab', { name: 'Steps' }).click();
  const [code, security] = ['Code', 'Security'].map((name) =>
    flowCard(page, 'reviews').getByRole('group', { name }).getByRole('button'),
  );
  if (code === undefined || security === undefined) throw new Error('the box shows no branch');
  const [left, right] = [await code.boundingBox(), await security.boundingBox()];
  expect(left?.y).toBe(right?.y);
  expect(left?.x).toBeLessThan(right?.x ?? 0);
  await flowCard(page, 'checks').getByRole('button', { name: 'Show all' }).press('Enter');
  await expect(flowCard(page, 'checks').getByRole('button', { name: /^Run/ })).toHaveCount(5);
  await expect(page).not.toHaveURL(/step=/);
  expect(await crossings(page)).toEqual([]);
  await security.click();
  await expect(security).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('textbox', { name: 'Step ID' })).toHaveValue('run');
  await expect(page.getByRole('textbox', { name: 'Stage' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Text' }).fill('Look for secrets.');
  await inBothSchemes(page, 'flow-parallel');
  await page.getByRole('tab', { name: 'Definition' }).click();
  const definition = z
    .looseObject({ steps: z.array(z.looseObject({ branches: z.array(z.unknown()).optional() })) })
    .parse(JSON.parse(await page.getByRole('textbox', { name: 'Definition' }).inputValue()));
  const [first, second] = definition.steps[0]?.branches ?? [];
  expect(first).toEqual(inBranch('code'));
  expect(second).toMatchObject({ id: 'security', steps: [{ id: 'run', text: 'Look for secrets.' }, { id: 'done' }] });
});

test('flows canvas: Full screen keeps the step panel in reach, so a step is renamed without leaving it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(page, flowAnswers, '/flows?id=quick&tab=steps');
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await flowCard(page, 'build').dblclick();
  await expect(page.locator('#flows-step-id')).toBeFocused();
  await expect(page.locator('#flows-step-id')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
});

test('flows canvas: an editable flow connects two steps by drag, asks for the outcome and removes the line with Delete', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, flowAnswers, '/flows?id=quick&tab=steps');
  const line = page.locator('.react-flow__edge[data-id="build:ready"]');
  await dragBetween(
    page,
    flowCard(page, 'build').locator('.flows-card-out'),
    flowCard(page, 'ready').locator('.flows-card-in'),
  );
  await page.getByRole('menuitem', { name: 'retry' }).click();
  await expect(line).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Preview & save' })).toBeEnabled();
  await page.getByRole('group', { name: 'Outcome retry from build to ready' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect(line).toHaveCount(0);
  await accessible(page);
});

test('flows canvas: at 1280px the templates sit in a row above the flow and the canvas keeps the width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await viewWith(page, flowAnswers, '/flows?id=builtin/implement-review&tab=steps');
  const canvas = page.locator('.flows-canvas');
  await expect(canvas).toBeVisible();
  // Beside the step panel and the sidebar the flow still has room for a column of steps.
  expect((await canvas.boundingBox())?.width).toBeGreaterThanOrEqual(400);
  await fitsWidth(page);
  const box = await canvas.boundingBox();
  await page.getByRole('button', { name: /^Quick/ }).hover();
  await flowCard(page, 'build').click();
  expect(await canvas.boundingBox()).toEqual(box);
  await page.getByRole('button', { name: /^Quick/ }).click();
  await expect(page).toHaveURL(/id=quick/);
  await accessible(page);
});

test('flows panel: a built-in shows the selected step to read, and Duplicate to edit opens a copy on the same step', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, flowAnswers, '/flows?id=builtin/implement-review&tab=steps&step=build');
  const panel = flowPanel(page);
  await expect(panel.locator('input, select, textarea')).toHaveCount(0);
  await panel.getByRole('button', { name: 'gate', exact: true }).click();
  await expect(page).toHaveURL(/step=gate/);
  await expect(flowCard(page, 'gate').locator('.flows-card')).toHaveAttribute('data-selected', 'true');
  await panel.getByRole('button', { name: 'Duplicate to edit' }).press('Enter');
  await expect(page.locator('#flows-step-id')).toHaveValue('gate');
  await expect(panel).toBeFocused();
  await flowCard(page, 'gate').focus();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/step=/);
  await expect(panel.getByRole('textbox', { name: 'Name' })).toBeEditable();
  await accessible(page);
});

test("flows panel: an extension's flow is read-only, and Duplicate to edit opens a copy under an id of its own", async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  const clean = {
    id: 'acme/clean',
    name: 'Clean',
    layer: 'extension',
    file: '/flows/Clean.flow.json',
    planHash: HASH,
    steps: FLOW_STEPS.map(({ id, kind }) => ({ id, kind })),
  };
  await viewWith(
    page,
    {
      ...flowAnswers,
      'GET /api/flows': () => [200, { templates: [...FLOW_TEMPLATES, clean] }],
      'GET /api/flows/show?id=acme/clean': () => [200, flowShown('acme/clean', 'Clean', 'extension')],
    },
    '/flows?id=acme/clean&tab=steps',
  );
  await expect(page.getByRole('button', { name: /^Clean/ })).toContainText('Extension');
  const panel = flowPanel(page);
  await expect(panel.locator('input, select, textarea')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Duplicate to edit' }).click();
  await expect(panel.locator('input').first()).toHaveValue('clean-copy');
  await accessible(page);
});

test('flows edit: the palette adds a step, undo and redo step through it, Delete removes it, and the Definition tab follows', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, flowAnswers, '/flows?id=quick&tab=steps');
  await page.getByRole('button', { name: /^Add step Gate/ }).press('Enter');
  const added = flowCard(page, 'gate-1');
  await expect(added).toHaveCount(1);
  await expect(page).toHaveURL(/step=gate-1/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(added).toHaveCount(0);
  await expect(page).not.toHaveURL(/step=/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(added).toHaveCount(1);
  await page.getByRole('main').getByRole('button', { name: 'Undo' }).click();
  await expect(added).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await added.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/step=gate-1/);
  await page.keyboard.press('Delete');
  await expect(added).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(added).toHaveCount(1);
  await added.focus();
  await page.keyboard.press('Enter');
  await flowPanel(page).getByRole('button', { name: 'Remove step' }).click();
  await expect(added).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(added).toHaveCount(1);
  await flowCard(page, 'build').click();
  await expect(page).toHaveURL(/step=build/);
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(page.locator('.flows-keys')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Definition' }).click();
  const definition = page.getByRole('textbox', { name: 'Definition' });
  await definition.fill('{');
  await expect(page.getByRole('alert')).toBeVisible();
  await definition.fill(JSON.stringify({ ...flowShown('quick', 'Quick', 'user').template, name: 'Renamed' }));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Steps' }).click();
  await expect(page.getByRole('application', { name: 'Flow diagram for Renamed' })).toBeVisible();
  await accessible(page);
});

// The flows answers with a catalog of variables and a user instruction file, and a validate, preview and save that pass; saved holds
// the template the save sent.
const stepKindAnswers = (saved: { body?: unknown }): Answers => ({
  ...flowAnswers,
  'GET /api/flows/catalog': () => [
    200,
    {
      skills: [{ name: 'workflow', layer: 'core' }],
      scripts: [{ id: 'ready-check', writeAccess: 'read-only', watcherSafe: true }],
      modelRoles: ['build'],
      instructions: [{ file: 'triage.md', layer: 'user', sha256: HASH }],
      variables: [
        { name: 'repo', class: 'safe' },
        { name: 'issue', class: 'safe' },
        { name: 'steps.<id>.outcome', class: 'safe' },
        { name: 'steps.<id>.summary', class: 'untrusted' },
      ],
    },
  ],
  'POST /api/flows/validate': () => [200, { valid: true, id: 'quick', scope: 'user', planHash: HASH }],
  'POST /api/flows/preview': () => [
    200,
    {
      id: 'quick',
      file: '/flows/Quick.flow.json',
      previousPlanHash: HASH,
      nextPlanHash: HASH,
      changed: true,
      stepsAdded: [],
      stepsRemoved: [],
      stepsChanged: [],
    },
  ],
  'POST /api/flows/save': (request): Reply => {
    const body: unknown = request.postDataJSON();
    saved.body = body;
    return [200, { id: 'quick', file: '/flows/Quick.flow.json', previousPlanHash: HASH, planHash: HASH }];
  },
});

// Adds a script step and switches it to a command, by the keyboard.
const commandForm = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Add step Script/ }).press('Enter');
  await expect(page).toHaveURL(/step=script-1/);
  await page
    .getByRole('radiogroup', { name: 'What the script step runs' })
    .getByRole('radio', { name: 'Command' })
    .focus();
  await page.keyboard.press('Space');
};

// Adds a script step and makes it the command make {{issue}}, by the keyboard.
const addCommandStep = async (page: Page): Promise<void> => {
  await commandForm(page);
  await page.getByRole('textbox', { name: 'Program' }).fill('make');
  await page.getByRole('button', { name: 'Add an argument' }).press('Enter');
  await page.getByRole('button', { name: 'Insert variable into Argument 1' }).press('Enter');
  // An argument lists the safe variables alone: no worker's summary.
  await expect(page.getByRole('menuitem', { name: /summary/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '{{issue}}' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Argument 1' })).toHaveValue('{{issue}}');
};

// Adds an instruction step that follows the user's triage.md, by the keyboard.
const addFileStep = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Add step Instruction/ }).press('Enter');
  await expect(page).toHaveURL(/step=instruction-1/);
  await page
    .getByRole('radiogroup', { name: 'Where the instruction comes from' })
    .getByRole('radio', { name: 'File' })
    .focus();
  await page.keyboard.press('Space');
  await page.getByRole('combobox', { name: 'Instruction file' }).selectOption('triage.md');
};

// Opens step from and routes outcome to step to: the outcome's own select where it has one, else a new outcome.
const route = async (page: Page, from: string, outcome: string, to: string): Promise<void> => {
  await flowCard(page, from).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`step=${from}`));
  await expect(page.getByRole('textbox', { name: 'Step ID' })).toHaveValue(from);
  const existing = page.getByRole('combobox', { name: outcome, exact: true });
  if ((await existing.count()) > 0) {
    await existing.selectOption(to);
    return;
  }
  await page.getByRole('combobox', { name: 'Outcome', exact: true }).selectOption(outcome);
  await page.getByRole('combobox', { name: 'Target', exact: true }).selectOption(to);
  await page.getByRole('button', { name: 'Add outcome' }).press('Enter');
};

test('flow step kinds: with the keyboard, a person adds Command, Skill and File steps, inserts {{issue}} into an argument, and saves', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  const saved: { body?: unknown } = {};
  await viewWith(page, stepKindAnswers(saved), '/flows?id=quick&tab=steps');
  await addCommandStep(page);
  await page.getByRole('button', { name: /^Add step Skill/ }).press('Enter');
  await expect(page).toHaveURL(/step=skill-1/);
  await addFileStep(page);
  // The new steps go on the flow's path: ready, script-1, skill-1, instruction-1, then build, each failing to failed.
  await route(page, 'ready', 'ok', 'script-1');
  await route(page, 'script-1', 'ok', 'skill-1');
  await route(page, 'script-1', 'fail', 'failed');
  await route(page, 'skill-1', 'ok', 'instruction-1');
  await route(page, 'skill-1', 'fail', 'failed');
  await route(page, 'instruction-1', 'ok', 'build');
  await route(page, 'instruction-1', 'fail', 'failed');
  // A key pressed before the live check answered is lost.
  await expect(page.getByRole('button', { name: 'Preview & save' })).toBeEnabled();
  await page.getByRole('button', { name: 'Preview & save' }).press('Enter');
  const save = page.getByRole('dialog').getByRole('button', { name: 'Save' });
  // Disabled until the preview is read, and a key pressed on a disabled button is lost.
  await expect(save).toBeEnabled();
  await save.press('Enter');
  await expect.poll(() => saved.body).toBeTruthy();
  expect(saved.body).toMatchObject({
    template: {
      steps: expect.arrayContaining([
        expect.objectContaining({ id: 'ready', transitions: expect.objectContaining({ ok: 'script-1' }) }),
        expect.objectContaining({
          id: 'script-1',
          kind: 'script',
          run: ['make', '{{issue}}'],
          transitions: { ok: 'skill-1', fail: 'failed' },
        }),
        expect.objectContaining({
          id: 'skill-1',
          kind: 'skill',
          skill: 'workflow',
          transitions: { ok: 'instruction-1', fail: 'failed' },
        }),
        expect.objectContaining({
          id: 'instruction-1',
          kind: 'instruction',
          file: 'triage.md',
          transitions: { ok: 'build', fail: 'failed' },
        }),
      ]),
    },
  });
});

test('flows edit: a new flow takes a step and a description and saves, without an error on the way', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  const saved: { body?: unknown } = {};
  await viewWith(page, stepKindAnswers(saved), '/flows?id=quick&tab=steps');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('button', { name: /^Add step Skill/ }).press('Enter');
  await page.keyboard.press('Escape');
  await flowPanel(page).getByRole('textbox', { name: 'Description' }).fill('Builds, then looks again.');
  await expect(page.locator('.flows-check')).toHaveAttribute('data-state', 'valid');
  await page.getByRole('button', { name: 'Preview & save' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Custom flow' })).toBeVisible();
  expect(saved.body).toMatchObject({
    template: {
      steps: [
        { id: 'work', transitions: { ok: 'skill-1' } },
        { id: 'done' },
        { id: 'skill-1', transitions: { ok: 'done' } },
      ],
    },
  });
});

test('flows accessible: the step kind forms, a command with its argument and exit code and an instruction file, pass WCAG 2.2 AA', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, stepKindAnswers({}), '/flows?id=quick&tab=steps');
  await commandForm(page);
  await page.getByRole('button', { name: 'Add an argument' }).press('Enter');
  await page.getByRole('button', { name: 'Add an exit code' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Exit code of row 1' })).toHaveValue('0');
  await accessible(page);
  await page.getByRole('button', { name: /^Add step Instruction/ }).press('Enter');
  await page
    .getByRole('radiogroup', { name: 'Where the instruction comes from' })
    .getByRole('radio', { name: 'File' })
    .focus();
  await page.keyboard.press('Space');
  await accessible(page);
});

test('flow exit codes: a code typed into a row stays in that row when it sorts after another row', async ({ page }) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, stepKindAnswers({}), '/flows?id=quick&tab=steps');
  await commandForm(page);
  await page.getByRole('button', { name: 'Add an exit code' }).press('Enter');
  await page.getByRole('button', { name: 'Add an exit code' }).press('Enter');
  await page.getByRole('textbox', { name: 'Exit code of row 1' }).fill('5');
  await expect(page.getByRole('textbox', { name: 'Exit code of row 1' })).toHaveValue('5');
  await expect(page.getByRole('textbox', { name: 'Exit code of row 2' })).toHaveValue('1');
});

// The built-in Full, and the user's Mine, which a save and a delete change.
const CHAINS = [
  { id: 'builtin/full', name: 'Full', layer: 'builtin', chain: ['builtin/shape', 'builtin/implement-review'] },
  { id: 'mine', name: 'Mine', layer: 'user', chain: ['quick', 'builtin/implement-review'] },
];
const chainShown = ({ id, name, layer, chain }: (typeof CHAINS)[number]) => ({
  id,
  layer,
  file: `/flows/${name}.chain.json`,
  planHash: HASH,
  chain: { schemaVersion: 1, id, name, description: `${name} runs its flows on the same work.`, chain },
  error: null,
  usedBy: { chains: [], triggers: ['nightly'], defaults: ['acme/app: flow.select'], unread: [] },
});
// What a request sends of a chain: its document, or the id a delete names.
const ChainSent = z.looseObject({
  id: z.string().optional(),
  template: z.object({ id: z.string(), name: z.string(), chain: z.array(z.string()) }).optional(),
});
type Sent = z.infer<typeof ChainSent>;
const chainOf = (sent: Sent) => sent.template ?? { id: '', name: '', chain: [] };
// Answers over CHAINS, as the CLI checks and keeps them: a chain of fewer than two flows is invalid. `sent` takes what is written.
const chainAnswers = (sent: Sent[]): Answers => {
  let chains = [...CHAINS];
  const shown = (id: string) => (): Reply => {
    const found = chains.find((chain) => chain.id === id);
    return found === undefined ? [404, { code: 'flow.unknown', params: { id } }] : [200, chainShown(found)];
  };
  return {
    ...flowAnswers,
    'GET /api/flows': () => [
      200,
      { templates: FLOW_TEMPLATES, chains: chains.map((c) => ({ ...c, file: `/flows/${c.name}.chain.json` })) },
    ],
    'GET /api/flows/show?id=builtin/shape': () => [
      200,
      { ...flowShown('builtin/shape', 'Shape', 'builtin'), template: shipped('shape.flow.json') },
    ],
    'GET /api/flows/chain?id=builtin/full': shown('builtin/full'),
    'GET /api/flows/chain?id=mine': shown('mine'),
    'GET /api/flows/chain?id=full-copy': shown('full-copy'),
    'POST /api/flows/validate': (request): Reply => {
      const template = chainOf(ChainSent.parse(request.postDataJSON()));
      return template.chain.length < 2
        ? [
            409,
            { code: 'flow.invalid', params: { reason: `flow chain ${template.id}: chain must list 2 or 3 flow ids` } },
          ]
        : [200, { valid: true, id: template.id, scope: 'user', planHash: HASH }];
    },
    'POST /api/flows/save': (request): Reply => {
      const body = ChainSent.parse(request.postDataJSON());
      sent.push(body);
      const { id, name, chain } = chainOf(body);
      chains = [...chains.filter((c) => c.id !== id), { id, name, layer: 'user', chain }];
      return [200, { id, file: `/flows/${id}.chain.json`, previousPlanHash: null, planHash: HASH }];
    },
    'POST /api/flows/delete': (request): Reply => {
      const body = ChainSent.parse(request.postDataJSON());
      sent.push(body);
      chains = chains.filter((c) => c.id !== body.id);
      return [200, { id: body.id, scope: 'user', file: '/flows/mine.chain.json', deletedPlanHash: HASH }];
    },
  };
};
const chainFlows = (page: Page, name: string): Locator =>
  page.getByRole('list', { name: `Flows ${name} runs, in order` }).getByRole('link');
const chainPanel = (page: Page): Locator => page.getByRole('complementary', { name: 'Chain settings' });

test('flow chain: a built-in chain opens at its address, read-only, with its flows, their stages and tasks and what starts the next', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  const runs = [
    ...Array.from({ length: 10 }, (_, nth) =>
      runThrough('builtin/shape', nth + 11, ['plan'], {
        chainOf: 'builtin/full',
        ...(nth === 9 && { waiting: { kind: 'question', reason: 'Which currency?' } }),
      }),
    ),
    runThrough('builtin/shape', 2, ['plan', 'refine', 'split', 'ready', 'approve'], { chainOf: 'builtin/full' }),
    runThrough('builtin/implement-review', 3, ['ready', 'build'], { chainOf: 'builtin/full' }),
    // Started by itself, so it is no task of the chain.
    runThrough('builtin/implement-review', 4, ['ready', 'build']),
  ];
  const answers = { ...chainAnswers([]), 'GET /api/journal': (): Reply => [200, { runs, findings: [] }] };
  await viewWith(page, answers, '/flows?id=quick&tab=steps');
  await page.getByRole('list', { name: 'Chains' }).getByRole('button', { name: /^Full/ }).press('Enter');
  await expect(page).toHaveURL(/id=builtin(%2F|\/)full/);
  await expect(chainFlows(page, 'Full')).toHaveText(['Shape', 'Implement with review']);
  const stages = page.getByRole('list', { name: 'Stages of Shape, in order' }).getByRole('listitem');
  await expect(stages.locator('.flows-card-title')).toHaveText(['Plan', 'Refine', 'Your yes', 'File']);
  await expect(stages.nth(2)).toContainText('you decide');
  // Ten tasks in the first stage, one in the third and none in the others: all four tiles are as high.
  await expect(stages.locator('.flows-task')).toHaveCount(6);
  await expect(stages.first().locator('.flows-task').first()).toHaveAttribute('data-mark', 'stuck');
  const heights = await stages.evaluateAll((all) => all.map((tile) => tile.getBoundingClientRect().height));
  expect(new Set(heights).size).toBe(1);
  await expect(page.getByText('12 tasks', { exact: true })).toBeVisible();
  await expect(page.getByText(/^starts for each ticket it filed/)).toBeVisible();
  await expect(chainPanel(page)).toContainText('Built-in chains are read-only.');
  await expect(page.getByRole('button', { name: /^Move up|^Remove/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toBeDisabled();
  await inBothSchemes(page, 'flow-chain');
  await stages.getByRole('button', { name: '+5 more tasks at Plan' }).press('Enter');
  const list = page.getByRole('dialog', { name: 'Plan' });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  await accessible(page);
  await page.keyboard.press('Escape');
  await chainFlows(page, 'Full').first().press('Enter');
  await expect(page).toHaveURL(/id=builtin(%2F|\/)shape/);
});

test('flow chain: Duplicate to edit, then add, move and remove flows by keyboard; an error shows before the save', async ({
  page,
}) => {
  const sent: Sent[] = [];
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, chainAnswers(sent), '/flows?id=builtin/full');
  await chainPanel(page).getByRole('button', { name: 'Duplicate to edit' }).press('Enter');
  const flows = chainFlows(page, 'Full (copy)');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await page.getByRole('button', { name: 'Add', exact: true }).press('Enter');
  await expect(flows).toHaveText(['Shape', 'Implement with review', 'Quick']);
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveAttribute('aria-disabled', 'true');
  const up = page.getByRole('button', { name: 'Move up Quick' });
  await up.press('Enter');
  await expect(flows).toHaveText(['Shape', 'Quick', 'Implement with review']);
  await expect(up).toBeFocused();
  await up.press('Enter');
  await expect(flows).toHaveText(['Quick', 'Shape', 'Implement with review']);
  await expect(up).toBeFocused();
  await inBothSchemes(page, 'flow-chain-edit');
  await page.getByRole('button', { name: 'Remove Implement with review' }).press('Enter');
  await page.getByRole('button', { name: 'Remove Shape' }).press('Enter');
  await expect(chainPanel(page)).toContainText('chain must list 2 or 3 flow ids');
  await expect(save).toBeDisabled();
  await page.getByLabel('Next flow').selectOption('builtin/shape');
  await page.getByRole('button', { name: 'Add', exact: true }).press('Enter');
  await expect(save).toBeEnabled();
  await save.press('Enter');
  await expect(page).toHaveURL(/id=full-copy/);
  expect(sent).toEqual([
    {
      scope: 'user',
      expect: 'none',
      template: expect.objectContaining({ id: 'full-copy', chain: ['quick', 'builtin/shape'] }),
    },
  ]);
  await expect(flows).toHaveText(['Quick', 'Shape']);
});

test('flow chain: Delete of a flow names the chain saved since the flow was shown', async ({ page }) => {
  const answers = chainAnswers([]);
  let chains: string[] = [];
  const save = answers['POST /api/flows/save'];
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(
    page,
    {
      ...answers,
      'GET /api/flows/show?id=quick': () => [
        200,
        { ...flowShown('quick', 'Quick', 'user'), usedBy: { chains, triggers: [], defaults: [], unread: [] } },
      ],
      'POST /api/flows/save': (request) => {
        chains = ['full-copy'];
        return save?.(request) ?? [500, null];
      },
    },
    '/flows?id=quick&tab=steps',
  );
  const quick = page.getByRole('list', { name: 'Flows', exact: true }).getByRole('button', { name: /^Quick/ });
  const dialog = page.getByRole('dialog', { name: 'Delete flow' });
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toContainText('No chain, trigger or default uses it.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('list', { name: 'Chains' }).getByRole('button', { name: /^Full/ }).click();
  await chainPanel(page).getByRole('button', { name: 'Duplicate to edit' }).press('Enter');
  await expect(chainPanel(page)).toBeFocused();
  const button = page.getByRole('button', { name: 'Save', exact: true });
  await expect(button).toBeEnabled();
  await button.press('Enter');
  await expect(page).toHaveURL(/id=full-copy/);
  await expect(button).toBeFocused();
  await quick.click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toContainText('full-copy');
});

test('flow chain: Delete names what uses an own chain first', async ({ page }) => {
  const sent: Sent[] = [];
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, chainAnswers(sent), '/flows?id=mine');
  await expect(chainFlows(page, 'Mine')).toHaveText(['Quick', 'Implement with review']);
  await page.getByRole('button', { name: 'Delete' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Delete chain' });
  await expect(dialog).toContainText('nightly');
  await expect(dialog).toContainText('acme/app: flow.select');
  await accessible(page);
  expect(sent).toEqual([]);
  await dialog.getByRole('button', { name: 'Delete' }).press('Enter');
  await expect(page.getByRole('list', { name: 'Chains' }).getByRole('button')).toHaveCount(1);
  expect(sent).toEqual([{ scope: 'user', id: 'mine', expect: HASH }]);
});

test('flows validate: a changed draft is checked after a pause, and the error marks the step it names', async ({
  page,
}) => {
  const invalid = {
    ...flowAnswers,
    'POST /api/flows/validate': (): Reply => [
      409,
      { code: 'flow.invalid', params: { reason: 'flow.step build: cannot reach any end step', step: 'build' } },
    ],
  };
  await page.setViewportSize(FLOW_VIEWPORT);
  await viewWith(page, invalid, '/flows?id=quick&tab=steps');
  const status = page.locator('.flows-check');
  await expect(status).toHaveAttribute('data-state', 'idle');
  const width = (await status.boundingBox())?.width;
  await page.getByRole('button', { name: /^Add step Gate/ }).press('Enter');
  await expect(status).toHaveAttribute('data-state', 'invalid');
  expect((await status.boundingBox())?.width).toBe(width);
  await expect(flowCard(page, 'build').locator('.flows-card')).toHaveAttribute('data-invalid', 'true');
  await status.click();
  await expect(page).toHaveURL(/step=build/);
  await expect(flowPanel(page).locator('.flows-panel-error')).toContainText('no way from it leads to an end');
  await accessible(page);
});

test('the Runs tab of Flows gives the failure rate, mean run time and count of the ended runs of each template', async ({
  page,
}) => {
  // The task of the first run, with one job that started while it ran.
  const task = endedTask('merged', '2026-12-09T10:30:00.000Z');
  const job = { ...task.jobs?.[0], start: '2026-12-09T10:05:00.000Z' };
  const [first, ...rest] = templateRuns;
  await viewWith(
    page,
    {
      'GET /api/runs': () => [200, { runs: [{ ...first, step: 'merge' }, ...rest], findings: [] }],
      'GET /api/tasks': () => [200, { tasks: [{ ...task, issue: 1, jobs: [job] }], findings: [] }],
    },
    '/flows/runs',
  );
  const panel = page.getByRole('main');
  await expect(panel.getByRole('row', { name: /^default/ })).toContainText('50%20 min2');
  await expect(panel.getByRole('row', { name: /^quick/ })).toContainText('0%5 min1');
  // Each run with its step, its result and its cost, which is none without a job of its task.
  await expect(panel.getByRole('row', { name: /acme\/app#1/ })).toContainText('mergeDone2M');
  await expect(panel.getByRole('row', { name: /acme\/app#2/ })).toContainText('Failed–none');
  await expect(panel.getByRole('row', { name: /acme\/app#2/ })).toContainText('default');
  await expect(panel.getByRole('row', { name: /acme\/app#2/ }).locator('time')).toHaveAttribute(
    'datetime',
    '2026-12-09T11:00:00.000Z',
  );
  await panel.getByRole('button', { name: 'Failure rate' }).click();
  await expect(panel.getByRole('row', { name: /^(default|quick)/ }).first()).toContainText('quick');
  await accessibleInBoth(page);
  await fitsEverywhere(page);
});
