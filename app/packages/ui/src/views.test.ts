import { createMemoryHistory } from '@tanstack/react-router';
import { expect, it } from 'vitest';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { routerFor } from './views.tsx';

it('opens the pages of a project in subgroups by its whole path', () => {
  const router = routerFor(() => Promise.reject(new Error('no page loads here')));
  router.update({ ...router.options, history: createMemoryHistory() });
  const params = { owner: ownerOf('acme/web/shop/tools'), repo: shortRepoOf('acme/web/shop/tools') };
  for (const { pathname } of [
    router.buildLocation({ to: '/projects/$owner/$repo', params }),
    router.buildLocation({ to: '/pulls/$owner/$repo/$number', params: { ...params, number: '4' } }),
  ]) {
    expect(router.matchRoutes(pathname).at(-1)?.params, pathname).toMatchObject({
      owner: 'acme',
      repo: 'web/shop/tools',
    });
  }
});
