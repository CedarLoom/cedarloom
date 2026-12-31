import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { api } from './api.ts';
import { Home } from './home.tsx';
import { InboxView } from './inbox.tsx';
import { Projects } from './projects.tsx';
import { okAnswer, renderView } from './render-view.ts';
import type { WatchedRepos } from './watched-repos.ts';

// The views read what the browser keeps.
vi.stubGlobal('localStorage', { getItem: () => null });

type Repo = { repo: string; workMode: 'active'; modeFrom: 'own'; wouldStart: null; clone: null };
const watched = (repos: Repo[] | null): WatchedRepos => ({
  answered: repos === null ? null : okAnswer({ repos, owners: [], pages: {}, findings: [] }),
  again: () => {},
  refresh: () => {},
});

const overview = {
  health: { running: false, maxWorkers: 'auto' },
  inProgress: [],
  pullRequests: [],
  merged: [],
  held: [],
  ready: [],
  findings: [],
};

const task = (end: string | null) => ({
  repo: 'acme/app',
  issue: 1,
  pr: null,
  title: null,
  outcome: end === null ? null : 'merged',
  start: '2026-01-01T00:00:00.000Z',
  end,
  reverted: null,
  jobs: [],
  phases: {
    queued: null,
    claimed: null,
    build: null,
    push: end === null ? null : { start: '2026-01-01T00:00:00.000Z', end },
    owner: [],
    ci: [],
    merged: null,
  },
});

const home = (
  repos: Parameters<typeof watched>[0] | Pick<WatchedRepos, 'answered'>,
  tasks: ReturnType<typeof task>[] = [],
): Promise<string> => {
  const list = repos !== null && 'answered' in repos ? { ...watched(null), answered: repos.answered } : watched(repos);
  return renderView('/', () => createElement(Home, { client: api(), watched: list }), [
    [['todo'], okAnswer({ steps: [], findings: [] })],
    [['overview'], okAnswer(overview)],
    [['runs'], okAnswer({ running: false, scopes: [], runs: [] })],
    [['cli-compat'], okAnswer({ status: 'ok', version: '1.2.3', app: '1.2.3' })],
    [['accounts', 'machine'], okAnswer({ agents: [], hosts: [], codexHooks: null })],
    [['tasks', { since: '336h' }], okAnswer({ tasks })],
    [['tasks'], okAnswer({ tasks })],
  ]);
};

it('shows only the first steps while no project is watched', async () => {
  const none = await home([]);
  expect(none).toContain('cedarloom setup');
  expect(none).toContain('href="/tickets"');
  expect(none.match(/<li\b/g)).toHaveLength(7);
  expect(none).not.toContain('overview-facts');
  // Neither page shows before the list is read, so none changes into the other.
  const unread = await home(null);
  expect(unread).not.toContain('overview-facts');
  expect(unread).not.toContain('cedarloom setup');
  // Without the plugin the list is not read: the steps stand in place of its error.
  const bare = await home({
    answered: {
      answer: { response: new Response(null, { status: 503 }), error: { code: 'plugin.missing', params: {} } },
      kept: null,
    },
  });
  expect(bare).toContain('cedarloom setup');
  expect(bare).not.toContain('overview-facts');
  expect(bare).not.toContain('@cedarloom/cli');
  // Without the command, its install comes before the setup that needs it.
  const commandless = await home({
    answered: {
      answer: {
        response: new Response(null, { status: 503 }),
        error: { code: 'command.missing', params: { command: 'cedarloom' } },
      },
      kept: null,
    },
  });
  expect(commandless.indexOf('npm install --global @cedarloom/cli@1.2.3')).toBeGreaterThan(-1);
  expect(commandless.indexOf('npm install --global @cedarloom/cli')).toBeLessThan(
    commandless.indexOf('cedarloom setup'),
  );
  expect(commandless).not.toContain('overview-facts');
});

it('keeps the first steps beside a watched project without a watcher until a task ran', async () => {
  const project: Repo = { repo: 'acme/app', workMode: 'active', modeFrom: 'own', wouldStart: null, clone: null };
  const before = await home([project], [task(null)]);
  expect(before).toContain('overview-facts');
  expect(before).toContain('href="/tickets"');
  expect(before).toContain('Start watcher');
  const after = await home([project], [task('2026-01-01T00:00:00.000Z')]);
  expect(after).toContain('overview-facts');
  expect(after).not.toContain('href="/tickets"');
});

it('names the install before the setup on Projects while the command is missing', async () => {
  const projects = await renderView(
    '/projects',
    () =>
      createElement(Projects, {
        client: api(),
        watched: {
          ...watched(null),
          answered: {
            answer: {
              response: new Response(null, { status: 503 }),
              error: { code: 'command.missing', params: { command: 'cedarloom' } },
            },
            kept: null,
          },
        },
      }),
    [],
  );
  expect(projects.indexOf('npm install --global @cedarloom/cli')).toBeGreaterThan(-1);
  expect(projects.indexOf('npm install --global @cedarloom/cli')).toBeLessThan(projects.indexOf('cedarloom setup'));
});

it('filters the Inbox by everything, questions, approvals, steps, problems and dismissed, and nothing else', async () => {
  const page = await renderView(
    '/inbox',
    () => createElement(InboxView, { client: api(), watched: watched([]), picked: undefined }),
    [],
  );
  expect([...page.matchAll(/href="(\/inbox[^"]*)"/g)].map(([, href]) => href)).toEqual([
    '/inbox',
    '/inbox?group=questions',
    '/inbox?group=approvals',
    '/inbox?group=steps',
    '/inbox?group=problems',
    '/inbox?group=dismissed',
  ]);
});
