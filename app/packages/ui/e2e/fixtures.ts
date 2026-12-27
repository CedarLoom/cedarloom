import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import {
  AnswerIds,
  answerId,
  AnswersGiven,
  AttentionMark,
  type HeldAnswers,
  type OwnerAnswer,
  TaskRecords,
} from '@cedarloom/core';
import { expect, type Locator, type Page, type Request } from '@playwright/test';

/** The URL of the app server the running spec file started. */
export const target = { url: '' };

export const accessible = async (page: Page): Promise<void> => {
  // One browser scans: axe reads the same markup and styles in each.
  if (page.context().browser()?.browserType().name() !== 'chromium') return;
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations).toEqual([]);
};

// The navigation's link to the view named `view`.
export const viewLink = (page: Page, view: string) =>
  page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: view, exact: true });

// The sidebar's filter button, and the text a screen reader says of each option of its open panel.
export const filterButton = (page: Page) => page.getByRole('group', { name: 'Filter' }).getByRole('button');
export const filterOptions = (page: Page) =>
  page
    .getByRole('listbox', { name: 'Projects' })
    .getByRole('option')
    .evaluateAll((options) =>
      options.map((option) => {
        const hidden = [...option.querySelectorAll('[aria-hidden]')].map((one) => one.textContent);
        const said = hidden.reduce((all, one) => all.replace(one, ''), option.textContent);
        return said.replaceAll(/\s+/g, ' ').trim();
      }),
    );

// The view at `path`, opened by URL, once its request is answered without an error.
export const opened = async (page: Page, path: string, view: string): Promise<void> => {
  await page.goto(new URL(path, target.url).href);
  await expect(viewLink(page, view)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(view);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
};

// The warning and error lines of 2026-12-14 from 11:05 to 14:20 UTC.
const logLines = JSON.parse(
  readFileSync(new URL('../src/fixtures/log-lines.json', import.meta.url), 'utf8'),
) as unknown;

export const HASH = 'a'.repeat(64);
// A status, a body and, if any, headers.
export type Reply = [number, unknown] | [number, unknown, Record<string, string>];
export type Answers = Record<string, ((request: Request) => Reply | Promise<Reply>) | undefined>;

// The answer of a request: the one listed under its method, path and query (its parameters in order, unencoded), else the
// one listed under its method and path alone.
const answerOf = (all: Answers, method: string, address: URL): Answers[string] => {
  const query = [...address.searchParams]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
  const path = `${method} ${address.pathname}`;
  return query === '' ? all[path] : (all[`${path}?${query}`] ?? all[path]);
};

// The view at `path`, by default History, with the API answered by `answers`, by method and path, or method, path and
// query. An unlisted request fails as one the server never answered.
export const viewWith = async (page: Page, answers: Answers, path = '/history'): Promise<void> => {
  const all: Answers = {
    'GET /api/session': () => [200, { csrf: 'csrf', readOnly: false }],
    'GET /api/history': () => [200, { entries: [] }],
    'GET /api/logs': () => [200, { lines: [], cut: false }],
    'GET /api/choices': () => [200, { choices: [] }],
    'GET /api/autonomy-full': () => [200, { full: false }],
    'GET /api/proposals': () => [200, { proposals: [] }],
    'GET /api/attention': () => [200, { marks: [] }],
    'GET /api/held': () => [200, { answers: [] }],
    'GET /api/kaizen-auto': () => [200, { auto: null, spent: 0, limited: false, waits: { score: 0, causes: 0 } }],
    'GET /api/cli/compat': () => [200, { status: 'ok', version: '0.12.0', app: '0.12.0' }],
    'GET /api/runs': () => [200, { runs: [], findings: [] }],
    'GET /api/flows': () => [200, { templates: [] }],
    'GET /api/settings/overrides': () => [200, { overrides: [], findings: [] }],
    ...answers,
  };
  // The page's timing and error reports are answered in the page, so no spec that lists the requests it sent sees them.
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) =>
      (typeof input === 'object' && 'url' in input ? input.url : String(input)).endsWith('/api/metrics')
        ? Promise.resolve(Response.json({}))
        : send(input, init);
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const answer = answerOf(all, request.method(), new URL(request.url()));
    if (answer === undefined) return route.abort();
    const [status, json, headers] = await answer(request);
    return route.fulfill({ status, json, ...(headers !== undefined && { headers }) });
  });
  await page.goto(new URL(path, target.url).href);
};

// How an answer ended that cedarloom refused for `why`, or took.
const endOf = (why: string | null): Pick<HeldAnswers['answers'][number], 'state' | 'refusal'> =>
  why === null
    ? { state: 'done', refusal: null }
    : {
        state: 'failed',
        refusal: { code: 'command.failed', params: { command: 'cedarloom', exitCode: 2, message: why } },
      };

/**
 * The answers the app's server holds, as its routes give them: `pass` lets time go by and sends what is due, `end` ends the
 * server and starts another, and `sent` lists what went out. `refuse` says why cedarloom refuses an answer, null to take it.
 */
export const heldStore = (refuse: (answer: OwnerAnswer) => string | null = () => null) => {
  let list: HeldAnswers['answers'] = [];
  let press = 0;
  const sent: OwnerAnswer[] = [];
  const send = (one: HeldAnswers['answers'][number]): void => {
    const why = refuse(one.answer);
    if (why === null) sent.push(one.answer);
    Object.assign(one, { leavesInMs: 0, ...endOf(why) });
  };
  const listed = (): [number, unknown] => [200, { answers: list }];
  const picked = (request: Request) => {
    const { ids } = AnswerIds.parse(request.postDataJSON());
    return list.filter(({ id }) => ids.includes(id));
  };
  const answers: Answers = {
    'GET /api/held': listed,
    'POST /api/held': (request) => {
      const { answers: given, now } = AnswersGiven.parse(request.postDataJSON());
      press += 1;
      for (const answer of given) {
        const id = answerId(answer);
        const one = { id, press, answer, state: 'held' as const, leavesInMs: 10_000, said: '', refusal: null };
        list = [...list.filter((other) => other.id !== id), one];
        if (now) send(one);
      }
      return listed();
    },
    'POST /api/held/take-back': (request) => {
      const back = new Set(picked(request).filter(({ state }) => state === 'held' || state === 'failed'));
      list = list.filter((one) => !back.has(one));
      return listed();
    },
    'POST /api/held/send': (request) => {
      for (const one of picked(request)) if (one.state === 'held') send(one);
      return listed();
    },
  };
  const pass = (ms: number): void => {
    for (const one of list.filter(({ state }) => state === 'held')) {
      one.leavesInMs -= ms;
      if (one.leavesInMs <= 0) send(one);
    }
  };
  const end = (): void => {
    list = [];
  };
  return { answers, sent, pass, end };
};

/** Tells the page that a poll of the watcher ended, as another tab that hears the server's events does. */
export const polled = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const channel = new BroadcastChannel('cedarloom-events');
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
    channel.postMessage('store.changed');
    channel.close();
  });

export const compared = {
  rows: [
    { agent: 'claude-code', key: 'version', suggested: '0.25.0', actual: '0.25.0', state: 'match' },
    {
      agent: 'claude-code',
      key: 'features.monitor',
      suggested: false,
      actual: true,
      state: 'differs',
      fix: 'cedarloom config set features.monitor false',
    },
  ],
};
export const ownerSteps = {
  steps: [
    { kind: 'merge', target: 'acme/site#12', reason: 'green and clean', command: ['gh', 'pr', 'merge', '12'] },
    {
      kind: 'needs-human',
      target: 'acme/docs#7',
      reason: 'review threads',
      page: 'https://github.com/acme/docs/pull/7',
    },
  ],
};
export const machine: Answers = {
  'GET /api/config': () => [200, compared],
  'GET /api/todo': () => [200, { ...ownerSteps, findings: [] }],
  'GET /api/watcher/repos': () => [200, { repos: [{ repo: 'acme/site', workMode: 'watch' }], findings: [] }],
  'GET /api/journal': () => [200, { runs: [], findings: [] }],
  'POST /api/flows/validate': () => [200, { valid: true, id: 'quick', scope: 'user', planHash: HASH }],
};

export const start = (number: number, title: string, source: string, held: string | null = null) => ({
  class: 'issue',
  source,
  repo: 'acme/app',
  number,
  issue: `acme/app#${number}`,
  title,
  priority: 'normal',
  held,
});
export const overview = {
  since: '2026-11-18T06:00:00Z',
  health: {
    running: true,
    pid: 4242,
    polled: '2026-11-19T05:58:00.000Z',
    began: null,
    beat: null,
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 'auto',
  },
  limits: [{ name: 'host', workers: 1, open: 1, starting: 0, maxOpenPullRequests: 10 }],
  inProgress: [
    {
      kind: 'coordinator',
      repo: 'acme/app',
      numbers: [12, 13],
      titles: ['Add the export', 'Fix the import'],
      sessionProvider: 'plain',
      started: '2026-11-19T05:40:00.000Z',
      status: 'running',
      job: 'coordinator-acme-app-12',
      metrics: {},
      lastOutput: '2026-11-19T05:57:00.000Z',
    },
  ],
  pullRequests: [
    {
      repo: 'acme/app',
      number: 20,
      title: 'Add the export',
      url: 'https://github.com/acme/app/pull/20',
      checks: 'pending',
      botChecks: ['CodeRabbit'],
      mergeState: 'blocked',
      review: null,
      watcher: 'skip: its follow-up worker runs',
      followUps: 0,
      needsOwner: null,
      capped: false,
    },
  ],
  merged: [
    {
      repo: 'acme/site',
      number: 7,
      title: 'Fix the footer',
      url: 'https://github.com/acme/site/pull/7',
      mergedAt: '2026-11-19T04:00:00Z',
    },
  ],
  held: [{ at: 'acme/app#14', time: '2026-11-19T05:50:00.000Z', reason: 'not picked: blocked by acme/app#12' }],
  ready: [
    {
      repo: 'acme/app',
      read: '2026-11-19T05:58:00.000Z',
      issues: [
        {
          number: 14,
          title: 'Sort the list',
          priority: 'cl:p1',
          size: 'S',
          blockers: [],
          blocks: 2,
          blocking: ['#900', '#901'],
          labels: null,
          assignees: [],
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
        {
          number: 15,
          title: 'Name the files',
          priority: null,
          size: 'M',
          blockers: ['#12'],
          blocks: 0,
          blocking: [],
          labels: ['cl:ready-for-agent', 'area:files'],
          assignees: ['ada'],
          hold: false,
          risk: 'medium',
          goal: 'Each exported file is named after its content.',
          done: ['The export names each file after its title.', 'A name clash adds a number.'],
        },
      ],
    },
  ],
  next: [start(20, 'Add the export', 'follow-up')],
  findings: [
    {
      code: 'command.partial',
      severity: 'warning',
      params: { command: 'cedarloom overview --json', exitCode: 1, message: null },
    },
  ],
};
export const queue = {
  starts: [
    start(20, 'Add the export', 'follow-up'),
    start(14, 'Sort the list', 'queue'),
    start(15, 'Name the files', 'queue', 'not picked: it waits for room under the worker cap, behind acme/app#14'),
  ],
  queue: ['acme/app#14', 'acme/app#15', 'acme/site#3'],
  unreached: ['acme/site#3'],
  findings: [],
};
export const setup = {
  checks: [
    { id: 'gh', status: 'pass', text: 'gh: logged in' },
    { id: 'disk', status: 'fail', text: 'free disk 12 GiB, at or below the floor of 20 GiB' },
    { id: 'accounts:claude', status: 'skipped', text: 'claude accounts by cswap/cswap not checked: not approved' },
  ],
};
export const healthReport = { schema_version: 1, at: '2026-12-20T10:00:00.000Z', checks: [] };
// An account of cedarloom accounts by its number, with its 5-hour and 7-day use; `extra` replaces fields.
export const usageAccount = (id: string, fiveHour: number, sevenDay: number, extra: object = {}) => ({
  id,
  name: null,
  active: false,
  disabled: false,
  kind: 'subscription',
  status: 'ok',
  readAt: '2026-11-19T06:05:00.000Z',
  fiveHour: { pct: fiveHour, resetsAt: '2026-11-19T08:00:00.000Z' },
  sevenDay: { pct: sevenDay, resetsAt: '2026-11-22T06:00:00.000Z' },
  others: [],
  models: {},
  lines: { fiveHour: 95, weekly: 95, from: 'default' },
  ...extra,
});
// An agent of cedarloom accounts that the user config lists, with its accounts.
export const usageAgent = (agent: string, accounts: ReturnType<typeof usageAccount>[], extra: object = {}) => ({
  agent,
  provider: 'signed-in',
  reader: agent,
  vendor: null,
  listed: true,
  state: 'read',
  accounts,
  ...extra,
});
// An account well under its lines, read twice in the last hours.
export const usage = {
  agents: [usageAgent('claude', [usageAccount('1', 40, 60)])],
  past: [
    { agent: 'claude', at: '2026-11-19T04:00:00.000Z', fiveHour: [{ account: 1, pct: 20 }] },
    { agent: 'claude', at: '2026-11-19T06:05:00.000Z', fiveHour: [{ account: 1, pct: 40 }] },
  ],
};
// The watcher down for an hour four days ago, running since.
const watcherRuns = {
  running: true,
  started: '2026-11-15T06:00:00.000Z',
  polled: '2026-11-19T05:58:00.000Z',
  began: null,
  beat: null,
  waiting: 3,
  scopes: [{ name: 'host', workers: 2, room: { limit: 2, limitedBy: 'cpu' } }],
  runs: [
    { start: '2026-11-12T06:00:00.000Z', end: '2026-11-15T05:00:00.000Z', cause: 'signal SIGTERM' },
    { start: '2026-11-15T06:00:00.000Z', end: null, cause: null },
  ],
  findings: [],
};
// What CedarLoom uses on the machine: the sandbox, three workers and the watcher, as cedarloom resources --json prints it.
export const resources = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/resources.json', import.meta.url), 'utf8'),
) as unknown;
export const dashboards: Answers = {
  'GET /api/accounts': () => [200, usage],
  'GET /api/health': () => [200, healthReport],
  'GET /api/metrics': () => [200, flow],
  'GET /api/overview': () => [200, overview],
  'GET /api/queue': () => [200, queue],
  'GET /api/report': () => [
    200,
    {
      sessions: [],
      tokens: [
        { repo: 'acme/app', day: '2026-11-19', model: 'opus', tokens: 300_000, costUsd: 1.5 },
        { repo: 'acme/site', day: '2026-11-17', model: 'opus', tokens: 900_000, costUsd: 3 },
      ],
      calls: [],
      tasks: [],
      held: [],
      mishaps: [],
    },
  ],
  'GET /api/setup': () => [200, setup],
  'GET /api/tasks': () => [200, { tasks: [] }],
  'GET /api/thresholds': () => [
    200,
    { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5, stuckMinutes: 30 },
  ],
  'GET /api/watcher/runs': () => [200, watcherRuns],
};

// Neither the page nor a table in it scrolls sideways.
export const fits = async (page: Page): Promise<void> => {
  // The page answers a new width in its next frame: the sidebar changes its markup only there.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  // What scrolls, and with the page what reaches past its edge, by its text.
  const wide = () =>
    page.getByRole('main').evaluate((main) => {
      const { scrollWidth, clientWidth } = document.documentElement;
      const boxes = [main, ...main.querySelectorAll('*')].filter((box) => {
        const { display, overflowX } = getComputedStyle(box);
        // Inline text never scrolls, but Firefox gives it a scroll width beside a client width of 0.
        const scrolls = display !== 'inline' && ['auto', 'scroll'].includes(overflowX);
        return (
          (scrolls && box.scrollWidth > box.clientWidth) ||
          (scrollWidth > clientWidth && box.getBoundingClientRect().right > clientWidth)
        );
      });
      const found = boxes.map((box) => `${box.tagName} ${box.textContent.slice(0, 80)}`);
      return scrollWidth > clientWidth ? ['the page', ...found] : found;
    });
  // Under load the sidebar goes a few frames later: a page that stays too wide fails.
  await expect.poll(wide).toEqual([]);
};

/** The side column titled `title`. */
export const sidePane = (page: Page, title: string): Locator =>
  page.getByRole('complementary', { name: title, exact: true });

/** Nothing in the open side column reaches past its edge, on a phone and beside the page. */
export const paneFits = async (page: Page, pane: Locator): Promise<void> => {
  const before = page.viewportSize();
  for (const width of [320, 390, 1280]) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the widths in turn
    await page.setViewportSize({ width, height: 844 });
    // oxlint-disable-next-line no-await-in-loop -- as above
    const wide = await pane.evaluate((column) => {
      const edge = column.getBoundingClientRect().right;
      return [...column.querySelectorAll('*')]
        .filter((box) => box.checkVisibility() && box.getBoundingClientRect().right > edge + 1)
        .map((box) => `${box.tagName} ${box.textContent.slice(0, 80)}`);
    });
    expect(wide).toEqual([]);
  }
  if (before !== null) await page.setViewportSize(before);
};

// The page fits a phone, and has its own width again afterwards.
export const fitsPhone = async (page: Page): Promise<void> => {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await fits(page);
  if (before !== null) await page.setViewportSize(before);
};

// The page's visible text under 12 px, or under 13 px in a table, by its size and text.
const smallText = (page: Page): Promise<string[]> =>
  page.locator('body').evaluate((body) =>
    [body, ...body.querySelectorAll('*')].flatMap((element) => {
      const words = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
      const said = words
        .map((node) => node.textContent)
        .join('')
        .trim();
      if (said === '' || !element.checkVisibility()) return [];
      const size = Number.parseFloat(getComputedStyle(element).fontSize);
      const least = element.closest('table, [role="table"]') === null ? 12 : 13;
      return size < least ? [`${String(size)}px ${said.slice(0, 80)}`] : [];
    }),
  );

// The page fits each width from a small phone to a wide window, in English and in German, with no text too small. It is
// loaded again for each language and has its own width again afterwards.
export const fitsEverywhere = async (page: Page): Promise<void> => {
  const before = page.viewportSize();
  for (const language of ['de', 'en']) {
    // oxlint-disable-next-line no-await-in-loop -- one page takes the languages in turn
    await page.addInitScript((preferred) => {
      Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [preferred] });
    }, language);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.reload();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    // The line that says what a call came to is there before one.
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(page.getByRole('status').and(page.locator(':not(.feedback-line)'))).toHaveCount(0);
    for (const width of [320, 390, 768, 1280, 1440]) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.setViewportSize({ width, height: 900 });
      // oxlint-disable-next-line no-await-in-loop -- as above
      await fits(page);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await smallText(page)).toEqual([]);
    }
  }
  if (before !== null) await page.setViewportSize(before);
};

// Where each control of the page stands, by its kind and name; names that more than one control has are left out.
const places = (page: Page, asked: string): Promise<[string, string][]> =>
  page.evaluate((moves) => {
    const seen = new Map<string, string | null>();
    for (const control of document.querySelectorAll(
      '.shell :is(a[href], button, input, select, textarea, h1, h2, h3)',
    )) {
      // The status line's Undo takes the place of its idle one.
      if (!control.checkVisibility() || control.closest('.status-line') !== null) continue;
      if (moves !== '' && control.closest(moves) !== null) continue;
      const name = control.getAttribute('aria-label') ?? control.textContent.trim();
      if (name === '') continue;
      const key = `${control.tagName} ${name}`;
      const { x, y } = control.getBoundingClientRect();
      // On screen, then on the page: a scroll changes one, a sticky bar keeps the first.
      const at = [x, y, x + window.scrollX, y + window.scrollY].map((n) => String(Math.round(n))).join(',');
      seen.set(key, seen.has(key) ? null : at);
    }
    return [...seen].flatMap(([key, at]) => (at === null ? [] : [[key, at] as [string, string]]));
  }, asked);

// Whether a place differs both on screen and on the page.
const elsewhereFrom = (was: string, at: string): boolean => {
  const [a, b] = [was.split(','), at.split(',')];
  return (a[0] !== b[0] || a[1] !== b[1]) && (a[2] !== b[2] || a[3] !== b[3]);
};

// Nothing on the page moves while `act` runs, after a click too: no control stands elsewhere afterwards, also one drawn
// anew, and Chromium records no layout shift. `asked` selects what `act` asks to move, as the rows it filters.
export const unmoved = async (page: Page, act: () => Promise<void>, asked = ''): Promise<void> => {
  // The page answers a resize just before in its next frame, which is not of `act`.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const before = new Map(await places(page, asked));
  const stayed = async (): Promise<void> => {
    const elsewhere = (await places(page, asked)).flatMap(([key, at]) => {
      const was = before.get(key);
      return was === undefined || !elsewhereFrom(was, at) ? [] : [`${key}: ${was} to ${at}`];
    });
    expect(elsewhere).toEqual([]);
  };
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    await act();
    await stayed();
    return;
  }
  const recording = await page.evaluateHandle(() => {
    const entries: PerformanceEntry[] = [];
    const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()));
    observer.observe({ type: 'layout-shift' });
    return { observer, entries };
  });
  await act();
  const shifts = await recording.evaluate(async ({ observer, entries }) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const all = [...entries, ...observer.takeRecords()];
    observer.disconnect();
    return all.flatMap((entry) => {
      // TypeScript's DOM types hold no LayoutShift.
      const sources: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] = Reflect.get(
        entry,
        'sources',
      );
      // A switch's thumb sliding is the control answering, not the page moving.
      const thumbsOnly =
        sources.length > 0 &&
        sources.every(({ node }) => node instanceof Element && node.matches('.mantine-Switch-thumb'));
      if (thumbsOnly) return [];
      // The places name a box whose node the page no longer holds.
      const moved = sources.map(({ node, previousRect, currentRect }) => ({
        element: node instanceof Element ? node.outerHTML.slice(0, 120) : node?.textContent,
        from: previousRect.toJSON() as unknown,
        to: currentRect.toJSON() as unknown,
      }));
      return [{ value: Reflect.get(entry, 'value') as unknown, moved }];
    });
  });
  expect(shifts).toEqual([]);
  await stayed();
};

// The page in a color scheme passes axe.
export const accessibleIn = async (page: Page, colorScheme: 'light' | 'dark'): Promise<void> => {
  await page.emulateMedia({ colorScheme });
  // Mantine's colors follow its attribute once its listener sets the scheme, the brand tokens data-theme after it.
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
  await accessible(page);
};
export const accessibleInBoth = async (page: Page): Promise<void> => {
  await accessibleIn(page, 'light');
  await accessibleIn(page, 'dark');
};
// The page in a color scheme passes axe, and its view matches its screenshot (compared in CI only): the shell around it is on
// the showcase's.
const inScheme = async (page: Page, name: string, colorScheme: 'light' | 'dark'): Promise<void> => {
  await accessibleIn(page, colorScheme);
  // Soft: one run renders every missing or changed screenshot, light and dark.
  await expect.soft(page.locator('main')).toHaveScreenshot(`${name}-${colorScheme}.png`);
};
export const inBothSchemes = async (page: Page, name: string): Promise<void> => {
  await inScheme(page, name, 'light');
  await inScheme(page, name, 'dark');
};

export const tasks = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/tasks.json', import.meta.url), 'utf8'),
) as unknown;

// The fixture's first task, of acme/app, with `outcome` that ended at `end`.
export const endedTask = (outcome: string, end: string) => ({ ...TaskRecords.parse(tasks)[0], outcome, end });

// The overview of the home view, after the watcher's last end 40 minutes before its clock.
export const endedOverview = {
  ...overview,
  health: {
    ...overview.health,
    ended: '2026-11-19T05:30:00.000Z error ended: signal SIGTERM after 9.5 h, 2 workers alive',
  },
};

// The tasks of the home view: merged an hour before its clock, failed two and nine days before.
export const homeTasks = [
  endedTask('merged', '2026-11-19T05:10:00.000Z'),
  endedTask('failed', '2026-11-17T06:00:00.000Z'),
  endedTask('failed', '2026-11-10T06:00:00.000Z'),
];

// The owner's marks as `cedarloom attention` keeps them: GET lists them, POST marks entries seen or resolved or restores
// them, each at the test's clock; `sent` keeps each POST's body.
export const marksStore = (markedAt: string): { answers: Answers; sent: unknown[] } => {
  let marks: { id: string; state: string; at: string; event?: string }[] = [];
  const sent: unknown[] = [];
  const post = (request: Request): Reply => {
    const { action, ids } = AttentionMark.parse(request.postDataJSON());
    sent.push({ action, ids });
    const state = action === 'seen' ? 'seen' : 'resolved';
    const entries = ids.map((entry) => {
      const [id = entry, event] = entry.split(/=(?=\d{4}-\d\d-\d\dT[\d:.]{12}Z$)/);
      return event === undefined ? { id, state, at: markedAt } : { id, state, at: markedAt, event };
    });
    const kept = marks.filter(({ id }) => !entries.some((entry) => entry.id === id));
    marks = action === 'restore' ? kept : [...kept, ...entries];
    return [200, { marks }];
  };
  return { answers: { 'GET /api/attention': () => [200, { marks }], 'POST /api/attention': post }, sent };
};

// Keeps the address window.open gets on the page's body, opening nothing.
export const stubOpen = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    window.open = (href) => {
      document.body.dataset['opened'] = String(href);
      return null;
    };
  });
};

// The path of each POST the page sends from now on, but the session's own.
export const postedPaths = (page: Page): string[] => {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/session'))
      paths.push(new URL(request.url()).pathname);
  });
  return paths;
};

export const said =
  'acme/app#12: usage cap of tokens 3000000, 1200000 used by job coordinator-acme-app-12 at the last poll\n';

// The view at `path` with the log lines of the fixture, the clock held at 15:00 UTC on their day: an age stays the same.
export const withLogLines = async (page: Page, path: string): Promise<void> => {
  await page.clock.setFixedTime(new Date('2026-12-14T15:00:00.000Z'));
  await viewWith(page, { ...dashboards, 'GET /api/logs': () => [200, logLines] }, path);
};

// The key numbers of a view.
export const tilesOf = (panel: Locator) => panel.getByRole('list', { name: 'Key numbers' }).getByRole('listitem');

export const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('expected visible box');
  return box;
};

// Where each of `rows` starts and how high it is.
export const placesOf = (rows: Locator) =>
  rows.evaluateAll((all) =>
    all.map((row) => {
      const { top, height } = row.getBoundingClientRect();
      return [Math.round(top), Math.round(height)];
    }),
  );

// Ended runs of two templates, one failed of the first.
export const templateRuns = [
  {
    runId: 'r-1',
    repo: 'acme/app',
    tracker: null,
    issue: 1,
    pr: null,
    template: 'default',
    risk: 'medium',
    step: null,
    outcome: 'done',
    startedAt: '2026-12-09T10:00:00.000Z',
    endedAt: '2026-12-09T10:30:00.000Z',
    gates: {},
  },
  {
    runId: 'r-2',
    repo: 'acme/app',
    tracker: null,
    issue: 2,
    pr: null,
    template: 'default',
    risk: 'medium',
    step: null,
    outcome: 'failed',
    startedAt: '2026-12-09T11:00:00.000Z',
    endedAt: '2026-12-09T11:10:00.000Z',
    gates: {},
  },
  {
    runId: 'r-3',
    repo: 'acme/app',
    tracker: null,
    issue: 3,
    pr: null,
    template: 'quick',
    risk: 'medium',
    step: null,
    outcome: 'done',
    startedAt: '2026-12-09T12:00:00.000Z',
    endedAt: '2026-12-09T12:05:00.000Z',
    gates: {},
  },
];

// The Tasks view the day after the last task: its relative times and running task stay the same between runs.
export const tasksView = async (page: Page, answers: Answers = {}) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00.000Z'));
  await viewWith(
    page,
    {
      'GET /api/tasks': () => [200, { tasks }],
      ...answers,
    },
    '/tasks',
  );
  return page.getByRole('main');
};

// The tooltip of each band of a chart, oldest first, as the keyboard steps through them from the chart's focus.
export const expectTips = async (page: Page, chart: Locator, tips: readonly string[]): Promise<void> => {
  await chart.focus();
  await chart.press('Home');
  await tips.reduce(async (before, tip) => {
    await before;
    await expect(page.getByRole('tooltip')).toHaveText(tip);
    await chart.press('ArrowRight');
  }, Promise.resolve());
};

export const held = Array.from({ length: 11 }, (_, index) => ({
  at: `acme/app#${String(200 + index)}`,
  time: '2026-11-19T05:50:00.000Z',
  reason: 'not picked: blocked by acme/app#12',
}));

// Opens the command palette by its shortcut once its search field has the focus.
export const openPalette = async (page: Page) => {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search views, actions, pull requests and settings' });
  await expect(search).toBeFocused();
  return { palette, search };
};

// The flow of the 7 days to 2026-12-03 12:00 UTC, as the use case reads it from the fixtures of cedarloom measures and tasks.
const noJobs = { build: 0, fix: 0, 'follow-up': 0, conflict: 0 };
const flowDay = (day: string, open = 0, merged = 0, jobs = {}) => ({
  day,
  opened: open,
  merged,
  reverted: 0,
  jobs: { ...noJobs, ...jobs },
});
export const flow = {
  medianHours: { claimToPr: 1.47, prToOwner: 23.53, ownerToMerge: 6, claimToMerge: 31 },
  ownerTouchesPerMerge: 2,
  fixedAfterRate: 0.25,
  heldByReason: { blocked: 1, 'worker cap': 3 },
  bots: [{ bot: 'review-bot[bot]', threads: 4, rate: 0.75 }],
  roundGate: { threads: 0, wouldSkipShare: 0 },
  days: [
    flowDay('2026-11-26'),
    flowDay('2026-11-27'),
    flowDay('2026-11-28'),
    flowDay('2026-11-29'),
    flowDay('2026-11-30', 1, 0, { build: 1 }),
    flowDay('2026-12-01', 0, 1, { 'follow-up': 1 }),
    flowDay('2026-12-02', 0, 0, { build: 1 }),
    flowDay('2026-12-03'),
  ],
  repos: ['acme/site', 'acme/app'],
};

// The recorded output of a cedarloom read of use-cases' fixtures.
export const recordedRead = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8'));
export const kaizenAnswers: Answers = {
  'GET /api/scores': () => [200, recordedRead('scores.json')],
  'GET /api/score/unscored': () => [200, { tasks: [], tokens: 0 }],
  'GET /api/tasks': () => [200, { tasks: [] }],
  'GET /api/causes/plan': () => [200, { projects: [] }],
  'GET /api/kaizen-runs/score': () => [200, { running: false, of: [], lines: [] }],
  'GET /api/kaizen-runs/causes': () => [200, { running: false, of: [], lines: [] }],
  'GET /api/improvements': () => [200, recordedRead('improvements.json')],
  'GET /api/mishaps': () => [200, recordedRead('mishaps.json')],
};

// The path and body of each POST the page sends, in order.
export const postsOf = (page: Page): unknown[] => {
  const sent: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  return sent;
};
