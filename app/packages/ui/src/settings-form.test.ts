import type { SchemaNode, SettingsRead } from '@cedarloom/core';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { configKey } from './config-clone.ts';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import { Settings } from './settings.tsx';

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
// The page of the topic that holds the flow, as it shows once the settings and the features answered; `key` opens a folded row.
const render = (shown: SettingsRead, key?: string) =>
  renderView(
    '/',
    () =>
      createElement(Settings, {
        client,
        watched: { answered: null, refresh: () => undefined, again: () => undefined },
        page: 'review',
        search: { key },
      }),
    [
      [configKey('settings', undefined), okAnswer(shown)],
      [configKey('features', undefined), okAnswer({ user: '/config.json', features: {} })],
    ],
  );

it('the flow settings link to Triggers and keep only the wait of a trigger, which that page does not edit', async () => {
  const html = await render(read);
  expect(html).toContain('href="/triggers"');
  expect(html).not.toContain('aria-label="flow.triggers.shape.enabled"');
  expect(html).toContain('aria-label="flow.triggers.shape.waitHours"');
});

const gate: SchemaNode = { type: 'object', properties: { review: { type: 'integer' } } };
const withGates = (flow: NonNullable<SettingsRead['values']['user'][string]>): SettingsRead => ({
  ...read,
  schema: {
    properties: {
      flow: {
        'x-scopes': ['user'],
        properties: {
          gates: { properties: { low: gate, medium: gate, high: gate, critical: gate } },
          default: { type: 'string' },
        },
      },
    },
  },
  values: { ...read.values, user: { flow } },
});
const review = 'builtin/implement-review';
const risky = { when: { risk: ['high', 'critical'] }, template: review };

it.each([
  ['none', {}, []],
  ['high', { select: [risky] }, ['high', 'critical']],
  ['all', { default: review }, ['low', 'medium', 'high', 'critical']],
  ['custom', { select: [{ when: { labels: ['docs'] }, template: 'docs' }] }, ['low', 'medium', 'high', 'critical']],
])(
  'the flow settings show the review choice %s, and the gates only of the risks it can review',
  async (choice, flow, gates) => {
    const html = await render(withGates(flow), 'flow.gates');
    expect(/<option value="(\w+)" selected/.exec(html)?.[1]).toBe(choice);
    expect(
      new Set([...html.matchAll(/role="group" aria-label="flow\.gates\.(\w+)\.review"/g)].map(([, risk]) => risk)),
    ).toEqual(new Set(gates));
    expect(html.includes('(flow.gates) show only where')).toBe(gates.length < 4);
    expect(/<select[^>]*disabled/.test(html.slice(0, html.indexOf('<option')))).toBe(choice === 'custom');
  },
);
