import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// The built UI, served by cedarloom-app from packages/app/dist/ui (`pnpm run build`), in an empty project.
let root: string | undefined;
let server: ChildProcessByStdio<null, Readable, null> | undefined;
let url: string;

test.beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-ui-')));
  mkdirSync(join(root, '.git'));
  const bin = fileURLToPath(new URL('../../app/bin/cedarloom-app.js', import.meta.url));
  server = spawn(process.execPath, [bin, '--no-open', '--json', '--port', '0'], {
    cwd: root,
    // HOME and the plugin locator's own variables too, so no plugin installed on the machine shows in the views.
    env: {
      ...process.env,
      CEDARLOOM_STATE_DIR: join(root, '.state'),
      HOME: root,
      USERPROFILE: root,
      CLAUDE_CONFIG_DIR: undefined,
      CLAUDE_CODE_PLUGIN_CACHE_DIR: undefined,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  // A server that exits before its first line fails the run instead of leaving it waiting.
  const [line] = await Promise.race([
    once(createInterface({ input: server.stdout }), 'line'),
    once(server, 'exit').then(([code]) => Promise.reject(new Error(`cedarloom-app exited with ${code}`))),
  ]);
  url = JSON.parse(String(line)).result.url;
});

// beforeAll may have failed before the spawn, or the server may have exited already.
test.afterAll(async () => {
  try {
    if (server?.exitCode === null && server.signalCode === null) {
      server.kill();
      await once(server, 'exit');
    }
  } finally {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

const accessible = async (page: Page): Promise<void> => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations).toEqual([]);
};

// The tab's panel once its request is answered without an error.
const opened = async (page: Page, tab: string): Promise<void> => {
  await page.getByRole('tab', { name: tab }).click();
  await expect(page.getByRole('tabpanel', { name: tab })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
};

test('the token in the fragment opens the session, leaves the address and each view renders', async ({ page }) => {
  // The printed link pasted into a tab that already shows the page without a session.
  await page.goto(new URL('/', url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('tabpanel', { name: 'Doctor' }).getByRole('table')).toBeVisible();
  expect(page.url()).toBe(new URL('/', url).href);
  await accessible(page);
  await opened(page, 'Runs');
  await accessible(page);
  await opened(page, 'Workflows');
  await accessible(page);
  // The printed link opened again: its token is spent, the cookie of the first opening holds.
  const again = await page.context().newPage();
  await again.goto(url);
  await expect(again.getByRole('tabpanel', { name: 'Doctor' }).getByRole('table')).toBeVisible();
});

test('without the token the session is refused and no view renders', async ({ page }) => {
  await page.goto(new URL('/', url).href);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await accessible(page);
});

const r1 = {
  id: 'r1',
  kind: 'apply',
  action: 'workflow.new',
  subject: 'notes',
  status: 'done',
  startedAt: '2026-11-19T06:00:00.000Z',
  endedAt: '2026-11-19T06:00:00.000Z',
  undoes: null,
  undoneBy: null,
};
const HASH = 'a'.repeat(64);
const created = { kind: 'create', path: '.claude/notes.md', beforeHash: null, afterHash: HASH };
const steps = [{ ...created, status: 'done', entries: null, mode: null, madeFolders: 0 }];
const deleted = {
  kind: 'delete',
  path: '.claude/notes.md',
  beforeHash: HASH,
  afterHash: null,
  before: 'notes',
  after: null,
};
const preview = {
  planHash: HASH,
  plan: { planHash: HASH, operations: [deleted], skipped: [] },
  refusals: [],
  findings: [],
};
// A line longer than the view, so the diff block scrolls.
const diff = {
  steps: [
    {
      path: '.claude/notes.md',
      diff: `--- /dev/null\n+++ b/.claude/notes.md\n@@ -0,0 +1,1 @@\n+notes ${'n'.repeat(400)}\n`,
    },
    { path: '.claude/.credentials.json', withheld: 'credentials' },
  ],
};
type Answers = Record<string, (() => [number, unknown]) | undefined>;

// The Runs view with the API answered by `answers`, by method and path: no recorded run is needed. An unlisted request
// fails as one the server never answered.
const runsWith = async (page: Page, answers: Answers): Promise<void> => {
  const all: Answers = {
    'GET /api/session': () => [200, { csrf: 'csrf' }],
    'GET /api/runs': () => [200, { runs: [r1] }],
    'GET /api/runs/r1': () => [200, { ...r1, planHash: HASH, operations: steps, generatedFrom: [] }],
    'GET /api/runs/r1/undo': () => [200, preview],
    'GET /api/runs/r1/diff': () => [200, diff],
    ...answers,
  };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const answer = all[`${request.method()} ${new URL(request.url()).pathname}`];
    if (answer === undefined) return route.abort();
    const [status, json] = answer();
    return route.fulfill({ status, json });
  });
  await page.goto(new URL('/', url).href);
  await page.getByRole('tab', { name: 'Runs' }).click();
};

test('the Runs view previews the undo of a run, applies it and shows its findings', async ({ page }) => {
  const recovered = { code: 'apply.recovered', severity: 'info', params: { run: 'x', path: '.claude/other.md' } };
  const undone = { ...r1, id: 'u1', kind: 'undo', action: 'undo', subject: 'r1', undoes: 'r1' };
  let sent: unknown;
  await runsWith(page, {
    'POST /api/runs/r1/undo': () => [200, { run: undone, findings: [recovered] }],
  });
  page.on('request', (request) => {
    if (request.method() === 'POST') sent = request.postDataJSON();
  });
  await page.getByRole('button', { name: 'r1' }).click();
  await expect(page.getByRole('table')).toHaveCount(2);
  await accessible(page);
  await page.getByRole('button', { name: 'Undo this run' }).click();
  await expect(page.locator(':focus')).toContainText('u1');
  await expect(page.getByRole('listitem')).toContainText('.claude/other.md');
  expect(sent).toEqual({ planHash: HASH });
  await accessible(page);
});

test('the Runs view shows the diff of each step and withholds a credentials file', async ({ page }) => {
  await runsWith(page, {});
  await page.getByRole('button', { name: 'r1' }).click();
  await expect(page.getByRole('heading', { name: '0 .claude/notes.md' })).toBeVisible();
  await expect(page.getByText('+notes', { exact: false })).toBeVisible();
  await expect(page.getByText('This file holds credentials: its text is never shown.')).toBeVisible();
  await accessible(page);
});

test("a failed step's 500 shows the run it recorded in an alert that takes the focus", async ({ page }) => {
  await runsWith(page, { 'POST /api/runs/r1/undo': () => [500, { code: 'api.internal', params: {}, run: 'u1' }] });
  await page.getByRole('button', { name: 'r1' }).click();
  await page.getByRole('button', { name: 'Undo this run' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('u1');
});

test('a run that is gone shows an alert that takes the focus', async ({ page }) => {
  await runsWith(page, { 'GET /api/runs/r1': () => [404, { code: 'run.not-found', params: { run: 'r1' } }] });
  await page.getByRole('button', { name: 'r1' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});

test('All runs that fails shows an alert that takes the focus', async ({ page }) => {
  let listed = 0;
  await runsWith(page, {
    'GET /api/runs': () =>
      listed++ === 0 ? [200, { runs: [r1] }] : [500, { code: 'store.unreadable', params: { path: 'runs.sqlite' } }],
  });
  await page.getByRole('button', { name: 'r1' }).click();
  await page.getByRole('button', { name: 'All runs' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
});
