import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import { emptyDraft } from './trigger-draft.ts';
import { ModelsField } from './trigger-fields.tsx';

it('the trigger form offers the agents and models of the config', async () => {
  const draft = { ...emptyDraft(), models: [{ id: '1', agent: 'claude', model: 'claude-opus-5-6', effort: null }] };
  const setup = {
    repo: null,
    agents: ['claude', 'house-agent'],
    knownModels: { claude: ['claude-opus-5-6', 'house-model'] },
    inEffect: [],
    fableFallback: null,
  };
  const client = createClient<paths>({ baseUrl: 'http://127.0.0.1:1' });
  const html = await renderView(
    '/',
    () => createElement(ModelsField, { client, clone: undefined, draft, busy: false, patch: () => {} }),
    [[['agents', null], okAnswer(setup)]],
  );
  expect(html).toContain('house-agent');
  expect(html).toContain('house-model');
});
