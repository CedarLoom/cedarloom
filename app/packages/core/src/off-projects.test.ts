import { expect, it } from 'vitest';
import { offProjects } from './off-projects.ts';

it('names each repository with an entry whose own mode, or else its watched owner’s, is off', () => {
  const user = {
    owners: { acme: { workMode: 'fix' }, beta: { workMode: 'off' }, gone: { stacks: false } },
    repos: {
      'acme/site': { workMode: 'off' },
      'acme/app': {},
      '//acme/old': 'moved',
      'beta/docs': { path: '/work/docs' },
      'beta/api': { workMode: 'fix' },
      'solo/tool': { path: '/work/tool', workMode: 'off' },
      'gone/app': { stacks: true },
    },
  };
  expect(offProjects(user)).toEqual(['acme/site', 'beta/docs', 'solo/tool']);
  expect(offProjects({})).toEqual([]);
});
