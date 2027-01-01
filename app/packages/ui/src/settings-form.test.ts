import { SchemaNode, settingFields, type SettingsRead } from '@cedarloom/core';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { beforeAll, expect, it, vi } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- what cedarloom prints, no code of another package
import { configSchemaText } from '../../use-cases/src/fixtures/config-schema.js';
import { configKey } from './config-clone.ts';
import type { paths } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import { currentDraftValue, initialDraft } from './settings-form.tsx';
import { Settings } from './settings.tsx';
import type { SettingsPage } from './settings-frame.tsx';
import { schemaSettings, settingAt } from './settings-topics.ts';
import type { TopicSearch } from './view-search.ts';

// Node has no storage of a browser, which the topic of this browser reads.
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null }));

const client = createClient<paths>({ baseUrl: 'http://127.0.0.1:1' });
const trigger: SchemaNode = {
  type: 'object',
  properties: { enabled: { type: 'boolean' }, waitHours: { type: 'integer' } },
};
const schema: SchemaNode = {
  type: 'object',
  properties: {
    stacks: { type: 'boolean', default: true, 'x-scopes': ['user', 'owner'] },
    flow: {
      type: 'object',
      'x-scopes': ['user', 'owner'],
      properties: {
        default: { type: 'string' },
        triggers: { type: 'object', patternProperties: { '^[a-z]+$': trigger } },
      },
    },
  },
};
const read: SettingsRead = {
  schema,
  values: { user: { flow: { triggers: { shape: { enabled: true } } } }, owner: {}, local: {}, project: {} },
  hidden: { user: [], owner: [], local: [], project: [] },
  sources: { stacks: 'default' },
  resolved: {},
  inEffect: { stacks: false },
  repo: null,
  host: { file: '/state/host.json', values: {}, error: null },
};
const state = { default: false, model: false, effects: [], scopes: ['user'], project: null, offWins: false };
const off = { ...state, on: false, layer: 'default', parts: [] };
const feature = (name: string) => [name, { ...off, key: `features.${name}` }];
const names = ['rules', 'guard', 'away', 'scores', 'judge', 'bench', 'kaizen', 'cswap', 'ponytail'];
const part = { ...state, on: true, layer: 'user', key: 'flow.triggers.maintain.enabled' };
const features = {
  ...Object.fromEntries(names.map(feature)),
  alerts: { ...off, key: 'alerts.enabled' },
  monitor: { ...off, key: 'monitor.scripts' },
  schedules: { ...off, key: null, parts: [part] },
};
// A page of Settings, by default the topic that holds the flow, as it shows once its reads answered.
const render = (shown: SettingsRead, search: TopicSearch = {}, page: SettingsPage = 'review') =>
  renderView(
    '/',
    () =>
      createElement(Settings, {
        client,
        watched: {
          answered: okAnswer({ repos: [], owners: [], pages: {}, findings: [] }),
          refresh: () => undefined,
          again: () => undefined,
        },
        page,
        search,
      }),
    [
      [configKey('settings', undefined), okAnswer(shown)],
      [configKey('features', undefined), okAnswer({ user: '/config.json', features })],
      [
        configKey('agents', undefined),
        okAnswer({ repo: null, agents: [], knownModels: {}, inEffect: [], fableFallback: null }),
      ],
    ],
  );

it('the flow settings link to Triggers and keep only the wait of a trigger, which that page does not edit', async () => {
  const html = await render(read);
  expect(html).toContain('href="/triggers"');
  expect(html).not.toContain('aria-label="flow.triggers.shape.enabled"');
  expect(html).toContain('aria-label="flow.triggers.shape.waitHours"');
});

const start: SchemaNode = { enum: ['low', 'never'] };
const rounds: SchemaNode = { type: 'integer' };
const withGates = (flow: NonNullable<SettingsRead['values']['user'][string]>): SettingsRead => ({
  ...read,
  schema: {
    properties: {
      flow: {
        'x-scopes': ['user'],
        properties: {
          gates: { properties: { review: start, fixRounds: rounds, criticalFixRounds: rounds } },
          default: { type: 'string' },
        },
      },
    },
  },
  values: { ...read.values, user: { flow } },
});
const review = 'builtin/implement-review';
const risky = (...risk: string[]) => ({ select: [{ when: { risk }, template: review }] });

it.each([
  ['never', {}, true],
  ['high', risky('high', 'critical'), false],
  ['low', { default: review }, false],
  [undefined, { select: [{ when: { labels: ['docs'] }, template: 'docs' }] }, false],
])(
  'the flow settings show the review from %s, and the steps say so while no ticket is reviewed',
  async (from, flow, isIdle) => {
    const html = await render(withGates(flow), { key: 'flow.gates' });
    const slider = html.slice(0, html.indexOf('aria-label="flow.gates.fixRounds"'));
    expect(/<input[^>]*checked=""[^>]*value="(\w+)"/.exec(slider)?.[1]).toBe(from);
    expect(/<input[^>]*disabled=""/.test(slider)).toBe(from === undefined);
    expect(html.includes('data-idle="true"')).toBe(isIdle);
    expect(html.includes('aria-label="flow.gates.review"')).toBe(from === undefined);
  },
);

// The config schema as cedarloom prints it.
const full: SettingsRead = {
  ...read,
  schema: SchemaNode.parse(JSON.parse(configSchemaText())),
  values: { ...read.values, user: {} },
};

it('what the search finds leads to a page that shows its row, also a folded one and a gate no flow uses now', async () => {
  const links = schemaSettings(full).map(({ key }) => ({ key, link: settingAt(key) }));
  const lost: string[] = [];
  for (const { key, link } of links) {
    if (link.to !== '/settings/$topic') continue;
    // oxlint-disable-next-line no-await-in-loop -- one page at a time
    const html = await render(full, link.search, link.params.topic);
    if (!html.includes(`>${key}</code>`)) lost.push(key);
  }
  // The topic of the guard is the editor of its rules, and one row holds both settings of the check after fixes.
  expect(lost.toSorted()).toEqual(['flow.gates.recheck.below', 'flow.gates.recheck.from', 'guard.rules']);
  const recheck = await render(full, { key: 'flow.gates.recheck.below' });
  expect(recheck).toMatch(/aria-label="flow\.gates\.recheck" aria-current="true"/);
  expect(links.filter(({ link }) => link.to === '/triggers').map(({ key }) => key)).toEqual(['flow.triggers']);
  expect(links.filter(({ link }) => link.to === '/projects').map(({ key }) => key)).toEqual([
    'path',
    'watched',
    'workMode',
    'whoseWork',
    'priority',
    'areas',
    'try',
    'extensions',
    'limits',
  ]);
}, 60_000);

it('an address that names a feature or a group opens its first row, and one of host.json its own', async () => {
  const current = /aria-current="true"/g;
  expect(await render(full, { key: 'features.monitor' }, 'improve')).toContain('>monitor.scripts</code>');
  expect((await render(full, { key: 'branchRules' }, 'review')).match(current)).toHaveLength(1);
  expect((await render(full, { key: 'cpu.holdPct' }, 'computer')).match(current)).toHaveLength(1);
});

it('the source of an address for notices shows the path of its file', async () => {
  const notify = { ntfy: { file: '/keys/ntfy-topic' } };
  const html = await render(
    { ...full, values: { ...full.values, user: { notify } } },
    { key: 'notify.ntfy' },
    'computer',
  );
  expect(html).toContain('value="/keys/ntfy-topic"');
});

const withTriggers = (triggers: Record<string, Record<string, boolean | string>>): SettingsRead => ({
  ...full,
  values: { ...full.values, user: { flow: { triggers } } },
});

it('what is changed names an automatic run the user config switches on, and leads to a trigger of their own', async () => {
  const run = await render(withTriggers({ maintain: { enabled: true } }), {}, 'changed');
  expect(run).toContain('>flow.triggers.maintain.enabled</code>');
  expect(run).not.toContain('href="/triggers"');
  expect(await render(withTriggers({ nightly: { template: 'docs' } }), {}, 'changed')).toContain('href="/triggers"');
});

it('a limit is written as false or its number, and one that is only switched on writes nothing', () => {
  const recordedRead = { ...read, schema: SchemaNode.parse(JSON.parse(configSchemaText())) };
  const field = settingFields(recordedRead, 'user').find(({ path }) => path.join('.') === 'maxTokensPerWeek');
  if (field === undefined) throw new Error('the schema has a weekly limit');
  const draft = initialDraft(field);
  if (draft.kind !== 'offOr') throw new Error('the weekly limit is off or a number');
  expect(currentDraftValue(field, { ...draft, on: true, by: 'switch' })).toBeUndefined();
  const inner = { kind: 'integer', text: '5000000' } as const;
  expect(currentDraftValue(field, { ...draft, on: true, inner, by: 'value' })).toBe(5_000_000);
  expect(currentDraftValue(field, { ...draft, on: false, by: 'switch' })).toBe(false);
});
