import createClient from 'openapi-fetch';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { deleteStep, isStepFlow, newStepFlowId, type OneStep, readStep, stepTemplate } from './trigger-step.ts';

const ID = 'trigger-nightly-0a1b2c3d';
const OLD = '1'.repeat(64);
const AUDIT: OneStep = { run: 'skill', skill: 'audit', text: '', writes: false };
const TYPOS: OneStep = { run: 'instruction', skill: '', text: 'Fix typos.\nOnly in docs.', writes: true };

// A server that shows `one` as the flow, used by `triggers`, and records what each write sends.
const server = (one: OneStep, triggers: string[] = []) => {
  const sent: [string, unknown][] = [];
  const client = createClient<paths>({
    baseUrl: 'http://127.0.0.1',
    fetch: async (input: Request) => {
      const path = new URL(input.url).pathname;
      if (input.method === 'POST') sent.push([path, await input.json()]);
      const shown = {
        planHash: OLD,
        template: stepTemplate(ID, one),
        usedBy: { chains: [], triggers, defaults: [], unread: [] },
      };
      return Response.json(path === '/api/flows/show' ? shown : { planHash: OLD });
    },
  });
  return { client, sent };
};

it('a one-step flow reads back as the form wrote it, and one edited into another shape as a flow', async () => {
  for (const one of [AUDIT, TYPOS]) {
    const read = await readStep(server(one).client, undefined, ID);
    expect(read.ok && read.data?.step).toEqual(one);
  }
  const { client } = server(AUDIT);
  const edited = { ...stepTemplate(ID, AUDIT), followUps: 3 };
  client.GET = (async () => ({ data: { planHash: OLD, template: edited } })) as unknown as typeof client.GET;
  expect(await readStep(client, undefined, ID)).toEqual({ ok: true, data: null });
  expect(isStepFlow(newStepFlowId('a'.repeat(64)))).toBe(true);
  expect(isStepFlow('trigger-nightly')).toBe(false);
});

it('the one-step flow of a deleted trigger stays while another trigger uses it, and once it was edited into another shape', async () => {
  const used = server(AUDIT, ['acme/app: weekly']);
  expect(await deleteStep(used.client, undefined, ID)).toContain('acme/app: weekly');
  expect(used.sent).toEqual([]);
  const built = server(AUDIT);
  const edited = { ...stepTemplate(ID, AUDIT), followUps: 3 };
  const usedBy = { chains: [], triggers: [], defaults: [], unread: [] };
  built.client.GET = (async () => ({
    data: { planHash: OLD, template: edited, usedBy },
  })) as unknown as typeof built.client.GET;
  expect(await deleteStep(built.client, undefined, ID)).toContain(ID);
  expect(built.sent).toEqual([]);
  const free = server(AUDIT);
  expect(await deleteStep(free.client, undefined, ID)).toBeNull();
  expect(free.sent).toEqual([['/api/flows/delete', { scope: 'user', id: ID, expect: OLD }]]);
});
