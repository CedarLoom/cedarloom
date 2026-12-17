import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import type { paths } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import { ArtifactBody, type Opened, opened } from './task-artifacts.tsx';

const artifact = (name: string) => ({ run: 'run-1', id: 'art-1', name, kind: 'result', bytes: 40, step: 'build' });
const shown = (name: string, as: Opened): Promise<string> =>
  renderView('/', () => createElement(ArtifactBody, { artifact: artifact(name), shown: as }), []);

it('artifact text inert: a text artifact with markup shows the markup as text', async () => {
  const html = await shown('notes.md', { text: '<script>alert(1)</script><img src=x onerror=alert(2)>' });
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;');
  expect(html).not.toContain('<script');
  expect(html).not.toContain('<img');
});

it('artifact image checked: an artifact the server does not serve as an image is a download link, never an image', async () => {
  const html = await shown('shot.svg', { download: true });
  expect(html).toContain('href="/api/artifact?run=run-1&amp;id=art-1"');
  expect(html).toContain('download="shot.svg"');
  expect(html).not.toContain('<img');
});

// A client whose server answers an artifact with `body` as `type`.
const replying = (type: string, body: string) =>
  createClient<paths>({
    baseUrl: 'http://app',
    fetch: async () => new Response(body, { headers: { 'content-type': type, 'content-length': `${body.length}` } }),
  });

it('artifact image checked: the page shows only a PNG or WebP reply as an image and downloads any other', async () => {
  const types = ['image/png', 'image/webp', 'image/svg+xml', 'application/octet-stream'];
  const shownAs = await Promise.all(types.map(async (type) => (await opened(replying(type, 'x'), artifact('a'))).data));
  expect(shownAs).toEqual([{ image: true }, { image: true }, { download: true }, { download: true }]);
});

it('opens an empty text artifact as empty text', async () => {
  const answer = await opened(replying('text/plain; charset=utf-8', ''), artifact('empty.txt'));
  expect(answer.data).toEqual({ text: '' });
});
