import createClient from 'openapi-fetch';
import { createElement, type ReactNode } from 'react';
import { expect, it } from 'vitest';
import type { FlowShowResult } from './flow-draft.ts';
import { draftFromShown } from './flow-draft.ts';
import { FlowInspector } from './flow-inspector.tsx';
import { Next } from './home.tsx';
import type { paths } from './openapi.d.ts';
import { InProgress, PullRequests } from './open-work.tsx';
import { Pulls } from './pulls.tsx';
import { okAnswer, renderView } from './render-view.ts';
import { WorkerJobs } from './resources.tsx';

const client = createClient<paths>({ baseUrl: 'http://127.0.0.1:1' });
const TWELVE = Array.from({ length: 12 }, (_, index) => index + 101);
const started = '2026-12-01T09:00:00.000Z';

const shown: FlowShowResult = {
  id: 'builtin/one',
  layer: 'builtin',
  file: '/p/one.flow.json',
  planHash: '1'.repeat(64),
  template: {
    schemaVersion: 1,
    id: 'builtin/one',
    name: 'One',
    description: 'One step.',
    entry: 'build',
    steps: [{ id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', transitions: {} }],
  },
  usedBy: { chains: [], triggers: [], defaults: [], unread: [] },
  extensionChecks: [],
  resolvedSteps: [],
  resolvedInstructions: [],
  resolveError: null,
};
const draft = draftFromShown(shown);
const pull = (number: number) => ({
  repo: 'acme/app',
  number,
  title: `Pull ${String(number)}`,
  url: `https://github.com/acme/app/pull/${String(number)}`,
  checks: 'success' as const,
  botChecks: [],
  mergeState: 'clean',
  review: null,
  watcher: null,
  followUps: 0,
  needsOwner: null,
  capped: false,
  cap: null,
  workers: [],
  createdAt: started,
});
const nothing = () => {};

const VIEWS: Record<string, () => ReactNode> = {
  'the tasks of a flow step': () =>
    createElement(FlowInspector, {
      draft,
      step: draft.template.steps[0],
      scope: '',
      shown,
      runs: TWELVE.map((pr) => ({
        runId: `run-${String(pr)}`,
        repo: 'acme/app',
        tracker: null,
        issue: null,
        pr,
        risk: null,
        step: 'build',
        gates: {},
      })),
      catalog: null,
      knownModels: {},
      hasClone: true,
      error: undefined,
      onPick: nothing,
      onDuplicate: nothing,
      onPatchStep: nothing,
      onSetTransition: nothing,
      onRemoveStep: nothing,
      onPatchMeta: nothing,
      onScope: nothing,
      onGate: nothing,
    }),
  'the running jobs of Home': () =>
    createElement(InProgress, {
      jobs: TWELVE.map((number) => ({
        kind: 'issue',
        repo: 'acme/app',
        numbers: [number],
        titles: [],
        sessionProvider: 'plain',
        started,
        status: 'running',
        job: `job-${String(number)}`,
        metrics: {},
      })),
    }),
  'the pull requests of Home': () => createElement(PullRequests, { client, pulls: TWELVE.map(pull) }),
  'the next starts of Home': () =>
    createElement(Next, {
      keep: () => true,
      starts: TWELVE.map((number) => ({
        class: 'issue',
        source: 'issue',
        repo: 'acme/app',
        number,
        issue: null,
        title: 'Search',
        priority: 'normal',
        held: null,
      })),
    }),
  'Pull requests': () => createElement(Pulls, { client }),
  'the jobs of Resources': () =>
    createElement(WorkerJobs, {
      workers: {
        id: 'workers',
        rssBytes: 0,
        cpuPercent: 0,
        processes: 12,
        children: TWELVE.map((number) => ({
          job: `job-${String(number)}`,
          repo: 'acme/app',
          number,
          agent: 'claude',
          model: null,
          started,
          rssBytes: 0,
          cpuPercent: 0,
          processes: 1,
        })),
      },
    }),
};

it.each(Object.entries(VIEWS))('%s show the first ten and a button for the rest', async (_, view) => {
  const html = await renderView('/', view, [[['pulls'], okAnswer({ pullRequests: TWELVE.map(pull), findings: [] })]]);
  expect(html).toContain('#110');
  expect(html).not.toContain('#111');
  expect(html).toContain('Show all (12)');
});

it('Resources keeps the total under the first jobs', async () => {
  const html = await renderView('/', () => VIEWS['the jobs of Resources']?.(), []);
  expect(html).toContain('Total');
});
