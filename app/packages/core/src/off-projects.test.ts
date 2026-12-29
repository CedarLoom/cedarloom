import { expect, it } from 'vitest';
import { offProjects } from './off-projects.ts';

it('names each repository of a watch entry whose own mode, or else its owner’s, is off', () => {
  const watch = {
    owners: {
      acme: { repos: { 'acme/site': { workMode: 'off' }, 'acme/app': {}, '//acme/old': 'moved' } },
      beta: { workMode: 'off', repos: { 'beta/docs': { path: '/work/docs' }, 'beta/api': { workMode: 'fix' } } },
    },
    repos: { 'solo/tool': { path: '/work/tool', workMode: 'off' }, 'Acme/Site': { path: '/work/site' } },
  };
  expect(offProjects({ watch })).toEqual(['acme/site', 'beta/docs', 'solo/tool']);
  expect(offProjects({})).toEqual([]);
});
