import { expect, type Locator, type Page, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { target, accessible, HASH, type Reply, type Answers, changesWith } from './fixtures.ts';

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
    transitions: { ok: 'build', rejected: 'refine', fail: 'failed' },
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
  { id: 'refine', kind: 'end', writeAccess: 'read-only', outcome: 'refine' },
];
const flowShown = (id: string, name: string, layer: 'builtin' | 'user') => ({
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
  resolvedSteps: null,
  resolvedInstructions: null,
  resolveError: null,
});
// The flows list's templates: Build and the user's Quick.
const FLOW_TEMPLATES = [
  { id: 'builtin/build', name: 'Build', layer: 'builtin', file: '/flows/Build.flow.json', planHash: HASH },
  { id: 'quick', name: 'Quick', layer: 'user', file: '/flows/Quick.flow.json', planHash: HASH },
];
const flowAnswers: Answers = {
  'GET /api/flows': () => [
    200,
    {
      templates: FLOW_TEMPLATES,
    },
  ],
  'GET /api/flows/show?id=builtin/build': () => [200, flowShown('builtin/build', 'Build', 'builtin')],
  'GET /api/flows/show?id=quick': () => [200, flowShown('quick', 'Quick', 'user')],
  'GET /api/flows/catalog': () => [200, { skills: [], scripts: [], modelRoles: [], instructions: [], variables: [] }],
  'GET /api/journal': () => [200, { runs: [], findings: [] }],
};

// Wide enough that the canvas beside the step panel shows the end lane the drags reach.
const FLOW_VIEWPORT = { width: 1600, height: 1000 };
const flowCard = (page: Page, id: string): Locator => page.locator(`.react-flow__node[data-id="${id}"]`);
// The card's outcome handles, by the outcome each starts: `+` is the new-outcome handle.
const outcomeHandles = (card: Locator): Promise<(string | null)[]> =>
  card
    .locator('.flows-card-outcome .react-flow__handle')
    .evaluateAll((handles) => handles.map((handle) => handle.getAttribute('data-handleid')));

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

// Drags step gate away from where the layout placed it; returns that place and how to read the step's place.
const moveGate = async (page: Page): Promise<{ placeOf: () => Promise<string>; placed: string }> => {
  const gate = flowCard(page, 'gate');
  const placeOf = (): Promise<string> => gate.evaluate((node: HTMLElement) => node.style.transform);
  const placed = await placeOf();
  await dragBetween(page, gate.locator('.flows-card-title'), page.getByRole('button', { name: 'Reset layout' }));
  await expect.poll(placeOf).not.toBe(placed);
  return { placeOf, placed };
};

const flowPanel = (page: Page): Locator => page.getByRole('complementary', { name: 'Step and flow settings' });

test('flows canvas: a built-in flow lists its steps top to bottom, groups its side outcomes and draws them on hover', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=builtin/build');
  const canvas = page.getByRole('application', { name: 'Flow diagram for Build' });
  await expect(canvas.getByRole('group', { name: /^Step ready \(script\)/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await Promise.all(
    ['Full screen', 'Reset layout'].map((name) => expect(page.getByRole('button', { name })).toBeVisible()),
  );
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Steps in order' }).getByRole('button')).toHaveText([
    'ready',
    'build',
    'gate',
    'merged',
    'failed',
    'refine',
  ]);
  const ready = flowCard(page, 'ready');
  expect(await outcomeHandles(ready)).toEqual(['ok', 'rejected', 'fail']);
  await expect(ready.locator('.flows-card-outcome[data-side="true"]')).toHaveCount(2);
  await expect(canvas.locator('.react-flow__handle[data-handleid="+"]')).toHaveCount(0);
  // A side edge shows while its step is hovered or selected.
  await expect(page.locator('.react-flow__edge[data-id="build:fail:failed"]')).toHaveCount(0);
  await flowCard(page, 'build').hover();
  await expect(page.locator('.react-flow__edge[data-id="build:fail:failed"]')).toHaveCount(1);
  await canvas.getByRole('group', { name: /^Step gate/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/step=gate/);
  await accessible(page);
});

test('flows canvas: the wheel scrolls the page, the outline follows it and jumps to a step, Full screen zooms and pans', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await changesWith(page, flowAnswers, '/flows?id=builtin/build');
  const viewport = page.locator('.react-flow__viewport');
  const outline = page.getByRole('navigation', { name: 'Steps in order' });
  // The flow shrinks to the width of the page view.
  await expect(viewport).toHaveAttribute('style', /scale\(0\./);
  const placed = await viewport.getAttribute('style');
  await flowCard(page, 'ready').hover();
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  expect(await viewport.getAttribute('style')).toBe(placed);
  await outline.getByRole('button', { name: 'build' }).click();
  await expect(outline.getByRole('button', { name: 'build' })).toHaveAttribute('aria-current', 'step');
  await expect(flowCard(page, 'build')).toBeInViewport();
  // Selecting a step keeps the page where it is.
  const scrolled = await page.evaluate(() => window.scrollY);
  await flowCard(page, 'build').click();
  await expect(page).toHaveURL(/step=build/);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Steps in order' })).toHaveCount(0);
  await expect(page.locator('.react-flow__minimap')).toBeVisible();
  await expect.poll(() => viewport.getAttribute('style')).not.toBe(placed);
  const opening = await viewport.getAttribute('style');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => viewport.getAttribute('style')).not.toBe(opening);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  await expect.poll(() => viewport.getAttribute('style')).toBe(placed);
});

test('flows canvas: Full screen keeps the step panel in reach, so a step is renamed without leaving it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await changesWith(page, flowAnswers, '/flows?id=quick');
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await flowCard(page, 'build').dblclick();
  await expect(page.locator('#flows-step-id')).toBeFocused();
  await expect(page.locator('#flows-step-id')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
});

test('flows canvas: an editable flow connects a new outcome by drag, removes it with Delete and moves steps', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=quick');
  const build = flowCard(page, 'build');
  await dragBetween(
    page,
    build.locator('.flows-card-add .react-flow__handle'),
    flowCard(page, 'refine').locator('.flows-card-in'),
  );
  await page.getByRole('menuitem', { name: 'retry' }).click();
  await expect.poll(() => outcomeHandles(build)).toEqual(['ok', 'fail', 'retry', '+']);
  await expect(page.getByRole('button', { name: 'Preview & save' })).toBeEnabled();
  await page.getByRole('group', { name: 'Transition retry from build to refine' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect.poll(() => outcomeHandles(build)).toEqual(['ok', 'fail', '+']);
  const { placeOf, placed } = await moveGate(page);
  await page.getByRole('button', { name: 'Reset layout' }).click();
  await expect.poll(placeOf).toBe(placed);
  // The button's tooltip fades out first: axe reads its colors mid-fade.
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await accessible(page);
});

test('flows canvas: each new draft opens at its own layout, whatever was moved in the draft before it', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=quick');
  const duplicate = page.getByRole('button', { name: 'Duplicate', exact: true });
  await duplicate.click();
  const { placeOf, placed } = await moveGate(page);
  await duplicate.click();
  await expect.poll(placeOf).toBe(placed);
});

test('flows canvas: at 1280px the templates sit in a row above the flow and the canvas keeps the width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await changesWith(page, flowAnswers, '/flows?id=builtin/build');
  const canvas = page.locator('.flows-canvas');
  await expect(canvas).toBeVisible();
  // Beside the step panel and the sidebar the flow still has room for a column of steps.
  expect((await canvas.boundingBox())?.width).toBeGreaterThanOrEqual(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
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
  await changesWith(page, flowAnswers, '/flows?id=builtin/build&step=build');
  const panel = flowPanel(page);
  await expect(panel.locator('input, select, textarea')).toHaveCount(0);
  await panel.getByRole('button', { name: 'gate', exact: true }).click();
  await expect(page).toHaveURL(/step=gate/);
  await expect(flowCard(page, 'gate').locator('.flows-card')).toHaveAttribute('data-selected', 'true');
  await panel.getByRole('button', { name: 'Duplicate to edit' }).click();
  await expect(page.locator('#flows-step-id')).toHaveValue('gate');
  await flowCard(page, 'gate').focus();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/step=/);
  await expect(panel.getByRole('textbox', { name: 'Name' })).toBeEditable();
  await accessible(page);
});

test('flows edit: the palette adds a step, undo and redo step through it, Delete removes it, and the Definition tab follows', async ({
  page,
}) => {
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, flowAnswers, '/flows?id=quick');
  await page.getByRole('button', { name: /^Add a gate step/ }).press('Enter');
  const added = flowCard(page, 'gate-1');
  await expect(added).toHaveCount(1);
  await expect(page).toHaveURL(/step=gate-1/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(added).toHaveCount(0);
  await expect(page).not.toHaveURL(/step=/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(added).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(added).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await added.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/step=gate-1/);
  await page.keyboard.press('Delete');
  await expect(added).toHaveCount(0);
  await flowCard(page, 'build').click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(added).toHaveCount(1);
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
  await page.getByRole('tab', { name: 'Diagram' }).click();
  await expect(page.getByRole('application', { name: 'Flow diagram for Renamed' })).toBeVisible();
  await accessible(page);
});

test('flow chain: the flows list shows Full with the flows it runs in order, each opening its flow, and passes WCAG 2.2 AA', async ({
  page,
}) => {
  const chained: Answers = {
    ...flowAnswers,
    'GET /api/flows': () => [
      200,
      {
        templates: FLOW_TEMPLATES,
        chains: [
          {
            id: 'builtin/full',
            name: 'Full',
            layer: 'builtin',
            file: '/flows/full.chain.json',
            chain: ['quick', 'builtin/build'],
          },
        ],
      },
    ],
  };
  await page.setViewportSize(FLOW_VIEWPORT);
  await changesWith(page, chained, '/flows?id=quick');
  const links = page
    .getByRole('list', { name: 'Flow chains' })
    .getByRole('group', { name: 'Flows Full runs, in order' });
  await expect(links.getByRole('button')).toHaveText(['Quick', 'Build']);
  await accessible(page);
  await links.getByRole('button', { name: 'Build' }).press('Enter');
  await expect(page).toHaveURL(/id=builtin%2Fbuild|id=builtin\/build/);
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
  await changesWith(page, invalid, '/flows?id=quick');
  const status = page.locator('.flows-check');
  await expect(status).toHaveAttribute('data-state', 'idle');
  const width = (await status.boundingBox())?.width;
  await page.getByRole('button', { name: /^Add a gate step/ }).press('Enter');
  await expect(status).toHaveAttribute('data-state', 'invalid');
  expect((await status.boundingBox())?.width).toBe(width);
  await expect(flowCard(page, 'build').locator('.flows-card')).toHaveAttribute('data-invalid', 'true');
  await status.click();
  await expect(page).toHaveURL(/step=build/);
  await expect(flowPanel(page).locator('.flows-panel-error')).toContainText('cannot reach any end step');
  await accessible(page);
});
