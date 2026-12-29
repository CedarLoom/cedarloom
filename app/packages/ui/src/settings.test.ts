import { SchemaNode, type SettingsRead } from '@cedarloom/core';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { beforeAll, expect, it, vi } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- the text of a recorded answer of cedarloom, no code of another package
import recorded from '../../use-cases/src/fixtures/config-schema.json?raw';
import { configKey } from './config-clone.ts';
import type { paths } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import { Settings, type SettingsPage } from './settings.tsx';
import { schemaSettings, settingAt } from './settings-topics.ts';
import type { TopicSearch } from './view-search.ts';

// Node has no storage of a browser, which the topic of this browser reads.
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null }));

const client = createClient<paths>({ baseUrl: 'http://127.0.0.1:1' });
const read: SettingsRead = {
  schema: SchemaNode.parse(JSON.parse(recorded)),
  values: { user: {}, owner: {}, local: {}, project: {} },
  hidden: { user: [], owner: [], local: [], project: [] },
  sources: {},
  resolved: {},
  inEffect: {},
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
const render = (page: SettingsPage, search: TopicSearch, shown = read) =>
  renderView(
    '/',
    () =>
      createElement(Settings, {
        client,
        watched: { answered: null, refresh: () => undefined, again: () => undefined },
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

it('what the search finds leads to a page that shows its row, also a folded one and a gate no flow uses now', async () => {
  const links = schemaSettings(read).map(({ key, of }) => ({ key, link: settingAt(key, of) }));
  const lost: string[] = [];
  for (const { key, link } of links) {
    if (link.to !== '/settings/$topic') continue;
    // oxlint-disable-next-line no-await-in-loop -- one page at a time
    const html = await render(link.params.topic, link.search);
    if (!html.includes(`>${key}</code>`)) lost.push(key);
  }
  // The topic of the guard is the editor of its rules.
  expect(lost).toEqual(['guard.rules']);
  expect(links.filter(({ link }) => link.to === '/triggers').map(({ key }) => key)).toEqual(['flow.triggers']);
  expect(links.filter(({ link }) => link.to === '/projects').map(({ key }) => key)).toEqual([
    'owners',
    'repos',
    'priority',
    'extensions',
    'limits',
  ]);
}, 60_000);

it('an address that names a feature or a group opens its first row, and one of host.json its own', async () => {
  const current = /aria-current="true"/g;
  expect(await render('improve', { key: 'features.monitor' })).toContain('>monitor.scripts</code>');
  expect((await render('review', { key: 'branchRules' })).match(current)).toHaveLength(1);
  const user = await render('limits', { key: 'maxWorkers' });
  const host = await render('limits', { key: 'maxWorkers', of: 'host' });
  expect(user.match(current)).toHaveLength(1);
  expect(host.match(current)).toHaveLength(1);
  expect(host.indexOf('aria-current="true"')).toBeGreaterThan(user.indexOf('aria-current="true"'));
});

const withTriggers = (triggers: Record<string, Record<string, boolean | string>>): SettingsRead => ({
  ...read,
  values: { ...read.values, user: { flow: { triggers } } },
});

it('what is changed names an automatic run the user config switches on, and leads to a trigger of their own', async () => {
  const run = await render('changed', {}, withTriggers({ maintain: { enabled: true } }));
  expect(run).toContain('>flow.triggers.maintain.enabled</code>');
  expect(run).not.toContain('href="/triggers"');
  expect(await render('changed', {}, withTriggers({ nightly: { template: 'docs' } }))).toContain('href="/triggers"');
});
