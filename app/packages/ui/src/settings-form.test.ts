import type { SchemaNode, SettingsRead } from '@cedarloom/core';
import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import { ReviewGroup } from './review-group.tsx';
import { type Frame, SettingsForm } from './settings-form.tsx';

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
const none = { blocks: {}, frames: {}, actionsOf: () => null };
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

const gate: SchemaNode = {
  type: 'object',
  properties: { review: { type: 'integer', default: 1 }, securityReview: { type: 'boolean', default: false } },
};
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
  ['never', {}, true],
  ['high', { select: [risky] }, false],
  ['low', { default: review }, false],
  [undefined, { select: [{ when: { labels: ['docs'] }, template: 'docs' }] }, false],
])(
  'the flow settings show the review from %s, and the steps say so while no ticket is reviewed',
  async (from, flow, isIdle) => {
    const shown = withGates(flow);
    const frames = {
      flow: (group: Parameters<Frame>[0]) => createElement(ReviewGroup, { client, read: shown, ...group }),
    };
    const html = await renderView(
      '/',
      () => createElement(SettingsForm, { client, read: shown, field: 'flow', ...none, frames }),
      [],
    );
    const slider = html.slice(0, html.indexOf('flow.gates.*.securityReview'));
    expect(/<input[^>]*checked=""[^>]*value="(\w+)"/.exec(slider)?.[1]).toBe(from);
    expect(/<input[^>]*disabled=""/.test(slider)).toBe(from === undefined);
    expect(html.includes('data-idle="true"')).toBe(isIdle);
    expect(html).toContain('aria-label="flow.gates.*.review"');
  },
);
