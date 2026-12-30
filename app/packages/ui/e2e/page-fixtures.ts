import { githubPages } from '../src/fixtures/pages.ts';
import type { Answers } from './fixtures.ts';

// Every watch list carries the pages of the specs' projects, as GitHub names them.
const PAGES = githubPages(
  ...['app', 'site', 'docs', 'cedarloom', 'clean', 'zebra', 'other', 'kaizen'].map((name) => `acme/${name}`),
);
export const withPages = (path: string, status: number, json: unknown): unknown =>
  path === '/api/watcher/repos' && status === 200 ? { pages: PAGES, owners: [], ...Object(json) } : json;

// A watch list for a spec whose links lead to GitHub and that names no project of its own.
export const linked: Answers = {
  'GET /api/watcher/repos': () => [
    200,
    { repos: ['acme/app', 'acme/site'].map((repo) => ({ repo, workMode: 'active', clone: null })), findings: [] },
  ],
};
