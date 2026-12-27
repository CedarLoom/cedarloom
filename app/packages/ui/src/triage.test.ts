import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import { TriageView } from './triage.tsx';

type Last = components['schemas']['TriageRead']['last'];

const NOW = Date.parse('2026-12-14T11:00:00.000Z');

const ticket = {
  repo: 'acme/app',
  title: 'Round the totals',
  url: 'https://github.com/acme/app/issues/52',
  labels: [],
  reason: 'It changes sums.',
  value: null,
  missing: [],
  problem: null,
};
const last: Last = {
  repo: 'acme/app',
  at: '2026-12-14T05:00:12.000Z',
  run: null,
  tickets: [
    { ...ticket, number: 52, labels: ['cl:risk:high', 'cl:p2'] },
    { ...ticket, number: 57, missing: ['Which search is meant.'] },
    { ...ticket, number: 58, reason: null, problem: 'the answer named no class' },
  ],
};

it('last triage: each repository lists its tickets with the labels set, what a thin one leaves open or why it got none', async () => {
  const repos = ['acme/app', 'acme/site'].map((repo) => ({ repo, workMode: 'build' as const, clone: null }));
  const watched = { answered: okAnswer({ repos, pages: {}, findings: [] }), again: () => {}, refresh: () => {} };
  const html = await renderView(
    '/kaizen',
    () => createElement(TriageView, { client: api(), watched }),
    [
      [['triage', { repo: 'acme/app' }], okAnswer({ last })],
      [['triage', { repo: 'acme/site' }], okAnswer({ last: null })],
    ],
    NOW,
  );
  const cells = [...html.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell = '']) =>
    [...cell.matchAll(/(?:^|>)([^<]+)/g)].map(([, text]) => text).join(''),
  );
  // biome-ignore format: a line per row
  expect(cells).toEqual([
    'acme/app#52', 'Round the totals', 'cl:risk:high, cl:p2', 'It changes sums.',
    'acme/app#57', 'Round the totals', 'Too thin to build from', 'Which search is meant.',
    'acme/app#58', 'Round the totals', 'No triage', 'the answer named no class',
  ]);
  expect(html).toContain('No triage ran yet.');
});
