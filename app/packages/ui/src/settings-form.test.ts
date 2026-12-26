import type { SchemaNode, SettingsRead } from '@cedarloom/core';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import { SettingsForm } from './settings-form.tsx';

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
const none = { blocks: {}, actionsOf: () => null };
const render = (field: string) =>
  renderView('/', () => createElement(SettingsForm, { client, read, field, ...none }), []);

it('a switch the user config does not set shows the value that applies, not the shipped default', async () => {
  const html = await render('stacks');
  expect(html).toContain('aria-label="stacks"');
  expect(html).not.toContain('checked=""');
});

it.each(['flow', 'flow.triggers.shape.enabled'])(
  'the flow settings found by %s link to Triggers and show no trigger rows',
  async (query) => {
    const html = await render(query);
    expect(html).toContain('href="/triggers"');
    expect(html).not.toContain('aria-label="flow.triggers.shape.enabled"');
  },
);

it('the flow settings keep the wait of a trigger, which the Triggers page does not edit', async () => {
  expect(await render('flow.triggers')).toContain('aria-label="flow.triggers.shape.waitHours"');
});
