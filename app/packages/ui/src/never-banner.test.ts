import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { NeverBanner } from './never-banner.tsx';
import { renderView } from './render-view.ts';

const renderBanner = (never: boolean): Promise<string> =>
  renderView('/', () => createElement(NeverBanner, { client: api() }), [
    [['needsHumanNever'], { answer: { response: new Response(null, { status: 200 }), data: { never } }, kept: null }],
  ]);

it('banner choices link: links to the choices made for you while needsHuman is never, and shows nothing when off', async () => {
  expect(await renderBanner(true)).toContain('href="/kaizen?tab=choices"');
  expect(await renderBanner(false)).not.toContain('<a');
});
