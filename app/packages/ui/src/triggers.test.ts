import { QueryClient } from '@tanstack/react-query';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { type Api, api } from './api.ts';
import { FlowsView } from './flows.tsx';
import type { components, paths } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import {
  buildPutBody,
  draftFromRow,
  emptyDraft,
  previewBody,
  removeTrigger,
  runTrigger,
  saveTrigger,
  switchDraftScope,
  testTrigger,
  toggleTrigger,
  type TriggerList,
  triggersQueryKey,
} from './trigger-draft.ts';
import { TriggerPreviewPanel } from './trigger-preview.tsx';
import { hasCachedTrigger, TriggersView } from './triggers.tsx';
import type { WatchedRepos } from './watched-repos.ts';

const noop = () => undefined;
const WATCHED: WatchedRepos = {
  again: noop,
  refresh: noop,
  answered: okAnswer({ findings: [], repos: [{ clone: '/src/app', workMode: 'build', repo: 'acme/app' }] }),
};

const LIST: TriggerList = {
  repo: 'acme/app',
  triggers: [
    {
      name: 'nightly',
      layer: 'user',
      enabledLayer: 'user',
      workMode: null,
      flowLayer: 'user',
      builtin: false,
      enabled: true,
      supported: true,
      unsupportedReason: null,
      cursor: null,
      trigger: 'schedule',
      flow: 'builtin/implement-review',
      flowName: 'Implement with review',
      step: null,
      at: 'Mon 04:00',
      count: null,
      filter: null,
      activeHours: '02:00-06:00',
      waitHours: null,
      timezone: null,
      maxRunsPerWindow: { runs: 1, minutes: 1440 },
      models: null,
      precheck: null,
      nextDue: '2026-12-21T04:00:00.000Z',
      mergesLeft: null,
    },
    {
      name: 'ready-issues',
      layer: 'local',
      enabledLayer: 'local',
      workMode: null,
      flowLayer: 'local',
      builtin: false,
      enabled: false,
      supported: false,
      unsupportedReason: 'provider lacks issue.labeled',
      cursor: null,
      trigger: 'issue.labeled',
      flow: 'quick-check',
      flowName: 'Quick check',
      step: 'build',
      at: null,
      count: null,
      filter: { labels: ['ready'] },
      activeHours: null,
      waitHours: null,
      timezone: null,
      maxRunsPerWindow: null,
      models: null,
      precheck: null,
      nextDue: null,
      mergesLeft: null,
    },
    ...(['implement', 'shape'] as const).map((name) => ({
      name,
      layer: 'default' as const,
      enabledLayer: 'default' as const,
      workMode: null,
      flowLayer: 'default' as const,
      builtin: true,
      enabled: false,
      supported: true,
      unsupportedReason: null,
      cursor: null,
      trigger: 'issue.labeled' as const,
      flow: name === 'implement' ? 'builtin/implement-review' : 'builtin/shape',
      flowName: name === 'implement' ? 'Implement with review' : 'Shape',
      step: null,
      at: null,
      count: null,
      filter: { labels: [name === 'implement' ? 'cl:ready-for-agent' : 'cl:shape'] },
      activeHours: null,
      waitHours: null,
      timezone: null,
      maxRunsPerWindow: null,
      models: null,
      precheck: null,
      nextDue: null,
      mergesLeft: null,
    })),
  ],
};

const jsonClient = (handler: (url: string, init: RequestInit | undefined) => unknown): Api =>
  createClient<paths>({
    baseUrl: 'http://127.0.0.1',
    fetch: async (input: Request) => {
      const body = handler(input.url, { method: input.method, body: await input.text() });
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });

const TEST_OK = {
  name: 'nightly',
  repo: 'acme/app',
  dryRun: true,
  wouldRun: true,
  reasons: [],
  readyChecks: 0,
  trigger: 'schedule',
  flow: 'builtin/implement-review',
  step: null,
  cursor: null,
  supported: true,
  enabled: true,
};

const RUN_OK = {
  name: 'nightly',
  repo: 'acme/app',
  started: true,
  runId: 'r-1',
  flow: 'builtin/implement-review',
  step: null,
  cursor: null,
};

it('triggers view: renders fields, back link, and shows each flow by name and id, and filters by flow query', async () => {
  const all = await renderView(
    '/triggers',
    () => createElement(TriggersView, { client: api(), watched: WATCHED, search: { clone: 'acme/app' } }),
    [[['triggers', 'list', 'acme/app'], okAnswer(LIST)]],
  );
  expect(all).toContain('nightly');
  expect(all).toContain('schedule (Mon 04:00)');
  expect(all).toContain('02:00-06:00');
  expect(all).toContain('1 / 1440 min');
  expect(all).toContain('ready-issues');
  expect(all).toContain('Quick check <code');
  expect(all).toContain('labels: ready');
  expect(all).toContain('provider lacks issue.labeled');
  expect(all).toContain('href="/flows?clone=acme%2Fapp"');
  const filtered = await renderView(
    '/triggers',
    () =>
      createElement(TriggersView, {
        client: api(),
        watched: WATCHED,
        search: { clone: 'acme/app', flow: 'quick-check' },
      }),
    [[['triggers', 'list', 'acme/app'], okAnswer(LIST)]],
  );
  expect(filtered).toContain('ready-issues');
  expect(filtered).not.toContain('nightly');
});

it('triggers view: a default trigger saves what its scope sets and the change, never what it inherits', () => {
  const row = LIST.triggers.find(({ name }) => name === 'implement');
  if (row === undefined) throw new Error('no implement');
  const sets = { user: { enabled: true }, owner: {}, local: { flow: 'quick-check', timezone: 'UTC' }, project: {} };
  const local = draftFromRow({ ...row, enabled: true, activeHours: '02:00-06:00' }, 'local', sets);
  expect(buildPutBody({ ...local, activeHours: '08:00-20:00' })).toEqual({
    ok: true,
    body: { scope: 'local', flow: 'quick-check', timezone: 'UTC', activeHours: '08:00-20:00' },
  });
  expect(buildPutBody({ ...local, enabled: false, flow: '', timezone: '' })).toEqual({
    ok: true,
    body: { scope: 'local', enabled: false },
  });
});

it('triggers view: builds user and project drafts and delegates enable, disable, test, run and edit', async () => {
  const builtUser = buildPutBody({
    ...emptyDraft('builtin/implement-review', 'user'),
    name: 'nightly',
    filter: { labels: ['ready, urgent', ' prio '], branches: [] },
  });
  expect(builtUser).toEqual({
    ok: true,
    body: {
      scope: 'user',
      enabled: true,
      trigger: 'schedule',
      flow: 'builtin/implement-review',
      at: 'Mon 04:00',
      filter: { labels: ['ready, urgent', 'prio'] },
    },
  });
  const first = LIST.triggers[0];
  expect(first).toBeDefined();
  if (first === undefined) return;
  const projDefault = draftFromRow(first, 'project');
  expect(projDefault.enabled).toBe(true);
  expect(buildPutBody(projDefault)).toEqual({ ok: false, errorKey: 'ui.triggers.err.project-empty' });
  expect(buildPutBody({ ...projDefault, at: 'Tue 05:00' })).toEqual({
    ok: true,
    body: { scope: 'project', at: 'Tue 05:00' },
  });
  const edited = { ...draftFromRow(first, 'user'), at: 'Wed 06:00' };
  const saved = { user: edited };
  const source = { row: first, sets: { user: {}, owner: {}, local: {}, project: {} }, own: null };
  expect(switchDraftScope(switchDraftScope(edited, source, 'project', saved), source, 'user', saved)).toEqual(edited);
  const queries = new QueryClient();
  queries.setQueryData(triggersQueryKey('acme/app'), okAnswer(LIST));
  expect(hasCachedTrigger(queries, 'acme/app', 'nightly')).toBe(true);
  expect(hasCachedTrigger(queries, 'acme/app', 'brand-new')).toBe(false);
  const calls = vi.fn((url: string, init: RequestInit | undefined) => {
    const path = new URL(url, 'http://127.0.0.1').pathname;
    if (path.endsWith('/enable')) return { name: 'nightly', scope: 'user', enabled: true, effective: true };
    if (path.endsWith('/disable')) return { name: 'nightly', scope: 'local', enabled: false, effective: false };
    if (path.endsWith('/test')) return TEST_OK;
    if (path.endsWith('/run')) return RUN_OK;
    return init?.method === 'PUT' ? LIST : {};
  });
  const client = jsonClient(calls);
  expect((await toggleTrigger(client, 'acme/app', 'nightly', { enabled: true, scope: 'user' })).ok).toBe(true);
  expect((await toggleTrigger(client, 'acme/app', 'nightly', { enabled: false, scope: 'local' })).ok).toBe(true);
  expect((await testTrigger(client, 'acme/app', 'nightly')).ok).toBe(true);
  expect((await runTrigger(client, 'acme/app', 'nightly')).ok).toBe(true);
  if (builtUser.ok) expect((await saveTrigger(client, 'acme/app', 'nightly', builtUser.body)).ok).toBe(true);
});

it('removeTrigger posts the layer to delete from to /api/triggers/:name/remove', async () => {
  const sent: [string, string, string][] = [];
  const client = jsonClient((url, init) => {
    sent.push([
      new URL(url).pathname + new URL(url).search,
      init?.method ?? '',
      typeof init?.body === 'string' ? init.body : '',
    ]);
    return { name: 'nightly', scope: 'local', removed: true };
  });
  expect(await removeTrigger(client, 'acme/app', 'nightly', 'local')).toEqual({
    ok: true,
    data: { name: 'nightly', scope: 'local', removed: true },
  });
  expect(sent).toEqual([['/api/triggers/nightly/remove?clone=acme%2Fapp', 'POST', '{"scope":"local"}']]);
});

it('flows trigger link: each /flows template header links to /triggers?flow=<id>', async () => {
  const hash = '1'.repeat(64);
  const flowList: components['schemas']['FlowList'] = {
    templates: [
      {
        id: 'builtin/implement-review',
        name: 'Implement with review',
        layer: 'builtin',
        file: '/d.json',
        planHash: hash,
        steps: [],
      },
    ],
  };
  const shown: components['schemas']['FlowShowResult'] = {
    id: 'builtin/implement-review',
    layer: 'builtin',
    file: '/d.json',
    planHash: hash,
    usedBy: { chains: [], triggers: [], defaults: [], unread: [] },
    extensionChecks: [],
    resolvedSteps: [],
    resolvedInstructions: [],
    resolveError: null,
    template: {
      schemaVersion: 1,
      id: 'builtin/implement-review',
      name: 'Implement with review',
      description: 'Desc',
      entry: 'done',
      steps: [{ id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'merged' }],
    },
  };
  const runs: components['schemas']['RunList'] = { runs: [], findings: [] };
  const html = await renderView(
    '/flows',
    () =>
      createElement(FlowsView, {
        client: api(),
        watched: WATCHED,
        search: { id: 'builtin/implement-review', clone: 'acme/app' },
      }),
    [
      [['flows', 'list', 'acme/app'], okAnswer(flowList)],
      [['flows', 'show', 'acme/app', 'builtin/implement-review'], okAnswer(shown)],
      [['journal'], okAnswer(runs)],
    ],
  );
  expect(html).toContain('href="/triggers?flow=builtin%2Fimplement-review&amp;clone=acme%2Fapp"');
});

it('editing a trigger keeps a timezone the form does not show', () => {
  const [first] = LIST.triggers;
  if (first === undefined) throw new Error('no trigger');
  expect(buildPutBody(draftFromRow({ ...first, timezone: 'Europe/Berlin' }, 'user'))).toMatchObject({
    ok: true,
    body: { timezone: 'Europe/Berlin' },
  });
});

it('the trigger form previews what the draft matches in the clone, linking each match', async () => {
  const draft = { ...emptyDraft(), trigger: 'issue.labeled', at: '', filter: { labels: ['ready'] } };
  const found = {
    repo: 'acme/app',
    trigger: 'issue.labeled',
    state: true,
    since: null,
    nextDue: null,
    mergesLeft: null,
    matches: [
      {
        key: 'issue:42',
        at: '2026-12-17T09:12:00Z',
        subject: {
          kind: 'issue' as const,
          number: 42,
          title: 'Search drops accents',
          url: 'https://github.com/acme/app/issues/42',
        },
      },
    ],
  };
  const html = await renderView(
    '/',
    () => createElement(TriggerPreviewPanel, { client: api(), clone: 'acme/app', draft }),
    [[['triggers', 'preview', 'acme/app', JSON.stringify(previewBody(draft))], okAnswer(found)]],
  );
  expect(html).toContain('href="https://github.com/acme/app/issues/42"');
  expect(html).toContain('#42 Search drops accents');
});
