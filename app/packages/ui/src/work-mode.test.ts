import type { WorkMode } from '@cedarloom/core';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { Projects } from './projects.tsx';
import { okAnswer, renderView } from './render-view.ts';
import { withMode } from './work-mode.tsx';

const listed = (repo: string, workMode: WorkMode) => ({ repo, workMode, clone: null });

const shownProjects = (repos: ReturnType<typeof listed>[], watch: object): Promise<string> => {
  const again = (): void => undefined;
  const watched = { answered: okAnswer({ repos, pages: {}, findings: [] }), again, refresh: again };
  return renderView('/projects', () => createElement(Projects, { client: api(), watched }), [
    [['overview'], okAnswer({ pulls: [], ready: [], running: [], merged: [], findings: [] })],
    [['projects'], okAnswer({ projects: [], findings: [] })],
    [['todo'], okAnswer({ steps: [], findings: [] })],
    [['queue'], okAnswer({ starts: [], findings: [] })],
    [['settings', null], okAnswer({ values: { user: { watch } } })],
  ]);
};

it('a change of mode sets that one project, and one that was off joins the list again', () => {
  const repos = [listed('acme/app', 'watch'), listed('acme/site', 'build')];
  expect(withMode(repos, 'acme/app', 'fix')).toEqual([listed('acme/app', 'fix'), listed('acme/site', 'build')]);
  expect(withMode(repos, 'acme/old', 'watch')).toEqual([...repos, listed('acme/old', 'watch')]);
});

it('Projects keeps the projects that are off, folded under Off, also where no other is left', async () => {
  const watch = { repos: { 'acme/old': { path: '/work/old', workMode: 'off' } } };
  const beside = await shownProjects([listed('acme/app', 'watch'), listed('acme/just', 'off')], watch);
  expect(beside).toContain('aria-label="Watch: work mode of acme/app"');
  expect(beside).not.toContain('of acme/just');
  expect(beside).toMatch(/aria-expanded="false" aria-controls="projects-off-panel".*>Off<.*>2</);
  const alone = await shownProjects([], watch);
  expect(alone).toMatch(/aria-expanded="false" aria-controls="projects-off-panel".*>Off<.*>1</);
  // Its row is folded away, so nothing says yet that no project is watched.
  expect(alone).not.toContain('cedarloom watch add');
});
