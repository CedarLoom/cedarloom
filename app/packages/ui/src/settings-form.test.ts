import type { SchemaNode, SettingsRead } from '@cedarloom/core';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import { ReviewSetting } from './review-setting.tsx';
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
const none = { blocks: {}, choices: {}, actionsOf: () => null };
const render = (field: string) =>
  renderView('/', () => createElement(SettingsForm, { client, read, field, ...none }), []);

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
const all = ['review', 'fixRounds', 'criticalFixRounds'];

it.each([
  ['none', {}, []],
  ['high', risky('high', 'critical'), all],
  ['all', { default: review }, all],
  ['custom', { select: [{ when: { labels: ['docs'] }, template: 'docs' }] }, all],
])(
  'the flow settings show the review choice %s, and only the gates that count for a risk it can review',
  async (choice, flow, gates) => {
    const shown = withGates(flow);
    const choices = { flow: createElement(ReviewSetting, { client, read: shown }) };
    const html = await renderView(
      '/',
      () => createElement(SettingsForm, { client, read: shown, field: 'flow', ...none, choices }),
      [],
    );
    expect(/<option value="(\w+)" selected/.exec(html)?.[1]).toBe(choice);
    expect([...html.matchAll(/role="group" aria-label="flow\.gates\.(\w+)"/g)].map(([, key]) => key)).toEqual(gates);
    expect(html.includes('No flow with a review can run')).toBe(['none', 'high'].includes(choice));
    expect(/<select[^>]*disabled/.test(html.slice(0, html.indexOf('<option')))).toBe(choice === 'custom');
  },
);
